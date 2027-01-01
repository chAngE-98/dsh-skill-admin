import test from 'node:test'
import assert from 'node:assert/strict'
import { cpSync, readFileSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { mkTmpDir, rmTmp } from './helpers.js'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

test('check script validates name consistency, XSS sinks, and zh/en locale key parity', () => {
  const dir = mkTmpDir('test-check-script-')
  try {
    for (const item of ['package.json', 'cordis.patch.yml', 'client.js', 'index.js', 'icon.svg', 'locale', 'adapters', 'src', 'scripts']) {
      cpSync(join(ROOT, item), join(dir, item), { recursive: true })
    }
    const run = () => spawnSync(process.execPath, [join(dir, 'scripts', 'check.mjs')], { cwd: dir, encoding: 'utf8' })
    let res = run()
    assert.equal(res.status, 0, res.stderr)
    assert.match(res.stdout, /check ok:/)

    const clientPath = join(dir, 'client.js')
    const originalClient = readFileSync(clientPath, 'utf8')

    writeFileSync(clientPath, originalClient.replace('    const zh = {', "    const zh = {\n      __danger: 'x', dangerouslySetInnerHTML: true,"))
    res = run()
    assert.notEqual(res.status, 0)
    assert.match(res.stderr, /injection sinks/)

    writeFileSync(clientPath, originalClient.replace('    const zh = {', "    const zh = {\n      __onlyZh: 'x',"))
    res = run()
    assert.notEqual(res.status, 0)
    assert.match(res.stderr, /keys differ/)

    writeFileSync(clientPath, originalClient.replace(/id:\s*'[^']+'/, "id: '@wrong/package'"))
    res = run()
    assert.notEqual(res.status, 0)
    assert.match(res.stderr, /loader id/)

    writeFileSync(clientPath, originalClient)
    const pkgPath = join(dir, 'package.json')
    const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'))
    pkg.name = `${pkg.name}-mismatch`
    writeFileSync(pkgPath, JSON.stringify(pkg, null, 2))
    res = run()
    assert.notEqual(res.status, 0)
    assert.match(res.stderr, /cordis\.patch\.yml name/)
  } finally {
    rmTmp(dir)
  }
})
