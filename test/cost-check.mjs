// 注入开销与词条退场的行为验证（对应验收目标 3 和 6）。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'cost-'))
process.env.DSH_HOME = home
process.env.PLAIN_TALK_DEFAULT = 'on'
delete process.env.DSH_PROFILE
delete process.env.DSH_PROFILE_DIR
fs.writeFileSync(path.join(home, 'plain-talk-vocab.json'), JSON.stringify({ version: 3, observations: {}, decisions: {}, pending: {}, preferences: {} }, null, 2))

const listeners = new Map()
const sections = []
const ctx = {
  effect: (fn) => { const d = fn(); return typeof d === 'function' ? d : () => {} },
  inject: () => () => {},
  on: (name, fn) => { const l = listeners.get(name) ?? []; l.push(fn); listeners.set(name, l); return () => {} },
  systemPrompt: { section: (s) => { sections.push(s); return () => {} } },
  tools: { register: () => () => {} },
  logger: { info() {}, warn() {}, error() {}, debug() {} },
}
const mod = await import('../dsh/index.js')
mod.apply(ctx)
const vocab = sections.find((s) => String(s.name).includes(':vocab'))
const emit = (name, ...a) => { for (const fn of listeners.get(name) ?? []) fn(...a) }
const turn = (id, text, n) => {
  emit('session/event', { id }, { type: 'agent/inbox/spliced', data: { target: 'next-turn', inserted: [{ role: 'user', content: [{ type: 'text', text }], source: { kind: 'user' } }] } })
  emit('session/event', { id }, { type: 'turn/start', data: { turn: n } })
}
const endTurn = (id, n) => emit('session/event', { id }, { type: 'turn/end', data: { turn: n, reason: { kind: 'completed' } } })
const blockFor = (id) => vocab.text({ agent: { id } }) || ''
const est = (s) => Math.ceil(s.length / 2)

let failed = 0
const check = (label, ok, detail) => {
  if (!ok) failed += 1
  console.log((ok ? 'ok   ' : 'FAIL ') + label + (detail === undefined ? '' : ' :: ' + JSON.stringify(detail)))
}

// 1. 无关任务不注入
turn('cost-a', '今天天气不错，随便聊聊', 1)
check('无关任务零注入', blockFor('cost-a') === '', blockFor('cost-a'))
endTurn('cost-a', 1)

// 2. 命中术语才注入，且开销有界
turn('cost-b', '调研 EXP-9 的镜像构建流程', 1)
const b = blockFor('cost-b')
check('命中术语时注入', b.includes('EXP-9'), b.slice(0, 80))
check('单轮注入不超过 200 估算 token', est(b) <= 200, est(b))
endTurn('cost-b', 1)

// 3. 轮次结束后词条退场
turn('cost-b', '把结果整理成三行', 2)
check('下一轮无关任务不残留旧词', !blockFor('cost-b').includes('EXP-9'), blockFor('cost-b').slice(0, 80))
endTurn('cost-b', 2)

// 4. 不同会话互不串扰
turn('cost-c', '调研 GPT-4 的接口限制', 1)
check('会话 A 的词不进会话 B', !blockFor('cost-b').includes('GPT-4'))
check('会话 A 自己有注入', blockFor('cost-c').includes('GPT-4'))
endTurn('cost-c', 1)

// 5. 关闭开关后零注入
const routes = []
const ctx2 = {
  effect: (fn) => { const d = fn(); return typeof d === 'function' ? d : () => {} },
  inject: (svc, fn) => { if (Array.isArray(svc) && svc.includes('webServer')) fn({ effect: (f) => f(), webServer: { register: (r) => { routes.push(r); return () => {} } } }); return () => {} },
  on: (name, fn) => { const l = listeners.get(name) ?? []; l.push(fn); listeners.set(name, l); return () => {} },
  systemPrompt: { section: (s) => { sections.push(s); return () => {} } },
  tools: { register: () => () => {} },
  logger: { info() {}, warn() {}, error() {}, debug() {} },
}
const mod2 = await import('../dsh/index.js')
mod2.apply(ctx2)
const vocab2 = sections.filter((s) => String(s.name).includes(':vocab')).pop()
const post = async (sessionId, enabled) => {
  const req = { method: 'POST', url: '/plain-talk/state', socket: { remoteAddress: '127.0.0.1' }, async *[Symbol.asyncIterator]() { yield Buffer.from(JSON.stringify({ sessionId, enabled })) } }
  const res = { statusCode: 0, setHeader() {}, end(p) { this.body = JSON.parse(p) } }
  await routes[0].handler(req, res)
}
await post('cost-off', false)
turn('cost-off', '调研 Redis 的持久化', 1)
check('关闭后零注入', (vocab2.text({ agent: { id: 'cost-off' } }) || '') === '')
endTurn('cost-off', 1)

// 6. 预算上限被尊重
const { selectTerms, renderPromptBlock, estimateTokens } = await import('../dsh/vocab-policy.js')
const many = { version: 3, observations: {}, decisions: {}, pending: {}, preferences: {} }
for (let i = 0; i < 80; i += 1) many.decisions['Term' + String(i).padStart(3, '0')] = { policy: 'no-explain', decidedAt: 1 }
const task = Array.from({ length: 40 }, (_, i) => 'Term' + String(i).padStart(3, '0')).join(' ')
for (const budget of [40, 100, 220]) {
  const sel = selectTerms(many, { taskText: task, tokenBudget: budget })
  const block = renderPromptBlock(sel)
  check('预算 ' + budget + ' 被尊重', estimateTokens(block) <= budget || sel.overBudget, estimateTokens(block))
}

fs.rmSync(home, { recursive: true, force: true })
console.log(failed === 0 ? 'cost and scoping check passed' : failed + ' failed')
process.exit(failed === 0 ? 0 : 1)
