/**
 * Declarative adapter manifests. Each manifest binds one skill + upstream
 * version to commands and protocols for hook events. No code is interpreted
 * from manifests: only validated strings, arrays, and documented fields.
 */
import fs from 'node:fs'
import path from 'node:path'

const EVENT_NAMES = ['post-tool', 'turn-stop']
const ID_RE = /^[a-z0-9][a-z0-9-]*$/

function isPlainObject(v) { return v !== null && typeof v === 'object' && !Array.isArray(v) }
function requireString(v, where) {
  if (typeof v !== 'string' || v.trim() === '') throw new Error(`${where} must be a non-empty string`)
  return v
}
function optionalStringArray(v, where) {
  if (v === undefined) return undefined
  if (!Array.isArray(v) || v.some(x => typeof x !== 'string')) throw new Error(`${where} must be an array of strings`)
  return [...v]
}
function requireArgv(v, where) {
  if (!Array.isArray(v) || v.length === 0 || v.some(x => typeof x !== 'string' || x === '')) throw new Error(`${where} must be a non-empty array of non-empty strings`)
  return [...v]
}

/** Validate and normalize one adapter manifest object; throws on invalid input. */
export function validateManifest(raw, file = '<memory>') {
  const fail = msg => { throw new Error(`${file}: ${msg}`) }
  if (!isPlainObject(raw)) fail('manifest must be a JSON object')
  const id = requireString(raw.id, 'id')
  if (!ID_RE.test(id)) fail('id must be lowercase kebab-case')
  const skill = requireString(raw.skill, 'skill')
  const protocol = raw.protocol === undefined ? 'unknown' : requireString(raw.protocol, 'protocol')
  if (!isPlainObject(raw.upstream) || typeof raw.upstream.version !== 'string' || raw.upstream.version.trim() === '') fail('upstream.version is required')
  const versionFields = raw.upstream.versionFields === undefined
    ? ['version', 'metadata.version']
    : optionalStringArray(raw.upstream.versionFields, 'upstream.versionFields')
  if (!isPlainObject(raw.events)) fail('events object is required')

  const events = {}
  for (const name of EVENT_NAMES) {
    const spec = raw.events[name]
    if (spec === undefined) continue
    if (!isPlainObject(spec)) fail(`events["${name}"] must be an object`)
    const enabled = spec.enabled === undefined ? true : spec.enabled
    if (typeof enabled !== 'boolean') fail(`events["${name}"].enabled must be a boolean`)
    if (!isPlainObject(spec.command)) fail(`events["${name}"].command must be an object with windows/posix argv arrays`)
    const command = {}
    if (spec.command.windows !== undefined) command.windows = requireArgv(spec.command.windows, `events["${name}"].command.windows`)
    if (spec.command.posix !== undefined) command.posix = requireArgv(spec.command.posix, `events["${name}"].command.posix`)
    if (spec.command.default !== undefined) command.default = requireArgv(spec.command.default, `events["${name}"].command.default`)
    if (!command.windows && !command.posix && !command.default) fail(`events["${name}"].command needs windows, posix, or default`)
    const outRaw = spec.output === undefined ? {} : spec.output
    if (!isPlainObject(outRaw)) fail(`events["${name}"].output must be an object`)
    const format = outRaw.format === undefined ? 'json' : outRaw.format
    if (format !== 'json' && format !== 'text') fail(`events["${name}"].output.format must be "json" or "text"`)
    const contextPaths = outRaw.contextPaths === undefined
      ? ['hookSpecificOutput.additionalContext']
      : optionalStringArray(outRaw.contextPaths, `events["${name}"].output.contextPaths`)
    const ignorePatterns = optionalStringArray(outRaw.ignorePatterns, `events["${name}"].output.ignorePatterns`) ?? []
    const timeoutMs = spec.timeoutMs
    if (timeoutMs !== undefined && (typeof timeoutMs !== 'number' || !Number.isFinite(timeoutMs) || timeoutMs < 100)) fail(`events["${name}"].timeoutMs must be a number >= 100`)
    events[name] = {
      enabled,
      tools: optionalStringArray(spec.tools, `events["${name}"].tools`) ?? [],
      command,
      stdin: isPlainObject(spec.stdin) ? { protocol: typeof spec.stdin.protocol === 'string' ? spec.stdin.protocol : 'generic' } : { protocol: 'generic' },
      output: { format, contextPaths, ignorePatterns },
      timeoutMs,
    }
  }
  if (Object.keys(events).length === 0) fail('manifest must declare at least one of post-tool / turn-stop')

  const defaultEnabled = raw.defaultEnabled === true
  const loopGuard = isPlainObject(raw.loopGuard) ? {
    maxAdvisoriesPerTurn: Number.isInteger(raw.loopGuard.maxAdvisoriesPerTurn) && raw.loopGuard.maxAdvisoriesPerTurn >= 1 ? raw.loopGuard.maxAdvisoriesPerTurn : undefined,
    maxContextChars: Number.isInteger(raw.loopGuard.maxContextChars) && raw.loopGuard.maxContextChars >= 200 ? raw.loopGuard.maxContextChars : undefined,
  } : {}

  return {
    id,
    title: typeof raw.title === 'string' ? raw.title : id,
    skill,
    protocol,
    upstream: { version: raw.upstream.version.trim(), versionFields },
    defaultEnabled,
    safety: isPlainObject(raw.safety) ? { ...raw.safety } : {},
    loopGuard,
    events,
    sourceFile: file,
  }
}

/** Load every *.json manifest in a directory; invalid manifests are reported, not thrown. */
export function loadAdapters(dir, { fsImpl = fs } = {}) {
  const adapters = []
  const errors = []
  let files = []
  try { files = fsImpl.readdirSync(dir).filter(f => f.toLowerCase().endsWith('.json')).sort() }
  catch (e) { return { adapters, errors: [{ path: dir, message: `cannot read adapters directory: ${e.message}` }] } }
  const seen = new Set()
  for (const f of files) {
    const p = path.join(dir, f)
    try {
      const parsed = validateManifest(JSON.parse(fsImpl.readFileSync(p, 'utf8')), p)
      if (seen.has(parsed.id)) throw new Error(`duplicate adapter id "${parsed.id}"`)
      seen.add(parsed.id)
      adapters.push(parsed)
    } catch (e) {
      errors.push({ path: p, message: e.message })
    }
  }
  return { adapters, errors }
}

/** Pick the argv array for the current platform from one event's command map. */
export function argvForEvent(adapter, eventName, platform = process.platform) {
  const spec = adapter.events[eventName]
  if (!spec) return undefined
  const cmd = spec.command
  if (platform === 'win32') return cmd.windows ?? cmd.default ?? cmd.posix
  return cmd.posix ?? cmd.default ?? cmd.windows
}

/** Replace the runtime placeholders used in adapter argv entries. */
export function substituteArgv(argv, vars) {
  return argv.map(arg => arg
    .replaceAll('{skillDir}', vars.skillDir ?? '')
    .replaceAll('{skillPath}', vars.skillPath ?? '')
    .replaceAll('{workspace}', vars.workspace ?? ''))
}

export function getByPath(value, pathExpr) {
  let cur = value
  for (const key of String(pathExpr).split('.')) {
    if (cur === null || cur === undefined || typeof cur !== 'object' || !(key in cur)) return undefined
    cur = cur[key]
  }
  return cur
}

/**
 * Extract model-context strings from an adapter's stdout according to its
 * output spec. Returns { texts, empty } and records ignore-pattern filtering.
 */
export function extractContextTexts(outputSpec, stdout) {
  const text = String(stdout ?? '').trim()
  if (text === '') return { texts: [], empty: true, ignored: 0 }
  let texts = []
  if (outputSpec.format === 'text') {
    texts = [text]
  } else {
    let parsed
    try { parsed = JSON.parse(text) } catch { throw new Error('hook stdout is not valid JSON') }
    const paths = outputSpec.contextPaths?.length ? outputSpec.contextPaths : ['hookSpecificOutput.additionalContext']
    for (const p of paths) {
      const value = getByPath(parsed, p)
      if (typeof value === 'string' && value.trim() !== '') texts.push(value.trim())
      else if (Array.isArray(value)) {
        for (const item of value) if (typeof item === 'string' && item.trim() !== '') texts.push(item.trim())
      }
    }
  }
  const ignore = outputSpec.ignorePatterns ?? []
  let ignored = 0
  if (ignore.length > 0) {
    const before = texts.length
    texts = texts.filter(t => !ignore.some(pattern => pattern.length > 0 && t.includes(pattern)))
    ignored = before - texts.length
  }
  return { texts, empty: texts.length === 0, ignored }
}
