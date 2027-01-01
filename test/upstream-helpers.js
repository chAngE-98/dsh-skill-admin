/** Shared fake-fetch fixtures for upstream resolver and manager tests (no real network). */
import { gitBlobSha1, sha256Hex } from '../src/upstreams.js'

export function jsonResponse(value, { status = 200, headers = {} } = {}) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  })
}

export function bytesResponse(value, { status = 200, headers = {} } = {}) {
  const buf = Buffer.isBuffer(value) ? value : Buffer.from(value)
  return new Response(new Uint8Array(buf), { status, headers })
}

/** Create a fetch-compatible fake recording every request. */
export function createFakeFetch(handler) {
  const calls = []
  async function fetchImpl(urlString, init = {}) {
    const url = new URL(String(urlString))
    const headers = {}
    for (const [key, value] of Object.entries(init.headers ?? {})) headers[key.toLowerCase()] = value
    const record = {
      url: url.toString(),
      hostname: url.hostname,
      pathname: url.pathname,
      search: url.search,
      searchParams: url.searchParams,
      headers,
      method: init.method ?? 'GET',
      signal: init.signal,
    }
    calls.push(record)
    const out = await handler(record, init)
    if (out === undefined) throw new Error(`unexpected fetch: ${record.url}`)
    return out
  }
  return { fetchImpl, calls }
}

function toFileEntry(spec) {
  if (spec !== null && typeof spec === 'object' && !Buffer.isBuffer(spec) && !(spec instanceof Uint8Array)) {
    const content = spec.content ?? ''
    return { buf: Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8'), mode: spec.mode ?? '100644' }
  }
  return { buf: Buffer.isBuffer(spec) ? spec : Buffer.from(spec ?? '', 'utf8'), mode: '100644' }
}

/**
 * GitHub API + raw fixture. `files` maps repo-relative paths to string/Buffer or
 * {content, mode}. `extraTree` entries are appended verbatim. `refs` maps custom
 * ref names to commit SHAs.
 */
export function makeGithubFixture({
  owner = 'pbakaus',
  repo = 'impeccable',
  defaultBranch = 'main',
  sha = 'a'.repeat(40),
  files = {},
  extraTree = [],
  truncated = false,
  refs = {},
  onRequest,
} = {}) {
  const fileMap = new Map()
  for (const [filePath, spec] of Object.entries(files)) fileMap.set(filePath, toFileEntry(spec))
  const tree = [
    ...extraTree,
    ...[...fileMap.entries()].map(([filePath, entry]) => ({
      path: filePath,
      mode: entry.mode,
      type: 'blob',
      sha: gitBlobSha1(entry.buf),
      size: entry.buf.length,
    })),
  ]
  function handler(req) {
    if (onRequest) {
      const out = onRequest(req)
      if (out !== undefined) return out
    }
    const parts = req.pathname.split('/').filter(Boolean).map(decodeURIComponent)
    if (req.hostname === 'api.github.com') {
      if (parts[0] !== 'repos' || parts[1] !== owner || parts[2] !== repo) {
        return jsonResponse({ message: 'Not Found' }, { status: 404 })
      }
      if (parts.length === 3) return jsonResponse({ default_branch: defaultBranch })
      if (parts[3] === 'commits' && parts.length === 5) {
        const ref = parts[4]
        const commitSha = ref === defaultBranch || ref === sha ? sha : refs[ref]
        if (!commitSha) return jsonResponse({ message: 'Not Found' }, { status: 404 })
        return jsonResponse({ sha: commitSha })
      }
      if (parts[3] === 'git' && parts[4] === 'trees' && parts.length === 6) {
        return jsonResponse({ sha, truncated, tree })
      }
      return jsonResponse({ message: 'Not Found' }, { status: 404 })
    }
    if (req.hostname === 'raw.githubusercontent.com') {
      const rawParts = req.pathname.split('/').filter(Boolean).map(decodeURIComponent)
      if (rawParts[0] !== owner || rawParts[1] !== repo || rawParts[2] !== sha) {
        return new Response('Not Found', { status: 404 })
      }
      const filePath = rawParts.slice(3).join('/')
      const entry = fileMap.get(filePath)
      if (!entry) return new Response('Not Found', { status: 404 })
      return bytesResponse(entry.buf)
    }
    return jsonResponse({ message: 'Not Found' }, { status: 404 })
  }
  return { handler, files: fileMap, tree, sha, owner, repo }
}

/** skills.sh download snapshot fixture. */
export function makeSkillsShFixture({
  owner = 'pbakaus',
  repo = 'impeccable',
  skillId = 'impeccable',
  files = {},
  filesArray,
  hash,
  status = 200,
  onRequest,
} = {}) {
  const encoded = `/api/download/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/${encodeURIComponent(skillId)}`
  const derived = filesArray ?? Object.entries(files).map(([path, contents]) => ({ path, contents }))
  function handler(req) {
    if (onRequest) {
      const out = onRequest(req)
      if (out !== undefined) return out
    }
    if (req.hostname === 'skills.sh' && req.pathname === encoded) {
      const payload = { files: derived }
      if (hash !== undefined) payload.hash = hash
      return jsonResponse(payload, { status })
    }
    return jsonResponse({ message: 'Not Found' }, { status: 404 })
  }
  return { handler, files: derived, url: encoded }
}

/** ClawHub public v1 read-only fixture (skill metadata + version manifest + file bytes). */
export function makeClawHubFixture({
  slug = 'ppt-master',
  version = '1.1.0',
  files = {},
  manifestFiles,
  skillPayload,
  versionPayload,
  onFile,
  onRequest,
} = {}) {
  const fileMap = new Map()
  for (const [filePath, content] of Object.entries(files)) {
    fileMap.set(filePath, Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8'))
  }
  const derivedManifest = [...fileMap.entries()].map(([filePath, buf]) => ({
    path: filePath,
    size: buf.length,
    sha256: sha256Hex(buf),
  }))
  const base = `/api/v1/skills/${encodeURIComponent(slug)}`
  function handler(req) {
    if (onRequest) {
      const out = onRequest(req)
      if (out !== undefined) return out
    }
    if (req.hostname !== 'clawhub.ai') return jsonResponse({ message: 'Not Found' }, { status: 404 })
    if (req.pathname === base) {
      if (skillPayload !== undefined) return jsonResponse(skillPayload)
      return jsonResponse({ skill: { slug }, latestVersion: { version } })
    }
    if (req.pathname === `${base}/versions/${encodeURIComponent(version)}`) {
      if (versionPayload !== undefined) return jsonResponse(versionPayload)
      return jsonResponse({ skill: { slug }, version: { version, files: manifestFiles ?? derivedManifest } })
    }
    if (req.pathname === `${base}/file`) {
      const filePath = req.searchParams.get('path')
      if (onFile) {
        const out = onFile(filePath, req)
        if (out !== undefined) return out
      }
      const buf = fileMap.get(filePath)
      if (!buf) return jsonResponse({ message: 'Not Found' }, { status: 404 })
      return bytesResponse(buf)
    }
    return jsonResponse({ message: 'Not Found' }, { status: 404 })
  }
  return { handler, fileMap, manifest: derivedManifest, slug, version }
}
