// 验证 loopback 判定的实际行为（从模块内部取函数不可行，改测路由响应码）。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lo-'))
process.env.DSH_HOME = home
process.env.PLAIN_TALK_DEFAULT = 'on'
delete process.env.DSH_PROFILE
delete process.env.DSH_PROFILE_DIR
fs.writeFileSync(path.join(home, 'plain-talk-vocab.json'), JSON.stringify({ version: 3, observations: {}, decisions: {}, pending: {}, preferences: {} }, null, 2))

const routes = []
const ctx = {
  effect: (fn) => { const d = fn(); return typeof d === 'function' ? d : () => {} },
  inject: (svc, fn) => { if (Array.isArray(svc) && svc.includes('webServer')) fn({ effect: (f) => f(), webServer: { register: (r) => { routes.push(r); return () => {} } } }); return () => {} },
  on: () => () => {},
  systemPrompt: { section: () => () => {} },
  tools: { register: () => () => {} },
  logger: { info() {}, warn() {}, error() {}, debug() {} },
}
const mod = await import('../dsh/index.js')
mod.apply(ctx)
const handler = routes[0].handler

const call = async (remote) => {
  const res = { statusCode: 0, setHeader() {}, end(p) { this.body = JSON.parse(p) } }
  await handler({ method: 'GET', url: '/plain-talk/state?sessionId=lo-test', socket: { remoteAddress: remote } }, res)
  return res.statusCode
}

let failed = 0
const check = (label, ok, detail) => {
  if (!ok) failed += 1
  console.log((ok ? 'ok   ' : 'FAIL ') + label + (detail === undefined ? '' : ' :: ' + JSON.stringify(detail)))
}

const allow = ['', '127.0.0.1', '127.0.0.5', '::1', '::ffff:127.0.0.1', '::ffff:7f00:1', 'localhost', 'LOCALHOST']
const deny = ['10.0.0.1', '192.168.1.5', '203.0.113.9', '::ffff:10.0.0.1', '2001:db8::1']

for (const r of allow) {
  const code = await call(r)
  check('允许 ' + JSON.stringify(r), code === 200, code)
}
for (const r of deny) {
  const code = await call(r)
  check('拒绝 ' + JSON.stringify(r), code === 403, code)
}

fs.rmSync(home, { recursive: true, force: true })
console.log(failed === 0 ? 'loopback check passed' : failed + ' failed')
process.exit(failed === 0 ? 0 : 1)
