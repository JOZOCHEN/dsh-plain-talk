// 真实会话取证器：给 sessionId，输出注入段落的哈希与关键词计数（不输出长文本）。
import fs from 'node:fs'
import path from 'node:path'
import z from 'node:zlib'
import crypto from 'node:crypto'

const sessionId = process.argv[2]
if (!sessionId) { console.log('USAGE: node test/evidence.mjs <sessionId>'); process.exit(2) }

const root = path.join(process.env.USERPROFILE, '.dsh', 'sessions')
const found = []
;(function walk(dir) {
  let entries
  try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { return }
  for (const e of entries) {
    const full = path.join(dir, e.name)
    if (e.isDirectory()) { walk(full); continue }
    if (e.name.endsWith('.zstd') && full.includes(sessionId)) found.push(full)
  }
})(root)
if (!found.length) { console.log('NO_LOG for ' + sessionId); process.exit(1) }

const magic = Buffer.from([0x28, 0xb5, 0x2f, 0xfd])
const decode = (file) => {
  const buf = fs.readFileSync(file)
  let pos = 0
  let out = ''
  while (pos < buf.length) {
    const idx = buf.indexOf(magic, pos)
    if (idx < 0) break
    let end = buf.length
    const next = buf.indexOf(magic, idx + 4)
    if (next > 0) end = next
    try { out += z.zstdDecompressSync(buf.subarray(idx, end)).toString('utf8') } catch { /* skip */ }
    pos = end
  }
  return out
}
const textOf = (m) => {
  const c = m?.content
  if (typeof c === 'string') return c
  if (Array.isArray(c)) return c.filter((p) => p?.type === 'text').map((p) => p.text).join('\n')
  return ''
}
const sha = (s) => crypto.createHash('sha256').update(s, 'utf8').digest('hex').slice(0, 16)

const events = decode(found[0]).split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l) } catch { return null } }).filter(Boolean)
const out = []
out.push('session=' + sessionId)
out.push('events=' + events.length)

const types = {}
for (const e of events) types[e.type] = (types[e.type] ?? 0) + 1
out.push('types=' + JSON.stringify(types))

const sys = events.filter((e) => e.type === 'system/message')
let rules = 0
let vocab = 0
let lastBlock = null
for (const e of sys) {
  const t = textOf(e.data?.message)
  if (t.includes('说人话')) rules += 1
  const at = t.indexOf('<vocabulary-data')
  if (at >= 0) {
    vocab += 1
    lastBlock = t.slice(at, t.indexOf('</vocabulary-data>') + 18)
  }
}
out.push('system_messages=' + sys.length)
out.push('rules_section_hits=' + rules)
out.push('vocab_section_hits=' + vocab)

if (lastBlock) {
  out.push('vocab_block_bytes=' + Buffer.byteLength(lastBlock, 'utf8'))
  out.push('vocab_block_sha=' + sha(lastBlock))
  out.push('vocab_has_cjk=' + /[\u4e00-\u9fa5]/.test(lastBlock))
  const terms = [...lastBlock.matchAll(/[A-Za-z][A-Za-z0-9_\-.]{2,40}|[\u4e00-\u9fa5]{2,8}/g)].map((m) => m[0])
  out.push('vocab_token_like=' + JSON.stringify(terms.slice(0, 20)))
} else {
  out.push('vocab_block=none')
}

// 助手回复的可见文本（用于判断是否真的解释）
const assistants = events.filter((e) => e.type === 'assistant/message')
const lastAssistant = assistants[assistants.length - 1]
if (lastAssistant) {
  const t = textOf(lastAssistant.data?.message)
  out.push('assistant_chars=' + t.length)
  out.push('assistant_sha=' + sha(t))
}

fs.writeFileSync('_evidence.txt', out.join('\n'))
console.log('written _evidence.txt (' + out.length + ' lines)')
