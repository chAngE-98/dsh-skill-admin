import test from 'node:test'
import assert from 'node:assert/strict'
import fs, { existsSync, mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { matchKey } from '../src/config.js'
import { allowedSkillSet } from '../src/registry.js'
import { INSTALL_LIMITS, ManagerError, deriveHooks, resolveDeleteTarget } from '../src/manager.js'
import { makeManagerHarness, makeSkill, mkTmpDir } from './helpers.js'

async function rejectsWith(promise, code) {
  await assert.rejects(promise, err => {
    assert.ok(err instanceof ManagerError, `expected ManagerError, got ${err?.name}: ${err?.message}`)
    assert.equal(err.code, code)
    assert.ok(Number.isInteger(err.status) && err.status >= 400 && err.status <= 503)
    return true
  })
}

function makeIncoming(root, name, { version = '3.0.0', body = 'new body', extraFiles = {} } = {}) {
  const dir = join(root, name)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'SKILL.md'), `---\nname: ${name}\ndescription: Installed ${name}.\nversion: ${version}\n---\n\n${body}\n`, 'utf8')
  for (const [rel, content] of Object.entries(extraFiles)) {
    const target = join(dir, rel)
    mkdirSync(dirname(target), { recursive: true })
    writeFileSync(target, content, 'utf8')
  }
  return dir
}

test('getState returns the v2 panel shape across all sources without workspace filtering', () => {
  const h = makeManagerHarness({
    sources: ({ src, extra }) => [
      { id: 'user', path: src, source: 'user-dsh', rank: 350 },
      { id: 'extra', path: extra, source: 'custom', rank: 360 },
      { id: 'ghost', path: '~/.dsh/skills-ghost-test', source: 'user-dsh', rank: 400 },
    ],
    workspaces: ({ ws }) => [{ path: ws, skills: ['impeccable'], autoHooks: ['impeccable'] }],
    hooks: { enabled: true, adapters: { impeccable: { enabled: true } } },
  })
  try {
    makeSkill(h.extra, 'impeccable', { version: '9.9.9' })
    const st = h.manager.getState()
    assert.equal(st.plugin.providerName, 'skill-admin')
    assert.equal(st.plugin.platform, process.platform)
    assert.match(st.plugin.version, /^\d+\.\d+\.\d+/)
    assert.deepEqual(st.config, {
      hooksEnabled: true,
      defaultSkills: [],
      policy: { modelInvocable: false, userInvocable: true },
    })
    assert.deepEqual(st.skills.map(s => s.name).sort(), ['extra-skill', 'impeccable', 'other'])
    const imp = st.skills.find(s => s.name === 'impeccable')
    assert.equal(imp.version, '4.13.22')
    assert.equal(imp.kind, 'directory')
    assert.equal(imp.sourceId, 'user')
    assert.equal(imp.sourceLabel, 'user-dsh')
    assert.equal(imp.path, join(h.src, 'impeccable', 'SKILL.md'))
    assert.equal(imp.description, 'Test skill impeccable.')
    assert.deepEqual(imp.policy, { modelInvocable: false, userInvocable: true })
    assert.deepEqual(imp.upstreamInvocation, { modelInvocable: false, userInvocable: true })
    assert.equal(imp.whenToUse, 'Use for design quality.')
    assert.equal('visible' in imp, false)
    const other = st.skills.find(s => s.name === 'other')
    assert.equal(other.kind, 'file')
    assert.equal(other.path, join(h.src, 'other.md'))
    assert.equal(other.version, '1.0.0')
    assert.equal('whenToUse' in other, false)
    const extra = st.skills.find(s => s.name === 'extra-skill')
    assert.equal(extra.sourceId, 'extra')
    assert.equal(extra.sourceLabel, 'custom')
    assert.equal(extra.version, '2.0.0')

    assert.equal(st.sources.length, 3)
    const userSource = st.sources[0]
    assert.equal(userSource.id, 'user')
    assert.equal(userSource.path, h.src)
    assert.equal(userSource.requestedPath, h.src)
    assert.equal(userSource.source, 'user-dsh')
    assert.equal(userSource.rank, 350)
    assert.equal(userSource.exists, true)
    assert.equal(userSource.skillCount, 2)
    assert.equal(userSource.shadowed, 0)
    assert.deepEqual(userSource.errors, [])
    assert.ok(Array.isArray(userSource.warnings))
    const extraSource = st.sources[1]
    assert.equal(extraSource.exists, true)
    assert.equal(extraSource.skillCount, 1)
    assert.equal(extraSource.shadowed, 1)
    assert.ok(extraSource.warnings.some(w => /shadowed/.test(w.message) && typeof w.path === 'string'))
    const ghost = st.sources[2]
    assert.equal(ghost.requestedPath, '~/.dsh/skills-ghost-test')
    assert.notEqual(ghost.path, ghost.requestedPath)
    assert.equal(ghost.exists, false)
    assert.equal(ghost.skillCount, 0)

    assert.deepEqual(st.workspaces, [{ path: h.ws, key: matchKey(h.ws), skills: ['impeccable'], autoHooks: ['impeccable'] }])
    assert.equal(st.adapters.length, 1)
    assert.equal(st.adapters[0].id, 'impeccable')
    assert.equal(st.adapters[0].skill, 'impeccable')
    assert.equal(st.adapters[0].expectedVersion, '4.13.22')
    assert.equal(st.adapters[0].actualVersion, '4.13.22')
    assert.equal(st.adapters[0].configEnabled, true)
    assert.equal(st.adapters[0].defaultEnabled, false)
    assert.equal(typeof st.adapters[0].title, 'string')
  } finally {
    h.cleanup()
  }
})

test('set-skill creates rules, removes autoHooks on disable, keeps explicit empty rules, and validates before writing', async () => {
  const h = makeManagerHarness({ workspaces: [] })
  try {
    const out1 = await h.manager.act({ type: 'set-skill', skill: 'impeccable', workspacePath: h.ws, enabled: true })
    assert.equal(h.edits.length, 1)
    assert.deepEqual(Object.keys(h.edits[0].patch).sort(), ['hooks', 'workspaces'])
    assert.equal(h.edits[0].patch.workspaces.length, 1)
    assert.equal(h.edits[0].patch.workspaces[0].path, h.ws)
    assert.deepEqual(h.edits[0].patch.workspaces[0].skills, ['impeccable'])
    assert.deepEqual(h.edits[0].patch.workspaces[0].autoHooks, [])
    assert.equal(h.edits[0].patch.hooks.enabled, false)
    assert.equal(h.edits[0].patch.hooks.adapters.impeccable.enabled, false)
    assert.deepEqual(out1.result.skills, ['impeccable'])
    assert.deepEqual(out1.result.autoHooks, [])
    assert.equal(h.invalidations.n, 1)
    assert.deepEqual(out1.state.workspaces[0].skills, ['impeccable'])

    await rejectsWith(h.manager.act({ type: 'set-skill', skill: 'missing', workspacePath: h.ws, enabled: true }), 'skill-not-found')
    await rejectsWith(h.manager.act({ type: 'set-skill', skill: 'impeccable', workspacePath: 'relative/path', enabled: true }), 'invalid-request')
    await rejectsWith(h.manager.act({ type: 'set-skill', skill: 'impeccable', workspacePath: '', enabled: true }), 'workspace-required')
    await rejectsWith(h.manager.act({ type: 'set-skill', skill: 'impeccable', workspacePath: h.ws, enabled: 'yes' }), 'invalid-request')
    assert.equal(h.edits.length, 1, 'validation failures must not write')

    await h.manager.act({ type: 'set-hook', skill: 'impeccable', workspacePath: h.ws, automatic: true })
    assert.equal(h.state.hooks.enabled, true)
    assert.equal(h.state.hooks.adapters.impeccable.enabled, true)
    const out2 = await h.manager.act({ type: 'set-skill', skill: 'impeccable', workspacePath: h.ws, enabled: false })
    assert.equal(h.state.workspaces.length, 1, 'empty explicit rule is preserved')
    assert.deepEqual(h.state.workspaces[0].skills, [])
    assert.deepEqual(h.state.workspaces[0].autoHooks, [])
    assert.equal(matchKey(h.state.workspaces[0].path), matchKey(h.ws))
    assert.equal(h.state.hooks.enabled, false)
    assert.equal(h.state.hooks.adapters.impeccable.enabled, false)
    assert.deepEqual(out2.result.skills, [])
    assert.deepEqual(out2.result.autoHooks, [])
    assert.equal(out2.state.workspaces.length, 1)

    // Disabling a skill already absent from the exact rule is an idempotent no-op.
    const before = h.edits.length
    const noop = await h.manager.act({ type: 'set-skill', skill: 'other', workspacePath: h.ws, enabled: false })
    assert.equal(h.edits.length, before)
    assert.equal(noop.state.workspaces.length, 1)
    assert.deepEqual(noop.state.workspaces[0].skills, [])
  } finally {
    h.cleanup()
  }
})

test('set-skill materializes "*" rules and keeps explicit empty rules', async () => {
  const h = makeManagerHarness({
    workspaces: ({ ws }) => [{ path: ws, skills: '*', autoHooks: ['impeccable'] }],
    hooks: { enabled: true, adapters: { impeccable: { enabled: true } } },
  })
  try {
    await h.manager.act({ type: 'set-skill', skill: 'other', workspacePath: h.ws, enabled: true })
    assert.deepEqual(h.state.workspaces[0].skills.slice().sort(), ['impeccable', 'other'])
    assert.deepEqual(h.state.workspaces[0].autoHooks, ['impeccable'])
    assert.equal(h.state.workspaces[0].skills.includes('extra-skill'), false, 'only scanned names are materialized')

    await h.manager.act({ type: 'set-skill', skill: 'impeccable', workspacePath: h.ws, enabled: false })
    assert.deepEqual(h.state.workspaces[0].skills, ['other'])
    assert.deepEqual(h.state.workspaces[0].autoHooks, [])
    assert.equal(h.state.hooks.enabled, false)
    assert.equal(h.state.hooks.adapters.impeccable.enabled, false)

    await h.manager.act({ type: 'set-skill', skill: 'other', workspacePath: h.ws, enabled: false })
    assert.equal(h.state.workspaces.length, 1)
    assert.deepEqual(h.state.workspaces[0].skills, [])
    assert.deepEqual(h.state.workspaces[0].autoHooks, [])
  } finally {
    h.cleanup()
  }
})

test('set-skill on a nested workspace inherits the longest-prefix rule and creates explicit overrides', async () => {
  const h = makeManagerHarness({
    workspaces: ({ dir }) => [{
      path: join(dir, 'parent'),
      skills: ['impeccable', 'disk-cleanup'],
      autoHooks: ['impeccable'],
    }],
    hooks: { enabled: true, adapters: { impeccable: { enabled: true } } },
  })
  try {
    makeSkill(h.src, 'disk-cleanup', { version: '1.0.0' })
    const parent = join(h.dir, 'parent')
    const child = join(parent, 'child')
    assert.deepEqual([...allowedSkillSet(child, h.liveConfig)].sort(), ['disk-cleanup', 'impeccable'], 'child inherits parent rule')
    assert.equal(h.state.hooks.enabled, true)

    const out1 = await h.manager.act({ type: 'set-skill', skill: 'impeccable', workspacePath: child, enabled: false })
    assert.equal(h.edits.length, 1)
    const childKey = matchKey(child)
    const rule1 = out1.state.workspaces.find(w => w.key === childKey)
    assert.deepEqual(rule1.skills, ['disk-cleanup'])
    assert.deepEqual(rule1.autoHooks, [])
    assert.equal(rule1.path, resolve(child), 'exact rule stores the resolved absolute path')
    assert.deepEqual(out1.result.skills, ['disk-cleanup'])
    assert.deepEqual(out1.result.autoHooks, [])
    const parentPatch = h.edits[0].patch.workspaces.find(w => w.path === parent)
    assert.deepEqual(parentPatch.skills, ['impeccable', 'disk-cleanup'], 'parent rule untouched')
    assert.deepEqual(parentPatch.autoHooks, ['impeccable'], 'parent autoHooks untouched')
    assert.equal(out1.state.config.hooksEnabled, true, 'parent still selects impeccable for other workspaces')
    assert.equal(out1.state.adapters[0].configEnabled, true)
    assert.deepEqual(Object.keys(h.edits[0].patch).sort(), ['hooks', 'workspaces'])
    assert.deepEqual([...allowedSkillSet(child, h.liveConfig)], ['disk-cleanup'])
    assert.deepEqual([...allowedSkillSet(parent, h.liveConfig)].sort(), ['disk-cleanup', 'impeccable'])

    const out2 = await h.manager.act({ type: 'set-skill', skill: 'disk-cleanup', workspacePath: child, enabled: false })
    assert.equal(h.edits.length, 2)
    const rule2 = out2.state.workspaces.find(w => w.key === childKey)
    assert.deepEqual(rule2.skills, [], 'explicit empty rule is retained')
    assert.deepEqual(rule2.autoHooks, [])
    assert.equal(out2.state.workspaces.length, 2)
    assert.equal(allowedSkillSet(child, h.liveConfig).size, 0)
    assert.deepEqual([...allowedSkillSet(parent, h.liveConfig)].sort(), ['disk-cleanup', 'impeccable'])
    assert.equal(out2.state.config.hooksEnabled, true)

    const before = h.edits.length
    const invalidationsBefore = h.invalidations.n
    await h.manager.act({ type: 'set-skill', skill: 'impeccable', workspacePath: child, enabled: false })
    assert.equal(h.edits.length, before, 'already hidden by the exact empty rule -> no-op')
    assert.equal(h.invalidations.n, invalidationsBefore, 'no-op does not invalidate the registry')
  } finally {
    h.cleanup()
  }
})

test('set-skill materializes defaultSkills "*" and arrays into exact workspace overrides', async () => {
  const hStar = makeManagerHarness({ defaultSkills: '*', workspaces: [] })
  try {
    const wsA = join(hStar.dir, 'ws-a')
    const wsB = join(hStar.dir, 'ws-b')
    assert.equal(allowedSkillSet(wsA, hStar.liveConfig), null)
    const out = await hStar.manager.act({ type: 'set-skill', skill: 'impeccable', workspacePath: wsA, enabled: false })
    assert.equal(hStar.edits.length, 1)
    const rule = out.state.workspaces.find(w => w.key === matchKey(wsA))
    assert.deepEqual(rule.skills, ['other'], 'materializes all other visible known skills')
    assert.deepEqual(rule.autoHooks, [])
    assert.equal(allowedSkillSet(wsA, hStar.liveConfig).has('impeccable'), false)
    assert.equal(allowedSkillSet(wsA, hStar.liveConfig).has('other'), true)
    assert.equal(allowedSkillSet(wsB, hStar.liveConfig), null, 'other workspaces keep defaultSkills "*"')
    // Enabling an already-visible skill without an exact rule is a no-op.
    const noopInvalidations = hStar.invalidations.n
    await hStar.manager.act({ type: 'set-skill', skill: 'other', workspacePath: wsB, enabled: true })
    assert.equal(hStar.edits.length, 1, 'defaultSkills "*" visibility no-op')
    assert.equal(hStar.invalidations.n, noopInvalidations, 'no-op does not invalidate the registry')
    // Re-enabling in wsA updates the exact rule.
    const out2 = await hStar.manager.act({ type: 'set-skill', skill: 'impeccable', workspacePath: wsA, enabled: true })
    assert.deepEqual(out2.state.workspaces.find(w => w.key === matchKey(wsA)).skills.slice().sort(), ['impeccable', 'other'])
    const before = hStar.edits.length
    await hStar.manager.act({ type: 'set-skill', skill: 'impeccable', workspacePath: wsA, enabled: true })
    assert.equal(hStar.edits.length, before, 'exact rule already enabled -> no-op')
  } finally {
    hStar.cleanup()
  }

  const hList = makeManagerHarness({ defaultSkills: ['impeccable', 'other'], workspaces: [] })
  try {
    const ws = join(hList.dir, 'ws-list')
    const out = await hList.manager.act({ type: 'set-skill', skill: 'impeccable', workspacePath: ws, enabled: false })
    const rule = out.state.workspaces.find(w => w.key === matchKey(ws))
    assert.deepEqual(rule.skills, ['other'])
    assert.deepEqual(rule.autoHooks, [])
    assert.equal(allowedSkillSet(ws, hList.liveConfig).has('impeccable'), false)
    assert.equal(allowedSkillSet(ws, hList.liveConfig).has('other'), true)
    assert.equal(allowedSkillSet(join(hList.dir, 'other-ws'), hList.liveConfig).has('impeccable'), true, 'other workspaces keep the default list')
    const out2 = await hList.manager.act({ type: 'set-skill', skill: 'other', workspacePath: ws, enabled: false })
    const rule2 = out2.state.workspaces.find(w => w.key === matchKey(ws))
    assert.deepEqual(rule2.skills, [], 'explicit empty rule remains')
    assert.equal(allowedSkillSet(ws, hList.liveConfig).size, 0)
    assert.equal(out2.state.workspaces.length, 1)
    const before = hList.edits.length
    await hList.manager.act({ type: 'set-skill', skill: 'impeccable', workspacePath: ws, enabled: false })
    assert.equal(hList.edits.length, before)
  } finally {
    hList.cleanup()
  }
})

test('set-hook validates adapter/rule/enabled state and derives hooks switches', async () => {
  const h = makeManagerHarness({
    workspaces: ({ ws, dir }) => [
      { path: ws, skills: ['impeccable'], autoHooks: [] },
      { path: join(dir, 'workspace-not-enabled'), skills: ['other'], autoHooks: [] },
      { path: join(dir, 'workspace-2'), skills: ['impeccable'], autoHooks: [] },
    ],
    hooks: {
      timeoutMs: 12345,
      maxAdvisoriesPerTurn: 2,
      adapters: { impeccable: { enabled: false }, unknownAdapter: { enabled: true } },
    },
  })
  try {
    await rejectsWith(h.manager.act({ type: 'set-hook', skill: 'other', workspacePath: h.ws, automatic: true }), 'adapter-not-found')
    await rejectsWith(h.manager.act({ type: 'set-hook', skill: 'impeccable', workspacePath: join(h.dir, 'no-such-ws'), automatic: true }), 'skill-not-enabled')
    await rejectsWith(h.manager.act({ type: 'set-hook', skill: 'impeccable', workspacePath: join(h.dir, 'workspace-not-enabled'), automatic: true }), 'skill-not-enabled')
    await rejectsWith(h.manager.act({ type: 'set-hook', skill: 'impeccable', workspacePath: h.ws, automatic: 'yes' }), 'invalid-request')
    assert.equal(h.edits.length, 0)

    const on = await h.manager.act({ type: 'set-hook', skill: 'impeccable', workspacePath: h.ws, automatic: true })
    assert.deepEqual(Object.keys(h.edits[0].patch).sort(), ['hooks', 'workspaces'])
    assert.deepEqual(on.result.autoHooks, ['impeccable'])
    assert.equal(on.state.config.hooksEnabled, true)
    assert.equal(on.state.workspaces[0].autoHooks[0], 'impeccable')
    assert.equal(on.state.adapters[0].configEnabled, true)
    assert.equal(h.state.hooks.enabled, true)
    assert.equal(h.state.hooks.adapters.impeccable.enabled, true)
    assert.equal(h.state.hooks.adapters.unknownAdapter.enabled, true, 'unknown adapter keys are preserved')
    assert.equal(h.state.hooks.timeoutMs, 12345)
    assert.equal(h.state.hooks.maxAdvisoriesPerTurn, 2)

    // Manual mode removes only autoHooks: the skill stays enabled in the rule.
    const off = await h.manager.act({ type: 'set-hook', skill: 'impeccable', workspacePath: h.ws, automatic: false })
    assert.deepEqual(off.state.workspaces[0].skills, ['impeccable'])
    assert.deepEqual(off.state.workspaces[0].autoHooks, [])
    assert.equal(off.state.config.hooksEnabled, false)
    assert.equal(off.state.adapters[0].configEnabled, false)
    assert.equal(h.state.hooks.adapters.unknownAdapter.enabled, true)

    // Derivation is the union across all rules: one rule off keeps hooks on when another rule selects it.
    await h.manager.act({ type: 'set-hook', skill: 'impeccable', workspacePath: h.ws, automatic: true })
    await h.manager.act({ type: 'set-hook', skill: 'impeccable', workspacePath: join(h.dir, 'workspace-2'), automatic: true })
    const oneOff = await h.manager.act({ type: 'set-hook', skill: 'impeccable', workspacePath: h.ws, automatic: false })
    assert.equal(oneOff.state.config.hooksEnabled, true)
    assert.equal(oneOff.state.adapters[0].configEnabled, true)
    assert.deepEqual(oneOff.state.workspaces.find(w => w.path === join(h.dir, 'workspace-2')).autoHooks, ['impeccable'])
  } finally {
    h.cleanup()
  }

  // '*' rule counts as skill-enabled for set-hook without materializing.
  const hStar = makeManagerHarness({ workspaces: ({ ws }) => [{ path: ws, skills: '*', autoHooks: [] }] })
  try {
    const out = await hStar.manager.setHook({ skill: 'impeccable', workspacePath: hStar.ws, automatic: true })
    assert.equal(out.state.workspaces[0].skills, '*')
    assert.deepEqual(out.state.workspaces[0].autoHooks, ['impeccable'])
  } finally {
    hStar.cleanup()
  }

  // Adapter exists but skill is not installed: skill-not-found.
  const hMissing = makeManagerHarness({
    skipDefaultSkills: true,
    workspaces: ({ ws }) => [{ path: ws, skills: '*', autoHooks: [] }],
  })
  try {
    await rejectsWith(hMissing.manager.setHook({ skill: 'impeccable', workspacePath: hMissing.ws, automatic: true }), 'skill-not-found')
  } finally {
    hMissing.cleanup()
  }
})

test('set-hook materializes inherited workspace rules and preserves inherited skills/autoHooks', async () => {
  const h = makeManagerHarness({
    workspaces: ({ dir }) => [
      { path: join(dir, 'parent'), skills: ['impeccable', 'disk-cleanup'], autoHooks: [] },
      { path: join(dir, 'other-ws'), skills: ['other'], autoHooks: [] },
    ],
  })
  try {
    makeSkill(h.src, 'disk-cleanup', { version: '1.0.0' })
    const parent = join(h.dir, 'parent')
    const child = join(parent, 'child')
    await rejectsWith(h.manager.setHook({ skill: 'impeccable', workspacePath: join(h.dir, 'other-ws'), automatic: true }), 'skill-not-enabled')
    await rejectsWith(h.manager.setHook({ skill: 'impeccable', workspacePath: join(h.dir, 'unmatched'), automatic: true }), 'skill-not-enabled')
    assert.equal(h.edits.length, 0)

    const out = await h.manager.setHook({ skill: 'impeccable', workspacePath: child, automatic: true })
    assert.equal(h.edits.length, 1)
    const childRule = out.state.workspaces.find(w => w.key === matchKey(child))
    assert.deepEqual(childRule.skills.slice().sort(), ['disk-cleanup', 'impeccable'])
    assert.deepEqual(childRule.autoHooks, ['impeccable'])
    assert.equal(out.state.config.hooksEnabled, true)
    assert.equal(out.state.adapters[0].configEnabled, true)
    assert.deepEqual(out.state.workspaces.find(w => w.key === matchKey(parent)).autoHooks, [])
    assert.deepEqual(out.state.workspaces.find(w => w.key === matchKey(parent)).skills, ['impeccable', 'disk-cleanup'])

    const before = h.edits.length
    const invalidationsBefore = h.invalidations.n
    const again = await h.manager.setHook({ skill: 'impeccable', workspacePath: child, automatic: true })
    assert.equal(h.edits.length, before, 'already automatic -> no-op without configEditor.edit')
    assert.equal(h.invalidations.n, invalidationsBefore, 'set-hook no-op does not invalidate the registry')
    assert.deepEqual(again.result.autoHooks, ['impeccable'])

    const off = await h.manager.setHook({ skill: 'impeccable', workspacePath: child, automatic: false })
    const childOff = off.state.workspaces.find(w => w.key === matchKey(child))
    assert.deepEqual(childOff.skills.slice().sort(), ['disk-cleanup', 'impeccable'], 'disabling hook keeps skills visible')
    assert.deepEqual(childOff.autoHooks, [])
    assert.equal(off.state.config.hooksEnabled, false)
    assert.equal(off.state.adapters[0].configEnabled, false)
    assert.equal(off.state.workspaces.length, 3)
  } finally {
    h.cleanup()
  }

  // Parent selects a different autoHook; enabling the child's adapter-bound skill
  // preserves the inherited skills and autoHooks before adding the skill.
  const hInherit = makeManagerHarness({
    workspaces: ({ dir }) => [
      { path: join(dir, 'parent'), skills: ['impeccable', 'disk-cleanup'], autoHooks: ['disk-cleanup'] },
    ],
    hooks: { enabled: true, adapters: { impeccable: { enabled: false } } },
  })
  try {
    makeSkill(hInherit.src, 'disk-cleanup', { version: '1.0.0' })
    const parent = join(hInherit.dir, 'parent')
    const child = join(parent, 'child')
    const on = await hInherit.manager.setHook({ skill: 'impeccable', workspacePath: child, automatic: true })
    assert.equal(hInherit.edits.length, 1)
    const rule = on.state.workspaces.find(w => w.key === matchKey(child))
    assert.deepEqual(rule.skills.slice().sort(), ['disk-cleanup', 'impeccable'])
    assert.deepEqual(rule.autoHooks, ['disk-cleanup', 'impeccable'], 'inherited autoHooks are preserved and the skill is added')
    assert.equal(on.state.config.hooksEnabled, true)
    assert.equal(on.state.adapters[0].configEnabled, true)

    const off = await hInherit.manager.setHook({ skill: 'impeccable', workspacePath: child, automatic: false })
    const ruleOff = off.state.workspaces.find(w => w.key === matchKey(child))
    assert.deepEqual(ruleOff.skills.slice().sort(), ['disk-cleanup', 'impeccable'])
    assert.deepEqual(ruleOff.autoHooks, ['disk-cleanup'], 'other inherited autoHooks survive toggling this skill off')
    assert.equal(off.state.config.hooksEnabled, true, 'disk-cleanup keeps hooks enabled')
    assert.equal(off.state.adapters[0].configEnabled, false, 'impeccable adapter is no longer selected')
    assert.deepEqual(off.state.workspaces.find(w => w.key === matchKey(parent)).autoHooks, ['disk-cleanup'])
  } finally {
    hInherit.cleanup()
  }
})

test('set-hook materializes defaultSkills "*" and arrays into exact workspace rules', async () => {
  const h = makeManagerHarness({ defaultSkills: '*', workspaces: [] })
  try {
    const ws = join(h.dir, 'ws-hook')
    const out = await h.manager.setHook({ skill: 'impeccable', workspacePath: ws, automatic: true })
    assert.equal(h.edits.length, 1)
    const rule = out.state.workspaces.find(w => w.key === matchKey(ws))
    assert.deepEqual(rule.skills.slice().sort(), ['impeccable', 'other'])
    assert.deepEqual(rule.autoHooks, ['impeccable'])
    assert.equal(out.state.config.hooksEnabled, true)
    assert.equal(out.state.adapters[0].configEnabled, true)
    assert.equal(allowedSkillSet(join(h.dir, 'other-ws'), h.liveConfig), null, 'other workspaces keep defaultSkills "*"')
    const before = h.edits.length
    await h.manager.setHook({ skill: 'impeccable', workspacePath: ws, automatic: true })
    assert.equal(h.edits.length, before, 'already automatic -> no-op')
    const off = await h.manager.setHook({ skill: 'impeccable', workspacePath: ws, automatic: false })
    const offRule = off.state.workspaces.find(w => w.key === matchKey(ws))
    assert.deepEqual(offRule.skills.slice().sort(), ['impeccable', 'other'])
    assert.deepEqual(offRule.autoHooks, [])
    assert.equal(off.state.config.hooksEnabled, false)
  } finally {
    h.cleanup()
  }

  const hList = makeManagerHarness({ defaultSkills: ['impeccable'], workspaces: [] })
  try {
    const ws = join(hList.dir, 'ws-list-hook')
    const out = await hList.manager.setHook({ skill: 'impeccable', workspacePath: ws, automatic: true })
    const rule = out.state.workspaces.find(w => w.key === matchKey(ws))
    assert.deepEqual(rule.skills, ['impeccable'], 'only visible known skills are materialized')
    assert.deepEqual(rule.autoHooks, ['impeccable'])
    assert.equal(allowedSkillSet(join(hList.dir, 'unmatched'), hList.liveConfig).has('impeccable'), true, 'default list also covers unmatched workspaces')
    assert.equal(hList.edits.length, 1)
  } finally {
    hList.cleanup()
  }
})

test('deriveHooks respects emergency stops, adapter flags, arming, and unknown keys', () => {
  const adapters = [{ id: 'a', skill: 's1' }, { id: 'b', skill: 's2' }]
  const workspaces = [{ autoHooks: ['s1'] }, { autoHooks: ['s2', 's1'] }]
  const armed = deriveHooks(
    { enabled: false, timeoutMs: 9, adapters: { a: { enabled: false }, unknown: { enabled: true } } },
    workspaces,
    adapters,
    { arming: true },
  )
  assert.equal(armed.enabled, true)
  assert.equal(armed.timeoutMs, 9)
  assert.equal(armed.adapters.a.enabled, true)
  assert.equal(armed.adapters.b.enabled, true)
  assert.equal(armed.adapters.unknown.enabled, true)

  const kept = deriveHooks({ enabled: true, adapters: { a: { enabled: true }, b: { enabled: true } } }, workspaces, adapters)
  assert.equal(kept.enabled, true)
  assert.equal(kept.adapters.a.enabled, true)
  assert.equal(kept.adapters.b.enabled, true)

  const emergency = deriveHooks({ enabled: false, adapters: { a: { enabled: true }, b: { enabled: true } } }, workspaces, adapters)
  assert.equal(emergency.enabled, false)
  assert.equal(emergency.adapters.a.enabled, false)
  assert.equal(emergency.adapters.b.enabled, false)

  const adapterStopped = deriveHooks({ enabled: true, adapters: { a: { enabled: false }, b: { enabled: true } } }, workspaces, adapters)
  assert.equal(adapterStopped.enabled, true)
  assert.equal(adapterStopped.adapters.a.enabled, false, 'individually stopped adapter stays stopped')
  assert.equal(adapterStopped.adapters.b.enabled, true)

  const adapterRearmed = deriveHooks({ enabled: true, adapters: { a: { enabled: false }, b: { enabled: true } } }, workspaces, adapters, { arming: true })
  assert.equal(adapterRearmed.adapters.a.enabled, true)
  assert.equal(adapterRearmed.adapters.b.enabled, true)

  const none = deriveHooks({ enabled: true, adapters: { a: { enabled: true } } }, [{ autoHooks: [] }], [{ id: 'a', skill: 's1' }])
  assert.equal(none.enabled, false)
  assert.equal(none.adapters.a.enabled, false)
  const unknown = deriveHooks({ enabled: false, adapters: { a: { enabled: true }, unknown: { enabled: true } } }, [{ autoHooks: ['s1'] }], [{ id: 'a', skill: 's1' }])
  assert.equal(unknown.enabled, false)
  assert.equal(unknown.adapters.a.enabled, false)
  assert.equal(unknown.adapters.unknown.enabled, true)
})

test('add-source/remove-source validate, dedupe resolved paths, generate ids and patch only sources', async () => {
  const h = makeManagerHarness()
  try {
    const added = await h.manager.addSource({ path: h.extra })
    assert.equal(added.result.id, 'extra')
    assert.equal(added.result.path, h.extra)
    assert.equal(h.edits.length, 1)
    assert.deepEqual(Object.keys(h.edits[0].patch), ['sources'])
    assert.equal(h.edits[0].patch.sources.length, 2)
    assert.deepEqual(h.edits[0].patch.sources[1], { id: 'extra', path: h.extra, source: 'user-dsh', rank: 350 })
    assert.equal(added.state.sources.length, 2)
    const addedSource = added.state.sources.find(s => s.id === 'extra')
    assert.equal(addedSource.requestedPath, h.extra)
    assert.equal(addedSource.path, h.extra)
    assert.equal(addedSource.source, 'user-dsh')
    assert.equal(addedSource.rank, 350)
    assert.equal(addedSource.exists, true)
    assert.equal(addedSource.skillCount, 1)

    const sep = process.platform === 'win32' ? '\\' : '/'
    await rejectsWith(h.manager.addSource({ path: h.extra + sep }), 'source-duplicate')
    await rejectsWith(h.manager.addSource({ path: join(h.dir, 'missing-dir') }), 'source-invalid')
    const filePath = join(h.dir, 'plain.txt')
    writeFileSync(filePath, 'x')
    await rejectsWith(h.manager.addSource({ path: filePath }), 'source-invalid')
    await rejectsWith(h.manager.addSource({ path: '' }), 'invalid-request')
    assert.equal(h.edits.length, 1, 'failed add-source must not write')

    const nested = join(h.dir, 'nested', 'extra')
    mkdirSync(nested, { recursive: true })
    const added2 = await h.manager.addSource({ path: nested })
    assert.equal(added2.result.id, 'extra-2')

    const nonLatin = join(h.dir, '技能目录')
    mkdirSync(nonLatin, { recursive: true })
    const added3 = await h.manager.addSource({ path: nonLatin })
    assert.equal(added3.result.id, 'source')

    const removed = await h.manager.removeSource({ id: 'user' })
    assert.deepEqual(Object.keys(h.edits.at(-1).patch), ['sources'])
    assert.equal(removed.result.id, 'user')
    assert.equal(removed.state.sources.some(s => s.id === 'user'), false)
    assert.equal(existsSync(join(h.src, 'impeccable', 'SKILL.md')), true, 'remove-source never deletes disk files')
    await rejectsWith(h.manager.removeSource({ id: 'nope' }), 'source-not-found')
    await rejectsWith(h.manager.removeSource({ id: '' }), 'invalid-request')
  } finally {
    h.cleanup()
  }
})

test('remove-source protects the native user skills directory and getState marks protected sources', async () => {
  const dir = mkTmpDir('test-protected-')
  const dshHome = join(dir, 'dsh-home')
  const nativeDir = join(dshHome, 'skills')
  mkdirSync(nativeDir, { recursive: true })
  makeSkill(nativeDir, 'impeccable', { version: '4.13.2' })
  const h = makeManagerHarness({
    dir,
    skipDefaultSkills: true,
    env: { DSH_HOME: dshHome },
    sources: ({ extra }) => [
      { id: 'user', path: nativeDir, source: 'user-dsh', rank: 350 },
      { id: 'extra', path: extra, source: 'user-dsh', rank: 350 },
    ],
  })
  try {
    makeSkill(h.extra, 'other-skill', { version: '1.0.0' })
    const st = h.manager.getState()
    const userSrc = st.sources.find(s => s.id === 'user')
    const extraSrc = st.sources.find(s => s.id === 'extra')
    assert.equal(userSrc.protected, true)
    assert.equal(userSrc.exists, true)
    assert.equal(userSrc.skillCount, 1)
    assert.equal(extraSrc.protected, false)
    assert.equal(h.edits.length, 0)

    await rejectsWith(h.manager.removeSource({ id: 'user' }), 'protected-source')
    const err = await h.manager.removeSource({ id: 'user' }).catch(e => e)
    assert.equal(err.status, 409)
    assert.match(err.message, /native/i)
    assert.match(err.message, /unselected skills reappear/i)
    assert.equal(h.edits.length, 0, 'protected remove must not call configEditor.edit')
    assert.deepEqual(h.state.sources.map(s => s.id), ['user', 'extra'])
    assert.equal(existsSync(join(nativeDir, 'impeccable', 'SKILL.md')), true, 'disk content is never deleted')

    const removed = await h.manager.removeSource({ id: 'extra' })
    assert.equal(removed.result.id, 'extra')
    assert.equal(h.edits.length, 1)
    assert.deepEqual(Object.keys(h.edits[0].patch), ['sources'])
    assert.deepEqual(h.edits[0].patch.sources.map(s => s.id), ['user'])
    assert.equal(removed.state.sources.length, 1)
    assert.equal(removed.state.sources[0].protected, true)
    assert.equal(existsSync(join(h.extra, 'other-skill', 'SKILL.md')), true)
  } finally {
    h.cleanup()
  }
})

test('native user skills directory falls back to <homeDir>/.dsh/skills when DSH_HOME is unset/empty', async () => {
  for (const envCase of [{}, { DSH_HOME: '' }, { DSH_HOME: '   ' }]) {
    const dir = mkTmpDir('test-protected-home-')
    const homeDir = join(dir, 'home')
    const nativeDir = join(homeDir, '.dsh', 'skills')
    mkdirSync(nativeDir, { recursive: true })
    makeSkill(nativeDir, 'impeccable', { version: '4.13.2' })
    const h = makeManagerHarness({
      dir,
      homeDir,
      skipDefaultSkills: true,
      env: envCase,
      sources: ({ extra }) => [
        { id: 'user', path: '~/.dsh/skills', source: 'user-dsh', rank: 350 },
        { id: 'extra', path: extra, source: 'user-dsh', rank: 350 },
      ],
    })
    try {
      const st = h.manager.getState()
      const userSrc = st.sources.find(s => s.id === 'user')
      assert.equal(userSrc.protected, true, JSON.stringify(envCase))
      assert.equal(userSrc.requestedPath, '~/.dsh/skills')
      assert.equal(st.sources.find(s => s.id === 'extra').protected, false)
      await rejectsWith(h.manager.removeSource({ id: 'user' }), 'protected-source')
      assert.equal(h.edits.length, 0)
      await rejectsWith(h.manager.addSource({ path: '~/.dsh/skills' }), 'source-duplicate')
    } finally {
      h.cleanup()
    }
  }

  // When DSH_HOME is set, it defines the native directory instead of ~/.dsh/skills.
  const dir = mkTmpDir('test-protected-dshhome-')
  const dshHome = join(dir, 'dsh-home')
  mkdirSync(join(dshHome, 'skills'), { recursive: true })
  const h = makeManagerHarness({
    dir,
    skipDefaultSkills: true,
    env: { DSH_HOME: dshHome },
    sources: ({ extra }) => [
      { id: 'home-dot-dsh', path: '~/.dsh/skills', source: 'user-dsh', rank: 350 },
      { id: 'dsh-home', path: join(dshHome, 'skills'), source: 'user-dsh', rank: 350 },
      { id: 'extra', path: extra, source: 'user-dsh', rank: 350 },
    ],
  })
  try {
    const st = h.manager.getState()
    assert.equal(st.sources.find(s => s.id === 'home-dot-dsh').protected, false)
    assert.equal(st.sources.find(s => s.id === 'dsh-home').protected, true)
    assert.equal(st.sources.find(s => s.id === 'extra').protected, false)
    await rejectsWith(h.manager.removeSource({ id: 'dsh-home' }), 'protected-source')
    assert.equal(h.edits.length, 0)
    const removed = await h.manager.removeSource({ id: 'home-dot-dsh' })
    assert.equal(removed.result.id, 'home-dot-dsh')
  } finally {
    h.cleanup()
  }
})

test('install-skill copies a validated directory, skips .git, and replaces via trash', async () => {
  const h = makeManagerHarness()
  try {
    const incoming = join(h.dir, 'incoming')
    const inputDir = makeIncoming(incoming, 'my-skill', {
      version: '3.0.0',
      body: 'new body v1',
      extraFiles: { 'assets/a.txt': 'asset', '.git/config': '[core]\n', '.git/hooks/x': 'ignore' },
    })
    const installed = await h.manager.installSkill({ path: inputDir, sourceId: 'user' })
    assert.deepEqual(installed.result, { name: 'my-skill', target: join(h.src, 'my-skill'), replaced: false })
    assert.equal(existsSync(join(h.src, 'my-skill', 'SKILL.md')), true)
    assert.equal(existsSync(join(h.src, 'my-skill', 'assets', 'a.txt')), true)
    assert.equal(existsSync(join(h.src, 'my-skill', '.git')), false)
    assert.equal(h.edits.length, 0, 'install does not rewrite the config')
    assert.ok(h.invalidations.n >= 1)
    const found = installed.state.skills.find(s => s.name === 'my-skill')
    assert.equal(found.version, '3.0.0')
    assert.equal(found.kind, 'directory')
    assert.equal(found.sourceId, 'user')
    assert.deepEqual(readdirSync(h.src).filter(n => n.startsWith('.skill-admin-')), [], 'no temp leftovers')

    await rejectsWith(h.manager.installSkill({ path: inputDir, sourceId: 'user' }), 'already-exists')
    assert.equal(existsSync(join(h.src, 'my-skill', 'assets', 'a.txt')), true, 'existing target untouched without replace')

    writeFileSync(join(inputDir, 'SKILL.md'), '---\nname: my-skill\ndescription: Installed v2.\nversion: 4.0.0\n---\n\nnew body v2\n', 'utf8')
    const replaced = await h.manager.installSkill({ path: inputDir, sourceId: 'user', replace: true })
    assert.equal(replaced.result.name, 'my-skill')
    assert.equal(replaced.result.target, join(h.src, 'my-skill'))
    assert.equal(replaced.result.replaced, true)
    assert.ok(replaced.result.trashedTo)
    assert.equal(basename(replaced.result.trashedTo), '2026-12-30T01-02-03-456Z-my-skill')
    assert.equal(existsSync(join(replaced.result.trashedTo, 'my-skill', 'SKILL.md')), true)
    assert.match(readFileSync(join(replaced.result.trashedTo, 'my-skill', 'SKILL.md'), 'utf8'), /new body v1/)
    assert.match(readFileSync(join(h.src, 'my-skill', 'SKILL.md'), 'utf8'), /new body v2/)
    assert.equal(replaced.state.skills.find(s => s.name === 'my-skill').version, '4.0.0')
    assert.deepEqual(readdirSync(h.src).filter(n => n.startsWith('.skill-admin-')), [])

    const incoming2 = makeIncoming(incoming, 'fresh-skill')
    const fresh = await h.manager.installSkill({ path: incoming2, sourceId: 'user', replace: true })
    assert.deepEqual(fresh.result, { name: 'fresh-skill', target: join(h.src, 'fresh-skill'), replaced: false })
  } finally {
    h.cleanup()
  }
})

test('install-skill replace preserves workspace rules and autoHooks (version update is not a delete)', async () => {
  const h = makeManagerHarness({
    workspaces: ({ dir }) => [{ path: join(dir, 'parent'), skills: ['my-skill'], autoHooks: ['my-skill'] }],
    hooks: { enabled: true, adapters: { impeccable: { enabled: false } } },
  })
  try {
    const incoming = join(h.dir, 'incoming')
    const input = makeIncoming(incoming, 'my-skill', { version: '1.0.0' })
    await h.manager.installSkill({ path: input, sourceId: 'user' })
    writeFileSync(join(input, 'SKILL.md'), '---\nname: my-skill\ndescription: v2\nversion: 2.0.0\n---\n\nbody\n')
    const replaced = await h.manager.installSkill({ path: input, sourceId: 'user', replace: true })
    assert.equal(replaced.result.replaced, true)
    assert.equal(h.edits.length, 0, 'replace install never rewrites rules/autoHooks')
    assert.deepEqual(h.state.workspaces[0].autoHooks, ['my-skill'])
    assert.deepEqual(h.state.workspaces[0].skills, ['my-skill'])
    assert.equal(replaced.state.skills.find(s => s.name === 'my-skill').version, '2.0.0')
  } finally {
    h.cleanup()
  }
})

test('install-skill rejects invalid input, symlinks, protected paths and file/size limits', async t => {
  const h = makeManagerHarness()
  try {
    const incoming = join(h.dir, 'incoming')
    mkdirSync(incoming, { recursive: true })
    const good = makeIncoming(incoming, 'good')

    await rejectsWith(h.manager.installSkill({ path: good, sourceId: 'nope' }), 'source-not-found')
    await rejectsWith(h.manager.installSkill({ path: join(h.dir, 'missing'), sourceId: 'user' }), 'install-invalid')
    await rejectsWith(h.manager.installSkill({ path: h.src, sourceId: 'user' }), 'protected-path')
    await rejectsWith(h.manager.installSkill({ path: join(h.src, 'impeccable'), sourceId: 'user' }), 'protected-path')
    await rejectsWith(h.manager.installSkill({ path: h.dir, sourceId: 'user' }), 'protected-path')

    const noSkillMd = join(incoming, 'no-skill')
    mkdirSync(noSkillMd, { recursive: true })
    writeFileSync(join(noSkillMd, 'readme.txt'), 'x')
    await rejectsWith(h.manager.installSkill({ path: noSkillMd, sourceId: 'user' }), 'install-invalid')

    const badFm = join(incoming, 'bad-fm')
    mkdirSync(badFm, { recursive: true })
    writeFileSync(join(badFm, 'SKILL.md'), '---\nname: Bad Name\ndescription: bad\n---\n\nbody')
    await rejectsWith(h.manager.installSkill({ path: badFm, sourceId: 'user' }), 'install-invalid')

    const noDesc = join(incoming, 'no-desc')
    mkdirSync(noDesc, { recursive: true })
    writeFileSync(join(noDesc, 'SKILL.md'), '---\nname: no-desc\n---\n\nbody')
    await rejectsWith(h.manager.installSkill({ path: noDesc, sourceId: 'user' }), 'install-invalid')

    const notDir = join(incoming, 'file.txt')
    writeFileSync(notDir, 'x')
    await rejectsWith(h.manager.installSkill({ path: notDir, sourceId: 'user' }), 'install-invalid')
    await rejectsWith(h.manager.installSkill({ path: '', sourceId: 'user' }), 'invalid-request')

    const hGhost = makeManagerHarness({ sources: ({ dir }) => [{ id: 'ghost', path: join(dir, 'ghost-src'), source: 'user-dsh', rank: 350 }] })
    try {
      await rejectsWith(hGhost.manager.installSkill({ path: good, sourceId: 'ghost' }), 'source-invalid')
    } finally {
      hGhost.cleanup()
    }

    // Symlink trees: reject both a symlink root and a nested symlink (skip only if OS refuses to create one).
    const linkRoot = join(incoming, 'root-link')
    let rootLinkOk = true
    try { symlinkSync(good, linkRoot, process.platform === 'win32' ? 'junction' : 'dir') } catch (e) { rootLinkOk = false; t.diagnostic(`root symlink skipped: ${e?.message ?? e}`) }
    if (rootLinkOk) await rejectsWith(h.manager.installSkill({ path: linkRoot, sourceId: 'user' }), 'install-invalid')

    const linkDir = join(incoming, 'with-link')
    mkdirSync(join(linkDir, 'nested'), { recursive: true })
    writeFileSync(join(linkDir, 'SKILL.md'), '---\nname: with-link\ndescription: Linked.\n---\n\nbody')
    let nestedLinkOk = true
    try { symlinkSync(good, join(linkDir, 'nested', 'link'), process.platform === 'win32' ? 'junction' : 'dir') } catch (e) { nestedLinkOk = false; t.diagnostic(`nested symlink skipped: ${e?.message ?? e}`) }
    if (nestedLinkOk) await rejectsWith(h.manager.installSkill({ path: linkDir, sourceId: 'user' }), 'install-invalid')

    // File count / byte limits (injected limits keep the test cheap).
    const many = makeIncoming(incoming, 'many')
    writeFileSync(join(many, 'b.txt'), 'b')
    writeFileSync(join(many, 'c.txt'), 'c')
    const hMany = makeManagerHarness({ maxFiles: 2 })
    try {
      await rejectsWith(hMany.manager.installSkill({ path: many, sourceId: 'user' }), 'install-invalid')
      assert.equal(existsSync(join(hMany.src, 'many')), false)
      assert.deepEqual(readdirSync(hMany.src).filter(n => n.startsWith('.skill-admin-')), [])
    } finally {
      hMany.cleanup()
    }
    const big = makeIncoming(incoming, 'big')
    writeFileSync(join(big, 'big.bin'), Buffer.alloc(128, 1))
    const hBytes = makeManagerHarness({ maxBytes: 64 })
    try {
      await rejectsWith(hBytes.manager.installSkill({ path: big, sourceId: 'user' }), 'install-invalid')
      assert.equal(existsSync(join(hBytes.src, 'big')), false)
    } finally {
      hBytes.cleanup()
    }
    assert.equal(INSTALL_LIMITS.maxFiles, 20000)
    assert.equal(INSTALL_LIMITS.maxBytes, 128 * 1024 * 1024)
    // Nothing leaked into the original source on failures.
    assert.deepEqual(readdirSync(h.src).filter(n => n.startsWith('.skill-admin-')), [])
  } finally {
    h.cleanup()
  }
})

test('install-skill rollback restores the old target and cleans temp files when copying fails', async () => {
  const base = makeManagerHarness()
  try {
    const incoming = join(base.dir, 'incoming')
    const inputDir = makeIncoming(incoming, 'roll-skill', { version: '1.0.0', body: 'old' })
    await base.manager.installSkill({ path: inputDir, sourceId: 'user' })
    writeFileSync(join(inputDir, 'SKILL.md'), '---\nname: roll-skill\ndescription: New.\nversion: 2.0.0\n---\n\nnew\n')
    let failOnce = true
    const failingFs = {
      ...fs,
      copyFileSync(from, to, ...rest) {
        if (failOnce) {
          failOnce = false
          throw new Error('injected copy failure')
        }
        return fs.copyFileSync(from, to, ...rest)
      },
    }
    const h2 = makeManagerHarness({
      dir: base.dir,
      fsImpl: failingFs,
      skipDefaultSkills: true,
      sources: () => [{ id: 'user', path: base.src, source: 'user-dsh', rank: 350 }],
    })
    try {
      await rejectsWith(h2.manager.installSkill({ path: inputDir, sourceId: 'user', replace: true }), 'write-failed')
      assert.match(readFileSync(join(base.src, 'roll-skill', 'SKILL.md'), 'utf8'), /old/, 'old target restored')
      assert.deepEqual(readdirSync(base.src).filter(n => n.startsWith('.skill-admin-')), [], 'temp copy cleaned up')
      const trashRoot = join(h2.homeDir, '.dsh', 'skill-admin', 'trash')
      assert.equal(existsSync(trashRoot) ? readdirSync(trashRoot).length : 0, 0, 'trash container removed after restore')
    } finally {
      h2.cleanup()
    }
  } finally {
    base.cleanup()
  }
})

test('delete-skill moves directory and flat skills to the trash and only touches the winning source', async () => {
  const h = makeManagerHarness({
    sources: ({ src, extra }) => [
      { id: 'user', path: src, source: 'user-dsh', rank: 350 },
      { id: 'extra', path: extra, source: 'custom', rank: 360 },
    ],
  })
  try {
    makeSkill(h.extra, 'other', { version: '9.9.9', flat: true })
    const flat = await h.manager.deleteSkill({ name: 'other' })
    assert.equal(flat.result.name, 'other')
    assert.equal(flat.result.autoHooksCleared, false)
    assert.equal(flat.result.trashedTo, join(h.homeDir, '.dsh', 'skill-admin', 'trash', '2026-12-30T01-02-03-456Z-other'))
    assert.equal(existsSync(join(flat.result.trashedTo, 'other.md')), true)
    assert.match(readFileSync(join(flat.result.trashedTo, 'other.md'), 'utf8'), /Test skill other/)
    assert.equal(existsSync(join(h.src, 'other.md')), false)
    assert.equal(existsSync(join(h.extra, 'other.md')), true, 'shadowed duplicate in later source is untouched')
    assert.equal(flat.state.skills.some(s => s.name === 'other' && s.sourceId === 'extra'), true, 'next source winner appears')
    assert.equal(h.edits.length, 0, 'delete does not rewrite workspace rules')
    assert.deepEqual(flat.state.workspaces, [{ path: h.ws, key: matchKey(h.ws), skills: ['impeccable'], autoHooks: [] }])

    const dirDelete = await h.manager.deleteSkill({ name: 'impeccable' })
    assert.equal(dirDelete.result.autoHooksCleared, false)
    assert.equal(existsSync(join(h.src, 'impeccable')), false)
    assert.equal(existsSync(join(dirDelete.result.trashedTo, 'impeccable', 'SKILL.md')), true)
    assert.equal(dirDelete.state.skills.some(s => s.name === 'impeccable'), false)

    await rejectsWith(h.manager.deleteSkill({ name: 'nope' }), 'skill-not-found')
    await rejectsWith(h.manager.deleteSkill({ name: '' }), 'invalid-request')
  } finally {
    h.cleanup()
  }
})

test('delete-skill clears autoHooks from every rule before moving files and reports autoHooksCleared', async () => {
  const h = makeManagerHarness({
    workspaces: ({ dir }) => [
      { path: join(dir, 'parent'), skills: ['impeccable', 'other'], autoHooks: ['impeccable'] },
      { path: join(dir, 'second'), skills: ['impeccable'], autoHooks: ['impeccable'] },
      { path: join(dir, 'third'), skills: ['other'], autoHooks: ['other'] },
    ],
    hooks: { enabled: true, adapters: { impeccable: { enabled: true } } },
  })
  try {
    const out = await h.manager.deleteSkill({ name: 'impeccable' })
    assert.equal(out.result.name, 'impeccable')
    assert.equal(out.result.autoHooksCleared, true)
    assert.ok(out.result.trashedTo)
    assert.equal(existsSync(join(h.src, 'impeccable')), false)
    assert.equal(existsSync(join(out.result.trashedTo, 'impeccable', 'SKILL.md')), true)
    assert.equal(h.edits.length, 1)
    assert.deepEqual(Object.keys(h.edits[0].patch).sort(), ['hooks', 'workspaces'])
    const cleared = h.edits[0].patch.workspaces
    assert.deepEqual(cleared.find(w => w.path === join(h.dir, 'parent')).autoHooks, [])
    assert.deepEqual(cleared.find(w => w.path === join(h.dir, 'second')).autoHooks, [])
    assert.deepEqual(cleared.find(w => w.path === join(h.dir, 'third')).autoHooks, ['other'])
    assert.deepEqual(cleared.find(w => w.path === join(h.dir, 'parent')).skills, ['impeccable', 'other'], 'skills visibility switches are preserved')
    assert.deepEqual(cleared.find(w => w.path === join(h.dir, 'second')).skills, ['impeccable'])
    assert.equal(h.edits[0].patch.hooks.enabled, true, 'remaining autoHook other keeps hooks enabled')
    assert.equal(h.edits[0].patch.hooks.adapters.impeccable.enabled, false, 'impeccable adapter authorization is cleared')
    assert.equal(out.state.config.hooksEnabled, true)
    assert.equal(out.state.adapters.find(a => a.id === 'impeccable').configEnabled, false)
    assert.deepEqual(out.state.workspaces.find(w => w.path === join(h.dir, 'parent')).autoHooks, [])
    assert.deepEqual(out.state.workspaces.find(w => w.path === join(h.dir, 'second')).autoHooks, [])

    const out2 = await h.manager.deleteSkill({ name: 'other' })
    assert.equal(out2.result.autoHooksCleared, true)
    assert.equal(h.edits.length, 2)
    assert.deepEqual(Object.keys(h.edits[1].patch).sort(), ['hooks', 'workspaces'])
    assert.equal(h.edits[1].patch.hooks.enabled, false)
    assert.equal(h.edits[1].patch.hooks.adapters.impeccable.enabled, false)
    assert.deepEqual(h.edits[1].patch.workspaces.find(w => w.path === join(h.dir, 'third')).autoHooks, [])
    assert.equal(out2.state.config.hooksEnabled, false, 'state reflects the cleared autoHooks')
    assert.equal(out2.state.adapters.find(a => a.id === 'impeccable').configEnabled, false)
  } finally {
    h.cleanup()
  }
})

test('delete-skill does not move files when the autoHooks write fails; no edit when nothing to clear', async () => {
  const h = makeManagerHarness({
    workspaces: ({ dir }) => [{ path: join(dir, 'parent'), skills: ['impeccable'], autoHooks: ['impeccable'] }],
    hooks: { enabled: true, adapters: { impeccable: { enabled: true } } },
  })
  try {
    h.editor.edit = async () => { throw new Error('editor down') }
    await rejectsWith(h.manager.deleteSkill({ name: 'impeccable' }), 'write-failed')
    assert.equal(existsSync(join(h.src, 'impeccable', 'SKILL.md')), true, 'file remains when config write fails')
    assert.equal(h.edits.length, 0)
    const trashRoot = join(h.homeDir, '.dsh', 'skill-admin', 'trash')
    assert.equal(existsSync(trashRoot) ? readdirSync(trashRoot).length : 0, 0, 'nothing moved to trash')
    assert.deepEqual(h.state.workspaces[0].autoHooks, ['impeccable'], 'config untouched')
  } finally {
    h.cleanup()
  }

  const hNoEditor = makeManagerHarness({
    ctx: null,
    workspaces: ({ dir }) => [{ path: join(dir, 'parent'), skills: ['impeccable'], autoHooks: ['impeccable'] }],
  })
  try {
    await rejectsWith(hNoEditor.manager.deleteSkill({ name: 'impeccable' }), 'config-unavailable')
    assert.equal(existsSync(join(hNoEditor.src, 'impeccable', 'SKILL.md')), true)
  } finally {
    hNoEditor.cleanup()
  }

  const h2 = makeManagerHarness({
    workspaces: ({ dir }) => [{ path: join(dir, 'parent'), skills: ['impeccable'], autoHooks: [] }],
  })
  try {
    const out = await h2.manager.deleteSkill({ name: 'impeccable' })
    assert.equal(out.result.autoHooksCleared, false)
    assert.equal(h2.edits.length, 0, 'no configEditor.edit when no autoHooks contain the skill')
    assert.equal(existsSync(join(h2.src, 'impeccable')), false)
    assert.equal(existsSync(join(out.result.trashedTo, 'impeccable', 'SKILL.md')), true)
  } finally {
    h2.cleanup()
  }
})

test('delete-skill falls back to copy+rm on EXDEV; resolveDeleteTarget refuses paths outside the source root', async () => {
  const h = makeManagerHarness()
  try {
    const target = join(h.src, 'impeccable')
    const exdevFs = {
      ...fs,
      renameSync(from, to, ...rest) {
        if (from === target) {
          const err = new Error('cross-device link')
          err.code = 'EXDEV'
          throw err
        }
        return fs.renameSync(from, to, ...rest)
      },
    }
    const h2 = makeManagerHarness({
      dir: h.dir,
      fsImpl: exdevFs,
      skipDefaultSkills: true,
      sources: () => [{ id: 'user', path: h.src, source: 'user-dsh', rank: 350 }],
    })
    try {
      const out = await h2.manager.deleteSkill({ name: 'impeccable' })
      assert.equal(existsSync(target), false)
      assert.equal(existsSync(join(out.result.trashedTo, 'impeccable', 'SKILL.md')), true)
    } finally {
      h2.cleanup()
    }
  } finally {
    h.cleanup()
  }

  const root = resolve('/tmp/skill-admin-src')
  const dirSkill = join(root, 'a')
  const flatFile = join(root, 'b.md')
  assert.equal(resolveDeleteTarget({ dirPath: dirSkill, filePath: join(dirSkill, 'SKILL.md') }, root), dirSkill)
  assert.equal(resolveDeleteTarget({ dirPath: root, filePath: flatFile }, root), flatFile)
  const isProtected = err => err instanceof ManagerError && err.code === 'protected-path'
  assert.throws(() => resolveDeleteTarget({ dirPath: resolve('/tmp/skill-admin-outside', 'a'), filePath: resolve('/tmp/skill-admin-outside', 'a', 'SKILL.md') }, root), isProtected)
  assert.throws(() => resolveDeleteTarget({ dirPath: root, filePath: root }, root), isProtected)
  assert.throws(() => resolveDeleteTarget({ dirPath: join(root, '..', 'escaped'), filePath: join(root, '..', 'escaped', 'SKILL.md') }, root), isProtected)
  assert.throws(() => resolveDeleteTarget(null, root), err => err instanceof ManagerError && err.code === 'skill-not-found')
})

test('writes go through configEditor.edit with minimal patches and preserve raw config fields', async () => {
  const h = makeManagerHarness({ workspaces: [], rawCurrent: { enabled: true, providerName: 'skill-admin', customField: 'keep-me' } })
  try {
    await h.manager.act({ type: 'set-skill', skill: 'impeccable', workspacePath: h.ws, enabled: true })
    assert.deepEqual(h.edits[0].entry, { id: 'skill-admin' })
    const p = h.edits[0].patch
    assert.equal(p.customField, 'keep-me')
    assert.equal(p.enabled, true)
    assert.deepEqual(Object.keys(p).filter(k => !['enabled', 'providerName', 'customField'].includes(k)).sort(), ['hooks', 'workspaces'])
    await h.manager.addSource({ path: h.extra })
    const sourcePatch = h.edits[1].patch
    assert.equal(sourcePatch.customField, 'keep-me')
    assert.deepEqual(Object.keys(sourcePatch).filter(k => !['enabled', 'providerName', 'customField'].includes(k)), ['sources'])
  } finally {
    h.cleanup()
  }
})

test('configEditor unavailability and write failures map to ManagerError', async () => {
  const h = makeManagerHarness({ ctx: null, workspaces: [] })
  try {
    await rejectsWith(h.manager.setSkill({ skill: 'impeccable', workspacePath: h.ws, enabled: true }), 'config-unavailable')
    assert.equal(h.edits.length, 0)
    assert.deepEqual(h.state.workspaces, [], 'failed write leaves config untouched')
    await rejectsWith(h.manager.setSkill({ skill: 'nope', workspacePath: h.ws, enabled: true }), 'skill-not-found')
  } finally {
    h.cleanup()
  }
  const h2 = makeManagerHarness({})
  try {
    h2.editor.edit = async () => { throw new Error('editor exploded') }
    await rejectsWith(h2.manager.addSource({ path: h2.extra }), 'write-failed')
    assert.equal(h2.state.sources.length, 1)
  } finally {
    h2.cleanup()
  }
  const h3 = makeManagerHarness({})
  try {
    delete h3.ctx.fiber.entry
    await rejectsWith(h3.manager.addSource({ path: h3.extra }), 'config-unavailable')
  } finally {
    h3.cleanup()
  }
})

test('write actions are serialized in one promise queue; failures do not stall it', async () => {
  let active = 0
  let maxActive = 0
  const h = makeManagerHarness({
    workspaces: [],
    async onEdit() {
      active++
      maxActive = Math.max(maxActive, active)
      await new Promise(r => setTimeout(r, 25))
      active--
    },
  })
  try {
    const p1 = h.manager.act({ type: 'set-skill', skill: 'impeccable', workspacePath: h.ws, enabled: true })
    const p2 = h.manager.act({ type: 'set-skill', skill: 'other', workspacePath: h.ws, enabled: true })
    const bad = h.manager.act({ type: 'set-skill', skill: 'missing', workspacePath: h.ws, enabled: true })
    const p3 = h.manager.setHook({ skill: 'impeccable', workspacePath: h.ws, automatic: true })
    const [r1, r2, r3] = await Promise.all([p1, p2, p3])
    await rejectsWith(bad, 'skill-not-found')
    assert.equal(maxActive, 1, 'actions must never overlap')
    assert.deepEqual(r1.state.workspaces[0].skills, ['impeccable'])
    assert.deepEqual(r2.state.workspaces[0].skills, ['impeccable', 'other'])
    assert.deepEqual(r3.state.workspaces[0].autoHooks, ['impeccable'])
    assert.equal(r3.state.config.hooksEnabled, true)
    assert.equal(h.edits.length, 3)
  } finally {
    h.cleanup()
  }
})

test('unknown actions and malformed request bodies are invalid-request/unknown-action', async () => {
  const h = makeManagerHarness()
  try {
    await rejectsWith(h.manager.act({ type: 'no-such-action' }), 'unknown-action')
    await rejectsWith(h.manager.act({ type: 'set-skill' }), 'invalid-request')
    await rejectsWith(h.manager.act({ type: 'set-hook', skill: 'impeccable' }), 'workspace-required')
    assert.equal(h.edits.length, 0)
  } finally {
    h.cleanup()
  }
})
