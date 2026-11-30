// 校验：词库文件不存在时，CLI status 不应把缺失当成损坏。
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'cli-status-'))
const env = { ...process.env, DSH_HOME: home }; delete env.DSH_PROFILE; delete env.DSH_PROFILE_DIR
delete env.DSH_PROFILE

const run = (args) => execFileSync(process.execPath, ['dsh/vocab-cli.js', ...args], { cwd: process.cwd(), env, encoding: 'utf8' })

let failed = 0
const expect = (label, actual, want) => {
  const ok = actual === want
  if (!ok) failed += 1
  process.stdout.write((ok ? 'ok   ' : 'FAIL ') + label + '\n')
}

const missing = JSON.parse(run(['status']))
expect('missing file: corrupt null', missing.corrupt, null)
expect('missing file: exists false', missing.exists, false)
expect('missing file: store version', missing.storeVersion, 3)

fs.writeFileSync(path.join(home, 'plain-talk-vocab.json'), '{ broken')
const broken = JSON.parse(run(['status']))
expect('broken file: corrupt reported', typeof broken.corrupt, 'string')

fs.rmSync(home, { recursive: true, force: true })
process.exit(failed === 0 ? 0 : 1)
