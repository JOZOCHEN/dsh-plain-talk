// 从打包产物验证：解压后能否独立导入、契约是否成立。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { execFileSync } from 'node:child_process'

// 每次都重新打包，确保验证的是当前工作区而不是旧 tarball。
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'pkgbuild-'))
const tarball = execFileSync('npm', ['pack', '--pack-destination', work], {
  encoding: 'utf8',
  shell: process.platform === 'win32',
}).trim().split('\n').pop()
execFileSync('tar', ['-xzf', path.join(work, tarball), '-C', work], { shell: process.platform === 'win32' })

const root = path.join(work, 'package')
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'pkg-'))
process.env.DSH_HOME = home
process.env.PLAIN_TALK_DEFAULT = 'on'
delete process.env.DSH_PROFILE
delete process.env.DSH_PROFILE_DIR
fs.writeFileSync(path.join(home, 'plain-talk-vocab.json'), JSON.stringify({ version: 3, observations: {}, decisions: {}, pending: {}, preferences: {} }, null, 2))

let failed = 0
const check = (label, ok, detail) => {
  if (!ok) failed += 1
  console.log((ok ? 'ok   ' : 'FAIL ') + label + (detail === undefined ? '' : ' :: ' + JSON.stringify(detail)))
}

// 1. 入口可导入
const entry = path.join(root, 'dsh', 'index.js')
check('入口文件存在', fs.existsSync(entry))
const mod = await import(pathToFileURL(entry).href)
check('导出 name', typeof mod.name === 'string', mod.name)
check('导出 apply', typeof mod.apply === 'function')
check('导出 inject 数组', Array.isArray(mod.inject), mod.inject)
check('无对象式 Config', !('Config' in mod))

// 2. 依赖都在包内
const importRe = /from\s+'(\.[^']+)'/g
const seen = new Set()
const queue = [entry]
let missingDeps = []
while (queue.length) {
  const file = queue.shift()
  if (seen.has(file)) continue
  seen.add(file)
  const src = fs.readFileSync(file, 'utf8')
  for (const m of src.matchAll(importRe)) {
    const resolved = path.resolve(path.dirname(file), m[1])
    if (!fs.existsSync(resolved)) { missingDeps.push(path.relative(root, resolved)); continue }
    queue.push(resolved)
  }
}
check('包内相对依赖完整', missingDeps.length === 0, missingDeps)
check('仅用 node: 内置模块', ![...seen].some((f) => {
  const src = fs.readFileSync(f, 'utf8')
  return [...src.matchAll(/from\s+'([^'.][^']*)'/g)].some((m) => !m[1].startsWith('node:'))
}))

// 3. 契约
const sections = []
const tools = []
const routes = []
const ctx = {
  effect: (fn) => { const d = fn(); return typeof d === 'function' ? d : () => {} },
  inject: (svc, fn) => { if (Array.isArray(svc) && svc.includes('connection')) fn({ effect: (f) => f(), connection: { fetch: { register: (r) => { routes.push(r); return () => {} } } } }); return () => {} },
  on: () => () => {},
  systemPrompt: { section: (s) => { sections.push(s); return () => {} } },
  tools: { register: (t) => { tools.push(t); return () => {} } },
  logger: { info() {}, warn() {}, error() {}, debug() {} },
}
mod.apply(ctx)
check('注册 2 个提示段落', sections.length === 2, sections.length)
check('段落 order 都是有限数', sections.every((s) => Number.isFinite(s.order)), sections.map((s) => s.order))
check('注册 2 个工具', tools.length === 2, tools.length)
check('工具都声明 output', tools.every((t) => t.output?.schema && typeof t.output.render === 'function'))
check('注册状态路由', routes.length === 1)

// 4. CLI 可运行
let cliOut = ''
try {
  cliOut = execFileSync(process.execPath, [path.join(root, 'dsh', 'vocab-cli.js'), 'status'], { encoding: 'utf8', env: { ...process.env, DSH_HOME: home } })
} catch (e) { cliOut = 'ERR:' + e.message }
check('CLI status 可运行', cliOut.includes('storeVersion'), cliOut.slice(0, 80))

fs.rmSync(home, { recursive: true, force: true })
fs.rmSync(work, { recursive: true, force: true })
console.log(failed === 0 ? 'packaged artifact verified' : failed + ' failed')
process.exit(failed === 0 ? 0 : 1)
