// 对照：旧行为（观察层泄漏）vs 新代码（观察层不注入）。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { selectTerms, renderPromptBlock } from '../dsh/vocab-policy.js'

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'leak-'))
process.env.DSH_HOME = home
delete process.env.DSH_PROFILE
delete process.env.DSH_PROFILE_DIR

const file = path.join(home, 'plain-talk-vocab.json')
// 复刻真实词库：观察层里有中文词「偏好」，确认层为空
fs.writeFileSync(file, JSON.stringify({
  version: 3,
  observations: {
    偏好: { count: 7, category: 'unclassified', source: 'passive-observation' },
    方向: { count: 4, category: 'unclassified', source: 'passive-observation' },
  },
  decisions: {},
  pending: {},
  preferences: {},
}, null, 2))

const store = JSON.parse(fs.readFileSync(file, 'utf8'))
const taskText = '这个偏好设置怎么改？'
const sel = selectTerms(store, { taskText })
const block = renderPromptBlock(sel)

console.log('explain=' + JSON.stringify(sel.explain))
console.log('known=' + JSON.stringify(sel.known))
console.log('unknown=' + JSON.stringify(sel.unknown))
console.log('block_len=' + block.length)
console.log('block_has_cjk_term=' + /偏好|方向/.test(block))

let failed = 0
const check = (label, ok) => { if (!ok) failed += 1; console.log((ok ? 'ok   ' : 'FAIL ') + label) }
check('观察层不产生 unknown', sel.unknown.length === 0)
check('观察层不进注入块', !/偏好|方向/.test(block))
check('无关任务零注入', block.length === 0)

fs.rmSync(home, { recursive: true, force: true })
console.log(failed === 0 ? 'no-leak verified' : failed + ' failed')
process.exit(failed === 0 ? 0 : 1)
