import test from 'node:test'
import assert from 'node:assert/strict'
import {
  ConfigError,
  VOLATILE_FIELDS,
  createLiveConfig,
  normalizeConfig,
  normalizeUpstream,
  normalizeUpstreams,
} from '../src/config.js'
import { Config } from '../index.js'

test('normalizeConfig defaults upstreams to an empty map and lists it as volatile', () => {
  const c = normalizeConfig({})
  assert.deepEqual(c.upstreams, {})
  assert.ok(VOLATILE_FIELDS.includes('upstreams'))
  assert.deepEqual(VOLATILE_FIELDS, ['sources', 'workspaces', 'hooks', 'upstreams'])
})

test('normalizeUpstream accepts github/skills-sh/clawhub and normalizes optional fields', () => {
  assert.deepEqual(
    normalizeUpstream({ kind: 'github', owner: 'pbakaus', repo: 'impeccable' }),
    { kind: 'github', owner: 'pbakaus', repo: 'impeccable', ref: '', subdir: '' },
  )
  assert.deepEqual(
    normalizeUpstream({
      kind: 'github',
      owner: 'a-b',
      repo: 'r.x_y',
      ref: 'v1.2.3',
      subdir: 'skills/ppt-master',
      version: '8.3.0',
      refSha: 'abc',
      fingerprint: 'f',
      localDigest: 'd',
      updatedAt: '2026-12-30T00:00:00.000Z',
    }),
    {
      kind: 'github',
      owner: 'a-b',
      repo: 'r.x_y',
      ref: 'v1.2.3',
      subdir: 'skills/ppt-master',
      version: '8.3.0',
      refSha: 'abc',
      fingerprint: 'f',
      localDigest: 'd',
      updatedAt: '2026-12-30T00:00:00.000Z',
    },
  )
  assert.deepEqual(
    normalizeUpstream({ kind: 'github', owner: 'o', repo: 'r', ref: '', subdir: '' }),
    { kind: 'github', owner: 'o', repo: 'r', ref: '', subdir: '' },
  )
  assert.deepEqual(
    normalizeUpstream({ kind: 'skills-sh', source: 'pbakaus/impeccable', skillId: 'impeccable' }),
    { kind: 'skills-sh', source: 'pbakaus/impeccable', skillId: 'impeccable' },
  )
  assert.deepEqual(
    normalizeUpstream({ kind: 'clawhub', slug: 'ppt-master' }),
    { kind: 'clawhub', slug: 'ppt-master' },
  )
  assert.deepEqual(
    normalizeUpstream({ kind: 'clawhub', slug: 'ppt-master', owner: 'someone', version: null }),
    { kind: 'clawhub', slug: 'ppt-master', owner: 'someone', version: null },
  )
  assert.deepEqual(
    normalizeUpstream({ kind: 'clawhub', slug: 'ppt-master', owner: '' }),
    { kind: 'clawhub', slug: 'ppt-master' },
  )
})

test('normalizeUpstream rejects invalid kinds, fields, paths, and metadata', () => {
  const bad = [
    [null, /object/],
    [[], /object/],
    [{ kind: 'gitlab', owner: 'o', repo: 'r' }, /kind/],
    [{ kind: 'github', owner: '-bad', repo: 'r' }, /owner/],
    [{ kind: 'github', owner: 'a'.repeat(40), repo: 'r' }, /owner/],
    [{ kind: 'github', owner: 'ok', repo: 'bad name' }, /repo/],
    [{ kind: 'github', owner: 'ok', repo: 'r', ref: 'a b' }, /ref/],
    [{ kind: 'github', owner: 'ok', repo: 'r', ref: 'x'.repeat(101) }, /ref/],
    [{ kind: 'github', owner: 'ok', repo: 'r', ref: 42 }, /ref/],
    [{ kind: 'github', owner: 'ok', repo: 'r', subdir: '../x' }, /subdir/],
    [{ kind: 'github', owner: 'ok', repo: 'r', subdir: 'a/./b' }, /subdir/],
    [{ kind: 'github', owner: 'ok', repo: 'r', subdir: 'a\\b' }, /subdir/],
    [{ kind: 'github', owner: 'ok', repo: 'r', subdir: '/abs' }, /subdir/],
    [{ kind: 'github', owner: 'ok', repo: 'r', subdir: 'a/' }, /subdir/],
    [{ kind: 'github', owner: 'ok', repo: 'r', subdir: 'a//b' }, /subdir/],
    [{ kind: 'github', owner: 'ok', repo: 'r', subdir: 'a b' }, /subdir/],
    [{ kind: 'github', owner: 'ok', repo: 'r', subdir: 'CON' }, /subdir/],
    [{ kind: 'github', owner: 'ok', repo: 'r', subdir: 'a/nul.txt' }, /subdir/],
    [{ kind: 'github', owner: 'ok', repo: 'r', subdir: 'a/b:c' }, /subdir/],
    [{ kind: 'github', owner: 'ok', repo: 'r', subdir: 'a/b.' }, /subdir/],
    [{ kind: 'github', owner: 'ok', repo: 'r', subdir: 'a/b ' }, /subdir/],
    [{ kind: 'github', owner: 'ok', repo: 'r', subdir: 'a/.. /b' }, /subdir/],
    [{ kind: 'github', owner: 'ok', repo: 'r', slug: 'x' }, /not allowed/],
    [{ kind: 'github', owner: 'ok', repo: 'r', extra: 1 }, /not allowed/],
    [{ kind: 'github', owner: 'ok' }, /repo/],
    [{ kind: 'github', owner: 'ok', repo: '.' }, /repo/],
    [{ kind: 'github', owner: 'ok', repo: '..' }, /repo/],
    [{ kind: 'skills-sh', source: 'onlyone', skillId: 'x' }, /source/],
    [{ kind: 'skills-sh', source: 'a/b/c', skillId: 'x' }, /source/],
    [{ kind: 'skills-sh', source: '-bad/repo', skillId: 'x' }, /source/],
    [{ kind: 'skills-sh', source: 'a/repo', skillId: '-bad' }, /skillId/],
    [{ kind: 'skills-sh', source: 'a/..', skillId: 'x' }, /source/],
    [{ kind: 'skills-sh', source: 'a/.', skillId: 'x' }, /source/],
    [{ kind: 'skills-sh', source: 'a/repo' }, /skillId/],
    [{ kind: 'skills-sh', source: 'a/repo', skillId: 'ok', slug: 'x' }, /not allowed/],
    [{ kind: 'clawhub', slug: 'Bad Slug' }, /slug/],
    [{ kind: 'clawhub', slug: 'ok', owner: 'bad owner' }, /owner/],
    [{ kind: 'clawhub', slug: 'ok', repo: 'x' }, /not allowed/],
    [{ kind: 'clawhub', slug: 'ok', skillId: 'x' }, /not allowed/],
    [{ kind: 'github', owner: 'ok', repo: 'r', version: 1 }, /version/],
    [{ kind: 'github', owner: 'ok', repo: 'r', refSha: null }, /refSha/],
    [{ kind: 'github', owner: 'ok', repo: 'r', localDigest: 5 }, /localDigest/],
    [{ kind: 'github', owner: 'ok', repo: 'r', unknownMeta: 'x' }, /not allowed/],
  ]
  for (const [input, pattern] of bad) {
    assert.throws(
      () => normalizeUpstream(input),
      error => error instanceof ConfigError && pattern.test(error.message),
      JSON.stringify(input),
    )
  }
})

test('normalizeConfig validates the upstreams map and its skill-name keys', () => {
  assert.throws(() => normalizeConfig({ upstreams: [] }), /upstreams/)
  assert.throws(() => normalizeConfig({ upstreams: 'x' }), /upstreams/)
  assert.throws(
    () => normalizeConfig({ upstreams: { 'Bad Name': { kind: 'github', owner: 'a', repo: 'b' } } }),
    /kebab/,
  )
  assert.throws(
    () => normalizeConfig({ upstreams: { foo: { kind: 'github', owner: 'a' } } }),
    /repo/,
  )
  assert.throws(() => normalizeUpstreams(null), /upstreams/)
  const c = normalizeConfig({ upstreams: { foo: { kind: 'github', owner: 'a', repo: 'b' } } })
  assert.deepEqual(c.upstreams.foo, { kind: 'github', owner: 'a', repo: 'b', ref: '', subdir: '' })
  const d = normalizeConfig({
    upstreams: {
      foo: { kind: 'github', owner: 'a', repo: 'b' },
      bar: { kind: 'clawhub', slug: 'bar' },
    },
  })
  assert.deepEqual(Object.keys(d.upstreams), ['foo', 'bar'])
})

test('volatile upstreams ref updates flow through createLiveConfig', () => {
  let value = {}
  const live = createLiveConfig({ upstreams: { get: () => value } })
  assert.deepEqual(live.upstreams, {})
  value = { foo: { kind: 'clawhub', slug: 'foo' } }
  assert.deepEqual(live.upstreams, { foo: { kind: 'clawhub', slug: 'foo' } })
  value = { foo: { kind: 'bogus' } }
  assert.throws(() => live.upstreams, ConfigError)
})

test('Config schema exposes a volatile upstreams dict preserving entries', () => {
  const defaults = Config({})
  assert.equal(typeof defaults.upstreams.get, 'function')
  assert.deepEqual(defaults.upstreams.get(), {})
  const entry = { kind: 'github', owner: 'pbakaus', repo: 'impeccable', ref: '', subdir: '.dsh/skills/impeccable' }
  const resolved = Config({ upstreams: { impeccable: entry } })
  assert.equal(typeof resolved.upstreams.get, 'function')
  assert.deepEqual(resolved.upstreams.get(), { impeccable: entry })
})
