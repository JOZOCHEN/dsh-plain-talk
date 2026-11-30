// 当前真实会话的注入证据：看最新 system 提示里有没有 vocabulary 段，内容是否干净。
import fs from 'node:fs'
import path from 'node:path'
import z from 'node:zlib'

const root = path.join(process.env.USERPROFILE, '.dsh', 'sessions')
const files = []
;(function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name)
    if (e.isDirectory()) walk(full)
    else if (e.name.endsWith('.zstd')) files.push(full)
  }
})(root)
files.sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)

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

const file = files[0]
const events = decode(file).split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l) } catch { return null } }).filter(Boolean)
const sys = events.filter((e) => e.type === 'system/message')
console.log('session:', path.basename(path.dirname(file)))
console.log('total events:', events.length, '| system/message:', sys.length)

let withRules = 0
let withVocab = 0
let lastVocab = null
for (const e of sys) {
  const t = textOf(e.data?.message)
  if (t.includes('说人话')) withRules += 1
  if (t.includes('<vocabulary-data')) {
    withVocab += 1
    lastVocab = t.slice(t.indexOf('<vocabulary-data'), t.indexOf('</vocabulary-data>') + 18)
  }
}
console.log('with rules section:', withRules)
console.log('with vocab section:', withVocab)
if (lastVocab) {
  console.log('--- last vocab block ---')
  console.log(lastVocab)
  const cjk = /[\u4e00-\u9fa5]/.test(lastVocab)
  console.log('contains CJK:', cjk)
} else {
  console.log('(no vocab block injected in this session)')
}
