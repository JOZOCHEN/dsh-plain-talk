// 最终自查：两个注入段落都注册、开关行为正确、工具可调用。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'final-'))
delete process.env.DSH_PROFILE_DIR
process.env.DSH_HOME = home
process.env.PLAIN_TALK_DEFAULT = 'on'
delete process.env.DSH_PROFILE

const mod = await import('../dsh/index.js')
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

let failed = 0
const check = (label, ok) => { if (!ok) failed += 1; console.log((ok ? 'ok   ' : 'FAIL ') + label) }

check('回复风格段落已注册', sections.some((s) => s.name === 'plain-talk'))
check('术语段落已注册', sections.some((s) => String(s.name).includes(':vocab')))
check('两个工具已注册', tools.length === 2)
check('状态路由已注册', routes.length === 1)

const style = sections.find((s) => s.name === 'plain-talk')
check('开启时风格文本非空', String(style.text({ agent: { id: 'a1' } })).length > 200)
const vocab = sections.find((s) => String(s.name).includes(':vocab'))
check('无请求时术语文本为空', vocab.text({ agent: { id: 'a2' } }) === '')

tools.find((t) => t.name === 'plain_talk_vocab').execute({ action: 'add', terms: ['__proto__'] }, { agent: { id: 'a3' } }).then((r) => {
  check('保留键被拒', r.ok === false)
  fs.rmSync(home, { recursive: true, force: true })
  console.log(failed === 0 ? 'final self-check passed' : failed + ' failed')
  process.exit(failed === 0 ? 0 : 1)
})
