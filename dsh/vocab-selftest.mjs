// 词库自检：确定性检查存储、授权、注入这三条主路径。
// 跑法：node dsh/vocab-selftest.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  authorizeUserConfirmation,
  detectExplainRequest,
  estimateTokens,
  readStore,
  renderPromptBlock,
  resolveVocabPath,
  selectTerms,
  setPolicy,
  updateStore,
} from './vocab-policy.js'

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'vocab-'))
delete process.env.DSH_PROFILE_DIR
process.env.DSH_HOME = home
delete process.env.DSH_PROFILE

let failed = 0
const check = (label, actual, expected) => {
  const ok = JSON.stringify(actual) === JSON.stringify(expected)
  if (!ok) failed += 1
  console.log((ok ? 'ok   ' : 'FAIL ') + label + ' => ' + JSON.stringify(actual) + (ok ? '' : ' (want ' + JSON.stringify(expected) + ')'))
}

const file = path.join(home, 'plain-talk-vocab.json')

// 1. 授权：只有同句明确肯定才算
check('明确肯定', authorizeUserConfirmation(['Docker 我懂'], 'Docker'), true)
check('同句否定不污染', authorizeUserConfirmation(['Docker 我懂，Redis 不懂'], 'Docker'), true)
check('否定的词被拒', authorizeUserConfirmation(['Docker 我懂，Redis 不懂'], 'Redis'), false)
check('举例不算授权', authorizeUserConfirmation(['举例：Docker 我懂'], 'Docker'), false)
check('提问不算授权', authorizeUserConfirmation(['Docker 是什么'], 'Docker'), false)
check('任务里用到不算授权', authorizeUserConfirmation(['帮我改 Docker 配置'], 'Docker'), false)

// 2. 解释请求识别
check('是什么', detectExplainRequest('Docker是什么'), ['Docker'])
check('什么是', detectExplainRequest('什么是 Docker'), ['Docker'])
check('解释一下', detectExplainRequest('解释一下 Docker'), ['Docker'])
check('中文术语', detectExplainRequest('幂等性是什么'), ['幂等性'])
check('英文问句', detectExplainRequest('What is Docker?'), ['Docker'])

// 3. 存储：迁移保留观察、不把观察当确认、留备份
fs.writeFileSync(file, JSON.stringify({ version: 1, terms: { IRF6: { count: 5, category: 'domain' } } }, null, 2))
const migrated = updateStore(file, (store) => store)
check('旧观察不升级为确认', Object.keys(migrated.decisions), [])
check('旧观察保留', Object.keys(migrated.observations), ['IRF6'])
check('迁移留备份', fs.existsSync(file + '.bak-v1.json'), true)

// 4. 存储：损坏文件拒绝覆盖，只读降级
fs.writeFileSync(file, '{ broken')
let refused = false
try { updateStore(file, (store) => store) } catch { refused = true }
check('损坏文件拒绝写入', refused, true)
check('损坏文件不被改写', fs.readFileSync(file, 'utf8'), '{ broken')
check('损坏文件只读为空', Object.keys(readStore(file).decisions), [])

// 5. 存储：版本过新拒绝
fs.writeFileSync(file, JSON.stringify({ version: 99, decisions: {} }))
refused = false
try { updateStore(file, (store) => store) } catch { refused = true }
check('版本过新拒绝写入', refused, true)

// 6. 注入：预算、覆盖、去重
fs.writeFileSync(file, JSON.stringify({ version: 3, observations: {}, decisions: {}, pending: {}, preferences: {} }, null, 2))
updateStore(file, (store) => { setPolicy(store, 'Docker', 'no-explain'); return store })
const store = readStore(file)
const plain = selectTerms(store, { taskText: 'Docker 部署怎么做' })
check('历史确认进入免解释', plain.known, ['Docker'])
const asked = selectTerms(store, { taskText: '解释一下 Docker' })
check('本轮解释覆盖历史', asked.explain, ['Docker'])
check('覆盖后不同时出现在免解释', asked.known, [])
const block = renderPromptBlock(asked)
check('覆盖项只出现一次', (block.match(/docker/gi) ?? []).length, 1)
check('无关请求不注入', renderPromptBlock(selectTerms(store, { taskText: '今天天气不错' })), '')
const bulk = selectTerms(store, { taskText: 'Docker '.repeat(60), tokenBudget: 40 })
check('超预算时裁剪', estimateTokens(renderPromptBlock(bulk)) <= 40, true)

// 7. 路径：profile 隔离
process.env.DSH_PROFILE = 'desktop'
check('profile 路径隔离', resolveVocabPath({ home }).includes(path.join('profiles', 'desktop')), true)
delete process.env.DSH_PROFILE

fs.rmSync(home, { recursive: true, force: true })
console.log(failed === 0 ? '全部通过' : failed + ' 项失败')
process.exit(failed === 0 ? 0 : 1)
