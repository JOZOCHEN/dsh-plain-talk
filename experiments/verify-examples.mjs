// 已存档，不再维护。示例正文的唯一来源是 dsh/styles.js。
// 核对 examples-v2 里每条事实是否有原始记录支撑。任一 FAIL 以退出码 1 结束。
import fs from 'node:fs'
import path from 'node:path'
import { EXAMPLES } from './examples-v2.mjs'

const ROOT = path.resolve(import.meta.dirname, '..')
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8')

const CHECKS = [
  {
    id: 'tech-change',
    why: '词汇库改造：观察层不进提示词、免解释由确认决定',
    facts: [
      ['dsh/vocab-policy.js', '观察层'],
      ['dsh/vocab-policy.js', '不进提示词'],
      ['dsh/index.js', "listDecisions(userVocab, 'no-explain')"],
      ['dsh/vocab-cli.js', 'movedToObservations'],
    ],
  },
  {
    id: 'technical-failure',
    why: '规则正文长度：本应 1106、实际 1；语法检查 exit 0',
    facts: [
      ['experiments/exec-records/ev-002.md', 'RULES len 1106'],
      ['experiments/exec-records/ev-002.md', 'BODYLEN 1'],
      ['experiments/exec-records/ev-002.md', 'check_exit=0'],
      ['experiments/exec-records/ev-002.md', '未完成'.slice(0, 2) + ' inference evaluation'],
    ],
  },
  {
    id: 'execution-report',
    why: '执行报告：236 次调用、51 次失败；改 rules.js 与临时脚本；没有 test 脚本',
    facts: [
      ['experiments/exec-records/ev-001.md', '工具调用总次数：236'],
      ['experiments/exec-records/ev-001.md', '失败次数：51'],
      ['experiments/exec-records/ev-001.md', '_tmp_scan_session.py'],
      ['experiments/exec-records/ev-001.md', 'dsh\\rules.js'],
      ['experiments/exec-records/ev-001.md', 'Missing script: "test"'],
    ],
  },
]

let failed = 0
for (const check of CHECKS) {
  const ex = EXAMPLES.find((e) => e.id === check.id)
  if (!ex) {
    console.log('FAIL', check.id, '示例缺失')
    failed++
    continue
  }
  for (const [rel, needle] of check.facts) {
    let ok = false
    try {
      ok = read(rel).includes(needle)
    } catch (err) {
      ok = false
    }
    console.log(ok ? 'PASS' : 'FAIL', check.id, rel, JSON.stringify(needle))
    if (!ok) failed++
  }
  // 改写文本必须保留关键数字，且不出现被丢弃的术语
  for (const num of (ex.plain.match(/\d+/g) || [])) {
    if (!ex.raw.includes(num)) {
      console.log('WARN', check.id, '改写新增了原始表达里没有的数字', num)
    }
  }
  for (const drop of ex.drop) {
    const bare = drop.split(' ')[0].replace(/[（）()、，]/g, '')
    if (bare.length >= 3 && ex.plain.includes(bare)) {
      console.log('WARN', check.id, '改写里仍出现应丢弃的术语', bare)
    }
  }
}

console.log(failed === 0 ? '\n全部事实核对通过' : `\n${failed} 项核对失败`)
process.exit(failed === 0 ? 0 : 1)
