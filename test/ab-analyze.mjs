// 3 vs 3 A/B：注入情况与回复长度/是否重复解释已知词。
import fs from 'node:fs'
import path from 'node:path'
import z from 'node:zlib'

const rows = JSON.parse(fs.readFileSync('_ab_sessions.json', 'utf8'))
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
  if (!log) { out.push({ ...r, error: 'no log' }); continue }
  const events = decode(log).split('\n').filter(Boolean)
    .map((l) => { try { return JSON.parse(l) } catch { return null } }).filter(Boolean)
  let block = null
  for (const e of events) {
    if (e.type !== 'system/message') continue
    const t = textOf(e.data?.message)
    const at = t.indexOf('<vocabulary-data')
    if (at >= 0) block = t.slice(at, t.indexOf('</vocabulary-data>') + 18)
  }
  const replies = events.filter((e) => e.type === 'assistant/message').map((e) => textOf(e.data?.message)).filter(Boolean)
  const reply = replies[replies.length - 1] ?? ''
  out.push({
    enabled: r.enabled,
    run: r.run,
    injected: block !== null,
    blockBytes: block ? Buffer.byteLength(block, 'utf8') : 0,
    hasDoNotExplain: block ? /do not explain/i.test(block) : false,
    replyChars: reply.length,
    definesDocker: /docker\s*(?:是|是一个|是一种|is a|is an)/i.test(reply),
    explainsContainer: /docker.{0,40}(容器|container).{0,20}(工具|平台|引擎)/is.test(reply),
  })
}

const on = out.filter((r) => r.enabled === 'on')
const off = out.filter((r) => r.enabled === 'off')
const avg = (g, k) => Math.round(g.reduce((s, r) => s + r[k], 0) / g.length)
const count = (g, k) => g.filter((r) => r[k]).length

console.log('N on=' + on.length + ' off=' + off.length)
console.log('injected on=' + count(on, 'injected') + '/' + on.length + ' off=' + count(off, 'injected') + '/' + off.length)
console.log('avgBytes on=' + avg(on, 'blockBytes') + ' off=' + avg(off, 'blockBytes'))
console.log('avgReplyChars on=' + avg(on, 'replyChars') + ' off=' + avg(off, 'replyChars'))
console.log('definesDocker on=' + count(on, 'definesDocker') + '/' + on.length + ' off=' + count(off, 'definesDocker') + '/' + off.length)
console.log('explainsContainer on=' + count(on, 'explainsContainer') + '/' + on.length + ' off=' + count(off, 'explainsContainer') + '/' + off.length)
fs.writeFileSync('_ab_result.json', JSON.stringify(out, null, 2))
