import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { MAX_BODY_BYTES, registerApi } from '../src/api.js'
import { callHandler, makeManagerHarness } from './helpers.js'

function fakeWebServer() {
  const routes = []
  return {
    routes,
    register(route) {
      routes.push(route)
      return () => {
        const i = routes.indexOf(route)
        if (i !== -1) routes.splice(i, 1)
      }
    },
  }
}

function registerAndGetRoute(h) {
  const server = fakeWebServer()
  registerApi({ webServer: server, manager: h.manager, logger: h.logger })
  assert.equal(server.routes.length, 1)
  return server.routes[0]
}

const JSON_HEADERS = { 'content-type': 'application/json; charset=utf-8' }

test('registerApi registers a prefix route with default auth and returns an idempotent disposer', () => {
  const h = makeManagerHarness()
  try {
    const server = fakeWebServer()
    const dispose = registerApi({ webServer: server, manager: h.manager, logger: h.logger })
    assert.equal(server.routes.length, 1)
    const route = server.routes[0]
    assert.equal(route.kind, 'prefix')
    assert.equal(route.path, '/skill-admin/api')
    assert.equal(typeof route.handler, 'function')
    assert.equal('auth' in route, false, 'registerApi must omit auth; WebServer defaults to required')
    dispose()
    assert.equal(server.routes.length, 0)
    dispose()
    assert.equal(server.routes.length, 0)
  } finally {
    h.cleanup()
  }
})

test('GET /state returns JSON state with no-store headers and tolerates trailing slash/query', async () => {
  const h = makeManagerHarness()
  try {
    const route = registerAndGetRoute(h)
    for (const url of ['/skill-admin/api/state', '/skill-admin/api/state/', '/skill-admin/api/state?x=1', '/skill-admin/api/state/?x=1']) {
      const res = await callHandler(route.handler, { method: 'GET', url })
      assert.equal(res.status, 200, url)
      assert.equal(res.headers['content-type'], 'application/json; charset=utf-8')
      assert.equal(res.headers['cache-control'], 'no-store')
      assert.equal(res.json.ok, true)
      assert.equal(res.json.state.plugin.providerName, 'skill-admin')
      assert.equal(res.json.state.plugin.platform, process.platform)
      assert.deepEqual(res.json.state.workspaces[0].skills, ['impeccable'])
      assert.equal(res.json.result, undefined)
    }
  } finally {
    h.cleanup()
  }
})

test('POST /action dispatches manager actions and returns state + result', async () => {
  const h = makeManagerHarness({ workspaces: [] })
  try {
    const route = registerAndGetRoute(h)
    const res = await callHandler(route.handler, {
      method: 'POST',
      url: '/skill-admin/api/action',
      headers: JSON_HEADERS,
      body: JSON.stringify({ type: 'set-skill', skill: 'impeccable', workspacePath: h.ws, enabled: true }),
    })
    assert.equal(res.status, 200)
    assert.equal(res.headers['content-type'], 'application/json; charset=utf-8')
    assert.equal(res.headers['cache-control'], 'no-store')
    assert.equal(res.json.ok, true)
    assert.deepEqual(res.json.result.skills, ['impeccable'])
    assert.deepEqual(res.json.state.workspaces[0].skills, ['impeccable'])
    assert.equal(h.edits.length, 1)
    assert.ok(h.logs.some(l => l.event === 'api.action' && l.type === 'set-skill' && l.outcome === 'ok'))
    assert.equal(JSON.stringify(h.logs).includes('workspacePath'), false, 'logs only record type/outcome/errorCode')

    const res2 = await callHandler(route.handler, {
      method: 'POST',
      url: '/skill-admin/api/action/?a=1',
      headers: JSON_HEADERS,
      body: JSON.stringify({ type: 'set-hook', skill: 'impeccable', workspacePath: h.ws, automatic: true }),
    })
    assert.equal(res2.status, 200)
    assert.equal(res2.json.state.config.hooksEnabled, true)
    assert.deepEqual(res2.json.result.autoHooks, ['impeccable'])

    // add-source returns its result too
    const res3 = await callHandler(route.handler, {
      method: 'POST',
      url: '/skill-admin/api/action',
      headers: JSON_HEADERS,
      body: JSON.stringify({ type: 'add-source', path: h.extra }),
    })
    assert.equal(res3.status, 200)
    assert.equal(res3.json.result.id, 'extra')
    assert.equal(res3.json.state.sources.length, 2)
  } finally {
    h.cleanup()
  }
})

test('unsupported methods return 405 JSON and unknown paths return 404 JSON', async () => {
  const h = makeManagerHarness()
  try {
    const route = registerAndGetRoute(h)
    const postState = await callHandler(route.handler, { method: 'POST', url: '/skill-admin/api/state', headers: JSON_HEADERS, body: '{}' })
    assert.equal(postState.status, 405)
    assert.equal(postState.headers.allow, 'GET')
    assert.equal(postState.headers['cache-control'], 'no-store')
    assert.equal(postState.json.ok, false)
    assert.equal(postState.json.error.code, 'method-not-allowed')

    const getAction = await callHandler(route.handler, { method: 'GET', url: '/skill-admin/api/action' })
    assert.equal(getAction.status, 405)
    assert.equal(getAction.headers.allow, 'POST')
    assert.equal(getAction.json.ok, false)

    for (const method of ['PUT', 'DELETE', 'PATCH', 'OPTIONS', 'HEAD']) {
      const res = await callHandler(route.handler, { method, url: '/skill-admin/api/state' })
      assert.equal(res.status, 405, method)
      assert.equal(res.json.ok, false)
    }

    const nope = await callHandler(route.handler, { method: 'GET', url: '/skill-admin/api/nope' })
    assert.equal(nope.status, 404)
    assert.equal(nope.json.ok, false)
    assert.equal(nope.json.error.code, 'not-found')
  } finally {
    h.cleanup()
  }
})

test('POST /action rejects invalid JSON, non-JSON content type and bodies over 64 KiB', async () => {
  const h = makeManagerHarness()
  try {
    const route = registerAndGetRoute(h)
    const badJson = await callHandler(route.handler, { method: 'POST', url: '/skill-admin/api/action', headers: JSON_HEADERS, body: '{bad json' })
    assert.equal(badJson.status, 400)
    assert.equal(badJson.json.ok, false)
    assert.equal(badJson.json.error.code, 'invalid-request')

    const arrayBody = await callHandler(route.handler, { method: 'POST', url: '/skill-admin/api/action', headers: JSON_HEADERS, body: '[]' })
    assert.equal(arrayBody.status, 400)
    assert.equal(arrayBody.json.error.code, 'invalid-request')

    const wrongType = await callHandler(route.handler, { method: 'POST', url: '/skill-admin/api/action', headers: { 'content-type': 'text/plain' }, body: '{"type":"x"}' })
    assert.equal(wrongType.status, 400)
    assert.equal(wrongType.json.error.code, 'invalid-request')

    assert.equal(MAX_BODY_BYTES, 64 * 1024)
    // Exact-limit body is accepted; one byte over is rejected with 413.
    const base = { type: 'set-skill', skill: 'impeccable', workspacePath: h.ws, enabled: true, pad: '' }
    const baseLen = Buffer.byteLength(JSON.stringify(base), 'utf8')
    const padLen = MAX_BODY_BYTES - baseLen
    assert.ok(padLen > 0)
    const exact = JSON.stringify({ ...base, pad: 'x'.repeat(padLen) })
    assert.equal(Buffer.byteLength(exact, 'utf8'), MAX_BODY_BYTES)
    const exactRes = await callHandler(route.handler, { method: 'POST', url: '/skill-admin/api/action', headers: JSON_HEADERS, body: exact })
    assert.equal(exactRes.status, 200)
    assert.equal(exactRes.json.ok, true)

    const over = JSON.stringify({ ...base, pad: 'x'.repeat(padLen + 1) })
    const overRes = await callHandler(route.handler, { method: 'POST', url: '/skill-admin/api/action', headers: JSON_HEADERS, body: over })
    assert.equal(overRes.status, 413)
    assert.equal(overRes.json.ok, false)
    assert.equal(overRes.json.error.code, 'invalid-request')

    // Oversized declared Content-Length is rejected before reading.
    const declared = await callHandler(route.handler, {
      method: 'POST',
      url: '/skill-admin/api/action',
      headers: { ...JSON_HEADERS, 'content-length': String(MAX_BODY_BYTES + 100) },
      body: '{}',
    })
    assert.equal(declared.status, 413)
    assert.equal(declared.json.error.code, 'invalid-request')
  } finally {
    h.cleanup()
  }
})

test('action errors map ManagerError codes/statuses and unknown exceptions to 500 without leaks', async () => {
  const h = makeManagerHarness()
  try {
    const route = registerAndGetRoute(h)
    const unknown = await callHandler(route.handler, { method: 'POST', url: '/skill-admin/api/action', headers: JSON_HEADERS, body: JSON.stringify({ type: 'bogus' }) })
    assert.equal(unknown.status, 400)
    assert.equal(unknown.json.ok, false)
    assert.equal(unknown.json.error.code, 'unknown-action')
    assert.match(unknown.json.error.message, /bogus/)

    const notFound = await callHandler(route.handler, {
      method: 'POST',
      url: '/skill-admin/api/action',
      headers: JSON_HEADERS,
      body: JSON.stringify({ type: 'set-skill', skill: 'nope', workspacePath: h.ws, enabled: true }),
    })
    assert.equal(notFound.status, 404)
    assert.equal(notFound.json.ok, false)
    assert.equal(notFound.json.error.code, 'skill-not-found')
    assert.equal(notFound.json.state, undefined)

    const conflict = await callHandler(route.handler, {
      method: 'POST',
      url: '/skill-admin/api/action',
      headers: JSON_HEADERS,
      body: JSON.stringify({ type: 'set-hook', skill: 'impeccable', workspacePath: h.dir, automatic: true }),
    })
    assert.equal(conflict.status, 409)
    assert.equal(conflict.json.error.code, 'skill-not-enabled')

    const hNo = makeManagerHarness({ ctx: null })
    try {
      const routeNo = registerAndGetRoute(hNo)
      const unavailable = await callHandler(routeNo.handler, {
        method: 'POST',
        url: '/skill-admin/api/action',
        headers: JSON_HEADERS,
        body: JSON.stringify({ type: 'add-source', path: hNo.extra }),
      })
      assert.equal(unavailable.status, 503)
      assert.equal(unavailable.json.ok, false)
      assert.equal(unavailable.json.error.code, 'config-unavailable')
    } finally {
      hNo.cleanup()
    }

    const secret = 'SECRET-BODY-MARKER-12345'
    const hBoom = makeManagerHarness({})
    try {
      hBoom.manager.act = async () => { throw new Error(`boom ${secret}`) }
      const routeBoom = registerAndGetRoute(hBoom)
      const res = await callHandler(routeBoom.handler, {
        method: 'POST',
        url: '/skill-admin/api/action',
        headers: JSON_HEADERS,
        body: JSON.stringify({ type: 'set-skill', skill: 'impeccable', workspacePath: hBoom.ws, enabled: true, marker: secret }),
      })
      assert.equal(res.status, 500)
      assert.deepEqual(res.json, { ok: false, error: { code: 'internal-error', message: 'internal server error' } })
      assert.equal(res.body.includes(secret), false)
      assert.equal(res.body.includes(' at '), false)
      assert.ok(hBoom.logs.some(l => l.event === 'api.action' && l.level === 'error' && l.errorCode === 'internal-error'))
      assert.equal(JSON.stringify(hBoom.logs).includes(secret), false, 'logs must not include the raw request body')
    } finally {
      hBoom.cleanup()
    }
  } finally {
    h.cleanup()
  }
})

test('remove-source on the protected native directory maps to 409 and state exposes protected flags', async () => {
  const h = makeManagerHarness({
    env: {},
    skipDefaultSkills: true,
    sources: ({ homeDir, extra }) => [
      { id: 'user', path: join(homeDir, '.dsh', 'skills'), source: 'user-dsh', rank: 350 },
      { id: 'extra', path: extra, source: 'user-dsh', rank: 350 },
    ],
  })
  try {
    const route = registerAndGetRoute(h)
    const stateRes = await callHandler(route.handler, { method: 'GET', url: '/skill-admin/api/state' })
    assert.equal(stateRes.status, 200)
    assert.equal(stateRes.json.state.sources.find(s => s.id === 'user').protected, true)
    assert.equal(stateRes.json.state.sources.find(s => s.id === 'extra').protected, false)

    const protectedRes = await callHandler(route.handler, {
      method: 'POST',
      url: '/skill-admin/api/action',
      headers: JSON_HEADERS,
      body: JSON.stringify({ type: 'remove-source', id: 'user' }),
    })
    assert.equal(protectedRes.status, 409)
    assert.equal(protectedRes.json.ok, false)
    assert.equal(protectedRes.json.error.code, 'protected-source')
    assert.match(protectedRes.json.error.message, /native/i)
    assert.match(protectedRes.json.error.message, /unselected skills reappear/i)
    assert.equal(h.edits.length, 0, 'rejected remove-source must not call configEditor.edit')
    assert.deepEqual(h.state.sources.map(s => s.id), ['user', 'extra'])

    const okRes = await callHandler(route.handler, {
      method: 'POST',
      url: '/skill-admin/api/action',
      headers: JSON_HEADERS,
      body: JSON.stringify({ type: 'remove-source', id: 'extra' }),
    })
    assert.equal(okRes.status, 200)
    assert.deepEqual(okRes.json.state.sources.map(s => s.id), ['user'])
    assert.equal(okRes.json.state.sources[0].protected, true)
    assert.equal(h.edits.length, 1)
  } finally {
    h.cleanup()
  }
})

test('delete-skill clears autoHooks via the API and returns autoHooksCleared with the trash path', async () => {
  const h = makeManagerHarness({
    workspaces: ({ ws }) => [{ path: ws, skills: ['impeccable'], autoHooks: ['impeccable'] }],
    hooks: { enabled: true, adapters: { impeccable: { enabled: true } } },
  })
  try {
    const route = registerAndGetRoute(h)
    const before = await callHandler(route.handler, { method: 'GET', url: '/skill-admin/api/state' })
    assert.equal(before.json.state.config.hooksEnabled, true)
    assert.equal(before.json.state.adapters[0].configEnabled, true)
    const res = await callHandler(route.handler, {
      method: 'POST',
      url: '/skill-admin/api/action',
      headers: JSON_HEADERS,
      body: JSON.stringify({ type: 'delete-skill', name: 'impeccable' }),
    })
    assert.equal(res.status, 200)
    assert.equal(res.json.ok, true)
    assert.equal(res.json.result.name, 'impeccable')
    assert.equal(res.json.result.autoHooksCleared, true)
    assert.equal(typeof res.json.result.trashedTo, 'string')
    assert.equal(h.edits.length, 1)
    assert.deepEqual(Object.keys(h.edits[0].patch).sort(), ['hooks', 'workspaces'])
    assert.deepEqual(res.json.state.workspaces[0].skills, ['impeccable'], 'visibility switch is preserved')
    assert.deepEqual(res.json.state.workspaces[0].autoHooks, [])
    assert.equal(res.json.state.config.hooksEnabled, false)
    assert.equal(res.json.state.adapters[0].configEnabled, false)
    assert.equal(res.json.state.skills.some(s => s.name === 'impeccable'), false)
  } finally {
    h.cleanup()
  }
})
