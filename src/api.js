/**
 * Skill Admin v2 HTTP JSON API.
 *
 * Registers a prefix route at /skill-admin/api on DSH's WebServer without an
 * explicit `auth` field (the WebServer default is `required`). The handler only
 * serves GET /skill-admin/api/state and POST /skill-admin/api/action and maps
 * ManagerError instances to JSON error responses without leaking internals.
 */
import { ManagerError } from './manager.js'

export const API_PREFIX = '/skill-admin/api'
export const MAX_BODY_BYTES = 64 * 1024

const STATE_PATH = `${API_PREFIX}/state`
const ACTION_PATH = `${API_PREFIX}/action`

function logSafe(logger, level, event, fields) {
  try { logger?.log?.(level, event, fields) } catch { /* logging must never break the API */ }
}

function normalizePathname(rawUrl) {
  let pathname = String(rawUrl ?? '/')
  const q = pathname.indexOf('?')
  if (q !== -1) pathname = pathname.slice(0, q)
  if (pathname.length > 1) pathname = pathname.replace(/\/+$/, '')
  return pathname || '/'
}

function errorPayload(code, message) {
  return { ok: false, error: { code, message } }
}

function sendJson(res, status, payload, headers = {}) {
  if (!res || res.writableEnded) return
  let body
  try {
    body = JSON.stringify(payload)
  } catch {
    status = 500
    body = JSON.stringify(errorPayload('internal-error', 'response encoding failed'))
  }
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('Content-Length', Buffer.byteLength(body, 'utf8'))
  for (const [key, value] of Object.entries(headers)) res.setHeader(key, value)
  res.end(body)
}

function isJsonContentType(value) {
  // A missing Content-Type is tolerated; the body still has to parse as JSON.
  if (typeof value !== 'string' || value.trim() === '') return true
  const media = value.split(';')[0].trim().toLowerCase()
  return media === 'application/json' || media.endsWith('+json')
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const declared = Number(req.headers?.['content-length'])
    if (Number.isFinite(declared) && declared > limit) {
      try { req.resume() } catch { /* ignore */ }
      reject(Object.assign(new Error('request body exceeds limit'), { code: 'too-large' }))
      return
    }
    const chunks = []
    let size = 0
    let settled = false
    const cleanup = () => {
      req.off?.('data', onData)
      req.off?.('end', onEnd)
      req.off?.('error', onError)
      req.off?.('aborted', onAborted)
    }
    const fail = error => {
      if (settled) return
      settled = true
      cleanup()
      reject(error)
    }
    const onData = chunk => {
      if (settled) return
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      size += buf.length
      if (size > limit) {
        settled = true
        cleanup()
        try { req.resume() } catch { /* ignore */ }
        reject(Object.assign(new Error('request body exceeds limit'), { code: 'too-large' }))
        return
      }
      chunks.push(buf)
    }
    const onEnd = () => {
      if (settled) return
      settled = true
      cleanup()
      resolve(Buffer.concat(chunks))
    }
    const onError = error => fail(error)
    const onAborted = () => fail(Object.assign(new Error('request aborted'), { code: 'aborted' }))
    req.on('data', onData)
    req.on('end', onEnd)
    req.on('error', onError)
    req.on('aborted', onAborted)
  })
}

/** Build the Node HTTP handler used by the WebServer route. */
export function createApiHandler({ manager, logger }) {
  return async function handler(req, res, peer) {
    try {
      const method = String(req?.method ?? '').toUpperCase()
      const pathname = normalizePathname(req?.url)

      if (pathname === STATE_PATH) {
        if (method !== 'GET') {
          sendJson(res, 405, errorPayload('method-not-allowed', `method ${method || '(none)'} is not allowed for ${STATE_PATH}`), { Allow: 'GET' })
          return
        }
        const state = await manager.getState()
        sendJson(res, 200, { ok: true, state })
        return
      }

      if (pathname === ACTION_PATH) {
        if (method !== 'POST') {
          sendJson(res, 405, errorPayload('method-not-allowed', `method ${method || '(none)'} is not allowed for ${ACTION_PATH}`), { Allow: 'POST' })
          return
        }
        if (!isJsonContentType(req.headers?.['content-type'])) {
          logSafe(logger, 'info', 'api.action', { type: null, outcome: 'error', errorCode: 'invalid-request' })
          sendJson(res, 400, errorPayload('invalid-request', 'Content-Type must be application/json'))
          return
        }
        let raw
        try {
          raw = await readBody(req, MAX_BODY_BYTES)
        } catch (e) {
          logSafe(logger, 'info', 'api.action', { type: null, outcome: 'error', errorCode: 'invalid-request' })
          if (e?.code === 'too-large') {
            sendJson(res, 413, errorPayload('invalid-request', `request body exceeds ${MAX_BODY_BYTES} bytes`))
            return
          }
          sendJson(res, 400, errorPayload('invalid-request', 'cannot read request body'))
          return
        }
        let body
        try {
          body = JSON.parse(raw.toString('utf8'))
        } catch {
          logSafe(logger, 'info', 'api.action', { type: null, outcome: 'error', errorCode: 'invalid-request' })
          sendJson(res, 400, errorPayload('invalid-request', 'request body must be valid JSON'))
          return
        }
        if (body === null || typeof body !== 'object' || Array.isArray(body)) {
          logSafe(logger, 'info', 'api.action', { type: null, outcome: 'error', errorCode: 'invalid-request' })
          sendJson(res, 400, errorPayload('invalid-request', 'request body must be a JSON object'))
          return
        }
        const type = typeof body.type === 'string' ? body.type : null
        try {
          const out = await manager.act(body)
          logSafe(logger, 'info', 'api.action', { type, outcome: 'ok' })
          const payload = { ok: true, state: out?.state }
          if (out && out.result !== undefined) payload.result = out.result
          sendJson(res, 200, payload)
        } catch (e) {
          if (e instanceof ManagerError || (e && typeof e.code === 'string' && Number.isInteger(e.status))) {
            const status = Number.isInteger(e.status) && e.status >= 400 && e.status <= 599 ? e.status : 400
            logSafe(logger, 'info', 'api.action', { type, outcome: 'error', errorCode: e.code })
            sendJson(res, status, errorPayload(e.code, e.message))
            return
          }
          logSafe(logger, 'error', 'api.action', { type, outcome: 'error', errorCode: 'internal-error' })
          sendJson(res, 500, errorPayload('internal-error', 'internal server error'))
        }
        return
      }

      sendJson(res, 404, errorPayload('not-found', 'unknown Skill Admin API path'))
    } catch {
      logSafe(logger, 'error', 'api.route', { outcome: 'error', errorCode: 'internal-error' })
      try { sendJson(res, 500, errorPayload('internal-error', 'internal server error')) } catch { /* response may be unusable */ }
    }
  }
}

/**
 * Register the API prefix route on a DSH WebServer. `auth` is deliberately
 * omitted so the WebServer default (`required`) applies.
 * @returns {() => void} disposer removing the route
 */
export function registerApi({ webServer, manager, logger }) {
  if (!webServer || typeof webServer.register !== 'function') throw new TypeError('registerApi requires a webServer with register()')
  if (!manager || typeof manager.getState !== 'function' || typeof manager.act !== 'function') {
    throw new TypeError('registerApi requires a manager with getState()/act()')
  }
  const handler = createApiHandler({ manager, logger })
  const dispose = webServer.register({ kind: 'prefix', path: API_PREFIX, handler })
  let disposed = false
  return () => {
    if (disposed) return
    disposed = true
    try { dispose?.() } catch { /* cleanup must never throw */ }
  }
}
