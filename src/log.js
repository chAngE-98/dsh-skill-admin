/**
 * Append-only NDJSON logger for Skill Admin. Logging failures never break hooks
 * or the registry. One rotated backup (`skill-admin.jsonl.1`) is kept.
 */
import fs from 'node:fs'
import path from 'node:path'
import { resolvePath } from './config.js'

export function createLogger({ logDir, maxBytes = 2 * 1024 * 1024, fsImpl = fs, now = () => new Date() }) {
  const dir = resolvePath(logDir)
  const file = path.join(dir, 'skill-admin.jsonl')
  let warned = false

  function rotateIfNeeded(extraBytes) {
    try {
      const st = fsImpl.statSync(file)
      if (st.size + extraBytes > maxBytes) {
        const backup = file + '.1'
        try { fsImpl.rmSync(backup, { force: true }) } catch { /* ignore */ }
        try { fsImpl.renameSync(file, backup) } catch { /* another writer may have rotated; append anyway */ }
      }
    } catch { /* missing file is fine */ }
  }

  function log(level, event, fields = {}) {
    let entry
    try { entry = { ts: now().toISOString(), level, event, ...fields } } catch { return }
    let line
    try { line = JSON.stringify(entry) + '\n' } catch { return }
    try {
      fsImpl.mkdirSync(dir, { recursive: true })
      rotateIfNeeded(Buffer.byteLength(line, 'utf8'))
      fsImpl.appendFileSync(file, line, 'utf8')
    } catch (e) {
      if (!warned) {
        warned = true
        try { process.stderr.write(`[skill-admin] log write failed: ${e.message}\n`) } catch { /* ignore */ }
      }
    }
  }

  function tail(n = 10) {
    let lines
    try {
      lines = fsImpl.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean)
    } catch {
      return []
    }
    const count = Math.max(1, Math.min(Number.isFinite(n) ? Math.floor(n) : 10, 200))
    const out = []
    for (const line of lines.slice(-count)) {
      try { out.push(JSON.parse(line)) } catch { out.push({ raw: line }) }
    }
    return out
  }

  return { log, tail, file, dir }
}

export function formatLogEntry(entry) {
  if (!entry || typeof entry !== 'object') return String(entry)
  if (entry.raw !== undefined) return String(entry.raw)
  const time = typeof entry.ts === 'string' ? entry.ts.slice(11, 19) : '--:--:--'
  const parts = [time, String(entry.level ?? 'info').toUpperCase(), String(entry.event ?? '-')]
  if (entry.outcome) parts.push(`outcome=${entry.outcome}`)
  if (entry.adapter) parts.push(`adapter=${entry.adapter}`)
  if (entry.tool) parts.push(`tool=${entry.tool}`)
  if (entry.file) parts.push(`file=${entry.file}`)
  if (entry.exitCode !== undefined) parts.push(`exit=${entry.exitCode}`)
  if (entry.durationMs !== undefined) parts.push(`ms=${entry.durationMs}`)
  if (entry.summary) parts.push(`summary=${String(entry.summary).slice(0, 160)}`)
  if (entry.message) parts.push(`message=${String(entry.message).slice(0, 300)}`)
  return parts.join(' ')
}
