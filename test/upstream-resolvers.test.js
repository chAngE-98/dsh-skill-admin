import test from 'node:test'
import assert from 'node:assert/strict'
import fs, { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import {
  ALLOWED_HOSTS,
  HTTP_LIMITS,
  UpstreamError,
  createUpstreamHttp,
} from '../src/upstream-http.js'
import {
  clawhubFingerprint,
  compareCodePoint,
  createUpstreamService,
  gitBlobSha1,
  githubFingerprint,
  isSafeRelativePath,
  localContentDigest,
  localContentFingerprint,
  sha256Hex,
} from '../src/upstreams.js'
import { mkTmpDir, rmTmp } from './helpers.js'
import {
  bytesResponse,
  createFakeFetch,
  jsonResponse,
  makeClawHubFixture,
  makeGithubFixture,
  makeSkillsShFixture,
} from './upstream-helpers.js'

const SUBDIR = '.dsh/skills/impeccable'

function skillDoc({ name = 'impeccable', version = '4.13.22', description = 'Design skill.' } = {}) {
  return `---\nname: ${name}\ndescription: ${description}\n${version ? `version: ${version}\n` : ''}---\n\n# ${name}\n`
}

async function rejectsCode(promise, code, pattern) {
  await assert.rejects(promise, error => {
    assert.equal(error.code, code, error.message)
    if (pattern) assert.match(error.message, pattern)
    return true
  })
}

function makeService(fetchImpl, extra = {}) {
  return createUpstreamService({ fetchImpl, env: {}, userAgent: 'dsh-skill-admin/test', ...extra })
}

test('hash helpers match git blob SHA-1 and the documented fingerprint schemes', () => {
  assert.equal(gitBlobSha1(Buffer.from('hello\n')), 'ce013625030ba8dba906f756967f9e9ca394464a')
  assert.equal(sha256Hex(Buffer.from('hello\n')), '5891b5b522d5df086d0ff0b110fbd9d21bb4fc7163af34d08286a2e846f6be03')
  const rows = [
    { path: 'b.txt', sha: 'bb', sha256: 'bb' },
    { path: 'a.txt', sha: 'aa', sha256: 'aa' },
  ]
  const expected = sha256Hex(Buffer.from('a.txt\0aa\nb.txt\0bb\n'))
  assert.equal(githubFingerprint(rows), expected)
  assert.equal(clawhubFingerprint(rows), expected)
  assert.equal(githubFingerprint([...rows].reverse()), expected, 'order independent')
})

test('isSafeRelativePath rejects traversal, absolute, drive, and control paths', () => {
  for (const good of ['SKILL.md', 'a/b.txt', 'with space/file #1.txt', 'a.b/c-d_e/f', '.hidden', 'COM10', 'LPT0', 'nulx', 'a/foo.bar']) {
    assert.equal(isSafeRelativePath(good), true, good)
  }
  for (const bad of [
    '', '.', '..', '../x', 'a/../b', 'a/./b', '/abs', 'C:/x', 'c:x', 'a\\b', 'a\0b', 'a//b', 'a/', 'a\tb', null, 42,
    '.. /evil', 'a/.. /b', 'a/./b', 'CON', 'con', 'PRN', 'AUX', 'NUL', 'nul.txt', 'CON.tar.gz', 'COM1', 'com1.txt',
    'LPT9', 'lpt9.log', 'CONIN$', 'CONOUT$', 'conin$.txt', 'a/b:c', 'a/b.', 'a/b ', 'x ', 'a/b?c', 'a/b*c', 'a/b<c',
    'a/b>c', 'a/b|c', 'a/b"c', 'a./b', 'a /b', '...',
  ]) {
    assert.equal(isSafeRelativePath(bad), false, JSON.stringify(bad))
  }
})

test('local content digest and fingerprints use sorted paths, support flat skills and reject symlinks', () => {
  const dir = mkTmpDir('test-local-manifest-')
  try {
    const write = (rel, content) => {
      const abs = join(dir, rel)
      mkdirSync(dirname(abs), { recursive: true })
      writeFileSync(abs, content)
    }
    write('SKILL.md', 'skill')
    write('z.txt', 'z')
    write('a/b.txt', 'b')
    write('a.txt', 'a')
    write('\uE000.txt', 'private')
    write('😀.txt', 'emoji')
    const skill = { kind: 'directory', dirPath: dir }
    const files = [
      ['SKILL.md', 'skill'],
      ['a.txt', 'a'],
      ['a/b.txt', 'b'],
      ['z.txt', 'z'],
      ['\uE000.txt', 'private'],
      ['😀.txt', 'emoji'],
    ]
    assert.equal(compareCodePoint('\uE000.txt', '😀.txt'), -1, 'code point order differs from UTF-16 code unit order')
    const expectedDigest = sha256Hex(Buffer.from(files.map(([p, c]) => `${p}\0${sha256Hex(Buffer.from(c))}\n`).join('')))
    assert.equal(localContentDigest(skill), expectedDigest)
    const gitEntries = files.map(([p, c]) => ({ path: p, sha: gitBlobSha1(Buffer.from(c)) }))
    assert.equal(localContentFingerprint(skill, 'git-sha1'), githubFingerprint(gitEntries))
    const shaEntries = files.map(([p, c]) => ({ path: p, sha256: sha256Hex(Buffer.from(c)) }))
    assert.equal(localContentFingerprint(skill, 'sha256'), clawhubFingerprint(shaEntries))

    // symlinks are excluded from the digest and make the fingerprint null
    const linkPath = join(dir, 'link')
    const fakeFs = {
      lstatSync: p => (p === linkPath ? { isSymbolicLink: () => true, isDirectory: () => false, isFile: () => false } : fs.lstatSync(p)),
      readdirSync: p => (p === dir ? [...fs.readdirSync(p), 'link'] : fs.readdirSync(p)),
      readFileSync: (...args) => fs.readFileSync(...args),
    }
    assert.equal(localContentFingerprint(skill, 'git-sha1', { fsImpl: fakeFs }), null)
    assert.equal(localContentDigest(skill, { fsImpl: fakeFs }), expectedDigest)

    // unreadable entries make the fingerprint null
    const unreadableFs = {
      lstatSync: (...args) => fs.lstatSync(...args),
      readdirSync: (...args) => fs.readdirSync(...args),
      readFileSync: () => { throw new Error('EACCES') },
    }
    assert.equal(localContentFingerprint(skill, 'git-sha1', { fsImpl: unreadableFs }), null)

    // local modifications change the digest
    writeFileSync(join(dir, 'z.txt'), 'z2')
    assert.notEqual(localContentDigest(skill), expectedDigest)

    // flat skills only cover SKILL.md content
    const flatFile = join(dir, 'flat.md')
    writeFileSync(flatFile, 'flat content')
    const flat = { kind: 'file', dirPath: dir, filePath: flatFile }
    const expectedFlat = sha256Hex(Buffer.from(`SKILL.md\0${sha256Hex(Buffer.from('flat content'))}\n`))
    assert.equal(localContentDigest(flat), expectedFlat)
    assert.equal(
      localContentFingerprint(flat, 'git-sha1'),
      githubFingerprint([{ path: 'SKILL.md', sha: gitBlobSha1(Buffer.from('flat content')) }]),
    )
  } finally {
    rmTmp(dir)
  }
})

test('HTTP helper sends User-Agent and auth only to api.github.com', async () => {
  const fake = createFakeFetch(() => jsonResponse({ ok: true }))
  const http = createUpstreamHttp({
    fetchImpl: fake.fetchImpl,
    env: { GITHUB_TOKEN: ' secret-token ', GH_TOKEN: 'other' },
    userAgent: 'dsh-skill-admin/test',
    timeoutMs: 1000,
  })
  await http.fetchJson('https://api.github.com/repos/a/b', { maxBytes: 100 })
  assert.equal(fake.calls[0].headers.authorization, 'Bearer secret-token')
  assert.equal(fake.calls[0].headers['user-agent'], 'dsh-skill-admin/test')
  assert.equal(fake.calls[0].headers.accept, 'application/vnd.github+json')
  await http.fetchBytes('https://raw.githubusercontent.com/a/b/main/x', { maxBytes: 100 })
  assert.equal(fake.calls[1].headers.authorization, undefined)
  assert.equal(fake.calls[1].headers['user-agent'], 'dsh-skill-admin/test')

  const http2 = createUpstreamHttp({ fetchImpl: fake.fetchImpl, env: { GITHUB_TOKEN: '', GH_TOKEN: 'gh-token' } })
  await http2.fetchBytes('https://api.github.com/x', { maxBytes: 100 })
  assert.equal(fake.calls.at(-1).headers.authorization, 'Bearer gh-token')

  const http3 = createUpstreamHttp({ fetchImpl: fake.fetchImpl, env: {} })
  await http3.fetchBytes('https://api.github.com/x', { maxBytes: 100 })
  assert.equal(fake.calls.at(-1).headers.authorization, undefined)
})

test('HTTP helper enforces the host allowlist and follows only allowlisted redirects (max 5)', async () => {
  const allowedFetch = createFakeFetch(() => jsonResponse({}))
  const http = createUpstreamHttp({ fetchImpl: allowedFetch.fetchImpl, env: {} })
  await rejectsCode(http.fetchBytes('https://evil.example/x', { maxBytes: 10 }), 'upstream-unreachable', /白名单/)
  await rejectsCode(http.fetchBytes('http://api.github.com/x', { maxBytes: 10 }), 'upstream-unreachable', /HTTPS/)
  await rejectsCode(http.fetchBytes('not a url', { maxBytes: 10 }), 'upstream-invalid')
  assert.equal(allowedFetch.calls.length, 0)
  assert.deepEqual(
    [...ALLOWED_HOSTS].sort(),
    ['api.github.com', 'clawhub.ai', 'codeload.github.com', 'github.com', 'raw.githubusercontent.com', 'skills.sh'],
  )
  assert.deepEqual(HTTP_LIMITS, {
    githubApi: 8 * 1024 * 1024,
    githubTree: 32 * 1024 * 1024,
    rawFile: 32 * 1024 * 1024,
    githubBlob: 45 * 1024 * 1024,
    skillsSh: 32 * 1024 * 1024,
    clawhubMeta: 4 * 1024 * 1024,
    clawhubFile: 32 * 1024 * 1024,
  })

  const redirectFake = createFakeFetch(req => {
    if (req.hostname === 'github.com') {
      return new Response(null, { status: 302, headers: { location: 'https://raw.githubusercontent.com/a/b/main/x' } })
    }
    return bytesResponse('redirected')
  })
  const redirectHttp = createUpstreamHttp({ fetchImpl: redirectFake.fetchImpl, env: {} })
  const out = await redirectHttp.fetchBytes('https://github.com/x', { maxBytes: 100 })
  assert.equal(out.toString(), 'redirected')
  assert.equal(redirectFake.calls.length, 2)
  assert.equal(redirectFake.calls[1].headers.authorization, undefined)

  const badRedirectFake = createFakeFetch(() => new Response(null, { status: 302, headers: { location: 'https://evil.example/x' } }))
  const badRedirectHttp = createUpstreamHttp({ fetchImpl: badRedirectFake.fetchImpl, env: {} })
  await rejectsCode(badRedirectHttp.fetchBytes('https://github.com/x', { maxBytes: 100 }), 'upstream-unreachable', /白名单/)
  assert.equal(badRedirectFake.calls.length, 1)

  const loopFake = createFakeFetch(() => new Response(null, { status: 302, headers: { location: 'https://github.com/again' } }))
  const loopHttp = createUpstreamHttp({ fetchImpl: loopFake.fetchImpl, env: {} })
  await rejectsCode(loopHttp.fetchBytes('https://github.com/x', { maxBytes: 100 }), 'upstream-unreachable', /重定向/)
  assert.equal(loopFake.calls.length, 6, 'initial request + at most 5 redirects')
})

test('HTTP helper maps rate limits, not-found, server errors, size caps and timeouts safely', async () => {
  const makeHttpFor = handler => createUpstreamHttp({ fetchImpl: createFakeFetch(handler).fetchImpl, env: { GITHUB_TOKEN: 'top-secret-token' } })

  await rejectsCode(
    makeHttpFor(() => jsonResponse({ message: 'rate limit' }, { status: 403, headers: { 'x-ratelimit-remaining': '0' } })).fetchBytes('https://api.github.com/x', { maxBytes: 100 }),
    'upstream-rate-limited',
    /GITHUB_TOKEN/,
  )
  await rejectsCode(
    makeHttpFor(() => jsonResponse({}, { status: 429, headers: { 'x-ratelimit-remaining': '0' } })).fetchBytes('https://api.github.com/x', { maxBytes: 100 }),
    'upstream-rate-limited',
  )
  await rejectsCode(
    makeHttpFor(() => jsonResponse({}, { status: 403 })).fetchBytes('https://api.github.com/x', { maxBytes: 100 }),
    'upstream-unreachable',
  )
  await rejectsCode(
    makeHttpFor(() => jsonResponse({ message: 'Not Found' }, { status: 404 })).fetchBytes('https://api.github.com/x', { maxBytes: 100 }),
    'upstream-not-found',
  )
  await rejectsCode(
    makeHttpFor(() => jsonResponse({}, { status: 500 })).fetchBytes('https://api.github.com/x', { maxBytes: 100 }),
    'upstream-unreachable',
  )
  await rejectsCode(
    makeHttpFor(() => jsonResponse({}, { status: 401 })).fetchBytes('https://api.github.com/x', { maxBytes: 100 }),
    'upstream-unreachable',
    /401/,
  )
  await rejectsCode(
    makeHttpFor(() => Promise.reject(new Error('socket hang up'))).fetchBytes('https://api.github.com/x', { maxBytes: 100 }),
    'upstream-unreachable',
    /socket hang up/,
  )
  await rejectsCode(
    makeHttpFor(() => bytesResponse('not json')).fetchJson('https://api.github.com/x', { maxBytes: 100 }),
    'upstream-invalid',
    /JSON/,
  )
  await rejectsCode(
    makeHttpFor(() => bytesResponse('0123456789A')).fetchBytes('https://skills.sh/x', { maxBytes: 10 }),
    'upstream-unsupported',
    /大小上限/,
  )
  await rejectsCode(
    makeHttpFor(() => bytesResponse('tiny', { headers: { 'content-length': '100' } })).fetchBytes('https://skills.sh/x', { maxBytes: 10 }),
    'upstream-unsupported',
    /大小上限/,
  )

  const slowFake = createFakeFetch(() => new Promise(() => {}))
  const slowHttp = createUpstreamHttp({ fetchImpl: slowFake.fetchImpl, env: {}, timeoutMs: 25 })
  await rejectsCode(slowHttp.fetchBytes('https://skills.sh/x', { maxBytes: 100 }), 'upstream-unreachable', /超时/)
  assert.equal(slowFake.calls.length, 1)

  // Network error messages must never contain the token.
  let error
  try {
    await makeHttpFor(() => Promise.reject(new Error('boom'))).fetchBytes('https://api.github.com/x', { maxBytes: 100 })
  } catch (e) {
    error = e
  }
  assert.ok(error instanceof UpstreamError)
  assert.equal(error.message.includes('top-secret-token'), false)
})

function githubSetup(overrides = {}) {
  const sha = overrides.sha ?? 'b'.repeat(40)
  const fixture = makeGithubFixture({
    owner: 'pbakaus',
    repo: 'impeccable',
    sha,
    defaultBranch: 'main',
    files: {
      [`${SUBDIR}/SKILL.md`]: skillDoc({ name: 'impeccable', version: '4.13.22' }),
      [`${SUBDIR}/keep.txt`]: 'keep me',
      [`${SUBDIR}/nested/with space #1.txt`]: 'special',
      'README.md': 'outside subdir',
      '.git/config': 'git config',
      ...(overrides.files ?? {}),
    },
    ...overrides,
  })
  const fake = createFakeFetch(fixture.handler)
  const service = createUpstreamService({ fetchImpl: fake.fetchImpl, env: overrides.env ?? {}, userAgent: 'dsh-skill-admin/test' })
  return { fixture, fake, service, sha }
}

test('github resolver reads tree + SKILL.md only and fetches changed files on demand', async () => {
  const { fake, service, sha } = githubSetup()
  const snap = await service.resolveLatest({ kind: 'github', owner: 'pbakaus', repo: 'impeccable', subdir: SUBDIR, ref: '' })
  assert.equal(snap.kind, 'github')
  assert.equal(snap.version, '4.13.22')
  assert.equal(snap.skillVersion, '4.13.22')
  assert.equal(snap.name, 'impeccable')
  assert.equal(snap.ref, sha)
  assert.equal(snap.hashMode, 'git-sha1')
  assert.deepEqual(snap.entries.map(e => e.path).sort(), ['SKILL.md', 'keep.txt', 'nested/with space #1.txt'])
  assert.equal(snap.fingerprint, githubFingerprint(snap.entries))
  const keep = snap.entries.find(e => e.path === 'keep.txt')
  assert.equal(keep.sha, gitBlobSha1(Buffer.from('keep me')))
  assert.equal(keep.size, 7)
  assert.equal(keep.mode, '100644')

  const rawCalls = fake.calls.filter(c => c.hostname === 'raw.githubusercontent.com')
  assert.equal(rawCalls.length, 1, 'resolveLatest only downloads SKILL.md')
  assert.ok(rawCalls[0].url.endsWith(`/${SUBDIR}/SKILL.md`))
  const apiCalls = fake.calls.filter(c => c.hostname === 'api.github.com').map(c => c.pathname + c.search)
  assert.ok(apiCalls[0].endsWith('/repos/pbakaus/impeccable'))
  assert.ok(apiCalls[1].includes('/commits/main'))
  assert.ok(apiCalls[2].includes(`/git/trees/${sha}?recursive=1`))
  assert.equal(fake.calls.some(c => c.hostname === 'codeload.github.com'), false)
  assert.equal(fake.calls.some(c => /\.(tar\.gz|tgz|zip)$/.test(c.pathname)), false)

  const buf = await snap.fetchContent('nested/with space #1.txt')
  assert.equal(buf.toString(), 'special')
  const rawCall = fake.calls.at(-1)
  assert.ok(rawCall.url.includes('nested/with%20space%20%231.txt'))
  assert.equal(fake.calls.filter(c => c.hostname === 'raw.githubusercontent.com').length, 2)
  await rejectsCode(snap.fetchContent('missing.txt'), 'snapshot-invalid')
})

test('github resolver honours explicit refs, root subdir, .git exclusion, and token placement', async () => {
  const sha = 'c'.repeat(40)
  const fixture = makeGithubFixture({
    sha,
    refs: { 'feature/x': sha },
    files: {
      'SKILL.md': skillDoc({ name: 'impeccable', version: '4.13.22' }),
      'sub/a.txt': 'a',
      '.git/config': 'excluded',
    },
  })
  const fake = createFakeFetch(fixture.handler)
  const service = createUpstreamService({ fetchImpl: fake.fetchImpl, env: { GITHUB_TOKEN: 'tok' } })
  const snap = await service.resolveLatest({ kind: 'github', owner: 'pbakaus', repo: 'impeccable', ref: 'feature/x', subdir: '' })
  assert.deepEqual(snap.entries.map(e => e.path).sort(), ['SKILL.md', 'sub/a.txt'])
  assert.equal(snap.ref, sha)
  assert.equal(fake.calls.some(c => c.pathname === '/repos/pbakaus/impeccable'), false, 'no default branch lookup when ref is set')
  const commitCall = fake.calls.find(c => c.pathname.includes('/commits/'))
  assert.ok(commitCall.url.includes('/commits/feature%2Fx'))
  for (const call of fake.calls) {
    if (call.hostname === 'api.github.com') assert.equal(call.headers.authorization, 'Bearer tok')
    else assert.equal(call.headers.authorization, undefined)
  }
})

test('github resolver rejects unsupported trees, invalid metadata, and missing SKILL.md', async () => {
  const record = { kind: 'github', owner: 'pbakaus', repo: 'impeccable', subdir: SUBDIR, ref: '' }
  await rejectsCode(githubSetup().service.resolveLatest({ ...record, repo: 'missing' }), 'upstream-not-found')

  const limiter = makeGithubFixture({
    onRequest: req => (req.pathname === '/repos/pbakaus/impeccable'
      ? jsonResponse({ message: 'limited' }, { status: 403, headers: { 'x-ratelimit-remaining': '0' } })
      : undefined),
  })
  await rejectsCode(makeService(createFakeFetch(limiter.handler).fetchImpl).resolveLatest(record), 'upstream-rate-limited', /GITHUB_TOKEN/)

  const { service: symlinkService } = githubSetup({
    extraTree: [{ path: `${SUBDIR}/link`, mode: '120000', type: 'blob', sha: gitBlobSha1(Buffer.from('t')), size: 1 }],
  })
  await rejectsCode(symlinkService.resolveLatest(record), 'upstream-unsupported', /符号链接/)

  const { service: submoduleService } = githubSetup({
    extraTree: [{ path: `${SUBDIR}/mod`, mode: '160000', type: 'commit', sha: 'd'.repeat(40) }],
  })
  await rejectsCode(submoduleService.resolveLatest(record), 'upstream-unsupported', /子模块/)

  const { service: truncatedService } = githubSetup({ truncated: true })
  await rejectsCode(truncatedService.resolveLatest(record), 'upstream-unsupported', /truncated/)

  const manyTree = Array.from({ length: 20000 }, (_, i) => ({
    path: `${SUBDIR}/f/${String(i).padStart(5, '0')}.txt`,
    mode: '100644',
    type: 'blob',
    sha: 'e'.repeat(40),
    size: 1,
  }))
  await rejectsCode(githubSetup({ extraTree: manyTree }).service.resolveLatest(record), 'upstream-unsupported', /文件数/)

  const bigTree = [{ path: `${SUBDIR}/huge.bin`, mode: '100644', type: 'blob', sha: 'e'.repeat(40), size: 128 * 1024 * 1024 + 1 }]
  await rejectsCode(githubSetup({ extraTree: bigTree }).service.resolveLatest(record), 'upstream-unsupported', /大小/)

  await rejectsCode(
    githubSetup({ files: { [`${SUBDIR}/keep.txt`]: 'no skill file' } }).service.resolveLatest(record),
    'upstream-invalid',
    /SKILL\.md/,
  )
  await rejectsCode(
    githubSetup({ extraTree: [{ path: `${SUBDIR}/../evil.txt`, mode: '100644', type: 'blob', sha: 'e'.repeat(40), size: 1 }] }).service.resolveLatest(record),
    'upstream-invalid',
    /路径/,
  )
  for (const rel of ['CON', 'nul.txt', 'a/b:c', 'b.', 'x ', '.. /evil', 'a/.. /b']) {
    await rejectsCode(
      githubSetup({ extraTree: [{ path: `${SUBDIR}/${rel}`, mode: '100644', type: 'blob', sha: 'e'.repeat(40), size: 1 }] }).service.resolveLatest(record),
      'upstream-invalid',
      /路径/,
    )
  }
  await rejectsCode(
    githubSetup({ files: { [`${SUBDIR}/SKILL.md`]: 'not a skill markdown' } }).service.resolveLatest(record),
    'upstream-invalid',
    /SKILL\.md/,
  )
})

test('github resolver detects raw content hash/size mismatches and network failures', async () => {
  const fixture = makeGithubFixture({
    files: {
      [`${SUBDIR}/SKILL.md`]: skillDoc({ name: 'impeccable', version: '4.13.22' }),
      [`${SUBDIR}/keep.txt`]: 'keep me',
    },
  })
  const fake = createFakeFetch(req => {
    if (req.hostname === 'raw.githubusercontent.com' && req.pathname.endsWith('keep.txt')) {
      return bytesResponse('tampered')
    }
    return fixture.handler(req)
  })
  const service = createUpstreamService({ fetchImpl: fake.fetchImpl, env: {} })
  const snap = await service.resolveLatest({ kind: 'github', owner: 'pbakaus', repo: 'impeccable', subdir: SUBDIR })
  await rejectsCode(snap.fetchContent('keep.txt'), 'snapshot-invalid', /SHA-1/)

  const failingFake = createFakeFetch(req => {
    if (req.hostname === 'raw.githubusercontent.com' && req.pathname.endsWith('keep.txt')) {
      return jsonResponse({ message: 'boom' }, { status: 500 })
    }
    if (req.hostname === 'api.github.com' && req.pathname.includes('/git/blobs/')) {
      return jsonResponse({ message: 'blob boom' }, { status: 500 })
    }
    return fixture.handler(req)
  })
  const snap2 = await makeService(failingFake.fetchImpl).resolveLatest({ kind: 'github', owner: 'pbakaus', repo: 'impeccable', subdir: SUBDIR })
  await rejectsCode(snap2.fetchContent('keep.txt'), 'upstream-unreachable', /500/)
  assert.equal(failingFake.calls.filter(c => c.hostname === 'raw.githubusercontent.com' && c.pathname.endsWith('keep.txt')).length, 1)
  assert.equal(failingFake.calls.filter(c => c.pathname.includes('/git/blobs/')).length, 1, 'blob fallback attempted once')
})

test('github resolver falls back to Git Blobs API when raw fails with upstream-unreachable', async () => {
  const relative = {
    [`${SUBDIR}/SKILL.md`]: skillDoc({ name: 'impeccable', version: '4.13.22' }),
    [`${SUBDIR}/keep.txt`]: 'keep me',
  }
  const fixture = makeGithubFixture({ sha: 'b'.repeat(40), files: relative })
  const blobs = new Map()
  for (const content of Object.values(relative)) {
    const buf = Buffer.from(content, 'utf8')
    blobs.set(gitBlobSha1(buf), buf)
  }
  const blobPayload = buf => ({
    sha: gitBlobSha1(buf),
    size: buf.length,
    encoding: 'base64',
    content: buf.toString('base64').replace(/(.{12})/g, '$1\n'),
  })
  const record = { kind: 'github', owner: 'pbakaus', repo: 'impeccable', subdir: SUBDIR }

  // raw ECONNRESET -> blob API success, token only on api.github.com, headers as required.
  const fake = createFakeFetch(req => {
    const parts = req.pathname.split('/').filter(Boolean).map(decodeURIComponent)
    if (req.hostname === 'raw.githubusercontent.com') {
      throw Object.assign(new Error('fetch failed'), { cause: Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' }) })
    }
    if (req.hostname === 'api.github.com' && parts[3] === 'git' && parts[4] === 'blobs') {
      const buf = blobs.get(parts[5])
      if (!buf) return jsonResponse({ message: 'Not Found' }, { status: 404 })
      return jsonResponse(blobPayload(buf))
    }
    return fixture.handler(req)
  })
  const service = createUpstreamService({
    fetchImpl: fake.fetchImpl,
    env: { GITHUB_TOKEN: 'tok-secret' },
    timeoutMs: 1000,
    userAgent: 'test',
  })
  const snap = await service.resolveLatest(record)
  assert.equal(snap.version, '4.13.22')
  assert.equal(snap.name, 'impeccable')
  assert.equal((await snap.fetchContent('keep.txt')).toString(), 'keep me')
  const rawCalls = fake.calls.filter(c => c.hostname === 'raw.githubusercontent.com')
  const blobCalls = fake.calls.filter(c => c.pathname.includes('/git/blobs/'))
  assert.equal(rawCalls.length, 2, 'one raw attempt per file')
  assert.equal(blobCalls.length, 2, 'one blob fallback per file')
  for (const call of rawCalls) assert.equal(call.headers.authorization, undefined, 'raw never carries Authorization')
  for (const call of blobCalls) {
    assert.equal(call.hostname, 'api.github.com')
    assert.equal(call.headers.authorization, 'Bearer tok-secret')
    assert.equal(call.headers.accept, 'application/vnd.github+json')
  }
  assert.ok(blobCalls.some(c => c.pathname.endsWith(`/git/blobs/${gitBlobSha1(Buffer.from(relative[`${SUBDIR}/SKILL.md`], 'utf8'))}`)))
  await snap.fetchContent('SKILL.md')
  assert.equal(fake.calls.filter(c => c.pathname.includes('/git/blobs/')).length, 2, 'SKILL.md is cached after resolve')

  // raw timeout -> blob API success (raw attempted once, no retry loop).
  const timeoutFake = createFakeFetch(req => {
    const parts = req.pathname.split('/').filter(Boolean).map(decodeURIComponent)
    if (req.hostname === 'raw.githubusercontent.com') return new Promise(() => {})
    if (req.hostname === 'api.github.com' && parts[3] === 'git' && parts[4] === 'blobs') {
      return jsonResponse(blobPayload(blobs.get(parts[5])))
    }
    return fixture.handler(req)
  })
  const timeoutService = createUpstreamService({ fetchImpl: timeoutFake.fetchImpl, env: {}, timeoutMs: 30, userAgent: 'test' })
  const timeoutSnap = await timeoutService.resolveLatest(record)
  assert.equal(timeoutSnap.version, '4.13.22')
  assert.equal(timeoutFake.calls.filter(c => c.hostname === 'raw.githubusercontent.com').length, 1)
  assert.equal(timeoutFake.calls.filter(c => c.pathname.includes('/git/blobs/')).length, 1)

  // raw 404 -> no fallback.
  const notFoundFake = createFakeFetch(req => {
    if (req.hostname === 'raw.githubusercontent.com') return new Response('Not Found', { status: 404 })
    return fixture.handler(req)
  })
  const notFoundService = createUpstreamService({ fetchImpl: notFoundFake.fetchImpl, env: {}, userAgent: 'test' })
  await rejectsCode(notFoundService.resolveLatest(record), 'upstream-not-found', /404/)
  assert.equal(notFoundFake.calls.filter(c => c.hostname === 'raw.githubusercontent.com').length, 1)
  assert.equal(notFoundFake.calls.filter(c => c.pathname.includes('/git/blobs/')).length, 0)

  // raw 500 maps to upstream-unreachable and does fall back.
  const raw500Fake = createFakeFetch(req => {
    const parts = req.pathname.split('/').filter(Boolean).map(decodeURIComponent)
    if (req.hostname === 'raw.githubusercontent.com') return jsonResponse({ message: 'raw boom' }, { status: 500 })
    if (req.hostname === 'api.github.com' && parts[3] === 'git' && parts[4] === 'blobs') {
      return jsonResponse(blobPayload(blobs.get(parts[5])))
    }
    return fixture.handler(req)
  })
  const raw500Service = createUpstreamService({ fetchImpl: raw500Fake.fetchImpl, env: {}, userAgent: 'test' })
  const raw500Snap = await raw500Service.resolveLatest(record)
  assert.equal(raw500Snap.version, '4.13.22')
  assert.equal(raw500Fake.calls.filter(c => c.pathname.includes('/git/blobs/')).length, 1)

  // Other raw error codes (rate limit) do not trigger the blob fallback.
  const rateLimitedFake = createFakeFetch(req => {
    if (req.hostname === 'raw.githubusercontent.com') {
      return jsonResponse({ message: 'limited' }, { status: 403, headers: { 'x-ratelimit-remaining': '0' } })
    }
    return fixture.handler(req)
  })
  const rateLimitedService = createUpstreamService({ fetchImpl: rateLimitedFake.fetchImpl, env: {}, userAgent: 'test' })
  await rejectsCode(rateLimitedService.resolveLatest(record), 'upstream-rate-limited', /GITHUB_TOKEN/)
  assert.equal(rateLimitedFake.calls.filter(c => c.pathname.includes('/git/blobs/')).length, 0)
})

test('github blob fallback validates base64 payloads and propagates blob errors', async () => {
  const relative = { [`${SUBDIR}/SKILL.md`]: skillDoc({ name: 'impeccable', version: '4.13.22' }) }
  const fixture = makeGithubFixture({ sha: 'b'.repeat(40), files: relative })
  const buf = Buffer.from(relative[`${SUBDIR}/SKILL.md`], 'utf8')
  const blobSha = gitBlobSha1(buf)
  const good = { sha: blobSha, size: buf.length, encoding: 'base64', content: buf.toString('base64') }
  const record = { kind: 'github', owner: 'pbakaus', repo: 'impeccable', subdir: SUBDIR }

  function makeCase(blobResponse, serviceOptions = {}) {
    const fake = createFakeFetch(req => {
      const parts = req.pathname.split('/').filter(Boolean).map(decodeURIComponent)
      if (req.hostname === 'raw.githubusercontent.com') throw new Error('fetch failed')
      if (req.hostname === 'api.github.com' && parts[3] === 'git' && parts[4] === 'blobs') {
        return typeof blobResponse === 'function' ? blobResponse(req, parts) : blobResponse
      }
      return fixture.handler(req)
    })
    const service = createUpstreamService({ fetchImpl: fake.fetchImpl, env: {}, userAgent: 'test', ...serviceOptions })
    return { service, fake }
  }

  // Decoded content does not match entry.sha (same length, valid base64, response sha/size look valid).
  const tampered = Buffer.alloc(buf.length, 0x41)
  const tamperedCase = makeCase(jsonResponse({ ...good, content: tampered.toString('base64') }))
  await rejectsCode(tamperedCase.service.resolveLatest(record), 'snapshot-invalid', /SHA-1/)

  // Response sha mismatch.
  const shaCase = makeCase(jsonResponse({ ...good, sha: '0'.repeat(40) }))
  await rejectsCode(shaCase.service.resolveLatest(record), 'snapshot-invalid', /SHA/)

  // Response size mismatch.
  const sizeCase = makeCase(jsonResponse({ ...good, size: good.size + 1 }))
  await rejectsCode(sizeCase.service.resolveLatest(record), 'snapshot-invalid', /大小/)

  // Tree entry.size mismatch (blob payload itself is valid).
  const entrySizeFake = createFakeFetch(req => {
    const parts = req.pathname.split('/').filter(Boolean).map(decodeURIComponent)
    if (req.hostname === 'raw.githubusercontent.com') throw new Error('fetch failed')
    if (req.hostname === 'api.github.com' && parts[3] === 'git' && parts[4] === 'trees') {
      return jsonResponse({
        sha: 'b'.repeat(40),
        truncated: false,
        tree: fixture.tree.map(entry => (entry.path === `${SUBDIR}/SKILL.md` ? { ...entry, size: entry.size + 1 } : entry)),
      })
    }
    if (req.hostname === 'api.github.com' && parts[3] === 'git' && parts[4] === 'blobs') {
      return jsonResponse(good)
    }
    return fixture.handler(req)
  })
  const entrySizeService = createUpstreamService({ fetchImpl: entrySizeFake.fetchImpl, env: {}, userAgent: 'test' })
  await rejectsCode(entrySizeService.resolveLatest(record), 'snapshot-invalid', /大小/)

  // Structural / encoding anomalies -> upstream-invalid.
  for (const payload of [
    { ...good, encoding: 'utf-8' },
    { ...good, content: 123 },
    { ...good, content: '!!!not-base64' },
    { ...good, content: 'abc' },
    { ...good, size: '12' },
    { ...good, sha: undefined },
    null,
    [],
  ]) {
    const badCase = makeCase(jsonResponse(payload))
    await rejectsCode(badCase.service.resolveLatest(record), 'upstream-invalid')
  }

  // Blob response over the configured cap -> upstream-unsupported.
  const limitCase = makeCase(jsonResponse(good), { caps: { ...HTTP_LIMITS, githubBlob: 64 } })
  await rejectsCode(limitCase.service.resolveLatest(record), 'upstream-unsupported', /大小上限/)
  assert.equal(limitCase.fake.calls.filter(c => c.pathname.includes('/git/blobs/')).length, 1)

  // Blob request itself failing propagates the blob error code/message.
  const blob500 = makeCase(jsonResponse({ message: 'blob boom' }, { status: 500 }))
  await rejectsCode(blob500.service.resolveLatest(record), 'upstream-unreachable', /500/)
  assert.equal(blob500.fake.calls.filter(c => c.pathname.includes('/git/blobs/')).length, 1)
  const blob404 = makeCase(jsonResponse({ message: 'blob missing' }, { status: 404 }))
  await rejectsCode(blob404.service.resolveLatest(record), 'upstream-not-found', /404/)
  assert.equal(blob404.fake.calls.filter(c => c.pathname.includes('/git/blobs/')).length, 1)
})

test('skills-sh resolver validates snapshots, fingerprints, and the 200-file truncation guard', async () => {
  const files = {
    'SKILL.md': skillDoc({ name: 'impeccable', version: '4.13.22' }),
    'agents/a.txt': 'A',
    'nested/b c.txt': 'B',
  }
  const fixture = makeSkillsShFixture({ files, hash: 'snapshot-hash' })
  const fake = createFakeFetch(fixture.handler)
  const service = makeService(fake.fetchImpl)
  const snap = await service.resolveLatest({ kind: 'skills-sh', source: 'pbakaus/impeccable', skillId: 'impeccable' })
  assert.equal(snap.kind, 'skills-sh')
  assert.equal(snap.version, '4.13.22')
  assert.equal(snap.name, 'impeccable')
  assert.equal(snap.ref, 'snapshot-hash')
  assert.equal(snap.hashMode, 'git-sha1')
  assert.deepEqual(snap.entries.map(e => e.path).sort(), ['SKILL.md', 'agents/a.txt', 'nested/b c.txt'])
  assert.equal(snap.fingerprint, githubFingerprint(snap.entries))
  assert.equal(fake.calls.length, 1)
  assert.equal(fake.calls[0].pathname, '/api/download/pbakaus/impeccable/impeccable')
  const buf = await snap.fetchContent('agents/a.txt')
  assert.equal(buf.toString(), 'A')
  assert.equal(fake.calls.length, 1, 'contents come from the single in-memory snapshot')
  await rejectsCode(snap.fetchContent('missing.txt'), 'snapshot-invalid')

  const noHashFixture = makeSkillsShFixture({ files })
  const noHashSnap = await makeService(createFakeFetch(noHashFixture.handler).fetchImpl).resolveLatest({
    kind: 'skills-sh', source: 'pbakaus/impeccable', skillId: 'impeccable',
  })
  assert.equal(noHashSnap.ref, noHashSnap.fingerprint, 'falls back to fingerprint when hash is absent')

  const files200 = Array.from({ length: 200 }, (_, i) => ({
    path: i === 0 ? 'SKILL.md' : `f${i}.txt`,
    contents: i === 0 ? skillDoc({ version: '1.0.0' }) : 'x',
  }))
  const fixture200 = makeSkillsShFixture({ filesArray: files200, hash: 'h' })
  await rejectsCode(
    makeService(createFakeFetch(fixture200.handler).fetchImpl).resolveLatest({ kind: 'skills-sh', source: 'pbakaus/impeccable', skillId: 'impeccable' }),
    'upstream-unsupported',
    /200/,
  )

  const files199 = Array.from({ length: 199 }, (_, i) => ({
    path: i === 0 ? 'SKILL.md' : `f${i}.txt`,
    contents: i === 0 ? skillDoc({ version: '1.0.0' }) : 'x',
  }))
  const fixture199 = makeSkillsShFixture({ filesArray: files199, hash: 'h' })
  const snap199 = await makeService(createFakeFetch(fixture199.handler).fetchImpl).resolveLatest({
    kind: 'skills-sh', source: 'pbakaus/impeccable', skillId: 'impeccable',
  })
  assert.equal(snap199.entries.length, 199)

  const missingSkill = makeSkillsShFixture({ files: { 'a.txt': 'a' }, hash: 'h' })
  await rejectsCode(
    makeService(createFakeFetch(missingSkill.handler).fetchImpl).resolveLatest({ kind: 'skills-sh', source: 'pbakaus/impeccable', skillId: 'impeccable' }),
    'upstream-invalid',
    /SKILL\.md/,
  )

  const malformed = makeSkillsShFixture({
    onRequest: req => (req.pathname.startsWith('/api/download/') ? jsonResponse({ hash: 'h' }) : undefined),
  })
  await rejectsCode(
    makeService(createFakeFetch(malformed.handler).fetchImpl).resolveLatest({ kind: 'skills-sh', source: 'pbakaus/impeccable', skillId: 'impeccable' }),
    'upstream-invalid',
    /files/,
  )

  const unsafe = makeSkillsShFixture({ files: { 'SKILL.md': skillDoc(), '../evil.txt': 'x' }, hash: 'h' })
  await rejectsCode(
    makeService(createFakeFetch(unsafe.handler).fetchImpl).resolveLatest({ kind: 'skills-sh', source: 'pbakaus/impeccable', skillId: 'impeccable' }),
    'upstream-invalid',
    /路径/,
  )
  for (const rel of ['CON', 'nul.txt', 'a/b:c', 'a/b.', 'x ', '.. /evil']) {
    const unsafeFixture = makeSkillsShFixture({ files: { 'SKILL.md': skillDoc(), [rel]: 'x' }, hash: 'h' })
    await rejectsCode(
      makeService(createFakeFetch(unsafeFixture.handler).fetchImpl).resolveLatest({ kind: 'skills-sh', source: 'pbakaus/impeccable', skillId: 'impeccable' }),
      'upstream-invalid',
      /路径/,
    )
  }

  const badContents = makeSkillsShFixture({ filesArray: [{ path: 'SKILL.md', contents: 42 }], hash: 'h' })
  await rejectsCode(
    makeService(createFakeFetch(badContents.handler).fetchImpl).resolveLatest({ kind: 'skills-sh', source: 'pbakaus/impeccable', skillId: 'impeccable' }),
    'upstream-invalid',
  )
})

test('clawhub resolver uses hosted file metadata, sha256 fingerprints, and per-file downloads', async () => {
  const files = {
    'SKILL.md': skillDoc({ name: 'ppt-master', version: '8.0.0' }),
    'README.md': 'readme',
    'docs/my file.txt': 'doc',
  }
  const fixture = makeClawHubFixture({ slug: 'ppt-master', version: '1.1.0', files })
  const fake = createFakeFetch(fixture.handler)
  const service = makeService(fake.fetchImpl)
  const snap = await service.resolveLatest({ kind: 'clawhub', slug: 'ppt-master' })
  assert.equal(snap.kind, 'clawhub')
  assert.equal(snap.version, '1.1.0', 'latestVersion.version wins over SKILL.md version')
  assert.equal(snap.skillVersion, '8.0.0')
  assert.equal(snap.name, 'ppt-master')
  assert.equal(snap.ref, '1.1.0')
  assert.equal(snap.hashMode, 'sha256')
  assert.deepEqual(snap.entries.map(e => e.path).sort(), ['README.md', 'SKILL.md', 'docs/my file.txt'])
  assert.equal(snap.fingerprint, clawhubFingerprint(snap.entries))
  const readme = snap.entries.find(e => e.path === 'README.md')
  assert.equal(readme.sha256, undefined)
  assert.equal(readme.sha, sha256Hex(Buffer.from('readme')))
  assert.equal(readme.size, 6)
  assert.equal(fake.calls.filter(c => c.pathname.endsWith('/file')).length, 1, 'only SKILL.md downloaded during resolve')
  assert.equal(fake.calls[0].pathname, '/api/v1/skills/ppt-master')
  assert.equal(fake.calls[1].pathname, '/api/v1/skills/ppt-master/versions/1.1.0')

  const buf = await snap.fetchContent('docs/my file.txt')
  assert.equal(buf.toString(), 'doc')
  const fileCall = fake.calls.at(-1)
  assert.equal(fileCall.pathname, '/api/v1/skills/ppt-master/file')
  assert.equal(new URL(fileCall.url).searchParams.get('path'), 'docs/my file.txt')
  assert.equal(new URL(fileCall.url).searchParams.get('version'), '1.1.0')
  await rejectsCode(snap.fetchContent('missing.txt'), 'snapshot-invalid')

  const tamperedFixture = makeClawHubFixture({
    slug: 'ppt-master',
    version: '1.1.0',
    files,
    onFile: path => (path === 'README.md' ? bytesResponse('tampered') : undefined),
  })
  const tamperedService = makeService(createFakeFetch(tamperedFixture.handler).fetchImpl)
  const tamperedSnap = await tamperedService.resolveLatest({ kind: 'clawhub', slug: 'ppt-master' })
  await rejectsCode(tamperedSnap.fetchContent('README.md'), 'snapshot-invalid', /SHA-256|大小/)
})

test('clawhub resolver rejects unsupported manifests, invalid entries, and over-limit snapshots', async () => {
  const badManifest = makeClawHubFixture({
    slug: 'ppt-master',
    version: '1.1.0',
    versionPayload: { skill: { slug: 'ppt-master' }, version: { version: '1.1.0' } },
  })
  await rejectsCode(
    makeService(createFakeFetch(badManifest.handler).fetchImpl).resolveLatest({ kind: 'clawhub', slug: 'ppt-master' }),
    'upstream-unsupported',
    /文件清单/,
  )

  const validSha = 'a'.repeat(64)
  const manyFiles = Array.from({ length: 20001 }, (_, i) => ({ path: `f${i}.txt`, size: 1, sha256: validSha }))
  const tooMany = makeClawHubFixture({
    slug: 'ppt-master',
    version: '1.1.0',
    versionPayload: { skill: { slug: 'ppt-master' }, version: { version: '1.1.0', files: manyFiles } },
  })
  await rejectsCode(
    makeService(createFakeFetch(tooMany.handler).fetchImpl).resolveLatest({ kind: 'clawhub', slug: 'ppt-master' }),
    'upstream-unsupported',
    /文件数/,
  )

  const tooBig = makeClawHubFixture({
    slug: 'ppt-master',
    version: '1.1.0',
    versionPayload: {
      skill: { slug: 'ppt-master' },
      version: { version: '1.1.0', files: [{ path: 'SKILL.md', size: 128 * 1024 * 1024 + 1, sha256: validSha }] },
    },
  })
  await rejectsCode(
    makeService(createFakeFetch(tooBig.handler).fetchImpl).resolveLatest({ kind: 'clawhub', slug: 'ppt-master' }),
    'upstream-unsupported',
    /大小/,
  )

  for (const [entry, pattern] of [
    [{ path: '../evil', size: 1, sha256: validSha }, /路径/],
    [{ path: 'CON', size: 1, sha256: validSha }, /路径/],
    [{ path: 'nul.txt', size: 1, sha256: validSha }, /路径/],
    [{ path: 'a/b:c', size: 1, sha256: validSha }, /路径/],
    [{ path: 'a/b.', size: 1, sha256: validSha }, /路径/],
    [{ path: 'x ', size: 1, sha256: validSha }, /路径/],
    [{ path: 'SKILL.md', size: 1, sha256: 'xyz' }, /sha256/],
    [{ path: 'SKILL.md', size: 1.5, sha256: validSha }, /大小/],
    [{ path: 'SKILL.md', size: -1, sha256: validSha }, /大小/],
  ]) {
    const fixture = makeClawHubFixture({
      slug: 'ppt-master',
      version: '1.1.0',
      versionPayload: { skill: { slug: 'ppt-master' }, version: { version: '1.1.0', files: [entry] } },
    })
    await rejectsCode(
      makeService(createFakeFetch(fixture.handler).fetchImpl).resolveLatest({ kind: 'clawhub', slug: 'ppt-master' }),
      'upstream-invalid',
      pattern,
    )
  }

  const missingSkill = makeClawHubFixture({ slug: 'ppt-master', version: '1.1.0', files: { 'README.md': 'x' } })
  await rejectsCode(
    makeService(createFakeFetch(missingSkill.handler).fetchImpl).resolveLatest({ kind: 'clawhub', slug: 'ppt-master' }),
    'upstream-invalid',
    /SKILL\.md/,
  )

  const noVersion = makeClawHubFixture({ slug: 'ppt-master', version: '1.1.0', skillPayload: { skill: { slug: 'ppt-master' } } })
  await rejectsCode(
    makeService(createFakeFetch(noVersion.handler).fetchImpl).resolveLatest({ kind: 'clawhub', slug: 'ppt-master' }),
    'upstream-invalid',
    /版本/,
  )

  await rejectsCode(
    makeService(createFakeFetch(makeClawHubFixture().handler).fetchImpl).resolveLatest({ kind: 'clawhub', slug: 'missing' }),
    'upstream-not-found',
  )
  await rejectsCode(
    makeService(createFakeFetch(makeClawHubFixture().handler).fetchImpl).resolveLatest({ kind: 'bogus' }),
    'upstream-invalid',
  )
})
