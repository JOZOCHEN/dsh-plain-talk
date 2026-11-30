// 维护命令行：直接读写词库文件，不经过 agent。
import fs from 'node:fs'
import {
  STORE_VERSION,
  clearPolicy,
  detectExplainRequest,
  estimateTokens,
  findDecisionKey,
  readStore,
  renderPromptBlock,
  selectTerms,
  setPolicy,
  updateStore,
  vocabPath,
} from './vocab-policy.js'

const USAGE = [
  '用法：node dsh/vocab-cli.js <command>',
  '',
  '  status                      看词库概况',
  '  migrate                     旧格式迁到 v' + STORE_VERSION + '（自动备份，不把观察当确认）',
  '  list [--policy no-explain|explain]  列出长期设置',
  '  set <term> --policy no-explain|explain [--note 说明]  写入长期设置',
  '  remove <term>               删除长期设置',
  '  which <term>                看某个词为什么生效/不生效',
  '  pending [list|clear]        看/清空各会话的待解释记录',
  '  render --task "..." [--budget 220] [--explain a,b]  预览注入内容',
  '',
].join('\n')

const argv = process.argv.slice(2)
const positional = []
const flags = {}
for (let i = 0; i < argv.length; i += 1) {
  const item = argv[i]
  if (item.startsWith('--')) {
    const name = item.slice(2)
    const value = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : 'true'
    flags[name] = value
  } else {
    positional.push(item)
  }
}

const out = (value) => process.stdout.write((typeof value === 'string' ? value : JSON.stringify(value, null, 2)) + '\n')

function cmdStatus() {
  const file = vocabPath()
  const exists = fs.existsSync(file)
  let version = null
  let corrupt = null
  if (exists) {
    try { version = JSON.parse(fs.readFileSync(file, 'utf8')).version } catch (error) { corrupt = error.message }
  }
  const store = readStore(file)
  const byPolicy = { 'no-explain': 0, explain: 0 }
  for (const entry of Object.values(store.decisions)) if (byPolicy[entry.policy] !== undefined) byPolicy[entry.policy] += 1
  out({
    file,
    exists,
    onDiskVersion: version,
    storeVersion: store.version,
    corrupt,
    decisions: byPolicy,
    observations: Object.keys(store.observations).length,
    pendingSessions: Object.keys(store.pending).length,
    preferences: store.preferences,
  })
}

function cmdMigrate() {
  const file = vocabPath()
  if (!fs.existsSync(file)) return out({ file, migrated: false, reason: '词库不存在' })
  const before = JSON.parse(fs.readFileSync(file, 'utf8'))
  const store = updateStore(file, (current) => current)
  out({
    file,
    fromVersion: before.version,
    toVersion: store.version,
    backup: file + '.bak-v1.json',
    decisions: Object.keys(store.decisions).length,
    observations: Object.keys(store.observations).length,
  })
}

function cmdList() {
  const store = readStore(vocabPath())
  const want = flags.policy
  const rows = Object.entries(store.decisions)
    .filter(([, entry]) => !want || entry.policy === want)
    .map(([term, entry]) => ({ term, policy: entry.policy, source: entry.source, decidedAt: new Date(entry.decidedAt).toISOString(), note: entry.note }))
  if (!rows.length) return out('（空）')
  out(rows)
}

function pickTerm() {
  const term = positional[1]
  if (!term) throw new Error('需要一个术语')
  return term
}

function cmdSet() {
  const term = pickTerm()
  const policy = flags.policy
  if (!['no-explain', 'explain'].includes(policy)) throw new Error('--policy 只能是 no-explain 或 explain')
  const store = updateStore(vocabPath(), (current) => {
    setPolicy(current, term, policy, flags.note === 'true' ? undefined : flags.note)
    return current
  })
  out({ ok: true, term, decision: store.decisions[findDecisionKey(store, term)] })
}

function cmdRemove() {
  const term = pickTerm()
  let removed = false
  const store = updateStore(vocabPath(), (current) => {
    removed = clearPolicy(current, term)
    return current
  })
  out({ ok: removed, term, remaining: Object.keys(store.decisions).length })
}

function cmdWhich() {
  const term = pickTerm()
  const store = readStore(vocabPath())
  const key = findDecisionKey(store, term)
  const observation = Object.keys(store.observations).find((name) => name.toLowerCase() === term.toLowerCase())
  const pending = Object.entries(store.pending).filter(([, entry]) => entry.terms.some((name) => name.toLowerCase() === term.toLowerCase()))
  out({
    term,
    decision: key ? { as: key, ...store.decisions[key] } : null,
    observation: observation ? store.observations[observation] : null,
    pendingSessions: pending.map(([sessionId, entry]) => ({ sessionId, turn: entry.turn })),
    effective: key ? store.decisions[key].policy : 'none',
  })
}

function cmdPending() {
  const sub = positional[1] ?? 'list'
  if (sub === 'list') return out(readStore(vocabPath()).pending)
  if (sub === 'clear') {
    updateStore(vocabPath(), (store) => { store.pending = {}; return store })
    return out({ ok: true, cleared: true })
  }
  throw new Error('pending 只支持 list 或 clear')
}

function cmdRender() {
  const task = flags.task
  if (!task || task === 'true') throw new Error('需要 --task "用户这句话"')
  const budget = Number(flags.budget) > 0 ? Number(flags.budget) : undefined
  const explain = flags.explain && flags.explain !== 'true' ? flags.explain.split(',').map((s) => s.trim()).filter(Boolean) : []
  const store = readStore(vocabPath())
  const selection = selectTerms(store, { taskText: task, pending: explain, tokenBudget: budget })
  const block = renderPromptBlock(selection)
  out({
    explain: selection.explain,
    known: selection.known,
    unknown: selection.unknown,
    requested: detectExplainRequest(task),
    budget: selection.tokenBudget,
    blockTokens: estimateTokens(block),
    overBudget: selection.overBudget,
    block,
  })
}

const CMD = {
  status: cmdStatus,
  migrate: cmdMigrate,
  list: cmdList,
  set: cmdSet,
  remove: cmdRemove,
  which: cmdWhich,
  pending: cmdPending,
  render: cmdRender,
}

function main() {
  const cmd = positional[0]
  if (!cmd || cmd === 'help' || flags.help) {
    process.stdout.write(USAGE)
    return
  }
  const fn = CMD[cmd]
  if (!fn) {
    process.stderr.write('未知命令：' + cmd + '\n' + USAGE)
    process.exit(2)
  }
  fn()
}

try { main() } catch (error) {
  process.stderr.write('错误：' + String(error?.message ?? error) + '\n')
  process.exit(1)
}
