// 端到端：模拟真实中文长消息，确认注入块不含中文碎片、也不重复。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'inj-'))
process.env.DSH_HOME = home
process.env.PLAIN_TALK_DEFAULT = 'on'
delete process.env.DSH_PROFILE
delete process.env.DSH_PROFILE_DIR
fs.writeFileSync(path.join(home, 'plain-talk-vocab.json'), JSON.stringify({ version: 3, observations: {}, decisions: {}, pending: {}, preferences: {} }, null, 2))

const mod = await import('../dsh/index.js')
const sections = []
const listeners = new Map()
const ctx = {
  effect: (fn) => { const d = fn(); return typeof d === 'function' ? d : () => {} },
  inject: () => () => {},
  on: (name, fn) => { const l = listeners.get(name) ?? []; l.push(fn); listeners.set(name, l); return () => {} },
  systemPrompt: { section: (s) => { sections.push(s); return () => {} } },
  tools: { register: () => () => {} },
  logger: { info() {}, warn() {}, error() {}, debug() {} },
}
mod.apply(ctx)
const emit = (name, ...a) => { for (const fn of listeners.get(name) ?? []) fn(...a) }
const vocab = sections.find((s) => String(s.name).includes(':vocab'))

const noExplain = '和不用解释清单中'
const phrase = '记录只在对应轮次有效'
const message = [
  '现在只做一件事：修掉注入污染。',
  '规范里写了' + noExplain + '这类片段会漏进提示词，',
  '另外' + phrase + '这句也要覆盖。',
  '调研 EXP-9 和 GPT-4。',
].join('')

emit('session/event', { id: 's1' }, {
  type: 'agent/inbox/spliced',
  data: { target: 'next-turn', inserted: [{ role: 'user', content: [{ type: 'text', text: message }], source: { kind: 'user' } }] },
})
emit('session/event', { id: 's1' }, { type: 'turn/start', data: { turn: 1 } })

const block = vocab.text({ agent: { id: 's1' } })
console.log('--- injected block ---')
console.log(block || '(empty)')

let failed = 0
const check = (label, ok) => { if (!ok) failed += 1; console.log((ok ? 'ok   ' : 'FAIL ') + label) }
check('不含中文短语碎片', !block.includes(noExplain) && !block.includes(phrase))
check('拉丁术语正常进入', block.includes('EXP-9') && block.includes('GPT-4'))
check('同一术语只出现一次', (block.match(/exp-9/gi) ?? []).length === 1)
check('块结构完整', block.startsWith('<vocabulary-data') && block.endsWith('</vocabulary-data>'))

const store = JSON.parse(fs.readFileSync(path.join(home, 'plain-talk-vocab.json'), 'utf8'))
check('观察层只含拉丁术语', Object.keys(store.observations).every((t) => /^[A-Za-z0-9][A-Za-z0-9_.\-+]*$/.test(t)), Object.keys(store.observations).join(','))

fs.rmSync(home, { recursive: true, force: true })
console.log(failed === 0 ? 'injection check passed' : failed + ' failed')
process.exit(failed === 0 ? 0 : 1)
