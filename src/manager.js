/**
 * Skill Admin Manager (v3): aggregates panel state, validates and persists
 * skill/hook/source/install/delete and upstream actions through DSH's
 * configEditor, derives hook switches with emergency-stop/arming semantics, and
 * performs source-root-confined install, reversible delete, and transactional
 * upstream updates.
 *
 * All write actions run through one promise queue. Validation failures never
 * touch the configuration or the filesystem.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  expandPath,
  isInsidePath,
  matchKey,
  matchWorkspaceRule,
  normalizeUpstream,
  readLiveConfig,
  resolvePath,
} from './config.js'
import { scanSources } from './registry.js'
import { KEBAB_RE, parseSkillFile } from './frontmatter.js'
import {
  UpstreamError,
  createUpstreamService,
  gitBlobSha1,
  isSafeRelativePath,
  localContentDigest,
  localContentFingerprint,
  sha256Hex,
} from './upstreams.js'
import { PACKAGE_VERSION } from './version.js'

export const INSTALL_LIMITS = Object.freeze({
  maxFiles: 20000,
  maxBytes: 128 * 1024 * 1024,
})

const TRASH_PARTS = ['.dsh', 'skill-admin', 'trash']
const RETRYABLE_RENAME_CODES = new Set(['EPERM', 'EACCES', 'EBUSY'])
const RETRYABLE_CLEANUP_CODES = new Set(['EPERM', 'EACCES', 'EBUSY', 'ENOTEMPTY'])
const DEFAULT_RENAME_RETRIES = 5
const DEFAULT_RENAME_RETRY_DELAY_MS = 200

const ERROR_STATUS = Object.freeze({
  'invalid-request': 400,
  'unknown-action': 400,
  'skill-not-found': 404,
  'skill-not-enabled': 409,
  'adapter-not-found': 404,
  'workspace-required': 400,
  'source-not-found': 404,
  'source-exists': 409,
  'source-duplicate': 409,
  'source-invalid': 400,
  'protected-source': 409,
  'config-unavailable': 503,
  'already-exists': 409,
  'install-invalid': 400,
  'protected-path': 400,
  'write-failed': 500,
  'upstream-invalid': 400,
  'upstream-missing': 409,
  'upstream-not-found': 404,
  'upstream-unsupported': 422,
  'upstream-rate-limited': 429,
  'upstream-unreachable': 502,
  'snapshot-invalid': 422,
  'update-unavailable': 409,
})

export class ManagerError extends Error {
  constructor(code, message, status) {
    super(message ?? code)
    this.name = 'ManagerError'
    this.code = code
    this.status = typeof status === 'number' ? status : (ERROR_STATUS[code] ?? 400)
  }
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function logSafe(logger, level, event, fields) {
  try { logger?.log?.(level, event, fields) } catch { /* logging must not break an action */ }
}

function requireParamString(value, field, code = 'invalid-request') {
  if (typeof value !== 'string' || value.trim() === '') throw new ManagerError(code, `${field} must be a non-empty string`)
  return value.trim()
}

function cloneWorkspaces(workspaces) {
  return (workspaces ?? []).map(w => ({
    path: w.path,
    skills: w.skills === '*' ? '*' : [...(w.skills ?? [])],
    autoHooks: [...(w.autoHooks ?? [])],
  }))
}

/**
 * Derive hooks.enabled and each known adapter's enabled flag from the union of
 * all workspace rules' autoHooks. `arming` is only passed by an explicit
 * `set-hook automatic:true`; ordinary writes keep an explicit emergency stop
 * (hooks.enabled:false or an adapter enabled:false) from being reopened while
 * preserving autoHooks as intent. Other hook fields and unknown adapter keys are
 * preserved.
 */
export function deriveHooks(currentHooks, workspaces, adapters = [], options = {}) {
  const arming = typeof options === 'boolean' ? options : options?.arming === true
  const base = isPlainObject(currentHooks) ? currentHooks : {}
  const autoSkills = new Set()
  for (const rule of workspaces ?? []) {
    for (const skill of rule?.autoHooks ?? []) autoSkills.add(skill)
  }
  const enabled = autoSkills.size > 0 && (arming || base.enabled === true)
  const adapterConfigs = { ...(isPlainObject(base.adapters) ? base.adapters : {}) }
  for (const adapter of adapters ?? []) {
    const existing = isPlainObject(adapterConfigs[adapter.id]) ? adapterConfigs[adapter.id] : {}
    adapterConfigs[adapter.id] = {
      ...existing,
      enabled: enabled && autoSkills.has(adapter.skill) && (arming || existing.enabled === true),
    }
  }
  return { ...base, enabled, adapters: adapterConfigs }
}

/**
 * Resolve the filesystem target a delete-skill call would move. Directory skills
 * target their directory; flat skills target their `.md` file. Throws
 * ManagerError('protected-path') when the target is outside the source root or is
 * the root itself.
 */
export function resolveDeleteTarget(skill, sourceRoot, { env = process.env, home = os.homedir() } = {}) {
  if (!isPlainObject(skill)) throw new ManagerError('skill-not-found', 'skill is missing')
  const rootKey = matchKey(sourceRoot, env, home)
  let target
  if (typeof skill.dirPath === 'string' && matchKey(skill.dirPath, env, home) !== rootKey) target = skill.dirPath
  else target = skill.filePath
  if (typeof target !== 'string' || target.trim() === '') throw new ManagerError('protected-path', 'skill target is invalid')
  if (matchKey(target, env, home) === rootKey) throw new ManagerError('protected-path', 'refusing to delete the source root itself')
  if (!isInsidePath(target, sourceRoot, env, home)) throw new ManagerError('protected-path', `skill target is outside its source root: ${target}`)
  return target
}

/**
 * Create the manager.
 * @param {object} options
 * @param {object} [options.ctx] DSH context (configEditor via ctx.get, fiber.entry)
 * @param {object} [options.config] live config proxy or normalized config
 * @param {() => object} [options.getConfig] callback returning the live config
 * @param {object} options.registry registry created by createRegistry
 * @param {object[]} [options.adapters] loaded adapter manifests
 * @param {object} [options.logger]
 * @param {object} [options.entry] explicit configEditor entry (defaults to ctx.fiber.entry at call time)
 * @param {object} [options.fsImpl] filesystem implementation
 * @param {string} [options.homeDir] home directory used for `~`, matchKey and trash
 * @param {() => Date} [options.now]
 * @param {object} [options.env]
 * @param {string} [options.version]
 * @param {string} [options.platform]
 * @param {number} [options.maxFiles]
 * @param {number} [options.maxBytes]
 * @param {Function} [options.fetchImpl] fetch implementation for upstream resolvers (injected by tests)
 * @param {number} [options.timeoutMs] per-request upstream timeout
 * @param {number} [options.renameRetries] retries for transient fs errors (rename + staging cleanup; default 5)
 * @param {number} [options.renameRetryDelayMs] delay between transient fs retries (default 200ms)
 */
export function createManager({
  ctx = null,
  config,
  getConfig,
  registry,
  adapters = [],
  logger,
  entry,
  fsImpl = fs,
  homeDir,
  now = () => new Date(),
  env = process.env,
  version = PACKAGE_VERSION,
  platform = process.platform,
  maxFiles = INSTALL_LIMITS.maxFiles,
  maxBytes = INSTALL_LIMITS.maxBytes,
  fetchImpl,
  timeoutMs,
  renameRetries = DEFAULT_RENAME_RETRIES,
  renameRetryDelayMs = DEFAULT_RENAME_RETRY_DELAY_MS,
} = {}) {
  if (!registry) throw new TypeError('createManager requires a registry')
  const home = homeDir ?? os.homedir()
  const resolve = value => resolvePath(value, env, home)
  const keyOf = value => matchKey(value, env, home)
  const configSource = getConfig ?? (() => config)
  const checkResults = new Map()
  const retryCount = Number.isInteger(renameRetries) && renameRetries >= 0 ? renameRetries : DEFAULT_RENAME_RETRIES
  const retryDelayMs = typeof renameRetryDelayMs === 'number' && Number.isFinite(renameRetryDelayMs) && renameRetryDelayMs >= 0
    ? renameRetryDelayMs
    : DEFAULT_RENAME_RETRY_DELAY_MS
  const upstreamService = createUpstreamService({
    fetchImpl,
    env,
    userAgent: `dsh-skill-admin/${version}`,
    ...(timeoutMs === undefined ? {} : { timeoutMs }),
  })

  function readConfig() {
    const source = typeof configSource === 'function' ? configSource() : configSource
    return readLiveConfig(source)
  }

  /**
   * Rename with short retries for transient Windows sharing violations
   * (EPERM / EACCES / EBUSY). Non-retryable errors and exhausted retries throw.
   */
  async function renameWithRetry(from, to) {
    let retries = 0
    for (;;) {
      try {
        fsImpl.renameSync(from, to)
        return
      } catch (e) {
        if (!RETRYABLE_RENAME_CODES.has(e?.code) || retries >= retryCount) throw e
        retries++
        if (retryDelayMs > 0) await new Promise(resolve => setTimeout(resolve, retryDelayMs))
      }
    }
  }

  function isoNow() {
    const value = typeof now === 'function' ? now() : now
    const date = value instanceof Date ? value : new Date(value)
    return date.toISOString()
  }

  function sourceFieldsOf(record) {
    const out = { kind: record.kind }
    if (record.kind === 'github') {
      out.owner = record.owner
      out.repo = record.repo
      out.ref = record.ref ?? ''
      out.subdir = record.subdir ?? ''
    } else if (record.kind === 'skills-sh') {
      out.source = record.source
      out.skillId = record.skillId
    } else {
      out.slug = record.slug
      if (record.owner) out.owner = record.owner
    }
    return out
  }

  /** State-facing upstream view: source fields plus baseline metadata, never hashes. */
  function publicUpstream(record) {
    if (!record) return null
    const out = sourceFieldsOf(record)
    if (record.version !== undefined) out.version = record.version
    if (typeof record.refSha === 'string' && record.refSha !== '') out.refSha = record.refSha
    if (typeof record.updatedAt === 'string' && record.updatedAt !== '') out.updatedAt = record.updatedAt
    return out
  }

  function publicCheckResult(result) {
    if (!result) return null
    const out = {
      status: result.status,
      checkedAt: result.checkedAt,
      currentVersion: result.currentVersion ?? null,
      latestVersion: result.latestVersion ?? null,
      latestRef: result.latestRef ?? null,
      currentRef: result.currentRef ?? null,
      localModified: result.localModified === true,
      adapterImpact: (result.adapterImpact ?? []).map(item => ({ ...item })),
    }
    if (result.message !== undefined) out.message = result.message
    return out
  }

  function resolvedSourceList(cfg) {
    return cfg.sources.map(s => ({ ...s, path: resolve(s.path) }))
  }

  function scanVisible(cfg) {
    const sources = resolvedSourceList(cfg)
    const scan = scanSources(sources, { fsImpl })
    return { scan, byName: scan.byName, sources }
  }

  function adapterImpactFor(name, latestVersion) {
    if (typeof latestVersion !== 'string' || latestVersion.trim() === '') return []
    const impact = []
    for (const adapter of adapters) {
      if (adapter.skill !== name) continue
      const expectedVersion = adapter.upstream?.version ?? null
      if (expectedVersion !== latestVersion) {
        impact.push({ adapterId: adapter.id, skill: adapter.skill, expectedVersion, latestVersion })
      }
    }
    return impact
  }

  function compareWithSnapshot(skill, record, snapshot) {
    const currentVersion = typeof skill.upstreamVersion === 'string' && skill.upstreamVersion !== '' ? skill.upstreamVersion : null
    const latestVersion = typeof snapshot.version === 'string' && snapshot.version !== '' ? snapshot.version : null
    const localDigest = localContentDigest(skill, { fsImpl })
    const localFingerprint = localContentFingerprint(skill, snapshot.hashMode, { fsImpl })
    const localModified = Boolean(record.localDigest) && record.localDigest !== localDigest
    const sameContent = typeof localFingerprint === 'string' && localFingerprint === snapshot.fingerprint
    const sameVersion = currentVersion === null || latestVersion === null ? true : currentVersion === latestVersion
    return {
      currentVersion,
      latestVersion,
      localDigest,
      localFingerprint,
      localModified,
      sameContent,
      sameVersion,
      status: sameContent && sameVersion ? 'up-to-date' : 'update-available',
    }
  }

  /**
   * The directory DSH's native user-dsh provider reads: $DSH_HOME/skills when
   * DSH_HOME is non-empty, otherwise <home>/.dsh/skills.
   */
  function nativeUserSkillsDir() {
    const dshHome = typeof env?.DSH_HOME === 'string' && env.DSH_HOME.trim() !== '' ? env.DSH_HOME : ''
    return dshHome !== '' ? path.join(dshHome, 'skills') : path.join(home, '.dsh', 'skills')
  }

  /** True when sourcePath resolves to the native user skills directory. */
  function isProtectedSource(sourcePath) {
    if (typeof sourcePath !== 'string' || sourcePath.trim() === '') return false
    return keyOf(resolve(sourcePath)) === keyOf(nativeUserSkillsDir())
  }

  // ---------------------------------------------------------------- state

  function getState() {
    const cfg = readConfig()
    const snap = registry.snapshot(undefined)
    const sourceById = new Map(cfg.sources.map(s => [s.id, s]))
    const skillByName = new Map((snap.skills ?? []).map(s => [s.name, s]))
    const upstreams = cfg.upstreams ?? {}
    return {
      plugin: { version, providerName: cfg.providerName, platform },
      config: {
        hooksEnabled: cfg.hooks.enabled === true,
        defaultSkills: cfg.defaultSkills === '*' ? '*' : [...cfg.defaultSkills],
        policy: { modelInvocable: cfg.policy.modelInvocable, userInvocable: cfg.policy.userInvocable },
      },
      skills: (snap.skills ?? []).map(s => {
        const out = {
          name: s.name,
          description: s.description,
          version: s.upstreamVersion ?? null,
          sourceId: s.sourceId,
          sourceLabel: s.sourceLabel ?? sourceById.get(s.sourceId)?.source ?? 'user-dsh',
          path: s.path,
          kind: s.kind ?? (path.basename(s.path).toLowerCase() === 'skill.md' ? 'directory' : 'file'),
          policy: { modelInvocable: s.policy.modelInvocable, userInvocable: s.policy.userInvocable },
          upstreamInvocation: { ...(s.upstreamInvocation ?? {}) },
          upstream: publicUpstream(upstreams[s.name]),
          update: publicCheckResult(checkResults.get(s.name)),
        }
        if (s.whenToUse !== undefined) out.whenToUse = s.whenToUse
        return out
      }),
      sources: (snap.sources ?? []).map(s => {
        const configured = sourceById.get(s.id)
        return {
          id: s.id,
          path: s.path,
          requestedPath: configured?.path ?? s.path,
          source: configured?.source ?? 'user-dsh',
          rank: configured?.rank ?? 350,
          protected: isProtectedSource(configured?.path ?? s.path),
          exists: s.exists === true,
          skillCount: s.skillCount ?? 0,
          shadowed: s.shadowed ?? 0,
          errors: [...(s.errors ?? [])],
          warnings: (s.warnings ?? []).map(w => ({ path: w.path, message: w.message })),
        }
      }),
      workspaces: cfg.workspaces.map(w => ({
        path: w.path,
        key: keyOf(w.path),
        skills: w.skills === '*' ? '*' : [...w.skills],
        autoHooks: [...(w.autoHooks ?? [])],
      })),
      adapters: adapters.map(a => {
        const resolved = skillByName.get(a.skill)
        return {
          id: a.id,
          skill: a.skill,
          title: a.title,
          expectedVersion: a.upstream?.version ?? null,
          actualVersion: resolved?.upstreamVersion ?? null,
          configEnabled: cfg.hooks.adapters?.[a.id]?.enabled === true,
          defaultEnabled: a.defaultEnabled === true,
        }
      }),
    }
  }

  // ------------------------------------------------------------ validation

  function assertWorkspacePath(workspacePath) {
    if (typeof workspacePath !== 'string' || workspacePath.trim() === '') {
      throw new ManagerError('workspace-required', 'workspacePath is required')
    }
    const raw = workspacePath.trim()
    const expanded = expandPath(raw, env, home)
    if (!path.isAbsolute(expanded) && !/^[A-Za-z]:[\\/]/.test(expanded)) {
      throw new ManagerError('invalid-request', 'workspacePath must be an absolute path or start with ~')
    }
    return raw
  }

  function findRuleIndex(workspaces, workspacePath) {
    const key = keyOf(workspacePath)
    return workspaces.findIndex(rule => rule && typeof rule.path === 'string' && keyOf(rule.path) === key)
  }

  /** Effective visibility for a workspace: null means all names, otherwise a Set. */
  function effectiveAllow(cfg, workspacePath) {
    const rule = matchWorkspaceRule(workspacePath, cfg.workspaces, env, home)
    const allow = rule ? rule.skills : cfg.defaultSkills
    if (allow === '*') return null
    return new Set(allow ?? [])
  }

  function effectiveRuleFor(cfg, workspacePath) {
    return matchWorkspaceRule(workspacePath, cfg.workspaces, env, home)
  }

  function materializedSkills(allNames, allow) {
    return allow === null ? [...allNames] : allNames.filter(name => allow.has(name))
  }

  /** autoHooks inherited from a rule, restricted to skills still present after materialization. */
  function materializedAutoHooks(rule, skills) {
    const visible = new Set(skills)
    return [...new Set((rule?.autoHooks ?? []).filter(name => visible.has(name)))]
  }

  // ------------------------------------------------------------ persistence

  async function persist(patch) {
    const editor = ctx?.get?.('configEditor')
    const currentEntry = entry ?? ctx?.fiber?.entry
    if (!editor || typeof editor.edit !== 'function' || currentEntry === undefined || currentEntry === null) {
      throw new ManagerError('config-unavailable', 'configuration editor is unavailable in this profile')
    }
    try {
      await editor.edit(currentEntry, current => ({ ...(isPlainObject(current) ? current : {}), ...patch }))
    } catch (e) {
      if (e instanceof ManagerError) throw e
      throw new ManagerError('write-failed', `failed to save configuration: ${e?.message ?? String(e)}`)
    }
  }

  // ------------------------------------------------------------- action plans

  function planSetSkill(cfg, params) {
    const skill = requireParamString(params.skill, 'skill')
    const workspacePath = assertWorkspacePath(params.workspacePath)
    if (typeof params.enabled !== 'boolean') throw new ManagerError('invalid-request', 'enabled must be a boolean')
    const enabled = params.enabled
    const snap = registry.snapshot(undefined)
    const allNames = [...new Set((snap.skills ?? []).map(s => s.name))]
    if (!allNames.includes(skill)) throw new ManagerError('skill-not-found', `skill "${skill}" is not available in any configured source`)
    const workspaces = cloneWorkspaces(cfg.workspaces)
    const idx = findRuleIndex(workspaces, workspacePath)

    if (idx !== -1) {
      const rule = workspaces[idx]
      const visibleNow = rule.skills === '*' || (Array.isArray(rule.skills) && rule.skills.includes(skill))
      const autoHas = Array.isArray(rule.autoHooks) && rule.autoHooks.includes(skill)
      const currentResult = {
        skill,
        workspacePath,
        enabled,
        skills: rule.skills === '*' ? '*' : [...rule.skills],
        autoHooks: [...rule.autoHooks],
      }
      // Materialize a '*' rule on any set-skill write; only an already-materialized
      // exact rule can be a no-op.
      if (rule.skills !== '*' && enabled && visibleNow) {
        return { workspaces, hooks: deriveHooks(cfg.hooks, workspaces, adapters), noop: true, result: currentResult }
      }
      if (rule.skills !== '*' && !enabled && !visibleNow && !autoHas) {
        return { workspaces, hooks: deriveHooks(cfg.hooks, workspaces, adapters), noop: true, result: currentResult }
      }
      let skills = rule.skills === '*' ? [...allNames] : [...rule.skills]
      if (enabled) {
        if (!skills.includes(skill)) skills.push(skill)
      } else {
        skills = skills.filter(name => name !== skill)
        rule.autoHooks = rule.autoHooks.filter(name => name !== skill)
      }
      rule.skills = skills
      // An empty exact rule is an explicit deny override and must be preserved.
      return {
        workspaces,
        hooks: deriveHooks(cfg.hooks, workspaces, adapters),
        result: { skill, workspacePath, enabled, skills: [...skills], autoHooks: [...rule.autoHooks] },
      }
    }

    // No exact rule: compare against inherited visibility (parent rule or defaultSkills).
    const allow = effectiveAllow(cfg, workspacePath)
    const visibleNow = allow === null || allow.has(skill)
    const effRule = effectiveRuleFor(cfg, workspacePath)
    const baseSkills = materializedSkills(allNames, allow)
    const baseAutoHooks = materializedAutoHooks(effRule, baseSkills)
    if (visibleNow === enabled) {
      return {
        workspaces,
        hooks: deriveHooks(cfg.hooks, workspaces, adapters),
        noop: true,
        result: {
          skill,
          workspacePath,
          enabled,
          skills: allow === null ? '*' : [...baseSkills],
          autoHooks: [...baseAutoHooks],
        },
      }
    }
    let skills = [...baseSkills]
    let autoHooks = [...baseAutoHooks]
    if (enabled) {
      if (!skills.includes(skill)) skills.push(skill)
    } else {
      skills = skills.filter(name => name !== skill)
      autoHooks = autoHooks.filter(name => name !== skill)
    }
    workspaces.push({ path: resolve(workspacePath), skills, autoHooks })
    return {
      workspaces,
      hooks: deriveHooks(cfg.hooks, workspaces, adapters),
      result: { skill, workspacePath, enabled, skills: [...skills], autoHooks: [...autoHooks] },
    }
  }

  function planSetHook(cfg, params) {
    const skill = requireParamString(params.skill, 'skill')
    const workspacePath = assertWorkspacePath(params.workspacePath)
    if (typeof params.automatic !== 'boolean') throw new ManagerError('invalid-request', 'automatic must be a boolean')
    const automatic = params.automatic
    const adapter = adapters.find(a => a.skill === skill)
    if (!adapter) throw new ManagerError('adapter-not-found', `no adapter is bound to skill "${skill}"`)
    const snap = registry.snapshot(undefined)
    const allNames = [...new Set((snap.skills ?? []).map(s => s.name))]
    if (!allNames.includes(skill)) {
      throw new ManagerError('skill-not-found', `skill "${skill}" is not available in any configured source`)
    }
    const allow = effectiveAllow(cfg, workspacePath)
    if (!(allow === null || allow.has(skill))) {
      throw new ManagerError('skill-not-enabled', `skill "${skill}" is not enabled in workspace "${workspacePath}"`)
    }
    const workspaces = cloneWorkspaces(cfg.workspaces)
    const idx = findRuleIndex(workspaces, workspacePath)
    let workspacesChanged = false
    let autoHooks

    if (idx !== -1) {
      const rule = workspaces[idx]
      const autoNow = rule.autoHooks.includes(skill)
      if (automatic !== autoNow) {
        if (automatic) {
          if (!rule.autoHooks.includes(skill)) rule.autoHooks.push(skill)
        } else {
          rule.autoHooks = rule.autoHooks.filter(name => name !== skill)
        }
        workspacesChanged = true
      }
      autoHooks = [...rule.autoHooks]
    } else {
      const effRule = effectiveRuleFor(cfg, workspacePath)
      const baseSkills = materializedSkills(allNames, allow)
      const baseAutoHooks = materializedAutoHooks(effRule, baseSkills)
      const autoNow = Array.isArray(effRule?.autoHooks) && effRule.autoHooks.includes(skill)
      if (automatic !== autoNow) {
        let nextAutoHooks = [...baseAutoHooks]
        if (automatic) {
          if (!nextAutoHooks.includes(skill)) nextAutoHooks.push(skill)
        } else {
          nextAutoHooks = nextAutoHooks.filter(name => name !== skill)
        }
        workspaces.push({ path: resolve(workspacePath), skills: [...baseSkills], autoHooks: nextAutoHooks })
        autoHooks = [...nextAutoHooks]
        workspacesChanged = true
      } else {
        autoHooks = [...baseAutoHooks]
      }
    }

    const arming = automatic === true
    const hooks = deriveHooks(cfg.hooks, workspaces, adapters, { arming })
    const hooksChanged = JSON.stringify(hooks) !== JSON.stringify(cfg.hooks)
    const result = { skill, workspacePath, automatic, autoHooks }
    if (!workspacesChanged && (!arming || !hooksChanged)) {
      return { workspaces, hooks, workspacesChanged, hooksChanged, noop: true, result }
    }
    return { workspaces, hooks, workspacesChanged, hooksChanged, result }
  }

  function planAddSource(cfg, params) {
    const raw = requireParamString(params.path, 'path')
    const resolved = resolve(raw)
    let stat
    try {
      stat = fsImpl.statSync(resolved)
    } catch {
      throw new ManagerError('source-invalid', `source directory does not exist: ${resolved}`)
    }
    if (!stat.isDirectory()) throw new ManagerError('source-invalid', `source path is not a directory: ${resolved}`)
    const key = keyOf(resolved)
    for (const existing of cfg.sources) {
      if (keyOf(existing.path) === key) throw new ManagerError('source-duplicate', `source is already configured as "${existing.id}"`)
    }
    const ids = new Set(cfg.sources.map(s => s.id))
    const slug = path.basename(resolved).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
    const base = slug || 'source'
    let id = base
    let suffix = 2
    while (ids.has(id)) id = `${base}-${suffix++}`
    const sources = [
      ...cfg.sources.map(s => ({ id: s.id, path: s.path, source: s.source, rank: s.rank })),
      { id, path: resolved, source: 'user-dsh', rank: 350 },
    ]
    return { sources, result: { id, path: resolved } }
  }

  function planRemoveSource(cfg, params) {
    const id = requireParamString(params.id, 'id')
    const target = cfg.sources.find(s => s.id === id)
    if (!target) throw new ManagerError('source-not-found', `source "${id}" not found`)
    if (isProtectedSource(target.path)) {
      throw new ManagerError(
        'protected-source',
        `source "${id}" is the DSH native user skills directory; removing it would let unselected skills reappear`,
      )
    }
    const sources = cfg.sources
      .filter(s => s.id !== id)
      .map(s => ({ id: s.id, path: s.path, source: s.source, rank: s.rank }))
    return { sources, result: { id } }
  }

  // ------------------------------------------------------- upstream actions

  function toManagerError(error, fallbackMessage = '访问上游失败，请稍后重试') {
    if (error instanceof ManagerError) return error
    if (error instanceof UpstreamError) return new ManagerError(error.code, error.message)
    return new ManagerError('upstream-unreachable', fallbackMessage)
  }

  async function doSetUpstream(cfg, body) {
    const name = requireParamString(body.name, 'name')
    const { byName } = scanVisible(cfg)
    const skill = byName.get(name)
    if (!skill) throw new ManagerError('skill-not-found', `skill "${name}" not found in any configured source`)
    let upstream
    try {
      upstream = normalizeUpstream(body.upstream)
    } catch (e) {
      throw new ManagerError('upstream-invalid', e?.message ?? 'invalid upstream configuration')
    }
    const localVersion = typeof skill.upstreamVersion === 'string' && skill.upstreamVersion !== '' ? skill.upstreamVersion : null
    const localDigest = localContentDigest(skill, { fsImpl })
    const record = {
      ...sourceFieldsOf(upstream),
      version: localVersion,
      localDigest,
      updatedAt: isoNow(),
    }
    const upstreams = { ...(cfg.upstreams ?? {}), [name]: record }
    await persist({ upstreams })
    checkResults.delete(name)
    return { state: getState(), result: { name, upstream: publicUpstream(record) } }
  }

  async function doRemoveUpstream(cfg, body) {
    const name = requireParamString(body.name, 'name')
    const upstreams = { ...(cfg.upstreams ?? {}) }
    const existed = Object.prototype.hasOwnProperty.call(upstreams, name)
    if (!existed) {
      checkResults.delete(name)
      return { state: getState(), result: { name, removed: false } }
    }
    delete upstreams[name]
    await persist({ upstreams })
    checkResults.delete(name)
    return { state: getState(), result: { name, removed: true } }
  }

  async function doCheckUpdates(cfg, body) {
    let onlyName = null
    if (body.name !== undefined && body.name !== null) {
      if (typeof body.name !== 'string' || body.name.trim() === '') {
        throw new ManagerError('invalid-request', 'name must be a non-empty string')
      }
      onlyName = body.name.trim()
    }
    const { scan } = scanVisible(cfg)
    const targets = []
    if (onlyName !== null) {
      const skill = scan.byName.get(onlyName)
      if (!skill) throw new ManagerError('skill-not-found', `skill "${onlyName}" not found in any configured source`)
      const record = cfg.upstreams?.[onlyName]
      if (!record) throw new ManagerError('upstream-missing', `skill "${onlyName}" has no upstream configured`)
      targets.push({ name: onlyName, skill, record })
    } else {
      for (const skill of scan.skills) {
        const record = cfg.upstreams?.[skill.name]
        if (record) targets.push({ name: skill.name, skill, record })
      }
      const active = new Set(targets.map(t => t.name))
      for (const key of [...checkResults.keys()]) {
        if (!active.has(key)) checkResults.delete(key)
      }
    }

    const results = []
    for (const { name, skill, record } of targets) {
      const kind = record.kind
      let stored
      try {
        const snapshot = await upstreamService.resolveLatest(record)
        const comparison = compareWithSnapshot(skill, record, snapshot)
        stored = {
          status: comparison.status,
          checkedAt: isoNow(),
          currentVersion: comparison.currentVersion,
          latestVersion: comparison.latestVersion,
          latestRef: snapshot.ref ?? null,
          currentRef: typeof record.refSha === 'string' && record.refSha !== '' ? record.refSha : null,
          localModified: comparison.localModified,
          adapterImpact: comparison.status === 'update-available' ? adapterImpactFor(name, comparison.latestVersion) : [],
        }
        logSafe(logger, 'info', 'manager.upstream.check', { name, kind, outcome: comparison.status })
      } catch (e) {
        const known = e instanceof UpstreamError || e instanceof ManagerError
        const code = known ? e.code : 'internal-error'
        const message = known ? e.message : '检查更新失败：内部错误'
        let currentVersion = null
        let localModified = false
        const currentRef = typeof record.refSha === 'string' && record.refSha !== '' ? record.refSha : null
        try {
          currentVersion = typeof skill.upstreamVersion === 'string' && skill.upstreamVersion !== '' ? skill.upstreamVersion : null
          localModified = Boolean(record.localDigest) && record.localDigest !== localContentDigest(skill, { fsImpl })
        } catch { /* best effort for the error row */ }
        stored = {
          status: 'error',
          checkedAt: isoNow(),
          currentVersion,
          latestVersion: null,
          latestRef: null,
          currentRef,
          localModified,
          adapterImpact: [],
          message,
        }
        logSafe(logger, 'info', 'manager.upstream.check', { name, kind, outcome: 'error', errorCode: code })
      }
      checkResults.set(name, stored)
      results.push({ name, ...publicCheckResult(stored) })
    }
    return { state: getState(), result: { results } }
  }

  async function doUpdateSkill(cfg, body) {
    const name = requireParamString(body.name, 'name')
    const { byName, sources } = scanVisible(cfg)
    const skill = byName.get(name)
    if (!skill) throw new ManagerError('skill-not-found', `skill "${name}" not found in any configured source`)
    const record = cfg.upstreams?.[name]
    if (!record) throw new ManagerError('upstream-missing', `skill "${name}" has no upstream configured`)
    if ((skill.kind ?? 'directory') !== 'directory') {
      throw new ManagerError('upstream-unsupported', `skill "${name}" is a single-file skill; only directory skills can be updated`)
    }
    const owner = sources.find(s => s.id === skill.sourceId)
    if (!owner) throw new ManagerError('source-not-found', `source "${skill.sourceId}" not found`)
    const sourceRoot = resolve(owner.path)
    const target = resolveDeleteTarget(skill, sourceRoot, { env, home })
    let targetStat
    try {
      targetStat = fsImpl.lstatSync(target)
    } catch {
      throw new ManagerError('skill-not-found', `skill target no longer exists: ${target}`)
    }
    if (targetStat.isSymbolicLink() || !targetStat.isDirectory()) {
      throw new ManagerError('upstream-unsupported', 'skill target is not a directory')
    }

    let snapshot
    try {
      snapshot = await upstreamService.resolveLatest(record)
    } catch (e) {
      throw toManagerError(e)
    }
    const comparison = compareWithSnapshot(skill, record, snapshot)
    if (comparison.status === 'up-to-date') {
      throw new ManagerError('update-unavailable', `skill "${name}" 已是最新，无需更新`)
    }
    const fromVersion = comparison.currentVersion
    const localModified = comparison.localModified

    const entries = [...(snapshot.entries ?? [])].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
    if (entries.length > maxFiles) {
      throw new ManagerError('snapshot-invalid', `上游快照超过文件数上限（${entries.length} > ${maxFiles}）`)
    }
    let declaredBytes = 0
    for (const entry of entries) {
      if (!isSafeRelativePath(entry.path)) {
        throw new ManagerError('snapshot-invalid', `上游路径非法：${entry.path}`)
      }
      if (typeof entry.size === 'number' && Number.isFinite(entry.size) && entry.size > 0) declaredBytes += entry.size
      if (declaredBytes > maxBytes) {
        throw new ManagerError('snapshot-invalid', `上游快照超过大小上限（${maxBytes} 字节）`)
      }
    }

    // D-027: keep the staging container free of a top-level SKILL.md at the
    // source root so scanners only see an opaque directory; the staged skill
    // lives one level deeper at <container>/<name>.
    let stageContainer
    try {
      stageContainer = fsImpl.mkdtempSync(path.join(sourceRoot, '.skill-admin-staging-'))
    } catch (e) {
      throw new ManagerError('write-failed', `无法在来源根内创建更新暂存目录：${e?.message ?? e}`)
    }
    const stageSkillDir = path.join(stageContainer, name)
    try {
      fsImpl.mkdirSync(stageSkillDir, { recursive: true })
      let totalWritten = 0
      for (const entry of entries) {
        const segments = entry.path.split('/')
        const dest = path.join(stageSkillDir, ...segments)
        if (!isInsidePath(dest, stageSkillDir, env, home)) {
          throw new ManagerError('snapshot-invalid', `上游路径越界：${entry.path}`)
        }
        fsImpl.mkdirSync(path.dirname(dest), { recursive: true })
        const oldAbs = path.join(target, ...segments)
        let outBuf = null
        try {
          const oldStat = fsImpl.lstatSync(oldAbs)
          if (!oldStat.isSymbolicLink() && oldStat.isFile()) {
            const oldBuf = fsImpl.readFileSync(oldAbs)
            const oldHash = snapshot.hashMode === 'sha256' ? sha256Hex(oldBuf) : gitBlobSha1(oldBuf)
            if (oldHash === entry.sha) outBuf = oldBuf
          }
        } catch { /* missing/unreadable old file must be fetched */ }
        if (outBuf === null) {
          let fetched
          try {
            fetched = await snapshot.fetchContent(entry.path)
          } catch (e) {
            throw toManagerError(e, '下载上游文件失败，请检查网络后重试')
          }
          outBuf = Buffer.isBuffer(fetched) ? fetched : Buffer.from(fetched ?? '')
          const hash = snapshot.hashMode === 'sha256' ? sha256Hex(outBuf) : gitBlobSha1(outBuf)
          if (hash !== entry.sha) {
            throw new ManagerError('snapshot-invalid', `下载内容校验失败：${entry.path}`)
          }
          if (typeof entry.size === 'number' && Number.isFinite(entry.size) && outBuf.length !== entry.size) {
            throw new ManagerError('snapshot-invalid', `下载内容大小不匹配：${entry.path}`)
          }
        }
        totalWritten += outBuf.length
        if (totalWritten > maxBytes) {
          throw new ManagerError('snapshot-invalid', `上游快照超过大小上限（${maxBytes} 字节）`)
        }
        fsImpl.writeFileSync(dest, outBuf)
        if (entry.mode === '100755') {
          try { fsImpl.chmodSync(dest, 0o755) } catch { /* Windows / unsupported fs: ignore */ }
        }
      }
    } catch (e) {
      await removeStagingQuietly(stageContainer)
      if (e instanceof ManagerError) throw e
      throw new ManagerError('write-failed', `构建更新暂存目录失败：${e?.message ?? e}`)
    }

    let stagedParsed
    let newDigest
    try {
      const stagedSkillFile = path.join(stageSkillDir, 'SKILL.md')
      let stagedStat
      try {
        stagedStat = fsImpl.lstatSync(stagedSkillFile)
      } catch {
        throw new ManagerError('snapshot-invalid', '上游快照缺少 SKILL.md')
      }
      if (stagedStat.isSymbolicLink() || !stagedStat.isFile()) {
        throw new ManagerError('snapshot-invalid', '上游 SKILL.md 必须是常规文件')
      }
      try {
        stagedParsed = parseSkillFile(fsImpl.readFileSync(stagedSkillFile, 'utf8'))
      } catch (e) {
        throw new ManagerError('snapshot-invalid', `上游 SKILL.md 无法解析：${e?.message ?? e}`)
      }
      if (!KEBAB_RE.test(stagedParsed.name) || stagedParsed.name !== name) {
        throw new ManagerError('snapshot-invalid', `上游 SKILL.md 的 name "${stagedParsed.name}" 与目标 skill "${name}" 不一致`)
      }
      newDigest = localContentDigest({ kind: 'directory', dirPath: stageSkillDir }, { fsImpl })
    } catch (e) {
      await removeStagingQuietly(stageContainer)
      if (e instanceof ManagerError) throw e
      throw new ManagerError('snapshot-invalid', `上游快照校验失败：${e?.message ?? e}`)
    }

    const toVersion = (typeof snapshot.version === 'string' && snapshot.version !== '')
      ? snapshot.version
      : (typeof stagedParsed.upstreamVersion === 'string' && stagedParsed.upstreamVersion !== '' ? stagedParsed.upstreamVersion : null)

    let trashedContainer
    let oldInTrash
    try {
      trashedContainer = makeTrashContainer(name)
      oldInTrash = path.join(trashedContainer, path.basename(target))
      await movePath(target, oldInTrash)
    } catch (e) {
      if (e?.copyComplete === true) {
        // The complete old-version copy is in trash even though removing the
        // source failed. Never delete that copy; stop and keep both versions.
        registry.invalidate()
        checkResults.delete(name)
        throw new ManagerError(
          'write-failed',
          `无法将旧版本移入回收站：${e?.message ?? e}；旧版本完整副本保留在回收站：${oldInTrash}（容器：${trashedContainer}）；源路径：${target}；新版本暂存保留：${stageSkillDir}（容器：${stageContainer}）`,
        )
      }
      if (trashedContainer) removeQuietly(trashedContainer)
      await removeStagingQuietly(stageContainer)
      throw new ManagerError('write-failed', `无法将旧版本移入回收站：${e?.message ?? e}`)
    }
    try {
      await renameWithRetry(stageSkillDir, target)
    } catch (e) {
      let restored = false
      let restoreError = null
      try {
        await restorePath(oldInTrash, target, { event: 'manager.upstream.update', name, kind: record.kind })
        restored = true
      } catch (re) {
        restoreError = re
        logSafe(logger, 'error', 'manager.upstream.update', {
          name,
          kind: record.kind,
          outcome: 'restore-failed',
          errorCode: 'write-failed',
          message: re?.message ?? String(re),
        })
      }
      if (restored) {
        removeQuietly(trashedContainer)
        await removeStagingQuietly(stageContainer)
        trashedContainer = null
        throw new ManagerError('write-failed', `无法替换 skill 目录：${e?.message ?? e}`)
      }
      // Restore failed: keep the old version in trash AND the staged new
      // version in the hidden container so nothing is lost; make state match disk.
      registry.invalidate()
      checkResults.delete(name)
      throw new ManagerError(
        'write-failed',
        `无法替换 skill 目录：${e?.message ?? e}；旧版本仍在回收站：${oldInTrash}（容器：${trashedContainer}）；新版本暂存保留：${stageSkillDir}（容器：${stageContainer}）（恢复失败：${restoreError?.message ?? restoreError}）`,
      )
    }

    const baselineRecord = {
      ...sourceFieldsOf(record),
      version: toVersion,
      ...(typeof snapshot.ref === 'string' && snapshot.ref !== '' ? { refSha: snapshot.ref } : {}),
      fingerprint: snapshot.fingerprint,
      localDigest: newDigest,
      updatedAt: isoNow(),
    }
    try {
      await persist({ upstreams: { ...(cfg.upstreams ?? {}), [name]: baselineRecord } })
    } catch (e) {
      let newPreserved = false
      let restoreError = null
      try {
        // Move the new version back into the staging container instead of
        // deleting it outright, so a failed restore never loses either version.
        fsImpl.mkdirSync(stageContainer, { recursive: true })
        await movePath(target, stageSkillDir)
        newPreserved = true
      } catch (moveNewError) {
        if (moveNewError?.copyComplete === true) newPreserved = true
        removeQuietly(target)
      }
      let restored = false
      try {
        await restorePath(oldInTrash, target, { event: 'manager.upstream.update', name, kind: record.kind })
        restored = true
      } catch (re) {
        restoreError = re
        logSafe(logger, 'error', 'manager.upstream.update', {
          name,
          kind: record.kind,
          outcome: 'restore-failed',
          errorCode: 'write-failed',
          message: re?.message ?? String(re),
        })
      }
      checkResults.delete(name)
      if (restored) {
        removeQuietly(trashedContainer)
        await removeStagingQuietly(stageContainer)
        trashedContainer = null
        throw new ManagerError('write-failed', `保存更新基线失败：${e?.message ?? e}`)
      }
      registry.invalidate()
      const keptNew = newPreserved ? `；新版本暂存保留：${stageSkillDir}（容器：${stageContainer}）` : ''
      throw new ManagerError(
        'write-failed',
        `保存更新基线失败：${e?.message ?? e}；旧版本仍在回收站：${oldInTrash}（容器：${trashedContainer}）${keptNew}（恢复失败：${restoreError?.message ?? restoreError}）`,
      )
    }
    await removeStagingQuietly(stageContainer)
    registry.invalidate()
    checkResults.delete(name)
    return {
      state: getState(),
      result: {
        name,
        updated: true,
        fromVersion,
        toVersion,
        latestRef: snapshot.ref ?? null,
        trashedTo: trashedContainer,
        localModified,
        adapterImpact: adapterImpactFor(name, toVersion),
      },
    }
  }

  // --------------------------------------------------------- file operations

  function trashRoot() {
    return path.join(home, ...TRASH_PARTS)
  }

  function timestamp() {
    const value = typeof now === 'function' ? now() : now
    const date = value instanceof Date ? value : new Date(value)
    return date.toISOString().replace(/[:.]/g, '-')
  }

  function makeTrashContainer(name) {
    const root = trashRoot()
    fsImpl.mkdirSync(root, { recursive: true })
    const stamp = timestamp()
    let candidate = path.join(root, `${stamp}-${name}`)
    let n = 2
    while (fsImpl.existsSync(candidate)) candidate = path.join(root, `${stamp}-${name}-${n++}`)
    fsImpl.mkdirSync(candidate, { recursive: true })
    return candidate
  }

  function removeQuietly(target) {
    try { fsImpl.rmSync(target, { recursive: true, force: true }) } catch { /* best effort */ }
  }

  /**
   * Best-effort cleanup for the hidden staging container only. Windows can
   * transiently reject the recursive delete (EPERM/EACCES/EBUSY/ENOTEMPTY), so
   * retry with the same short backoff as renameWithRetry. If retries are still
   * exhausted the leftover hidden container is left in place and the successful
   * update/install is never turned into a failure.
   */
  async function removeStagingQuietly(container) {
    if (typeof container !== 'string' || container === '') return
    let retries = 0
    for (;;) {
      try {
        fsImpl.rmSync(container, { recursive: true, force: true })
        return
      } catch (e) {
        if (e?.code === 'ENOENT') return
        if (!RETRYABLE_CLEANUP_CODES.has(e?.code) || retries >= retryCount) {
          logSafe(logger, 'warn', 'manager.staging.cleanup', {
            outcome: 'leftover',
            errorCode: e?.code ?? 'cleanup-failed',
          })
          return
        }
        retries++
        if (retryDelayMs > 0) await new Promise(resolve => setTimeout(resolve, retryDelayMs))
      }
    }
  }

  function copyTree(from, to) {
    const stat = fsImpl.lstatSync(from)
    if (stat.isSymbolicLink()) throw new Error(`refusing to copy symbolic link: ${from}`)
    if (stat.isDirectory()) {
      fsImpl.mkdirSync(to, { recursive: true })
      for (const name of fsImpl.readdirSync(from)) copyTree(path.join(from, name), path.join(to, name))
      return
    }
    if (stat.isFile()) {
      fsImpl.mkdirSync(path.dirname(to), { recursive: true })
      fsImpl.copyFileSync(from, to)
      return
    }
    throw new Error(`unsupported file type: ${from}`)
  }

  async function movePath(from, to) {
    try {
      await renameWithRetry(from, to)
      return
    } catch (e) {
      if (e?.code !== 'EXDEV') throw e
    }
    try {
      copyTree(from, to)
    } catch (e) {
      const error = new Error(`failed to copy ${from} to ${to}: ${e?.message ?? e}`)
      error.code = 'EXDEV_COPY_FAILED'
      error.copyComplete = false
      error.from = from
      error.to = to
      error.cause = e
      throw error
    }
    try {
      fsImpl.rmSync(from, { recursive: true, force: true })
    } catch (e) {
      const error = new Error(`copied ${from} to ${to} but failed to remove the source: ${e?.message ?? e}`)
      error.code = 'EXDEV_SOURCE_REMOVE_FAILED'
      error.copyComplete = true
      error.from = from
      error.to = to
      error.cause = e
      error.causeCode = e?.code
      throw error
    }
  }

  /**
   * Restore direction (trash -> target). If the copy completed but removing the
   * trash source failed, the target is already complete: treat the restore as
   * successful, best-effort clean the residual source and log if it remains.
   */
  async function restorePath(from, to, { event, name, kind } = {}) {
    try {
      await movePath(from, to)
      return { restored: true, residual: false }
    } catch (e) {
      if (e?.copyComplete !== true) throw e
      let residual = false
      try {
        fsImpl.rmSync(from, { recursive: true, force: true })
      } catch (cleanupError) {
        residual = true
        logSafe(logger, 'warn', event ?? 'manager.restore', {
          ...(name ? { name } : {}),
          ...(kind ? { kind } : {}),
          outcome: 'restore-source-remove-failed',
          errorCode: cleanupError?.code ?? 'cleanup-failed',
          message: `${cleanupError?.message ?? String(cleanupError)}（残留路径：${from}）`,
        })
      }
      return { restored: true, residual }
    }
  }

  function collectInstallEntries(rootDir) {
    const entries = []
    let files = 0
    let bytes = 0
    const stack = ['']
    while (stack.length > 0) {
      const rel = stack.pop()
      const abs = rel ? path.join(rootDir, ...rel.split('/')) : rootDir
      let names
      try {
        names = fsImpl.readdirSync(abs).sort((a, b) => a.localeCompare(b, 'en'))
      } catch (e) {
        throw new ManagerError('install-invalid', `cannot read install source: ${e?.message ?? e}`)
      }
      for (const name of names) {
        if (name === '.git') continue
        const childRel = rel ? `${rel}/${name}` : name
        if (!isSafeRelativePath(childRel)) {
          throw new ManagerError('install-invalid', `unsafe entry path in install source: ${JSON.stringify(childRel)}`)
        }
        const childAbs = path.join(rootDir, ...childRel.split('/'))
        let stat
        try {
          stat = fsImpl.lstatSync(childAbs)
        } catch (e) {
          throw new ManagerError('install-invalid', `cannot stat install entry "${childRel}": ${e?.message ?? e}`)
        }
        if (stat.isSymbolicLink()) throw new ManagerError('install-invalid', `symbolic links are not allowed in install sources: ${childRel}`)
        if (stat.isDirectory()) {
          entries.push({ rel: childRel, kind: 'dir' })
          stack.push(childRel)
        } else if (stat.isFile()) {
          files++
          bytes += stat.size ?? 0
          if (files > maxFiles) throw new ManagerError('install-invalid', `install source exceeds the ${maxFiles} file limit`)
          if (bytes > maxBytes) throw new ManagerError('install-invalid', `install source exceeds the ${maxBytes} byte limit`)
          entries.push({ rel: childRel, kind: 'file', mode: stat.mode })
        } else {
          throw new ManagerError('install-invalid', `unsupported entry type in install source: ${childRel}`)
        }
      }
    }
    return entries
  }

  async function doInstallSkill(cfg, params) {
    const rawPath = requireParamString(params.path, 'path')
    const sourceId = requireParamString(params.sourceId, 'sourceId')
    if (params.replace !== undefined && typeof params.replace !== 'boolean') throw new ManagerError('invalid-request', 'replace must be a boolean')
    const replace = params.replace === true
    const source = cfg.sources.find(s => s.id === sourceId)
    if (!source) throw new ManagerError('source-not-found', `source "${sourceId}" not found`)
    const sourceRoot = resolve(source.path)
    let rootStat
    try { rootStat = fsImpl.statSync(sourceRoot) } catch { rootStat = null }
    if (!rootStat || !rootStat.isDirectory()) throw new ManagerError('source-invalid', `source directory does not exist: ${sourceRoot}`)

    const inputDir = resolve(rawPath)
    let inputStat
    try { inputStat = fsImpl.lstatSync(inputDir) } catch { throw new ManagerError('install-invalid', `install source does not exist: ${inputDir}`) }
    if (inputStat.isSymbolicLink()) throw new ManagerError('install-invalid', 'install source must not be a symbolic link')
    if (!inputStat.isDirectory()) throw new ManagerError('install-invalid', `install source must be a directory: ${inputDir}`)
    if (keyOf(inputDir) === keyOf(sourceRoot) || isInsidePath(sourceRoot, inputDir, env, home)) {
      throw new ManagerError('protected-path', 'the source directory itself cannot be used as an install source')
    }

    const skillFile = path.join(inputDir, 'SKILL.md')
    let skillStat
    try { skillStat = fsImpl.lstatSync(skillFile) } catch { throw new ManagerError('install-invalid', 'install source must contain SKILL.md') }
    if (skillStat.isSymbolicLink() || !skillStat.isFile()) throw new ManagerError('install-invalid', 'SKILL.md must be a regular file')
    let parsed
    try {
      parsed = parseSkillFile(fsImpl.readFileSync(skillFile, 'utf8'))
    } catch (e) {
      throw new ManagerError('install-invalid', `invalid SKILL.md: ${e?.message ?? e}`)
    }
    if (typeof parsed.name !== 'string' || !KEBAB_RE.test(parsed.name)) throw new ManagerError('install-invalid', `invalid skill name "${parsed.name}"`)
    const name = parsed.name
    const target = path.join(sourceRoot, name)
    if (keyOf(target) === keyOf(sourceRoot) || !isInsidePath(target, sourceRoot, env, home)) {
      throw new ManagerError('protected-path', 'install target is outside the source root')
    }
    if (isInsidePath(inputDir, target, env, home) || isInsidePath(target, inputDir, env, home)) {
      throw new ManagerError('protected-path', 'install source and target paths overlap')
    }
    const entries = collectInstallEntries(inputDir)

    let exists = false
    try {
      fsImpl.lstatSync(target)
      exists = true
    } catch (e) {
      if (e?.code !== 'ENOENT') throw new ManagerError('write-failed', `cannot inspect install target: ${e?.message ?? e}`)
      exists = false
    }
    if (exists && !replace) throw new ManagerError('already-exists', `target already exists: ${target}`)

    // D-027: hidden staging container at the source root with the real skill
    // directory nested inside, so scanners never see a half-installed skill.
    let stagingContainer
    let stagedSkillDir
    try {
      stagingContainer = fsImpl.mkdtempSync(path.join(sourceRoot, '.skill-admin-staging-'))
      stagedSkillDir = path.join(stagingContainer, name)
      fsImpl.mkdirSync(stagedSkillDir, { recursive: true })
      for (const entry of entries) {
        const relParts = entry.rel.split('/')
        const dest = path.join(stagedSkillDir, ...relParts)
        if (!isInsidePath(dest, stagedSkillDir, env, home)) {
          throw new ManagerError('protected-path', 'install staging path is outside the staging container')
        }
        if (entry.kind === 'dir') fsImpl.mkdirSync(dest, { recursive: true })
        else {
          fsImpl.mkdirSync(path.dirname(dest), { recursive: true })
          fsImpl.copyFileSync(path.join(inputDir, ...relParts), dest)
          if (typeof entry.mode === 'number' && typeof fsImpl.chmodSync === 'function') {
            try { fsImpl.chmodSync(dest, entry.mode & 0o777) } catch { /* Windows / unsupported fs: ignore */ }
          }
        }
      }
    } catch (e) {
      if (stagingContainer) await removeStagingQuietly(stagingContainer)
      if (e instanceof ManagerError) throw e
      throw new ManagerError('write-failed', `failed to stage skill "${name}": ${e?.message ?? e}`)
    }

    let trashedTo
    if (exists) {
      let container
      let trashedPath
      try {
        container = makeTrashContainer(name)
        trashedPath = path.join(container, path.basename(target))
        await movePath(target, trashedPath)
        trashedTo = container
      } catch (e) {
        if (e?.copyComplete === true) {
          registry.invalidate()
          throw new ManagerError(
            'write-failed',
            `failed to move existing target to trash: ${e?.message ?? e}；旧版本完整副本保留在回收站：${trashedPath}（容器：${container}）；源路径：${target}；新版本暂存保留：${stagedSkillDir}（容器：${stagingContainer}）`,
          )
        }
        if (container) removeQuietly(container)
        await removeStagingQuietly(stagingContainer)
        throw new ManagerError('write-failed', `failed to move existing target to trash: ${e?.message ?? e}`)
      }
    }

    try {
      await renameWithRetry(stagedSkillDir, target)
    } catch (e) {
      let restored = false
      let restoreError = null
      if (trashedTo) {
        try {
          await restorePath(path.join(trashedTo, path.basename(target)), target, { event: 'manager.install', name })
          restored = true
        } catch (re) {
          restoreError = re
          logSafe(logger, 'error', 'manager.install', {
            outcome: 'restore-failed',
            name,
            errorCode: 'write-failed',
            message: re?.message ?? String(re),
          })
        }
      }
      if (!trashedTo || restored) {
        if (trashedTo) removeQuietly(trashedTo)
        await removeStagingQuietly(stagingContainer)
        trashedTo = undefined
        throw new ManagerError('write-failed', `failed to install skill "${name}": ${e?.message ?? e}`)
      }
      // Restore failed: keep the old version in trash and the staged new version.
      registry.invalidate()
      throw new ManagerError(
        'write-failed',
        `failed to install skill "${name}": ${e?.message ?? e}；旧版本仍在回收站：${path.join(trashedTo, path.basename(target))}（容器：${trashedTo}）；新版本暂存保留：${stagedSkillDir}（容器：${stagingContainer}）（恢复失败：${restoreError?.message ?? restoreError}）`,
      )
    }
    await removeStagingQuietly(stagingContainer)
    return {
      result: {
        name,
        target,
        replaced: Boolean(exists && replace),
        ...(trashedTo ? { trashedTo } : {}),
      },
    }
  }

  function prepareDeleteSkill(cfg, params) {
    const name = requireParamString(params.name, 'name')
    const resolvedSources = cfg.sources.map(s => ({ ...s, path: resolve(s.path) }))
    const scan = scanSources(resolvedSources, { fsImpl })
    const skill = scan.byName.get(name)
    if (!skill) throw new ManagerError('skill-not-found', `skill "${name}" not found in any configured source`)
    const owner = resolvedSources.find(s => s.id === skill.sourceId)
    if (!owner) throw new ManagerError('source-not-found', `source "${skill.sourceId}" not found`)
    const sourceRoot = resolve(owner.path)
    const target = resolveDeleteTarget(skill, sourceRoot, { env, home })
    try {
      fsImpl.lstatSync(target)
    } catch {
      throw new ManagerError('skill-not-found', `skill target no longer exists: ${target}`)
    }
    return { name, target }
  }

  async function doDeleteSkill(cfg, params, prepared) {
    const { name, target } = prepared ?? prepareDeleteSkill(cfg, params)
    let trashedTo
    try {
      const container = makeTrashContainer(name)
      const trashedPath = path.join(container, path.basename(target))
      try {
        await movePath(target, trashedPath)
      } catch (e) {
        if (e?.copyComplete === true) {
          // Keep the complete trash copy when removing the source failed.
          registry.invalidate()
          throw new ManagerError(
            'write-failed',
            `failed to move skill "${name}" to trash: ${e?.message ?? e}；完整副本保留在回收站：${trashedPath}（容器：${container}）；源路径：${target}`,
          )
        }
        removeQuietly(container)
        throw e
      }
      trashedTo = container
    } catch (e) {
      if (e instanceof ManagerError) throw e
      throw new ManagerError('write-failed', `failed to move skill "${name}" to trash: ${e?.message ?? e}`)
    }
    return { result: { name, trashedTo } }
  }

  /** Remove a skill from every rule's autoHooks (skills visibility is preserved). */
  function planClearAutoHooks(cfg, name) {
    let changed = false
    const workspaces = cloneWorkspaces(cfg.workspaces).map(rule => {
      if (!rule.autoHooks.includes(name)) return rule
      changed = true
      return { ...rule, autoHooks: rule.autoHooks.filter(entry => entry !== name) }
    })
    if (!changed) return { changed: false, workspaces: null, hooks: null }
    return { changed: true, workspaces, hooks: deriveHooks(cfg.hooks, workspaces, adapters) }
  }

  // --------------------------------------------------------------- dispatch

  async function runAction(body) {
    if (!isPlainObject(body)) throw new ManagerError('invalid-request', 'action body must be a JSON object')
    if (typeof body.type !== 'string' || body.type.trim() === '') throw new ManagerError('invalid-request', 'type must be a non-empty string')
    const type = body.type.trim()
    const cfg = readConfig()
    switch (type) {
      case 'set-skill': {
        const plan = planSetSkill(cfg, body)
        if (plan.noop) return { state: getState(), result: plan.result }
        await persist({ workspaces: plan.workspaces, hooks: plan.hooks })
        registry.invalidate()
        return { state: getState(), result: plan.result }
      }
      case 'set-hook': {
        const plan = planSetHook(cfg, body)
        if (plan.noop) return { state: getState(), result: plan.result }
        const patch = plan.workspacesChanged
          ? { workspaces: plan.workspaces, hooks: plan.hooks }
          : { hooks: plan.hooks }
        await persist(patch)
        registry.invalidate()
        return { state: getState(), result: plan.result }
      }
      case 'add-source': {
        const plan = planAddSource(cfg, body)
        await persist({ sources: plan.sources })
        registry.invalidate()
        return { state: getState(), result: plan.result }
      }
      case 'remove-source': {
        const plan = planRemoveSource(cfg, body)
        await persist({ sources: plan.sources })
        registry.invalidate()
        return { state: getState(), result: plan.result }
      }
      case 'install-skill': {
        const plan = await doInstallSkill(cfg, body)
        registry.invalidate()
        return { state: getState(), result: plan.result }
      }
      case 'delete-skill': {
        // Validate the source/target and clear autoHooks from config before any
        // file move: a failed config write must leave the skill in place.
        const prepared = prepareDeleteSkill(cfg, body)
        const cleanup = planClearAutoHooks(cfg, prepared.name)
        if (cleanup.changed) await persist({ workspaces: cleanup.workspaces, hooks: cleanup.hooks })
        const plan = await doDeleteSkill(cfg, body, prepared)
        checkResults.delete(prepared.name)
        registry.invalidate()
        return {
          state: getState(),
          result: { name: plan.result.name, trashedTo: plan.result.trashedTo, autoHooksCleared: cleanup.changed },
        }
      }
      case 'set-upstream': {
        const logName = typeof body.name === 'string' ? body.name.trim() : null
        const logKind = isPlainObject(body.upstream) && typeof body.upstream.kind === 'string' ? body.upstream.kind : ''
        try {
          const out = await doSetUpstream(cfg, body)
          logSafe(logger, 'info', 'manager.upstream.set', { name: logName, kind: out.result.upstream.kind, outcome: 'ok' })
          return out
        } catch (e) {
          logSafe(logger, 'info', 'manager.upstream.set', { name: logName, kind: logKind, outcome: 'error', errorCode: e?.code ?? 'internal-error' })
          throw e
        }
      }
      case 'remove-upstream': {
        const logName = typeof body.name === 'string' ? body.name.trim() : null
        const logKind = logName && cfg.upstreams?.[logName] ? cfg.upstreams[logName].kind : ''
        try {
          const out = await doRemoveUpstream(cfg, body)
          logSafe(logger, 'info', 'manager.upstream.remove', { name: logName, kind: logKind, outcome: 'ok' })
          return out
        } catch (e) {
          logSafe(logger, 'info', 'manager.upstream.remove', { name: logName, kind: logKind, outcome: 'error', errorCode: e?.code ?? 'internal-error' })
          throw e
        }
      }
      case 'check-updates': {
        try {
          return await doCheckUpdates(cfg, body)
        } catch (e) {
          const logName = typeof body.name === 'string' ? body.name.trim() : null
          logSafe(logger, 'info', 'manager.upstream.check', {
            name: logName,
            kind: logName && cfg.upstreams?.[logName] ? cfg.upstreams[logName].kind : '',
            outcome: 'error',
            errorCode: e?.code ?? 'internal-error',
          })
          throw e
        }
      }
      case 'update-skill': {
        const logName = typeof body.name === 'string' ? body.name.trim() : null
        const logKind = logName && cfg.upstreams?.[logName] ? cfg.upstreams[logName].kind : ''
        try {
          const out = await doUpdateSkill(cfg, body)
          logSafe(logger, 'info', 'manager.upstream.update', { name: logName, kind: logKind, outcome: 'ok' })
          return out
        } catch (e) {
          logSafe(logger, 'info', 'manager.upstream.update', { name: logName, kind: logKind, outcome: 'error', errorCode: e?.code ?? 'internal-error' })
          throw e
        }
      }
      default:
        throw new ManagerError('unknown-action', `unknown action "${type}"`)
    }
  }

  let tail = Promise.resolve()
  function act(body) {
    const run = tail.then(() => runAction(body), () => runAction(body))
    tail = run.then(() => undefined, () => undefined)
    return run
  }

  const withType = type => params => act({ ...(isPlainObject(params) ? params : {}), type })

  return {
    getState,
    act,
    setSkill: withType('set-skill'),
    setHook: withType('set-hook'),
    addSource: withType('add-source'),
    removeSource: withType('remove-source'),
    installSkill: withType('install-skill'),
    deleteSkill: withType('delete-skill'),
    setUpstream: withType('set-upstream'),
    removeUpstream: withType('remove-upstream'),
    checkUpdates: withType('check-updates'),
    updateSkill: withType('update-skill'),
  }
}
