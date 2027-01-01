/**
 * Minimal YAML frontmatter parser for SKILL.md and flat skill files.
 * Supports the subset DSH user skills use: scalar keys, quoted strings, block
 * scalars (>, | and chomping indicators), and one level of nested mappings/lists
 * (e.g. metadata.version, metadata.sponsors). It is intentionally not a general
 * YAML implementation: unsupported shapes are skipped and surfaced through the
 * parsed frontmatter rather than crashing the whole source scan.
 */
export class SkillParseError extends Error {
  constructor(message) {
    super(message)
    this.name = 'SkillParseError'
  }
}

export const KEBAB_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

function indentOf(line) {
  const m = line.match(/^[ \t]*/)
  return m ? m[0].length : 0
}

function stripInlineComment(value) {
  // A comment starts at whitespace followed by # (so URLs and "#hex" in scalars survive).
  const m = value.match(/^(.*?)(?:\s+#.*)$/)
  return m ? m[1].trimEnd() : value.trim()
}

function parseScalar(raw) {
  let v = raw.trim()
  if (v === '') return ''
  if (v.startsWith('"') && v.endsWith('"') && v.length >= 2) {
    try { return JSON.parse(v) } catch { return v.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, '\\') }
  }
  if (v.startsWith("'") && v.endsWith("'") && v.length >= 2) return v.slice(1, -1).replace(/''/g, "'")
  if (v.startsWith('[') && v.endsWith(']')) {
    const inner = v.slice(1, -1).trim()
    if (inner === '') return []
    return inner.split(',').map(part => parseScalar(part.trim()))
  }
  if (v === '{}') return {}
  if (v === 'null' || v === '~') return null
  return stripInlineComment(v)
}

function parseBlockScalar(lines, startIndex, style) {
  // Collect lines that are blank or indented; stop at the first non-blank top-level line.
  const raw = []
  let i = startIndex
  while (i < lines.length) {
    const line = lines[i]
    if (line.trim() === '') { raw.push(''); i++; continue }
    if (indentOf(line) === 0) break
    raw.push(line); i++
  }
  let minIndent = Infinity
  for (const line of raw) if (line.trim() !== '') minIndent = Math.min(minIndent, indentOf(line))
  if (!Number.isFinite(minIndent)) minIndent = 0
  const stripped = raw.map(line => line.slice(Math.min(minIndent, line.length)))
  while (stripped.length > 0 && stripped[stripped.length - 1] === '') stripped.pop()
  if (style === '|') return { value: stripped.join('\n'), next: i }
  // Folded style: single newlines become spaces, blank lines become paragraph breaks.
  const paragraphs = []
  let current = []
  for (const line of stripped) {
    if (line.trim() === '') {
      if (current.length > 0) { paragraphs.push(current.join(' ')); current = [] }
    } else {
      current.push(line.trim())
    }
  }
  if (current.length > 0) paragraphs.push(current.join(' '))
  return { value: paragraphs.join('\n'), next: i }
}

function parseNestedMap(lines, startIndex) {
  const out = {}
  let i = startIndex
  let childIndent = null
  while (i < lines.length) {
    const line = lines[i]
    if (line.trim() === '' || line.trim().startsWith('#')) { i++; continue }
    const ind = indentOf(line)
    if (ind === 0) break
    if (childIndent === null) childIndent = ind
    if (ind < childIndent) break
    const trimmed = line.trim()
    if (trimmed.startsWith('- ')) {
      // List items are not needed by the registry; keep them out of the scalar map.
      i++; continue
    }
    const m = trimmed.match(/^([A-Za-z0-9_.-]+):(?:\s+(.*))?$/)
    if (m && ind === childIndent) {
      const key = m[1]
      let rest = (m[2] ?? '').trim()
      if (/^[>|][+-]?$/.test(rest)) {
        const block = parseBlockScalar(lines, i + 1, rest[0])
        out[key] = block.value
        i = block.next
        continue
      }
      out[key] = rest === '' ? '' : parseScalar(rest)
    }
    i++
  }
  return { value: out, next: i }
}

/** Parse the supported YAML subset from frontmatter lines. */
export function parseYamlSubset(lines) {
  const out = {}
  let i = 0
  while (i < lines.length) {
    const rawLine = lines[i]
    if (rawLine.trim() === '' || rawLine.trim().startsWith('#') || indentOf(rawLine) > 0) { i++; continue }
    const m = rawLine.match(/^([A-Za-z0-9_.-]+):(?:\s+(.*))?$/)
    if (!m) { i++; continue }
    const key = m[1]
    let rest = (m[2] ?? '').trim()
    if (rest === '') {
      // Nested mapping (e.g. metadata:) or an empty scalar. Look ahead for indented content.
      let j = i + 1
      let hasChild = false
      while (j < lines.length) {
        const l = lines[j]
        if (l.trim() === '' || l.trim().startsWith('#')) { j++; continue }
        hasChild = indentOf(l) > 0
        break
      }
      if (hasChild) {
        const nested = parseNestedMap(lines, i + 1)
        out[key] = nested.value
        i = nested.next
        continue
      }
      out[key] = ''
      i++
      continue
    }
    if (/^[>|][+-]?$/.test(rest)) {
      const block = parseBlockScalar(lines, i + 1, rest[0])
      out[key] = block.value
      i = block.next
      continue
    }
    const scalar = parseScalar(rest)
    if (typeof scalar === 'string' && !/^["'[]/.test(rest)) {
      // Plain scalars may continue on indented lines (folded with spaces; blank lines
      // separate paragraphs). Stop at a mapping/list line or a non-indented line.
      const parts = [scalar]
      let j = i + 1
      let pendingBlank = false
      while (j < lines.length) {
        const line = lines[j]
        if (line.trim() === '') { pendingBlank = parts.length > 0; j++; continue }
        if (indentOf(line) === 0) break
        const trimmed = line.trim()
        if (/^[A-Za-z0-9_.-]+:(?:\s|$)/.test(trimmed) || trimmed.startsWith('- ')) break
        if (pendingBlank) { parts.push('\n' + trimmed); pendingBlank = false } else parts.push(' ' + trimmed)
        j++
      }
      out[key] = parts.join('')
      i = j
      continue
    }
    out[key] = scalar
    i++
  }
  return out
}

/** Split a skill markdown file into raw frontmatter lines and body, or throw SkillParseError. */
export function splitSkillMarkdown(text) {
  if (typeof text !== 'string') throw new SkillParseError('skill file is not text')
  const normalized = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  const lines = normalized.split('\n')
  if (lines.length === 0 || lines[0].trim() !== '---') throw new SkillParseError('missing YAML frontmatter opening "---"')
  let end = -1
  for (let i = 1; i < lines.length; i++) {
    if (lines[i].trim() === '---' || lines[i].trim() === '...') { end = i; break }
  }
  if (end === -1) throw new SkillParseError('missing closing "---" for YAML frontmatter')
  return { yamlLines: lines.slice(1, end), body: lines.slice(end + 1).join('\n').trim() }
}

/** Parse the strict boolean spellings DSH accepts; invalid input throws. */
export function parseStrictBoolean(value, where) {
  if (typeof value === 'boolean') return value
  const s = String(value).trim().toLowerCase()
  if (['true', 'yes', 'on', '1'].includes(s)) return true
  if (['false', 'no', 'off', '0'].includes(s)) return false
  throw new SkillParseError(`${where} must be a boolean (true/false/yes/no/on/off/1/0), got ${JSON.stringify(value)}`)
}

function normalizeDescription(value) {
  // Faithful to the parsed scalar: folded (>-) already became one line; literal (|)
  // keeps its newlines. Only the outer whitespace is trimmed here.
  return String(value ?? '').trim()
}

/**
 * Parse one SKILL.md / flat skill file.
 * @param {string} text raw file text
 * @returns {{name:string, description:string, whenToUse?:string, upstreamVersion?:string, license?:string,
 *   upstreamInvocation:{modelInvocable:boolean,userInvocable:boolean}, frontmatter:object, body:string}}
 */
export function parseSkillFile(text) {
  const { yamlLines, body } = splitSkillMarkdown(text)
  const fm = parseYamlSubset(yamlLines)
  const nameRaw = fm.name
  if (typeof nameRaw !== 'string' || nameRaw.trim() === '') throw new SkillParseError('frontmatter.name is required')
  const name = nameRaw.trim()
  if (!KEBAB_RE.test(name)) throw new SkillParseError(`invalid skill name "${name}" (expected kebab-case)`)
  const description = normalizeDescription(fm.description)
  if (!description) throw new SkillParseError(`skill "${name}" is missing frontmatter.description`)
  const whenRaw = fm.whenToUse ?? fm.when_to_use ?? fm['when-to-use']
  const whenToUse = typeof whenRaw === 'string' && whenRaw.trim() !== '' ? whenRaw.trim() : undefined

  const disableRaw = fm['disable-model-invocation']
  const userRaw = fm['user-invocable']
  const disableModel = disableRaw === undefined ? false : parseStrictBoolean(disableRaw, 'disable-model-invocation')
  const userInvocable = userRaw === undefined ? true : parseStrictBoolean(userRaw, 'user-invocable')

  let upstreamVersion
  if (typeof fm.version === 'string' && fm.version.trim() !== '') upstreamVersion = fm.version.trim()
  else if (fm.metadata && typeof fm.metadata === 'object' && typeof fm.metadata.version === 'string' && fm.metadata.version.trim() !== '') upstreamVersion = fm.metadata.version.trim()
  else if (typeof fm.version === 'number') upstreamVersion = String(fm.version)

  const license = typeof fm.license === 'string' && fm.license.trim() !== '' ? fm.license.trim() : undefined

  return {
    name,
    description,
    whenToUse,
    upstreamVersion,
    license,
    upstreamInvocation: { modelInvocable: !disableModel, userInvocable },
    frontmatter: fm,
    body,
  }
}
