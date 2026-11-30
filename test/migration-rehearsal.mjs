// 迁移演练：完全用合成数据，不读真实用户词库。
// 覆盖 v1/v2 -> v3 的去向：观察保留、确认只认显式来源、备份只做一次、幂等。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { readStore, readStoreStrict, updateStore } from '../dsh/vocab-policy.js'

let failed = 0
const check = (label, ok, detail) => {
  if (!ok) failed += 1
  console.log((ok ? 'ok   ' : 'FAIL ') + label + (detail === undefined ? '' : ' => ' + JSON.stringify(detail)))
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mig-'))

const v1 = {
  version: 1,
  terms: {
    Alpha: { count: 9, category: 'domain' },
    Beta: { count: 2, category: 'unclassified' },
    'path/to/file.js': { count: 1, category: 'unclassified' },
  },
}
const v1File = path.join(dir, 'v1.json')
fs.writeFileSync(v1File, JSON.stringify(v1, null, 2))

const readOnly = readStore(v1File)
check('v1 只读不写盘', fs.readFileSync(v1File, 'utf8').includes('"version": 1'))
check('v1 观察条数与 terms 一致', Object.keys(readOnly.observations).length === 3, Object.keys(readOnly.observations).length)
check('v1 不产生任何确认', Object.keys(readOnly.decisions).length === 0, Object.keys(readOnly.decisions).length)

updateStore(v1File, (s) => s)
const v1After = readStoreStrict(v1File)
check('v1 落盘后版本为 3', v1After.version === 3, v1After.version)
check('v1 落盘后确认仍为空', Object.keys(v1After.decisions).length === 0)
check('v1 迁移留下备份', fs.existsSync(v1File + '.bak-v1.json'))
const v1Bytes = fs.readFileSync(v1File)
updateStore(v1File, (s) => s)
check('v1 重复迁移幂等', fs.readFileSync(v1File).equals(v1Bytes))
const v1BackupBytes = fs.readFileSync(v1File + '.bak-v1.json')
updateStore(v1File, (s) => s)
check('v1 备份不被覆盖', fs.readFileSync(v1File + '.bak-v1.json').equals(v1BackupBytes))

const v2 = {
  version: 2,
  observations: {
    Docker: { count: 4, category: 'domain', source: 'passive-observation' },
    Redis: { count: 2, category: 'domain', source: 'passive-observation' },
  },
  decisions: {
    Kubernetes: { policy: 'no-explain', confirmedBy: 'user', decidedAt: '2024-01-01T00:00:00.000Z' },
    Guess: { policy: 'no-explain', decidedAt: '2024-01-01T00:00:00.000Z' },
  },
  pending: { old: { turn: 3, terms: ['Stale'] } },
  preferences: { project: 'no-explain' },
}
const v2File = path.join(dir, 'v2.json')
fs.writeFileSync(v2File, JSON.stringify(v2, null, 2))
updateStore(v2File, (s) => s)
const v2After = readStoreStrict(v2File)
check('v2 观察保留', Object.keys(v2After.observations).sort(), ['Docker', 'Redis'])
check('v2 显式确认保留', Object.keys(v2After.decisions).includes('Kubernetes'), true)
check('v2 无来源的确认被降级为观察', !Object.keys(v2After.decisions).includes('Guess'))
check('v2 偏好保留', v2After.preferences, { project: 'no-explain' })
check('v2 过期 pending 丢弃', v2After.pending, {})
check('v2 迁移留下备份', fs.existsSync(v2File + '.bak-v1.json'))

const v3File = path.join(dir, 'v3.json')
fs.writeFileSync(v3File, JSON.stringify({ version: 3, observations: {}, decisions: {}, pending: {}, preferences: {} }, null, 2))
updateStore(v3File, (s) => s)
check('当前版本不生成备份', !fs.existsSync(v3File + '.bak-v1.json'))

const brokenFile = path.join(dir, 'broken.json')
fs.writeFileSync(brokenFile, '{ not json')
let refused = false
try { updateStore(brokenFile, (s) => s) } catch { refused = true }
check('损坏文件拒绝写入', refused, true)
check('损坏文件字节未变', fs.readFileSync(brokenFile, 'utf8'), '{ not json')

const futureFile = path.join(dir, 'future.json')
fs.writeFileSync(futureFile, JSON.stringify({ version: 99, observations: {} }))
refused = false
try { updateStore(futureFile, (s) => s) } catch { refused = true }
check('版本过新拒绝写入', refused, true)
check('版本过新未被覆盖', JSON.parse(fs.readFileSync(futureFile, 'utf8')).version, 99)

fs.rmSync(dir, { recursive: true, force: true })
console.log(failed === 0 ? '迁移演练通过（合成数据）' : failed + ' 项失败')
process.exit(failed === 0 ? 0 : 1)
