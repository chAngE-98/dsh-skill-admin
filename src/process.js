/**
 * Bounded child-process runner for hook commands. No shell is used except the
 * unavoidable cmd.exe wrapper for .cmd/.bat launchers on Windows; arguments are
 * quoted individually. Output is capped, timeouts kill the process tree, and
 * cancellation is honored. The runner never rejects for spawn/exit errors.
 */
import { spawn } from 'node:child_process'

/** Windows cmd.exe /d /s /c wrapper for a .cmd/.bat argv. */
export function buildBatchInvocation(argv, env = process.env) {
  const parts = argv.map(arg => `"${String(arg).replace(/"/g, '""')}"`)
  const commandLine = `"${parts.join(' ')}"`
  return { command: env.ComSpec || env.COMSPEC || 'cmd.exe', args: ['/d', '/s', '/c', commandLine] }
}

function killTree(child, platform) {
  if (!child || typeof child.kill !== 'function') return
  if (platform === 'win32' && Number.isInteger(child.pid)) {
    // /T kills the cmd.exe wrapper and the actual engine child; /F forces it.
    try {
      const killer = spawn('taskkill.exe', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' })
      killer.on('error', () => { /* fall through to child.kill */ })
    } catch { /* fall through */ }
  }
  try { child.kill('SIGKILL') } catch { /* already gone */ }
}

/**
 * Run one command with a JSON/text stdin and capture bounded stdout/stderr.
 * @returns {Promise<{ok:boolean, exitCode:number|null, signal:string|null, timedOut:boolean, aborted:boolean,
 *   stdout:string, stderr:string, stdoutTruncated:boolean, stderrTruncated:boolean, durationMs:number, error?:string}>}
 */
export function runCommand({
  argv,
  cwd,
  env = process.env,
  input,
  timeoutMs = 15000,
  maxOutputBytes = 256 * 1024,
  signal,
  spawnImpl = spawn,
  platform = process.platform,
  killGraceMs = 3000,
}) {
  return new Promise(resolve => {
    const startedAt = Date.now()
    let settled = false
    let timedOut = false
    let aborted = false
    let child = null
    let timer = null
    let settleTimer = null
    const stdoutChunks = []
    const stderrChunks = []
    let stdoutBytes = 0
    let stderrBytes = 0
    let stdoutTruncated = false
    let stderrTruncated = false
    let spawnError = null

    function finish(exitCode, exitSignal) {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      if (settleTimer) clearTimeout(settleTimer)
      if (signal && onAbort) signal.removeEventListener('abort', onAbort)
      resolve({
        ok: exitCode === 0 && !timedOut && !aborted && !spawnError,
        exitCode: exitCode === undefined ? null : exitCode,
        signal: exitSignal ?? null,
        timedOut,
        aborted,
        stdout: Buffer.concat(stdoutChunks).toString('utf8'),
        stderr: Buffer.concat(stderrChunks).toString('utf8'),
        stdoutTruncated,
        stderrTruncated,
        durationMs: Date.now() - startedAt,
        error: spawnError ? spawnError.message : undefined,
      })
    }

    function onAbort() {
      if (settled) return
      aborted = true
      try { child?.stdin?.destroy() } catch { /* ignore */ }
      killTree(child, platform)
      if (settleTimer) clearTimeout(settleTimer)
      settleTimer = setTimeout(() => finish(null, null), killGraceMs)
      if (typeof settleTimer.unref === 'function') settleTimer.unref()
    }

    try {
      if (!Array.isArray(argv) || argv.length === 0 || argv.some(a => typeof a !== 'string' || a.length === 0)) {
        throw new Error('argv must be a non-empty array of strings')
      }
      let command = argv[0]
      let args = argv.slice(1)
      let batchWrapped = false
      if (platform === 'win32' && /\.(cmd|bat)$/i.test(command)) {
        const wrapped = buildBatchInvocation(argv, env)
        command = wrapped.command
        args = wrapped.args
        batchWrapped = true
      }
      child = spawnImpl(command, args, {
        cwd,
        env,
        shell: false,
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe'],
        // cmd.exe needs the already-quoted command line verbatim; Node's own quoting
        // would escape the embedded quotes and break the batch invocation.
        ...(batchWrapped ? { windowsVerbatimArguments: true } : {}),
      })
    } catch (e) {
      spawnError = e
      finish(null, null)
      return
    }

    const spawnFailed = message => {
      if (spawnError) return
      spawnError = new Error(message)
      finish(null, null)
    }
    child.on('error', e => spawnFailed(e.message))
    child.on('close', (code, sig) => finish(code, sig))

    const collect = (chunks, isStdout) => chunk => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      const used = isStdout ? stdoutBytes : stderrBytes
      const remaining = Math.max(0, maxOutputBytes - used)
      if (buf.length <= remaining) {
        chunks.push(buf)
        if (isStdout) stdoutBytes += buf.length; else stderrBytes += buf.length
        return
      }
      if (isStdout) stdoutTruncated = true; else stderrTruncated = true
      if (remaining > 0) {
        chunks.push(buf.subarray(0, remaining))
        if (isStdout) stdoutBytes += remaining; else stderrBytes += remaining
      }
    }
    child.stdout?.on('data', collect(stdoutChunks, true))
    child.stderr?.on('data', collect(stderrChunks, false))
    child.stdin?.on('error', () => { /* child exited before consuming stdin */ })

    if (signal) {
      if (signal.aborted) { onAbort() }
      else signal.addEventListener('abort', onAbort, { once: true })
    }

    try {
      if (input === undefined || input === null) child.stdin?.end()
      else child.stdin?.end(String(input), 'utf8')
    } catch { /* stdin may already be closed */ }

    if (!settled) {
      timer = setTimeout(() => {
        if (settled) return
        timedOut = true
        try { child?.stdin?.destroy() } catch { /* ignore */ }
        killTree(child, platform)
        settleTimer = setTimeout(() => finish(null, null), killGraceMs)
        if (typeof settleTimer.unref === 'function') settleTimer.unref()
      }, Math.max(1, timeoutMs))
      if (typeof timer.unref === 'function') timer.unref()
    }
  })
}
