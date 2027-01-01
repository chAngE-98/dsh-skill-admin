/**
 * Fetch helper for upstream resolvers. It only ever contacts allowlisted hosts,
 * follows at most five allowlisted redirects, enforces per-request timeouts and
 * response size caps, and adds a GitHub token only for api.github.com. Tokens,
 * Authorization headers and response bodies are never logged.
 */
import { PACKAGE_VERSION } from './version.js'

export const ALLOWED_HOSTS = Object.freeze([
  'api.github.com',
  'raw.githubusercontent.com',
  'github.com',
  'codeload.github.com',
  'skills.sh',
  'clawhub.ai',
])

export const REQUEST_TIMEOUT_MS = 20000
export const MAX_REDIRECTS = 5

/** Response body caps per design §3 (bytes). */
export const HTTP_LIMITS = Object.freeze({
  githubApi: 8 * 1024 * 1024,
  githubTree: 32 * 1024 * 1024,
  rawFile: 32 * 1024 * 1024,
  githubBlob: 45 * 1024 * 1024,
  skillsSh: 32 * 1024 * 1024,
  clawhubMeta: 4 * 1024 * 1024,
  clawhubFile: 32 * 1024 * 1024,
})

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308])

export class UpstreamError extends Error {
  constructor(code, message) {
    super(message ?? code)
    this.name = 'UpstreamError'
    this.code = code
  }
}

function headerOf(headers, name) {
  if (!headers) return undefined
  if (typeof headers.get === 'function') {
    const value = headers.get(name)
    return value === null ? undefined : value
  }
  const lower = name.toLowerCase()
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === lower) return Array.isArray(value) ? value[0] : value
  }
  return undefined
}

function githubToken(env) {
  const source = env ?? {}
  for (const key of ['GITHUB_TOKEN', 'GH_TOKEN']) {
    const value = source[key]
    if (typeof value === 'string' && value.trim() !== '') return value.trim()
  }
  return ''
}

function redactSecrets(text, env) {
  let out = String(text ?? '')
  for (const key of ['GITHUB_TOKEN', 'GH_TOKEN']) {
    const value = env?.[key]
    if (typeof value === 'string' && value.trim() !== '') out = out.split(value.trim()).join('***')
  }
  return out
}

function formatBytes(bytes) {
  if (bytes >= 1024 * 1024) return `${Math.round((bytes / (1024 * 1024)) * 10) / 10}MB`
  return `${bytes} bytes`
}

function cancelBody(res) {
  try {
    const pending = res?.body?.cancel?.()
    if (pending && typeof pending.catch === 'function') pending.catch(() => {})
  } catch { /* best effort */ }
}

async function readBodyWithLimit(res, maxBytes) {
  const declared = headerOf(res.headers, 'content-length')
  if (declared !== undefined) {
    const length = Number(declared)
    if (Number.isFinite(length) && length > maxBytes) {
      cancelBody(res)
      throw new UpstreamError('upstream-unsupported', `上游响应超过大小上限（${formatBytes(maxBytes)}）`)
    }
  }
  const body = res?.body
  if (body && typeof body.getReader === 'function') {
    const reader = body.getReader()
    const chunks = []
    let total = 0
    try {
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        const buf = Buffer.isBuffer(value) ? value : Buffer.from(value)
        total += buf.length
        if (total > maxBytes) {
          try { await reader.cancel() } catch { /* best effort */ }
          throw new UpstreamError('upstream-unsupported', `上游响应超过大小上限（${formatBytes(maxBytes)}）`)
        }
        chunks.push(buf)
      }
    } catch (e) {
      if (e instanceof UpstreamError) throw e
      throw e
    }
    return Buffer.concat(chunks, total)
  }
  let buf
  if (typeof res?.arrayBuffer === 'function') {
    buf = Buffer.from(await res.arrayBuffer())
  } else if (typeof res?.text === 'function') {
    buf = Buffer.from(await res.text(), 'utf8')
  } else {
    throw new Error('response body is unreadable')
  }
  if (buf.length > maxBytes) {
    throw new UpstreamError('upstream-unsupported', `上游响应超过大小上限（${formatBytes(maxBytes)}）`)
  }
  return buf
}

function mapHttpError(url, status, headers) {
  if (status === 404) {
    return new UpstreamError('upstream-not-found', '未找到上游资源（HTTP 404）：请检查仓库、分支、子目录、skillId 或 slug 是否正确')
  }
  if (status === 403 || status === 429) {
    const remaining = headerOf(headers, 'x-ratelimit-remaining')
    if (remaining === '0' || remaining === 0) {
      return new UpstreamError('upstream-rate-limited', 'GitHub API 请求被限流：请设置环境变量 GITHUB_TOKEN（或 GH_TOKEN）后重启 DSH 再试')
    }
  }
  if (status === 401) {
    return new UpstreamError('upstream-unreachable', '上游拒绝访问（HTTP 401）：请检查来源是否为公开资源，或 GITHUB_TOKEN 是否有效')
  }
  return new UpstreamError('upstream-unreachable', `上游请求失败（HTTP ${status}）：${url.hostname}`)
}

function assertAllowedUrl(url) {
  if (url.protocol !== 'https:') {
    throw new UpstreamError('upstream-unreachable', '上游地址必须使用 HTTPS')
  }
  if (url.username !== '' || url.password !== '') {
    throw new UpstreamError('upstream-unreachable', '上游地址不能包含凭据')
  }
  if (!ALLOWED_HOSTS.includes(url.hostname)) {
    throw new UpstreamError('upstream-unreachable', '上游地址不在允许的主机白名单内')
  }
}

/**
 * Create the HTTP client used by resolvers.
 * @param {object} [options]
 * @param {Function} [options.fetchImpl] fetch-compatible implementation (injected by tests)
 * @param {object} [options.env] environment used to read GITHUB_TOKEN / GH_TOKEN
 * @param {string} [options.userAgent]
 * @param {number} [options.timeoutMs]
 * @param {number} [options.maxRedirects]
 */
export function createUpstreamHttp({
  fetchImpl = globalThis.fetch,
  env = process.env,
  userAgent = `dsh-skill-admin/${PACKAGE_VERSION}`,
  timeoutMs = REQUEST_TIMEOUT_MS,
  maxRedirects = MAX_REDIRECTS,
} = {}) {
  if (typeof fetchImpl !== 'function') throw new TypeError('createUpstreamHttp requires a fetch implementation')

  async function requestOnce(url, { maxBytes, accept }) {
    const headers = { 'User-Agent': userAgent, Accept: accept ?? '*/*' }
    if (url.hostname === 'api.github.com') {
      if (!accept) headers.Accept = 'application/vnd.github+json'
      headers['X-GitHub-Api-Version'] = '2022-11-28'
      const token = githubToken(env)
      if (token) headers.Authorization = `Bearer ${token}`
    }
    const controller = new AbortController()
    let timer
    const timeoutMsLabel = Math.max(1, Math.round(timeoutMs / 1000))
    const timeoutPromise = new Promise((_resolve, reject) => {
      timer = setTimeout(() => {
        try { controller.abort() } catch { /* ignore */ }
        reject(new UpstreamError('upstream-unreachable', `访问上游超时（${timeoutMsLabel} 秒），请检查网络后重试`))
      }, timeoutMs)
      if (typeof timer.unref === 'function') timer.unref()
    })
    try {
      let res
      try {
        res = await Promise.race([
          Promise.resolve().then(() => fetchImpl(url.toString(), {
            method: 'GET',
            headers,
            redirect: 'manual',
            signal: controller.signal,
          })),
          timeoutPromise,
        ])
      } catch (e) {
        if (e instanceof UpstreamError) throw e
        throw new UpstreamError('upstream-unreachable', `无法连接上游 ${url.hostname}：${redactSecrets(e?.message ?? 'network error', env)}`)
      }
      if (!res || typeof res.status !== 'number') throw new UpstreamError('upstream-unreachable', '上游返回了无效响应')
      if (REDIRECT_STATUSES.has(res.status)) {
        const location = headerOf(res.headers, 'location')
        cancelBody(res)
        if (typeof location !== 'string' || location.trim() === '') {
          throw new UpstreamError('upstream-unreachable', `上游重定向缺少 Location（HTTP ${res.status}）`)
        }
        return { redirectTo: location }
      }
      const ok = res.ok === true || (res.status >= 200 && res.status < 300)
      if (!ok) {
        cancelBody(res)
        throw mapHttpError(url, res.status, res.headers)
      }
      try {
        const body = await Promise.race([readBodyWithLimit(res, maxBytes), timeoutPromise])
        return { status: res.status, headers: res.headers, body }
      } catch (e) {
        if (e instanceof UpstreamError) throw e
        if (controller.signal.aborted) {
          throw new UpstreamError('upstream-unreachable', `访问上游超时（${timeoutMsLabel} 秒），请检查网络后重试`)
        }
        throw new UpstreamError('upstream-unreachable', `读取上游响应失败：${redactSecrets(e?.message ?? 'network error', env)}`)
      }
    } finally {
      clearTimeout(timer)
    }
  }

  async function request(rawUrl, { maxBytes, accept } = {}) {
    if (!Number.isFinite(maxBytes) || maxBytes <= 0) throw new TypeError('request requires a positive maxBytes cap')
    let url
    try { url = new URL(rawUrl) } catch { throw new UpstreamError('upstream-invalid', '上游地址无效') }
    let redirects = 0
    while (true) {
      assertAllowedUrl(url)
      const res = await requestOnce(url, { maxBytes, accept })
      if (res.redirectTo === undefined) return { ...res, url: url.toString() }
      if (redirects >= maxRedirects) {
        throw new UpstreamError('upstream-unreachable', `上游重定向次数超过 ${maxRedirects} 次`)
      }
      let next
      try { next = new URL(res.redirectTo, url) } catch {
        throw new UpstreamError('upstream-unreachable', '上游返回了无效的重定向地址')
      }
      redirects++
      url = next
    }
  }

  /** GET JSON with a size cap; non-JSON bodies become upstream-invalid. */
  async function fetchJson(rawUrl, { maxBytes, accept, timeoutMs: _ignored } = {}) {
    const res = await request(rawUrl, { maxBytes, accept })
    try {
      return JSON.parse(res.body.toString('utf8'))
    } catch {
      throw new UpstreamError('upstream-invalid', '上游响应不是合法的 JSON')
    }
  }

  /** GET raw bytes with a size cap. */
  async function fetchBytes(rawUrl, { maxBytes, accept } = {}) {
    const res = await request(rawUrl, { maxBytes, accept })
    return res.body
  }

  return { request, fetchJson, fetchBytes, userAgent, timeoutMs, maxRedirects }
}
