// 分析 e2e 三条会话：确认是否写入、第二轮注入内容、关闭对照。
import fs from 'node:fs'
import path from 'node:path'
import z from 'node:zlib'

const rows = JSON.parse(fs.readFileSync('_e2e_sessions.json', 'utf8'))
const MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd])
const decode = (file) => {
  const buf = fs.readFileSync(file)
  let pos = 0
  let out = ''
  while (pos < buf.length) {
    const idx = buf.indexOf(MAGIC, pos)
    if (idx < 0) break
    let end = buf.length
    const next = buf.indexOf(MAGIC, idx + 4)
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
const findLog = (sid) => {
  const root = path.join(process.env.USERPROFILE, '.dsh', 'sessions')
  let hit = null
  ;(function walk(dir) {
    let entries
    try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { return }
    for (const e of entries) {
      const full = path.join(dir, e.name)
      if (e.isDirectory()) walk(full)
      else if (hit === null && e.name.endsWith('.zstd') && full.includes(sid)) hit = full
    }
  })(root)
  return hit
}

const out = []
for (const r of rows) {
  const log = findLog(r.sessionId)
  const entry = { label: r.label, enabled: r.enabled, sessionId: r.sessionId }
  if (!log) { entry.error = 'no log'; out.push(entry); continue }
  const events = decode(log).split('\n').filter(Boolean)
    .map((l) => { try { return JSON.parse(l) } catch { return null } }).filter(Boolean)
  entry.toolCalls = events.filter((e) => e.type === 'tool/call').map((e) => e.data?.name)
  const results = events.filter((e) => e.type === 'tool/result').map((e) => JSON.stringify(e.data ?? ''))
  entry.vocabToolResultSnippet = (results.find((s) => s.includes('plain_talk_vocab')) ?? '').slice(0, 220)

  let block = null
  let vocabHits = 0
  for (const e of events) {
    if (e.type !== 'system/message') continue
    const t = textOf(e.data?.message)
    const at = t.indexOf('<vocabulary-data')
    if (at < 0) continue
    vocabHits += 1
    block = t.slice(at, t.indexOf('</vocabulary-data>') + 18)
  }
  entry.vocabInjections = vocabHits
  if (block) {
    entry.blockBytes = Buffer.byteLength(block, 'utf8')
    entry.blockHasDoNotExplain = /do not explain/i.test(block)
    entry.blockHasDocker = /docker/i.test(block)
    entry.blockHasCJK = /[\u4e00-\u9fa5]/.test(block)
  }
  const replies = events.filter((e) => e.type === 'assistant/message').map((e) => textOf(e.data?.message)).filter(Boolean)
  const reply = replies[replies.length - 1] ?? ''
  entry.replyChars = reply.length
  entry.replyDefinesDocker = /docker\s*(?:是|是一个|是一种|is a|is an)/i.test(reply)
  out.push(entry)
}

fs.writeFileSync('_e2e_result.json', JSON.stringify(out, null, 2))
for (const e of out) {
  console.log('--- ' + e.label + ' (' + e.enabled + ')')
  console.log('  toolCalls=' + JSON.stringify(e.toolCalls))
  console.log('  vocabInjections=' + e.vocabInjections + ' bytes=' + (e.blockBytes ?? 0) +
    ' doNotExplain=' + e.blockHasDoNotExplain + ' docker=' + e.blockHasDocker + ' cjk=' + e.blockHasCJK)
  console.log('  replyChars=' + e.replyChars + ' definesDocker=' + e.replyDefinesDocker)
  if (e.vocabToolResultSnippet) console.log('  toolResult=' + e.vocabToolResultSnippet.slice(0, 160))
}
