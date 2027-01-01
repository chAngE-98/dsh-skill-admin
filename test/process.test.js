import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { runCommand, buildBatchInvocation } from '../src/process.js'
import { mkTmpDir, rmTmp } from './helpers.js'

test('round-trips JSON stdin through a child process', async () => {
  const script = "let s='';process.stdin.setEncoding('utf8');process.stdin.on('data',d=>s+=d);process.stdin.on('end',()=>{console.log(JSON.stringify({got:JSON.parse(s)}))})"
  const res = await runCommand({ argv: [process.execPath, '-e', script], cwd: process.cwd(), input: JSON.stringify({ hello: '世界' }), timeoutMs: 8000 })
  assert.equal(res.ok, true)
  assert.equal(res.exitCode, 0)
  assert.deepEqual(JSON.parse(res.stdout), { got: { hello: '世界' } })
  assert.equal(res.timedOut, false)
  assert.equal(res.aborted, false)
})

test('reports non-zero exits and captures stderr', async () => {
  const res = await runCommand({ argv: [process.execPath, '-e', "process.stderr.write('boom');process.exit(3)"], cwd: process.cwd(), timeoutMs: 8000 })
  assert.equal(res.ok, false)
  assert.equal(res.exitCode, 3)
  assert.match(res.stderr, /boom/)
})

test('caps stdout bytes and marks truncation', async () => {
  const res = await runCommand({ argv: [process.execPath, '-e', "process.stdout.write('x'.repeat(5000))"], cwd: process.cwd(), timeoutMs: 8000, maxOutputBytes: 100 })
  assert.equal(res.ok, true)
  assert.equal(res.stdoutTruncated, true)
  assert.equal(res.stdout.length, 100)
  assert.equal(res.stdout, 'x'.repeat(100))
})

test('times out a long-running child and kills it', async () => {
  const started = Date.now()
  const res = await runCommand({ argv: [process.execPath, '-e', 'setTimeout(()=>{}, 10000)'], cwd: process.cwd(), timeoutMs: 200 })
  assert.equal(res.timedOut, true)
  assert.equal(res.ok, false)
  assert.ok(Date.now() - started < 5000, 'should settle promptly after timeout')
})

test('honors AbortSignal', async () => {
  const ac = new AbortController()
  const pending = runCommand({ argv: [process.execPath, '-e', 'setTimeout(()=>{}, 10000)'], cwd: process.cwd(), timeoutMs: 10000, signal: ac.signal })
  setTimeout(() => ac.abort(), 120)
  const res = await pending
  assert.equal(res.aborted, true)
  assert.equal(res.ok, false)
})

test('Windows .cmd wrapper invokes batch files with spaces in paths and args', { skip: process.platform !== 'win32' }, async () => {
  const dir = mkTmpDir('test process space ')
  try {
    mkdirSync(join(dir, 'dir with space'), { recursive: true })
    const cmd = join(dir, 'dir with space', 'probe.cmd')
    writeFileSync(cmd, '@echo off\r\necho {"ok":true}\r\n', 'utf8')
    const res = await runCommand({ argv: [cmd, 'hook', 'arg with space'], cwd: dir, timeoutMs: 8000 })
    assert.equal(res.ok, true, `stdout=${res.stdout} stderr=${res.stderr} error=${res.error}`)
    assert.match(res.stdout.trim(), /\{"ok":true\}/)
    const wrapped = buildBatchInvocation(['C:\\a b\\x.cmd', 'hook'], { ComSpec: 'cmd.exe' })
    assert.equal(wrapped.command, 'cmd.exe')
    assert.deepEqual(wrapped.args.slice(0, 3), ['/d', '/s', '/c'])
    assert.match(wrapped.args[3], /""C:\\a b\\x\.cmd" "hook""/)
  } finally { rmTmp(dir) }
})

test('rejects an empty argv without throwing', async () => {
  const res = await runCommand({ argv: [], cwd: process.cwd(), timeoutMs: 1000 })
  assert.equal(res.ok, false)
  assert.match(res.error, /argv/)
})
