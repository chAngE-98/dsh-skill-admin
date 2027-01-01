import fs, { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { Readable } from 'node:stream'
import { fileURLToPath } from 'node:url'
import { createLiveConfig } from '../src/config.js'
import { createRegistry } from '../src/registry.js'
import { createManager } from '../src/manager.js'
import { loadAdapters } from '../src/adapters.js'

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
export const TMP_ROOT = join(ROOT, '.tmp')

export function mkTmpDir(prefix = 'test-') {
  mkdirSync(TMP_ROOT, { recursive: true })
  return mkdtempSync(join(TMP_ROOT, prefix))
}

export function rmTmp(dir) {
  try { rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }) } catch { /* best effort */ }
}

export function makeSkill(root, name, {
  description = `Test skill ${name}.`,
  version,
  disableModel = true,
  userInvocable = true,
  whenToUse,
  body = `# ${name}\n\nTest body for ${name}.\n`,
  extraFrontmatter = '',
  flat = false,
} = {}) {
  const lines = ['---', `name: ${name}`, `description: ${description}`]
  if (version !== undefined) lines.push(`version: ${version}`)
  if (disableModel !== undefined) lines.push(`disable-model-invocation: ${disableModel}`)
  if (userInvocable !== undefined) lines.push(`user-invocable: ${userInvocable}`)
  if (whenToUse !== undefined) lines.push(`whenToUse: ${whenToUse}`)
  if (extraFrontmatter) lines.push(extraFrontmatter)
  lines.push('---', '', body)
  if (flat) {
    const file = join(root, `${name}.md`)
    writeFileSync(file, lines.join('\n'), 'utf8')
    return file
  }
  const dir = join(root, name)
  mkdirSync(dir, { recursive: true })
  const file = join(dir, 'SKILL.md')
  writeFileSync(file, lines.join('\n'), 'utf8')
  return file
}

/** Minimal EventEmitter-like fake of the DSH context surface used by apply(). */
export function makeFakeCtx({ cwd, workingDirectory = true, webServer, configEditor, fiber } = {}) {
  const listeners = new Map()
  const registered = []
  const commands = []
  const services = new Map()
  const names = new Set(['commands'])
  const injections = []
  let disposed = false
  const state = {
    disposed: 0,
    invalidated: 0,
    provider: null,
    providerDisposerCalled: false,
    effects: [],
    webServerRoutes: [],
    injectErrors: [],
    injections: 0,
  }

  function makeWebServer() {
    return {
      register(route) {
        state.webServerRoutes.push(route)
        return () => {
          const i = state.webServerRoutes.indexOf(route)
          if (i !== -1) state.webServerRoutes.splice(i, 1)
        }
      },
    }
  }

  function serviceAvailable(name) {
    return names.has(name) && services.get(name) !== undefined
  }

  function disposeInjectRecord(record) {
    record.active = false
    const disposers = record.disposers.splice(0)
    for (const d of disposers.reverse()) {
      try { d?.() } catch { /* ignore */ }
    }
    record.child = null
  }

  function refreshInjections() {
    if (disposed) return
    for (const record of injections) {
      if (record.active) {
        if (!record.deps.every(serviceAvailable)) disposeInjectRecord(record)
        continue
      }
      if (!record.deps.every(serviceAvailable)) continue
      record.active = true
      state.injections++
      const child = {
        get(name) { return names.has(name) ? services.get(name) : undefined },
        effect(fn) {
          const disposer = fn()
          record.disposers.push(disposer)
          return () => {
            const i = record.disposers.indexOf(disposer)
            if (i === -1) return
            record.disposers.splice(i, 1)
            try { disposer?.() } catch { /* ignore */ }
          }
        },
      }
      for (const dep of record.deps) child[dep] = services.get(dep)
      record.child = child
      try {
        record.callback(child)
      } catch (e) {
        state.injectErrors.push(e)
        record.active = false
        record.child = null
      }
    }
  }

  function provideService(name, value) {
    if (disposed) return
    for (const record of injections) {
      if (record.active && record.deps.includes(name)) disposeInjectRecord(record)
    }
    names.add(name)
    if (value === undefined) services.delete(name)
    else services.set(name, value)
    refreshInjections()
  }

  function withdrawService(name) {
    names.delete(name)
    services.delete(name)
    refreshInjections()
  }

  const ctx = {
    skills: {
      registerProvider(create) {
        const control = { signal: new AbortController().signal, invalidate() { state.invalidated++ } }
        state.provider = create(control)
        registered.push(state.provider)
        return () => { state.providerDisposerCalled = true }
      },
    },
    on(event, fn) {
      const list = listeners.get(event) ?? []
      list.push(fn)
      listeners.set(event, list)
      return () => {
        const cur = listeners.get(event) ?? []
        const idx = cur.indexOf(fn)
        if (idx !== -1) cur.splice(idx, 1)
      }
    },
    get(name) {
      if (names.has(name)) return services.get(name)
      return undefined
    },
    effect(fn) {
      const disposer = fn()
      state.effects.push(disposer)
      return () => { try { disposer?.() } catch { /* ignore */ }; state.disposed++ }
    },
    inject(deps, callback) {
      const list = Array.isArray(deps) ? [...deps] : Object.keys(deps ?? {})
      const record = { deps: list, callback, active: false, child: null, disposers: [] }
      injections.push(record)
      refreshInjections()
      return {
        dispose() {
          const i = injections.indexOf(record)
          if (i !== -1) injections.splice(i, 1)
          disposeInjectRecord(record)
        },
      }
    },
  }
  services.set('commands', {
    register(def) { commands.push(def); return () => { const i = commands.indexOf(def); if (i !== -1) commands.splice(i, 1) } },
  })
  if (workingDirectory) {
    names.add('workingDirectory')
    services.set('workingDirectory', {
      get() { return cwd ?? process.cwd() },
      host() { return undefined },
    })
  }
  if (fiber !== undefined) ctx.fiber = fiber
  if (webServer) {
    names.add('webServer')
    services.set('webServer', webServer === true ? makeWebServer() : webServer)
  }
  if (configEditor) {
    names.add('configEditor')
    services.set('configEditor', configEditor)
  }
  return {
    ctx, listeners, commands, state, services,
    provideService,
    withdrawService,
    makeWebServer,
    async emit(event, ...args) { for (const fn of [...(listeners.get(event) ?? [])]) await fn(...args) },
    dispose() {
      if (disposed) return
      disposed = true
      for (const record of injections.splice(0)) disposeInjectRecord(record)
      for (const d of state.effects) { try { d?.() } catch { /* ignore */ } }
      state.effects.length = 0
      state.disposed++
    },
  }
}

export function jsonText(obj) { return JSON.stringify(obj) }

/**
 * Invoke a WebServer route handler with a Readable request and a minimal
 * ServerResponse mock. Returns status, headers, raw body and parsed JSON.
 */
export async function callHandler(handler, { method = 'GET', url = '/', headers = {}, body, peer } = {}) {
  const payload = body === undefined ? undefined : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body))
  const req = Readable.from(payload === undefined ? [] : [payload])
  req.method = method
  req.url = url
  req.headers = {}
  for (const [key, value] of Object.entries(headers)) req.headers[key.toLowerCase()] = value
  if (payload !== undefined && req.headers['content-length'] === undefined) req.headers['content-length'] = String(payload.length)
  const res = {
    statusCode: 200,
    headers: {},
    writableEnded: false,
    setHeader(key, value) { this.headers[key.toLowerCase()] = value },
    getHeader(key) { return this.headers[key.toLowerCase()] },
    end(chunk) {
      this.body = chunk === undefined ? '' : (Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk))
      this.writableEnded = true
    },
  }
  await handler(req, res, peer)
  let json = null
  try { json = JSON.parse(res.body) } catch { /* non-JSON body */ }
  return { status: res.statusCode, headers: res.headers, body: res.body, json }
}

/**
 * Shared harness for Manager/API tests: a temp skill source, a workspace, a
 * live config backed by mutable refs, a fake configEditor that updates those
 * refs (like DSH's configEditor does for volatile fields), and a real registry.
 */
export function makeManagerHarness(opts = {}) {
  const dir = opts.dir ?? mkTmpDir('test-manager-')
  const src = join(dir, 'skills')
  const extra = join(dir, 'extra')
  const ws = join(dir, 'workspace')
  mkdirSync(src, { recursive: true })
  mkdirSync(extra, { recursive: true })
  mkdirSync(ws, { recursive: true })
  if (!opts.skipDefaultSkills) {
    makeSkill(src, 'impeccable', { version: '4.13.22', userInvocable: true, disableModel: true, whenToUse: 'Use for design quality.' })
    makeSkill(src, 'other', { version: '1.0.0', flat: true })
    makeSkill(extra, 'extra-skill', { version: '2.0.0' })
  }
  const homeDir = opts.homeDir ?? join(dir, 'home')
  mkdirSync(homeDir, { recursive: true })
  const baseHooks = {
    enabled: false,
    timeoutMs: 15000,
    maxAdvisoriesPerTurn: 3,
    maxContextChars: 6000,
    logDir: join(dir, 'logs'),
    adapters: { impeccable: { enabled: false } },
  }
  const paths = { dir, src, extra, ws, homeDir }
  const resolveOption = value => (typeof value === 'function' ? value(paths) : value)
  const env = resolveOption(opts.env) ?? process.env
  const initial = {
    sources: resolveOption(opts.sources) ?? [{ id: 'user', path: src, source: 'user-dsh', rank: 350 }],
    workspaces: resolveOption(opts.workspaces) ?? [{ path: ws, skills: ['impeccable'], autoHooks: [] }],
    hooks: { ...baseHooks, ...(opts.hooks ?? {}) },
    defaultSkills: opts.defaultSkills ?? [],
    upstreams: resolveOption(opts.upstreams) ?? {},
  }
  const state = { sources: initial.sources, workspaces: initial.workspaces, hooks: initial.hooks, upstreams: initial.upstreams }
  const refs = {
    sources: { get: () => state.sources },
    workspaces: { get: () => state.workspaces },
    hooks: { get: () => state.hooks },
    upstreams: { get: () => state.upstreams },
  }
  const rawConfig = {
    enabled: true,
    providerName: 'skill-admin',
    sources: refs.sources,
    workspaces: refs.workspaces,
    hooks: refs.hooks,
    upstreams: refs.upstreams,
    policy: opts.policy ?? { modelInvocable: false, userInvocable: true, overrides: {} },
    defaultSkills: initial.defaultSkills,
  }
  const liveConfig = createLiveConfig(rawConfig)
  const logs = []
  const logger = { log(level, event, fields) { logs.push({ level, event, ...fields }) } }
  const registry = createRegistry({ config: liveConfig, logger, watch: false })
  const invalidations = { n: 0 }
  const originalInvalidate = registry.invalidate
  registry.invalidate = () => { invalidations.n++; originalInvalidate() }
  const edits = []
  const editor = {
    async edit(entry, change) {
      const next = change({ ...(opts.rawCurrent ?? {}) })
      edits.push({ entry, patch: next })
      if (opts.onEdit) await opts.onEdit(next)
      if ('sources' in next) state.sources = next.sources
      if ('workspaces' in next) state.workspaces = next.workspaces
      if ('hooks' in next) state.hooks = next.hooks
      if ('upstreams' in next) state.upstreams = next.upstreams
    },
  }
  let ctx
  if (opts.ctx === null) ctx = null
  else if (opts.ctx !== undefined) ctx = opts.ctx
  else {
    ctx = {
      get(name) { return name === 'configEditor' ? editor : undefined },
      fiber: { entry: opts.entry ?? { id: 'skill-admin' } },
    }
  }
  const adapters = opts.adapters ?? loadAdapters(join(ROOT, 'adapters')).adapters
  const manager = createManager({
    ctx,
    config: liveConfig,
    registry,
    adapters,
    logger,
    fsImpl: opts.fsImpl ?? fs,
    homeDir,
    env,
    now: opts.now ?? (() => new Date('2026-12-30T01:02:03.456Z')),
    maxFiles: opts.maxFiles ?? 2000,
    maxBytes: opts.maxBytes ?? 100 * 1024 * 1024,
    fetchImpl: opts.fetchImpl,
    timeoutMs: opts.timeoutMs,
    renameRetries: opts.renameRetries,
    renameRetryDelayMs: opts.renameRetryDelayMs,
  })
  return {
    dir, src, extra, ws, homeDir, env, ctx, state, refs, rawConfig, liveConfig, registry, manager,
    adapters, edits, logs, logger, editor, invalidations,
    cleanup() {
      try { registry.close() } catch { /* ignore */ }
      rmTmp(dir)
    },
  }
}
