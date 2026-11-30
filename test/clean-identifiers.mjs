// 清理观察层里的代码标识符（snake_case 等）。只动 observations，先备份。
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
  const junk = Object.keys(before.observations ?? {}).filter((t) => !isSafeTerm(t))
  if (!junk.length) {
    console.log(file.replace(home, '') + ': nothing to clean')
    continue
  }
  fs.copyFileSync(file, file + '.bak-identifier-cleanup.json')
  updateStore(file, (store) => {
    for (const term of junk) delete store.observations[term]
    return store
  })
  const after = JSON.parse(fs.readFileSync(file, 'utf8'))
  console.log(file.replace(home, '')
    + ': removed ' + junk.length + ', observations '
    + Object.keys(before.observations).length + ' -> ' + Object.keys(after.observations).length
    + ', decisions untouched=' + (Object.keys(after.decisions).length === decisions.length))
}
