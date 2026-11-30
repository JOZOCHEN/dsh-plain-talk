// 宿主契约审查：用严格校验器模拟 DSH 的加载规则，任何不合规立刻失败。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'contract-'))
process.env.DSH_HOME = home
process.env.PLAIN_TALK_DEFAULT = 'on'
delete process.env.DSH_PROFILE
delete process.env.DSH_PROFILE_DIR
fs.writeFileSync(path.join(home, 'plain-talk-vocab.json'), JSON.stringify({ version: 3, observations: {}, decisions: {}, pending: {}, preferences: {} }, null, 2))

const results = []
const check = (label, ok, detail) => {
  results.push({ label, ok })
  console.log((ok ? 'ok   ' : 'FAIL ') + label + (detail === undefined ? '' : ' :: ' + JSON.stringify(detail)))
}

const sections = []
const tools = []
const routes = []
const listeners = new Map()

const ctx = {
  effect(fn) { const d = fn(); return typeof d === 'function' ? d : () => {} },
  inject(services, fn) {
    if (Array.isArray(services) && services.includes('webServer')) {
      fn({ effect: (f) => f(), webServer: { register: (r) => { routes.push(r); return () => {} } } })
    }
    return () => {}
  },
  on(name, fn) { const l = listeners.get(name) ?? []; l.push(fn); listeners.set(name, l); return () => {} },
  systemPrompt: { section(s) { sections.push(s); return () => {} } },
  tools: { register(t) { tools.push(t); return () => {} } },
  logger: { info() {}, warn() {}, error() {}, debug() {} },
}

const mod = await import('../dsh/index.js')

// --- 契约 1：不得导出对象式 Config（DSH 会读 .validate 而崩溃）---
check('不导出对象式 Config', !('Config' in mod) || typeof mod.Config !== 'object')

// --- 契约 2：inject 必须是字符串数组 ---
check('inject 是字符串数组', Array.isArray(mod.inject) && mod.inject.every((s) => typeof s === 'string'), mod.inject)

// --- 契约 3：apply 必须可调用且不抛 ---
let applyError = null
try { mod.apply(ctx) } catch (e) { applyError = e.message }
check('apply 不抛异常', applyError === null, applyError)

// --- 契约 4：每个 section 必须有 name 和有限 order ---
check('至少注册 2 个 section', sections.length >= 2, sections.length)
for (const s of sections) {
  check('section 有 name: ' + String(s?.name), typeof s?.name === 'string' && s.name.length > 0)
  check('section order 是有限数: ' + String(s?.name), typeof s?.order === 'number' && Number.isFinite(s.order), s?.order)
  check('section text 是函数: ' + String(s?.name), typeof s?.text === 'function')
}
const orders = sections.map((s) => s.order)
check('order 互不重复', new Set(orders).size === orders.length, orders)

// --- 契约 5：每个 tool 必须有 name/description/parameters/output ---
check('至少注册 2 个 tool', tools.length >= 2, tools.length)
for (const t of tools) {
  check('tool 有 name: ' + String(t?.name), typeof t?.name === 'string' && /^[a-z][a-z0-9_]*$/.test(t.name), t?.name)
  check('tool 有 description: ' + String(t?.name), typeof t?.description === 'string' && t.description.length > 0)
  check('tool 有 parameters: ' + String(t?.name), t?.parameters && typeof t.parameters === 'object')
  check('tool 有 output.schema: ' + String(t?.name), t?.output?.schema && typeof t.output.schema === 'object')
  check('tool 有 output.render 函数: ' + String(t?.name), typeof t?.output?.render === 'function')
  check('tool 有 execute 函数: ' + String(t?.name), typeof t?.execute === 'function')
}

// --- 契约 6：output.render 必须返回 content 数组 ---
for (const t of tools) {
  let rendered
  try { rendered = t.output.render({}, { ok: true, text: 'hello' }) } catch (e) { rendered = 'THREW:' + e.message }
  check('render 返回数组: ' + t.name, Array.isArray(rendered), Array.isArray(rendered) ? rendered.length : rendered)
  if (Array.isArray(rendered)) {
    check('render 元素有 type: ' + t.name, rendered.every((r) => typeof r?.type === 'string'))
  }
}

// --- 契约 7：section.text 在无上下文时不得抛 ---
for (const s of sections) {
  let value
  let error = null
  try { value = s.text({}) } catch (e) { error = e.message }
  check('section 空上下文不抛: ' + s.name, error === null, error)
  check('section 空上下文返回字符串: ' + s.name, typeof value === 'string', typeof value)
}

// --- 契约 8：路由只注册在 loopback ---
check('注册了状态路由', routes.length === 1, routes.length)
if (routes[0]) {
  check('路由有 path', typeof routes[0].path === 'string', routes[0].path)
  check('路由有 handler', typeof routes[0].handler === 'function')
  // 非 loopback 必须 403
  const res = { statusCode: 0, setHeader() {}, end(p) { this.body = JSON.parse(p) } }
  await routes[0].handler({ method: 'GET', url: '/plain-talk/state?sessionId=x', socket: { remoteAddress: '10.0.0.5' } }, res)
  check('非 loopback 返回 403', res.statusCode === 403, res.statusCode)
  check('非 loopback 带 ok:false', res.body?.ok === false, res.body)
}

// --- 契约 9：事件监听不崩 ---
const emit = (name, ...a) => { for (const fn of listeners.get(name) ?? []) fn(...a) }
const events = [
  { id: 'c1' },
  { type: 'turn/start', data: { turn: 1 } },
  { type: 'step/start', data: { turn: 1, step: 1 } },
  { type: 'agent/inbox/spliced', data: { inserted: [{ role: 'user', content: [{ type: 'text', text: '解释一下 Docker' }], source: { kind: 'user' } }] } },
  { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } },
]
let eventError = null
try { for (const e of events) emit('session/event', { id: 'c1' }, e) } catch (e) { eventError = e.message }
check('事件序列不抛', eventError === null, eventError)

// 畸形事件也不能崩
let malformedError = null
try {
  emit('session/event', { id: 'c2' }, { type: 'agent/inbox/spliced', data: { inserted: null } })
  emit('session/event', { id: 'c2' }, { type: 'agent/inbox/spliced', data: {} })
  emit('session/event', { id: 'c2' }, { type: 'turn/end', data: {} })
  emit('session/event', null, { type: 'turn/start', data: {} })
  emit('session/event', {}, null)
} catch (e) { malformedError = e.message }
check('畸形事件不抛', malformedError === null, malformedError)

fs.rmSync(home, { recursive: true, force: true })
const failed = results.filter((r) => !r.ok)
console.log('\n=== ' + (results.length - failed.length) + ' passed, ' + failed.length + ' failed')
for (const f of failed) console.log('  FAILED: ' + f.label)
process.exit(failed.length === 0 ? 0 : 1)
