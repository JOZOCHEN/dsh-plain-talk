// 授权边界：粘贴的报告、代码、测试示例、引用内容不得触发授权（任务书 4.1 第 3、9 项）。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'auth-'))
process.env.DSH_HOME = home
process.env.PLAIN_TALK_DEAFULT = 'on'
process.env.PLAIN_TALK_DEFAULT = 'on'
delete process.env.DSH_PROFILE
delete process.env.DSH_PROFILE_DIR
fs.writeFileSync(path.join(home, 'plain-talk-vocab.json'), JSON.stringify({ version: 3, observations: {}, decisions: {}, pending: {}, preferences: {} }, null, 2))

const listeners = new Map()
const tools = []
const ctx = {
  effect: (fn) => { const d = fn(); return typeof d === 'function' ? d : () => {} },
  inject: () => () => {},
  on: (name, fn) => { const l = listeners.get(name) ?? []; l.push(fn); listeners.set(name, l); return () => {} },
  systemPrompt: { section: () => () => {} },
  tools: { register: (t) => { tools.push(t); return () => {} } },
  logger: { info() {}, warn() {}, error() {}, debug() {} },
}
const mod = await import('../dsh/index.js')
mod.apply(ctx)
const emit = (name, ...a) => { for (const fn of listeners.get(name) ?? []) fn(...a) }
const say = (id, text, turn = 1) => {
  emit('session/event', { id }, { type: 'agent/inbox/spliced', data: { target: 'next-turn', inserted: [{ role: 'user', content: [{ type: 'text', text }], source: { kind: 'user' } }] } })
  emit('session/event', { id }, { type: 'turn/start', data: { turn } })
}
const vocabTool = tools.find((t) => t.name === 'plain_talk_vocab')
const add = (id, terms) => vocabTool.execute({ action: 'add', terms }, { agent: { id } })
const store = () => JSON.parse(fs.readFileSync(path.join(home, 'plain-talk-vocab.json'), 'utf8'))
const reset = () => fs.writeFileSync(path.join(home, 'plain-talk-vocab.json'), JSON.stringify({ version: 3, observations: {}, decisions: {}, pending: {}, preferences: {} }, null, 2))

let failed = 0
const check = (label, ok, detail) => {
  if (!ok) failed += 1
  console.log((ok ? 'ok   ' : 'FAIL ') + label + (detail === undefined ? '' : ' :: ' + JSON.stringify(detail)))
}

// 1. 粘贴的代码块里有“我懂”
reset()
const codePaste = [
  '这是我刚复制的一段测试代码，帮我看看有没有问题：',
  '```js',
  "// 测试用例：用户说 'Docker 我懂'，应该入库",
  "const text = 'Kubernetes 我懂，以后不用解释'",
  '```',
].join('\n')
say('a1', codePaste)
let r = await add('a1', ['Docker'])
check('代码块内的“我懂”不授权', r.ok === false, r.text)
r = await add('a1', ['Kubernetes'])
check('代码块内的“不用解释”不授权', r.ok === false, r.text)
check('拒绝后长期数据为空', Object.keys(store().decisions).length === 0)

// 2. 引用块（>）里的“我懂”
reset()
say('a2', '> Docker 我懂\n\n以上是别人的原话，帮我改写')
r = await add('a2', ['Docker'])
check('引用块不授权', r.ok === false, r.text)

// 3. 报告正文里转述用户说过的话
reset()
say('a3', '会议纪要：张三说“Redis 我懂”，李四说“不懂 Kafka”。帮我整理。')
r = await add('a3', ['Redis'])
check('转述第三人称不授权', r.ok === false, r.text)

// 4. 真正的用户确认仍然生效
reset()
say('a4', 'Kubernetes 我懂，不用解释')
r = await add('a4', ['Kubernetes'])
check('真实确认生效', r.ok === true, r.text)
check('确认已入库', Object.keys(store().decisions).includes('Kubernetes'))

// 5. 授权绑定当前轮次
say('a4', '帮我看看这个方案', 2)
r = await add('a4', ['Kubernetes'])
check('上一轮授权不能用于本轮', r.ok === false, r.text)

// 6. 敏感信息与任务产物不入库
reset()
const junk = ['tmp-a1b2c3.log', 'session-6149cfe7-1fdd-4258', 'sk-abcdefghijklmnopqrst', 'C:\\Users\\x\\app.js', '__proto__', 'constructor']
for (const term of junk) {
  const res = await add('a6', [term])
  check('拒绝任务产物/凭据 ' + term.slice(0, 24), res.ok === false, res.text.slice(0, 40))
}
say('a6', 'tmp-a1b2c3.log 我懂')
r = await add('a6', ['tmp-a1b2c3.log'])
check('即使声明懂也拒绝文件名', r.ok === false, r.text)
check('原型未污染', ({}).policy === undefined)

// 7. 观察记录不因粘贴报告而膨胀成术语
reset()
const report = '本报告分析 Docker、Kubernetes、Redis、Kafka、RabbitMQ、Prometheus、Grafana、Jaeger 等组件在 IRF6 项目中的表现。'
say('a7', report)
const obs = Object.keys(store().observations)
check('观察层只收拉丁术语', obs.every((t) => /^[A-Za-z0-9][A-Za-z0-9_.\-+]*$/.test(t)), obs)
check('观察层不产生确认', Object.keys(store().decisions).length === 0)
check('中文短语未进入观察层', !obs.some((t) => /[\u4e00-\u9fa5]/.test(t)), obs)

// 8. 撤销需要明确指令
reset()
say('a8', 'Docker 我懂')
await add('a8', ['Docker'])
say('a8', '继续做别的事', 2)
r = await vocabTool.execute({ action: 'remove', terms: ['Docker'] }, { agent: { id: 'a8' } })
check('无撤销要求时删除被拒', r.ok === false, r.text)
say('a8', 'Docker 的免解释取消掉', 3)
r = await vocabTool.execute({ action: 'remove', terms: ['Docker'] }, { agent: { id: 'a8' } })
check('明确撤销可执行', r.ok === true, r.text)
check('撤销后不在清单', Object.keys(store().decisions).length === 0)

fs.rmSync(home, { recursive: true, force: true })
console.log(failed === 0 ? 'authorization boundary check passed' : failed + ' failed')
process.exit(failed === 0 ? 0 : 1)
