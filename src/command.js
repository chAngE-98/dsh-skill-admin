/**
 * Human diagnostics command: /skill-admin [help|status|list|sources|hooks|logs [n]|doctor|reload].
 * Read-only except for `reload`, which only invalidates this plugin's catalog cache.
 */
import { existsSync } from 'node:fs'
import { argvForEvent, substituteArgv } from './adapters.js'
import { matchWorkspaceRule } from './config.js'
import { formatLogEntry } from './log.js'
import { PACKAGE_VERSION } from './version.js'

const HELP = [
  'Skill Admin — 通用 Skill Registry 与 Hook 诊断',
  '用法: /skill-admin <子命令>',
  '  status            当前工作区、暴露集合与 autoHooks 总览',
  '  list              当前工作区解析到的 skill 与策略/胜出来源',
  '  sources           来源目录、skill 数、解析错误与警告',
  '  hooks             adapter 有效状态、autoHooks 选择、版本绑定与运行统计',
  '  logs [n]          最近 n 条插件日志（默认 10，最大 50）',
  '  doctor            健康检查（来源/策略/adapter/版本/launcher）',
  '  reload            重扫来源并失效 catalog 缓存（不改配置）',
  '安全提醒: hook 默认关闭；启用后子进程继承当前用户环境与网络，非沙箱。仅对信任的 skill 授权；v2 只在匹配工作区规则的 autoHooks 明确选中时自动运行。',
].join('\n')

function fmtList(list) {
  return Array.isArray(list) && list.length > 0 ? list.join(', ') : '(空)'
}

export function buildCommandDefinition({ ctx, config, registry, runtime, adapters, logger, pluginVersion = PACKAGE_VERSION }) {
  function cwdOf(agent) {
    try {
      const wd = ctx?.get?.('workingDirectory')
      if (wd && agent?.session) return wd.get(agent.session)
    } catch { /* fall through */ }
    return process.cwd()
  }

  async function mergedWinners(cwd) {
    try {
      const merged = await ctx.skills.list({ cwd })
      return new Map((merged ?? []).map(s => [s.name, s.provider]))
    } catch {
      return new Map()
    }
  }

  async function execute(inv) {
    const raw = String(inv?.rawInput ?? '').trim()
    const [first, ...rest] = raw.split(/\s+/)
    const cmd = (first || 'help').toLowerCase()
    const cwd = cwdOf(inv?.agent)

    if (cmd === 'help' || cmd === '--help' || cmd === '-h') return { kind: 'success', text: HELP }

    if (cmd === 'status') {
      const snap = registry.snapshot(cwd)
      const desc = runtime.describe(cwd)
      const rule = matchWorkspaceRule(cwd, config.workspaces)
      const autoSkills = [...new Set((config.workspaces ?? []).flatMap(w => w.autoHooks ?? []))]
      const visible = snap.skills.filter(s => s.visible)
      const defaultSkillsText = config.defaultSkills === '*'
        ? '"*"（全部 skill）'
        : Array.isArray(config.defaultSkills) && config.defaultSkills.length === 0
          ? '[]（不暴露任何 skill）'
          : JSON.stringify(config.defaultSkills)
      const lines = [
        `Skill Admin v${pluginVersion}`,
        `工作目录: ${cwd}`,
        `工作区规则: ${rule ? `${rule.path}（skills=${rule.skills === '*' ? '*' : fmtList(rule.skills)}；autoHooks=${fmtList(rule.autoHooks)}）` : `未命中（defaultSkills=${defaultSkillsText}）`}`,
        `允许集合: ${snap.allow === '*' ? '*' : fmtList(snap.allow)}`,
        `skill: 解析 ${snap.skills.length}，当前工作区暴露 ${visible.length}${visible.length ? `（${visible.map(s => s.name).join(', ')}）` : ''}`,
        `调用策略: 默认 modelInvocable=${config.policy.modelInvocable}, userInvocable=${config.policy.userInvocable}；overrides=${JSON.stringify(config.policy.overrides)}`,
        `hooks: 总开关 ${config.hooks.enabled ? 'ON' : 'OFF'}；自动 hook skill=${fmtList(autoSkills)}（来自 workspaces[].autoHooks）；每 turn 注入上限=${config.hooks.maxAdvisoriesPerTurn}；上下文上限=${config.hooks.maxContextChars} 字符`,
        ...desc.map(d => `adapter ${d.id}: effective=${d.effective ? 'yes' : 'no'} (${d.reason})；config=${d.configEnabled ? 'enabled' : 'disabled'}；版本期望 ${d.expectedVersion} / 实际 ${d.actualVersion ?? 'N/A'}；事件=${fmtList(d.events)}`),
        `日志: ${logger.file}`,
      ]
      return { kind: 'success', text: lines.join('\n') }
    }

    if (cmd === 'list') {
      const snap = registry.snapshot(cwd)
      const winners = await mergedWinners(cwd)
      const lines = [`工作目录: ${cwd}`, `合并后胜出来源（ctx.skills.list）:`, `  ${winners.size ? [...winners.entries()].map(([n, p]) => `${n}=${p}`).join('; ') : '(无)'}`, '本插件解析结果:']
      if (snap.skills.length === 0) lines.push('  （无；检查 sources 与 /skill-admin sources）')
      for (const s of snap.skills) {
        const winner = winners.get(s.name)
        const inv = `model:${s.policy.modelInvocable},user:${s.policy.userInvocable}`
        const upstream = `upstreamInvocation=model:${s.upstreamInvocation.modelInvocable},user:${s.upstreamInvocation.userInvocable}`
        lines.push(`  - ${s.name}${s.upstreamVersion ? '@' + s.upstreamVersion : ''} [source=${s.sourceId}] exposed=${s.visible ? 'yes' : 'no'} ${inv} ${upstream}${winner && winner !== config.providerName ? ` [被 ${winner} 覆盖]` : ''}`)
        lines.push(`      ${s.path}`)
      }
      return { kind: 'success', text: lines.join('\n') }
    }

    if (cmd === 'sources') {
      const snap = registry.snapshot(cwd)
      const lines = [`来源（${snap.sources.length}）:`]
      for (const s of snap.sources) {
        lines.push(`- ${s.id}: ${s.path} | exists=${s.exists} | skills=${s.skillCount ?? s.skills.length} | shadowed=${s.shadowed ?? 0} | errors=${s.errors.length} | warnings=${s.warnings.length}`)
        for (const e of s.errors) lines.push(`    ERROR ${e}`)
        for (const w of s.warnings) lines.push(`    WARN  ${w.message} (${w.path})`)
      }
      return { kind: 'success', text: lines.join('\n') }
    }

    if (cmd === 'hooks') {
      const desc = runtime.describe(cwd)
      if (desc.length === 0) return { kind: 'success', text: '没有加载到 adapter 清单（adapters/*.json）。' }
      const rule = matchWorkspaceRule(cwd, config.workspaces)
      const rules = config.workspaces.length > 0
        ? config.workspaces.map(w => `${w.path} => skills=${w.skills === '*' ? '*' : fmtList(w.skills)} autoHooks=${fmtList(w.autoHooks)}`).join('; ')
        : '(无)'
      const lines = [
        `hooks 总开关: ${config.hooks.enabled ? 'ON' : 'OFF'}（默认关闭；子进程继承环境，非沙箱）`,
        `工作区 autoHooks 规则: ${rules}`,
        `当前工作区: ${cwd}；匹配规则=${rule ? rule.path : '无'}；autoHooks=${fmtList(rule?.autoHooks)}`,
      ]
      for (const d of desc) {
        lines.push(`- ${d.id} (${d.skill}) protocol=${d.protocol}`)
        lines.push(`    effective=${d.effective ? 'yes' : 'no'} reason=${d.reason} configEnabled=${d.configEnabled} hooksEnabled=${d.hooksEnabled} selected=${d.selected ? 'yes' : 'no'}`)
        lines.push(`    version expected=${d.expectedVersion} actual=${d.actualVersion ?? 'N/A'} events=${fmtList(d.events)}`)
        lines.push(`    workspace=${d.workspace ?? '(未匹配)'} autoHooks=${fmtList(d.autoHooks)}`)
        lines.push(`    stats: runs=${d.stats.runs} injected=${d.stats.injected} clean=${d.stats.clean} errors=${d.stats.errors} suppressed=${d.stats.suppressed} aborted=${d.stats.aborted}`)
        if (d.stats.lastRun) lines.push(`    lastRun: ${JSON.stringify(d.stats.lastRun)}`)
        if (d.safety?.unsandboxed || d.safety?.network) lines.push(`    safety: unsandboxed=${d.safety.unsandboxed === true} network=${d.safety.network === true} ${d.safety.note ? '- ' + d.safety.note : ''}`)
      }
      return { kind: 'success', text: lines.join('\n') }
    }

    if (cmd === 'logs') {
      const n = Math.max(1, Math.min(parseInt(rest[0], 10) || 10, 50))
      const entries = logger.tail(n)
      const lines = [`日志: ${logger.file}（最近 ${entries.length} 条）`]
      for (const e of entries) lines.push(formatLogEntry(e))
      return { kind: 'success', text: lines.join('\n') }
    }

    if (cmd === 'doctor') {
      const snap = registry.snapshot(cwd)
      const desc = runtime.describe(cwd)
      const lines = []
      const add = (level, name, msg) => lines.push(`${level.padEnd(4)} ${name}: ${msg}`)
      let fails = 0
      let warns = 0
      for (const s of snap.sources) {
        if (!s.exists) { add('WARN', 'source.' + s.id, `不存在: ${s.path}`); warns++ }
        else add('PASS', 'source.' + s.id, `可读，解析 ${s.skillCount} 个 skill`)
        if (s.errors.length) { add('FAIL', 'source.' + s.id, s.errors.join('; ')); fails++ }
        if (s.warnings.length) { add('WARN', 'source.' + s.id, `${s.warnings.length} 条解析/同名警告（见 /skill-admin sources）`); warns++ }
      }
      const visible = snap.skills.filter(s => s.visible)
      if (visible.length === 0 && snap.skills.length > 0) { add('WARN', 'exposure', '当前工作区没有任何暴露的 skill（检查 workspaces/defaultSkills）'); warns++ }
      else add('PASS', 'exposure', `当前工作区暴露 ${visible.length}/${snap.skills.length}`)
      const policyOk = config.policy.userInvocable === true && config.policy.modelInvocable === false
      if (policyOk) add('PASS', 'policy', '默认仅 /name（modelInvocable=false, userInvocable=true）')
      else { add('WARN', 'policy', `默认策略非仅 /name（model=${config.policy.modelInvocable}, user=${config.policy.userInvocable}）`); warns++ }
      if (!config.hooks.enabled) add('PASS', 'hooks', '总开关关闭（默认安全状态）')
      else { add('WARN', 'hooks', '总开关开启：hook 子进程继承当前环境与网络，非沙箱；确认只对信任的 skill 启用'); warns++ }
      for (const d of desc) {
        const adapter = adapters.find(a => a.id === d.id)
        if (!d.configEnabled) { add('PASS', 'adapter.' + d.id, '未在配置中启用（默认关闭）'); continue }
        if (!d.hooksEnabled) { add('WARN', 'adapter.' + d.id, 'adapter 已启用但 hooks.enabled=false，不会运行'); warns++ }
        if (d.reason === 'version-mismatch') { add('FAIL', 'adapter.' + d.id, `版本不匹配：期望 ${d.expectedVersion}，实际 ${d.actualVersion}`); fails++ }
        else if (d.reason === 'skill-missing') { add('FAIL', 'adapter.' + d.id, `绑定 skill "${d.skill}" 未在来源中找到`); fails++ }
        else if (d.reason === 'skill-not-visible') { add('WARN', 'adapter.' + d.id, `绑定 skill "${d.skill}" 在当前工作区不可见（未在 workspaces[].skills 中启用）`); warns++ }
        else if (d.reason === 'workspace-denied') { add('WARN', 'adapter.' + d.id, '当前工作区没有匹配的 workspaces 规则（默认不启用 skill/hook）'); warns++ }
        else if (d.reason === 'hook-not-selected') { add('WARN', 'adapter.' + d.id, `当前工作区规则未在 autoHooks 中选中 "${d.skill}"（仅手动，不自动运行 hook）`); warns++ }
        else if (d.effective) add('PASS', 'adapter.' + d.id, `effective（skill ${d.actualVersion}，协议 ${d.protocol}）`)
        if (adapter) {
          for (const eventName of ['post-tool', 'turn-stop']) {
            if (!adapter.events[eventName]) continue
            const argv = argvForEvent(adapter, eventName)
            if (!argv) { add('FAIL', 'adapter.' + d.id + '.' + eventName, '当前平台没有命令'); fails++; continue }
            // Substitute with the real skill dir when resolvable; otherwise just report the template.
            const resolved = registry.resolveForHook(adapter.skill, cwd)
            const args = substituteArgv(argv, { skillDir: resolved?.skill?.dirPath ?? '', skillPath: resolved?.skill?.filePath ?? '', workspace: cwd })
            if (args[0].includes('{') || args[0] === '') { add('WARN', 'adapter.' + d.id + '.' + eventName, `命令模板未完全解析: ${args[0]}`); warns++ }
            else if (!existsSync(args[0])) { add('FAIL', 'adapter.' + d.id + '.' + eventName, `launcher 不存在: ${args[0]}`); fails++ }
            else add('PASS', 'adapter.' + d.id + '.' + eventName, `launcher 存在: ${args[0]}`)
          }
        }
      }
      lines.push(`结果: ${fails} FAIL / ${warns} WARN`)
      return { kind: fails > 0 ? 'error' : 'success', text: lines.join('\n') }
    }

    if (cmd === 'reload') {
      registry.invalidate()
      const snap = registry.snapshot(cwd)
      return { kind: 'success', text: `已触发重扫（catalog invalidate）：解析 ${snap.skills.length} 个 skill，当前工作区暴露 ${snap.skills.filter(s => s.visible).length} 个。` }
    }

    return { kind: 'error', text: `未知子命令 "${first}"。\n${HELP}` }
  }

  return {
    name: 'skill-admin',
    description: 'Skill Admin 诊断：registry 来源/暴露/策略、hook adapter 状态与日志',
    input: { hint: '[status|list|sources|hooks|logs [n]|doctor|reload]' },
    async handler(inv) {
      try {
        return await execute(inv)
      } catch (e) {
        return { kind: 'error', text: `skill-admin: ${e?.message ?? String(e)}` }
      }
    },
  }
}
