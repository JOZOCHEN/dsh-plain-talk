// 并发 worker：子进程里对同一词库并发加一个词。
import fs from 'node:fs'
import { updateStore } from '../dsh/vocab-policy.js'

delete process.env.DSH_PROFILE_DIR
const [, , file, term] = process.argv
for (let attempt = 0; attempt < 5; attempt += 1) {
  try {
    updateStore(file, (store) => {
      store.decisions[term] = { policy: 'no-explain', confirmedBy: 'user', at: Date.now() }
      return store
    })
    process.exit(0)
  } catch (error) {
    if (attempt === 4) { console.error(String(error && error.message)); process.exit(1) }
    await new Promise((r) => setTimeout(r, 40 + Math.floor(Math.random() * 60)))
  }
}
