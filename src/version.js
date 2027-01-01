/** Single source of truth for the plugin version (read from package.json once). */
import { readFileSync } from 'node:fs'

let version = '0.0.0'
try {
  const parsed = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  if (typeof parsed?.version === 'string' && parsed.version !== '') version = parsed.version
} catch { /* keep the neutral fallback when package.json is unreadable */ }

export const PACKAGE_VERSION = version
