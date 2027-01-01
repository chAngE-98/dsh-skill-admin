import test from 'node:test'
import assert from 'node:assert/strict'
import fs, { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, sep } from 'node:path'
import { makeManagerHarness } from './helpers.js'
import { createFakeFetch, makeGithubFixture, makeSkillsShFixture } from './upstream-helpers.js'
import { ManagerError } from '../src/manager.js'

const SUBDIR = '.dsh/skills/impeccable'
const SHA = 'f'.repeat(40)

function skillDoc(name, version) {
  return `---\nname: ${name}\ndescription: Upstream ${name}.\nversion: ${version}\n---\n\n# ${name} ${version}\n`
}

function writeFiles(root, files) {
  for (const [rel, content] of Object.entries(files)) {
    const abs = join(root, ...rel.split('/'))
    mkdirSync(dirname(abs), { recursive: true })
    writeFileSync(abs, content)
  }
}

function readText(root, rel) {
  return readFileSync(join(root, ...rel.split('/')), 'utf8')
}

function stagingLeftovers(root) {
  return readdirSync(root).filter(name => name.startsWith('.skill-admin-staging-'))
}

function fsError(code) {
  const err = new Error(`${code}: simulated filesystem error`)
  err.code = code
  return err
}

function makeFsController() {
  const calls = { rename: [], rm: [], chmod: [] }
  let onRename = null
  let onRm = null
  let onCopy = null
  const fsImpl = new Proxy(fs, {
    get(obj, prop) {
      if (prop === 'renameSync') {
        return (from, to, ...rest) => {
          calls.rename.push({ from: String(from), to: String(to) })
          if (onRename) {
            const failure = onRename(String(from), String(to))
            if (failure) throw failure
          }
          return fs.renameSync(from, to, ...rest)
        }
      }
      if (prop === 'rmSync') {
        return (target, ...rest) => {
          calls.rm.push(String(target))
          if (onRm) {
            const failure = onRm(String(target))
            if (failure) throw failure
          }
          return fs.rmSync(target, ...rest)
        }
      }
      if (prop === 'copyFileSync') {
        return (from, to, ...rest) => {
          if (onCopy) {
            const failure = onCopy(String(from), String(to))
            if (failure) throw failure
          }
          return fs.copyFileSync(from, to, ...rest)
        }
      }
      if (prop === 'chmodSync') {
        return (target, mode) => {
          calls.chmod.push({ target: String(target), mode })
          return fs.chmodSync(target, mode)
        }
      }
      const value = obj[prop]
      return typeof value === 'function' ? value.bind(obj) : value
    },
  })
  return {
    fsImpl,
    calls,
    setRename(fn) { onRename = fn },
    setRm(fn) { onRm = fn },
    setCopy(fn) { onCopy = fn },
  }
}

function makeUpdateFake(relative, { extraTree = [] } = {}) {
  const files = Object.fromEntries(Object.entries(relative).map(([rel, content]) => [`${SUBDIR}/${rel}`, content]))
  const fixture = makeGithubFixture({ sha: SHA, files, extraTree })
  return { fixture, fake: createFakeFetch(fixture.handler) }
}

async function setUpstream(h, name = 'impeccable', upstream = null) {
  return h.manager.setUpstream({
    name,
    upstream: upstream ?? { kind: 'github', owner: 'pbakaus', repo: 'impeccable', subdir: SUBDIR },
  })
}

async function captureRejection(promise, check) {
  let error
  try {
    await promise
  } catch (e) {
    error = e
  }
  assert.ok(error, 'expected operation to reject')
  if (check) check(error)
  return error
}

// ---------------------------------------------------------------- P1-1 EXDEV

test('update keeps the complete trash copy and staging when EXDEV source removal fails', async () => {
  const relative = { 'SKILL.md': skillDoc('impeccable', '4.13.24'), 'new.txt': 'new' }
  const { fake } = makeUpdateFake(relative)
  const ctl = makeFsController()
  const h = makeManagerHarness({ fetchImpl: fake.fetchImpl, fsImpl: ctl.fsImpl, renameRetryDelayMs: 0 })
  try {
    const target = join(h.src, 'impeccable')
    writeFiles(target, { 'old-only.txt': 'old' })
    await setUpstream(h)
    const editsBefore = h.edits.length
    const invalidationsBefore = h.invalidations.n
    const trashRoot = join(h.homeDir, '.dsh', 'skill-admin', 'trash')
    let trashRmViolation = false
    ctl.setRename((from, to) => (from === target && to.includes('trash') ? fsError('EXDEV') : null))
    ctl.setRm(path => {
      if (path === trashRoot || path.startsWith(trashRoot + sep)) {
        trashRmViolation = true
      }
      if (path === target) {
        // Simulate a partial source deletion before the busy error.
        try { fs.rmSync(join(target, 'old-only.txt'), { force: true }) } catch { /* ignore */ }
        return fsError('EBUSY')
      }
      return null
    })
    const error = await captureRejection(h.manager.updateSkill({ name: 'impeccable' }), err => {
      assert.equal(err instanceof ManagerError, true)
      assert.equal(err.code, 'write-failed')
      assert.equal(err.status, 500)
    })
    const trashEntries = readdirSync(trashRoot)
    assert.equal(trashEntries.length, 1, 'complete trash copy is retained')
    const trashContainer = join(trashRoot, trashEntries[0])
    assert.equal(trashRmViolation, false, 'never deletes the complete trash copy')
    const oldCopy = join(trashContainer, 'impeccable')
    assert.match(readText(oldCopy, 'SKILL.md'), /version: 4\.13\.22/)
    assert.equal(readText(oldCopy, 'old-only.txt'), 'old', 'trash copy is complete even though source was partially removed')
    const staging = stagingLeftovers(h.src)
    assert.equal(staging.length, 1, 'staging is retained')
    const stageContainer = join(h.src, staging[0])
    const stagedSkillDir = join(stageContainer, 'impeccable')
    assert.match(readText(stagedSkillDir, 'SKILL.md'), /version: 4\.13\.24/)
    assert.equal(existsSync(join(target, 'SKILL.md')), true, 'old target was not swapped')
    assert.match(readText(target, 'SKILL.md'), /version: 4\.13\.22/)
    for (const p of [trashContainer, oldCopy, target, stageContainer, stagedSkillDir]) {
      assert.ok(error.message.includes(p), `error message should include ${p}`)
    }
    assert.ok(h.invalidations.n > invalidationsBefore)
    assert.equal(h.edits.length, editsBefore)
    assert.equal(h.state.upstreams.impeccable.version, '4.13.22')
  } finally {
    h.cleanup()
  }
})

test('install replace keeps the complete trash copy and staging when EXDEV source removal fails', async () => {
  const ctl = makeFsController()
  const h = makeManagerHarness({ fsImpl: ctl.fsImpl, renameRetryDelayMs: 0 })
  try {
    const incoming = join(h.dir, 'incoming')
    const inputDir = join(incoming, 'my-skill')
    mkdirSync(inputDir, { recursive: true })
    writeFileSync(join(inputDir, 'SKILL.md'), skillDoc('my-skill', '1.0.0'))
    writeFileSync(join(inputDir, 'extra.txt'), 'v1')
    await h.manager.installSkill({ path: inputDir, sourceId: 'user' })
    writeFileSync(join(inputDir, 'SKILL.md'), skillDoc('my-skill', '2.0.0'))
    writeFileSync(join(inputDir, 'extra.txt'), 'v2')
    const target = join(h.src, 'my-skill')
    const invalidationsBefore = h.invalidations.n
    const trashRoot = join(h.homeDir, '.dsh', 'skill-admin', 'trash')
    let trashRmViolation = false
    ctl.setRename((from, to) => (from === target && to.includes('trash') ? fsError('EXDEV') : null))
    ctl.setRm(path => {
      if (path === trashRoot || path.startsWith(trashRoot + sep)) {
        trashRmViolation = true
      }
      if (path === target) {
        try { fs.rmSync(join(target, 'extra.txt'), { force: true }) } catch { /* ignore */ }
        return fsError('EBUSY')
      }
      return null
    })
    const error = await captureRejection(h.manager.installSkill({ path: inputDir, sourceId: 'user', replace: true }), err => {
      assert.equal(err instanceof ManagerError, true)
      assert.equal(err.code, 'write-failed')
    })
    const trashEntries = readdirSync(trashRoot)
    assert.equal(trashEntries.length, 1)
    const trashContainer = join(trashRoot, trashEntries[0])
    assert.equal(trashRmViolation, false, 'never deletes the complete trash copy')
    const oldCopy = join(trashContainer, 'my-skill')
    assert.match(readText(oldCopy, 'SKILL.md'), /version: 1\.0\.0/)
    assert.equal(readText(oldCopy, 'extra.txt'), 'v1', 'complete old copy retained')
    const staging = stagingLeftovers(h.src)
    assert.equal(staging.length, 1)
    const stageContainer = join(h.src, staging[0])
    const stagedSkillDir = join(stageContainer, 'my-skill')
    assert.match(readText(stagedSkillDir, 'SKILL.md'), /version: 2\.0\.0/)
    assert.match(readText(target, 'SKILL.md'), /version: 1\.0\.0/, 'old target was not swapped')
    for (const p of [trashContainer, oldCopy, target, stageContainer, stagedSkillDir]) {
      assert.ok(error.message.includes(p), `error message should include ${p}`)
    }
    assert.ok(h.invalidations.n > invalidationsBefore)
  } finally {
    h.cleanup()
  }
})

test('delete-skill keeps the complete trash copy when EXDEV source removal fails, but cleans up an incomplete copy', async () => {
  const ctl = makeFsController()
  const h = makeManagerHarness({ fsImpl: ctl.fsImpl, renameRetryDelayMs: 0 })
  try {
    const target = join(h.src, 'impeccable')
    writeFiles(target, { 'old-only.txt': 'old' })
    const invalidationsBefore = h.invalidations.n
    const trashRoot = join(h.homeDir, '.dsh', 'skill-admin', 'trash')
    let trashRmViolation = false
    ctl.setRename((from, to) => (from === target && to.includes('trash') ? fsError('EXDEV') : null))
    ctl.setRm(path => {
      if (path === trashRoot || path.startsWith(trashRoot + sep)) {
        trashRmViolation = true
      }
      if (path === target) {
        try { fs.rmSync(join(target, 'old-only.txt'), { force: true }) } catch { /* ignore */ }
        return fsError('EBUSY')
      }
      return null
    })
    const error = await captureRejection(h.manager.deleteSkill({ name: 'impeccable' }), err => {
      assert.equal(err instanceof ManagerError, true)
      assert.equal(err.code, 'write-failed')
    })
    const trashEntries = readdirSync(trashRoot)
    assert.equal(trashEntries.length, 1)
    const trashContainer = join(trashRoot, trashEntries[0])
    assert.equal(trashRmViolation, false, 'never deletes the complete trash copy')
    const oldCopy = join(trashContainer, 'impeccable')
    assert.match(readText(oldCopy, 'SKILL.md'), /version: 4\.13\.22/)
    assert.equal(readText(oldCopy, 'old-only.txt'), 'old')
    assert.equal(existsSync(target), true)
    for (const p of [trashContainer, oldCopy, target]) {
      assert.ok(error.message.includes(p), `error message should include ${p}`)
    }
    assert.ok(h.invalidations.n > invalidationsBefore)
  } finally {
    h.cleanup()
  }

  // Copy not complete: cleanup of the partial trash container is allowed.
  const ctl2 = makeFsController()
  const h2 = makeManagerHarness({ fsImpl: ctl2.fsImpl, renameRetryDelayMs: 0 })
  try {
    const target = join(h2.src, 'impeccable')
    ctl2.setRename((from, to) => (from === target && to.includes('trash') ? fsError('EXDEV') : null))
    ctl2.setCopy(() => fsError('EIO'))
    await captureRejection(h2.manager.deleteSkill({ name: 'impeccable' }), err => {
      assert.equal(err instanceof ManagerError, true)
      assert.equal(err.code, 'write-failed')
    })
    const trashRoot = join(h2.homeDir, '.dsh', 'skill-admin', 'trash')
    assert.equal(existsSync(trashRoot) ? readdirSync(trashRoot).length : 0, 0, 'incomplete copy container cleaned')
    assert.equal(existsSync(target), true)
  } finally {
    h2.cleanup()
  }
})

test('restore treats EXDEV copy-complete/source-remove-failure as success and logs residual cleanup', async () => {
  const relative = { 'SKILL.md': skillDoc('impeccable', '4.13.24'), 'new.txt': 'new' }
  const { fake } = makeUpdateFake(relative)
  const ctl = makeFsController()
  const h = makeManagerHarness({ fetchImpl: fake.fetchImpl, fsImpl: ctl.fsImpl, renameRetries: 5, renameRetryDelayMs: 0 })
  try {
    const target = join(h.src, 'impeccable')
    writeFiles(target, { 'old-only.txt': 'old' })
    await setUpstream(h)
    const trashRoot = join(h.homeDir, '.dsh', 'skill-admin', 'trash')
    ctl.setRename((from, to) => {
      if (to !== target) return null
      if (from.includes('.skill-admin-staging-')) return fsError('EPERM')
      if (from.includes(trashRoot)) return fsError('EXDEV')
      return null
    })
    ctl.setRm(path => {
      if (path.includes(trashRoot) && path.split(/[\\/]/).pop() === 'impeccable') return fsError('EBUSY')
      return null
    })
    const error = await captureRejection(h.manager.updateSkill({ name: 'impeccable' }), err => {
      assert.equal(err instanceof ManagerError, true)
      assert.equal(err.code, 'write-failed')
    })
    assert.equal(error.message.includes('恢复失败'), false, 'restore must not be reported as failed')
    assert.match(readText(target, 'SKILL.md'), /version: 4\.13\.22/)
    assert.equal(readText(target, 'old-only.txt'), 'old', 'old target restored intact')
    assert.equal(existsSync(join(target, 'new.txt')), false)
    assert.deepEqual(stagingLeftovers(h.src), [])
    assert.equal(h.state.upstreams.impeccable.version, '4.13.22')
    const residualLog = h.logs.find(l => l.event === 'manager.upstream.update' && l.outcome === 'restore-source-remove-failed')
    assert.ok(residualLog, 'residual trash cleanup failure is recorded')
    assert.equal(residualLog.errorCode, 'EBUSY')
    assert.equal(h.logs.some(l => l.outcome === 'restore-failed'), false)
  } finally {
    h.cleanup()
  }
})

// ---------------------------------------------------------------- P1-2 paths

test('malicious GitHub tree and skills.sh snapshot paths are rejected end-to-end without touching the old target', async () => {
  // GitHub tree: Windows-reserved/invalid relative path.
  {
    const relative = { 'SKILL.md': skillDoc('impeccable', '4.13.24') }
    const { fake } = makeUpdateFake(relative, {
      extraTree: [{ path: `${SUBDIR}/nul.txt`, mode: '100644', type: 'blob', sha: 'e'.repeat(40), size: 1 }],
    })
    const h = makeManagerHarness({ fetchImpl: fake.fetchImpl })
    try {
      const target = join(h.src, 'impeccable')
      const before = listTree(target)
      await setUpstream(h)
      await captureRejection(h.manager.updateSkill({ name: 'impeccable' }), err => {
        assert.equal(err instanceof ManagerError, true)
        assert.equal(err.code, 'upstream-invalid')
        assert.equal(err.status, 400)
      })
      assert.deepEqual(listTree(target), before)
      assert.deepEqual(stagingLeftovers(h.src), [])
      assert.equal(existsSync(join(h.homeDir, '.dsh', 'skill-admin', 'trash')), false)
    } finally {
      h.cleanup()
    }
  }
  // skills.sh snapshot: malicious segment.
  {
    const fixture = makeSkillsShFixture({
      files: { 'SKILL.md': skillDoc('impeccable', '4.13.24'), 'a/b:c': 'x' },
      hash: 'snapshot-hash',
    })
    const fake = createFakeFetch(fixture.handler)
    const h = makeManagerHarness({ fetchImpl: fake.fetchImpl })
    try {
      const target = join(h.src, 'impeccable')
      const before = listTree(target)
      await setUpstream(h, 'impeccable', { kind: 'skills-sh', source: 'pbakaus/impeccable', skillId: 'impeccable' })
      await captureRejection(h.manager.updateSkill({ name: 'impeccable' }), err => {
        assert.equal(err instanceof ManagerError, true)
        assert.equal(err.code, 'upstream-invalid')
      })
      assert.deepEqual(listTree(target), before)
      assert.deepEqual(stagingLeftovers(h.src), [])
      assert.equal(existsSync(join(h.homeDir, '.dsh', 'skill-admin', 'trash')), false)
    } finally {
      h.cleanup()
    }
  }
})

function listTree(root) {
  const out = {}
  const walk = (dir, prefix) => {
    for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name
      const abs = join(dir, entry.name)
      if (entry.isDirectory()) walk(abs, rel)
      else out[rel] = readFileSync(abs, 'utf8')
    }
  }
  walk(root, '')
  return out
}

test('install-skill rejects unsafe entry names from a local source', async () => {
  for (const badName of ['nul.txt', 'a:b', 'CON', 'bad.', 'x ']) {
    let inputDir = null
    const fsImpl = new Proxy(fs, {
      get(obj, prop) {
        if (prop === 'readdirSync') {
          return (dir, ...rest) => {
            const entries = fs.readdirSync(dir, ...rest)
            if (inputDir && String(dir) === inputDir) entries.push(badName)
            return entries
          }
        }
        if (prop === 'lstatSync') {
          return (p, ...rest) => {
            if (inputDir && String(p) === join(inputDir, badName)) {
              return { isSymbolicLink: () => false, isDirectory: () => false, isFile: () => true, size: 1, mode: 0o644 }
            }
            return fs.lstatSync(p, ...rest)
          }
        }
        const value = obj[prop]
        return typeof value === 'function' ? value.bind(obj) : value
      },
    })
    const h = makeManagerHarness({ fsImpl })
    try {
      inputDir = join(h.dir, 'incoming', 'unsafe-skill')
      mkdirSync(inputDir, { recursive: true })
      writeFileSync(join(inputDir, 'SKILL.md'), skillDoc('unsafe-skill', '1.0.0'))
      await captureRejection(h.manager.installSkill({ path: inputDir, sourceId: 'user' }), err => {
        assert.equal(err instanceof ManagerError, true)
        assert.equal(err.code, 'install-invalid')
        assert.match(err.message, /unsafe entry path/)
      })
      assert.equal(existsSync(join(h.src, 'unsafe-skill')), false)
      assert.deepEqual(stagingLeftovers(h.src), [])
    } finally {
      h.cleanup()
    }
  }
})

// ------------------------------------------------------------- P1-3 hooks

test('hook emergency stop survives ordinary writes and is re-armed only by set-hook automatic:true', async () => {
  const h = makeManagerHarness({
    workspaces: ({ ws, dir }) => [
      { path: ws, skills: ['impeccable'], autoHooks: ['impeccable'] },
      { path: join(dir, 'ws2'), skills: ['impeccable'], autoHooks: ['impeccable'] },
    ],
    hooks: { enabled: false, adapters: { impeccable: { enabled: false } } },
  })
  try {
    assert.equal(h.state.hooks.enabled, false)
    const out1 = await h.manager.setSkill({ skill: 'other', workspacePath: h.ws, enabled: true })
    assert.equal(h.state.hooks.enabled, false, 'unrelated set-skill must not reopen emergency-stopped hooks')
    assert.equal(h.state.hooks.adapters.impeccable.enabled, false)
    assert.deepEqual(h.state.workspaces.find(w => w.path === h.ws).autoHooks, ['impeccable'], 'autoHooks intent preserved')
    assert.deepEqual(out1.state.workspaces[0].skills.slice().sort(), ['impeccable', 'other'])

    // A non-arming set-hook write on another rule also keeps the stop.
    const out2 = await h.manager.setHook({ skill: 'impeccable', workspacePath: join(h.dir, 'ws2'), automatic: false })
    assert.equal(h.state.hooks.enabled, false)
    assert.equal(h.state.hooks.adapters.impeccable.enabled, false)
    assert.deepEqual(out2.state.workspaces.find(w => w.path === join(h.dir, 'ws2')).autoHooks, [])
    assert.deepEqual(h.state.workspaces.find(w => w.path === h.ws).autoHooks, ['impeccable'])

    // Re-arm even though the rule already contains the skill in autoHooks: not a no-op.
    const editsBefore = h.edits.length
    const out3 = await h.manager.setHook({ skill: 'impeccable', workspacePath: h.ws, automatic: true })
    assert.equal(h.edits.length, editsBefore + 1, 'arming in emergency-stop state must persist')
    assert.deepEqual(Object.keys(h.edits.at(-1).patch), ['hooks'], 'workspaces unchanged; hooks persisted')
    assert.equal(out3.state.config.hooksEnabled, true)
    assert.equal(out3.state.adapters[0].configEnabled, true)
    assert.equal(h.state.hooks.enabled, true)
    assert.equal(h.state.hooks.adapters.impeccable.enabled, true)
    assert.deepEqual(h.state.workspaces.find(w => w.path === h.ws).autoHooks, ['impeccable'])

    // Already fully armed -> automatic:true is a no-op again.
    const editsAfterArm = h.edits.length
    await h.manager.setHook({ skill: 'impeccable', workspacePath: h.ws, automatic: true })
    assert.equal(h.edits.length, editsAfterArm)
  } finally {
    h.cleanup()
  }
})

test('individually stopped adapter stays stopped on ordinary writes and re-arms via set-hook automatic:true', async () => {
  const h = makeManagerHarness({
    workspaces: ({ ws }) => [{ path: ws, skills: ['impeccable'], autoHooks: ['impeccable'] }],
    hooks: { enabled: true, adapters: { impeccable: { enabled: false } } },
  })
  try {
    const out1 = await h.manager.setSkill({ skill: 'other', workspacePath: h.ws, enabled: true })
    assert.equal(h.state.hooks.enabled, true)
    assert.equal(h.state.hooks.adapters.impeccable.enabled, false, 'adapter-level stop preserved')
    assert.deepEqual(h.state.workspaces[0].autoHooks, ['impeccable'])
    assert.deepEqual(out1.state.workspaces[0].skills.slice().sort(), ['impeccable', 'other'])

    const editsBefore = h.edits.length
    const out2 = await h.manager.setHook({ skill: 'impeccable', workspacePath: h.ws, automatic: true })
    assert.equal(h.edits.length, editsBefore + 1, 'adapter re-arm must persist hooks')
    assert.deepEqual(Object.keys(h.edits.at(-1).patch), ['hooks'])
    assert.equal(out2.state.config.hooksEnabled, true)
    assert.equal(out2.state.adapters[0].configEnabled, true)
    assert.equal(h.state.hooks.adapters.impeccable.enabled, true)
  } finally {
    h.cleanup()
  }
})

test('delete-skill keeps emergency stop and remaining autoHooks intent', async () => {
  const h = makeManagerHarness({
    workspaces: ({ ws }) => [{ path: ws, skills: ['impeccable', 'other'], autoHooks: ['impeccable', 'other'] }],
    hooks: { enabled: false, adapters: { impeccable: { enabled: true } } },
  })
  try {
    const out = await h.manager.deleteSkill({ name: 'other' })
    assert.equal(out.result.autoHooksCleared, true)
    assert.equal(h.state.hooks.enabled, false, 'delete-skill must not reopen emergency-stopped hooks')
    assert.equal(h.state.hooks.adapters.impeccable.enabled, false, 'ordinary cleanup converges adapter flag false')
    assert.deepEqual(h.state.workspaces[0].autoHooks, ['impeccable'], 'remaining autoHooks intent preserved')
  } finally {
    h.cleanup()
  }
})

// ------------------------------------------------------- cleanup / install

test('install-skill preserves POSIX executable bits through staging for fresh and replace installs', async () => {
  const chmodCalls = []
  let inputDir = null
  const modeOverrides = new Map()
  const fsImpl = new Proxy(fs, {
    get(obj, prop) {
      if (prop === 'lstatSync') {
        return (p, ...rest) => {
          const stat = fs.lstatSync(p, ...rest)
          const mode = modeOverrides.get(String(p))
          if (mode === undefined) return stat
          return new Proxy(stat, {
            get(target, key) {
              if (key === 'mode') return mode
              const value = target[key]
              return typeof value === 'function' ? value.bind(target) : value
            },
          })
        }
      }
      if (prop === 'chmodSync') {
        return (target, mode) => {
          chmodCalls.push({ target: String(target), mode })
          if (process.platform !== 'win32') {
            try { fs.chmodSync(target, mode) } catch { /* ignore */ }
          }
        }
      }
      const value = obj[prop]
      return typeof value === 'function' ? value.bind(obj) : value
    },
  })
  const h = makeManagerHarness({ fsImpl, renameRetryDelayMs: 0 })
  try {
    inputDir = join(h.dir, 'incoming', 'exec-skill')
    mkdirSync(join(inputDir, 'bin'), { recursive: true })
    writeFileSync(join(inputDir, 'SKILL.md'), skillDoc('exec-skill', '1.0.0'))
    writeFileSync(join(inputDir, 'bin', 'tool.sh'), '#!/bin/sh\necho hi\n')
    modeOverrides.set(join(inputDir, 'SKILL.md'), 0o100644)
    modeOverrides.set(join(inputDir, 'bin', 'tool.sh'), 0o100755)
    await h.manager.installSkill({ path: inputDir, sourceId: 'user' })
    const toolChmods = chmodCalls.filter(call => call.target.endsWith(join('bin', 'tool.sh')))
    assert.equal(toolChmods.length, 1)
    assert.equal(toolChmods[0].mode & 0o111, 0o111, 'executable bits passed to chmod')
    if (process.platform !== 'win32') {
      assert.ok((statSync(join(h.src, 'exec-skill', 'bin', 'tool.sh')).mode & 0o111) !== 0)
    }

    writeFileSync(join(inputDir, 'SKILL.md'), skillDoc('exec-skill', '2.0.0'))
    writeFileSync(join(inputDir, 'bin', 'tool.sh'), '#!/bin/sh\necho v2\n')
    chmodCalls.length = 0
    const replaced = await h.manager.installSkill({ path: inputDir, sourceId: 'user', replace: true })
    assert.equal(replaced.result.replaced, true)
    const replaceChmods = chmodCalls.filter(call => call.target.endsWith(join('bin', 'tool.sh')))
    assert.equal(replaceChmods.length, 1)
    assert.equal(replaceChmods[0].mode & 0o111, 0o111)
    assert.match(readText(join(h.src, 'exec-skill'), 'SKILL.md'), /version: 2\.0\.0/)
    if (process.platform !== 'win32') {
      assert.ok((statSync(join(h.src, 'exec-skill', 'bin', 'tool.sh')).mode & 0o111) !== 0)
    }
    assert.deepEqual(stagingLeftovers(h.src), [])
  } finally {
    h.cleanup()
  }
})
