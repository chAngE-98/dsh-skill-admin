import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { normalizeConfig, policyFor, isInsidePath, ConfigError, createLiveConfig, readLiveConfig, matchKey } from '../src/config.js'
import { createRegistry, scanSource, allowedSkillSet, isSkillVisible } from '../src/registry.js'
import { mkTmpDir, rmTmp, makeSkill } from './helpers.js'

function fixture() {
  const dir = mkTmpDir('test-registry-')
  const srcA = join(dir, 'srcA')
  const srcB = join(dir, 'srcB')
  const ws1 = join(dir, 'work', 'alpha')
  const nested = join(ws1, 'nested')
  const other = join(dir, 'other')
  mkdirSync(srcA, { recursive: true })
  mkdirSync(srcB, { recursive: true })
  mkdirSync(nested, { recursive: true })
  mkdirSync(other, { recursive: true })
  const alphaFile = makeSkill(srcA, 'alpha', { version: '1.0.0', description: 'Alpha > folded\n description', disableModel: true, userInvocable: true })
  makeSkill(srcA, 'shared', { version: '1.0.0-from-A', body: 'A wins.\n' })
  makeSkill(srcA, 'gamma', { version: '2.0.0', disableModel: false, userInvocable: false })
  makeSkill(srcB, 'shared', { version: '1.0.0-from-B', body: 'B loses.\n' })
  makeSkill(srcB, 'beta', { version: '0.5.0', flat: true })
  writeFileSync(join(srcA, 'broken-skill.md'), '---\nname: broken\n---\nbody', 'utf8')
  writeFileSync(join(srcA, 'notes.txt'), 'ignored', 'utf8')
  return { dir, srcA, srcB, ws1, nested, other, alphaFile }
}

test('normalizeConfig fills documented defaults', () => {
  const c = normalizeConfig({})
  assert.equal(c.enabled, true)
  assert.equal(c.providerName, 'skill-admin')
  assert.deepEqual(c.sources, [{ id: 'user', path: '~/.dsh/skills', source: 'user-dsh', rank: 350 }])
  assert.deepEqual(c.policy, { modelInvocable: false, userInvocable: true, overrides: {} })
  assert.deepEqual(c.workspaces, [])
  assert.deepEqual(c.defaultSkills, [], 'v2 default is deny-all')
  assert.equal(c.hooks.enabled, false)
  assert.equal(c.hooks.maxAdvisoriesPerTurn, 3)
  assert.equal(c.hooks.adapters.impeccable, undefined)
  assert.equal('workspaces' in c.hooks, false, 'legacy hooks.workspaces is removed')
})

test('normalizeConfig rejects invalid values with clear errors', () => {
  assert.throws(() => normalizeConfig({ providerName: 'runtime' }), ConfigError)
  assert.throws(() => normalizeConfig({ providerName: 'Bad Name' }), ConfigError)
  assert.throws(() => normalizeConfig({ sources: [{ id: 'x' }] }), /path/)
  assert.throws(() => normalizeConfig({ sources: [{ id: 'x', path: '/a' }, { id: 'x', path: '/b' }] }), /duplicated/)
  assert.throws(() => normalizeConfig({ hooks: { maxAdvisoriesPerTurn: 0 } }), /maxAdvisoriesPerTurn/)
  assert.throws(() => normalizeConfig({ hooks: { adapters: { x: { enabled: 'yes' } } } }), /enabled/)
  assert.throws(() => normalizeConfig({ workspaces: [{ path: '/x', skills: 'all' }] }), /skills/)
  assert.throws(() => normalizeConfig({ workspaces: [{ path: '/x', skills: [], autoHooks: 'impeccable' }] }), /autoHooks/)
  assert.throws(() => normalizeConfig({ workspaces: [{ path: '/x', skills: [], autoHooks: ['a', 1] }] }), /autoHooks/)
})

test('normalizeConfig v2 autoHooks defaults/dedupes and ignores legacy hook whitelists', () => {
  const c = normalizeConfig({
    workspaces: [
      { path: '/w', skills: ['a'] },
      { path: '/w2', skills: '*', autoHooks: ['a', 'b', 'a'] },
    ],
    hooks: {
      enabled: false,
      workspaces: ['/legacy'],
      adapters: { impeccable: { enabled: false, workspaces: ['/legacy'] } },
    },
  })
  assert.deepEqual(c.workspaces[0], { path: '/w', skills: ['a'], autoHooks: [] })
  assert.deepEqual(c.workspaces[1], { path: '/w2', skills: '*', autoHooks: ['a', 'b'] })
  assert.equal('workspaces' in c.hooks, false)
  assert.equal('workspaces' in c.hooks.adapters.impeccable, false)
  assert.equal(c.hooks.adapters.impeccable.enabled, false)
})

test('policyFor merges per-skill overrides onto defaults', () => {
  const c = normalizeConfig({ policy: { overrides: { alpha: { modelInvocable: true } } } })
  assert.deepEqual(policyFor('alpha', c), { modelInvocable: true, userInvocable: true })
  assert.deepEqual(policyFor('other', c), { modelInvocable: false, userInvocable: true })
})

test('workspace path matching is segment-aware and case-insensitive on Windows', () => {
  const base = resolve('work', 'proj')
  assert.equal(isInsidePath(join(base, 'src'), base), true)
  assert.equal(isInsidePath(resolve('work', 'proj2'), base), false)
  if (process.platform === 'win32') {
    assert.equal(isInsidePath('c:\\work\\PROJ\\src', 'C:\\Work\\proj'), true)
    assert.equal(isInsidePath('c:\\work\\PROJ2', 'C:\\Work\\proj'), false)
  } else {
    assert.equal(isInsidePath('/work/PROJ/src', '/Work/proj'), false, 'POSIX paths are case-sensitive')
  }
})

test('scanSource discovers directory and flat skills, sorts, warns on bad files, dedupes inside source', () => {
  const f = fixture()
  try {
    const src = { id: 'A', path: f.srcA, source: 'user-dsh', rank: 350 }
    const result = scanSource(src)
    assert.equal(result.exists, true)
    assert.deepEqual(result.skills.map(s => s.name), ['alpha', 'gamma', 'shared'])
    assert.equal(result.skills[0].description, 'Alpha > folded description')
    assert.equal(result.skills[0].upstreamVersion, '1.0.0')
    assert.ok(result.warnings.some(w => w.message.includes('missing frontmatter.description')))
    const flat = scanSource({ id: 'B', path: f.srcB, source: 'custom', rank: 350 })
    assert.deepEqual(flat.skills.map(s => s.name), ['beta', 'shared'])
    assert.equal(flat.skills[0].filePath, join(f.srcB, 'beta.md'))
    assert.equal(flat.skills[0].dirPath, f.srcB)
  } finally { rmTmp(f.dir) }
})

test('provider lists every parsed candidate; hidden ones get non-invocable invocation', async () => {
  const f = fixture()
  const config = normalizeConfig({
    sources: [{ id: 'A', path: f.srcA, source: 'user-dsh', rank: 350 }, { id: 'B', path: f.srcB, source: 'custom', rank: 350 }],
    workspaces: [
      { path: f.ws1, skills: ['alpha', 'shared', 'gamma'] },
      { path: f.nested, skills: ['shared'] },
    ],
    defaultSkills: ['alpha'],
    policy: { overrides: { alpha: { modelInvocable: true } } },
  })
  const registry = createRegistry({ config, watch: false })
  const control = { signal: new AbortController().signal, invalidate() {} }
  const provider = registry.providerFor(control)
  try {
    assert.equal(provider.name, 'skill-admin')
    const allNames = ['alpha', 'beta', 'gamma', 'shared']
    const ws1 = await provider.list({ cwd: f.ws1 })
    assert.deepEqual(ws1.map(s => s.name).sort(), allNames, 'all parsed candidates are returned, not only exposed ones')
    const alpha = ws1.find(s => s.name === 'alpha')
    const gamma = ws1.find(s => s.name === 'gamma')
    const shared = ws1.find(s => s.name === 'shared')
    const beta = ws1.find(s => s.name === 'beta')
    assert.deepEqual(alpha.invocation, { modelInvocable: true, userInvocable: true })
    assert.deepEqual(gamma.invocation, { modelInvocable: false, userInvocable: true }, 'unified policy overrides frontmatter')
    assert.deepEqual(beta.invocation, { modelInvocable: false, userInvocable: false }, 'unselected skill stays as a shadowing candidate')
    assert.equal(beta.rank, 350)
    assert.equal(beta.provider, 'skill-admin')
    assert.equal(gamma.metadata.upstreamInvocation.modelInvocable, true, 'upstream flags preserved in metadata')
    assert.equal(shared.metadata.sourceId, 'A', 'earlier source wins duplicate')
    assert.equal(shared.provider, 'skill-admin')
    assert.equal(shared.resourceBase.kind, 'directory')
    assert.equal(shared.resourceBase.path, join(f.srcA, 'shared'))
    assert.equal(shared.path, join(f.srcA, 'shared', 'SKILL.md'))
    assert.equal(shared.rank, 350)
    assert.equal(alpha.description, 'Alpha > folded description')

    const nested = await provider.list({ cwd: f.nested })
    assert.deepEqual(nested.map(s => s.name).sort(), allNames, 'longest workspace prefix wins without dropping hidden candidates')
    assert.deepEqual(nested.find(s => s.name === 'shared').invocation, { modelInvocable: false, userInvocable: true })
    const nestedAlpha = nested.find(s => s.name === 'alpha')
    assert.deepEqual(nestedAlpha.invocation, { modelInvocable: false, userInvocable: false }, 'policy overrides cannot bypass hidden state')

    const other = await provider.list({ cwd: f.other })
    assert.deepEqual(other.map(s => s.name).sort(), allNames, 'defaultSkills applies when no workspace matches')
    assert.deepEqual(other.find(s => s.name === 'alpha').invocation, { modelInvocable: true, userInvocable: true }, 'visible defaultSkills candidate uses policy')
    assert.deepEqual(other.find(s => s.name === 'gamma').invocation, { modelInvocable: false, userInvocable: false })
    const none = await provider.list({})
    assert.deepEqual(none.map(s => s.name).sort(), allNames)
    assert.deepEqual(none.find(s => s.name === 'alpha').invocation, { modelInvocable: true, userInvocable: true })
    assert.deepEqual(none.find(s => s.name === 'shared').invocation, { modelInvocable: false, userInvocable: false })

    const def = await provider.get(shared)
    assert.equal(def.name, 'shared')
    assert.equal(def.content, 'A wins.')
    assert.deepEqual(def.invocation, { modelInvocable: false, userInvocable: true })

    const hiddenDef = await provider.get(nestedAlpha)
    assert.ok(hiddenDef, 'hidden candidate still loads its definition')
    assert.equal(hiddenDef.name, 'alpha')
    assert.ok(hiddenDef.content.includes('Test body for alpha.'))
    assert.deepEqual(hiddenDef.invocation, { modelInvocable: false, userInvocable: false }, 'get() must not bypass hidden state')
    const visibleAlpha = other.find(s => s.name === 'alpha')
    const visibleAlphaDef = await provider.get(visibleAlpha)
    assert.deepEqual(visibleAlphaDef.invocation, visibleAlpha.invocation)
    assert.deepEqual(visibleAlphaDef.invocation, { modelInvocable: true, userInvocable: true })
    const legacy = await provider.get({ ...shared, invocation: undefined })
    assert.deepEqual(legacy.invocation, { modelInvocable: false, userInvocable: true }, 'missing candidate invocation falls back to policyFor')

    assert.equal(await provider.get({ ...shared, name: 'stale-name' }), undefined)
    assert.equal(await provider.get({ name: 'x', locator: { path: join(f.srcA, 'missing', 'SKILL.md') } }), undefined)
  } finally {
    registry.close()
    rmTmp(f.dir)
  }
})

test('default deny returns shadowing candidates with both flags off, beating native rank 400', async () => {
  const f = fixture()
  const config = normalizeConfig({
    sources: [{ id: 'A', path: f.srcA, source: 'user-dsh', rank: 350 }],
    policy: { overrides: { alpha: { modelInvocable: true, userInvocable: true }, shared: { modelInvocable: true, userInvocable: true } } },
  })
  const registry = createRegistry({ config, watch: false })
  const provider = registry.providerFor({ signal: new AbortController().signal, invalidate() {} })
  try {
    for (const options of [{ cwd: f.ws1 }, { cwd: f.other }, {}]) {
      const list = await provider.list(options)
      assert.deepEqual(list.map(s => s.name).sort(), ['alpha', 'gamma', 'shared'])
      for (const s of list) {
        assert.deepEqual(s.invocation, { modelInvocable: false, userInvocable: false }, `${s.name} hidden at ${JSON.stringify(options)}`)
      }
    }
    // Simulated DSH merge: plugin rank 350 candidate outranks the native user-dsh rank 400 one.
    const pluginAlpha = (await provider.list({ cwd: f.other })).find(s => s.name === 'alpha')
    const native = {
      name: 'alpha',
      provider: 'user-dsh',
      rank: 400,
      source: 'user-dsh',
      invocation: { modelInvocable: true, userInvocable: true },
    }
    const merged = [native, pluginAlpha].sort((a, b) => a.rank - b.rank)
    const winner = merged.find(c => c.name === 'alpha')
    assert.equal(winner.provider, 'skill-admin')
    assert.equal(winner.rank, 350)
    assert.ok(winner.rank < native.rank)
    assert.deepEqual(winner.invocation, { modelInvocable: false, userInvocable: false }, 'higher-rank hidden candidate shadows the native candidate')
  } finally {
    registry.close()
    rmTmp(f.dir)
  }
})

test('workspace rules expose their skills; "*" exposes all; defaultSkills [] exposes none', () => {
  const c = normalizeConfig({ defaultSkills: [] })
  assert.equal(allowedSkillSet('/anywhere', c).size, 0)
  assert.equal(isSkillVisible('alpha', '/anywhere', c), false)
  const c2 = normalizeConfig({ workspaces: [{ path: '/w', skills: '*' }] })
  assert.equal(allowedSkillSet('/w/sub', c2), null)
  assert.equal(isSkillVisible('anything', '/w/sub', c2), true)
  const defaults = normalizeConfig({})
  assert.equal(isSkillVisible('alpha', '/anywhere', defaults), false, 'v2 default deny')
  const override = normalizeConfig({ defaultSkills: '*' })
  assert.equal(isSkillVisible('alpha', '/anywhere', override), true)
})

test('createLiveConfig reads volatile refs on every property access (no restart)', async () => {
  const f = fixture()
  let sourcesValue = [{ id: 'A', path: f.srcA, source: 'user-dsh', rank: 350 }]
  let workspacesValue = [{ path: f.ws1, skills: ['alpha'], autoHooks: [] }]
  let hooksValue = { enabled: false, adapters: { impeccable: { enabled: false } } }
  const raw = {
    enabled: true,
    providerName: 'skill-admin',
    sources: { get: () => sourcesValue },
    workspaces: { get: () => workspacesValue },
    hooks: { get: () => hooksValue },
    defaultSkills: [],
  }
  const live = createLiveConfig(raw)
  assert.deepEqual(live.sources.map(s => s.id), ['A'])
  assert.deepEqual(live.workspaces[0].autoHooks, [])
  assert.deepEqual(readLiveConfig(live).defaultSkills, [])
  const registry = createRegistry({ config: live, watch: false })
  const control = { signal: new AbortController().signal, invalidate() {} }
  const provider = registry.providerFor(control)
  try {
    const initialList = await provider.list({ cwd: f.ws1 })
    assert.deepEqual(initialList.map(s => s.name).sort(), ['alpha', 'gamma', 'shared'])
    assert.deepEqual(initialList.find(s => s.name === 'alpha').invocation, { modelInvocable: false, userInvocable: true })
    assert.deepEqual(initialList.find(s => s.name === 'gamma').invocation, { modelInvocable: false, userInvocable: false })
    // Simulate a configEditor write updating the volatile refs without restarting.
    sourcesValue = [{ id: 'A', path: f.srcA, source: 'user-dsh', rank: 350 }, { id: 'B', path: f.srcB, source: 'user-dsh', rank: 350 }]
    workspacesValue = [{ path: f.ws1, skills: ['alpha', 'beta'], autoHooks: ['alpha'] }]
    hooksValue = { enabled: true, adapters: { impeccable: { enabled: true } } }
    const updatedList = await provider.list({ cwd: f.ws1 })
    assert.deepEqual(updatedList.map(s => s.name).sort(), ['alpha', 'beta', 'gamma', 'shared'])
    assert.deepEqual(updatedList.find(s => s.name === 'alpha').invocation, { modelInvocable: false, userInvocable: true })
    assert.deepEqual(updatedList.find(s => s.name === 'beta').invocation, { modelInvocable: false, userInvocable: true })
    assert.deepEqual(updatedList.find(s => s.name === 'gamma').invocation, { modelInvocable: false, userInvocable: false })
    assert.equal(live.hooks.enabled, true)
    assert.deepEqual(live.workspaces[0].autoHooks, ['alpha'])
    assert.equal(matchKey(live.workspaces[0].path), matchKey(f.ws1))
    // Non-volatile fields remain plain values.
    const plain = createLiveConfig({ enabled: true, defaultSkills: ['alpha'] })
    assert.deepEqual(plain.defaultSkills, ['alpha'])
  } finally {
    registry.close()
    rmTmp(f.dir)
  }
})

test('resolveForHook reports availability, workspace denial and missing skill', () => {
  const f = fixture()
  const config = normalizeConfig({
    sources: [{ id: 'A', path: f.srcA, source: 'user-dsh', rank: 350 }],
    workspaces: [{ path: f.ws1, skills: ['alpha'] }],
    defaultSkills: [],
  })
  const registry = createRegistry({ config, watch: false })
  try {
    const ok = registry.resolveForHook('alpha', f.ws1)
    assert.equal(ok.available, true)
    assert.equal(ok.skill.dirPath, join(f.srcA, 'alpha'))
    assert.equal(ok.skill.upstreamVersion, '1.0.0')
    const denied = registry.resolveForHook('alpha', f.other)
    assert.equal(denied.available, false)
    assert.equal(denied.reason, 'workspace')
    const missing = registry.resolveForHook('nope', f.ws1)
    assert.equal(missing.available, false)
    assert.equal(missing.reason, 'missing')
  } finally { rmTmp(f.dir) }
})

test('snapshot reports diagnostics and shadowed warnings', () => {
  const f = fixture()
  const config = normalizeConfig({
    sources: [{ id: 'A', path: f.srcA, source: 'user-dsh', rank: 350 }, { id: 'B', path: f.srcB, rank: 350 }, { id: 'C', path: join(f.dir, 'missing'), rank: 350 }],
    workspaces: [{ path: f.ws1, skills: ['alpha'] }],
  })
  const registry = createRegistry({ config, watch: false })
  try {
    const snap = registry.snapshot(f.ws1)
    assert.equal(snap.matchedWorkspace, f.ws1)
    assert.deepEqual(snap.allow, ['alpha'])
    assert.equal(snap.sources.length, 3)
    assert.equal(snap.sources[2].exists, false)
    assert.equal(snap.sources[0].skillCount, 3)
    assert.equal(snap.sources[1].shadowed, 1)
    assert.deepEqual(snap.skills.map(s => s.name).sort(), ['alpha', 'beta', 'gamma', 'shared'])
    assert.deepEqual(snap.skills.filter(s => s.visible).map(s => s.name), ['alpha'])
    assert.ok(snap.sources[0].warnings.some(w => w.message.includes('broken')))
  } finally { rmTmp(f.dir) }
})

test('watcher invalidates when a SKILL.md changes', async () => {
  const f = fixture()
  const config = normalizeConfig({
    sources: [{ id: 'A', path: f.srcA, rank: 350 }],
    workspaces: [{ path: f.ws1, skills: '*', autoHooks: [] }],
  })
  const registry = createRegistry({ config, watch: true, debounceMs: 30 })
  let invalidated = 0
  const provider = registry.providerFor({ signal: new AbortController().signal, invalidate() { invalidated++ } })
  try {
    await provider.list({ cwd: f.ws1 })
    writeFileSync(f.alphaFile, readFileSync(f.alphaFile, 'utf8').replace('Test body for alpha.', 'Changed body.'), 'utf8')
    const deadline = Date.now() + 2500
    while (invalidated === 0 && Date.now() < deadline) await new Promise(r => setTimeout(r, 40))
    assert.ok(invalidated > 0, 'invalidate should be called after editing SKILL.md')
    const def = await provider.get((await provider.list({ cwd: f.ws1 })).find(s => s.name === 'alpha'))
    assert.ok(def.content.includes('Changed body.'))
  } finally {
    registry.close()
    rmTmp(f.dir)
  }
})
