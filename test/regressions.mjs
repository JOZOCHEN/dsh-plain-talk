// 第二轮缺陷回归测试。
//
// 每个用例对应任务书里的一类已定位缺陷。修复前必须失败，修复后必须通过。
// 跑法：node test/regressions.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { analyze } from '../dsh/check.js'
import { updateStore, readStore, setPolicy, resolveVocabPath } from '../dsh/vocab-policy.js'

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'pt-regress-'))
process.env.DSH_HOME = home
delete process.env.DSH_PROFILE_DIR
process.env.PLAIN_TALK_DEFAULT = 'on'
delete process.env.DSH_PROFILE
const vocabFile = path.join(home, 'plain-talk-vocab.json')
const stateFile = path.join(home, 'plain-talk.json')
fs.writeFileSync(stateFile, JSON.stringify({ version: 1, sessions: {} }, null, 2))
fs.writeFileSync(vocabFile, JSON.stringify({ version: 3, observations: {}, decisions: {}, pending: {}, preferences: {} }, null, 2))

let failed = 0
let passed = 0
const check = (label, actual, expected) => {
  const ok = JSON.stringify(actual) === JSON.stringify(expected)
  if (ok) passed += 1
  else failed += 1
  console.log((ok ? 'ok   ' : 'FAIL ') + label + ' => ' + JSON.stringify(actual) + (ok ? '' : ' (want ' + JSON.stringify(expected) + ')'))
}
const checkTrue = (label, value, detail = '') => check(label + (detail ? ' :: ' + detail : ''), Boolean(value), true)

const makeCtx = () => {
  const sections = []
  const tools = []
  const listeners = new Map()
  const routes = []
  const ctx = {
    effect(fn) { const d = fn(); return typeof d === 'function' ? d : () => {} },
    inject(services, fn) {
      if (Array.isArray(services) && services.includes('webServer')) {
        fn({ effect: (f) => f(), webServer: { register: (route) => { routes.push(route); return () => {} } } })
      }
      return () => {}
    },
    on(name, fn) { const list = listeners.get(name) ?? []; list.push(fn); listeners.set(name, list); return () => {} },
    systemPrompt: { section(s) { sections.push(s); return () => {} } },
    tools: { register(tool) { tools.push(tool); return () => {} } },
    logger: { info() {}, warn() {}, error() {}, debug() {} },
  }
  return { ctx, sections, tools, listeners, routes }
}

const mod = await import('../dsh/index.js')
const env = makeCtx()
mod.apply(env.ctx)

const emit = (name, ...args) => { for (const fn of env.listeners.get(name) ?? []) fn(...args) }
const splice = (id, text) => emit('session/event', { id }, {
  type: 'agent/inbox/spliced',
  data: { target: 'next-turn', inserted: [{ role: 'user', content: [{ type: 'text', text }], source: { kind: 'user' } }] },
})
const startTurn = (id, text, turn) => { splice(id, text); emit('session/event', { id }, { type: 'turn/start', data: { turn } }) }
const endTurn = (id, turn, reason = 'completed') => emit('session/event', { id }, { type: 'turn/end', data: { turn, reason: { kind: reason } } })
const vocabSection = env.sections.find((s) => String(s.name).includes(':vocab'))
const sectionText = (id, log = []) => {
  try { return vocabSection.text({ agent: { id, session: { log } } }) } catch (error) { return 'ERR ' + error.message }
}
const tool = (name) => env.tools.find((t) => t.name === name)
const call = (args, id) => tool('plain_talk_vocab').execute(args, { agent: { id } })
const store = () => JSON.parse(fs.readFileSync(vocabFile, 'utf8'))
const decisionTerms = () => Object.keys(store().decisions || {})
const resetVocab = () => fs.writeFileSync(vocabFile, JSON.stringify({ version: 3, observations: {}, decisions: {}, pending: {}, preferences: {} }, null, 2))
const id = (name) => 'r-' + name

// ===================== 1. 用户确认授权 =====================
console.log('\n## 1. 用户确认授权')
resetVocab()

startTurn(id('vocab-check'), '请检查词汇库里的 Kubernetes', 1)
let r = await call({ action: 'add', terms: ['Kubernetes'] }, id('vocab-check'))
check('仅检查词汇库不能确认词', r.ok, false)
check('拒绝后没有写入', decisionTerms(), [])

startTurn(id('mixed'), 'Docker 我懂，Redis 不懂', 1)
r = await call({ action: 'add', terms: ['Redis'] }, id('mixed'))
check('同一句里被否定的词不能确认', r.ok, false)
r = await call({ action: 'add', terms: ['Docker'] }, id('mixed'))
check('同句中明确肯定的词可以确认', r.ok, true)
check('只有被肯定的词入库', decisionTerms(), ['Docker'])

resetVocab()
startTurn(id('quoted'), '举例：Docker 我懂，以后不用解释', 1)
r = await call({ action: 'add', terms: ['Docker'] }, id('quoted'))
check('测试示例或引用材料不算授权', r.ok, false)
check('示例没有写入', decisionTerms(), [])

startTurn(id('asking'), 'Kubernetes 是什么意思', 1)
r = await call({ action: 'add', terms: ['Kubernetes'] }, id('asking'))
check('询问含义不算确认', r.ok, false)

startTurn(id('usage'), '帮我改一下 Kubernetes 的配置', 1)
r = await call({ action: 'add', terms: ['Kubernetes'] }, id('usage'))
check('任务里使用术语不算确认', r.ok, false)

resetVocab()
startTurn(id('expire'), 'Docker 我懂', 1)
r = await call({ action: 'add', terms: ['Docker'] }, id('expire'))
check('本轮明确确认成功', r.ok, true)
endTurn(id('expire'), 1)
startTurn(id('expire'), '看看这个方案', 2)
r = await call({ action: 'add', terms: ['Docker'] }, id('expire'))
check('上一轮的授权不能用于这一轮', r.ok, false)

startTurn(id('explain-auth'), '解释一下 Docker', 1)
r = await call({ action: 'explain', terms: ['Docker'] }, id('explain-auth'))
check('一次解释请求不能改成长期解释偏好', r.ok, false)
startTurn(id('explain-auth'), 'Docker 以后每次都解释一下', 2)
r = await call({ action: 'explain', terms: ['Docker'] }, id('explain-auth'))
check('明确要求长期解释才写入', r.ok, true)

startTurn(id('remove-auth'), '看看 Docker 的配置', 1)
r = await call({ action: 'remove', terms: ['Docker'] }, id('remove-auth'))
check('没有撤销要求不能删除长期确认', r.ok, false)

// ===================== 2. 长期修改权限 =====================
console.log('\n## 2. 长期修改权限')
resetVocab()
startTurn(id('pref'), '计算机相关的专业概念默认简单解释一下', 1)
r = await call({ action: 'preference', category: 'domain', policy: 'explain' }, id('pref'))
check('不支持的细分领域偏好被拒绝', r.ok, false)
checkTrue('拒绝时说明原因', /只能按项目|不支持|细分/.test(r.text), r.text)
checkTrue('没有写入类别偏好', Object.keys(store().preferences || {}).length === 0)

startTurn(id('pref2'), '项目名以后默认不用解释', 1)
r = await call({ action: 'preference', category: 'project', policy: 'no-explain' }, id('pref2'))
check('项目名类别偏好可以授权', r.ok, true)
checkTrue('偏好绑定到 project', Boolean(store().preferences?.project))

startTurn(id('pref3'), '算了吧', 1)
r = await call({ action: 'preference', category: 'project', policy: 'auto' }, id('pref3'))
check('取消类别偏好也需要授权', r.ok, false)
startTurn(id('pref3'), '项目名的偏好取消掉', 2)
r = await call({ action: 'preference', category: 'project', policy: 'auto' }, id('pref3'))
check('明确取消类别偏好可以执行', r.ok, true)

startTurn(id('classify'), '把 Docker 归类为项目名', 1)
r = await call({ action: 'classify', term: 'Docker', category: 'project' }, id('classify'))
check('明确归类说明可以执行', r.ok, true)
startTurn(id('classify2'), '看看 Docker', 1)
r = await call({ action: 'classify', term: 'Docker', category: 'project' }, id('classify2'))
check('没有归类要求不能改分类', r.ok, false)

// ===================== 3. 术语识别 =====================
console.log('\n## 3. 术语识别')
const { detectExplainRequest, selectTerms, renderPromptBlock, estimateTokens } = await import('../dsh/vocab-policy.js')
const asks = {
  'Docker是什么': ['Docker'],
  'Docker 是什么': ['Docker'],
  '什么是 Docker': ['Docker'],
  '解释一下 Docker': ['Docker'],
  '解释什么是 Docker': ['Docker'],
  'docker 是什么': ['Docker'],
  'What is Docker?': ['Docker'],
  '幂等性是什么': ['幂等性'],
  '请解释一下什么是 Kubernetes': ['Kubernetes'],
}
for (const [text, want] of Object.entries(asks)) {
  const got = detectExplainRequest(text).map((t) => t.toLowerCase())
  check('识别 ' + text, got, want.map((t) => t.toLowerCase()))
}
check('同一术语大小写只算一个', detectExplainRequest('解释一下 Docker，Docker 是什么'), ['Docker'])

resetVocab()
startTurn(id('override'), 'Docker 我懂', 1)
await call({ action: 'add', terms: ['Docker'] }, id('override'))
endTurn(id('override'), 1)
startTurn(id('override'), 'docker 是什么', 2)
const overrideBlock = sectionText(id('override'))
checkTrue('本轮解释要求覆盖历史免解释', /explain/i.test(overrideBlock) && /docker/i.test(overrideBlock), overrideBlock)
checkTrue('同一术语不同时出现在两个清单', !/do not explain[^\n]*docker/i.test(overrideBlock), overrideBlock)

const st = await call({ action: 'status', term: 'docker' }, id('override'))
checkTrue('status 反映本轮解释覆盖', /本轮|this turn|覆盖/.test(st.text), st.text)

// ===================== 4. 存储安全 =====================
console.log('\n## 4. 存储安全')
const corruptFile = path.join(home, 'corrupt.json')
fs.writeFileSync(corruptFile, '{ not json')
let threw = false
let errorText = ''
try { updateStore(corruptFile, (s) => s) } catch (e) { threw = true; errorText = e.message }
checkTrue('损坏文件拒绝写入', threw, errorText)
check('损坏文件内容保持不变', fs.readFileSync(corruptFile, 'utf8'), '{ not json')
checkTrue('损坏文件仍可只读降级', Object.keys(readStore(corruptFile).decisions).length === 0)

const backupFile = path.join(home, 'backup-fail.json')
fs.writeFileSync(backupFile, JSON.stringify({ version: 1, terms: { Alpha: { count: 1 } } }, null, 2))
fs.mkdirSync(backupFile + '.bak-v1.json')
threw = false
try { updateStore(backupFile, (s) => s) } catch { threw = true }
checkTrue('备份失败时停止覆盖', threw)
check('备份失败后原文件未变', JSON.parse(fs.readFileSync(backupFile, 'utf8')).version, 1)
fs.rmSync(backupFile + '.bak-v1.json', { recursive: true, force: true })

const futureFile = path.join(home, 'future.json')
fs.writeFileSync(futureFile, JSON.stringify({ version: 99, decisions: { X: { policy: 'no-explain' } } }, null, 2))
threw = false
try { updateStore(futureFile, (s) => s) } catch { threw = true }
checkTrue('版本不兼容拒绝写入', threw)
check('不兼容文件未被降级覆盖', JSON.parse(fs.readFileSync(futureFile, 'utf8')).version, 99)

const migrateFile = path.join(home, 'migrate.json')
const v1 = {
  version: 1,
  terms: {
    IRF6: { category: 'domain', count: 9, source: 'user' },
    'acceptance-v3.md': { category: 'unclassified', count: 2, source: 'user' },
    manual_docker: { category: 'domain', count: 1, source: 'manual' },
  },
}
fs.writeFileSync(migrateFile, JSON.stringify(v1, null, 2))
updateStore(migrateFile, (s) => s)
const migratedOnce = JSON.parse(fs.readFileSync(migrateFile, 'utf8'))
check('旧自动学习记录不升级为确认', Object.keys(migratedOnce.decisions).length, 0)
check('迁移保留观察词', Object.keys(migratedOnce.observations).sort(), ['IRF6', 'acceptance-v3.md', 'manual_docker'])
checkTrue('迁移前留了原始备份', fs.existsSync(migrateFile + '.bak-v1.json'))
const backupBytes = fs.readFileSync(migrateFile + '.bak-v1.json', 'utf8')
updateStore(migrateFile, (s) => s)
check('重复迁移不覆盖原备份', fs.readFileSync(migrateFile + '.bak-v1.json', 'utf8'), backupBytes)

// v2 已经分层：观察和偏好必须原样保留，不能当成 v1 的 terms 丢掉。
const v2File = path.join(home, 'v2.json')
const v2 = {
  version: 2,
  observations: Object.fromEntries(Array.from({ length: 40 }, (_, i) => ['Obs' + i, { count: i + 1, category: 'domain', source: 'passive-observation' }])),
  decisions: { Docker: { policy: 'no-explain', confirmedBy: 'user' } },
  pending: { sessionOld: { turn: 3, terms: ['Stale'] } },
  preferences: { project: 'no-explain' },
}
fs.writeFileSync(v2File, JSON.stringify(v2, null, 2))
const migrated2 = updateStore(v2File, (s) => s)
check('v2 观察全部保留', Object.keys(migrated2.observations).length, 40)
check('v2 已确认决策保留', Object.keys(migrated2.decisions), ['Docker'])
check('v2 偏好保留', migrated2.preferences, { project: 'no-explain' })
check('迁移丢弃过期 pending', migrated2.pending, {})
check('v2 迁移后版本是 3', migrated2.version, 3)
const v2Backup = JSON.parse(fs.readFileSync(v2File + '.bak-v1.json', 'utf8'))
check('v2 备份保留原观察数', Object.keys(v2Backup.observations).length, 40)

// v1 的 terms 没有来源标记，即便名字像确认过的也要降级成观察。
check('v1 词条不产生确认', Object.keys(migratedOnce.decisions), [])

resetVocab()
startTurn(id('secret'), 'sk-abcdefghijklmnopqrstuvwxyz 我懂', 1)
r = await call({ action: 'add', terms: ['sk-abcdefghijklmnopqrstuvwxyz'] }, id('secret'))
check('疑似凭据不能入库', r.ok, false)
startTurn(id('proto'), '__proto__ 我懂', 1)
r = await call({ action: 'add', terms: ['__proto__'] }, id('proto'))
check('对象保留键不能入库', r.ok, false)
check('原型未被污染', ({}).policy, undefined)

// ===================== 5. 跨进程并发 =====================
console.log('\n## 5. 跨进程并发')
const raceFile = path.join(home, 'race.json')
fs.writeFileSync(raceFile, JSON.stringify({ version: 3, observations: {}, decisions: {}, pending: {}, preferences: {} }, null, 2))
const worker = path.join(import.meta.dirname, 'lock-worker.mjs')
const runWorker = (term) => new Promise((resolve, reject) => {
  const child = spawn(process.execPath, [worker, raceFile, term], { stdio: ['ignore', 'ignore', 'pipe'] })
  let err = ''
  child.stderr.on('data', (chunk) => { err += chunk })
  child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error('worker ' + term + ' exit ' + code + ': ' + err))))
})
const terms = Array.from({ length: 12 }, (_, i) => 'Race' + String(i).padStart(2, '0'))
await Promise.all(terms.map(runWorker))
const raceStore = JSON.parse(fs.readFileSync(raceFile, 'utf8'))
check('并发确认不丢词', Object.keys(raceStore.decisions).sort(), [...terms].sort())
check('写入完成后释放锁', fs.existsSync(raceFile + '.lock'), false)

threw = false
try { updateStore(raceFile, () => { throw new Error('boom') }) } catch { threw = true }
checkTrue('改动抛错时不写入', threw)
check('抛错后锁被释放', fs.existsSync(raceFile + '.lock'), false)
const afterError = JSON.parse(fs.readFileSync(raceFile, 'utf8'))
updateStore(raceFile, (s) => { setPolicy(s, 'AfterError', 'no-explain'); return s })
check('抛错后仍可继续写入', Object.keys(JSON.parse(fs.readFileSync(raceFile, 'utf8')).decisions).includes('AfterError'), true)
void afterError

fs.writeFileSync(raceFile + '.lock', 'stale')
const old = new Date(Date.now() - 60000)
fs.utimesSync(raceFile + '.lock', old, old)
updateStore(raceFile, (s) => { setPolicy(s, 'AfterStale', 'no-explain'); return s })
checkTrue('陈旧锁可恢复', Object.keys(JSON.parse(fs.readFileSync(raceFile, 'utf8')).decisions).includes('AfterStale'))
check('恢复后锁被清理', fs.existsSync(raceFile + '.lock'), false)

// ===================== 6. 当前请求选择 =====================
console.log('\n## 6. 当前请求选择')
resetVocab()
const s6 = id('turn-pick')
startTurn(s6, 'Docker 我懂', 1)
await call({ action: 'add', terms: ['Docker'] }, s6)
endTurn(s6, 1)
const historyLog = [
  { type: 'user/message', data: { content: [{ type: 'text', text: 'Docker 我懂' }], source: { kind: 'user' } } },
  { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } },
  { type: 'turn/start', data: { turn: 2 } },
  { type: 'step/start', data: { turn: 2, step: 1 } },
  { type: 'system/message', data: { turn: 2, step: 1 } },
]
startTurn(s6, '解释一下 Kubernetes', 2)
const turnBlock = sectionText(s6, historyLog)
checkTrue('多轮会话用本轮请求', /Kubernetes/.test(turnBlock), turnBlock)
checkTrue('多轮会话不会退回上一轮请求', !/Docker/.test(turnBlock), turnBlock)

const s6r = id('repeat')
startTurn(s6r, '调研 EXP-9', 1)
checkTrue('首轮研究请求进入注入', /EXP-9/.test(sectionText(s6r)))
endTurn(s6r, 1)
startTurn(s6r, '调研 EXP-9', 2)
checkTrue('重复发送同一请求仍然生效', /EXP-9/.test(sectionText(s6r)))

const s6c = id('cancel')
startTurn(s6c, '调研 EXP-10', 1)
endTurn(s6c, 1, 'cancelled')
checkTrue('取消后待解释记录清除', !sectionText(s6c).includes('EXP-10'))
startTurn(s6c, '看一下配置', 2)
checkTrue('取消后新轮次不再提旧词', !sectionText(s6c).includes('EXP-10'))

const s6a = id('abnormal')
startTurn(s6a, '调研 EXP-11', 1)
startTurn(s6a, '看一下配置', 2) // 没有 turn/end，模拟异常结束
checkTrue('异常结束后旧待解释不残留', !sectionText(s6a).includes('EXP-11'), sectionText(s6a))

const s6o = id('off-on')
const route = env.routes[0]
const post = async (sessionId, enabled) => {
  const req = { method: 'POST', url: '/plain-talk/state', socket: { remoteAddress: '127.0.0.1' }, async *[Symbol.asyncIterator]() { yield Buffer.from(JSON.stringify({ sessionId, enabled })) } }
  const res = { statusCode: 0, setHeader() {}, end(p) { this.body = JSON.parse(p) } }
  await route.handler(req, res)
}
await post(s6o, false)
startTurn(s6o, '调研 EXP-12', 1)
checkTrue('关闭后不写待解释', !(store().pending?.[s6o] ?? []).length)
check('关闭后不注入', sectionText(s6o), '')
await post(s6o, true)
startTurn(s6o, '调研 EXP-12', 2)
checkTrue('重新开启后恢复注入', /EXP-12/.test(sectionText(s6o)))

// 关闭时不在启动阶段迁移共享词库
const altHome = fs.mkdtempSync(path.join(os.tmpdir(), 'pt-regress-alt-'))
fs.writeFileSync(path.join(altHome, 'plain-talk-vocab.json'), JSON.stringify({ version: 1, terms: { Shared: { count: 3 } } }, null, 2))
const oldHome = process.env.DSH_HOME
const oldProfile = process.env.DSH_PROFILE
process.env.DSH_HOME = altHome
process.env.DSH_PROFILE = 'desktop'
const scoped = resolveVocabPath({ home: altHome })
check('profile 路径指向独立文件', scoped.includes(path.join('profiles', 'desktop')), true)
check('解析路径不复制不迁移', fs.existsSync(scoped), false)
const oldProfileDir = process.env.DSH_PROFILE_DIR
process.env.DSH_PROFILE = 'desktop'
process.env.DSH_PROFILE_DIR = path.join(altHome, 'profiles', 'web')
const hosted = resolveVocabPath({ home: altHome })
check('宿主 profile 目录优先，环境变量的 profile 不影响落点', hosted, path.join(altHome, 'profiles', 'web', 'plain-talk-vocab.json'))
if (oldProfileDir === undefined) delete process.env.DSH_PROFILE_DIR
else process.env.DSH_PROFILE_DIR = oldProfileDir
process.env.DSH_HOME = oldHome
if (oldProfile === undefined) delete process.env.DSH_PROFILE
else process.env.DSH_PROFILE = oldProfile
fs.rmSync(altHome, { recursive: true, force: true })

// ===================== 7. 动态注入 =====================
console.log('\n## 7. 动态注入')
const many = { version: 3, observations: {}, decisions: {}, pending: {}, preferences: {} }
for (let i = 0; i < 60; i += 1) setPolicy(many, 'Bulk' + String(i).padStart(3, '0'), 'no-explain')
const bulkTask = Array.from({ length: 20 }, (_, i) => 'Bulk' + String(i).padStart(3, '0')).join(' ') + ' 解释一下 Bulk059'
const bulkSel = selectTerms(many, { taskText: bulkTask, tokenBudget: 100 })
checkTrue('本轮解释要求优先保留', bulkSel.explain.includes('Bulk059'), JSON.stringify(bulkSel.explain))
checkTrue('注入块整体不超预算', estimateTokens(renderPromptBlock(bulkSel)) <= 100 || bulkSel.overBudget)

const plainSel = selectTerms(many, { taskText: 'Bulk001 Bulk002 Bulk003 Bulk004 Bulk005 Bulk006', tokenBudget: 100 })
checkTrue('完整块计入预算', estimateTokens(renderPromptBlock(plainSel)) <= 100, String(estimateTokens(renderPromptBlock(plainSel))))
checkTrue('预算结果标记为估算', plainSel.budgetIsEstimate === true)

const emptySel = selectTerms(many, { taskText: '完全无关' })
check('无相关知识不注入', renderPromptBlock(emptySel), '')
const dupStore = { version: 3, observations: {}, decisions: {}, pending: {}, preferences: {} }
setPolicy(dupStore, 'Docker', 'no-explain')
const dupSel = selectTerms(dupStore, { taskText: '解释一下 docker' })
const dupBlock = renderPromptBlock(dupSel)
checkTrue('覆盖项只出现一次', (dupBlock.match(/docker/gi) ?? []).length === 1, dupBlock)

// 规范 9.3：观察层不得进入提示词。观察记录里有中文短语碎片时也不能被渲染出去。
const dirtyStore = { version: 3, observations: {}, decisions: {}, pending: {}, preferences: {} }
dirtyStore.observations['和不用解释清单中'] = { count: 3, category: 'unclassified' }
dirtyStore.observations['记录只在对应轮次有效'] = { count: 2, category: 'unclassified' }
const dirtySel = selectTerms(dirtyStore, { taskText: '看看 和不用解释清单中 和 记录只在对应轮次有效 这一段' })
check('观察层不进入注入', renderPromptBlock(dirtySel), '')
check('观察层不产生 unknown', dirtySel.unknown, [])

// ===================== 8. 检查器 =====================
console.log('\n## 8. 检查器')
const bt = String.fromCharCode(96)
const rulesOf = (text, opts = {}) => analyze(text, { language: 'zh', ...opts }).issues.map((x) => x.rule)
checkTrue('反引号后的括号说明算已解释', !rulesOf(bt + 'EXP-7' + bt + '（增加实例验证的实验）已完成。').includes('identifier'))
checkTrue('反引号后的指的是算已解释', !rulesOf(bt + 'rules.js' + bt + ' 指的是回复规则文件。').includes('identifier'))
checkTrue('给位置的同一句说了发现就不算空引用', !rulesOf('在 src.js:42 发现一个空值错误。').includes('citation'))
checkTrue('行内反引号不算证据', rulesOf('结论：改好了，见 ' + bt + 'src.js:42' + bt + '。').includes('citation'))
// 别处的“发现”不能替另一段的位置豁免（跨行不算同一句）。
const btNl = String.fromCharCode(10)
const btFence = bt + bt + bt
checkTrue('跨段发现不豁免另一处位置', rulesOf(
  '在 ' + bt + 'src/a.js:42' + bt + ' 发现一个空值错误。' + btNl + btNl +
  '结论：改好了，见 ' + bt + 'src/b.js:88' + bt + '。'
).includes('citation'))
checkTrue('围栏代码块可作证据', !rulesOf(
  '结论：改好了，见 ' + bt + 'src/c.js:9' + bt + '。' + btNl + btFence + 'js' + btNl +
  'if (x == null) throw new Error(1)' + btNl + btFence
).includes('citation'))

checkTrue('只有位置没有发现仍然提醒', rulesOf('结论：改好了，见 src.js:42。').includes('citation'))
checkTrue('围栏代码块可以算证据', !rulesOf('结论：改好了，见 src.js:42。\n```js\nif (x == null) throw new Error(1)\n```').includes('citation'))
checkTrue('已确认词不提示未解释', !rulesOf(bt + 'EXP-7' + bt + ' 已完成。', { knownTokens: ['EXP-7'] }).includes('identifier'))

// ===================== 9. 关闭行为 =====================
console.log('\n## 9. 关闭行为')
const s9 = id('off-write')
await post(s9, false)
const before = fs.readFileSync(vocabFile, 'utf8')
startTurn(s9, '调研 Prometheus 并修改配置', 1)
emit('session/event', { id: s9 }, { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } })
check('关闭后长期数据完全不变', fs.readFileSync(vocabFile, 'utf8'), before)
startTurn(s9, 'Docker 我懂', 2)
r = await call({ action: 'add', terms: ['Docker'] }, s9)
check('关闭后仍允许用户明确授权的手动操作', r.ok, true)

console.log('\nregressions: ' + passed + ' passed, ' + failed + ' failed')
fs.rmSync(home, { recursive: true, force: true })
process.exit(failed === 0 ? 0 : 1)
