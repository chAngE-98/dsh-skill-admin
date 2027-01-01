import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseSkillFile, parseStrictBoolean, SkillParseError } from '../src/frontmatter.js'
import { mkTmpDir, rmTmp } from './helpers.js'

test('parses folded description, metadata version and invocation flags', () => {
  const text = [
    '---',
    'name: sample-skill',
    'description: >',
    '  First line of the description',
    '  continues here.',
    'disable-model-invocation: true',
    'user-invocable: YES',
    'metadata:',
    '  version: "2.4.1"',
    '  scope: demo',
    '---',
    '',
    '# Body',
    '',
    'Instructions.',
    '',
  ].join('\n')
  const parsed = parseSkillFile(text)
  assert.equal(parsed.name, 'sample-skill')
  assert.equal(parsed.description, 'First line of the description continues here.')
  assert.equal(parsed.upstreamVersion, '2.4.1')
  assert.deepEqual(parsed.upstreamInvocation, { modelInvocable: false, userInvocable: true })
  assert.equal(parsed.frontmatter.metadata.scope, 'demo')
  assert.equal(parsed.body, '# Body\n\nInstructions.')
})

test('defaults invocation to model+user permitted when frontmatter omits flags', () => {
  const parsed = parseSkillFile('---\nname: defaults\ndescription: "Quoted: description"\nwhen_to_use: When testing\n---\nbody')
  assert.equal(parsed.description, 'Quoted: description')
  assert.equal(parsed.whenToUse, 'When testing')
  assert.deepEqual(parsed.upstreamInvocation, { modelInvocable: true, userInvocable: true })
  assert.equal(parsed.upstreamVersion, undefined)
})

test('supports literal block scalars and top-level version', () => {
  const parsed = parseSkillFile('---\nname: literal\ndescription: |\n  line one\n  line two\nversion: 1.2.3\nuser-invocable: off\n---\nbody')
  assert.equal(parsed.description, 'line one\nline two')
  assert.equal(parsed.upstreamVersion, '1.2.3')
  assert.deepEqual(parsed.upstreamInvocation, { modelInvocable: true, userInvocable: false })
})

test('strict booleans accept documented spellings and reject others', () => {
  for (const v of ['true', 'TRUE', 'yes', 'On', '1', true]) assert.equal(parseStrictBoolean(v, 'x'), true)
  for (const v of ['false', 'NO', 'off', '0', false]) assert.equal(parseStrictBoolean(v, 'x'), false)
  for (const v of ['maybe', '2', '']) assert.throws(() => parseStrictBoolean(v, 'x'), SkillParseError)
})

test('invalid invocation value rejects the whole skill', () => {
  assert.throws(() => parseSkillFile('---\nname: bad\ndescription: x\ndisable-model-invocation: maybe\n---\n'), /must be a boolean/)
})

test('rejects missing frontmatter, closing fence, name and description', () => {
  assert.throws(() => parseSkillFile('# no frontmatter'), /missing YAML frontmatter/)
  assert.throws(() => parseSkillFile('---\nname: x\ndescription: y\n'), /missing closing/)
  assert.throws(() => parseSkillFile('---\ndescription: y\n---\n'), /name is required/)
  assert.throws(() => parseSkillFile('---\nname: Bad_Name\ndescription: y\n---\n'), /kebab-case/)
  assert.throws(() => parseSkillFile('---\nname: good\n---\n'), /missing frontmatter.description/)
})

test('block metadata lists do not break parsing', () => {
  const text = '---\nname: meta\ndescription: x\nmetadata:\n  version: "3.0.0"\n  sponsors:\n    - A\n    - B\n---\nbody'
  const parsed = parseSkillFile(text)
  assert.equal(parsed.upstreamVersion, '3.0.0')
})

test('representative installed-skill fixtures parse versions and upstream invocation flags', () => {
  const base = mkTmpDir('test-frontmatter-skills-')
  // Frontmatter invocation flags are recorded as authored upstream; Skill Admin's
  // unified policy (modelInvocable:false, userInvocable:true) still gates usage.
  const fixtures = {
    'disk-cleanup': {
      markdown: '---\nname: disk-cleanup\ndescription: A local cleanup helper skill for fixture tests.\ndisable-model-invocation: true\nuser-invocable: true\nmetadata:\n  version: "1.0.0"\n---\n\n# disk-cleanup\n\n' + 'Fixture body line.\n'.repeat(10),
      version: '1.0.0',
      invocation: { modelInvocable: false, userInvocable: true },
    },
    impeccable: {
      markdown: '---\nname: impeccable\ndescription: A design quality skill fixture with the 4.13.22 frontmatter shape.\nversion: 4.13.22\nuser-invocable: true\nlicense: Apache 2.0\n---\n\n# Impeccable\n\n' + 'Fixture body line.\n'.repeat(10),
      version: '4.13.22',
      invocation: { modelInvocable: true, userInvocable: true },
    },
    'ppt-master': {
      markdown: '---\nname: ppt-master\ndescription: >\n  A presentation workflow fixture with metadata version and no\n  manual-only invocation override.\nmetadata:\n  version: "8.5.2"\n  license: "MIT"\n---\n\n# PPT Master\n\n' + 'Fixture body line.\n'.repeat(10),
      version: '8.5.2',
      invocation: { modelInvocable: true, userInvocable: true },
    },
  }
  try {
    for (const [name, spec] of Object.entries(fixtures)) {
      const dir = join(base, name)
      mkdirSync(dir, { recursive: true })
      const file = join(dir, 'SKILL.md')
      writeFileSync(file, spec.markdown, 'utf8')
      const parsed = parseSkillFile(readFileSync(file, 'utf8'))
      assert.equal(parsed.name, name)
      assert.equal(parsed.upstreamVersion, spec.version)
      assert.deepEqual(parsed.upstreamInvocation, spec.invocation)
      assert.ok(parsed.description.length > 20)
      assert.ok(parsed.body.length > 100)
    }
  } finally {
    rmTmp(base)
  }
})
