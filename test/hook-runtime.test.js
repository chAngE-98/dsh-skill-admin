import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import path from 'node:path'
import { normalizeConfig } from '../src/config.js'
import { loadAdapters } from '../src/adapters.js'
import { createHookRuntime, extractTouchedPaths, makeContextMessage } from '../src/hook-runtime.js'
import { ROOT } from './helpers.js'

const ADAPTERS = loadAdapters(join(ROOT, 'adapters')).adapters

function setup({ enabled = true, config: configOverrides = {}, hookOverrides = {}, version = '4.13.22', registryOverride, workspaces } = {}) {
  const ws = path.resolve('test-workspace', 'proj')
  const skillDir = path.resolve('skills', 'impeccable')
  const config = normalizeConfig({
    enabled,
    workspaces: workspaces ?? [{ path: ws, skills: ['impeccable'], autoHooks: ['impeccable'] }],
    hooks: {
      enabled: true,
      timeoutMs: 1000,
      maxAdvisoriesPerTurn: 3,
      maxContextChars: 1200,
      logDir: path.resolve('test-workspace', 'logs'),
      adapters: { impeccable: { enabled: true } },
      ...hookOverrides,
    },
    ...configOverrides,
  })
  const logs = []
  const logger = { log(level, event, fields) { logs.push({ level, event, ...fields }) }, tail() { return logs } }
  const calls = []
  let queue = []
  const runner = async (opts) => {
    calls.push({ ...opts, parsed: opts.input ? JSON.parse(opts.input) : undefined })
    const next = queue.shift()
    if (typeof next === 'function') return next(opts)
    return next ?? { ok: true, exitCode: 0, stdout: '', stderr: '', timedOut: false, aborted: false, durationMs: 1 }
  }
  const registry = registryOverride ?? {
    resolveForHook(name, cwd) {
      if (name !== 'impeccable') return { available: false, reason: 'missing' }
      return { available: true, skill: { dirPath: skillDir, filePath: join(skillDir, 'SKILL.md'), upstreamVersion: version } }
    },
  }
  const ctx = { get(name) { return name === 'workingDirectory' ? { get: () => ws, host: () => undefined } : undefined } }
  const runtime = createHookRuntime({ ctx, config, adapters: ADAPTERS, registry, logger, runner, platform: process.platform })
  const agentState = { steered: [], agent: { id: 'agent-1', session: { id: 'sess-1' }, steer(msg) { agentState.steered.push(msg) } } }
  return {
    ws, config, logs, calls, runtime, agent: agentState.agent, steered: agentState.steered,
    enqueue(...responses) { queue.push(...responses) },
    signal: new AbortController().signal,
    post(file = 'src/App.tsx', tool = 'edit', extra = {}) {
      return runtime.postTool({ name: tool, agent: agentState.agent, arguments: { file_path: join(ws, file) }, signal: new AbortController().signal, parent: undefined, ...extra }, { isError: false })
    },
  }
}

function findingsJson(text) {
  return { ok: true, exitCode: 0, stdout: JSON.stringify({ hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: text } }), stderr: '', timedOut: false, aborted: false, durationMs: 1 }
}
function stopJson(text) {
  return { ok: true, exitCode: 0, stdout: JSON.stringify({ hookSpecificOutput: { hookEventName: 'Stop', additionalContext: text } }), stderr: '', timedOut: false, aborted: false, durationMs: 1 }
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * Mirrors the DSH 0.4.0-rc.2 inbox -> model request path: a steered message missing
 * id or role reaches the provider as 422 `missing field role`, so reject it here.
 */
function assertSteerUserMessage(msg, { text, summary }) {
  assert.ok(msg && typeof msg === 'object' && !Array.isArray(msg), 'steered message must be an object')
  assert.equal(msg.role, 'user', 'steered message must have role=user')
  assert.equal(typeof msg.id, 'string', 'steered message must have a string id')
  assert.match(msg.id, UUID_RE, 'steered message id must be a UUID')
  assert.deepEqual(msg.content, [{ type: 'text', text }])
  assert.deepEqual(msg.source, { kind: 'skill-admin', form: 'notice', summary })
}

test('post-tool runs the adapter and returns a UserMessage with skill-admin notice source', async () => {
  const s = setup()
  s.runtime.claimed({ agent: s.agent, turn: 1 })
  s.enqueue(findingsJson('[impeccable@1] findings: L13 gradient-text'))
  const contexts = await s.post('src/App.tsx')
  assert.equal(s.calls.length, 1)
  assert.equal(contexts.length, 1)
  const msg = contexts[0]
  assert.equal(msg.role, 'user')
  assert.equal(msg.source.kind, 'skill-admin')
  assert.equal(msg.source.form, 'notice')
  assert.match(msg.content[0].text, /gradient-text/)
  const call = s.calls[0]
  assert.equal(call.cwd, s.ws)
  assert.equal(
    call.argv[0],
    join(path.resolve('skills', 'impeccable'), 'scripts', process.platform === 'win32' ? 'impeccable.cmd' : 'impeccable'),
  )
  assert.equal(call.argv[1], 'hook')
  assert.equal(call.parsed.hook_event_name, 'PostToolUse')
  assert.equal(call.parsed.tool_name, 'Edit')
  assert.equal(call.parsed.cwd, s.ws)
  assert.equal(call.parsed.session_id, 'dsh-sess-1')
  assert.equal(call.parsed.tool_input.file_path, join(s.ws, 'src/App.tsx'))
  assert.equal(call.timeoutMs, 15000, 'manifest timeout overrides hooks default')
  assert.ok(s.logs.some(l => l.event === 'hook.post' && l.outcome === 'injected'))
  assert.equal(s.runtime.describe(s.ws)[0].stats.injected, 1)
})

test('post-tool skips non-trigger tools, failed results, nested dispatches and missing agents', async () => {
  const s = setup()
  s.runtime.claimed({ agent: s.agent, turn: 1 })
  assert.deepEqual(await s.post('src/App.tsx', 'read'), [])
  assert.deepEqual(await s.runtime.postTool({ name: 'edit', agent: s.agent, arguments: { file_path: join(s.ws, 'a.tsx') }, signal: s.signal, parent: { token: 1 } }, { isError: false }), [])
  assert.deepEqual(await s.runtime.postTool({ name: 'edit', agent: s.agent, arguments: { file_path: join(s.ws, 'a.tsx') }, signal: s.signal }, { isError: true }), [])
  assert.deepEqual(await s.runtime.postTool({ name: 'edit', arguments: { file_path: join(s.ws, 'a.tsx') }, signal: s.signal }, { isError: false }), [])
  assert.equal(s.calls.length, 0)
})

test('per-turn budget blocks further injections and a new turn re-arms it', async () => {
  const s = setup({ hookOverrides: { maxAdvisoriesPerTurn: 2 } })
  s.runtime.claimed({ agent: s.agent, turn: 1 })
  s.enqueue(findingsJson('first finding'), findingsJson('second finding'), findingsJson('third finding'))
  const a = await s.post('a.tsx')
  const b = await s.post('b.tsx')
  const c = await s.post('c.tsx')
  assert.equal(a.length + b.length, 2)
  assert.equal(c.length, 0)
  assert.equal(s.calls.length, 2, 'third call must not spawn once the per-turn budget is spent')
  assert.ok(s.logs.some(l => l.outcome === 'suppressed-budget'))
  s.runtime.claimed({ agent: s.agent, turn: 2 })
  const d = await s.post('d.tsx')
  assert.equal(d.length, 1)
  assert.equal(s.calls.length, 3)
})

test('identical context text is injected only once per turn', async () => {
  const s = setup()
  s.runtime.claimed({ agent: s.agent, turn: 1 })
  s.enqueue(findingsJson('same text'), findingsJson('same text'))
  const a = await s.post('a.tsx')
  const b = await s.post('b.tsx')
  assert.equal(a.length, 1)
  assert.equal(b.length, 0)
  assert.equal(s.calls.length, 2, 'the second adapter run is allowed, dedupe happens after output')
  assert.ok(s.logs.some(l => l.outcome === 'suppressed-dedupe'))
})

test('turn-stopping runs one deep scan per turn and steers once', async () => {
  const s = setup()
  s.runtime.claimed({ agent: s.agent, turn: 1 })
  s.enqueue(findingsJson('post finding'), stopJson('deep finding: overused-font'))
  await s.post('a.tsx')
  await s.runtime.turnStopping({ agent: s.agent, turn: 1, signal: s.signal })
  assert.equal(s.calls.length, 2)
  assert.equal(s.calls[1].parsed.hook_event_name, 'Stop')
  assert.equal(s.calls[1].parsed.stop_hook_active, false)
  assert.equal(s.calls[1].parsed.session_id, 'dsh-sess-1')
  assert.equal(s.calls[1].argv[1], 'hook')
  assert.equal(s.steered.length, 1)
  assertSteerUserMessage(s.steered[0], { text: 'deep finding: overused-font', summary: 'impeccable: turn-end findings' })
  // Same turn again (for example after our own steer produced another step): no second scan or steer.
  await s.runtime.turnStopping({ agent: s.agent, turn: 1, signal: s.signal })
  assert.equal(s.calls.length, 2)
  assert.equal(s.steered.length, 1)
  // Next turn re-arms both checks.
  s.runtime.claimed({ agent: s.agent, turn: 2 })
  s.enqueue(findingsJson('post finding 2'), stopJson('deep finding 2'))
  await s.post('b.tsx')
  await s.runtime.turnStopping({ agent: s.agent, turn: 2, signal: s.signal })
  assert.equal(s.calls.length, 4)
  assert.equal(s.steered.length, 2)
  assertSteerUserMessage(s.steered[1], { text: 'deep finding 2', summary: 'impeccable: turn-end findings' })
})

test('steer UserMessage guard rejects payloads missing id or role', () => {
  const good = makeContextMessage('deep finding', 'impeccable: turn-end findings')
  assertSteerUserMessage(good, { text: 'deep finding', summary: 'impeccable: turn-end findings' })
  const withoutId = { ...good }
  delete withoutId.id
  assert.throws(() => assertSteerUserMessage(withoutId, { text: 'deep finding', summary: 'impeccable: turn-end findings' }), /id/)
  const withoutRole = { ...good }
  delete withoutRole.role
  assert.throws(() => assertSteerUserMessage(withoutRole, { text: 'deep finding', summary: 'impeccable: turn-end findings' }), /role/)
})

test('turn-stopping without edits does not spawn; budget exhaustion blocks Stop', async () => {
  const idle = setup()
  await idle.runtime.turnStopping({ agent: idle.agent, turn: 1, signal: idle.signal })
  assert.equal(idle.calls.length, 0)

  const s = setup({ hookOverrides: { maxAdvisoriesPerTurn: 1 } })
  s.runtime.claimed({ agent: s.agent, turn: 1 })
  s.enqueue(findingsJson('the only advisory'))
  await s.post('a.tsx')
  await s.runtime.turnStopping({ agent: s.agent, turn: 1, signal: s.signal })
  assert.equal(s.calls.length, 1, 'Stop must not run when the per-turn budget is already spent')
  assert.equal(s.steered.length, 0)
  assert.ok(s.logs.some(l => l.event === 'hook.skip' && l.outcome === 'suppressed-budget' && l.event === 'hook.skip'))
})

test('apply_patch fans out per path and merges findings into one context message', async () => {
  const s = setup()
  s.runtime.claimed({ agent: s.agent, turn: 1 })
  s.enqueue(findingsJson('finding for New.tsx'), findingsJson('finding for Old.css'))
  const patch = '*** Begin Patch\n*** Add File: src/New.tsx\n+x\n*** Update File: src/Old.css\n@@\n-a\n+b\n*** End Patch'
  const contexts = await s.runtime.postTool({ name: 'apply_patch', agent: s.agent, arguments: { input: patch }, signal: s.signal }, { isError: false })
  assert.equal(s.calls.length, 2)
  assert.equal(contexts.length, 1)
  assert.match(contexts[0].content[0].text, /New\.tsx/)
  assert.match(contexts[0].content[0].text, /Old\.css/)
  assert.deepEqual(s.calls.map(c => c.parsed.tool_name), ['Write', 'Write'])
})

test('version mismatch disables the adapter and reports it in describe()', async () => {
  const s = setup({ version: '4.12.0' })
  s.runtime.claimed({ agent: s.agent, turn: 1 })
  const contexts = await s.post('a.tsx')
  assert.deepEqual(contexts, [])
  assert.equal(s.calls.length, 0)
  const d = s.runtime.describe(s.ws)[0]
  assert.equal(d.effective, false)
  assert.equal(d.reason, 'version-mismatch')
  assert.equal(d.expectedVersion, '4.13.22')
  assert.equal(d.actualVersion, '4.12.0')
})

test('v2 hook gating: plugin/hooks/adapter switches, workspace autoHooks, visibility and version bind', async () => {
  const pluginOff = setup({ enabled: false })
  assert.deepEqual(await pluginOff.post('a.tsx'), [])
  assert.equal(pluginOff.calls.length, 0)
  assert.equal(pluginOff.runtime.describe(pluginOff.ws)[0].reason, 'plugin-disabled')

  const off = setup({ hookOverrides: { enabled: false } })
  assert.deepEqual(await off.post('a.tsx'), [])
  assert.equal(off.calls.length, 0)
  assert.equal(off.runtime.describe(off.ws)[0].reason, 'hooks-disabled')

  const adapterOff = setup({ hookOverrides: { adapters: { impeccable: { enabled: false } } } })
  assert.deepEqual(await adapterOff.post('a.tsx'), [])
  assert.equal(adapterOff.calls.length, 0)
  assert.equal(adapterOff.runtime.describe(adapterOff.ws)[0].reason, 'adapter-disabled')

  const denied = setup({ workspaces: [{ path: path.resolve('somewhere', 'else'), skills: ['impeccable'], autoHooks: ['impeccable'] }] })
  assert.deepEqual(await denied.post('a.tsx'), [])
  assert.equal(denied.calls.length, 0)
  assert.equal(denied.runtime.describe(denied.ws)[0].reason, 'workspace-denied')

  const notSelected = setup({ workspaces: [{ path: path.resolve('test-workspace', 'proj'), skills: ['impeccable'], autoHooks: [] }] })
  assert.deepEqual(await notSelected.post('a.tsx'), [])
  assert.equal(notSelected.calls.length, 0)
  const dNotSelected = notSelected.runtime.describe(notSelected.ws)[0]
  assert.equal(dNotSelected.effective, false)
  assert.equal(dNotSelected.reason, 'hook-not-selected')
  assert.equal(dNotSelected.selected, false)
  assert.deepEqual(dNotSelected.autoHooks, [])

  // Legacy v1 whitelists no longer grant execution and are ignored by normalization.
  const legacy = setup({
    hookOverrides: { workspaces: [path.resolve('test-workspace')], adapters: { impeccable: { enabled: true, workspaces: [path.resolve('test-workspace')] } } },
    workspaces: [{ path: path.resolve('test-workspace', 'proj'), skills: ['impeccable'], autoHooks: [] }],
  })
  assert.deepEqual(await legacy.post('a.tsx'), [])
  assert.equal(legacy.calls.length, 0)
  assert.equal(legacy.runtime.describe(legacy.ws)[0].reason, 'hook-not-selected')

  const notVisible = setup({ registryOverride: { resolveForHook: () => ({ available: false, reason: 'workspace' }) } })
  assert.deepEqual(await notVisible.post('a.tsx'), [])
  assert.equal(notVisible.runtime.describe(notVisible.ws)[0].reason, 'skill-not-visible')

  const missing = setup({ registryOverride: { resolveForHook: () => ({ available: false, reason: 'missing' }) } })
  assert.deepEqual(await missing.post('a.tsx'), [])
  assert.equal(missing.runtime.describe(missing.ws)[0].reason, 'skill-missing')

  const allowed = setup()
  allowed.enqueue(findingsJson('selected by workspace autoHooks'))
  assert.equal((await allowed.post('a.tsx')).length, 1, 'skill + autoHooks in the matched rule allows the adapter')
  const dAllowed = allowed.runtime.describe(allowed.ws)[0]
  assert.equal(dAllowed.effective, true)
  assert.equal(dAllowed.reason, 'ok')
  assert.equal(dAllowed.selected, true)
  assert.equal(dAllowed.workspace, path.resolve('test-workspace', 'proj'))
  assert.deepEqual(dAllowed.autoHooks, ['impeccable'])
  assert.equal('adapterWorkspaces' in dAllowed, false)
  assert.equal('hooksWorkspaces' in dAllowed, false)
})

test('clean/ignored output is not injected and is logged as clean-filtered', async () => {
  const s = setup()
  s.runtime.claimed({ agent: s.agent, turn: 1 })
  s.enqueue(findingsJson('[impeccable@1] Design hook scanned x. No deterministic design-quality issues found. Follow guidance.'))
  const contexts = await s.post('clean.tsx')
  assert.deepEqual(contexts, [])
  assert.ok(s.logs.some(l => l.event === 'hook.clean' && l.outcome === 'clean-filtered'))
  assert.equal(s.runtime.describe(s.ws)[0].stats.clean, 1)
})

test('timeouts, non-zero exits and malformed JSON never throw and are logged', async () => {
  const s = setup()
  s.runtime.claimed({ agent: s.agent, turn: 1 })
  s.enqueue(
    { ok: false, exitCode: null, stdout: '', stderr: 'partial', timedOut: true, aborted: false, durationMs: 5 },
    { ok: false, exitCode: 2, stdout: '', stderr: 'bad', timedOut: false, aborted: false, durationMs: 5 },
    { ok: true, exitCode: 0, stdout: 'not-json', stderr: '', timedOut: false, aborted: false, durationMs: 5 },
  )
  assert.deepEqual(await s.post('a.tsx'), [])
  assert.deepEqual(await s.post('b.tsx'), [])
  assert.deepEqual(await s.post('c.tsx'), [])
  const errors = s.logs.filter(l => l.event === 'hook.error')
  assert.equal(errors.length, 3)
  assert.deepEqual(errors.map(e => e.outcome), ['timeout', 'error', 'parse-error'])
  assert.equal(s.runtime.describe(s.ws)[0].stats.errors, 3)
})

test('long context is truncated with a marker and bounded by maxContextChars', async () => {
  const s = setup({ hookOverrides: { maxContextChars: 200 } })
  s.runtime.claimed({ agent: s.agent, turn: 1 })
  s.enqueue(findingsJson('Z'.repeat(5000)))
  const contexts = await s.post('a.tsx')
  assert.equal(contexts.length, 1)
  const text = contexts[0].content[0].text
  assert.ok(text.length < 400, `length=${text.length}`)
  assert.match(text, /skill-admin truncated/)
})

test('per-agent execution is serialized', async () => {
  const s = setup()
  s.runtime.claimed({ agent: s.agent, turn: 1 })
  let active = 0
  let maxActive = 0
  const makeSlow = text => async () => {
    active++
    maxActive = Math.max(maxActive, active)
    await new Promise(r => setTimeout(r, 40))
    active--
    return findingsJson(text)
  }
  s.enqueue(makeSlow('one'), makeSlow('two'))
  const [a, b] = await Promise.all([s.post('a.tsx'), s.post('b.tsx')])
  assert.equal(maxActive, 1)
  assert.equal(a.length, 1)
  assert.equal(b.length, 1)
})

test('turn-stopping waits for an in-flight post-tool run before the deep scan', async () => {
  const s = setup()
  s.runtime.claimed({ agent: s.agent, turn: 1 })
  const order = []
  s.enqueue(async () => {
    order.push('post-start')
    await new Promise(r => setTimeout(r, 60))
    order.push('post-end')
    return findingsJson('post finding')
  })
  s.enqueue(stopJson('deep finding'))
  const postPromise = s.post('a.tsx')
  await new Promise(r => setTimeout(r, 10))
  const stopPromise = s.runtime.turnStopping({ agent: s.agent, turn: 1, signal: s.signal })
  await Promise.all([postPromise, stopPromise])
  assert.deepEqual(order, ['post-start', 'post-end'])
  assert.equal(s.calls.length, 2)
  assert.equal(s.steered.length, 1)
  assertSteerUserMessage(s.steered[0], { text: 'deep finding', summary: 'impeccable: turn-end findings' })
})

test('extractTouchedPaths resolves relative paths against cwd', () => {
  assert.deepEqual(extractTouchedPaths('write', { file_path: 'ui/a.css' }, '/ws', ['write']), [path.resolve('/ws', 'ui/a.css')])
})
