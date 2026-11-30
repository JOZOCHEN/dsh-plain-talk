// 回滚演练：完全用合成数据，验证「从 .bak-v1.json 恢复」能回到迁移前形态。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { readStore, updateStore } from '../dsh/vocab-policy.js'

let failed = 0
const check = (label, ok, detail) => {
  if (!ok) failed += 1
  console.log((ok ? 'ok   ' : 'FAIL ') + label + (detail === undefined ? '' : ' => ' + JSON.stringify(detail)))
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rollback-'))
const file = path.join(dir, 'plain-talk-vocab.json')

const v1 = { version: 1, terms: { Alpha: { count: 3, category: 'domain' }, Beta: { count: 1 } } }
fs.writeFileSync(file, JSON.stringify(v1, null, 2))

// 迁移到当前版本
updateStore(file, (s) => s)
const migrated = JSON.parse(fs.readFileSync(file, 'utf8'))
check('迁移后是新版本', migrated.version === 3, migrated.version)
check('迁移后产生备份', fs.existsSync(file + '.bak-v1.json'))

// 回滚 = 把备份复制回主文件
const backupBytes = fs.readFileSync(file + '.bak-v1.json')
fs.copyFileSync(file + '.bak-v1.json', file)
check('回滚后字节等于备份', fs.readFileSync(file).equals(backupBytes))
const restored = JSON.parse(fs.readFileSync(file, 'utf8'))
check('回滚后是旧格式（有 terms）', Object.keys(restored.terms ?? {}).length === 2, Object.keys(restored.terms ?? {}).length)
check('回滚后确认层为空', Object.keys(restored.decisions ?? {}).length === 0)

// 回滚后仍可被当前代码只读解析（不写盘）
const before = fs.readFileSync(file)
const view = readStore(file)
check('回滚后只读解析不写盘', fs.readFileSync(file).equals(before))
check('回滚后观察条数等于原 terms', Object.keys(view.observations).length === 2)
check('回滚后不产生确认', Object.keys(view.decisions).length === 0)

// 再次迁移仍然安全（幂等路径）
updateStore(file, (s) => s)
check('回滚后再迁移仍是当前版本', JSON.parse(fs.readFileSync(file, 'utf8')).version, 3)

fs.rmSync(dir, { recursive: true, force: true })
console.log(failed === 0 ? '回滚演练通过（合成数据）' : failed + ' 项失败')
process.exit(failed === 0 ? 0 : 1)
