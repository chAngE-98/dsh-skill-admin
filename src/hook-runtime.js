/**
 * Hook Runtime: turns DSH tools/post-execute and agent/turn-stopping events into
 * adapter command executions using declarative manifests, translates stdout
 * into model context, and enforces per-turn budgets, dedupe, one Stop deep scan
 * per turn, and per-agent serialization.
 */
import { createHash, randomUUID } from 'node:crypto'
import path from 'node:path'
import { argvForEvent, extractContextTexts, substituteArgv } from './adapters.js'
import { matchWorkspaceRule } from './config.js'
import { runCommand } from './process.js'

const MAX_PATHS_PER_PATCH = 8

export function sessionIdFor(agent) {
  const id = agent?.session?.id ?? agent?.id ?? 'unknown'
  return `dsh-${String(id)}`
}

export function hashText(text) {
  return createHash('sha256').update(String(text)).digest('hex').slice(0, 16)
}

/** Extract absolute paths of edited files for the adapter's trigger tools. */
export function extractTouchedPaths(toolName, args, cwd, tools = []) {
  if (!tools.includes(toolName)) return []
  const out = []
  const push = value => {
    if (typeof value !== 'string' || value.trim() === '') return
    const abs = path.resolve(cwd, value.trim())
    if (!out.includes(abs)) out.push(abs)
  }
  if (toolName === 'apply_patch') {
    const patch = args?.input ?? args?.patch ?? args?.patchText ?? ''
    if (typeof patch === 'string') {
      const re = /^\*\*\*\s+(?:Add File|Update File|Delete File|Move to):\s*(.+?)\s*$/gm
      let m
      while ((m = re.exec(patch)) !== null) {
        if (out.length >= MAX_PATHS_PER_PATCH) break
        push(m[1])
      }
    }
    return out.slice(0, MAX_PATHS_PER_PATCH)
  }
  push(args?.file_path ?? args?.path ?? args?.filePath)
  return out
}

function truncate(text, max, note = true) {
  const s = String(text)
  if (s.length <= max) return s
  return note ? `${s.slice(0, max)}\n…[skill-admin truncated ${s.length - max} chars]` : s.slice(0, max)
}

/** Build a UserMessage-shaped context appended through additionalContexts or agent.steer. */
export function makeContextMessage(text, summary) {
  const s = String(summary ?? 'skill-admin notice')
  return {
    id: randomUUID(),
    role: 'user',
    content: [{ type: 'text', text }],
    source: { kind: 'skill-admin', form: 'notice', summary: s.length > 118 ? s.slice(0, 117) + '…' : s },
  }
}

export function createHookRuntime({
  config,
  adapters,
  registry,
  logger,
  ctx,
  runner = runCommand,
  env = process.env,
  platform = process.platform,
  cwdFallback = () => process.cwd(),
}) {
  const states = new WeakMap()
  const stats = new Map()
  const warned = new WeakMap()

  function log(level, event, fields) {
    try { logger?.log?.(level, event, fields) } catch { /* never break a hook */ }
  }
  function statFor(adapter) {
    let s = stats.get(adapter.id)
    if (!s) {
      s = { runs: 0, injected: 0, clean: 0, errors: 0, suppressed: 0, aborted: 0, lastRun: null }
      stats.set(adapter.id, s)
    }
    return s
  }
  function stateFor(agent) {
    let s = states.get(agent)
    if (!s) {
      s = { turn: undefined, advisories: 0, seen: new Set(), stopScanDone: false, edited: false, chain: Promise.resolve(), disabledWarned: new Set() }
      states.set(agent, s)
    }
    return s
  }
  function resetTurn(state, turn) {
    state.turn = turn
    state.advisories = 0
    state.seen.clear()
    state.stopScanDone = false
    state.edited = false
  }
  function noteTurn(agent, turn) {
    const state = stateFor(agent)
    if (state.turn !== turn) resetTurn(state, turn)
    return state
  }
  function warnOnce(agent, adapter, reason, cwd) {
    const state = stateFor(agent)
    const key = `${adapter.id}:${reason}`
    if (state.disabledWarned.has(key)) return
    state.disabledWarned.add(key)
    log('warn', 'hook.skip', { sessionId: agent?.session?.id ?? agent?.id, adapter: adapter.id, outcome: reason, cwd })
  }

  /** Resolve the local cwd; remote execution hosts are out of scope for v1. */
  function cwdForAgent(agent, exec) {
    try {
      const wd = ctx?.get?.('workingDirectory')
      if (wd && agent?.session) {
        if (typeof wd.host === 'function') {
          const host = wd.host(agent.session)
          if (host) return { cwd: undefined, remote: true }
        }
        if (typeof wd.get === 'function') return { cwd: wd.get(agent.session), remote: false }
      }
    } catch { /* fall through to exec/fallback */ }
    if (exec?.host?.cwd) return { cwd: exec.host.cwd, remote: false }
    return { cwd: cwdFallback(), remote: false }
  }

  function adapterConfig(adapter) {
    return config.hooks.adapters?.[adapter.id]
  }
  function maxAdvisories(adapter) {
    const own = adapter.loopGuard?.maxAdvisoriesPerTurn
    return Math.min(config.hooks.maxAdvisoriesPerTurn, Number.isInteger(own) && own >= 1 ? own : Infinity)
  }
  function maxContext(adapter) {
    const own = adapter.loopGuard?.maxContextChars
    return Math.min(config.hooks.maxContextChars, Number.isInteger(own) && own >= 200 ? own : Infinity)
  }

  /** Is this adapter allowed to run in cwd right now? Returns {ok, reason?, skill?}. */
  function effective(adapter, cwd) {
    if (!config.enabled) return { ok: false, reason: 'plugin-disabled' }
    if (!config.hooks.enabled) return { ok: false, reason: 'hooks-disabled' }
    const ac = adapterConfig(adapter)
    if (ac?.enabled !== true) return { ok: false, reason: 'adapter-disabled' }
    // v2 workspace gating: the matched workspace rule must explicitly opt this
    // adapter's skill into automatic hooks (workspace white lists are gone).
    const rule = matchWorkspaceRule(cwd, config.workspaces, env)
    if (!rule) return { ok: false, reason: 'workspace-denied' }
    if (!Array.isArray(rule.autoHooks) || !rule.autoHooks.includes(adapter.skill)) return { ok: false, reason: 'hook-not-selected' }
    const resolved = registry.resolveForHook(adapter.skill, cwd)
    if (!resolved?.available) return { ok: false, reason: resolved?.reason === 'workspace' ? 'skill-not-visible' : 'skill-missing' }
    const actual = resolved.skill.upstreamVersion
    if (actual !== adapter.upstream.version) return { ok: false, reason: 'version-mismatch', skill: resolved.skill, actualVersion: actual }
    return { ok: true, skill: resolved.skill }
  }

  function joinContexts(texts, adapter) {
    const unique = []
    for (const t of texts) if (typeof t === 'string' && t.trim() !== '' && !unique.includes(t)) unique.push(t.trim())
    if (unique.length === 0) return ''
    return truncate(unique.join('\n\n'), maxContext(adapter))
  }

  function makePayload(eventName, adapter, { agent, cwd, toolName, filePath }) {
    if (eventName === 'post-tool') {
      return {
        session_id: sessionIdFor(agent),
        cwd,
        hook_event_name: 'PostToolUse',
        tool_name: toolName === 'edit' ? 'Edit' : 'Write',
        tool_input: { file_path: filePath },
        tool_response: {},
      }
    }
    return {
      session_id: sessionIdFor(agent),
      cwd,
      hook_event_name: 'Stop',
      stop_hook_active: false,
    }
  }

  async function runAdapter(adapter, spec, eventName, context) {
    const st = statFor(adapter)
    st.runs++
    const startedAt = Date.now()
    const argv = argvForEvent(adapter, eventName, platform)
    if (!argv) {
      st.errors++
      st.lastRun = { at: new Date().toISOString(), event: eventName, outcome: 'error', error: 'no command for platform' }
      log('error', 'hook.error', { adapter: adapter.id, tool: context.toolName, file: context.filePath, outcome: 'error', message: 'no command for platform' })
      return { texts: [], outcome: 'error' }
    }
    const vars = { skillDir: context.skill?.dirPath ?? '', skillPath: context.skill?.filePath ?? '', workspace: context.cwd }
    const args = substituteArgv(argv, vars)
    const timeoutMs = spec.timeoutMs ?? config.hooks.timeoutMs
    let res
    try {
      res = await runner({
        argv: args,
        cwd: context.cwd,
        env,
        input: JSON.stringify(makePayload(eventName, adapter, context)),
        timeoutMs,
        signal: context.signal,
        platform,
      })
    } catch (e) {
      res = { ok: false, timedOut: false, aborted: false, exitCode: null, stdout: '', stderr: '', error: e.message, durationMs: Date.now() - startedAt }
    }
    const durationMs = res.durationMs ?? (Date.now() - startedAt)
    const base = {
      sessionId: context.sessionId,
      adapter: adapter.id,
      hookEvent: eventName,
      tool: context.toolName,
      file: context.filePath,
      exitCode: res.exitCode,
      durationMs,
    }
    if (res.aborted || context.signal?.aborted) {
      st.aborted++
      st.lastRun = { at: new Date().toISOString(), event: eventName, outcome: 'aborted', durationMs, exitCode: res.exitCode }
      log('info', 'hook.abort', { ...base, outcome: 'aborted' })
      return { texts: [], outcome: 'aborted' }
    }
    if (res.timedOut) {
      st.errors++
      st.lastRun = { at: new Date().toISOString(), event: eventName, outcome: 'timeout', durationMs, exitCode: res.exitCode }
      log('error', 'hook.error', { ...base, outcome: 'timeout', timeoutMs, stderrTail: truncate(res.stderr, 500, false) })
      return { texts: [], outcome: 'timeout' }
    }
    if (!res.ok) {
      st.errors++
      st.lastRun = { at: new Date().toISOString(), event: eventName, outcome: 'error', durationMs, exitCode: res.exitCode }
      log('error', 'hook.error', { ...base, outcome: 'error', error: res.error, stderrTail: truncate(res.stderr, 500, false) })
      return { texts: [], outcome: 'error' }
    }
    let extracted
    try {
      extracted = extractContextTexts(spec.output, res.stdout)
    } catch (e) {
      st.errors++
      st.lastRun = { at: new Date().toISOString(), event: eventName, outcome: 'parse-error', durationMs, exitCode: res.exitCode }
      log('error', 'hook.error', { ...base, outcome: 'parse-error', message: e.message, stdoutTail: truncate(res.stdout, 300, false), stderrTail: truncate(res.stderr, 300, false) })
      return { texts: [], outcome: 'parse-error' }
    }
    if (extracted.texts.length === 0) {
      st.clean++
      st.lastRun = { at: new Date().toISOString(), event: eventName, outcome: extracted.ignored > 0 ? 'clean-filtered' : 'clean', durationMs, exitCode: res.exitCode }
      log('debug', 'hook.clean', { ...base, outcome: extracted.ignored > 0 ? 'clean-filtered' : 'clean', bytes: Buffer.byteLength(res.stdout, 'utf8') })
      return { texts: [], outcome: 'clean' }
    }
    st.lastRun = { at: new Date().toISOString(), event: eventName, outcome: 'findings', durationMs, exitCode: res.exitCode, bytes: Buffer.byteLength(res.stdout, 'utf8') }
    log('info', 'hook.findings', { ...base, outcome: 'findings', bytes: Buffer.byteLength(res.stdout, 'utf8'), texts: extracted.texts.length })
    return { texts: extracted.texts, outcome: 'ok' }
  }

  async function doPostTool(exec, result) {
    if (!exec || !exec.agent) return []
    if (exec.parent !== undefined) return []
    if (result?.isError) return []
    if (exec.signal?.aborted) return []
    const { cwd, remote } = cwdForAgent(exec.agent, exec)
    if (remote || !cwd) return []
    const state = stateFor(exec.agent)
    if (state.turn === undefined) state.turn = 0
    const contextMessages = []
    for (const adapter of adapters) {
      const spec = adapter.events['post-tool']
      if (!spec?.enabled) continue
      if (!config.hooks.enabled || adapterConfig(adapter)?.enabled !== true) continue // silent when off
      const eff = effective(adapter, cwd)
      if (!eff.ok) {
        if (exec.signal?.aborted) break
        if (eff.reason !== 'plugin-disabled' && eff.reason !== 'hooks-disabled' && eff.reason !== 'adapter-disabled') {
          warnOnce(exec.agent, adapter, eff.reason, cwd)
          log('info', 'hook.skip', { sessionId: sessionIdFor(exec.agent), adapter: adapter.id, tool: exec.name, outcome: eff.reason, expectedVersion: adapter.upstream.version, actualVersion: eff.actualVersion })
        }
        continue
      }
      const paths = extractTouchedPaths(exec.name, exec.arguments, cwd, spec.tools)
      if (paths.length === 0) continue
      state.edited = true
      if (state.advisories >= maxAdvisories(adapter)) {
        statFor(adapter).suppressed++
        log('info', 'hook.skip', { sessionId: sessionIdFor(exec.agent), adapter: adapter.id, tool: exec.name, outcome: 'suppressed-budget' })
        continue
      }
      const collected = []
      for (const filePath of paths) {
        if (exec.signal?.aborted) break
        if (state.advisories >= maxAdvisories(adapter)) break
        const res = await runAdapter(adapter, spec, 'post-tool', {
          agent: exec.agent,
          sessionId: sessionIdFor(exec.agent),
          cwd,
          toolName: exec.name,
          filePath,
          skill: eff.skill,
          signal: exec.signal,
        })
        if (res.texts.length > 0) collected.push(...res.texts)
      }
      if (exec.signal?.aborted) break
      const merged = joinContexts(collected, adapter)
      if (!merged) continue
      const hash = hashText(merged)
      if (state.seen.has(hash)) {
        statFor(adapter).suppressed++
        log('info', 'hook.skip', { sessionId: sessionIdFor(exec.agent), adapter: adapter.id, tool: exec.name, outcome: 'suppressed-dedupe' })
        continue
      }
      if (state.advisories >= maxAdvisories(adapter)) {
        statFor(adapter).suppressed++
        log('info', 'hook.skip', { sessionId: sessionIdFor(exec.agent), adapter: adapter.id, tool: exec.name, outcome: 'suppressed-budget' })
        continue
      }
      state.seen.add(hash)
      state.advisories++
      statFor(adapter).injected++
      const msg = makeContextMessage(merged, `${adapter.id}: findings after ${exec.name}`)
      contextMessages.push(msg)
      log('info', 'hook.post', {
        sessionId: sessionIdFor(exec.agent),
        adapter: adapter.id,
        tool: exec.name,
        file: paths.join(', '),
        outcome: 'injected',
        summary: msg.source.summary,
        advisoriesThisTurn: state.advisories,
      })
    }
    return contextMessages
  }

  /** Entry for the tools/post-execute waterfall listener (does not call next()). */
  async function postTool(exec, result) {
    try {
      if (!config.enabled || !config.hooks.enabled) return []
      if (!exec?.agent) return []
      const state = stateFor(exec.agent)
      const next = state.chain.then(() => doPostTool(exec, result), () => doPostTool(exec, result))
      state.chain = next.then(() => undefined, () => undefined)
      return await next
    } catch (e) {
      log('error', 'hook.error', { hookEvent: 'post-tool', outcome: 'error', message: e?.message ?? String(e) })
      return []
    }
  }

  async function handleTurnStopping({ agent, turn, signal } = {}) {
    if (!config.enabled || !config.hooks.enabled) return
    if (!agent) return
    if (signal?.aborted) return
    const state = noteTurn(agent, turn)
    if (state.stopScanDone) return
    state.stopScanDone = true
    // Let post-tool hooks for this turn finish before the deep scan reads the project state.
    try { await state.chain } catch { /* chain itself never rejects */ }
    if (signal?.aborted) return
    if (!state.edited) return
    const { cwd, remote } = cwdForAgent(agent)
    if (remote || !cwd) return
    for (const adapter of adapters) {
      const spec = adapter.events['turn-stop']
      if (!spec?.enabled) continue
      if (!config.hooks.enabled || adapterConfig(adapter)?.enabled !== true) continue
      const eff = effective(adapter, cwd)
      if (!eff.ok) continue
      if (state.advisories >= maxAdvisories(adapter)) {
        statFor(adapter).suppressed++
        log('info', 'hook.skip', { sessionId: sessionIdFor(agent), adapter: adapter.id, hookEvent: 'turn-stop', outcome: 'suppressed-budget', turn })
        continue
      }
      const res = await runAdapter(adapter, spec, 'turn-stop', {
        agent,
        sessionId: sessionIdFor(agent),
        cwd,
        toolName: undefined,
        filePath: undefined,
        skill: eff.skill,
        signal,
      })
      if (signal?.aborted) return
      const merged = joinContexts(res.texts, adapter)
      if (!merged) continue
      const hash = hashText(merged)
      if (state.seen.has(hash)) {
        statFor(adapter).suppressed++
        log('info', 'hook.skip', { sessionId: sessionIdFor(agent), adapter: adapter.id, hookEvent: 'turn-stop', outcome: 'suppressed-dedupe', turn })
        continue
      }
      if (state.advisories >= maxAdvisories(adapter)) {
        statFor(adapter).suppressed++
        log('info', 'hook.skip', { sessionId: sessionIdFor(agent), adapter: adapter.id, hookEvent: 'turn-stop', outcome: 'suppressed-budget', turn })
        continue
      }
      state.seen.add(hash)
      state.advisories++
      const summary = `${adapter.id}: turn-end findings`
      try {
        agent.steer(makeContextMessage(merged, summary))
        statFor(adapter).injected++
        log('info', 'hook.stop', { sessionId: sessionIdFor(agent), adapter: adapter.id, hookEvent: 'turn-stop', outcome: 'injected', turn, advisoriesThisTurn: state.advisories, summary })
      } catch (e) {
        statFor(adapter).errors++
        log('error', 'hook.error', { sessionId: sessionIdFor(agent), adapter: adapter.id, hookEvent: 'turn-stop', outcome: 'steer-error', turn, message: e?.message ?? String(e) })
      }
    }
  }

  async function turnStopping(payload) {
    try { await handleTurnStopping(payload) } catch (e) {
      log('error', 'hook.error', { hookEvent: 'turn-stop', outcome: 'error', message: e?.message ?? String(e) })
    }
  }

  function claimed({ agent, turn } = {}) {
    if (!agent || typeof turn !== 'number') return
    const state = stateFor(agent)
    if (state.turn !== turn) resetTurn(state, turn)
  }

  /** Diagnostics view used by /skill-admin hooks|status|doctor. */
  function describe(cwd) {
    return adapters.map(adapter => {
      const eff = effective(adapter, cwd)
      const ac = adapterConfig(adapter)
      const rule = matchWorkspaceRule(cwd, config.workspaces, env)
      // Diagnostics should show the installed skill version even when the adapter is currently
      // gated off: effective() returns before resolving the skill in some of those branches.
      const resolved = eff.skill ?? registry.resolveForHook(adapter.skill, cwd)?.skill
      return {
        id: adapter.id,
        title: adapter.title,
        skill: adapter.skill,
        protocol: adapter.protocol,
        expectedVersion: adapter.upstream.version,
        actualVersion: resolved?.upstreamVersion ?? null,
        defaultEnabled: adapter.defaultEnabled,
        configEnabled: ac?.enabled === true,
        hooksEnabled: config.hooks.enabled,
        workspace: rule?.path ?? null,
        autoHooks: Array.isArray(rule?.autoHooks) ? [...rule.autoHooks] : [],
        selected: Array.isArray(rule?.autoHooks) && rule.autoHooks.includes(adapter.skill),
        events: Object.keys(adapter.events),
        effective: eff.ok,
        reason: eff.ok ? 'ok' : eff.reason,
        safety: adapter.safety,
        stats: statFor(adapter),
      }
    })
  }

  return {
    postTool,
    turnStopping,
    claimed,
    describe,
    stats: () => Object.fromEntries([...stats.entries()].map(([k, v]) => [k, { ...v }])),
    maxAdvisories,
    _stateFor: stateFor,
    _effective: effective,
  }
}
