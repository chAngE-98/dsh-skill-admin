/**
 * Skill Registry provider: scans configured skill sources, maps frontmatter to
 * DSH SkillCandidate/SkillDefinition shapes, applies workspace visibility and a
 * unified invocation policy, and invalidates the DSH catalog on file changes.
 */
import fs from 'node:fs'
import path from 'node:path'
import { parseSkillFile } from './frontmatter.js'
import { matchWorkspaceRule, policyFor, resolvePath } from './config.js'

function logSafe(logger, level, event, fields) {
  try { logger?.log?.(level, event, fields) } catch { /* logging must never break registry */ }
}

/** Scan one source root (direct children only, matching DSH's filesystem provider shape). */
export function scanSource(source, { fsImpl = fs } = {}) {
  const root = resolvePath(source.path)
  const result = { id: source.id, path: root, exists: false, skills: [], errors: [], warnings: [] }
  let entries
  try {
    let st
    try { st = fsImpl.statSync(root) } catch (e) {
      if (e && e.code === 'ENOENT') return result
      result.errors.push(`cannot stat source: ${e.message}`)
      return result
    }
    if (!st.isDirectory()) { result.errors.push('source path is not a directory'); return result }
    result.exists = true
    entries = fsImpl.readdirSync(root, { withFileTypes: true })
  } catch (e) {
    result.errors.push(`cannot read source: ${e.message}`)
    return result
  }
  entries.sort((a, b) => a.name.localeCompare(b.name, 'en'))
  for (const entry of entries) {
    let filePath
    let dirPath
    let kind
    try {
      const full = path.join(root, entry.name)
      let isDir = entry.isDirectory()
      let isFile = entry.isFile()
      if (entry.isSymbolicLink && entry.isSymbolicLink()) {
        try { const st = fsImpl.statSync(full); isDir = st.isDirectory(); isFile = st.isFile() } catch { continue }
      }
      if (isDir) {
        const skillFile = path.join(full, 'SKILL.md')
        if (!fsImpl.existsSync(skillFile)) continue
        filePath = skillFile
        dirPath = full
        kind = 'directory'
      } else if (isFile && entry.name.toLowerCase().endsWith('.md')) {
        filePath = full
        dirPath = root
        kind = 'file'
      } else {
        continue
      }
      const parsed = parseSkillFile(fsImpl.readFileSync(filePath, 'utf8'))
      result.skills.push({
        ...parsed,
        kind,
        sourceId: source.id,
        sourceLabel: source.source,
        rank: source.rank,
        filePath,
        dirPath,
      })
    } catch (e) {
      result.warnings.push({ path: filePath ?? path.join(root, entry.name), message: e.message })
    }
  }
  // First-wins within one source (deterministic: sorted entry names above).
  const seen = new Set()
  const deduped = []
  for (const skill of result.skills) {
    if (seen.has(skill.name)) {
      result.warnings.push({ path: skill.filePath, message: `duplicate skill "${skill.name}" in source "${source.id}" ignored (first wins)` })
      continue
    }
    seen.add(skill.name)
    deduped.push(skill)
  }
  result.skills = deduped
  return result
}

/** Scan all sources in configured priority order; first source wins duplicate names. */
export function scanSources(sources, opts = {}) {
  const summaries = []
  const skills = []
  const byName = new Map()
  for (const source of sources) {
    const summary = scanSource(source, opts)
    let shadowed = 0
    for (const skill of summary.skills) {
      if (byName.has(skill.name)) {
        shadowed++
        summary.warnings.push({ path: skill.filePath, message: `skill "${skill.name}" is shadowed by source "${byName.get(skill.name).sourceId}" (earlier source wins)` })
        continue
      }
      byName.set(skill.name, skill)
      skills.push(skill)
    }
    summary.shadowed = shadowed
    summary.skillCount = summary.skills.length - shadowed
    summaries.push(summary)
  }
  return { skills, sources: summaries, byName }
}

/** Which skills are exposed for cwd: null means all; otherwise a Set of allowed names. */
export function allowedSkillSet(cwd, config) {
  const rule = matchWorkspaceRule(cwd, config.workspaces)
  const allow = rule ? rule.skills : config.defaultSkills
  if (allow === '*') return null
  return new Set(allow)
}

export function isSkillVisible(name, cwd, config) {
  const allow = allowedSkillSet(cwd, config)
  return allow === null || allow.has(name)
}

const HIDDEN_INVOCATION = Object.freeze({ modelInvocable: false, userInvocable: false })

function normalizeInvocation(invocation) {
  if (invocation && typeof invocation === 'object'
    && typeof invocation.modelInvocable === 'boolean'
    && typeof invocation.userInvocable === 'boolean') {
    return { modelInvocable: invocation.modelInvocable, userInvocable: invocation.userInvocable }
  }
  return undefined
}

function summaryFields(skill, config, includeContent, invocation = policyFor(skill.name, config)) {
  const out = {
    name: skill.name,
    description: skill.description,
    invocation: { modelInvocable: invocation.modelInvocable, userInvocable: invocation.userInvocable },
    source: skill.sourceLabel,
    provider: config.providerName,
    rank: skill.rank,
    path: skill.filePath,
    resourceBase: { kind: 'directory', path: skill.dirPath },
    metadata: {
      sourceId: skill.sourceId,
      upstreamVersion: skill.upstreamVersion,
      upstreamInvocation: skill.upstreamInvocation,
      license: skill.license,
    },
  }
  if (skill.whenToUse !== undefined) out.whenToUse = skill.whenToUse
  if (includeContent) out.content = skill.body
  return out
}

function candidateFor(skill, allow, config) {
  const visible = allow === null || allow.has(skill.name)
  // Hidden candidates stay in the catalog with both invocation flags off so this
  // provider's higher-rank candidate shadows the native user-dsh candidate while
  // remaining uncallable (/name and model invocation both off).
  const invocation = visible ? policyFor(skill.name, config) : { ...HIDDEN_INVOCATION }
  return {
    ...summaryFields(skill, config, false, invocation),
    locator: { sourceId: skill.sourceId, path: skill.filePath, name: skill.name },
  }
}

/** Load one skill definition from a candidate locator, re-reading the current file. */
export function loadSkillDefinition(candidate, config, { fsImpl = fs } = {}) {
  const locator = candidate?.locator
  if (!locator || typeof locator.path !== 'string') return undefined
  try {
    const parsed = parseSkillFile(fsImpl.readFileSync(locator.path, 'utf8'))
    if (parsed.name !== candidate.name) {
      throw new Error(`skill file name changed from "${candidate.name}" to "${parsed.name}"`)
    }
    const skill = { ...parsed, sourceId: locator.sourceId, sourceLabel: candidate.source, rank: candidate.rank, filePath: locator.path, dirPath: path.dirname(locator.path) }
    // Keep the definition's invocation identical to the candidate's: a hidden
    // candidate must not become callable through get().
    const invocation = normalizeInvocation(candidate.invocation) ?? policyFor(parsed.name, config)
    return summaryFields(skill, config, true, invocation)
  } catch {
    return undefined
  }
}

/**
 * Create the registry controller.
 * @param {{config: object, logger?: object, watch?: boolean, fsImpl?: object, debounceMs?: number}} options
 */
export function createRegistry({ config, logger, watch = true, fsImpl = fs, debounceMs = 150 }) {
  const state = {
    control: null,
    disposed: false,
    watchers: new Map(),
    timer: null,
    lastScanAt: null,
    lastDiagSig: '',
    lastSources: [],
  }

  function syncWatchers(sources) {
    if (!watch || state.disposed) return
    const wanted = new Map()
    for (const source of sources) {
      if (!source.exists) continue
      wanted.set(source.path, 'dir')
      for (const skill of source.skills) {
        if (skill.filePath !== path.join(source.path, 'SKILL.md')) wanted.set(skill.filePath, 'file')
      }
    }
    for (const [key, watcher] of [...state.watchers.entries()]) {
      if (!wanted.has(key)) {
        try { watcher.close() } catch { /* ignore */ }
        state.watchers.delete(key)
      }
    }
    for (const key of wanted.keys()) {
      if (state.watchers.has(key)) continue
      try {
        const watcher = fsImpl.watch(key, { persistent: false }, () => scheduleInvalidate())
        watcher.on('error', () => { /* a vanished file just stops this watcher; next scan re-syncs */ })
        state.watchers.set(key, watcher)
      } catch { /* missing/permission: no watcher, the next invalidate/rescan can retry */ }
    }
  }

  function scheduleInvalidate() {
    if (state.disposed || !state.control) return
    if (state.timer) clearTimeout(state.timer)
    state.timer = setTimeout(() => {
      state.timer = null
      if (state.disposed || !state.control) return
      try { state.control.invalidate() } catch { /* registry handles invalidation containment */ }
    }, debounceMs)
    if (typeof state.timer.unref === 'function') state.timer.unref()
  }

  function scan(cwd) {
    const scanResult = scanSources(config.sources, { fsImpl })
    state.lastScanAt = new Date().toISOString()
    state.lastSources = scanResult.sources
    syncWatchers(scanResult.sources)
    const sig = JSON.stringify(scanResult.sources.map(s => ({ id: s.id, exists: s.exists, errors: s.errors, warnings: s.warnings })))
    if (sig !== state.lastDiagSig) {
      state.lastDiagSig = sig
      for (const s of scanResult.sources) {
        if (!s.exists && s.errors.length === 0) logSafe(logger, 'warn', 'registry.source', { sourceId: s.id, path: s.path, outcome: 'missing' })
        for (const e of s.errors) logSafe(logger, 'error', 'registry.source', { sourceId: s.id, path: s.path, outcome: 'error', message: e })
        for (const w of s.warnings) logSafe(logger, 'warn', 'registry.skill', { sourceId: s.id, path: w.path, outcome: 'skipped', message: w.message })
      }
    }
    const allow = allowedSkillSet(cwd, config)
    const exposed = scanResult.skills.filter(s => allow === null || allow.has(s.name))
    if (exposed.length === 0 && scanResult.skills.length > 0) {
      // Useful once-per-change diagnostic, not once per model step.
      logSafe(logger, 'debug', 'registry.workspace', { outcome: 'empty', cwd })
    }
    return { scanResult, exposed, allow }
  }

  function providerFor(control) {
    state.control = control
    if (typeof control?.signal?.addEventListener === 'function') {
      control.signal.addEventListener('abort', () => close(), { once: true })
    }
    return {
      name: config.providerName,
      async list(options = {}) {
        if (state.disposed) return []
        const { scanResult, allow } = scan(options?.cwd)
        return scanResult.skills.map(skill => candidateFor(skill, allow, config))
      },
      async get(candidate) {
        if (state.disposed) return undefined
        return loadSkillDefinition(candidate, config, { fsImpl })
      },
    }
  }

  function close() {
    if (state.disposed) return
    state.disposed = true
    if (state.timer) clearTimeout(state.timer)
    state.timer = null
    for (const watcher of state.watchers.values()) {
      try { watcher.close() } catch { /* ignore */ }
    }
    state.watchers.clear()
    state.control = null
  }

  /** Force a deep re-read and invalidate the registry cache (bound command /reload). */
  function invalidate() {
    state.lastDiagSig = ''
    try { state.control?.invalidate?.() } catch { /* ignore */ }
  }

  /** Fresh scan for diagnostics; never mutates the registry's cache directly. */
  function snapshot(cwd) {
    const scanResult = scanSources(config.sources, { fsImpl })
    const allow = allowedSkillSet(cwd, config)
    const rule = matchWorkspaceRule(cwd, config.workspaces)
    return {
      at: new Date().toISOString(),
      cwd: cwd ?? null,
      matchedWorkspace: rule ? rule.path : null,
      allow: allow === null ? '*' : [...allow],
      sources: scanResult.sources,
      skills: scanResult.skills.map(skill => ({
        name: skill.name,
        description: skill.description,
        upstreamVersion: skill.upstreamVersion,
        sourceId: skill.sourceId,
        sourceLabel: skill.sourceLabel,
        kind: skill.kind,
        path: skill.filePath,
        dirPath: skill.dirPath,
        visible: allow === null || allow.has(skill.name),
        policy: policyFor(skill.name, config),
        upstreamInvocation: skill.upstreamInvocation,
        whenToUse: skill.whenToUse,
      })),
    }
  }

  /** Resolve one skill for hook execution (fresh scan; workspace visibility applied). */
  function resolveForHook(name, cwd) {
    const scanResult = scanSources(config.sources, { fsImpl })
    const skill = scanResult.byName.get(name)
    if (!skill) return { available: false, reason: 'missing' }
    if (!isSkillVisible(name, cwd, config)) return { available: false, reason: 'workspace', skill }
    return { available: true, skill }
  }

  return { providerFor, close, invalidate, snapshot, resolveForHook, state }
}
