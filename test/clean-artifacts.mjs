// 清理观察层里的任务产物（文件名/路径/会话号）。只动 observations，先备份。
import fs from 'node:fs'
import path from 'node:path'
import { isSafeTerm, updateStore } from '../dsh/vocab-policy.js'

const home = path.join(process.env.USERPROFILE, '.dsh')
const targets = [
  path.join(home, 'profiles', 'desktop', 'plain-talk-vocab.json'),
  path.join(home, 'plain-talk-vocab.json'),
].filter((p) => fs.existsSync(p))

for (const file of targets) {
  const before = JSON.parse(fs.readFileSync(file, 'utf8'))
  const decisions = Object.keys(before.decisions ?? {})
  if (decisions.length) {
    console.log(file.replace(home, '') + ': 有 ' + decisions.length + ' 条长期确认，跳过自动清理')
    continue
  }
  const junk = Object.keys(before.observations ?? {}).filter((t) => !isSafeTerm(t))
  if (!junk.length) {
    console.log(file.replace(home, '') + ': 无需清理')
    continue
  }
  fs.copyFileSync(file, file + '.bak-artifact-cleanup.json')
  updateStore(file, (store) => {
    for (const term of junk) delete store.observations[term]
    return store
  })
  const after = JSON.parse(fs.readFileSync(file, 'utf8'))
  console.log(file.replace(home, '')
    + ': 删除 ' + junk.length + ' 条任务产物，observations '
    + Object.keys(before.observations).length + ' -> ' + Object.keys(after.observations).length)
}
