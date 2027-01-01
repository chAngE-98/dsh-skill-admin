/**
 * Skill Admin — DSH plugin Host entry (the browser half lives in client.js).
 * Registers a generic multi-source skill provider with workspace visibility and
 * a unified manual-only invocation policy, plus an opt-in hook runtime driven
 * by declarative adapters, diagnostics command, Web JSON API and Manager.
 */
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import Schema from '@deepseek-ai/schemastery'
import { createLiveConfig, DEFAULT_SOURCE } from './src/config.js'
import { createRegistry } from './src/registry.js'
import { loadAdapters } from './src/adapters.js'
import { createLogger } from './src/log.js'
import { createHookRuntime } from './src/hook-runtime.js'
import { buildCommandDefinition } from './src/command.js'
import { createManager } from './src/manager.js'
import { registerApi } from './src/api.js'
import { PACKAGE_VERSION } from './src/version.js'

export const name = 'skill-admin'
export const inject = ['skills']

export const Config = Schema.object({
  enabled: Schema.boolean().default(true).description('启用 Skill Admin（false 时不注册任何 provider/命令/监听）'),
  providerName: Schema.string().default('skill-admin').description('ctx.skills 的 provider 名称（不能是 runtime）'),
  sources: Schema.array(Schema.object({
    id: Schema.string().required().description('来源标识（唯一，诊断用）'),
    path: Schema.string().required().description('来源目录；支持 ~ 与 $ENV/%ENV%'),
    source: Schema.string().default('user-dsh').description('技能 source 标签'),
    rank: Schema.number().default(DEFAULT_SOURCE.rank).description('候选 rank（越小越优先；native user-dsh=400）'),
  })).default([{ id: DEFAULT_SOURCE.id, path: DEFAULT_SOURCE.path, source: DEFAULT_SOURCE.source, rank: DEFAULT_SOURCE.rank }]).volatile().description('多来源列表，靠前者同名优先（volatile：面板修改无需重启）'),
  policy: Schema.object({
    modelInvocable: Schema.boolean().default(false).description('模型是否可经 skill 工具/目录主动加载（默认 false）'),
    userInvocable: Schema.boolean().default(true).description('用户是否可 /name 调用（默认 true）'),
    overrides: Schema.dict(Schema.object({
      modelInvocable: Schema.boolean(),
      userInvocable: Schema.boolean(),
    })).default({}).description('按 skill 名覆盖调用策略'),
  }).default({}).description('统一调用策略（默认仅 /name）'),
  workspaces: Schema.array(Schema.object({
    path: Schema.string().required().description('工作区目录（含子目录）'),
    skills: Schema.union([Schema.const('*'), Schema.array(Schema.string())]).required().description('暴露的 skill 名列表，或 "*" 全部'),
    autoHooks: Schema.array(Schema.string()).default([]).description('在此工作区自动运行 hook 的 skill 名（须同时出现在 skills 中）'),
  })).default([]).volatile().description('按工作区决定暴露哪些 skill 与自动运行哪些 hook（命中时只用该条 rules；默认不暴露）'),
  defaultSkills: Schema.union([Schema.const('*'), Schema.array(Schema.string())]).default([]).description('未命中 workspaces 时的默认暴露集合（v2 默认空 = 默认拒绝；"*" 为显式覆盖）'),
  hooks: Schema.object({
    enabled: Schema.boolean().default(false).description('Hook 总开关（默认关闭）'),
    timeoutMs: Schema.number().default(15000).description('hook 子进程默认超时（毫秒）'),
    maxAdvisoriesPerTurn: Schema.number().default(3).description('每 turn 最多注入模型的提醒数'),
    maxContextChars: Schema.number().default(6000).description('单次注入上下文字符上限'),
    logDir: Schema.string().default('~/.dsh/skill-admin/logs').description('NDJSON 日志目录'),
    adapters: Schema.dict(Schema.object({
      enabled: Schema.boolean().default(false).description('按 adapter/skill 显式授权'),
    })).default({}).description('按 adapter id 的启用配置（由 workspaces[].autoHooks 并集派生）'),
  }).default({}).volatile().description('Hook Runtime 配置（默认关闭；子进程继承环境、非沙箱；volatile：面板修改无需重启）'),
  upstreams: Schema.dict(Schema.any()).default({}).volatile().description('按 skill 名记录上游来源与本地基线（volatile：面板修改无需重启；无条目 = 本地自维护）'),
})

const PACKAGE_DIR = dirname(fileURLToPath(import.meta.url))

export function apply(ctx, rawConfig) {
  // sources/workspaces/hooks are volatile refs; the live proxy resolves them on
  // every property read so configEditor writes take effect without a restart.
  const config = createLiveConfig(rawConfig)
  if (!config.enabled) return

  const logger = createLogger({ logDir: config.hooks.logDir })
  const loaded = loadAdapters(join(PACKAGE_DIR, 'adapters'))
  for (const err of loaded.errors) logger.log('error', 'adapter.manifest', { outcome: 'error', path: err.path, message: err.message })
  const adapters = loaded.adapters
  const registry = createRegistry({ config, logger, watch: true })
  const runtime = createHookRuntime({ ctx, config, adapters, registry, logger })
  const manager = createManager({ ctx, config, registry, adapters, logger, version: PACKAGE_VERSION })

  ctx.effect(() => {
    const disposeProvider = ctx.skills.registerProvider(control => registry.providerFor(control))
    const offPost = ctx.on('tools/post-execute', async (exec, result, next) => {
      let ours = []
      try { ours = await runtime.postTool(exec, result) } catch { ours = [] }
      const downstream = await next()
      if (!ours || ours.length === 0) return downstream
      const theirs = Array.isArray(downstream?.additionalContexts) ? downstream.additionalContexts : []
      return { ...downstream, additionalContexts: [...ours, ...theirs] }
    })
    const offStop = ctx.on('agent/turn-stopping', async (payload) => {
      try { await runtime.turnStopping(payload) } catch { /* runtime logs and never throws into the turn */ }
    })
    const offClaim = ctx.on('agent/inbox/claimed', (payload) => {
      try { runtime.claimed(payload) } catch { /* ignore */ }
    })
    let offCommand = null
    try {
      const commands = ctx.get?.('commands')
      if (commands) {
        const definition = buildCommandDefinition({ ctx, config, registry, runtime, adapters, logger, pluginVersion: PACKAGE_VERSION })
        offCommand = commands.register(definition)
      }
    } catch (e) {
      logger.log('warn', 'command.register', { outcome: 'error', message: e?.message ?? String(e) })
    }
    // The WebServer service may be provided after this plugin activates (Web
    // profile composition order), so wait for it with Cordis optional inject
    // instead of checking ctx.get('webServer') once during apply. In headless
    // profiles the callback simply never runs.
    let disposeApi = null
    function startApi(webServer) {
      if (!webServer || typeof webServer.register !== 'function') {
        logger.log('warn', 'api.register', { outcome: 'error', message: 'webServer service has no register()' })
        return null
      }
      try {
        const dispose = registerApi({ webServer, manager, logger })
        logger.log('info', 'api.start', { path: '/skill-admin/api', auth: 'required' })
        return dispose
      } catch (e) {
        logger.log('warn', 'api.register', { outcome: 'error', message: e?.message ?? String(e) })
        return null
      }
    }
    if (typeof ctx.inject === 'function') {
      ctx.inject(['webServer'], (webCtx) => {
        webCtx.effect(() => {
          const dispose = startApi(webCtx.webServer)
          disposeApi = dispose
          return () => {
            try { dispose?.() } catch { /* ignore */ }
            if (disposeApi === dispose) disposeApi = null
          }
        })
      })
    } else {
      // Minimal non-Cordis contexts (legacy tests/callers) without inject().
      const webServer = ctx.get?.('webServer')
      if (webServer && typeof webServer.register === 'function') disposeApi = startApi(webServer)
      else logger.log('debug', 'api.register', { outcome: 'skipped', message: 'webServer service is unavailable' })
    }
    logger.log('info', 'plugin.start', {
      version: PACKAGE_VERSION,
      providerName: config.providerName,
      sources: config.sources.map(s => s.id),
      hooksEnabled: config.hooks.enabled,
      adapters: adapters.map(a => a.id),
      adapterManifestErrors: loaded.errors.length,
    })
    return () => {
      try { offPost?.() } catch { /* ignore */ }
      try { offStop?.() } catch { /* ignore */ }
      try { offClaim?.() } catch { /* ignore */ }
      try { offCommand?.() } catch { /* ignore */ }
      try { disposeProvider?.() } catch { /* ignore */ }
      try { disposeApi?.() } catch { /* ignore */ }
      disposeApi = null
      registry.close()
    }
  })
}
