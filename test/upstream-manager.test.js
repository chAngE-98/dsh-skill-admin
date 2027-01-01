import test from 'node:test'
import assert from 'node:assert/strict'
import fs, { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { makeManagerHarness, makeSkill, callHandler } from './helpers.js'
import {
  bytesResponse,
  createFakeFetch,
  jsonResponse,
  makeClawHubFixture,
  makeGithubFixture,
  makeSkillsShFixture,
} from './upstream-helpers.js'
import {
  clawhubFingerprint,
  gitBlobSha1,
  githubFingerprint,
  localContentDigest,
  sha256Hex,
} from '../src/upstreams.js'
import { registerApi } from '../src/api.js'

const SUBDIR = '.dsh/skills/impeccable'
const NOW = '2026-12-30T01:02:03.456Z'
const SHA = 'f'.repeat(40)

function skillDoc(name, version = null) {
  return `---\nname: ${name}\ndescription: Upstream ${name}.\n${version ? `version: ${version}\n` : ''}---\n\n# ${name} upstream\n`
}

function writeLocalFiles(root, files) {
  for (const [rel, content] of Object.entries(files)) {
    const abs = join(root, ...rel.split('/'))
    mkdirSync(dirname(abs), { recursive: true })
    writeFileSync(abs, content)
  }
}

function readText(root, rel) {
  return readFileSync(join(root, ...rel.split('/')), 'utf8')
}

function listFiles(root) {
  const out = {}
  const walk = (dir, prefix) => {
    for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const rel = prefix === '' ? entry.name : `${prefix}/${entry.name}`
      const abs = join(dir, entry.name)
      if (entry.isDirectory()) walk(abs, rel)
      else out[rel] = readFileSync(abs)
    }
  }
  walk(root, '')
  return out
}

function relativeContent(spec) {
  return Buffer.isBuffer(spec)
    ? spec
    : Buffer.from(spec !== null && typeof spec === 'object' ? spec.content : spec, 'utf8')
}

function expectedFingerprint(relative) {
  const entries = Object.entries(relative).map(([path, spec]) => ({
    path,
    sha: gitBlobSha1(relativeContent(spec)),
  }))
  return githubFingerprint(entries)
}

function makeGitHubFromRelative(relative, { sha = SHA } = {}) {
  const files = Object.fromEntries(Object.entries(relative).map(([rel, spec]) => [`${SUBDIR}/${rel}`, spec]))
  const fixture = makeGithubFixture({ sha, files })
  const fake = createFakeFetch(fixture.handler)
  return { fixture, fake }
}

function richUpstreamRelative(version = '4.13.24') {
  return {
    'SKILL.md': skillDoc('impeccable', version),
    'keep.txt': 'keep',
    'change.txt': 'upstream change',
    'nested/static.txt': 'static',
    'new.txt': 'new file',
    'bin/tool.sh': { content: '#!/bin/sh\necho hi\n', mode: '100755' },
  }
}

async function setGithubUpstream(h, name = 'impeccable', subdir = SUBDIR) {
  return h.manager.setUpstream({
    name,
    upstream: { kind: 'github', owner: 'pbakaus', repo: 'impeccable', subdir },
  })
}

async function rejectsManager(promise, code, status, pattern) {
  await assert.rejects(promise, error => {
    assert.equal(error.name, 'ManagerError', error.message)
    assert.equal(error.code, code, error.message)
    if (status !== undefined) assert.equal(error.status, status)
    if (pattern) assert.match(error.message, pattern)
    return true
  })
}

test('set-upstream validates, persists baseline metadata only, ignores request metadata, and clears cache', async () => {
  const h = makeManagerHarness({
    fetchImpl: () => { throw new Error('set-upstream must not touch the network') },
  })
  try {
    const res = await h.manager.setUpstream({
      name: 'impeccable',
      upstream: {
        kind: 'github',
        owner: 'pbakaus',
        repo: 'impeccable',
        subdir: SUBDIR,
        ref: '',
        version: '0.0.1',
        refSha: 'stale-ref',
        fingerprint: 'stale-fp',
        localDigest: 'stale-digest',
        updatedAt: '1999-01-01T00:00:00.000Z',
      },
    })
    assert.equal(res.result.name, 'impeccable')
    assert.deepEqual(res.result.upstream, {
      kind: 'github',
      owner: 'pbakaus',
      repo: 'impeccable',
      ref: '',
      subdir: SUBDIR,
      version: '4.13.22',
      updatedAt: NOW,
    })
    const skill = res.state.skills.find(s => s.name === 'impeccable')
    assert.deepEqual(skill.upstream, res.result.upstream)
    assert.equal(skill.update, null)
    const target = join(h.src, 'impeccable')
    const stored = h.state.upstreams.impeccable
    assert.equal(stored.version, '4.13.22')
    assert.equal(stored.localDigest, localContentDigest({ kind: 'directory', dirPath: target }))
    assert.equal(stored.updatedAt, NOW)
    assert.equal(stored.fingerprint, undefined)
    assert.equal(stored.refSha, undefined)
    assert.equal('fingerprint' in res.result.upstream, false)
    assert.equal('localDigest' in res.result.upstream, false)
    assert.equal(h.edits.length, 1)
    assert.deepEqual(Object.keys(h.edits[0].patch), ['upstreams'])

    // Flat skills are supported for set-upstream using only SKILL.md content.
    const flatRes = await h.manager.setUpstream({
      name: 'other',
      upstream: { kind: 'skills-sh', source: 'pbakaus/impeccable', skillId: 'other' },
    })
    assert.equal(flatRes.result.upstream.version, '1.0.0')
    assert.equal(
      h.state.upstreams.other.localDigest,
      localContentDigest({ kind: 'file', filePath: join(h.src, 'other.md') }),
    )

    const editsBefore = h.edits.length
    await rejectsManager(
      h.manager.setUpstream({ name: 'impeccable', upstream: { kind: 'github', owner: 'bad owner', repo: 'r' } }),
      'upstream-invalid', 400,
    )
    await rejectsManager(
      h.manager.setUpstream({ name: 'impeccable', upstream: { kind: 'github', owner: 'ok', repo: 'r', extra: true } }),
      'upstream-invalid', 400,
    )
    await rejectsManager(
      h.manager.setUpstream({ name: 'nope', upstream: { kind: 'github', owner: 'ok', repo: 'r' } }),
      'skill-not-found', 404,
    )
    assert.equal(h.edits.length, editsBefore, 'invalid set-upstream never writes configuration')
  } finally {
    h.cleanup()
  }

  const h2 = makeManagerHarness({ ctx: null })
  try {
    await rejectsManager(
      h2.manager.setUpstream({ name: 'impeccable', upstream: { kind: 'clawhub', slug: 'impeccable' } }),
      'config-unavailable', 503,
    )
  } finally {
    h2.cleanup()
  }
})

test('remove-upstream removes entries, no-ops without writes, and clears the check cache', async () => {
  const fixture = makeGithubFixture({ files: { [`${SUBDIR}/SKILL.md`]: skillDoc('impeccable', '4.13.22') } })
  const fake = createFakeFetch(fixture.handler)
  const h = makeManagerHarness({ fetchImpl: fake.fetchImpl })
  try {
    await setGithubUpstream(h)
    await h.manager.checkUpdates({ name: 'impeccable' })
    assert.equal(h.manager.getState().skills.find(s => s.name === 'impeccable').update.status, 'update-available')

    const removed = await h.manager.removeUpstream({ name: 'impeccable' })
    assert.deepEqual(removed.result, { name: 'impeccable', removed: true })
    const skill = removed.state.skills.find(s => s.name === 'impeccable')
    assert.equal(skill.upstream, null)
    assert.equal(skill.update, null)
    assert.equal(h.state.upstreams.impeccable, undefined)
    assert.deepEqual(Object.keys(h.edits.at(-1).patch), ['upstreams'])

    const editsBefore = h.edits.length
    const noop = await h.manager.removeUpstream({ name: 'other' })
    assert.deepEqual(noop.result, { name: 'other', removed: false })
    assert.equal(h.edits.length, editsBefore, 'no entry means no configuration write')
    await rejectsManager(h.manager.removeUpstream({ name: '' }), 'invalid-request', 400)
  } finally {
    h.cleanup()
  }
})

test('check-updates reports update-available, adapter impact, caches in memory, and never auto-checks', async () => {
  const fixture = makeGithubFixture({
    sha: SHA,
    files: { [`${SUBDIR}/SKILL.md`]: skillDoc('impeccable', '4.13.24') },
  })
  const fake = createFakeFetch(fixture.handler)
  const h = makeManagerHarness({ fetchImpl: fake.fetchImpl })
  try {
    await setGithubUpstream(h)
    assert.equal(fake.calls.length, 0, 'set-upstream is offline')

    const out = await h.manager.checkUpdates({ name: 'impeccable' })
    assert.equal(out.result.results.length, 1)
    const result = out.result.results[0]
    assert.equal(result.name, 'impeccable')
    assert.equal(result.status, 'update-available')
    assert.equal(result.checkedAt, NOW)
    assert.equal(result.currentVersion, '4.13.22')
    assert.equal(result.latestVersion, '4.13.24')
    assert.equal(result.latestRef, SHA)
    assert.equal(result.currentRef, null)
    assert.equal(result.localModified, false)
    assert.deepEqual(result.adapterImpact, [{
      adapterId: 'impeccable',
      skill: 'impeccable',
      expectedVersion: '4.13.22',
      latestVersion: '4.13.24',
    }])
    assert.equal('message' in result, false)
    const stateSkill = out.state.skills.find(s => s.name === 'impeccable')
    const { name: _name, ...stateUpdate } = result
    assert.deepEqual(stateSkill.update, stateUpdate)
    assert.equal('fingerprint' in stateSkill.upstream, false)
    assert.equal('localDigest' in stateSkill.upstream, false)

    const callsAfterCheck = fake.calls.length
    const fresh = h.manager.getState()
    assert.equal(fresh.skills.find(s => s.name === 'impeccable').update.status, 'update-available')
    assert.equal(fake.calls.length, callsAfterCheck, 'getState never triggers network requests')
    assert.ok(fake.calls.some(c => c.pathname === '/repos/pbakaus/impeccable'))
    assert.ok(fake.calls.some(c => c.pathname.includes('/git/trees/')))
    assert.equal(fake.calls.some(c => c.hostname === 'codeload.github.com'), false)

    // Batch mode over an empty upstream set returns an empty result without requests.
    const h2 = makeManagerHarness({ fetchImpl: () => { throw new Error('no network expected') } })
    try {
      const empty = await h2.manager.checkUpdates({})
      assert.deepEqual(empty.result.results, [])
      assert.ok(empty.state.skills.every(s => s.update === null && s.upstream === null))
    } finally {
      h2.cleanup()
    }
  } finally {
    h.cleanup()
  }
})

test('check-updates distinguishes up-to-date from content/version changes across hash modes', async () => {
  // GitHub: local content and version match the tree snapshot exactly.
  const h = makeManagerHarness()
  try {
    const localText = readFileSync(join(h.src, 'impeccable', 'SKILL.md'), 'utf8')
    const fixture = makeGithubFixture({ sha: SHA, files: { [`${SUBDIR}/SKILL.md`]: localText } })
    const fake = createFakeFetch(fixture.handler)
    const hReal = makeManagerHarness({ fetchImpl: fake.fetchImpl })
    try {
      await setGithubUpstream(hReal)
      const out = await hReal.manager.checkUpdates({ name: 'impeccable' })
      const result = out.result.results[0]
      assert.equal(result.status, 'up-to-date')
      assert.equal(result.currentVersion, '4.13.22')
      assert.equal(result.latestVersion, '4.13.22')
      assert.equal(result.localModified, false)
      assert.deepEqual(result.adapterImpact, [])
      assert.equal(out.state.skills.find(s => s.name === 'impeccable').update.status, 'up-to-date')
    } finally {
      hReal.cleanup()
    }
  } finally {
    h.cleanup()
  }

  // Both versions missing: only content determines status.
  {
    let currentFetch = () => { throw new Error('not ready') }
    const h = makeManagerHarness({ fetchImpl: (...args) => currentFetch(...args) })
    try {
      makeSkill(h.src, 'noversion', { version: undefined })
      const text = readFileSync(join(h.src, 'noversion', 'SKILL.md'), 'utf8')
      const fixture = makeGithubFixture({ sha: SHA, files: { 'noversion/SKILL.md': text } })
      const fake = createFakeFetch(fixture.handler)
      currentFetch = fake.fetchImpl
      await h.manager.setUpstream({
        name: 'noversion',
        upstream: { kind: 'github', owner: 'pbakaus', repo: 'impeccable', subdir: 'noversion' },
      })
      const out = await h.manager.checkUpdates({ name: 'noversion' })
      const result = out.result.results[0]
      assert.equal(result.currentVersion, null)
      assert.equal(result.latestVersion, null)
      assert.equal(result.status, 'up-to-date')
    } finally {
      h.cleanup()
    }
  }

  // ClawHub: identical content but a higher latestVersion is still an update.
  {
    let currentFetch = () => { throw new Error('not ready') }
    const h = makeManagerHarness({ fetchImpl: (...args) => currentFetch(...args) })
    try {
      const localText = readFileSync(join(h.src, 'impeccable', 'SKILL.md'), 'utf8')
      const fixture = makeClawHubFixture({ slug: 'impeccable', version: '9.9.9', files: { 'SKILL.md': localText } })
      const fake = createFakeFetch(fixture.handler)
      currentFetch = fake.fetchImpl
      await h.manager.setUpstream({ name: 'impeccable', upstream: { kind: 'clawhub', slug: 'impeccable' } })
      const out = await h.manager.checkUpdates({ name: 'impeccable' })
      const result = out.result.results[0]
      assert.equal(result.status, 'update-available')
      assert.equal(result.currentVersion, '4.13.22')
      assert.equal(result.latestVersion, '9.9.9')
      assert.equal(result.latestRef, '9.9.9')
      assert.equal(result.localModified, false)
      assert.deepEqual(result.adapterImpact, [{
        adapterId: 'impeccable',
        skill: 'impeccable',
        expectedVersion: '4.13.22',
        latestVersion: '9.9.9',
      }])
    } finally {
      h.cleanup()
    }
  }

  // GitHub: version unchanged but content differs is still update-available (and no adapter warning).
  {
    let currentFetch = () => { throw new Error('not ready') }
    const h = makeManagerHarness({ fetchImpl: (...args) => currentFetch(...args) })
    try {
      const localText = readFileSync(join(h.src, 'impeccable', 'SKILL.md'), 'utf8')
      const changed = localText.replace('Test body for impeccable.', 'Different upstream body.')
      const fixture = makeGithubFixture({ sha: SHA, files: { [`${SUBDIR}/SKILL.md`]: changed } })
      const fake = createFakeFetch(fixture.handler)
      currentFetch = fake.fetchImpl
      await setGithubUpstream(h)
      const out = await h.manager.checkUpdates({ name: 'impeccable' })
      const result = out.result.results[0]
      assert.equal(result.status, 'update-available')
      assert.equal(result.currentVersion, '4.13.22')
      assert.equal(result.latestVersion, '4.13.22')
      assert.deepEqual(result.adapterImpact, [])
    } finally {
      h.cleanup()
    }
  }
})

test('check-updates reports localModified, isolates per-skill errors, and validates input', async () => {
  const fixture = makeGithubFixture({ sha: SHA, files: { [`${SUBDIR}/SKILL.md`]: skillDoc('impeccable', '4.13.22') } })
  const fake = createFakeFetch(fixture.handler)
  const h = makeManagerHarness({ fetchImpl: fake.fetchImpl })
  try {
    await setGithubUpstream(h)
    await h.manager.setUpstream({
      name: 'other',
      upstream: { kind: 'github', owner: 'pbakaus', repo: 'missing', subdir: '' },
    })
    writeFileSync(join(h.src, 'impeccable', 'local-extra.txt'), 'mine')

    const out = await h.manager.checkUpdates({})
    assert.equal(out.result.results.length, 2)
    const impeccable = out.result.results.find(r => r.name === 'impeccable')
    assert.equal(impeccable.status, 'update-available')
    assert.equal(impeccable.localModified, true)
    const other = out.result.results.find(r => r.name === 'other')
    assert.equal(other.status, 'error')
    assert.equal(typeof other.message, 'string')
    assert.ok(other.message.length > 0)
    assert.equal(other.message.includes('    at '), false, 'no stack traces in error rows')
    assert.equal(other.currentVersion, '1.0.0')
    assert.equal(other.latestVersion, null)
    assert.equal(other.latestRef, null)
    assert.equal(other.currentRef, null)
    assert.equal(other.localModified, false)
    assert.deepEqual(other.adapterImpact, [])
    assert.equal(out.state.skills.find(s => s.name === 'other').update.status, 'error')
    assert.equal(out.state.skills.find(s => s.name === 'other').update.message, other.message)
    assert.ok(h.logs.some(l => l.event === 'manager.upstream.check' && l.name === 'other' && l.outcome === 'error' && l.errorCode))

    await rejectsManager(h.manager.checkUpdates({ name: 'nope' }), 'skill-not-found', 404)
    await rejectsManager(h.manager.checkUpdates({ name: '' }), 'invalid-request', 400)
    await rejectsManager(h.manager.checkUpdates({ name: 42 }), 'invalid-request', 400)
    await h.manager.removeUpstream({ name: 'other' })
    await rejectsManager(h.manager.checkUpdates({ name: 'other' }), 'upstream-missing', 409)
  } finally {
    h.cleanup()
  }
})

test('upstream check errors and logs never expose tokens; tokens are only sent to api.github.com', async () => {
  const token = 'SUPER-SECRET-TOKEN-987'
  const failing = createFakeFetch(() => Promise.reject(new Error(`network down for ${token}`)))
  const hFail = makeManagerHarness({ fetchImpl: failing.fetchImpl, env: { GITHUB_TOKEN: token } })
  try {
    await setGithubUpstream(hFail)
    const out = await hFail.manager.checkUpdates({ name: 'impeccable' })
    const result = out.result.results[0]
    assert.equal(result.status, 'error')
    assert.equal(result.message.includes(token), false)
    assert.equal(JSON.stringify(out.state).includes(token), false)
    assert.equal(JSON.stringify(hFail.logs).includes(token), false)
    assert.ok(hFail.logs.some(l => l.event === 'manager.upstream.check' && l.outcome === 'error' && l.errorCode === 'upstream-unreachable'))
    const logKeys = new Set(hFail.logs.filter(l => l.event.startsWith('manager.upstream.')).flatMap(l => Object.keys(l)))
    for (const key of logKeys) assert.ok(['level', 'event', 'name', 'kind', 'outcome', 'errorCode'].includes(key), `unexpected log key ${key}`)
  } finally {
    hFail.cleanup()
  }

  const fixture = makeGithubFixture({ files: { [`${SUBDIR}/SKILL.md`]: skillDoc('impeccable', '4.13.22') } })
  const fake = createFakeFetch(fixture.handler)
  const hOk = makeManagerHarness({ fetchImpl: fake.fetchImpl, env: { GITHUB_TOKEN: token } })
  try {
    await setGithubUpstream(hOk)
    const out = await hOk.manager.checkUpdates({ name: 'impeccable' })
    assert.equal(out.result.results[0].status, 'update-available')
    for (const call of fake.calls) {
      if (call.hostname === 'api.github.com') assert.equal(call.headers.authorization, `Bearer ${token}`)
      else assert.equal(call.headers.authorization, undefined)
    }
    assert.equal(JSON.stringify(out.state).includes(token), false)
    assert.equal(JSON.stringify(hOk.logs).includes(token), false)
  } finally {
    hOk.cleanup()
  }
})

test('check cache clears after set-upstream, remove-upstream, update success, and delete-skill', async () => {
  const fixture = makeGithubFixture({ files: { [`${SUBDIR}/SKILL.md`]: skillDoc('impeccable', '4.13.22') } })
  const fake = createFakeFetch(fixture.handler)
  const h = makeManagerHarness({ fetchImpl: fake.fetchImpl })
  try {
    await setGithubUpstream(h)
    await h.manager.checkUpdates({ name: 'impeccable' })
    assert.equal(h.manager.getState().skills.find(s => s.name === 'impeccable').update.status, 'update-available')

    await setGithubUpstream(h)
    assert.equal(h.manager.getState().skills.find(s => s.name === 'impeccable').update, null)

    await h.manager.checkUpdates({ name: 'impeccable' })
    await h.manager.removeUpstream({ name: 'impeccable' })
    assert.equal(h.manager.getState().skills.find(s => s.name === 'impeccable').update, null)

    await setGithubUpstream(h)
    const out = await h.manager.updateSkill({ name: 'impeccable' })
    assert.equal(out.state.skills.find(s => s.name === 'impeccable').update, null)

    await setGithubUpstream(h)
    assert.equal(h.state.upstreams.impeccable.version, '4.13.22')
    assert.equal(h.state.upstreams.impeccable.fingerprint, undefined, 'set-upstream clears old fingerprint')
    assert.equal(h.state.upstreams.impeccable.refSha, undefined, 'set-upstream clears old refSha')

    await h.manager.checkUpdates({ name: 'impeccable' })
    assert.notEqual(h.manager.getState().skills.find(s => s.name === 'impeccable').update, null)
    await h.manager.deleteSkill({ name: 'impeccable' })
    makeSkill(h.src, 'impeccable', { version: '4.13.22' })
    const recreated = h.manager.getState().skills.find(s => s.name === 'impeccable')
    assert.ok(recreated)
    assert.equal(recreated.update, null, 'delete-skill clears the cached check result')
  } finally {
    h.cleanup()
  }
})

test('update-skill performs a safe delta update through trash and persists the new baseline', async () => {
  const relative = richUpstreamRelative()
  const { fixture, fake } = makeGitHubFromRelative(relative)
  const h = makeManagerHarness({ fetchImpl: fake.fetchImpl })
  try {
    const target = join(h.src, 'impeccable')
    writeLocalFiles(target, {
      'keep.txt': 'keep',
      'change.txt': 'old change',
      'nested/static.txt': 'static',
      'remove.txt': 'only local',
    })
    await setGithubUpstream(h)
    const before = h.manager.getState()
    const beforeWorkspaces = JSON.stringify(h.state.workspaces)
    const beforeHooks = JSON.stringify(h.state.hooks)
    const beforeSources = JSON.stringify(h.state.sources)
    const check = await h.manager.checkUpdates({ name: 'impeccable' })
    assert.equal(check.result.results[0].status, 'update-available')
    const editsBefore = h.edits.length
    fake.calls.length = 0

    const out = await h.manager.updateSkill({ name: 'impeccable' })
    const result = out.result
    assert.equal(result.name, 'impeccable')
    assert.equal(result.updated, true)
    assert.equal(result.fromVersion, '4.13.22')
    assert.equal(result.toVersion, '4.13.24')
    assert.equal(result.latestRef, SHA)
    assert.equal(result.localModified, false)
    assert.deepEqual(result.adapterImpact, [{
      adapterId: 'impeccable',
      skill: 'impeccable',
      expectedVersion: '4.13.22',
      latestVersion: '4.13.24',
    }])
    assert.equal(basename(result.trashedTo), '2026-12-30T01-02-03-456Z-impeccable')
    assert.ok(result.trashedTo.startsWith(join(h.homeDir, '.dsh', 'skill-admin', 'trash')))

    // Old version (including locally modified/extra files) is in the trash.
    const trashedSkill = join(result.trashedTo, 'impeccable')
    assert.match(readText(trashedSkill, 'SKILL.md'), /version: 4\.13\.22/)
    assert.equal(readText(trashedSkill, 'remove.txt'), 'only local')
    assert.equal(readText(trashedSkill, 'change.txt'), 'old change')

    // New tree matches the upstream manifest exactly.
    assert.deepEqual(Object.keys(listFiles(target)).sort(), Object.keys(relative).sort())
    assert.equal(readText(target, 'SKILL.md'), relative['SKILL.md'])
    assert.equal(readText(target, 'change.txt'), 'upstream change')
    assert.equal(readText(target, 'new.txt'), 'new file')
    assert.equal(readText(target, 'keep.txt'), 'keep')
    assert.equal(existsSync(join(target, 'remove.txt')), false)
    if (process.platform !== 'win32') {
      assert.ok((statSync(join(target, 'bin', 'tool.sh')).mode & 0o111) !== 0, 'executable bit propagated')
    }

    // Delta: only changed/new files are downloaded via raw; unchanged files are reused locally.
    const rawPaths = fake.calls
      .filter(c => c.hostname === 'raw.githubusercontent.com')
      .map(c => c.pathname.split('/').filter(Boolean).map(decodeURIComponent).slice(3).join('/'))
    assert.ok(rawPaths.includes(`${SUBDIR}/SKILL.md`))
    assert.ok(rawPaths.includes(`${SUBDIR}/change.txt`))
    assert.ok(rawPaths.includes(`${SUBDIR}/new.txt`))
    assert.ok(rawPaths.includes(`${SUBDIR}/bin/tool.sh`))
    assert.equal(rawPaths.some(p => p.endsWith('/keep.txt') || p.endsWith('/nested/static.txt')), false)
    assert.equal(fake.calls.some(c => c.hostname === 'codeload.github.com'), false)

    // State reflects the new version and paused adapter, cache is cleared.
    const stateSkill = out.state.skills.find(s => s.name === 'impeccable')
    assert.equal(stateSkill.version, '4.13.24')
    assert.equal(stateSkill.update, null)
    assert.equal(stateSkill.upstream.version, '4.13.24')
    assert.equal(stateSkill.upstream.refSha, SHA)
    const adapter = out.state.adapters.find(a => a.id === 'impeccable')
    assert.equal(adapter.expectedVersion, '4.13.22')
    assert.equal(adapter.actualVersion, '4.13.24')
    assert.equal(adapter.configEnabled, false)

    // Visibility/hook/source configuration is untouched.
    assert.equal(JSON.stringify(h.state.workspaces), beforeWorkspaces)
    assert.equal(JSON.stringify(h.state.hooks), beforeHooks)
    assert.equal(JSON.stringify(h.state.sources), beforeSources)
    assert.deepEqual(out.state.workspaces, before.workspaces)
    assert.equal(out.state.config.hooksEnabled, before.config.hooksEnabled)

    // Baseline persisted with fingerprint/localDigest (hidden from state.upstream).
    const record = h.state.upstreams.impeccable
    assert.equal(record.version, '4.13.24')
    assert.equal(record.refSha, SHA)
    assert.equal(record.fingerprint, expectedFingerprint(relative))
    assert.equal(record.localDigest, localContentDigest({ kind: 'directory', dirPath: target }))
    assert.equal(record.updatedAt, NOW)
    assert.equal(record.kind, 'github')
    assert.equal(record.owner, 'pbakaus')
    assert.equal(record.repo, 'impeccable')
    assert.equal(record.subdir, SUBDIR)
    assert.equal(h.edits.length, editsBefore + 1)
    assert.deepEqual(Object.keys(h.edits.at(-1).patch), ['upstreams'])
    assert.deepEqual(readdirSync(h.src).filter(n => n.startsWith('.skill-admin-staging-')), [])
    assert.ok(h.invalidations.n >= 1)
  } finally {
    h.cleanup()
  }
})

test('update-skill marks localModified and moves the modified old tree to trash', async () => {
  const relative = { 'SKILL.md': skillDoc('impeccable', '4.13.22') }
  const { fake } = makeGitHubFromRelative(relative)
  const h = makeManagerHarness({ fetchImpl: fake.fetchImpl })
  try {
    const target = join(h.src, 'impeccable')
    await setGithubUpstream(h)
    writeLocalFiles(target, { 'local-extra.txt': 'mine' })
    const out = await h.manager.updateSkill({ name: 'impeccable' })
    assert.equal(out.result.localModified, true)
    assert.equal(readText(join(out.result.trashedTo, 'impeccable'), 'local-extra.txt'), 'mine')
    assert.deepEqual(Object.keys(listFiles(target)), ['SKILL.md'])
    assert.equal(readText(target, 'SKILL.md'), relative['SKILL.md'])
  } finally {
    h.cleanup()
  }
})

test('update-skill succeeds through GitHub blob fallback when raw is unreachable', async () => {
  const relative = {
    'SKILL.md': skillDoc('impeccable', '4.13.22'),
    'keep.txt': 'keep',
    'new.txt': 'new',
  }
  const { fixture } = makeGitHubFromRelative(relative)
  const fake = createFakeFetch(req => {
    const parts = req.pathname.split('/').filter(Boolean).map(decodeURIComponent)
    if (req.hostname === 'raw.githubusercontent.com') throw new Error('fetch failed: ECONNRESET')
    if (req.hostname === 'api.github.com' && parts[3] === 'git' && parts[4] === 'blobs') {
      for (const content of Object.values(relative)) {
        const buf = Buffer.from(content, 'utf8')
        if (gitBlobSha1(buf) === parts[5]) {
          return jsonResponse({ sha: parts[5], size: buf.length, encoding: 'base64', content: buf.toString('base64') })
        }
      }
      return jsonResponse({ message: 'Not Found' }, { status: 404 })
    }
    return fixture.handler(req)
  })
  const h = makeManagerHarness({ fetchImpl: fake.fetchImpl })
  try {
    const target = join(h.src, 'impeccable')
    writeLocalFiles(target, { 'keep.txt': 'keep' })
    await setGithubUpstream(h)
    const out = await h.manager.updateSkill({ name: 'impeccable' })
    assert.equal(out.result.toVersion, '4.13.22')
    assert.deepEqual(Object.keys(listFiles(target)).sort(), ['SKILL.md', 'keep.txt', 'new.txt'])
    assert.equal(readText(target, 'new.txt'), 'new')
    assert.equal(out.state.skills.find(s => s.name === 'impeccable').version, '4.13.22')
    assert.equal(h.state.upstreams.impeccable.version, '4.13.22')
    assert.equal(h.state.upstreams.impeccable.localDigest, localContentDigest({ kind: 'directory', dirPath: target }))
    const blobCalls = fake.calls.filter(c => c.pathname.includes('/git/blobs/'))
    assert.ok(blobCalls.length >= 2, 'SKILL.md and new.txt fetched via blob fallback')
    assert.equal(fake.calls.some(c => c.hostname === 'codeload.github.com'), false)
    const keepSha = gitBlobSha1(Buffer.from('keep'))
    assert.equal(blobCalls.some(c => c.pathname.endsWith(`/git/blobs/${keepSha}`)), false, 'unchanged keep.txt is reused locally')
  } finally {
    h.cleanup()
  }
})

test('update-skill rejects up-to-date skills with update-unavailable without side effects', async () => {
  const h = makeManagerHarness()
  try {
    const localText = readFileSync(join(h.src, 'impeccable', 'SKILL.md'), 'utf8')
    const fixture = makeGithubFixture({ sha: SHA, files: { [`${SUBDIR}/SKILL.md`]: localText } })
    const fake = createFakeFetch(fixture.handler)
    const hReal = makeManagerHarness({ fetchImpl: fake.fetchImpl })
    try {
      const target = join(hReal.src, 'impeccable')
      await setGithubUpstream(hReal)
      const editsBefore = hReal.edits.length
      fake.calls.length = 0
      await rejectsManager(hReal.manager.updateSkill({ name: 'impeccable' }), 'update-unavailable', 409, /最新/)
      assert.equal(readText(target, 'SKILL.md'), localText)
      assert.equal(existsSync(join(hReal.homeDir, '.dsh', 'skill-admin', 'trash')), false)
      assert.equal(hReal.edits.length, editsBefore)
      assert.deepEqual(readdirSync(hReal.src).filter(n => n.startsWith('.skill-admin-staging-')), [])
      assert.equal(hReal.manager.getState().skills.find(s => s.name === 'impeccable').version, '4.13.22')
    } finally {
      hReal.cleanup()
    }
  } finally {
    h.cleanup()
  }
})

test('update-skill rejects a SKILL.md name mismatch before touching the target', async () => {
  const relative = { 'SKILL.md': skillDoc('other-name', '4.13.22') }
  const { fake } = makeGitHubFromRelative(relative)
  const h = makeManagerHarness({ fetchImpl: fake.fetchImpl })
  try {
    const target = join(h.src, 'impeccable')
    const oldText = readText(target, 'SKILL.md')
    await setGithubUpstream(h)
    const editsBefore = h.edits.length
    await rejectsManager(h.manager.updateSkill({ name: 'impeccable' }), 'snapshot-invalid', 422, /name/)
    assert.equal(readText(target, 'SKILL.md'), oldText)
    assert.equal(existsSync(join(h.homeDir, '.dsh', 'skill-admin', 'trash')), false)
    assert.equal(h.edits.length, editsBefore)
    assert.deepEqual(readdirSync(h.src).filter(n => n.startsWith('.skill-admin-staging-')), [])
    const state = h.manager.getState()
    assert.equal(state.skills.find(s => s.name === 'impeccable').version, '4.13.22')
    assert.equal(h.state.upstreams.impeccable.version, '4.13.22')
  } finally {
    h.cleanup()
  }
})

test('update-skill leaves the target untouched when a changed file download fails or fails verification', async () => {
  const relative = { 'SKILL.md': skillDoc('impeccable', '4.13.22'), 'new.txt': 'new' }
  for (const mode of ['http', 'tamper']) {
    const files = Object.fromEntries(Object.entries(relative).map(([rel, spec]) => [`${SUBDIR}/${rel}`, spec]))
    const fixture = makeGithubFixture({ sha: SHA, files })
    const fake = createFakeFetch(req => {
      if (req.hostname === 'raw.githubusercontent.com' && req.pathname.endsWith('/new.txt')) {
        return mode === 'http' ? jsonResponse({ message: 'boom' }, { status: 500 }) : bytesResponse('tampered')
      }
      if (mode === 'http' && req.hostname === 'api.github.com' && req.pathname.includes('/git/blobs/')) {
        return jsonResponse({ message: 'blob boom' }, { status: 500 })
      }
      return fixture.handler(req)
    })
    const h = makeManagerHarness({ fetchImpl: fake.fetchImpl })
    try {
      const target = join(h.src, 'impeccable')
      writeLocalFiles(target, { 'keep.txt': 'keep' })
      await setGithubUpstream(h)
      const editsBefore = h.edits.length
      const before = listFiles(target)
      if (mode === 'http') {
        await rejectsManager(h.manager.updateSkill({ name: 'impeccable' }), 'upstream-unreachable', 502)
      } else {
        await rejectsManager(h.manager.updateSkill({ name: 'impeccable' }), 'snapshot-invalid', 422, /校验失败/)
      }
      assert.deepEqual(listFiles(target), before)
      assert.equal(existsSync(join(h.homeDir, '.dsh', 'skill-admin', 'trash')), false)
      assert.equal(h.edits.length, editsBefore)
      assert.equal(h.state.upstreams.impeccable.version, '4.13.22')
      assert.deepEqual(readdirSync(h.src).filter(n => n.startsWith('.skill-admin-staging-')), [])
      assert.equal(h.manager.getState().skills.find(s => s.name === 'impeccable').version, '4.13.22')
    } finally {
      h.cleanup()
    }
  }

  // Traversal / invalid paths are rejected before staging and never write outside the target.
  const badTree = makeGithubFixture({
    sha: SHA,
    files: { [`${SUBDIR}/SKILL.md`]: skillDoc('impeccable', '4.13.22') },
    extraTree: [{ path: `${SUBDIR}/../evil.txt`, mode: '100644', type: 'blob', sha: 'e'.repeat(40), size: 1 }],
  })
  const hBad = makeManagerHarness({ fetchImpl: createFakeFetch(badTree.handler).fetchImpl })
  try {
    const target = join(hBad.src, 'impeccable')
    const before = listFiles(target)
    await setGithubUpstream(hBad)
    await rejectsManager(hBad.manager.updateSkill({ name: 'impeccable' }), 'upstream-invalid', 400, /路径/)
    assert.deepEqual(listFiles(target), before)
    assert.equal(existsSync(join(hBad.src, 'evil.txt')), false)
    assert.equal(existsSync(join(hBad.src, '..', 'evil.txt')), false)
  } finally {
    hBad.cleanup()
  }
})

test('update-skill rolls back disk and clears cache when persisting the baseline fails', async () => {
  const relative = { 'SKILL.md': skillDoc('impeccable', '4.13.24'), 'new.txt': 'new' }
  const { fake } = makeGitHubFromRelative(relative)
  const h = makeManagerHarness({
    fetchImpl: fake.fetchImpl,
    onEdit: async patch => {
      if (patch.upstreams?.impeccable?.version === '4.13.24') throw new Error('simulated config write failure')
    },
  })
  try {
    const target = join(h.src, 'impeccable')
    writeLocalFiles(target, { 'keep.txt': 'keep', 'old-only.txt': 'old' })
    await setGithubUpstream(h)
    await h.manager.checkUpdates({ name: 'impeccable' })
    assert.notEqual(h.manager.getState().skills.find(s => s.name === 'impeccable').update, null)
    const before = listFiles(target)
    const oldUpstreams = JSON.stringify(h.state.upstreams)
    const editsBefore = h.edits.length
    await rejectsManager(h.manager.updateSkill({ name: 'impeccable' }), 'write-failed', 500)
    assert.deepEqual(listFiles(target), before, 'old target restored after persist failure')
    assert.equal(existsSync(join(target, 'new.txt')), false)
    assert.equal(JSON.stringify(h.state.upstreams), oldUpstreams)
    assert.equal(h.edits.length, editsBefore + 1)
    const trashRoot = join(h.homeDir, '.dsh', 'skill-admin', 'trash')
    assert.equal(existsSync(trashRoot) ? readdirSync(trashRoot).length : 0, 0, 'trash container cleaned after restore')
    assert.deepEqual(readdirSync(h.src).filter(n => n.startsWith('.skill-admin-staging-')), [])
    const state = h.manager.getState()
    assert.equal(state.skills.find(s => s.name === 'impeccable').version, '4.13.22')
    assert.equal(state.skills.find(s => s.name === 'impeccable').update, null, 'cache cleared on persist failure')
    assert.ok(h.logs.some(l => l.event === 'manager.upstream.update' && l.outcome === 'error' && l.errorCode === 'write-failed'))
  } finally {
    h.cleanup()
  }
})

test('update-skill rolls back the old target when swapping the staging directory fails', async () => {
  const relative = { 'SKILL.md': skillDoc('impeccable', '4.13.22'), 'new.txt': 'new' }
  const { fake } = makeGitHubFromRelative(relative)
  let failTarget = null
  const fsProxy = new Proxy(fs, {
    get(obj, prop) {
      if (prop === 'renameSync') {
        return (from, to, ...rest) => {
          if (failTarget && String(from).includes('.skill-admin-staging-') && to === failTarget) {
            throw new Error('injected swap failure')
          }
          return fs.renameSync(from, to, ...rest)
        }
      }
      const value = obj[prop]
      return typeof value === 'function' ? value.bind(obj) : value
    },
  })
  const h = makeManagerHarness({ fetchImpl: fake.fetchImpl, fsImpl: fsProxy })
  try {
    const target = join(h.src, 'impeccable')
    failTarget = target
    writeLocalFiles(target, { 'old-only.txt': 'old' })
    await setGithubUpstream(h)
    const before = listFiles(target)
    const editsBefore = h.edits.length
    await rejectsManager(h.manager.updateSkill({ name: 'impeccable' }), 'write-failed', 500)
    assert.deepEqual(listFiles(target), before)
    const trashRoot = join(h.homeDir, '.dsh', 'skill-admin', 'trash')
    assert.equal(existsSync(trashRoot) ? readdirSync(trashRoot).length : 0, 0)
    assert.equal(h.edits.length, editsBefore)
    assert.deepEqual(readdirSync(h.src).filter(n => n.startsWith('.skill-admin-staging-')), [])
    assert.equal(h.state.upstreams.impeccable.version, '4.13.22')
  } finally {
    h.cleanup()
  }
})

test('update-skill rejects flat skills and missing upstreams without network access', async () => {
  let calls = 0
  const h = makeManagerHarness({
    fetchImpl: () => { calls++; throw new Error('network should not be called') },
  })
  try {
    await h.manager.setUpstream({
      name: 'other',
      upstream: { kind: 'github', owner: 'pbakaus', repo: 'impeccable' },
    })
    await rejectsManager(h.manager.updateSkill({ name: 'other' }), 'upstream-unsupported', 422, /single-file/)
    await rejectsManager(h.manager.updateSkill({ name: 'impeccable' }), 'upstream-missing', 409)
    await rejectsManager(h.manager.updateSkill({ name: 'nope' }), 'skill-not-found', 404)
    await rejectsManager(h.manager.updateSkill({ name: '' }), 'invalid-request', 400)
    assert.equal(calls, 0)
  } finally {
    h.cleanup()
  }
})

test('update-skill supports skills-sh and ClawHub snapshots with delta reuse', async () => {
  // skills.sh: a single download supplies all contents in memory.
  {
    const h = makeManagerHarness()
    try {
      const relative = {
        'SKILL.md': skillDoc('impeccable', '4.13.22'),
        'keep.txt': 'keep',
        'new.txt': 'new',
      }
      const fixture = makeSkillsShFixture({ files: relative, hash: 'snapshot-hash' })
      const fake = createFakeFetch(fixture.handler)
      const hReal = makeManagerHarness({ fetchImpl: fake.fetchImpl })
      try {
        const target = join(hReal.src, 'impeccable')
        writeLocalFiles(target, { 'keep.txt': 'keep', 'old.txt': 'old' })
        await hReal.manager.setUpstream({
          name: 'impeccable',
          upstream: { kind: 'skills-sh', source: 'pbakaus/impeccable', skillId: 'impeccable' },
        })
        const out = await hReal.manager.updateSkill({ name: 'impeccable' })
        assert.equal(out.result.toVersion, '4.13.22')
        assert.equal(out.result.latestRef, 'snapshot-hash')
        assert.equal(out.result.localModified, false)
        assert.deepEqual(Object.keys(listFiles(target)).sort(), ['SKILL.md', 'keep.txt', 'new.txt'])
        assert.equal(readText(target, 'keep.txt'), 'keep')
        assert.equal(existsSync(join(target, 'old.txt')), false)
        assert.equal(readText(join(out.result.trashedTo, 'impeccable'), 'old.txt'), 'old')
        assert.equal(fake.calls.length, 1, 'skills.sh snapshot is fetched once and reused in memory')
        assert.equal(fake.calls[0].pathname, '/api/download/pbakaus/impeccable/impeccable')
        const record = hReal.state.upstreams.impeccable
        assert.equal(record.version, '4.13.22')
        assert.equal(record.refSha, 'snapshot-hash')
        assert.equal(record.fingerprint, expectedFingerprint(relative))
        assert.equal(record.localDigest, localContentDigest({ kind: 'directory', dirPath: target }))
        assert.equal(hReal.manager.getState().skills.find(s => s.name === 'impeccable').update, null)
      } finally {
        hReal.cleanup()
      }
    } finally {
      h.cleanup()
    }
  }

  // ClawHub: sha256 hash mode, only changed/new files fetched via /file.
  {
    const h = makeManagerHarness()
    try {
      const relative = {
        'SKILL.md': skillDoc('impeccable', '4.13.22'),
        'same.txt': 'same',
        'new.txt': 'new',
      }
      const fixture = makeClawHubFixture({ slug: 'impeccable', version: '4.13.22', files: relative })
      const fake = createFakeFetch(fixture.handler)
      const hReal = makeManagerHarness({ fetchImpl: fake.fetchImpl })
      try {
        const target = join(hReal.src, 'impeccable')
        writeLocalFiles(target, { 'same.txt': 'same' })
        await hReal.manager.setUpstream({
          name: 'impeccable',
          upstream: { kind: 'clawhub', slug: 'impeccable' },
        })
        fake.calls.length = 0
        const out = await hReal.manager.updateSkill({ name: 'impeccable' })
        assert.equal(out.result.toVersion, '4.13.22')
        assert.equal(out.result.latestRef, '4.13.22')
        assert.equal(out.result.localModified, false)
        assert.deepEqual(Object.keys(listFiles(target)).sort(), ['SKILL.md', 'new.txt', 'same.txt'])
        assert.equal(readText(target, 'same.txt'), 'same')
        const fileCalls = fake.calls.filter(c => c.pathname.endsWith('/file'))
        const fetchedPaths = fileCalls.map(c => new URL(c.url).searchParams.get('path')).sort()
        assert.deepEqual(fetchedPaths, ['SKILL.md', 'new.txt'], 'same.txt is reused locally')
        const record = hReal.state.upstreams.impeccable
        assert.equal(record.version, '4.13.22')
        assert.equal(record.refSha, '4.13.22')
        const entries = Object.entries(relative).map(([path, content]) => ({
          path,
          sha256: sha256Hex(Buffer.from(content)),
        }))
        assert.equal(record.fingerprint, clawhubFingerprint(entries))
        assert.equal(record.localDigest, localContentDigest({ kind: 'directory', dirPath: target }))
        assert.equal(hReal.manager.getState().skills.find(s => s.name === 'impeccable').update, null)
      } finally {
        hReal.cleanup()
      }
    } finally {
      h.cleanup()
    }
  }
})

test('update-skill enforces file and byte limits with snapshot-invalid', async () => {
  for (const opts of [{ maxFiles: 1 }, { maxBytes: 5 }]) {
    const relative = { 'SKILL.md': skillDoc('impeccable', '4.13.22'), 'a.txt': 'a' }
    const { fake } = makeGitHubFromRelative(relative)
    const h = makeManagerHarness({ fetchImpl: fake.fetchImpl, ...opts })
    try {
      const target = join(h.src, 'impeccable')
      const before = listFiles(target)
      await setGithubUpstream(h)
      const editsBefore = h.edits.length
      await rejectsManager(h.manager.updateSkill({ name: 'impeccable' }), 'snapshot-invalid', 422, /上限/)
      assert.deepEqual(listFiles(target), before)
      assert.equal(h.edits.length, editsBefore)
      assert.equal(existsSync(join(h.homeDir, '.dsh', 'skill-admin', 'trash')), false)
      assert.deepEqual(readdirSync(h.src).filter(n => n.startsWith('.skill-admin-staging-')), [])
    } finally {
      h.cleanup()
    }
  }
})

test('HTTP API exposes the four upstream actions and maps new error codes', async () => {
  const h = makeManagerHarness({
    fetchImpl: createFakeFetch(
      makeGithubFixture({ files: { [`${SUBDIR}/SKILL.md`]: skillDoc('impeccable', '4.13.22') } }).handler,
    ).fetchImpl,
  })
  try {
    const server = {
      routes: [],
      register(route) { this.routes.push(route); return () => { const i = this.routes.indexOf(route); if (i !== -1) this.routes.splice(i, 1) } },
    }
    registerApi({ webServer: server, manager: h.manager, logger: h.logger })
    const route = server.routes[0]
    const headers = { 'content-type': 'application/json; charset=utf-8' }
    const post = body => callHandler(route.handler, {
      method: 'POST', url: '/skill-admin/api/action', headers, body: JSON.stringify(body),
    })

    const setRes = await post({
      type: 'set-upstream',
      name: 'impeccable',
      upstream: { kind: 'github', owner: 'pbakaus', repo: 'impeccable', subdir: SUBDIR },
    })
    assert.equal(setRes.status, 200)
    assert.equal(setRes.json.ok, true)
    assert.equal(setRes.json.result.upstream.kind, 'github')
    assert.equal(setRes.json.state.skills.find(s => s.name === 'impeccable').upstream.version, '4.13.22')
    assert.equal(setRes.json.state.skills.find(s => s.name === 'impeccable').update, null)

    const checkRes = await post({ type: 'check-updates', name: 'impeccable' })
    assert.equal(checkRes.status, 200)
    assert.equal(checkRes.json.result.results[0].status, 'update-available')
    assert.equal(checkRes.json.state.skills.find(s => s.name === 'impeccable').update.status, 'update-available')

    const updateRes = await post({ type: 'update-skill', name: 'impeccable' })
    assert.equal(updateRes.status, 200)
    assert.equal(updateRes.json.result.updated, true)
    assert.equal(updateRes.json.result.toVersion, '4.13.22')
    assert.equal(updateRes.json.state.skills.find(s => s.name === 'impeccable').version, '4.13.22')
    assert.equal(updateRes.json.state.skills.find(s => s.name === 'impeccable').update, null)

    const unavailable = await post({ type: 'update-skill', name: 'impeccable' })
    assert.equal(unavailable.status, 409)
    assert.equal(unavailable.json.ok, false)
    assert.equal(unavailable.json.error.code, 'update-unavailable')

    const invalid = await post({ type: 'set-upstream', name: 'impeccable', upstream: { kind: 'github', owner: 'bad owner', repo: 'r' } })
    assert.equal(invalid.status, 400)
    assert.equal(invalid.json.error.code, 'upstream-invalid')

    const missing = await post({ type: 'update-skill', name: 'other' })
    assert.equal(missing.status, 409)
    assert.equal(missing.json.error.code, 'upstream-missing')

    const removeRes = await post({ type: 'remove-upstream', name: 'impeccable' })
    assert.equal(removeRes.status, 200)
    assert.deepEqual(removeRes.json.result, { name: 'impeccable', removed: true })
    assert.equal(removeRes.json.state.skills.find(s => s.name === 'impeccable').upstream, null)
  } finally {
    h.cleanup()
  }
})
