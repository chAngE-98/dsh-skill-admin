import test from 'node:test'
import assert from 'node:assert/strict'
import fs, { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { makeManagerHarness } from './helpers.js'
import { createFakeFetch, makeGithubFixture } from './upstream-helpers.js'
import { scanSources } from '../src/registry.js'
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

function makeFsRenameHook() {
  const calls = []
  let hook = null
  const fsImpl = new Proxy(fs, {
    get(obj, prop) {
      if (prop === 'renameSync') {
        return (from, to, ...rest) => {
          calls.push({ from: String(from), to: String(to) })
          if (hook) {
            const code = hook(String(from), String(to))
            if (code) {
              const err = new Error(`${code}: operation not permitted`)
              err.code = code
              throw err
            }
          }
          return fs.renameSync(from, to, ...rest)
        }
      }
      const value = obj[prop]
      return typeof value === 'function' ? value.bind(obj) : value
    },
  })
  return {
    fsImpl,
    calls,
    setHook(fn) { hook = fn },
  }
}

function makeFsCleanupHook() {
  const calls = []
  let hook = null
  const fsImpl = new Proxy(fs, {
    get(obj, prop) {
      if (prop === 'rmSync') {
        return (target, ...rest) => {
          calls.push(String(target))
          if (hook) {
            const code = hook(String(target))
            if (code) {
              const err = new Error(`${code}: cleanup failed`)
              err.code = code
              throw err
            }
          }
          return fs.rmSync(target, ...rest)
        }
      }
      const value = obj[prop]
      return typeof value === 'function' ? value.bind(obj) : value
    },
  })
  return {
    fsImpl,
    calls,
    setHook(fn) { hook = fn },
  }
}

function makeUpdateFake(relative, onRaw) {
  const files = Object.fromEntries(Object.entries(relative).map(([rel, content]) => [`${SUBDIR}/${rel}`, content]))
  const fixture = makeGithubFixture({ sha: SHA, files })
  const fake = createFakeFetch(req => {
    if (onRaw && req.hostname === 'raw.githubusercontent.com' && req.pathname.endsWith(`/${onRaw.path}`)) onRaw.run()
    return fixture.handler(req)
  })
  return { fixture, fake }
}

async function setUpstream(h, name = 'impeccable') {
  return h.manager.setUpstream({
    name,
    upstream: { kind: 'github', owner: 'pbakaus', repo: 'impeccable', subdir: SUBDIR },
  })
}

test('update staging is invisible to scanSources/registry during download and cleaned afterwards', async () => {
  const relative = { 'SKILL.md': skillDoc('impeccable', '4.13.24'), 'new.txt': 'new' }
  const observations = []
  let h
  const { fake } = makeUpdateFake(relative, {
    path: 'new.txt',
    run: () => {
      const scan = scanSources([{ id: 'user', path: h.src, source: 'user-dsh', rank: 350 }])
      const snap = h.registry.snapshot(undefined)
      const staging = stagingLeftovers(h.src)
      const container = staging[0] ? join(h.src, staging[0]) : null
      observations.push({
        scanNames: scan.skills.map(s => s.name),
        scanPaths: scan.skills.map(s => s.filePath),
        snapNames: snap.skills.map(s => s.name),
        snapPaths: snap.skills.map(s => s.path),
        staging,
        topLevelSkillMd: container ? existsSync(join(container, 'SKILL.md')) : null,
        nestedSkillMd: container ? existsSync(join(container, 'impeccable', 'SKILL.md')) : null,
      })
    },
  })
  h = makeManagerHarness({ fetchImpl: fake.fetchImpl, renameRetryDelayMs: 0 })
  try {
    await setUpstream(h)
    const out = await h.manager.updateSkill({ name: 'impeccable' })
    assert.equal(out.result.toVersion, '4.13.24')
    assert.equal(observations.length, 1)
    const seen = observations[0]
    assert.equal(seen.staging.length, 1)
    assert.equal(seen.topLevelSkillMd, false, 'staging container has no top-level SKILL.md')
    assert.equal(seen.nestedSkillMd, true, 'staged skill lives one level down')
    assert.deepEqual(seen.scanNames.sort(), ['impeccable', 'other'])
    assert.equal(seen.scanPaths.some(p => p.includes('.skill-admin-staging-')), false)
    assert.equal(seen.scanPaths.includes(join(h.src, 'impeccable', 'SKILL.md')), true)
    assert.deepEqual(seen.snapNames.sort(), ['impeccable', 'other'])
    assert.equal(seen.snapPaths.some(p => p.includes('.skill-admin-staging-')), false)
    assert.equal(seen.scanNames.filter(n => n === 'impeccable').length, 1, 'no duplicate visible skill')
    assert.deepEqual(stagingLeftovers(h.src), [])
    const after = scanSources([{ id: 'user', path: h.src, source: 'user-dsh', rank: 350 }])
    assert.deepEqual(after.skills.map(s => s.name).sort(), ['impeccable', 'other'])
    assert.match(readText(join(h.src, 'impeccable'), 'SKILL.md'), /version: 4\.13\.24/)
    assert.ok(out.result.trashedTo && existsSync(join(out.result.trashedTo, 'impeccable', 'SKILL.md')))
  } finally {
    h.cleanup()
  }
})

test('install staging is invisible to scanSources/registry during copy and cleaned afterwards', async () => {
  let onCopy = null
  const observations = []
  const fsImpl = new Proxy(fs, {
    get(obj, prop) {
      if (prop === 'copyFileSync') {
        return (from, to, ...rest) => {
          const result = fs.copyFileSync(from, to, ...rest)
          if (onCopy) onCopy(String(to))
          return result
        }
      }
      const value = obj[prop]
      return typeof value === 'function' ? value.bind(obj) : value
    },
  })
  const h = makeManagerHarness({ fsImpl, renameRetryDelayMs: 0 })
  try {
    const incoming = join(h.dir, 'incoming')
    const inputDir = join(incoming, 'my-skill')
    mkdirSync(inputDir, { recursive: true })
    writeFileSync(join(inputDir, 'SKILL.md'), skillDoc('my-skill', '1.0.0'))
    writeFileSync(join(inputDir, 'extra.txt'), 'v1')
    await h.manager.installSkill({ path: inputDir, sourceId: 'user' })
    writeFileSync(join(inputDir, 'SKILL.md'), skillDoc('my-skill', '2.0.0'))
    writeFileSync(join(inputDir, 'extra.txt'), 'v2')
    onCopy = to => {
      if (!to.includes('.skill-admin-staging-') || !to.endsWith('SKILL.md')) return
      const scan = scanSources([{ id: 'user', path: h.src, source: 'user-dsh', rank: 350 }])
      const snap = h.registry.snapshot(undefined)
      const staging = stagingLeftovers(h.src)
      const container = staging[0] ? join(h.src, staging[0]) : null
      observations.push({
        scan,
        snap,
        staging,
        topLevel: container ? existsSync(join(container, 'SKILL.md')) : null,
        nested: container ? existsSync(join(container, 'my-skill', 'SKILL.md')) : null,
      })
    }
    const replaced = await h.manager.installSkill({ path: inputDir, sourceId: 'user', replace: true })
    assert.equal(replaced.result.replaced, true)
    assert.ok(observations.length >= 1)
    for (const seen of observations) {
      assert.equal(seen.staging.length, 1)
      assert.equal(seen.topLevel, false, 'staging container has no top-level SKILL.md')
      assert.equal(seen.nested, true)
      assert.deepEqual(
        seen.scan.skills.filter(s => s.name === 'my-skill').map(s => s.filePath),
        [join(h.src, 'my-skill', 'SKILL.md')],
        'scanner still sees only the old target, not the staged copy',
      )
      assert.equal(seen.scan.skills.some(s => s.filePath.includes('.skill-admin-staging-')), false)
      assert.equal(seen.snap.skills.filter(s => s.name === 'my-skill').length, 1)
      assert.equal(seen.snap.skills.some(s => s.path.includes('.skill-admin-staging-')), false)
    }
    assert.deepEqual(stagingLeftovers(h.src), [])
    assert.match(readText(join(h.src, 'my-skill'), 'SKILL.md'), /version: 2\.0\.0/)
    assert.match(readText(join(replaced.result.trashedTo, 'my-skill'), 'SKILL.md'), /version: 1\.0\.0/)
  } finally {
    h.cleanup()
  }
})

test('update-skill retries transient EPERM/EACCES/EBUSY on the staging rename', async () => {
  const relative = { 'SKILL.md': skillDoc('impeccable', '4.13.24'), 'new.txt': 'new' }
  const { fake } = makeUpdateFake(relative)
  const rename = makeFsRenameHook()
  const h = makeManagerHarness({
    fetchImpl: fake.fetchImpl,
    fsImpl: rename.fsImpl,
    renameRetries: 5,
    renameRetryDelayMs: 1,
  })
  try {
    const target = join(h.src, 'impeccable')
    const codes = ['EPERM', 'EACCES', 'EBUSY']
    let transient = codes.length
    rename.setHook((from, to) => {
      if (to === target && from.includes('.skill-admin-staging-') && transient > 0) {
        return codes[codes.length - transient--]
      }
      return null
    })
    await setUpstream(h)
    const out = await h.manager.updateSkill({ name: 'impeccable' })
    assert.equal(out.result.toVersion, '4.13.24')
    const swapCalls = rename.calls.filter(c => c.to === target && c.from.includes('.skill-admin-staging-'))
    assert.equal(swapCalls.length, 4, 'three transient failures + success')
    assert.deepEqual(stagingLeftovers(h.src), [])
    assert.match(readText(target, 'SKILL.md'), /version: 4\.13\.24/)
    assert.equal(readText(target, 'new.txt'), 'new')
    assert.ok(out.result.trashedTo)
    assert.match(readText(join(out.result.trashedTo, 'impeccable'), 'SKILL.md'), /version: 4\.13\.22/)
    assert.equal(h.state.upstreams.impeccable.version, '4.13.24')
  } finally {
    h.cleanup()
  }
})

test('update-skill with persistent EPERM and successful restore restores old target and cleans staging/trash', async () => {
  const relative = { 'SKILL.md': skillDoc('impeccable', '4.13.24'), 'new.txt': 'new' }
  const { fake } = makeUpdateFake(relative)
  const rename = makeFsRenameHook()
  const h = makeManagerHarness({
    fetchImpl: fake.fetchImpl,
    fsImpl: rename.fsImpl,
    renameRetries: 5,
    renameRetryDelayMs: 0,
  })
  try {
    const target = join(h.src, 'impeccable')
    writeFiles(target, { 'old-only.txt': 'old' })
    rename.setHook((from, to) => (to === target && from.includes('.skill-admin-staging-') ? 'EPERM' : null))
    await setUpstream(h)
    const editsBefore = h.edits.length
    await assert.rejects(h.manager.updateSkill({ name: 'impeccable' }), error => {
      assert.equal(error instanceof ManagerError, true)
      assert.equal(error.code, 'write-failed')
      assert.equal(error.status, 500)
      return true
    })
    const swapCalls = rename.calls.filter(c => c.to === target && c.from.includes('.skill-admin-staging-'))
    assert.equal(swapCalls.length, 6, 'initial attempt + 5 retries')
    assert.deepEqual(stagingLeftovers(h.src), [])
    assert.match(readText(target, 'SKILL.md'), /version: 4\.13\.22/)
    assert.equal(readText(target, 'old-only.txt'), 'old')
    assert.equal(existsSync(join(target, 'new.txt')), false)
    const trashRoot = join(h.homeDir, '.dsh', 'skill-admin', 'trash')
    assert.equal(existsSync(trashRoot) ? readdirSync(trashRoot).length : 0, 0, 'empty trash container removed')
    assert.equal(h.edits.length, editsBefore)
    assert.equal(h.state.upstreams.impeccable.version, '4.13.22')
    assert.equal(h.manager.getState().skills.find(s => s.name === 'impeccable').version, '4.13.22')
  } finally {
    h.cleanup()
  }
})

test('update-skill keeps staging and trash when restore also fails, invalidates registry, and logs the failure', async () => {
  const relative = { 'SKILL.md': skillDoc('impeccable', '4.13.24'), 'new.txt': 'new' }
  const { fake } = makeUpdateFake(relative)
  const rename = makeFsRenameHook()
  const h = makeManagerHarness({
    fetchImpl: fake.fetchImpl,
    fsImpl: rename.fsImpl,
    renameRetries: 5,
    renameRetryDelayMs: 0,
  })
  try {
    const target = join(h.src, 'impeccable')
    writeFiles(target, { 'old-only.txt': 'old' })
    rename.setHook((from, to) => (to === target ? 'EPERM' : null))
    await setUpstream(h)
    const invalidationsBefore = h.invalidations.n
    let error
    try {
      await h.manager.updateSkill({ name: 'impeccable' })
    } catch (e) {
      error = e
    }
    assert.ok(error instanceof ManagerError)
    assert.equal(error.code, 'write-failed')
    assert.equal(error.status, 500)

    const staging = stagingLeftovers(h.src)
    assert.equal(staging.length, 1, 'staging container is preserved')
    const stagingContainer = join(h.src, staging[0])
    const stagedSkillDir = join(stagingContainer, 'impeccable')
    assert.equal(existsSync(join(stagingContainer, 'SKILL.md')), false)
    assert.equal(existsSync(join(stagedSkillDir, 'SKILL.md')), true)
    assert.match(readText(stagedSkillDir, 'SKILL.md'), /version: 4\.13\.24/)
    assert.equal(readText(stagedSkillDir, 'new.txt'), 'new')

    const trashRoot = join(h.homeDir, '.dsh', 'skill-admin', 'trash')
    const trashEntries = readdirSync(trashRoot)
    assert.equal(trashEntries.length, 1, 'old version stays in trash')
    const trashedContainer = join(trashRoot, trashEntries[0])
    const oldInTrash = join(trashedContainer, 'impeccable')
    assert.match(readText(oldInTrash, 'SKILL.md'), /version: 4\.13\.22/)
    assert.equal(readText(oldInTrash, 'old-only.txt'), 'old')
    assert.equal(existsSync(target), false)

    assert.ok(error.message.includes(stagingContainer), 'error includes staging container path')
    assert.ok(error.message.includes(stagedSkillDir), 'error includes staged skill path')
    assert.ok(error.message.includes(trashedContainer), 'error includes trash container path')
    assert.ok(error.message.includes(oldInTrash), 'error includes old version path')
    const swapAndRestore = rename.calls.filter(c => c.to === target)
    assert.equal(swapAndRestore.length, 12, '5 retries for swap + 5 retries for restore, plus initial attempts')
    assert.ok(h.invalidations.n > invalidationsBefore, 'registry.invalidate called on failed restore')
    const restoreLog = h.logs.find(l => l.event === 'manager.upstream.update' && l.outcome === 'restore-failed')
    assert.ok(restoreLog)
    assert.equal(restoreLog.errorCode, 'write-failed')
    assert.match(restoreLog.message, /EPERM/)
    assert.equal(h.state.upstreams.impeccable.version, '4.13.22')
    assert.equal(h.manager.getState().skills.some(s => s.name === 'impeccable'), false, 'state matches disk')
  } finally {
    h.cleanup()
  }
})

test('install-skill replace retries transient EPERM/EACCES on the staging rename', async () => {
  const rename = makeFsRenameHook()
  const h = makeManagerHarness({ fsImpl: rename.fsImpl, renameRetries: 5, renameRetryDelayMs: 1 })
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
    rename.calls.length = 0
    const codes = ['EPERM', 'EACCES']
    let transient = codes.length
    rename.setHook((from, to) => {
      if (to === target && from.includes('.skill-admin-staging-') && transient > 0) {
        return codes[codes.length - transient--]
      }
      return null
    })
    const out = await h.manager.installSkill({ path: inputDir, sourceId: 'user', replace: true })
    assert.equal(out.result.replaced, true)
    assert.match(readText(target, 'SKILL.md'), /version: 2\.0\.0/)
    assert.equal(readText(target, 'extra.txt'), 'v2')
    assert.ok(out.result.trashedTo)
    assert.match(readText(join(out.result.trashedTo, 'my-skill'), 'SKILL.md'), /version: 1\.0\.0/)
    const swapCalls = rename.calls.filter(c => c.to === target && c.from.includes('.skill-admin-staging-'))
    assert.equal(swapCalls.length, 3, 'two transient failures + success')
    assert.deepEqual(stagingLeftovers(h.src), [])
  } finally {
    h.cleanup()
  }
})

test('install-skill keeps staging and trash when restore also fails, invalidates registry, and logs restore-failed', async () => {
  const rename = makeFsRenameHook()
  const h = makeManagerHarness({ fsImpl: rename.fsImpl, renameRetries: 5, renameRetryDelayMs: 0 })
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
    rename.calls.length = 0
    rename.setHook((from, to) => (to === target ? 'EPERM' : null))
    const invalidationsBefore = h.invalidations.n
    let error
    try {
      await h.manager.installSkill({ path: inputDir, sourceId: 'user', replace: true })
    } catch (e) {
      error = e
    }
    assert.ok(error instanceof ManagerError)
    assert.equal(error.code, 'write-failed')
    assert.equal(error.status, 500)

    const staging = stagingLeftovers(h.src)
    assert.equal(staging.length, 1)
    const stagingContainer = join(h.src, staging[0])
    const stagedSkillDir = join(stagingContainer, 'my-skill')
    assert.equal(existsSync(join(stagingContainer, 'SKILL.md')), false)
    assert.match(readText(stagedSkillDir, 'SKILL.md'), /version: 2\.0\.0/)
    const trashRoot = join(h.homeDir, '.dsh', 'skill-admin', 'trash')
    const trashEntries = readdirSync(trashRoot)
    assert.equal(trashEntries.length, 1)
    const trashedContainer = join(trashRoot, trashEntries[0])
    const oldInTrash = join(trashedContainer, 'my-skill')
    assert.match(readText(oldInTrash, 'SKILL.md'), /version: 1\.0\.0/)
    assert.equal(existsSync(target), false)

    assert.ok(error.message.includes(stagingContainer))
    assert.ok(error.message.includes(stagedSkillDir))
    assert.ok(error.message.includes(trashedContainer))
    assert.ok(error.message.includes(oldInTrash))
    assert.equal(rename.calls.filter(c => c.to === target).length, 12)
    assert.ok(h.invalidations.n > invalidationsBefore)
    const restoreLog = h.logs.find(l => l.event === 'manager.install' && l.outcome === 'restore-failed')
    assert.ok(restoreLog)
    assert.equal(restoreLog.errorCode, 'write-failed')
    assert.match(restoreLog.message, /EPERM/)
    assert.equal(h.manager.getState().skills.some(s => s.name === 'my-skill'), false)
  } finally {
    h.cleanup()
  }
})

test('update-skill persist failure with failing restore preserves old in trash and new in staging', async () => {
  const relative = { 'SKILL.md': skillDoc('impeccable', '4.13.24'), 'new.txt': 'new' }
  const { fake } = makeUpdateFake(relative)
  const rename = makeFsRenameHook()
  const h = makeManagerHarness({
    fetchImpl: fake.fetchImpl,
    fsImpl: rename.fsImpl,
    renameRetries: 5,
    renameRetryDelayMs: 0,
    onEdit: async patch => {
      if (patch.upstreams?.impeccable?.version === '4.13.24') throw new Error('simulated persist failure')
    },
  })
  try {
    const target = join(h.src, 'impeccable')
    writeFiles(target, { 'old-only.txt': 'old' })
    await setUpstream(h)
    await h.manager.checkUpdates({ name: 'impeccable' })
    const trashRoot = join(h.homeDir, '.dsh', 'skill-admin', 'trash')
    rename.setHook((from, to) => (to === target && from.includes(trashRoot) ? 'EPERM' : null))
    let error
    try {
      await h.manager.updateSkill({ name: 'impeccable' })
    } catch (e) {
      error = e
    }
    assert.ok(error instanceof ManagerError)
    assert.equal(error.code, 'write-failed')
    assert.equal(existsSync(target), false)
    const staging = stagingLeftovers(h.src)
    assert.equal(staging.length, 1)
    const stagingContainer = join(h.src, staging[0])
    const stagedSkillDir = join(stagingContainer, 'impeccable')
    assert.equal(existsSync(join(stagingContainer, 'SKILL.md')), false)
    assert.match(readText(stagedSkillDir, 'SKILL.md'), /version: 4\.13\.24/)
    assert.equal(readText(stagedSkillDir, 'new.txt'), 'new')
    const trashEntries = readdirSync(trashRoot)
    assert.equal(trashEntries.length, 1)
    const trashedContainer = join(trashRoot, trashEntries[0])
    assert.match(readText(join(trashedContainer, 'impeccable'), 'SKILL.md'), /version: 4\.13\.22/)
    assert.equal(readText(join(trashedContainer, 'impeccable'), 'old-only.txt'), 'old')
    assert.ok(error.message.includes(stagingContainer))
    assert.ok(error.message.includes(trashedContainer))
    assert.equal(h.state.upstreams.impeccable.version, '4.13.22')
    assert.ok(h.logs.some(l => l.event === 'manager.upstream.update' && l.outcome === 'restore-failed' && l.errorCode === 'write-failed'))
  } finally {
    h.cleanup()
  }
})

test('update success retries staging container cleanup on transient rmSync errors', async () => {
  const relative = { 'SKILL.md': skillDoc('impeccable', '4.13.24'), 'new.txt': 'new' }
  const { fake } = makeUpdateFake(relative)
  const cleanup = makeFsCleanupHook()
  const h = makeManagerHarness({
    fetchImpl: fake.fetchImpl,
    fsImpl: cleanup.fsImpl,
    renameRetries: 5,
    renameRetryDelayMs: 1,
  })
  try {
    const target = join(h.src, 'impeccable')
    const codes = ['EPERM', 'ENOTEMPTY']
    let remaining = codes.length
    cleanup.setHook(path => {
      if (path.includes('.skill-admin-staging-') && remaining > 0) {
        return codes[codes.length - remaining--]
      }
      return null
    })
    await setUpstream(h)
    const out = await h.manager.updateSkill({ name: 'impeccable' })
    assert.equal(out.result.toVersion, '4.13.24')
    const stagingRmCalls = cleanup.calls.filter(p => p.includes('.skill-admin-staging-'))
    assert.equal(stagingRmCalls.length, 3, 'two transient failures + success on the staging container')
    assert.deepEqual(stagingLeftovers(h.src), [])
    assert.match(readText(target, 'SKILL.md'), /version: 4\.13\.24/)
    assert.ok(out.result.trashedTo && existsSync(out.result.trashedTo))
    assert.equal(h.state.upstreams.impeccable.version, '4.13.24')
  } finally {
    h.cleanup()
  }
})

test('install success retries staging container cleanup on transient rmSync errors', async () => {
  const cleanup = makeFsCleanupHook()
  const h = makeManagerHarness({
    fsImpl: cleanup.fsImpl,
    renameRetries: 5,
    renameRetryDelayMs: 1,
  })
  try {
    const incoming = join(h.dir, 'incoming')
    const inputDir = join(incoming, 'my-skill')
    mkdirSync(inputDir, { recursive: true })
    writeFileSync(join(inputDir, 'SKILL.md'), skillDoc('my-skill', '1.0.0'))
    writeFileSync(join(inputDir, 'extra.txt'), 'v1')
    let remaining = 2
    cleanup.setHook(path => {
      if (path.includes('.skill-admin-staging-') && remaining > 0) {
        remaining--
        return 'EBUSY'
      }
      return null
    })
    const out = await h.manager.installSkill({ path: inputDir, sourceId: 'user' })
    assert.equal(out.result.name, 'my-skill')
    assert.equal(out.result.replaced, false)
    const stagingRmCalls = cleanup.calls.filter(p => p.includes('.skill-admin-staging-'))
    assert.equal(stagingRmCalls.length, 3)
    assert.deepEqual(stagingLeftovers(h.src), [])
    assert.match(readText(join(h.src, 'my-skill'), 'SKILL.md'), /version: 1\.0\.0/)
    assert.equal(existsSync(join(h.src, 'my-skill', 'extra.txt')), true)
  } finally {
    h.cleanup()
  }
})

test('update success is preserved when staging container cleanup keeps failing with EPERM', async () => {
  const relative = { 'SKILL.md': skillDoc('impeccable', '4.13.24'), 'new.txt': 'new' }
  const { fake } = makeUpdateFake(relative)
  const cleanup = makeFsCleanupHook()
  const h = makeManagerHarness({
    fetchImpl: fake.fetchImpl,
    fsImpl: cleanup.fsImpl,
    renameRetries: 5,
    renameRetryDelayMs: 0,
  })
  try {
    cleanup.setHook(path => (path.includes('.skill-admin-staging-') ? 'EPERM' : null))
    await setUpstream(h)
    const out = await h.manager.updateSkill({ name: 'impeccable' })
    assert.equal(out.result.updated, true)
    assert.equal(out.result.toVersion, '4.13.24')
    assert.match(readText(join(h.src, 'impeccable'), 'SKILL.md'), /version: 4\.13\.24/)
    assert.equal(h.state.upstreams.impeccable.version, '4.13.24')
    assert.equal(out.state.skills.find(s => s.name === 'impeccable').version, '4.13.24')
    const stagingRmCalls = cleanup.calls.filter(p => p.includes('.skill-admin-staging-'))
    assert.equal(stagingRmCalls.length, 6, 'initial attempt + 5 retries')
    const leftovers = stagingLeftovers(h.src)
    assert.equal(leftovers.length, 1, 'leftover hidden container is tolerated')
    const leftoverContainer = join(h.src, leftovers[0])
    assert.equal(existsSync(join(leftoverContainer, 'SKILL.md')), false)
    assert.equal(existsSync(join(leftoverContainer, 'impeccable')), false, 'container is empty')
    assert.ok(h.logs.some(l => l.event === 'manager.staging.cleanup' && l.outcome === 'leftover' && l.errorCode === 'EPERM'))
  } finally {
    h.cleanup()
  }
})

test('install success is preserved when staging container cleanup keeps failing', async () => {
  const cleanup = makeFsCleanupHook()
  const h = makeManagerHarness({
    fsImpl: cleanup.fsImpl,
    renameRetries: 5,
    renameRetryDelayMs: 0,
  })
  try {
    const incoming = join(h.dir, 'incoming')
    const inputDir = join(incoming, 'my-skill')
    mkdirSync(inputDir, { recursive: true })
    writeFileSync(join(inputDir, 'SKILL.md'), skillDoc('my-skill', '1.0.0'))
    cleanup.setHook(path => (path.includes('.skill-admin-staging-') ? 'EACCES' : null))
    const out = await h.manager.installSkill({ path: inputDir, sourceId: 'user' })
    assert.equal(out.result.name, 'my-skill')
    assert.match(readText(join(h.src, 'my-skill'), 'SKILL.md'), /version: 1\.0\.0/)
    const stagingRmCalls = cleanup.calls.filter(p => p.includes('.skill-admin-staging-'))
    assert.equal(stagingRmCalls.length, 6)
    const leftovers = stagingLeftovers(h.src)
    assert.equal(leftovers.length, 1)
    assert.equal(existsSync(join(h.src, leftovers[0], 'SKILL.md')), false)
    assert.ok(h.logs.some(l => l.event === 'manager.staging.cleanup' && l.outcome === 'leftover' && l.errorCode === 'EACCES'))
  } finally {
    h.cleanup()
  }
})

test('rollback success retries staging container cleanup on transient rmSync errors', async () => {
  const relative = { 'SKILL.md': skillDoc('impeccable', '4.13.24'), 'new.txt': 'new' }
  const { fake } = makeUpdateFake(relative)
  let target = null
  let renameCalls = 0
  const rmCalls = []
  let remaining = 2
  const fsImpl = new Proxy(fs, {
    get(obj, prop) {
      if (prop === 'renameSync') {
        return (from, to, ...rest) => {
          renameCalls++
          if (target && to === target && String(from).includes('.skill-admin-staging-')) {
            const err = new Error('EPERM: swap blocked')
            err.code = 'EPERM'
            throw err
          }
          return fs.renameSync(from, to, ...rest)
        }
      }
      if (prop === 'rmSync') {
        return (p, ...rest) => {
          if (String(p).includes('.skill-admin-staging-')) {
            rmCalls.push(String(p))
            if (remaining > 0) {
              remaining--
              const err = new Error('EPERM: cleanup busy')
              err.code = 'EPERM'
              throw err
            }
          }
          return fs.rmSync(p, ...rest)
        }
      }
      const value = obj[prop]
      return typeof value === 'function' ? value.bind(obj) : value
    },
  })
  const h = makeManagerHarness({
    fetchImpl: fake.fetchImpl,
    fsImpl,
    renameRetries: 5,
    renameRetryDelayMs: 0,
  })
  try {
    target = join(h.src, 'impeccable')
    writeFiles(target, { 'old-only.txt': 'old' })
    await setUpstream(h)
    await assert.rejects(h.manager.updateSkill({ name: 'impeccable' }), error => {
      assert.equal(error instanceof ManagerError, true)
      assert.equal(error.code, 'write-failed')
      return true
    })
    assert.ok(renameCalls >= 6)
    assert.equal(rmCalls.length, 3, 'two EPERM failures + success cleaning the staging container')
    assert.deepEqual(stagingLeftovers(h.src), [])
    assert.match(readText(target, 'SKILL.md'), /version: 4\.13\.22/)
    assert.equal(readText(target, 'old-only.txt'), 'old')
    const trashRoot = join(h.homeDir, '.dsh', 'skill-admin', 'trash')
    assert.equal(existsSync(trashRoot) ? readdirSync(trashRoot).length : 0, 0)
  } finally {
    h.cleanup()
  }
})
