/**
 * Configuration defaults, path expansion, and strict normalization for Skill Admin.
 * The exported Config schema (schemastery) lives in index.js; this module is pure
 * Node and is also used directly by tests and by the command diagnostics.
 */
import os from 'node:os'
import path from 'node:path'
import { isSafeRelativePath } from './path-safety.js'

export class ConfigError extends Error {
  constructor(message) {
    super(message)
    this.name = 'ConfigError'
  }
}

export const DEFAULT_SOURCE = Object.freeze({
  id: 'user',
  path: '~/.dsh/skills',
  source: 'user-dsh',
  rank: 350,
})

export const DEFAULT_HOOKS = Object.freeze({
  enabled: false,
  timeoutMs: 15000,
  maxAdvisoriesPerTurn: 3,
  maxContextChars: 6000,
  logDir: '~/.dsh/skill-admin/logs',
  adapters: {},
})

/** Top-level config fields declared `.volatile()` in the schemastery schema. */
export const VOLATILE_FIELDS = Object.freeze(['sources', 'workspaces', 'hooks', 'upstreams'])

export const UPSTREAM_KINDS = Object.freeze(['github', 'skills-sh', 'clawhub'])
const UPSTREAM_META_FIELDS = Object.freeze(['version', 'refSha', 'fingerprint', 'localDigest', 'updatedAt'])
const GITHUB_OWNER_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/
const GITHUB_REPO_RE = /^[A-Za-z0-9._-]{1,100}$/
const GITHUB_REF_RE = /^[A-Za-z0-9._/-]{1,100}$/
const SUBDIR_SEGMENT_RE = /^[A-Za-z0-9._-]+$/
const SKILL_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/
const CLAWHUB_SLUG_RE = /^[a-z0-9][a-z0-9-_]{0,99}$/
const CLAWHUB_OWNER_RE = /^[A-Za-z0-9._-]{1,100}$/
const UPSTREAM_SKILL_NAME_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

function validateSubdir(value, where) {
  if (value === undefined || value === '') return ''
  if (typeof value !== 'string') throw new ConfigError(`${where} must be a string`)
  if (!isSafeRelativePath(value)) {
    throw new ConfigError(`${where} must be a safe POSIX relative path (no traversal, Windows-illegal/reserved segments, trailing dots or spaces)`)
  }
  for (const segment of value.split('/')) {
    if (!SUBDIR_SEGMENT_RE.test(segment)) {
      throw new ConfigError(`${where} contains an invalid path segment: ${JSON.stringify(segment)}`)
    }
  }
  return value
}

function validateRepository(value, where, field = 'repo') {
  if (typeof value !== 'string' || !GITHUB_REPO_RE.test(value) || value === '.' || value === '..') {
    throw new ConfigError(`${where}.${field} is invalid`)
  }
  return value
}

function validateUpstreamSourceField(value, field, re, where) {
  if (typeof value !== 'string' || !re.test(value)) throw new ConfigError(`${where}.${field} is invalid`)
  return value
}

/**
 * Validate and normalize one upstream entry. Unknown fields and invalid kind
 * specific source fields are rejected; metadata fields are optional strings
 * (version may also be null). Throws ConfigError.
 */
export function normalizeUpstream(raw, where = 'upstream') {
  if (!isPlainObject(raw)) throw new ConfigError(`${where} must be an object`)
  const kind = raw.kind
  if (typeof kind !== 'string' || !UPSTREAM_KINDS.includes(kind)) {
    throw new ConfigError(`${where}.kind must be one of ${UPSTREAM_KINDS.join(', ')}`)
  }
  const allowed = new Set(['kind', ...UPSTREAM_META_FIELDS])
  const out = { kind }
  if (kind === 'github') {
    for (const key of ['owner', 'repo', 'ref', 'subdir']) allowed.add(key)
  } else if (kind === 'skills-sh') {
    for (const key of ['source', 'skillId']) allowed.add(key)
  } else {
    for (const key of ['slug', 'owner']) allowed.add(key)
  }
  for (const key of Object.keys(raw)) {
    if (!allowed.has(key)) throw new ConfigError(`${where}.${key} is not allowed for kind "${kind}"`)
  }

  if (kind === 'github') {
    out.owner = validateUpstreamSourceField(raw.owner, 'owner', GITHUB_OWNER_RE, where)
    out.repo = validateRepository(raw.repo, where)
    if (raw.ref === undefined || raw.ref === '') out.ref = ''
    else if (typeof raw.ref !== 'string' || !GITHUB_REF_RE.test(raw.ref)) throw new ConfigError(`${where}.ref is invalid`)
    else out.ref = raw.ref
    out.subdir = validateSubdir(raw.subdir, `${where}.subdir`)
  } else if (kind === 'skills-sh') {
    if (typeof raw.source !== 'string') throw new ConfigError(`${where}.source must be "owner/repo"`)
    const parts = raw.source.split('/')
    if (parts.length !== 2 || !GITHUB_OWNER_RE.test(parts[0]) || parts[1] === '.' || parts[1] === '..' || !GITHUB_REPO_RE.test(parts[1])) {
      throw new ConfigError(`${where}.source must be "owner/repo" with valid GitHub owner/repo names`)
    }
    out.source = raw.source
    out.skillId = validateUpstreamSourceField(raw.skillId, 'skillId', SKILL_ID_RE, where)
  } else {
    out.slug = validateUpstreamSourceField(raw.slug, 'slug', CLAWHUB_SLUG_RE, where)
    if (raw.owner !== undefined && raw.owner !== '') {
      out.owner = validateUpstreamSourceField(raw.owner, 'owner', CLAWHUB_OWNER_RE, where)
    }
  }

  for (const key of UPSTREAM_META_FIELDS) {
    if (raw[key] === undefined) continue
    if (key === 'version' && raw[key] === null) { out.version = null; continue }
    if (typeof raw[key] !== 'string') {
      throw new ConfigError(`${where}.${key} must be a string${key === 'version' ? ' or null' : ''}`)
    }
    out[key] = raw[key]
  }
  return out
}

/** Validate and normalize the top-level upstreams map (keyed by skill name). */
export function normalizeUpstreams(raw) {
  if (raw === undefined) return {}
  if (!isPlainObject(raw)) throw new ConfigError('upstreams must be an object keyed by skill name')
  const out = {}
  for (const [name, value] of Object.entries(raw)) {
    if (!UPSTREAM_SKILL_NAME_RE.test(name)) throw new ConfigError(`upstreams key "${name}" must be a kebab-case skill name`)
    out[name] = normalizeUpstream(value, `upstreams.${name}`)
  }
  return out
}

/** Read a volatile config reference (`.get()`) or return a plain value unchanged. */
export function readConfigValue(value) {
  return value !== null && typeof value === 'object' && typeof value.get === 'function' ? value.get() : value
}

const LIVE_CONFIG = Symbol('skill-admin.live-config')

/**
 * Snapshot a live (or raw) config through normalizeConfig. Volatile fields may be
 * schemastery refs carrying `.get()`; plain values pass through.
 */
export function readLiveConfig(source) {
  if (source !== null && typeof source === 'object' && source[LIVE_CONFIG] === true) {
    const raw = {}
    for (const key of Object.keys(source)) raw[key] = source[key]
    return normalizeConfig(raw)
  }
  if (source !== null && typeof source === 'object' && !Array.isArray(source)) {
    const raw = {}
    for (const key of Object.keys(source)) raw[key] = readConfigValue(source[key])
    return normalizeConfig(raw)
  }
  return normalizeConfig(source)
}

/**
 * Build the live config proxy used by the registry, hook runtime, command and
 * manager. Every property read resolves the volatile refs' latest values and
 * normalizes the config, so configEditor writes take effect without a restart.
 */
export function createLiveConfig(source) {
  if (source !== null && typeof source === 'object' && source[LIVE_CONFIG] === true) return source
  const read = () => {
    if (source === null || source === undefined) return normalizeConfig({})
    if (typeof source !== 'object' || Array.isArray(source)) return normalizeConfig(source)
    const raw = {}
    for (const key of Object.keys(source)) {
      const value = source[key]
      raw[key] = VOLATILE_FIELDS.includes(key) || (value !== null && typeof value === 'object' && typeof value.get === 'function')
        ? readConfigValue(value)
        : value
    }
    return normalizeConfig(raw)
  }
  return new Proxy({}, {
    get(_target, prop) {
      if (prop === LIVE_CONFIG) return true
      if (typeof prop !== 'string') return undefined
      return read()[prop]
    },
    has(_target, prop) {
      return typeof prop === 'string' ? prop in read() : false
    },
    ownKeys() {
      return Reflect.ownKeys(read())
    },
    getOwnPropertyDescriptor(_target, prop) {
      const cfg = read()
      if (typeof prop !== 'string' || !(prop in cfg)) return undefined
      return { value: cfg[prop], enumerable: true, configurable: true, writable: false }
    },
  })
}

/** Expand a configured path with ~, %VAR% and $VAR / ${VAR}. Missing variables are left literal. */
export function expandPath(value, env = process.env, home = os.homedir()) {
  if (typeof value !== 'string') return value
  let out = value
  if (out === '~') out = home
  else if (out.startsWith('~/') || out.startsWith('~\\')) out = path.join(home, out.slice(2))
  out = out.replace(/%([A-Za-z_][A-Za-z0-9_]*)%/g, (m, key) => (env[key] ?? m))
  out = out.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}|\$([A-Za-z_][A-Za-z0-9_]*)/g, (m, braced, bare) => (env[braced ?? bare] ?? m))
  return out
}

/** Absolute, normalized path for filesystem use (expands ~ and variables). */
export function resolvePath(value, env = process.env, home = os.homedir()) {
  return path.resolve(expandPath(value, env, home))
}

/** Comparison key for workspace containment: absolute, normalized and case-folded on Windows. */
export function matchKey(value, env = process.env, home = os.homedir()) {
  let out = path.resolve(expandPath(value, env, home))
  while (out.length > 1 && (out.endsWith(path.sep) || out.endsWith('/'))) out = out.slice(0, -1)
  return process.platform === 'win32' ? out.toLowerCase() : out
}

/** True when `child` equals `parent` or is nested inside it. */
export function isInsidePath(child, parent, env = process.env, home = os.homedir()) {
  const c = matchKey(child, env, home)
  const p = matchKey(parent, env, home)
  if (c === p) return true
  const sep = path.sep
  const prefix = p.endsWith(sep) ? p : p + sep
  return c.startsWith(prefix)
}

/** Longest workspace rule containing cwd, or undefined. */
export function matchWorkspaceRule(cwd, workspaces, env = process.env, home = os.homedir()) {
  if (typeof cwd !== 'string' || cwd.length === 0) return undefined
  let best
  let bestLen = -1
  for (const rule of workspaces ?? []) {
    if (!rule || typeof rule.path !== 'string') continue
    if (isInsidePath(cwd, rule.path, env, home)) {
      const len = matchKey(rule.path, env, home).length
      if (len > bestLen) { best = rule; bestLen = len }
    }
  }
  return best
}

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v)
}
function assertBoolean(value, where) {
  if (typeof value !== 'boolean') throw new ConfigError(`${where} must be a boolean (got ${JSON.stringify(value)})`)
  return value
}
function stringList(value, where, { allowEmpty = true } = {}) {
  if (!Array.isArray(value) || value.some(v => typeof v !== 'string')) throw new ConfigError(`${where} must be an array of strings`)
  if (!allowEmpty && value.length === 0) throw new ConfigError(`${where} must not be empty`)
  return [...value]
}
function skillSelector(value, where) {
  if (value === '*') return '*'
  if (Array.isArray(value) && value.every(v => typeof v === 'string')) return [...value]
  throw new ConfigError(`${where} must be '*' or an array of skill names`)
}

/** Normalize raw (possibly partial) config into the documented shape; throws ConfigError on invalid input. */
export function normalizeConfig(raw) {
  if (raw !== undefined && raw !== null && !isPlainObject(raw)) throw new ConfigError('config must be an object')
  const input = raw ?? {}

  const enabled = input.enabled === undefined ? true : assertBoolean(input.enabled, 'enabled')
  const providerName = input.providerName === undefined ? 'skill-admin' : input.providerName
  if (typeof providerName !== 'string' || !/^[a-z0-9][a-z0-9-]*$/.test(providerName)) throw new ConfigError('providerName must be a lowercase kebab identifier')
  if (providerName === 'runtime') throw new ConfigError('providerName "runtime" is reserved by DSH')

  let sourcesInput = input.sources
  if (sourcesInput === undefined) sourcesInput = [DEFAULT_SOURCE]
  if (!Array.isArray(sourcesInput)) throw new ConfigError('sources must be an array')
  const sources = []
  const sourceIds = new Set()
  for (const [i, s] of sourcesInput.entries()) {
    if (!isPlainObject(s)) throw new ConfigError(`sources[${i}] must be an object`)
    if (typeof s.id !== 'string' || s.id.trim() === '') throw new ConfigError(`sources[${i}].id must be a non-empty string`)
    if (sourceIds.has(s.id)) throw new ConfigError(`sources[${i}].id "${s.id}" is duplicated`)
    sourceIds.add(s.id)
    if (typeof s.path !== 'string' || s.path.trim() === '') throw new ConfigError(`sources[${i}].path must be a non-empty string`)
    const source = s.source === undefined ? 'user-dsh' : s.source
    if (typeof source !== 'string' || source.trim() === '') throw new ConfigError(`sources[${i}].source must be a non-empty string`)
    const rank = s.rank === undefined ? DEFAULT_SOURCE.rank : s.rank
    if (typeof rank !== 'number' || !Number.isFinite(rank)) throw new ConfigError(`sources[${i}].rank must be a finite number`)
    sources.push({ id: s.id, path: s.path, source, rank })
  }

  const pIn = input.policy === undefined ? {} : input.policy
  if (!isPlainObject(pIn)) throw new ConfigError('policy must be an object')
  const overrides = {}
  if (pIn.overrides !== undefined) {
    if (!isPlainObject(pIn.overrides)) throw new ConfigError('policy.overrides must be an object')
    for (const [name, o] of Object.entries(pIn.overrides)) {
      if (!isPlainObject(o)) throw new ConfigError(`policy.overrides.${name} must be an object`)
      const entry = {}
      if (o.modelInvocable !== undefined) entry.modelInvocable = assertBoolean(o.modelInvocable, `policy.overrides.${name}.modelInvocable`)
      if (o.userInvocable !== undefined) entry.userInvocable = assertBoolean(o.userInvocable, `policy.overrides.${name}.userInvocable`)
      overrides[name] = entry
    }
  }
  const policy = {
    modelInvocable: pIn.modelInvocable === undefined ? false : assertBoolean(pIn.modelInvocable, 'policy.modelInvocable'),
    userInvocable: pIn.userInvocable === undefined ? true : assertBoolean(pIn.userInvocable, 'policy.userInvocable'),
    overrides,
  }

  let workspacesInput = input.workspaces
  if (workspacesInput === undefined) workspacesInput = []
  if (!Array.isArray(workspacesInput)) throw new ConfigError('workspaces must be an array')
  const workspaces = workspacesInput.map((w, i) => {
    if (!isPlainObject(w)) throw new ConfigError(`workspaces[${i}] must be an object`)
    if (typeof w.path !== 'string' || w.path.trim() === '') throw new ConfigError(`workspaces[${i}].path must be a non-empty string`)
    if (w.skills === undefined) throw new ConfigError(`workspaces[${i}].skills is required ('*' or an array of skill names)`)
    const autoHooksRaw = w.autoHooks === undefined ? [] : stringList(w.autoHooks, `workspaces[${i}].autoHooks`)
    const autoHooks = [...new Set(autoHooksRaw)]
    return { path: w.path, skills: skillSelector(w.skills, `workspaces[${i}].skills`), autoHooks }
  })

  const defaultSkills = input.defaultSkills === undefined ? [] : skillSelector(input.defaultSkills, 'defaultSkills')

  const hIn = input.hooks === undefined ? {} : input.hooks
  if (!isPlainObject(hIn)) throw new ConfigError('hooks must be an object')
  const hooks = {
    enabled: hIn.enabled === undefined ? false : assertBoolean(hIn.enabled, 'hooks.enabled'),
    timeoutMs: hIn.timeoutMs === undefined ? DEFAULT_HOOKS.timeoutMs : hIn.timeoutMs,
    maxAdvisoriesPerTurn: hIn.maxAdvisoriesPerTurn === undefined ? DEFAULT_HOOKS.maxAdvisoriesPerTurn : hIn.maxAdvisoriesPerTurn,
    maxContextChars: hIn.maxContextChars === undefined ? DEFAULT_HOOKS.maxContextChars : hIn.maxContextChars,
    logDir: hIn.logDir === undefined ? DEFAULT_HOOKS.logDir : hIn.logDir,
    adapters: {},
  }
  if (typeof hooks.timeoutMs !== 'number' || !Number.isFinite(hooks.timeoutMs) || hooks.timeoutMs < 100) throw new ConfigError('hooks.timeoutMs must be a number >= 100')
  if (!Number.isInteger(hooks.maxAdvisoriesPerTurn) || hooks.maxAdvisoriesPerTurn < 1 || hooks.maxAdvisoriesPerTurn > 20) throw new ConfigError('hooks.maxAdvisoriesPerTurn must be an integer between 1 and 20')
  if (!Number.isInteger(hooks.maxContextChars) || hooks.maxContextChars < 200 || hooks.maxContextChars > 100000) throw new ConfigError('hooks.maxContextChars must be an integer between 200 and 100000')
  if (typeof hooks.logDir !== 'string' || hooks.logDir.trim() === '') throw new ConfigError('hooks.logDir must be a non-empty string')
  if (hIn.adapters !== undefined) {
    if (!isPlainObject(hIn.adapters)) throw new ConfigError('hooks.adapters must be an object')
    for (const [id, a] of Object.entries(hIn.adapters)) {
      if (!isPlainObject(a)) throw new ConfigError(`hooks.adapters.${id} must be an object`)
      hooks.adapters[id] = {
        enabled: a.enabled === undefined ? false : assertBoolean(a.enabled, `hooks.adapters.${id}.enabled`),
      }
    }
  }

  const upstreams = normalizeUpstreams(input.upstreams)

  return { enabled, providerName, sources, policy, workspaces, defaultSkills, hooks, upstreams }
}

/** The effective invocation policy for one skill name. */
export function policyFor(name, config) {
  const base = config.policy
  const o = base.overrides?.[name] ?? {}
  return {
    modelInvocable: o.modelInvocable === undefined ? base.modelInvocable : o.modelInvocable,
    userInvocable: o.userInvocable === undefined ? base.userInvocable : o.userInvocable,
  }
}
