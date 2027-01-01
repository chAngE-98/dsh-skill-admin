#!/usr/bin/env node
/** Syntax and manifest sanity checks (no network, no real engine, no home writes). */
import { readdirSync, statSync, readFileSync, existsSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import vm from 'node:vm'
import { validateManifest } from '../src/adapters.js'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const skip = new Set(['node_modules', '.tmp', '.git', '.impeccable'])
const jsFiles = []
const jsonFiles = []
function walk(dir) {
  for (const entry of readdirSync(dir)) {
    if (skip.has(entry)) continue
    const p = join(dir, entry)
    const st = statSync(p)
    if (st.isDirectory()) walk(p)
    else if (/\.(js|mjs)$/.test(entry)) jsFiles.push(p)
    else if (entry.endsWith('.json')) jsonFiles.push(p)
  }
}
walk(root)
let failed = 0
for (const file of jsFiles) {
  const res = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' })
  if (res.status !== 0) { failed++; console.error(`SYNTAX FAIL ${relative(root, file)}\n${res.stderr}`) }
}
for (const file of jsonFiles) {
  try { JSON.parse(readFileSync(file, 'utf8')) } catch (e) { failed++; console.error(`JSON FAIL ${relative(root, file)}: ${e.message}`) }
}
const adaptersDir = join(root, 'adapters')
if (existsSync(adaptersDir)) {
  for (const file of readdirSync(adaptersDir).filter(f => f.endsWith('.json'))) {
    try { validateManifest(JSON.parse(readFileSync(join(adaptersDir, file), 'utf8')), `adapters/${file}`) }
    catch (e) { failed++; console.error(`ADAPTER FAIL ${e.message}`) }
  }
}
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
if (!pkg.dsh?.bundle?.patch) { failed++; console.error('PACKAGE FAIL missing dsh.bundle.patch') }
for (const f of [pkg.dsh?.bundle?.patch, 'index.js', 'client.js', 'cordis.patch.yml', 'locale/en.json', 'locale/zh.json', 'icon.svg']) {
  if (!f || !existsSync(join(root, f))) { failed++; console.error(`PACKAGE FAIL missing ${f}`) }
}
if (pkg.exports?.['./client'] !== './client.js') { failed++; console.error('PACKAGE FAIL missing exports["./client"] -> "./client.js"') }
if (pkg.dsh?.client?.platform !== 'web') { failed++; console.error('PACKAGE FAIL dsh.client.platform must be "web"') }
if (!Array.isArray(pkg.dsh?.client?.inject)) { failed++; console.error('PACKAGE FAIL dsh.client.inject must be an array') }
if (!Array.isArray(pkg.files) || !pkg.files.includes('client.js')) { failed++; console.error('PACKAGE FAIL files must include client.js') }
const clientFile = join(root, 'client.js')
if (existsSync(clientFile)) {
  const client = readFileSync(clientFile, 'utf8')
  if (client.includes('@deepseek-ai/')) { failed++; console.error('CLIENT FAIL client.js must not reference @deepseek-ai packages') }
  if (/\brequire\s*\.\s*async\s*\(/.test(client)) { failed++; console.error('CLIENT FAIL client.js must not use require.async') }
  if (/\bdangerouslySetInnerHTML\b|\binnerHTML\b|\bouterHTML\b|\binsertAdjacentHTML\b|\bdocument\s*\.\s*write\s*\(|\beval\s*\(|\bnew\s+Function\b/.test(client)) {
    failed++
    console.error('CLIENT FAIL client.js must not contain HTML/script injection sinks')
  }
  const required = []
  const requirePattern = /\brequire\s*\(\s*(['"])([^'"]+)\1\s*\)/g
  let match
  while ((match = requirePattern.exec(client)) !== null) required.push(match[2])
  const disallowed = [...new Set(required.filter(id => id !== 'react'))]
  if (disallowed.length > 0) { failed++; console.error(`CLIENT FAIL client.js requires disallowed module(s): ${disallowed.join(', ')}`) }

  let clientModule = null
  try {
    const sandbox = {
      window: { __ModuleLoader__: { load(module) { clientModule = module } } },
      console,
      setTimeout,
      clearTimeout,
    }
    vm.runInNewContext(client, sandbox, { filename: 'client.js', timeout: 5000 })
  } catch (e) {
    failed++
    console.error(`CLIENT FAIL cannot evaluate client.js loader: ${e.message}`)
  }
  if (clientModule) {
    if (clientModule.id !== pkg.name) {
      failed++
      console.error(`CLIENT FAIL loader id "${clientModule.id}" does not match package.json name "${pkg.name}"`)
    }
    if (typeof clientModule.factory !== 'function') {
      failed++
      console.error('CLIENT FAIL loader entry has no factory(require)')
    } else {
      let dictionaries = null
      try {
        const fakeReact = {
          createElement() { return null },
          Fragment: 'Fragment',
          useState(initial) { return [typeof initial === 'function' ? initial() : initial, () => {}] },
          useEffect() {},
          useLayoutEffect() {},
          useMemo(fn) { return fn() },
          useCallback(fn) { return fn },
          useRef(value) { return { current: value } },
          useReducer(state) { return [state, () => {}] },
          useSyncExternalStore(_subscribe, getSnapshot) { return getSnapshot() },
        }
        const moduleObj = clientModule.factory(id => {
          if (id === 'react') return fakeReact
          throw new Error(`unexpected require(${JSON.stringify(id)})`)
        })
        const fakeCtx = {
          effect(fn) { try { const dispose = fn(); return typeof dispose === 'function' ? dispose : () => {} } catch { return () => {} } },
          locale: {
            register(_ns, dict) { dictionaries = dict; return () => {} },
            bind() { return key => key },
          },
          slots: {
            inject(_name, cb) { try { const dispose = cb(); return typeof dispose === 'function' ? dispose : () => {} } catch { return () => {} } },
            register() { return () => {} },
          },
        }
        if (!moduleObj || typeof moduleObj.apply !== 'function') throw new Error('client module has no apply(ctx)')
        moduleObj.apply(fakeCtx)
      } catch (e) {
        failed++
        console.error(`CLIENT FAIL cannot load factory dictionaries: ${e.message}`)
      }
      if (!dictionaries || !dictionaries.zh || !dictionaries.en
        || typeof dictionaries.zh !== 'object' || typeof dictionaries.en !== 'object') {
        failed++
        console.error('CLIENT FAIL factory did not register zh/en dictionaries')
      } else {
        const zhKeys = Object.keys(dictionaries.zh).sort()
        const enKeys = Object.keys(dictionaries.en).sort()
        const missingEn = zhKeys.filter(k => !(k in dictionaries.en))
        const missingZh = enKeys.filter(k => !(k in dictionaries.zh))
        if (missingEn.length > 0 || missingZh.length > 0) {
          failed++
          console.error(`CLIENT FAIL zh/en dictionary keys differ: missing en=[${missingEn.join(', ')}] missing zh=[${missingZh.join(', ')}]`)
        }
        for (const [lang, dict] of [['zh', dictionaries.zh], ['en', dictionaries.en]]) {
          for (const [key, value] of Object.entries(dict)) {
            if (typeof value !== 'string') { failed++; console.error(`CLIENT FAIL ${lang}.${key} must be a string`) }
          }
        }
      }
    }
  } else if (existsSync(clientFile)) {
    failed++
    console.error('CLIENT FAIL client.js did not call __ModuleLoader__.load')
  }
}
const localeFiles = ['locale/en.json', 'locale/zh.json'].filter(f => existsSync(join(root, f)))
for (const f of localeFiles) {
  const j = JSON.parse(readFileSync(join(root, f), 'utf8'))
  if (!j.meta?.title || !j.meta?.description) { failed++; console.error(`LOCALE FAIL ${f} needs meta.title/meta.description`) }
}
const patchPath = join(root, 'cordis.patch.yml')
if (existsSync(patchPath)) {
  const text = readFileSync(patchPath, 'utf8')
  if (!/^\s*-\s*id:\s*skill-admin\b/m.test(text)) {
    failed++
    console.error('PATCH FAIL cordis.patch.yml does not insert skill-admin row')
  }
  const nameMatch = text.match(/-\s*id:\s*skill-admin\b[\s\S]*?\bname:\s*(['"]?)([^'"\r\n]+)\1/)
  const patchName = nameMatch ? nameMatch[2].trim() : null
  if (!patchName) {
    failed++
    console.error('PATCH FAIL cordis.patch.yml skill-admin row is missing name')
  } else if (patchName !== pkg.name) {
    failed++
    console.error(`PATCH FAIL cordis.patch.yml name "${patchName}" does not match package.json name "${pkg.name}"`)
  }
}
if (failed === 0) console.log(`check ok: ${jsFiles.length} js files, ${jsonFiles.length} json files`)
else { console.error(`check failed: ${failed} problem(s)`); process.exit(1) }
