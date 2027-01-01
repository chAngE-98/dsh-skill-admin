import test from 'node:test'
import assert from 'node:assert/strict'
import { join, resolve } from 'node:path'
import { loadAdapters, validateManifest, argvForEvent, substituteArgv, extractContextTexts } from '../src/adapters.js'
import { extractTouchedPaths, hashText, makeContextMessage } from '../src/hook-runtime.js'
import { ROOT, mkTmpDir, rmTmp } from './helpers.js'
import { writeFileSync } from 'node:fs'

test('bundled impeccable adapter is valid and version-bound to 4.13.22', () => {
  const { adapters, errors } = loadAdapters(join(ROOT, 'adapters'))
  assert.deepEqual(errors, [])
  assert.equal(adapters.length, 1)
  const a = adapters[0]
  assert.equal(a.id, 'impeccable')
  assert.equal(a.skill, 'impeccable')
  assert.equal(a.upstream.version, '4.13.22')
  assert.equal(a.defaultEnabled, false)
  assert.deepEqual(Object.keys(a.events).sort(), ['post-tool', 'turn-stop'])
  assert.deepEqual(a.events['post-tool'].tools, ['write', 'edit', 'apply_patch'])
  assert.ok(a.events['post-tool'].output.ignorePatterns.some(p => p.includes('No deterministic design-quality issues found')))
  const win = argvForEvent(a, 'post-tool', 'win32')
  assert.equal(win[0], '{skillDir}\\scripts\\impeccable.cmd')
  assert.equal(win[1], 'hook')
  assert.equal(argvForEvent(a, 'post-tool', 'linux')[0], '{skillDir}/scripts/impeccable')
})

test('validateManifest rejects malformed manifests with file-specific errors', () => {
  assert.throws(() => validateManifest({}, 'x.json'), /id must be a non-empty string/)
  assert.throws(() => validateManifest({ id: 'a', skill: 's', upstream: {}, events: {} }, 'x.json'), /upstream\.version/)
  assert.throws(() => validateManifest({ id: 'a', skill: 's', upstream: { version: '1' }, events: { 'post-tool': { command: { posix: [] } } } }, 'x.json'), /non-empty array/)
  assert.throws(() => validateManifest({ id: 'a', skill: 's', upstream: { version: '1' }, events: { 'post-tool': { command: { posix: ['x'] }, output: { format: 'yaml' } } } }, 'x.json'), /format/)
})

test('loadAdapters reports invalid files without throwing and rejects duplicate ids', () => {
  const dir = mkTmpDir('test-adapters-')
  try {
    writeFileSync(join(dir, 'a.json'), JSON.stringify({ id: 'a', skill: 's', upstream: { version: '1' }, events: { 'post-tool': { command: { posix: ['echo'] } } } }))
    writeFileSync(join(dir, 'b.json'), '{not json')
    writeFileSync(join(dir, 'c.json'), JSON.stringify({ id: 'a', skill: 's', upstream: { version: '1' }, events: { 'turn-stop': { command: { posix: ['echo'] } } } }))
    const { adapters, errors } = loadAdapters(dir)
    assert.equal(adapters.length, 1)
    assert.equal(errors.length, 2)
    assert.ok(errors.some(e => e.message.includes('duplicate adapter id')))
  } finally { rmTmp(dir) }
})

test('substituteArgv replaces runtime placeholders without touching other text', () => {
  const skillDir = resolve('skills', 'imp')
  const workspace = resolve('proj')
  assert.deepEqual(
    substituteArgv(['{skillDir}\\scripts\\x.cmd', 'hook', '{workspace}', '{skillDir}'], { skillDir, workspace, skillPath: join(skillDir, 'SKILL.md') }),
    [`${skillDir}\\scripts\\x.cmd`, 'hook', workspace, skillDir],
  )
})

test('extractContextTexts supports Claude hook JSON, text output and ignore patterns', () => {
  const spec = { format: 'json', contextPaths: ['hookSpecificOutput.additionalContext'], ignorePatterns: ['No deterministic design-quality issues found'] }
  const ok = extractContextTexts(spec, JSON.stringify({ hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: '[impeccable@1] findings: L13 gradient-text' } }))
  assert.equal(ok.texts.length, 1)
  assert.match(ok.texts[0], /gradient-text/)
  const clean = extractContextTexts(spec, JSON.stringify({ hookSpecificOutput: { additionalContext: '[impeccable@1] Design hook scanned x. No deterministic design-quality issues found. Follow guidance.' } }))
  assert.deepEqual(clean.texts, [])
  assert.equal(clean.ignored, 1)
  assert.deepEqual(extractContextTexts(spec, '').texts, [])
  assert.throws(() => extractContextTexts(spec, 'not json'), /not valid JSON/)
  const multi = extractContextTexts({ format: 'json', contextPaths: ['a', 'nested.b', 'missing'], ignorePatterns: [] }, JSON.stringify({ a: 'one', nested: { b: ['two', 'three'] } }))
  assert.deepEqual(multi.texts, ['one', 'two', 'three'])
  assert.deepEqual(extractContextTexts({ format: 'text', ignorePatterns: [] }, 'plain output\n').texts, ['plain output'])
})

test('extractTouchedPaths covers write/edit common fields and apply_patch multi-file input', () => {
  const cwd = resolve('proj')
  assert.deepEqual(extractTouchedPaths('write', { file_path: 'src/App.tsx', content: 'x' }, cwd, ['write']), [join(cwd, 'src', 'App.tsx')])
  assert.deepEqual(extractTouchedPaths('read', { file_path: 'src/App.tsx' }, cwd, ['write']), [])
  assert.deepEqual(extractTouchedPaths('edit', { path: './a.css' }, cwd, ['edit']), [join(cwd, 'a.css')])
  const patch = [
    '*** Begin Patch',
    '*** Add File: src/New.tsx',
    '+new',
    '*** Update File: src/Old.css',
    '@@',
    '-a',
    '+b',
    '*** Move to: src/Moved.css',
    '*** Delete File: src/Dead.html',
    '*** End Patch',
  ].join('\n')
  assert.deepEqual(extractTouchedPaths('apply_patch', { input: patch }, cwd, ['apply_patch']), [
    join(cwd, 'src', 'New.tsx'),
    join(cwd, 'src', 'Old.css'),
    join(cwd, 'src', 'Moved.css'),
    join(cwd, 'src', 'Dead.html'),
  ])
  assert.deepEqual(extractTouchedPaths('apply_patch', { input: null }, cwd, ['apply_patch']), [])
})

test('context messages and hashes keep the producer label', () => {
  const msg = makeContextMessage('[impeccable@1] findings', 'impeccable: findings after edit')
  assert.equal(msg.role, 'user')
  assert.equal(msg.source.kind, 'skill-admin')
  assert.equal(msg.source.form, 'notice')
  assert.equal(msg.content[0].text, '[impeccable@1] findings')
  assert.match(msg.id, /^[0-9a-f-]{36}$/)
  assert.equal(hashText('a'), hashText('a'))
  assert.notEqual(hashText('a'), hashText('b'))
  assert.ok(msg.source.summary.length <= 118)
})
