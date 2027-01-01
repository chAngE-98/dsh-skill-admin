/**
 * Upstream resolvers (GitHub / skills.sh / ClawHub) and content hashing helpers
 * for Skill Admin v3. All resolvers share one snapshot shape consumed by the
 * Manager: metadata + manifest entries + an on-demand fetchContent(path).
 * No tarballs or ZIP archives are downloaded; GitHub fetches only changed files
 * through raw.githubusercontent.com and ClawHub fetches individual hosted files.
 */
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { normalizeUpstream } from './config.js'
import { parseSkillFile } from './frontmatter.js'
import { isSafeRelativePath } from './path-safety.js'
import { HTTP_LIMITS, REQUEST_TIMEOUT_MS, UpstreamError, createUpstreamHttp } from './upstream-http.js'
import { PACKAGE_VERSION } from './version.js'

export { UpstreamError } from './upstream-http.js'
export { isSafeRelativePath } from './path-safety.js'

export const UPSTREAM_LIMITS = Object.freeze({
  maxFiles: 20000,
  maxBytes: 128 * 1024 * 1024,
})

const SKILLS_SH_FILE_LIMIT = 200

export function sha256Hex(buffer) {
  return createHash('sha256').update(buffer).digest('hex')
}

/** Git blob SHA-1: sha1("blob " + byteLength + "\0" + bytes). */
export function gitBlobSha1(buffer) {
  const header = Buffer.from(`blob ${buffer.length}\0`, 'utf8')
  return createHash('sha1').update(header).update(buffer).digest('hex')
}

/** Compare two strings by Unicode code point (not UTF-16 code unit). */
export function compareCodePoint(a, b) {
  let i = 0
  let j = 0
  while (i < a.length && j < b.length) {
    const ca = a.codePointAt(i)
    const cb = b.codePointAt(j)
    if (ca !== cb) return ca < cb ? -1 : 1
    i += ca > 0xffff ? 2 : 1
    j += cb > 0xffff ? 2 : 1
  }
  if (i < a.length) return 1
  if (j < b.length) return -1
  return 0
}

function fingerprintRows(entries, pick) {
  const rows = (entries ?? []).map(entry => ({ path: String(entry.path), hash: String(pick(entry) ?? '') }))
  rows.sort((a, b) => compareCodePoint(a.path, b.path))
  const text = rows.map(row => `${row.path}\0${row.hash}\n`).join('')
  return sha256Hex(Buffer.from(text, 'utf8'))
}

/** sha256hex( sorted "path\0blobSha1\n" ) using GitHub tree blob SHA-1 values. */
export function githubFingerprint(entries) {
  return fingerprintRows(entries, entry => entry.sha ?? entry.blobSha1 ?? entry.gitSha1)
}

/** sha256hex( sorted "path\0sha256hex\n" ) using ClawHub file SHA-256 values. */
export function clawhubFingerprint(entries) {
  return fingerprintRows(entries, entry => entry.sha256 ?? entry.sha)
}

function collectLocalEntries(skill, { fsImpl = fs } = {}) {
  const entries = []
  const flags = { hasSymlink: false, hasOther: false, readError: false }
  if (!skill || typeof skill !== 'object') {
    flags.readError = true
    return { entries, ...flags }
  }
  if (skill.kind === 'file') {
    if (typeof skill.filePath !== 'string' || skill.filePath === '') {
      flags.readError = true
      return { entries, ...flags }
    }
    try {
      const st = fsImpl.lstatSync(skill.filePath)
      if (st.isSymbolicLink()) flags.hasSymlink = true
      else if (!st.isFile()) flags.hasOther = true
      else entries.push({ path: 'SKILL.md', abs: skill.filePath })
    } catch {
      flags.readError = true
    }
    return { entries, ...flags }
  }
  const root = skill.dirPath
  if (typeof root !== 'string' || root === '') {
    flags.readError = true
    return { entries, ...flags }
  }
  try {
    const rootStat = fsImpl.lstatSync(root)
    if (rootStat.isSymbolicLink()) { flags.hasSymlink = true; return { entries, ...flags } }
    if (!rootStat.isDirectory()) { flags.hasOther = true; return { entries, ...flags } }
  } catch {
    flags.readError = true
    return { entries, ...flags }
  }
  const walk = (absDir, relPrefix) => {
    let names
    try {
      names = fsImpl.readdirSync(absDir)
    } catch {
      flags.readError = true
      return
    }
    for (const name of [...names].sort()) {
      const abs = path.join(absDir, name)
      const rel = relPrefix === '' ? name : `${relPrefix}/${name}`
      let st
      try {
        st = fsImpl.lstatSync(abs)
      } catch {
        flags.readError = true
        continue
      }
      if (st.isSymbolicLink()) { flags.hasSymlink = true; continue }
      if (st.isDirectory()) { walk(abs, rel); continue }
      if (st.isFile()) { entries.push({ path: rel, abs }); continue }
      flags.hasOther = true
    }
  }
  walk(root, '')
  entries.sort((a, b) => compareCodePoint(a.path, b.path))
  return { entries, ...flags }
}

/**
 * Source-independent local content digest: sha256hex over sorted
 * "path\0sha256hex(bytes)\n" for every regular file (symlinks excluded).
 * A flat skill only contributes its SKILL.md file.
 */
export function localContentDigest(skill, { fsImpl = fs } = {}) {
  const { entries } = collectLocalEntries(skill, { fsImpl })
  const lines = []
  for (const entry of entries) {
    let buf
    try { buf = fsImpl.readFileSync(entry.abs) } catch { continue }
    lines.push(`${entry.path}\0${sha256Hex(buf)}\n`)
  }
  return sha256Hex(Buffer.from(lines.join(''), 'utf8'))
}

/**
 * Local fingerprint using the upstream hash mode ('git-sha1' or 'sha256').
 * Returns null when a symlink, non-regular file, or unreadable entry exists.
 */
export function localContentFingerprint(skill, hashMode, { fsImpl = fs } = {}) {
  const info = collectLocalEntries(skill, { fsImpl })
  if (info.hasSymlink || info.hasOther || info.readError) return null
  const rows = []
  for (const entry of info.entries) {
    let buf
    try { buf = fsImpl.readFileSync(entry.abs) } catch { return null }
    rows.push({
      path: entry.path,
      sha: hashMode === 'sha256' ? sha256Hex(buf) : gitBlobSha1(buf),
    })
  }
  return hashMode === 'sha256' ? clawhubFingerprint(rows) : githubFingerprint(rows)
}

function parseUpstreamSkill(buffer) {
  try {
    return parseSkillFile(buffer.toString('utf8'))
  } catch (e) {
    throw new UpstreamError('upstream-invalid', `上游 SKILL.md 无效：${e?.message ?? e}`)
  }
}

function decodeBase64Strict(content) {
  if (typeof content !== 'string') {
    throw new UpstreamError('upstream-invalid', 'GitHub blob 响应缺少 base64 内容')
  }
  const clean = content.replace(/\s+/g, '')
  if (clean.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(clean)) {
    throw new UpstreamError('upstream-invalid', 'GitHub blob 内容的 base64 编码无效')
  }
  const buf = Buffer.from(clean, 'base64')
  if (clean !== '' && buf.toString('base64') !== clean) {
    throw new UpstreamError('upstream-invalid', 'GitHub blob 内容的 base64 编码无效')
  }
  return buf
}

function encodePathSegments(value) {
  return value.split('/').map(encodeURIComponent).join('/')
}

async function resolveGitHub(record, { http, caps, limits }) {
  const owner = record.owner
  const repo = record.repo
  const repoApi = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`
  let refName = typeof record.ref === 'string' && record.ref !== '' ? record.ref : ''
  if (refName === '') {
    const info = await http.fetchJson(repoApi, { maxBytes: caps.githubApi })
    refName = info?.default_branch
    if (typeof refName !== 'string' || refName.trim() === '') {
      throw new UpstreamError('upstream-invalid', 'GitHub 未返回默认分支')
    }
  }
  const commit = await http.fetchJson(`${repoApi}/commits/${encodeURIComponent(refName)}`, { maxBytes: caps.githubApi })
  const commitSha = commit?.sha
  if (typeof commitSha !== 'string' || !/^[0-9a-fA-F]{40}$/.test(commitSha)) {
    throw new UpstreamError('upstream-invalid', 'GitHub 未返回有效的 commit SHA')
  }
  const tree = await http.fetchJson(`${repoApi}/git/trees/${commitSha}?recursive=1`, { maxBytes: caps.githubTree })
  if (tree?.truncated === true) {
    throw new UpstreamError('upstream-unsupported', 'GitHub 仓库树过大（API 返回 truncated），无法安全更新')
  }
  if (!Array.isArray(tree?.tree)) {
    throw new UpstreamError('upstream-invalid', 'GitHub 返回的 tree 数据无效')
  }
  const subdir = record.subdir ?? ''
  const prefix = subdir === '' ? '' : `${subdir}/`
  const entries = []
  const entryByPath = new Map()
  let totalBytes = 0
  for (const item of tree.tree) {
    if (!item || typeof item.path !== 'string' || typeof item.type !== 'string') {
      throw new UpstreamError('upstream-invalid', 'GitHub tree 条目无效')
    }
    if (subdir !== '' && item.path === subdir) {
      if (item.type === 'commit') {
        throw new UpstreamError('upstream-unsupported', '上游子目录是一个子模块（submodule），暂不支持更新')
      }
      if (item.type === 'blob') {
        throw new UpstreamError('upstream-invalid', `上游子目录 ${subdir} 不是目录`)
      }
      continue
    }
    if (prefix !== '') {
      if (!item.path.startsWith(prefix)) continue
    } else if (item.path === '.git' || item.path.startsWith('.git/')) {
      continue
    }
    const rel = prefix === '' ? item.path : item.path.slice(prefix.length)
    if (!isSafeRelativePath(rel)) {
      throw new UpstreamError('upstream-invalid', `上游路径非法：${item.path}`)
    }
    if (item.type === 'tree') continue
    if (item.type === 'commit') {
      throw new UpstreamError('upstream-unsupported', '上游包含子模块（submodule），暂不支持更新')
    }
    if (item.type !== 'blob') {
      throw new UpstreamError('upstream-invalid', `GitHub tree 包含未知类型：${item.type}`)
    }
    if (item.mode === '120000') {
      throw new UpstreamError('upstream-unsupported', '上游包含符号链接，暂不支持更新')
    }
    const sha = String(item.sha ?? '').toLowerCase()
    if (!/^[0-9a-f]{40}$/.test(sha)) {
      throw new UpstreamError('upstream-invalid', `上游文件缺少有效 blob SHA：${rel}`)
    }
    if (entryByPath.has(rel)) {
      throw new UpstreamError('upstream-invalid', `上游路径重复：${rel}`)
    }
    const size = Number.isFinite(item.size) && item.size >= 0 ? item.size : null
    if (size !== null) totalBytes += size
    const entry = { path: rel, sha, size, mode: item.mode === '100755' ? '100755' : '100644' }
    entries.push(entry)
    entryByPath.set(rel, entry)
  }
  if (entries.length > limits.maxFiles) {
    throw new UpstreamError('upstream-unsupported', `上游文件数超过上限（${entries.length} > ${limits.maxFiles}）`)
  }
  if (totalBytes > limits.maxBytes) {
    throw new UpstreamError('upstream-unsupported', `上游文件总大小超过上限（${totalBytes} > ${limits.maxBytes} 字节）`)
  }
  if (!entryByPath.has('SKILL.md')) {
    throw new UpstreamError('upstream-invalid', '上游缺少 SKILL.md')
  }
  const rawBase = `https://raw.githubusercontent.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/${commitSha}`
  const rawUrlFor = rel => `${rawBase}/${encodePathSegments(subdir === '' ? rel : `${subdir}/${rel}`)}`
  const blobUrlFor = sha => `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/blobs/${sha}`
  const cache = new Map()
  async function fetchBlobViaApi(entry) {
    const blob = await http.fetchJson(blobUrlFor(entry.sha), {
      maxBytes: caps.githubBlob,
      accept: 'application/vnd.github+json',
    })
    if (!blob || typeof blob !== 'object' || Array.isArray(blob)) {
      throw new UpstreamError('upstream-invalid', 'GitHub blob 响应格式无效')
    }
    if (blob.encoding !== 'base64' || typeof blob.content !== 'string') {
      throw new UpstreamError('upstream-invalid', 'GitHub blob 响应必须使用 base64 编码并包含 content')
    }
    if (typeof blob.sha !== 'string' || blob.sha === '') {
      throw new UpstreamError('upstream-invalid', 'GitHub blob 响应缺少 sha')
    }
    if (!Number.isInteger(blob.size) || blob.size < 0) {
      throw new UpstreamError('upstream-invalid', 'GitHub blob 响应缺少有效 size')
    }
    const buf = decodeBase64Strict(blob.content)
    if (blob.sha.toLowerCase() !== entry.sha) {
      throw new UpstreamError('snapshot-invalid', `GitHub blob 响应 SHA 不匹配：${entry.path}`)
    }
    if (blob.size !== buf.length) {
      throw new UpstreamError('snapshot-invalid', `GitHub blob 响应大小不匹配：${entry.path}`)
    }
    return buf
  }
  async function fetchContent(rel) {
    const entry = entryByPath.get(rel)
    if (!entry) throw new UpstreamError('snapshot-invalid', `上游清单中不存在文件：${rel}`)
    if (cache.has(rel)) return cache.get(rel)
    let buf
    try {
      buf = await http.fetchBytes(rawUrlFor(rel), { maxBytes: caps.rawFile })
    } catch (e) {
      // D-026: raw is preferred; only network/timeout/non-2xx mapped to
      // upstream-unreachable falls back to the Git Blobs API once per file.
      if (!(e instanceof UpstreamError) || e.code !== 'upstream-unreachable') throw e
      buf = await fetchBlobViaApi(entry)
    }
    if (gitBlobSha1(buf) !== entry.sha) {
      throw new UpstreamError('snapshot-invalid', `下载内容校验失败（SHA-1 不匹配）：${rel}`)
    }
    if (entry.size !== null && buf.length !== entry.size) {
      throw new UpstreamError('snapshot-invalid', `下载内容大小不匹配：${rel}`)
    }
    if (rel === 'SKILL.md') cache.set(rel, buf)
    return buf
  }
  const skillBuf = await fetchContent('SKILL.md')
  const parsed = parseUpstreamSkill(skillBuf)
  return {
    kind: 'github',
    version: parsed.upstreamVersion ?? null,
    skillVersion: parsed.upstreamVersion ?? null,
    name: parsed.name,
    ref: commitSha,
    hashMode: 'git-sha1',
    fingerprint: githubFingerprint(entries),
    entries,
    fetchContent,
  }
}

async function resolveSkillsSh(record, { http, caps, limits }) {
  const [owner, repo] = record.source.split('/')
  const url = `https://skills.sh/api/download/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/${encodeURIComponent(record.skillId)}`
  const data = await http.fetchJson(url, { maxBytes: caps.skillsSh })
  const files = data?.files
  if (!Array.isArray(files)) {
    throw new UpstreamError('upstream-invalid', 'skills.sh 返回的下载快照无效（缺少 files）')
  }
  if (files.length >= SKILLS_SH_FILE_LIMIT) {
    throw new UpstreamError('upstream-unsupported', `skills.sh 快照可能被截断（≥${SKILLS_SH_FILE_LIMIT} 文件），请改用 GitHub 来源`)
  }
  const entries = []
  const entryByPath = new Map()
  const contents = new Map()
  let totalBytes = 0
  for (const file of files) {
    if (!file || typeof file !== 'object' || typeof file.path !== 'string' || typeof file.contents !== 'string') {
      throw new UpstreamError('upstream-invalid', 'skills.sh 快照条目无效')
    }
    if (!isSafeRelativePath(file.path)) {
      throw new UpstreamError('upstream-invalid', `上游路径非法：${file.path}`)
    }
    if (entryByPath.has(file.path)) {
      throw new UpstreamError('upstream-invalid', `上游路径重复：${file.path}`)
    }
    const buf = Buffer.from(file.contents, 'utf8')
    totalBytes += buf.length
    const entry = { path: file.path, sha: gitBlobSha1(buf), size: buf.length }
    entries.push(entry)
    entryByPath.set(file.path, entry)
    contents.set(file.path, buf)
  }
  if (entries.length > limits.maxFiles) {
    throw new UpstreamError('upstream-unsupported', `上游文件数超过上限（${entries.length} > ${limits.maxFiles}）`)
  }
  if (totalBytes > limits.maxBytes) {
    throw new UpstreamError('upstream-unsupported', `上游文件总大小超过上限（${totalBytes} > ${limits.maxBytes} 字节）`)
  }
  if (!entryByPath.has('SKILL.md')) {
    throw new UpstreamError('upstream-invalid', 'skills.sh 快照缺少 SKILL.md')
  }
  const parsed = parseUpstreamSkill(contents.get('SKILL.md'))
  const fingerprint = githubFingerprint(entries)
  const ref = typeof data.hash === 'string' && data.hash.trim() !== '' ? data.hash.trim() : fingerprint
  return {
    kind: 'skills-sh',
    version: parsed.upstreamVersion ?? null,
    skillVersion: parsed.upstreamVersion ?? null,
    name: parsed.name,
    ref,
    hashMode: 'git-sha1',
    fingerprint,
    entries,
    async fetchContent(rel) {
      const buf = contents.get(rel)
      if (!buf) throw new UpstreamError('snapshot-invalid', `上游清单中不存在文件：${rel}`)
      return buf
    },
  }
}

async function resolveClawHub(record, { http, caps, limits }) {
  const skillUrl = `https://clawhub.ai/api/v1/skills/${encodeURIComponent(record.slug)}`
  const meta = await http.fetchJson(skillUrl, { maxBytes: caps.clawhubMeta })
  const rawVersion = meta?.latestVersion?.version
  if (typeof rawVersion !== 'string' || rawVersion.trim() === '') {
    throw new UpstreamError('upstream-invalid', 'ClawHub 未返回最新版本号')
  }
  const version = rawVersion.trim()
  const manifest = await http.fetchJson(`${skillUrl}/versions/${encodeURIComponent(version)}`, { maxBytes: caps.clawhubMeta })
  const files = manifest?.version?.files
  if (!Array.isArray(files)) {
    throw new UpstreamError('upstream-unsupported', 'ClawHub 该版本未提供可下载文件清单（可能是 public-github 交接描述符），暂不支持更新')
  }
  const entries = []
  const entryByPath = new Map()
  let totalBytes = 0
  for (const file of files) {
    if (!file || typeof file !== 'object' || typeof file.path !== 'string') {
      throw new UpstreamError('upstream-invalid', 'ClawHub 文件清单条目无效')
    }
    if (!isSafeRelativePath(file.path)) {
      throw new UpstreamError('upstream-invalid', `上游路径非法：${file.path}`)
    }
    if (entryByPath.has(file.path)) {
      throw new UpstreamError('upstream-invalid', `上游路径重复：${file.path}`)
    }
    const sha256 = typeof file.sha256 === 'string' ? file.sha256.toLowerCase() : ''
    if (!/^[0-9a-f]{64}$/.test(sha256)) {
      throw new UpstreamError('upstream-invalid', `ClawHub 文件缺少有效 sha256：${file.path}`)
    }
    if (!Number.isInteger(file.size) || file.size < 0) {
      throw new UpstreamError('upstream-invalid', `ClawHub 文件大小无效：${file.path}`)
    }
    totalBytes += file.size
    const entry = { path: file.path, sha: sha256, size: file.size }
    entries.push(entry)
    entryByPath.set(file.path, entry)
  }
  if (entries.length > limits.maxFiles) {
    throw new UpstreamError('upstream-unsupported', `上游文件数超过上限（${entries.length} > ${limits.maxFiles}）`)
  }
  if (totalBytes > limits.maxBytes) {
    throw new UpstreamError('upstream-unsupported', `上游文件总大小超过上限（${totalBytes} > ${limits.maxBytes} 字节）`)
  }
  if (!entryByPath.has('SKILL.md')) {
    throw new UpstreamError('upstream-invalid', 'ClawHub 快照缺少 SKILL.md')
  }
  const cache = new Map()
  async function fetchContent(rel) {
    const entry = entryByPath.get(rel)
    if (!entry) throw new UpstreamError('snapshot-invalid', `上游清单中不存在文件：${rel}`)
    if (cache.has(rel)) return cache.get(rel)
    const url = `${skillUrl}/file?path=${encodeURIComponent(rel)}&version=${encodeURIComponent(version)}`
    const buf = await http.fetchBytes(url, { maxBytes: caps.clawhubFile })
    if (buf.length !== entry.size || sha256Hex(buf) !== entry.sha) {
      throw new UpstreamError('snapshot-invalid', `下载内容校验失败（大小或 SHA-256 不匹配）：${rel}`)
    }
    if (rel === 'SKILL.md') cache.set(rel, buf)
    return buf
  }
  const skillBuf = await fetchContent('SKILL.md')
  const parsed = parseUpstreamSkill(skillBuf)
  return {
    kind: 'clawhub',
    version,
    skillVersion: parsed.upstreamVersion ?? null,
    name: parsed.name,
    ref: version,
    hashMode: 'sha256',
    fingerprint: clawhubFingerprint(entries),
    entries,
    fetchContent,
  }
}

/**
 * Create the resolver service used by the Manager. `resolveLatest(record)`
 * returns a snapshot {version, ref, fingerprint, hashMode, name, entries,
 * fetchContent} without downloading every file (except skills.sh, whose
 * snapshot is a single response).
 */
export function createUpstreamService({
  fetchImpl,
  env = process.env,
  userAgent = `dsh-skill-admin/${PACKAGE_VERSION}`,
  timeoutMs = REQUEST_TIMEOUT_MS,
  caps = HTTP_LIMITS,
  limits = UPSTREAM_LIMITS,
} = {}) {
  const http = createUpstreamHttp({ fetchImpl, env, userAgent, timeoutMs })
  const deps = { http, caps, limits }
  async function resolveLatest(record) {
    let rec
    try {
      rec = normalizeUpstream(record)
    } catch (e) {
      throw new UpstreamError('upstream-invalid', e?.message ?? 'invalid upstream configuration')
    }
    if (rec.kind === 'github') return resolveGitHub(rec, deps)
    if (rec.kind === 'skills-sh') return resolveSkillsSh(rec, deps)
    if (rec.kind === 'clawhub') return resolveClawHub(rec, deps)
    throw new UpstreamError('upstream-invalid', `unsupported upstream kind: ${rec.kind}`)
  }
  return { resolveLatest, http }
}
