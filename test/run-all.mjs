// 统一测试入口：每个套件都在独立临时 DSH_HOME 下跑，真实 ~/.dsh 不会被读写。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'

const suites = [
  'test/selftest.mjs',
  'test/verdict-selftest.cjs',
  'dsh/vocab-selftest.mjs',
  'experiments/selftest.mjs',
  'experiments/examples-selftest.mjs',
  'test/regressions.mjs',
  'test/final-check.mjs',
  'test/cli-selftest.mjs',
  'test/migration-rehearsal.mjs',
  'test/rollback-rehearsal.mjs',
  'test/injection-check.mjs',
  'test/audit.mjs',
  'test/contract-check.mjs',
  'test/fetch-route-check.mjs',
  'test/release-check.mjs',
  'test/package-check.mjs',
  'test/cost-check.mjs',
  'test/authorization-check.mjs',
  'test/observation-leak-check.mjs',
]

const root = path.dirname(import.meta.dirname)
let failed = 0
for (const suite of suites) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'pt-suite-'))
  const env = { ...process.env, DSH_HOME: home }
  delete env.DSH_PROFILE
  delete env.DSH_PROFILE_DIR
  delete env.PLAIN_TALK_VOCAB
  const result = spawnSync(process.execPath, [path.join(root, suite)], { cwd: root, env, encoding: 'utf8' })
  const output = (result.stdout ?? '') + (result.stderr ?? '')
  const bad = output.split('\n').filter((line) => line.startsWith('FAIL'))
  const ok = result.status === 0 && bad.length === 0
  if (!ok) failed += 1
  console.log((ok ? 'ok   ' : 'FAIL ') + suite)
  if (!ok) {
    for (const line of bad.slice(0, 10)) console.log('       ' + line)
    if (!bad.length) console.log('       exit=' + String(result.status) + ' ' + output.trim().split('\n').slice(-3).join(' | '))
  }
  fs.rmSync(home, { recursive: true, force: true })
}

console.log(failed === 0 ? 'all suites passed' : failed + ' suite(s) failed')
process.exit(failed === 0 ? 0 : 1)
