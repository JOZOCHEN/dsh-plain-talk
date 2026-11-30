// 发布前自检：插件契约、包内容、迁移可用。全部确定性，不读真实用户数据。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { readStore, STORE_VERSION, updateStore } from '../dsh/vocab-policy.js'

const results = []
const add = (label, ok, detail) => results.push({ label, ok, detail })

// 1. 真实宿主加载契约（缺一项插件就加载失败）
const idx = fs.readFileSync('dsh/index.js', 'utf8')
add('无对象式 Config 导出', !/export const Config/.test(idx))
add('两个提示段落都有有限 order', /name: 'plain-talk',\s*order: 55,/.test(idx) && /name: 'plain-talk:vocab',\s*order: 56,/.test(idx))
add('两个工具都声明 output', (idx.match(/output: \{/g) ?? []).length === 2)
add('声明 inject 服务', /export const inject = \['systemPrompt', 'tools'\]/.test(idx))

// 2. 迁移与回滚（隔离目录里跑）
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'release-'))
const v1 = path.join(dir, 'plain-talk-vocab.json')
fs.writeFileSync(v1, JSON.stringify({ version: 1, terms: { IRF6: { count: 3 }, Docker: { count: 2 } } }, null, 2))
const migrated = updateStore(v1, (s) => s)
add('v1 迁移后是当前版本', migrated.version === STORE_VERSION, String(migrated.version))
add('v1 词条全部转为观察', Object.keys(migrated.observations).length === 2, String(Object.keys(migrated.observations).length))
add('v1 迁移不生成确认', Object.keys(migrated.decisions).length === 0)
add('迁移留下备份', fs.existsSync(v1 + '.bak-v1.json'))
fs.copyFileSync(v1 + '.bak-v1.json', v1)
const rolled = readStore(v1)
add('回滚后可只读解析', Object.keys(rolled.observations).length === 2 && Object.keys(rolled.decisions).length === 0)
fs.rmSync(dir, { recursive: true, force: true })

// 3. 发布清单
const packJson = execFileSync('npm', ['pack', '--dry-run', '--json'], { encoding: 'utf8', shell: true })
const parsed = JSON.parse(packJson)
const files = (Array.isArray(parsed) ? parsed[0] : Object.values(parsed)[0]).files.map((f) => f.path)
const bad = files.filter((f) => /^(experiments|corpus|test|eval|reports)\//.test(f) || /\.bak|credentials|session/.test(f))
add('发布清单 ' + files.length + ' 个文件，无实验/测试/备份/凭据', bad.length === 0, bad.join(','))
add('发布清单包含入口与客户端', files.includes('dsh/index.js') && files.includes('lib/client.js'))

for (const r of results) console.log((r.ok ? 'ok   ' : 'FAIL ') + r.label + (r.detail ? ' [' + r.detail + ']' : ''))
const failed = results.filter((r) => !r.ok).length
console.log(failed === 0 ? 'release check passed' : failed + ' failed')
process.exit(failed === 0 ? 0 : 1)
