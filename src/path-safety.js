/**
 * Cross-platform path-segment safety for untrusted upstream and local install
 * paths. The strictest Windows rules apply on every platform so a path accepted
 * on Linux/macOS is still safe and representable on Windows.
 */
const WINDOWS_INVALID_CHARS_RE = /[<>:"|?*]/
const WINDOWS_RESERVED_DEVICE_RE = /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9]|CONIN\$|CONOUT\$)$/i

/**
 * Return true only for a relative POSIX-style path whose segments are safe on
 * all platforms. Rejects empty/absolute/drive paths, backslashes, NUL/control
 * characters, empty/`.`/`..` segments, Windows-illegal characters, segments
 * ending in a dot or space, and Windows reserved device names (also with an
 * extension, e.g. `nul.txt`, and CONIN$/CONOUT$).
 */
export function isSafeRelativePath(value) {
  if (typeof value !== 'string' || value === '') return false
  if (value.includes('\\') || value.includes('\0')) return false
  if (/[\u0000-\u001f\u007f]/.test(value)) return false
  if (value.startsWith('/')) return false
  if (/^[A-Za-z]:/.test(value)) return false
  for (const segment of value.split('/')) {
    if (segment === '' || segment === '.' || segment === '..') return false
    if (WINDOWS_INVALID_CHARS_RE.test(segment)) return false
    if (segment.endsWith('.') || segment.endsWith(' ')) return false
    // Windows treats the stem before the first dot as the device name too.
    if (WINDOWS_RESERVED_DEVICE_RE.test(segment.split('.')[0])) return false
  }
  return true
}
