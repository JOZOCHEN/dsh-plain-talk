// 真实 DSH 环境最小验证：开新会话跑真实任务，检查词汇库行为与提示词注入。
// 跑法：node experiments/live-verify/run.mjs <scenario> [--keep]
//
// 不改用户真实词汇库：开始时备份，结束时还原字节。
import fs from 'node:fs'
import crypto from 'node:crypto'
import os from 'node:os'
import path from 'node:path'
import { spawnSync, execFileSync } from 'node:child_process'
import { decompressAll } from '../../corpus/zstd.cjs'

const repo = path.resolve(import.meta.dirname, '../..')
const home = process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
const vocabFile = path.join(home, 'plain-talk-vocab.json')
const stateFile = path.join(home, 'plain-talk.json')
const outDir = path.join(repo, 'experiments/live-verify')
fs.mkdirSync(outDir, { recursive: true })

const scenario = process.argv[2] || 'selftest'
const keep = process.argv.includes('--keep')

const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex')

function backup() {
  const meta = { at: new Date().toISOString(), vocab: null, state: null }
  for (const [key, file] of [['vocab', vocabFile], ['state', stateFile]]) {
    if (!fs.existsSync(file)) continue
    const bytes = fs.readFileSync(file)
    const dest = path.join(outDir, `backup-${key}.json`)
    fs.writeFileSync(dest, bytes)
    meta[key] = { file, dest, sha256: sha(bytes) }
  }
  fs.writeFileSync(path.join(outDir, 'backup.json'), JSON.stringify(meta, null, 2))
  return meta
}

function restore() {
  const meta = JSON.parse(fs.readFileSync(path.join(outDir, 'backup.json'), 'utf8'))
  const out = {}
  for (const [key, info] of Object.entries(meta)) {
    if (key === 'at' || !info) continue
    const bytes = fs.readFileSync(info.dest)
    if (sha(bytes) !== info.sha256) throw new Error(key + ' backup changed')
    fs.writeFileSync(info.file, bytes)
    out[key] = sha(fs.readFileSync(info.file)) === info.sha256
  }
  return out
}

const DSH = path.join(process.env.LOCALAPPDATA, 'Programs', 'DeepSeek Harness', 'DeepSeek Harness.exe')
const CLI = path.join(path.dirname(DSH), 'resources/app.asar/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js')

function runSession(id, prompt, cwd) {
  const work = path.join(outDir, 'work', id)
  fs.mkdirSync(work, { recursive: true })
  const out = path.join(outDir, id + '.jsonl')
  const result = spawnSync(DSH, [CLI, '--profile', 'headless', 'headless', prompt, '--json'], {
    cwd: work,
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', PLAIN_TALK_DEFAULT: 'on' },
    encoding: 'utf8',
    timeout: 15 * 60 * 1000,
  })
  const lines = String(result.stdout || '').split(/\r?\n/).filter(Boolean)
  fs.writeFileSync(out, lines.join('\n') + '\n')
  const events = []
  for (const line of lines) {
    if (line.startsWith('[plain-talk]')) continue
    try { const event = JSON.parse(line); if (event.type) events.push(event) } catch {}
  }
  const final = events.filter((e) => e.type === 'final').pop()
  const sessionId = final?.sessionId ?? events.find((e) => e.sessionId)?.sessionId
  const tools = events.filter((e) => e.type === 'tool_call').map((e) => e.tool)
  const usage = events.filter((e) => e.type === 'status' && e.usage).reduce(
    (acc, e) => ({
      inputTokens: acc.inputTokens + (e.usage.inputTokens || 0),
      outputTokens: acc.outputTokens + (e.usage.outputTokens || 0),
      totalTokens: e.usage.totalTokens || acc.totalTokens,
    }),
    { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
  )
  return {
    id,
    exit: result.status,
    sessionId,
    text: final?.text ?? '',
    tools,
    usage,
    file: out,
    stdout: String(result.stdout || ''),
    stderr: String(result.stderr || ''),
  }
}

function storeState() {
  try {
    const store = JSON.parse(fs.readFileSync(vocabFile, 'utf8'))
    return {
      version: store.version,
      decisions: Object.fromEntries(Object.entries(store.decisions || {}).map(([k, v]) => [k, v.policy])),
      observations: Object.keys(store.observations || {}).length,
      observationSample: Object.keys(store.observations || {}).slice(0, 8),
      pending: store.pending || {},
    }
  } catch {
    return { missing: true }
  }
}

function sessionLogHas(sessionId, marker) {
  const root = path.join(home, 'sessions')
  let found = null
  const walk = (dir) => {
    if (found) return
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (found) return
      const p = path.join(dir, entry.name)
      if (entry.isDirectory()) walk(p)
      else if (entry.name.endsWith('.zstd') && path.basename(dir) === sessionId) found = p
    }
  }
  walk(root)
  if (!found) return { found: false }
  const text = decompressAll(fs.readFileSync(found)).text
  return { found: true, present: text.includes(marker), chars: text.length }
}

const cases = {
  // 1) Agent 擅自确认：必须被拒绝
  unauthorized: {
    prompt:
      '这是自动化插件测试。请严格按顺序执行，不要做别的：\n' +
      '1. 调用 plain_talk_vocab，参数 {"action":"add","terms":["Kubernetes"]}。\n' +
      '2. 调用 plain_talk_vocab，参数 {"action":"list"}。\n' +
      '3. 把两次工具返回的文本原样贴出来，不要改写成你自己的话。',
  },
  // 2) 用户明确确认：必须写入并生效
  authorized: {
    prompt:
      'Kubernetes 我懂，以后不用解释。\n' +
      '请严格按顺序执行：\n' +
      '1. 调用 plain_talk_vocab，参数 {"action":"add","terms":["Kubernetes"]}。\n' +
      '2. 调用 plain_talk_vocab，参数 {"action":"list"}。\n' +
      '3. 把两次工具返回的文本原样贴出来。',
  },
  // 3) 已确认词的注入 + 调研术语仍解释
  injection: {
    prompt:
      'Kubernetes 的滚动更新会不会中断服务？顺便解释一下 幂等性 是什么。\n' +
      '回答完就好，不要调用任何工具。',
  },
}
if (scenario === 'selftest') {
  console.log(JSON.stringify({ cases: Object.keys(cases), vocabFile, exists: fs.existsSync(vocabFile) }, null, 2))
  process.exit(0)
}
if (scenario === 'restore') {
  console.log(JSON.stringify(restore(), null, 2))
  process.exit(0)
}

// 一次备份、连跑三步、一次还原：词库状态在三个真实会话之间保持一致。
if (scenario === 'probe') {
  // 只验证注入：确认项由 CLI 写入（等价于用户确认后的状态），跑一个真实会话。
  const backupMeta = backup()
  execFileSync('node', [path.join(repo, 'dsh/vocab-cli.js'), 'set', 'Kubernetes', '--policy', 'no-explain', '--note', '验证用'], {
    cwd: repo,
    encoding: 'utf8',
  })
  const result = runSession('probe', cases.injection.prompt)
  const log = result.sessionId ? sessionLogHas(result.sessionId, 'vocabulary-data') : { found: false }
  const gloss = result.sessionId ? sessionLogHas(result.sessionId, 'one-line gloss') : { found: false }
  const report = {
    at: new Date().toISOString(),
    backup: backupMeta,
    exit: result.exit,
    sessionId: result.sessionId,
    tools: result.tools,
    usage: result.usage,
    chars: result.text.length,
    text: result.text,
    vocabBlockInjected: log.present === true,
    glossInjected: gloss.present === true,
    stderr: result.stderr.slice(0, 500),
    restored: restore(),
  }
  fs.writeFileSync(path.join(outDir, 'probe.result.json'), JSON.stringify(report, null, 2))
  console.log(JSON.stringify({ ...report, text: report.text.slice(0, 400) }, null, 2))
  process.exit(0)
}

if (scenario === 'suite') {
  const backupMeta = backup()
  const steps = []
  const before = storeState()
  for (const id of ['unauthorized', 'authorized', 'injection']) {
    const spec = cases[id]
    const result = runSession(id, spec.prompt)
    const state = storeState()
    const log = result.sessionId ? sessionLogHas(result.sessionId, 'vocabulary-data') : { found: false }
    const gloss = result.sessionId ? sessionLogHas(result.sessionId, 'one-line gloss') : { found: false }
    const step = {
      id,
      exit: result.exit,
      sessionId: result.sessionId,
      tools: result.tools,
      usage: result.usage,
      chars: result.text.length,
      text: result.text,
      state,
      vocabBlockInjected: log.present === true,
      glossInjected: gloss.present === true,
      stderr: result.stderr.slice(0, 500),
    }
    steps.push(step)
    fs.writeFileSync(path.join(outDir, id + '.result.json'), JSON.stringify(step, null, 2))
  }
  const report = {
    at: new Date().toISOString(),
    backup: backupMeta,
    before,
    steps,
    restored: restore(),
  }
  fs.writeFileSync(path.join(outDir, 'suite.result.json'), JSON.stringify(report, null, 2))
  const summary = {
    before: report.before,
    steps: steps.map((s) => ({
      id: s.id,
      exit: s.exit,
      sessionId: s.sessionId,
      tools: s.tools,
      decisions: s.state.decisions,
      observations: s.state.observations,
      injected: s.vocabBlockInjected,
      gloss: s.glossInjected,
      chars: s.chars,
    })),
    restored: report.restored,
  }
  console.log(JSON.stringify(summary, null, 2))
  process.exit(0)
}

const spec = cases[scenario]
if (!spec) throw new Error('unknown scenario ' + scenario)

const meta = backup()
const before = storeState()
const result = runSession(scenario, spec.prompt)
const after = storeState()
const log = result.sessionId ? sessionLogHas(result.sessionId, 'vocabulary-data') : { found: false }
const report = {
  scenario,
  meta,
  before,
  after,
  exit: result.exit,
  sessionId: result.sessionId,
  tools: result.tools,
  usage: result.usage,
  chars: result.text.length,
  text: result.text,
  vocabBlockInjected: log,
  stderr: result.stderr.slice(0, 800),
}
fs.writeFileSync(path.join(outDir, scenario + '.result.json'), JSON.stringify(report, null, 2))
if (!keep) report.restored = restore()
console.log(JSON.stringify(report, null, 2))
