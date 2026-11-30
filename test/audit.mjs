// 运行时行为审查：找真实缺陷，不读源码文本。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import * as vp from '../dsh/vocab-policy.js'

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'audit-'))
process.env.DSH_HOME = home
delete process.env.DSH_PROFILE
delete process.env.DSH_PROFILE_DIR

const file = path.join(home, 'plain-talk-vocab.json')
const fresh = () => {
  fs.writeFileSync(file, JSON.stringify({ version: 3, observations: {}, decisions: {}, pending: {}, preferences: {} }, null, 2))
}

const results = []
const check = (label, ok, detail) => {
  results.push({ label, ok })
  console.log((ok ? 'ok   ' : 'FAIL ') + label + (detail === undefined ? '' : ' :: ' + JSON.stringify(detail)))
}

// ---------- A. 路径解析 ----------
console.log('## A. 路径解析与隔离')
{
  const inHome = vp.resolveVocabPath({ home, profileDir: path.join(home, 'profiles', 'a') })
  check('profileDir 在 home 内时采用', inHome.includes(path.join('profiles', 'a')), inHome)
  const outside = vp.resolveVocabPath({ home, profileDir: 'C:/Windows/Temp/evil' })
  check('profileDir 越界时回落到 home 根', path.basename(path.dirname(outside)) !== 'evil', outside)
  const traversal = vp.resolveVocabPath({ home, profileDir: path.join(home, '..', '..', 'escape-dir') })
  check('目录穿越被拒', path.basename(path.dirname(traversal)) !== 'escape-dir', traversal)
  const bare = vp.resolveVocabPath({ home })
  check('无 profile 时用 home 根', bare === path.join(home, 'plain-talk-vocab.json'), bare)
}

// ---------- B. 存储写入 ----------
console.log('\n## B. 存储写入')
fresh()
{
  vp.updateStore(file, (s) => { vp.setPolicy(s, 'Alpha', 'no-explain'); return s })
  const s = vp.readStoreStrict(file)
  check('写入生效', Object.keys(s.decisions).includes('Alpha'))
  check('无残留临时文件', fs.readdirSync(home).filter((f) => f.endsWith('.tmp')).length === 0)
  check('无残留锁', !fs.existsSync(file + '.lock'))

  // 并发写：多个进程同时改
  const before = Object.keys(vp.readStoreStrict(file).decisions).length
  check('并发前基线', before === 1, before)
}

// ---------- C. 待解释层生命周期 ----------
console.log('\n## C. 待解释层')
fresh()
{
  vp.updateStore(file, (s) => { vp.setPending(s, 's1', 3, ['Docker', 'docker', 'Redis']); return s })
  const s = vp.readStoreStrict(file)
  const terms = vp.getPending(s, 's1')
  check('pending 大小写去重', terms.length === 2, terms)
  vp.updateStore(file, (s) => { vp.clearPending(s, 's1'); return s })
  check('clearPending 后为空', vp.getPending(vp.readStoreStrict(file), 's1').length === 0)
  vp.updateStore(file, (s) => { vp.setPending(s, 's2', 1, []); return s })
  check('空列表不建记录', !vp.readStoreStrict(file).pending.s2)
}

// ---------- D. 注入选择 ----------
console.log('\n## D. 注入选择')
fresh()
{
  vp.updateStore(file, (s) => {
    vp.setPolicy(s, 'Docker', 'no-explain')
    vp.setPolicy(s, 'Kubernetes', 'explain')
    return s
  })
  const store = vp.readStoreStrict(file)

  const plain = vp.selectTerms(store, { taskText: 'Docker 部署怎么做' })
  check('已知词进入 known', plain.known.includes('Docker'), plain.known)
  check('观察层不进 unknown', plain.unknown.length === 0, plain.unknown)

  const asked = vp.selectTerms(store, { taskText: '解释一下 Docker' })
  check('本轮解释覆盖历史', asked.explain.includes('Docker'), asked.explain)
  check('覆盖后不同时在 known', !asked.known.includes('Docker'), asked.known)

  const block = vp.renderPromptBlock(asked)
  check('块结构完整', block.startsWith('<vocabulary-data') && block.trimEnd().endsWith('</vocabulary-data>'), block.slice(0, 40))
  check('覆盖词只出现一次', (block.match(/docker/gi) ?? []).length === 1, (block.match(/docker/gi) ?? []).length)

  const none = vp.renderPromptBlock(vp.selectTerms(store, { taskText: '今天天气不错' }))
  check('无关任务不注入', none === '', none)

  const big = vp.selectTerms(store, { taskText: 'Docker '.repeat(80), tokenBudget: 40 })
  const bigBlock = vp.renderPromptBlock(big)
  check('超预算被裁剪', vp.estimateTokens(bigBlock) <= 40, vp.estimateTokens(bigBlock))
}

// ---------- E. 解释请求识别 ----------
console.log('\n## E. 解释请求识别')
{
  const cases = [
    ['Docker是什么', ['Docker']],
    ['什么是 Docker', ['Docker']],
    ['解释一下 Docker', ['Docker']],
    ['幂等性是什么', ['幂等性']],
    ['What is Docker?', ['Docker']],
    ['和不用解释清单中 和 记录只在对应轮次有效', []],
    ['不用解释清单中 和 记录只在对应轮次有效', []],
    ['另外解释一下 Kubernetes', ['Kubernetes']],
    ['请解释一下什么是 Redis', ['Redis']],
  ]
  for (const [text, want] of cases) {
    const got = vp.detectExplainRequest(text).map((t) => t.toLowerCase()).sort()
    const ok = JSON.stringify(got) === JSON.stringify(want.map((t) => t.toLowerCase()).sort())
    check('识别 ' + JSON.stringify(text), ok, got)
  }
}

// ---------- F. 授权判定 ----------
console.log('\n## F. 授权判定')
{
  const yes = [
    ['Docker 我懂', 'Docker'],
    ['Docker 我懂，Redis 不懂', 'Docker'],
    ['Kubernetes 我知道了', 'Kubernetes'],
  ]
  const no = [
    ['Docker 我懂，Redis 不懂', 'Redis'],
    ['帮我改 Docker 配置', 'Docker'],
    ['Docker 是什么', 'Docker'],
    ['举例：Docker 我懂', 'Docker'],
    ['我猜 Docker 应该是容器', 'Docker'],
  ]
  for (const [text, term] of yes) check('应授权 ' + JSON.stringify(text) + ' / ' + term, vp.authorizeUserConfirmation([text], term) === true)
  for (const [text, term] of no) check('不应授权 ' + JSON.stringify(text) + ' / ' + term, vp.authorizeUserConfirmation([text], term) === false)
}

// ---------- G. 安全过滤 ----------
console.log('\n## G. 安全过滤')
{
  const bad = ['__proto__', 'constructor', 'prototype', 'sk-abcdefghijklmnop', 'AKIAABCDEFGHIJKLMNOP', 'x'.repeat(200)]
  for (const term of bad) check('拒绝 ' + term.slice(0, 20), vp.isSafeTerm(term) === false)
  const good = ['Docker', '幂等性', 'GPT-4', 'a.b_c', 'Kubernetes']
  for (const term of good) check('接受 ' + term, vp.isSafeTerm(term) === true)
  check('原型未被污染', ({}).policy === undefined)
}

// ---------- H. 迁移 ----------
console.log('\n## H. 迁移')
{
  const v1 = path.join(home, 'v1.json')
  fs.writeFileSync(v1, JSON.stringify({ version: 1, terms: { A: { count: 2 }, B: { count: 1 } } }))
  const migrated = vp.updateStore(v1, (s) => s)
  check('v1 观察保留', Object.keys(migrated.observations).length === 2, Object.keys(migrated.observations))
  check('v1 不产生确认', Object.keys(migrated.decisions).length === 0)
  check('v1 留备份', fs.existsSync(v1 + '.bak-v1.json'))

  const v2 = path.join(home, 'v2.json')
  fs.writeFileSync(v2, JSON.stringify({
    version: 2,
    observations: { X: { count: 3, source: 'passive-observation' } },
    decisions: { Y: { policy: 'no-explain', confirmedBy: 'user' }, Z: { policy: 'no-explain' } },
    preferences: { project: 'no-explain' },
    pending: { old: { turn: 1, terms: ['Q'] } },
  }))
  const m2 = vp.updateStore(v2, (s) => s)
  check('v2 观察保留', Object.keys(m2.observations).includes('X'))
  check('v2 显式确认保留', Object.keys(m2.decisions).includes('Y'))
  check('v2 无来源确认降级', !Object.keys(m2.decisions).includes('Z'))
  check('v2 偏好保留', m2.preferences.project === 'no-explain')
  check('v2 pending 丢弃', Object.keys(m2.pending).length === 0)
}

// ---------- I. 损坏与版本 ----------
console.log('\n## I. 损坏与版本')
{
  const broken = path.join(home, 'broken.json')
  fs.writeFileSync(broken, '{ nope')
  let threw = false
  try { vp.updateStore(broken, (s) => s) } catch { threw = true }
  check('损坏拒绝写入', threw)
  check('损坏字节未变', fs.readFileSync(broken, 'utf8') === '{ nope')
  check('损坏可只读降级', Object.keys(vp.readStore(broken).decisions).length === 0)

  const future = path.join(home, 'future.json')
  fs.writeFileSync(future, JSON.stringify({ version: 99, decisions: {} }))
  threw = false
  try { vp.updateStore(future, (s) => s) } catch { threw = true }
  check('版本过新拒绝写入', threw)
  check('版本过新未被覆盖', JSON.parse(fs.readFileSync(future, 'utf8')).version === 99)
}

fs.rmSync(home, { recursive: true, force: true })
const failed = results.filter((r) => !r.ok)
console.log('\n=== ' + (results.length - failed.length) + ' passed, ' + failed.length + ' failed')
for (const f of failed) console.log('  FAILED: ' + f.label)
process.exit(failed.length === 0 ? 0 : 1)
