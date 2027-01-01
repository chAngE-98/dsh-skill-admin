import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { apply, Config } from '../index.js'
import { mkTmpDir, rmTmp, makeSkill, makeFakeCtx, callHandler } from './helpers.js'

function fixture({ hooks = { enabled: false }, workspaceSkills = ['impeccable'], autoHooks = [] } = {}) {
  const dir = mkTmpDir('test-index-')
  const src = join(dir, 'skills')
  const ws = join(dir, 'workspace')
  const impDir = join(src, 'impeccable')
  mkdirSync(ws, { recursive: true })
  makeSkill(src, 'impeccable', { version: '4.13.22', userInvocable: true, disableModel: true, body: '# Impeccable\ninstructions\n' })
  makeSkill(src, 'other-skill', { version: '1.0.0', userInvocable: true, disableModel: true })
  const fake = makeFakeCtx({ cwd: ws })
  const logDir = join(dir, 'logs')
  const config = {
    sources: [{ id: 'test', path: src, source: 'user-dsh', rank: 350 }],
    workspaces: [{ path: ws, skills: workspaceSkills, autoHooks }],
    defaultSkills: [],
    hooks: { ...hooks, logDir },
  }
  return { dir, src, ws, impDir, fake, config, logDir }
}

const agent = { id: 'agent-index', session: { id: 'session-index' } }
const signal = new AbortController().signal
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Same guard as hook-runtime.test.js: DSH rejects steered messages missing id or role (422). */
function assertSteeredUserMessage(msg, { text, summary }) {
  assert.equal(msg.role, 'user', 'steered message must have role=user')
  assert.equal(typeof msg.id, 'string', 'steered message must have a string id')
  assert.match(msg.id, UUID_RE, 'steered message id must be a UUID')
  assert.deepEqual(msg.content, [{ type: 'text', text }])
  assert.equal(msg.source.kind, 'skill-admin')
  assert.equal(msg.source.form, 'notice')
  assert.equal(msg.source.summary, summary)
}

test('apply registers provider, listeners and the /skill-admin command; dispose cleans them up', async () => {
  const f = fixture()
  try {
    apply(f.fake.ctx, f.config)
    assert.ok(f.fake.state.provider, 'provider registered')
    const list = await f.fake.state.provider.list({ cwd: f.ws })
    assert.deepEqual(list.map(s => s.name), ['impeccable', 'other-skill'], 'all parsed skills are candidates')
    const impeccable = list.find(s => s.name === 'impeccable')
    const hidden = list.find(s => s.name === 'other-skill')
    assert.deepEqual(impeccable.invocation, { modelInvocable: false, userInvocable: true })
    assert.deepEqual(hidden.invocation, { modelInvocable: false, userInvocable: false })
    assert.equal(impeccable.provider, 'skill-admin')
    assert.equal((await f.fake.state.provider.get(impeccable)).content, '# Impeccable\ninstructions')
    const hiddenDef = await f.fake.state.provider.get(hidden)
    assert.ok(hiddenDef, 'hidden candidate definition still loads')
    assert.deepEqual(hiddenDef.invocation, { modelInvocable: false, userInvocable: false })
    assert.deepEqual([...f.fake.listeners.keys()].sort(), ['agent/inbox/claimed', 'agent/turn-stopping', 'tools/post-execute'])
    assert.equal(f.fake.commands.length, 1)
    assert.equal(f.fake.commands[0].name, 'skill-admin')

    const run = input => f.fake.commands[0].handler({ commandId: 'c1', agent, rawInput: input, attachments: [], signal })
    const help = await run('help')
    assert.equal(help.kind, 'success')
    assert.match(help.text, /Skill Admin/)
    const status = await run('status')
    assert.equal(status.kind, 'success')
    assert.match(status.text, /hooks: 总开关 OFF/)
    assert.match(status.text, /impeccable/)
    const listOut = await run('list')
    assert.equal(listOut.kind, 'success')
    assert.match(listOut.text, /impeccable@4\.13\.22/)
    assert.match(listOut.text, /exposed=yes/)
    assert.match(listOut.text, /model:false,user:true/)
    assert.match(listOut.text, /other-skill@1\.0\.0 \[source=test\] exposed=no/)
    const sources = await run('sources')
    assert.match(sources.text, /test:/)
    assert.match(sources.text, /skills=2/)
    const hooks = await run('hooks')
    assert.match(hooks.text, /hooks 总开关: OFF/)
    assert.match(hooks.text, /version expected=4\.13\.22 actual=4\.13\.22/)
    assert.match(hooks.text, /effective=no reason=hooks-disabled/)
    const logs = await run('logs 5')
    assert.equal(logs.kind, 'success')
    assert.match(logs.text, /plugin\.start|adapter\.manifest/)
    const doctor = await run('doctor')
    assert.match(doctor.text, /PASS source\.test/)
    assert.match(doctor.text, /PASS hooks: 总开关关闭/)
    const reload = await run('reload')
    assert.equal(reload.kind, 'success')
    assert.ok(f.fake.state.invalidated > 0)
    const unknown = await run('bogus')
    assert.equal(unknown.kind, 'error')
    assert.match(unknown.text, /未知子命令/)

    // Hooks are disabled: the post-execute listener must delegate unchanged.
    const downstream = { kind: 'accept', additionalContexts: [{ id: 'd', role: 'user', content: [{ type: 'text', text: 'downstream' }], source: { kind: 'user' } }] }
    let nextCalled = 0
    const decision = await f.fake.listeners.get('tools/post-execute')[0](
      { name: 'edit', agent, arguments: { file_path: join(f.ws, 'a.tsx') }, signal },
      { isError: false },
      async () => { nextCalled++; return downstream },
    )
    assert.equal(nextCalled, 1)
    assert.equal(decision, downstream)
    await f.fake.emit('agent/turn-stopping', { agent, turn: 1, signal })

    f.fake.dispose()
    assert.equal(f.fake.state.providerDisposerCalled, true)
    assert.equal(f.fake.listeners.get('tools/post-execute').length, 0)
    assert.equal(f.fake.listeners.get('agent/turn-stopping').length, 0)
    assert.equal(f.fake.listeners.get('agent/inbox/claimed').length, 0)
    assert.equal(f.fake.commands.length, 0)
  } finally {
    f.fake.dispose()
    rmTmp(f.dir)
  }
})

test('enabled:false registers nothing', () => {
  const f = fixture()
  try {
    apply(f.fake.ctx, { ...f.config, enabled: false })
    assert.equal(f.fake.state.provider, null)
    assert.equal(f.fake.listeners.size, 0)
    assert.equal(f.fake.commands.length, 0)
    assert.equal(f.fake.state.effects.length, 0)
  } finally { rmTmp(f.dir) }
})

test('live event wiring: post-execute merges our context ahead of downstream and turn-stopping steers once per turn', { skip: process.platform !== 'win32' }, async () => {
  const f = fixture({ hooks: { enabled: true, adapters: { impeccable: { enabled: true } } }, autoHooks: ['impeccable'] })
  try {
    // Install a fake skill launcher that speaks the same Claude-style hook JSON as the real engine.
    const scripts = join(f.impDir, 'scripts')
    mkdirSync(scripts, { recursive: true })
    writeFileSync(join(scripts, 'fake-hook.cjs'), [
      "let s='';process.stdin.setEncoding('utf8');process.stdin.on('data',d=>s+=d);",
      "process.stdin.on('end',()=>{const p=JSON.parse(s);const text=p.hook_event_name==='Stop'?'[impeccable@1] fake deep finding':'[impeccable@1] fake edit finding';",
      "process.stdout.write(JSON.stringify({hookSpecificOutput:{hookEventName:p.hook_event_name,additionalContext:text}}))})",
    ].join('\n'), 'utf8')
    writeFileSync(join(scripts, 'impeccable.cmd'), `@echo off\r\n"${process.execPath}" "%~dp0fake-hook.cjs"\r\n`, 'utf8')
    apply(f.fake.ctx, f.config)
    const steered = []
    const liveAgent = { id: 'agent-live', session: { id: 'session-live' }, steer(msg) { steered.push(msg) } }
    const claimed = f.fake.listeners.get('agent/inbox/claimed')[0]
    claimed({ agent: liveAgent, turn: 1, message: { id: 'm1' } })
    const downstreamMsg = { id: 'down', role: 'user', content: [{ type: 'text', text: 'downstream' }], source: { kind: 'user' } }
    const post = f.fake.listeners.get('tools/post-execute')[0]
    const makeExec = (file, tool = 'edit') => ({ name: tool, agent: liveAgent, arguments: { file_path: join(f.ws, file) }, signal: new AbortController().signal, parent: undefined })
    const decision = await post(makeExec('src/App.tsx'), { isError: false }, async () => ({ kind: 'accept', additionalContexts: [downstreamMsg] }))
    assert.equal(decision.kind, 'accept')
    assert.equal(decision.additionalContexts.length, 2)
    assert.equal(decision.additionalContexts[0].source.kind, 'skill-admin')
    assert.match(decision.additionalContexts[0].content[0].text, /fake edit finding/)
    assert.equal(decision.additionalContexts[1], downstreamMsg)

    // A malformed tool call / read is not affected by our listener.
    const readDecision = await post(makeExec('src/App.tsx', 'read'), { isError: false }, async () => ({ kind: 'accept' }))
    assert.deepEqual(readDecision, { kind: 'accept' })
    assert.equal(steered.length, 0)

    // turn-stopping deep scan steers once with a complete UserMessage, and repeats in the same turn do not steer again.
    const deepSummary = 'impeccable: turn-end findings'
    await f.fake.emit('agent/turn-stopping', { agent: liveAgent, turn: 1, signal })
    assert.equal(steered.length, 1)
    assertSteeredUserMessage(steered[0], { text: '[impeccable@1] fake deep finding', summary: deepSummary })
    await f.fake.emit('agent/turn-stopping', { agent: liveAgent, turn: 1, signal })
    assert.equal(steered.length, 1)

    // Next turn is re-armed.
    claimed({ agent: liveAgent, turn: 2, message: { id: 'm2' } })
    await post(makeExec('src/App2.tsx'), { isError: false }, async () => ({ kind: 'accept' }))
    const second = await (async () => {
      // The previous post's context dedupe resets per turn; a new turn produces a fresh injection.
      await f.fake.emit('agent/turn-stopping', { agent: liveAgent, turn: 2, signal })
      return steered.length
    })()
    assert.equal(second, 2)
    assertSteeredUserMessage(steered[1], { text: '[impeccable@1] fake deep finding', summary: deepSummary })
    const lastCommand = await f.fake.commands[0].handler({ commandId: 'c2', agent: liveAgent, rawInput: 'hooks', attachments: [], signal })
    assert.match(lastCommand.text, /injected=4/)
    assert.match(lastCommand.text, /effective=yes/)
  } finally {
    f.fake.dispose()
    rmTmp(f.dir)
  }
})

test('status reports the actual defaultSkills value when no workspace rule matches', async () => {
  const f = fixture()
  try {
    const cwd = join(f.dir, 'unmatched-workspace')
    mkdirSync(cwd, { recursive: true })
    const cases = [
      ['*', /未命中（defaultSkills="\*"（全部 skill））/],
      [['impeccable'], /未命中（defaultSkills=\["impeccable"\]）/],
      [[], /未命中（defaultSkills=\[\]（不暴露任何 skill））/],
    ]
    for (const [defaultSkills, pattern] of cases) {
      const fake = makeFakeCtx({ cwd })
      try {
        apply(fake.ctx, { ...f.config, defaultSkills })
        const out = await fake.commands[0].handler({
          commandId: `c-status-${JSON.stringify(defaultSkills)}`,
          agent,
          rawInput: 'status',
          attachments: [],
          signal,
        })
        assert.equal(out.kind, 'success')
        assert.match(out.text, pattern)
        assert.equal(out.text.includes('不暴露任何 skill'), JSON.stringify(defaultSkills) === '[]')
      } finally {
        fake.dispose()
      }
    }
  } finally {
    rmTmp(f.dir)
  }
})

test('webServer present: registers /skill-admin/api with default auth and disposes with the plugin', () => {
  const f = fixture()
  const fake = makeFakeCtx({
    cwd: f.ws,
    webServer: true,
    fiber: { entry: { id: 'skill-admin' } },
    configEditor: { async edit(_entry, change) { return change({}) } },
  })
  const logDir = join(f.dir, 'logs-api')
  try {
    // Capture logger events via the plugin log file after apply.
    apply(fake.ctx, { ...f.config, hooks: { ...f.config.hooks, logDir } })
    assert.equal(fake.state.webServerRoutes.length, 1)
    const route = fake.state.webServerRoutes[0]
    assert.equal(route.kind, 'prefix')
    assert.equal(route.path, '/skill-admin/api')
    assert.equal(typeof route.handler, 'function')
    assert.equal(route.auth, undefined, 'default WebServer auth (required) must apply')
    assert.equal(fake.commands.length, 1)
    fake.dispose()
    assert.equal(fake.state.webServerRoutes.length, 0, 'route registration must be disposed')
  } finally {
    fake.dispose()
    rmTmp(f.dir)
  }
})

test('Config schema v2 marks sources/workspaces/hooks volatile and tolerates legacy whitelist keys', async () => {
  const f = fixture()
  const logDir = join(f.dir, 'logs-schema')
  try {
    const defaults = Config({})
    assert.equal(typeof defaults.sources.get, 'function')
    assert.equal(typeof defaults.workspaces.get, 'function')
    assert.equal(typeof defaults.hooks.get, 'function')
    assert.deepEqual(defaults.defaultSkills, [])
    assert.deepEqual(defaults.sources.get(), [{ id: 'user', path: '~/.dsh/skills', source: 'user-dsh', rank: 350 }])
    assert.deepEqual(defaults.workspaces.get(), [])
    assert.equal('workspaces' in defaults.hooks.get(), false)

    const resolved = Config({
      sources: [{ id: 'test', path: f.src, source: 'user-dsh', rank: 350 }],
      workspaces: [{ path: f.ws, skills: ['impeccable'], autoHooks: ['impeccable'] }],
      defaultSkills: [],
      hooks: {
        enabled: true,
        logDir,
        workspaces: ['C:\\legacy'],
        adapters: { impeccable: { enabled: true, workspaces: ['C:\\legacy'] } },
      },
    })
    assert.equal(typeof resolved.sources.get, 'function')
    assert.equal(typeof resolved.workspaces.get, 'function')
    assert.equal(typeof resolved.hooks.get, 'function')
    assert.equal(Array.isArray(resolved.defaultSkills), true)
    assert.deepEqual(resolved.workspaces.get()[0].autoHooks, ['impeccable'])
    // Old keys still exist in the raw schema value but are ignored by normalizeConfig/runtime.
    assert.ok(JSON.stringify(resolved.hooks.get()).includes('legacy'))

    const fake = makeFakeCtx({ cwd: f.ws })
    apply(fake.ctx, resolved)
    const list = await fake.state.provider.list({ cwd: f.ws })
    assert.deepEqual(list.map(s => s.name), ['impeccable', 'other-skill'])
    assert.deepEqual(list.find(s => s.name === 'impeccable').invocation, { modelInvocable: false, userInvocable: true })
    assert.deepEqual(list.find(s => s.name === 'other-skill').invocation, { modelInvocable: false, userInvocable: false })
    const out = await fake.commands[0].handler({ commandId: 'c-schema', agent, rawInput: 'hooks', attachments: [], signal })
    assert.match(out.text, /effective=yes reason=ok/)
    assert.match(out.text, /selected=yes/)
    assert.doesNotMatch(out.text, /legacy/)
    fake.dispose()
  } finally {
    rmTmp(f.dir)
  }
})

test('webServer absent: plugin still works without registering the API', async () => {
  const f = fixture()
  const logDir = join(f.dir, 'logs-headless')
  try {
    apply(f.fake.ctx, { ...f.config, hooks: { ...f.config.hooks, logDir } })
    assert.equal(f.fake.state.webServerRoutes.length, 0)
    assert.equal(f.fake.state.injections, 0, 'inject callback has not run')
    assert.ok(f.fake.state.provider, 'provider registers without webServer')
    const list = await f.fake.state.provider.list({ cwd: f.ws })
    assert.deepEqual(list.map(s => s.name), ['impeccable', 'other-skill'])
    for (const s of list) {
      if (s.name === 'impeccable') assert.deepEqual(s.invocation, { modelInvocable: false, userInvocable: true })
      else assert.deepEqual(s.invocation, { modelInvocable: false, userInvocable: false })
    }
  } finally {
    f.fake.dispose()
    rmTmp(f.dir)
  }
})

test('API registration waits for an optional webServer service via ctx.inject and cleans up', async () => {
  const f = fixture()
  const logDir = join(f.dir, 'logs-inject')
  const fake = makeFakeCtx({
    cwd: f.ws,
    fiber: { entry: { id: 'skill-admin' } },
    configEditor: { async edit(_entry, change) { return change({}) } },
  })
  try {
    apply(fake.ctx, { ...f.config, hooks: { ...f.config.hooks, logDir } })
    assert.equal(fake.state.webServerRoutes.length, 0, 'no route before webServer exists')
    assert.equal(fake.state.injections, 0, 'inject callback waits for the service')
    const server = fake.makeWebServer()
    fake.provideService('webServer', server)
    assert.equal(fake.state.injections, 1, 'inject callback runs once webServer is provided')
    assert.equal(fake.state.webServerRoutes.length, 1)
    const route = fake.state.webServerRoutes[0]
    assert.equal(route.kind, 'prefix')
    assert.equal(route.path, '/skill-admin/api')
    assert.equal(typeof route.handler, 'function')
    assert.equal(route.auth, undefined, 'default WebServer auth (required) must apply')
    const logText = readFileSync(join(logDir, 'skill-admin.jsonl'), 'utf8')
    assert.match(logText, /api\.start/)
    assert.doesNotMatch(logText, /api\.register/, 'no misleading skip log when registration succeeds later')
    // Service withdrawal disposes the route; re-providing registers it again.
    fake.withdrawService('webServer')
    assert.equal(fake.state.webServerRoutes.length, 0, 'route disposed when webServer is withdrawn')
    fake.provideService('webServer', fake.makeWebServer())
    assert.equal(fake.state.webServerRoutes.length, 1, 'route re-registered when webServer returns')
    assert.equal(fake.state.injections, 2)
    // Provider still works while the API waits/registers.
    const list = await fake.state.provider.list({ cwd: f.ws })
    assert.deepEqual(list.map(s => s.name), ['impeccable', 'other-skill'])
  } finally {
    fake.dispose()
    assert.equal(fake.state.webServerRoutes.length, 0, 'plugin dispose removes the route')
    rmTmp(f.dir)
  }
})

test('API route disposes with the plugin when webServer arrived after apply', () => {
  const f = fixture()
  const fake = makeFakeCtx({
    cwd: f.ws,
    fiber: { entry: { id: 'skill-admin' } },
    configEditor: { async edit(_entry, change) { return change({}) } },
  })
  try {
    apply(fake.ctx, { ...f.config, hooks: { ...f.config.hooks, logDir: join(f.dir, 'logs-inject2') } })
    assert.equal(fake.state.webServerRoutes.length, 0)
    fake.provideService('webServer', fake.makeWebServer())
    assert.equal(fake.state.webServerRoutes.length, 1)
    fake.dispose()
    assert.equal(fake.state.webServerRoutes.length, 0, 'dispose after late registration removes the route')
    fake.provideService('webServer', fake.makeWebServer())
    assert.equal(fake.state.webServerRoutes.length, 0, 'disposed plugin never registers again')
  } finally {
    fake.dispose()
    rmTmp(f.dir)
  }
})

test('volatile refs + configEditor writes take effect live through the HTTP API (no restart)', async () => {
  const f = fixture()
  let sources = [{ id: 'test', path: f.src, source: 'user-dsh', rank: 350 }]
  let workspaces = [{ path: f.ws, skills: [], autoHooks: [] }]
  let hooks = { enabled: false, logDir: f.logDir, adapters: { impeccable: { enabled: false } } }
  const rawConfig = {
    enabled: true,
    providerName: 'skill-admin',
    sources: { get: () => sources },
    workspaces: { get: () => workspaces },
    hooks: { get: () => hooks },
    policy: { modelInvocable: false, userInvocable: true, overrides: {} },
    defaultSkills: [],
  }
  const patches = []
  const editor = {
    async edit(entry, change) {
      assert.deepEqual(entry, { id: 'skill-admin' })
      const next = change({})
      patches.push(next)
      if ('sources' in next) sources = next.sources
      if ('workspaces' in next) workspaces = next.workspaces
      if ('hooks' in next) hooks = next.hooks
    },
  }
  const fake = makeFakeCtx({ cwd: f.ws, webServer: true, configEditor: editor, fiber: { entry: { id: 'skill-admin' } } })
  try {
    apply(fake.ctx, rawConfig)
    // Default deny: workspace rule has no skills; all parsed skills remain as hidden candidates.
    const banned = await fake.state.provider.list({ cwd: f.ws })
    assert.deepEqual(banned.map(s => s.name), ['impeccable', 'other-skill'])
    for (const s of banned) assert.deepEqual(s.invocation, { modelInvocable: false, userInvocable: false })
    const route = fake.state.webServerRoutes[0]
    assert.ok(route, 'API route registered')

    const enableSkill = await callHandler(route.handler, {
      method: 'POST',
      url: '/skill-admin/api/action',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'set-skill', skill: 'impeccable', workspacePath: f.ws, enabled: true }),
    })
    assert.equal(enableSkill.status, 200)
    assert.equal(enableSkill.json.ok, true)
    assert.deepEqual(enableSkill.json.state.workspaces[0].skills, ['impeccable'])
    assert.deepEqual(enableSkill.json.state.workspaces[0].autoHooks, [])
    // The live registry provider exposes the skill now, without restarting the plugin.
    const visibleList = await fake.state.provider.list({ cwd: f.ws })
    assert.deepEqual(visibleList.map(s => s.name), ['impeccable', 'other-skill'])
    assert.deepEqual(visibleList.find(s => s.name === 'impeccable').invocation, { modelInvocable: false, userInvocable: true })
    assert.deepEqual(visibleList.find(s => s.name === 'other-skill').invocation, { modelInvocable: false, userInvocable: false })

    const enableHook = await callHandler(route.handler, {
      method: 'POST',
      url: '/skill-admin/api/action',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'set-hook', skill: 'impeccable', workspacePath: f.ws, automatic: true }),
    })
    assert.equal(enableHook.status, 200)
    assert.deepEqual(enableHook.json.state.workspaces[0].autoHooks, ['impeccable'])
    assert.equal(enableHook.json.state.config.hooksEnabled, true)
    assert.equal(enableHook.json.state.adapters[0].configEnabled, true)
    // Hook gating reads the updated refs: adapter is now effective in this workspace.
    const hooksOut = await fake.commands[0].handler({ commandId: 'c-live', agent, rawInput: 'hooks', attachments: [], signal })
    assert.match(hooksOut.text, /effective=yes reason=ok/)
    assert.match(hooksOut.text, /selected=yes/)

    // Turning the hook back to manual leaves the skill visible ("仅手动").
    const disableHook = await callHandler(route.handler, {
      method: 'POST',
      url: '/skill-admin/api/action',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'set-hook', skill: 'impeccable', workspacePath: f.ws, automatic: false }),
    })
    assert.equal(disableHook.status, 200)
    assert.deepEqual(disableHook.json.state.workspaces[0].skills, ['impeccable'])
    assert.deepEqual(disableHook.json.state.workspaces[0].autoHooks, [])
    assert.equal(disableHook.json.state.config.hooksEnabled, false)
    assert.equal(disableHook.json.state.adapters[0].configEnabled, false)
    const manualList = await fake.state.provider.list({ cwd: f.ws })
    assert.deepEqual(manualList.map(s => s.name), ['impeccable', 'other-skill'])
    assert.deepEqual(manualList.find(s => s.name === 'impeccable').invocation, { modelInvocable: false, userInvocable: true })
    assert.deepEqual(manualList.find(s => s.name === 'other-skill').invocation, { modelInvocable: false, userInvocable: false })
    const hooksAfter = await fake.commands[0].handler({ commandId: 'c-live2', agent, rawInput: 'hooks', attachments: [], signal })
    assert.match(hooksAfter.text, /effective=no reason=hooks-disabled/)
    assert.ok(patches.some(p => Object.keys(p).sort().join(',') === 'hooks,workspaces'))
  } finally {
    fake.dispose()
    rmTmp(f.dir)
  }
})
