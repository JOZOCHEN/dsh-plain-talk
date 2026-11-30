// 插件入口：会话开关、事件记录、系统提示注入、术语库工具、浏览器状态路由。
import fs from 'node:fs'
import path from 'node:path'
import { analyze } from './check.js'
import { RULES } from './rules.js'
import { resolvePrompt } from './styles.js'
import {
  authorizeCategory,
  authorizeClassify,
  authorizeExplainPolicy,
  authorizeRevoke,
  authorizeUserConfirmation,
  clearPending,
  clearPolicy,
  detectExplainRequest,
  extractObservedTerms,
  findDecisionKey,
  getPending,
  isSafeTerm,
  readStore,
  recordObservations,
  renderPromptBlock,
  selectTerms,
  setCategoryPolicy,
  setPending,
  setPolicy,
  termKey,
  updateStore,
  vocabPath,
} from './vocab-policy.js'

export const name = 'plain-talk'

// systemPrompt / tools 是必需服务；webServer 通过 ctx.inject 动态获取，
// 没有 Web 表面的 profile 也能挂载。
export const inject = ['systemPrompt', 'tools']

const ROUTE_STATE = '/plain-talk/state'
const ALLOWED_CATEGORIES = ['common', 'domain', 'project', 'unclassified']
const ACTION_HINT = '支持的动作：list、status、add、explain、remove、classify、preference、context'

// 运行时注入的通知不是用户写的话，既不能当作用户语言，也不能进词汇统计。
const NOT_USER_TEXT = /^(?:Time sampled|Elapsed since|Current runtime context|Current working directory|Browser time zone|<system-reminder>)/i

// ---------- 会话状态文件 ----------

function profileDir() {
  const home = process.env.DSH_HOME ?? path.join(process.env.USERPROFILE ?? process.env.HOME ?? '.', '.dsh')
  const inside = (dir) => {
    if (!dir) return null
    const resolved = path.resolve(dir)
    return resolved === path.resolve(home) || resolved.startsWith(path.resolve(home) + path.sep) ? resolved : null
  }
  const injected = inside(process.env.DSH_PROFILE_DIR)
  if (injected) return injected
  const profile = process.env.DSH_PROFILE
  return profile ? path.join(home, 'profiles', profile) : null
}

function statePath() {
  const dir = profileDir()
  const home = process.env.DSH_HOME ?? path.join(process.env.USERPROFILE ?? process.env.HOME ?? '.', '.dsh')
  return dir ? path.join(dir, 'plain-talk.json') : path.join(home, 'plain-talk.json')
}

function legacyStatePath() {
  const home = process.env.DSH_HOME ?? path.join(process.env.USERPROFILE ?? process.env.HOME ?? '.', '.dsh')
  return path.join(home, 'plain-talk.json')
}

function readJson(file) {
  try {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'))
    if (data && typeof data === 'object' && data.sessions && typeof data.sessions === 'object') return data.sessions
  } catch { /* 缺失或损坏按空处理 */ }
  return null
}

function readState() {
  const own = readJson(statePath()) ?? {}
  const legacy = statePath() === legacyStatePath() ? null : readJson(legacyStatePath())
  return { version: 1, sessions: { ...(legacy ?? {}), ...own } }
}

function writeState(state) {
  const file = statePath()
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = file + '.' + process.pid + '.tmp'
  fs.writeFileSync(tmp, JSON.stringify({ version: 1, sessions: state.sessions ?? {} }, null, 2) + '\n')
  fs.renameSync(tmp, file)
}

export function apply(ctx, config = {}) {
  const defaultEnabled = process.env.PLAIN_TALK_DEFAULT
    ? process.env.PLAIN_TALK_DEFAULT !== 'off'
    : config.enabled === true
  const tokenBudget = Number(config.tokenBudget) > 0 ? Number(config.tokenBudget) : undefined

  const sessionEnabled = (sessionId) => {
    if (!sessionId) return defaultEnabled
    const entry = readState().sessions[sessionId]
    if (typeof entry === 'boolean') return entry
    return typeof entry?.enabled === 'boolean' ? entry.enabled : defaultEnabled
  }
  const setSessionEnabled = (sessionId, enabled) => {
    const state = readState()
    state.sessions[sessionId] = { enabled: Boolean(enabled), updatedAt: Date.now() }
    writeState(state)
    return Boolean(enabled)
  }

  // 每个会话的当前轮次上下文：只在本进程内，是授权判定的依据。
  const sessions = new Map()
  const sessionOf = (session) => {
    const id = session?.id ?? session?.sessionId ?? session?.agent?.id
    if (!id) return null
    let entry = sessions.get(id)
    if (!entry) {
      entry = { turn: 0, texts: [], request: '', pending: [] }
      sessions.set(id, entry)
    }
    return { id, entry }
  }

  // ---------- 系统提示注入 ----------

  // 回复风格本身：按试验分组选择文案，开关关闭时为空。
  ctx.systemPrompt.section({
    name: 'plain-talk',
    order: 55,
    text(agentCtx) {
      const agent = agentCtx?.agent ?? agentCtx
      const id = agent?.id ?? agent?.session?.id
      if (!id || !sessionEnabled(id)) return ''
      return resolvePrompt(process.env, RULES).text
    },
  })

  // 本轮相关术语：只在开关打开且有本轮请求时出现。
  ctx.systemPrompt.section({
    name: 'plain-talk:vocab',
    order: 56,
    text(agentCtx) {
      const agent = agentCtx?.agent ?? agentCtx
      const id = agent?.id ?? agent?.session?.id
      if (!id || !sessionEnabled(id)) return ''
      const entry = sessions.get(id)
      const taskText = entry?.request || lastUserRequestFromLog(agent?.session?.log)
      if (!taskText) return ''
      const store = readStore(vocabPath())
      const selection = selectTerms(store, {
        taskText,
        pending: entry?.pending?.length ? entry.pending : getPending(store, id),
        tokenBudget,
      })
      return renderPromptBlock(selection)
    },
  })

  ctx.effect(() => () => { /* 无外部资源需要释放 */ })

  // ---------- 会话事件 ----------

  ctx.on('session/event', (session, event) => {
    const found = sessionOf(session)
    if (!found) return
    const { id, entry } = found
    const data = event?.data ?? {}
    const enabled = sessionEnabled(id)
    switch (event?.type) {
      case 'agent/inbox/spliced':
      case 'user/message': {
        // 两种来源：spliced 带 inserted 数组，user/message 直接是消息体。
        const incoming = Array.isArray(data.inserted) ? data.inserted : [data]
        for (const message of incoming) {
          const kind = message?.source?.kind
          if (kind && kind !== 'user') continue
          if (message?.role && message.role !== 'user') continue
          const text = textOf(message)
          if (!text || NOT_USER_TEXT.test(text)) continue
          // 真实事件顺序是 splice 先于 turn/start：按“文本所属轮次”判断跨轮。
          if (entry.textsTurn !== undefined && entry.textsTurn !== entry.turn) {
            entry.texts = []
            entry.request = ''
            entry.pending = []
          }
          entry.textsTurn = entry.turn
          entry.texts.push(text)
          entry.request = text
          entry.pending = [...new Set([...detectExplainRequest(text), ...extractObservedTerms(text)])].filter(isSafeTerm)
          if (enabled) recordTurn(id, entry.turn, text)
        }
        break
      }
      case 'turn/start': {
        entry.turn = Number(data.turn) || entry.turn || 1
        break
      }
      case 'turn/end': {
        if (enabled) clearPendingFor(id)
        entry.texts = []
        entry.request = ''
        entry.pending = []
        break
      }
      default:
        break
    }
  })

  function clearPendingFor(sessionId) {
    updateStore(vocabPath(), (store) => {
      clearPending(store, sessionId)
      return store
    })
  }

  function recordTurn(sessionId, turn, text) {
    const observed = extractObservedTerms(text)
    const pending = detectExplainRequest(text).filter(isSafeTerm)
    updateStore(vocabPath(), (store) => {
      recordObservations(store, observed)
      setPending(store, sessionId, turn, pending)
      return store
    })
  }

  // ---------- 浏览器状态路由 ----------

  ctx.inject(['webServer'], (scope) => {
    const server = scope.webServer
    if (!server || typeof server.register !== 'function') return
    scope.effect(() => server.register({
      path: ROUTE_STATE,
      handler: async (req, res) => {
        const remote = req?.socket?.remoteAddress ?? ''
        const loopback = isLoopbackAddress(req?.socket?.remoteAddress)
        if (!loopback) return end(res, 403, { ok: false, error: 'loopback only' })
        if (req.method === 'GET') {
          const sessionId = readSessionId(req.url)
          if (!sessionId) return end(res, 400, { ok: false, error: 'sessionId is required' })
          return end(res, 200, { ok: true, sessionId, enabled: sessionEnabled(sessionId), defaultOn: defaultEnabled })
        }
        if (req.method === 'POST') {
          const body = await readBody(req)
          let payload
          try { payload = JSON.parse(body || '{}') } catch { return end(res, 400, { ok: false, error: 'invalid json' }) }
          const sessionId = payload?.sessionId ?? readSessionId(req.url)
          if (!sessionId) return end(res, 400, { ok: false, error: 'sessionId is required' })
          if (typeof payload?.enabled !== 'boolean') return end(res, 400, { ok: false, error: 'enabled must be a boolean' })
          return end(res, 200, { ok: true, sessionId, enabled: setSessionEnabled(sessionId, payload.enabled), defaultOn: defaultEnabled })
        }
        return end(res, 405, { ok: false, error: 'method not allowed' })
      },
    }))
  })

  // ---------- 工具 ----------

  ctx.effect(() => ctx.tools.register({
    name: 'plain_talk_check',
    description: RULES,
    parameters: {
      type: 'object',
      properties: {
        draft: { type: 'string', description: '即将发送的回复正文' },
      },
      required: ['draft'],
    },
    output: {
      schema: { type: 'object', additionalProperties: true },
      render: (_args, value) => [{ type: 'text', text: typeof value?.text === 'string' ? value.text : JSON.stringify(value) }],
    },
    async execute(args, toolCtx) {
      const id = toolCtx?.agent?.id ?? toolCtx?.agent?.session?.id
      const known = knownTokensFor(id)
      const result = analyze(args?.draft ?? '', { language: 'zh', knownTokens: known })
      return { ok: true, text: formatCheckResult(result), ...result }
    },
  }))

  ctx.effect(() => ctx.tools.register({
    name: 'plain_talk_vocab',
    description: '维护读者术语清单，并回答某个词当前是否免解释。'      + ' 当用户在本轮明确说"这个词我懂 / 不用解释 / 我了解"时，用 action=add 记下该词；'      + ' 当用户说"以后每次都解释 X"时，用 action=explain；'      + ' 用户问"这个词现在是什么状态"时用 action=status。'      + ' 用户没有明确表态时不要调用，本工具不会替你推断。'      + ACTION_HINT,
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['list', 'status', 'add', 'explain', 'remove', 'classify', 'preference', 'context'] },
        terms: { type: 'array', items: { type: 'string' }, description: '术语列表' },
        term: { type: 'string', description: '单个术语' },
        category: { type: 'string', description: '类别：project 等' },
        policy: { type: 'string', enum: ['explain', 'no-explain', 'auto'], description: '类别偏好' },
      },
      required: ['action'],
    },
    output: {
      schema: { type: 'object', additionalProperties: true },
      render: (_args, value) => [{ type: 'text', text: typeof value?.text === 'string' ? value.text : JSON.stringify(value) }],
    },
    async execute(args, toolCtx) {
      const id = toolCtx?.agent?.id ?? toolCtx?.agent?.session?.id ?? null
      const result = runVocabAction(id, args ?? {})
      return { ok: result.ok, text: result.text }
    },
  }))

  function knownTokensFor(sessionId) {
    const store = readStore(vocabPath())
    const known = Object.keys(store.decisions ?? {}).filter((term) => store.decisions[term]?.policy === 'no-explain')
    const pending = sessions.get(sessionId)?.pending ?? getPending(store, sessionId)
    for (const term of pending) {
      const key = termKey(term)
      for (let i = known.length - 1; i >= 0; i -= 1) if (termKey(known[i]) === key) known.splice(i, 1)
    }
    return known
  }

  function turnTexts(sessionId) {
    if (!sessionId) return []
    return sessions.get(sessionId)?.texts ?? []
  }

  function runVocabAction(sessionId, args) {
    const action = String(args.action ?? '')
    const list = [...(Array.isArray(args.terms) ? args.terms : []), ...(args.term ? [args.term] : [])]
      .map((term) => String(term ?? '').trim())
      .filter(Boolean)
    const texts = turnTexts(sessionId)
    const OK = (text) => ({ ok: true, text })
    const NO = (text) => ({ ok: false, text })

    if (action === 'list' || action === 'context') return OK(formatVocab(sessionId))
    if (action === 'status') {
      if (!list.length) return OK(formatVocab(sessionId))
      const store = readStore(vocabPath())
      return OK(list.map((term) => describeTerm(store, sessionId, term)).join('\n'))
    }
    if (action === 'preference') {
      const category = String(args.category ?? '')
      if (!['project', 'common'].includes(category)) {
        return NO('只能按项目名（project）设置类别偏好，不支持领域、细分领域这类分类：无法确定哪些词属于该类别。')
      }
      const policy = String(args.policy ?? '')
      if (!['explain', 'no-explain', 'auto'].includes(policy)) return NO('策略只能是 explain、no-explain 或 auto。')
      if (!authorizeCategory(texts, category)) {
        return NO('用户这一轮没有明确提出类别偏好：需要同一句里点名类别，并说明以后默认怎么处理或取消。')
      }
      updateStore(vocabPath(), (store) => {
        if (policy === 'auto') delete store.preferences[category]
        else store.preferences[category] = policy
        return store
      })
      return OK(policy === 'auto' ? '已取消 ' + category + ' 类别偏好。' : '已设置 ' + category + ' 类别偏好为 ' + policy + '。')
    }
    if (!list.length) return NO('需要提供术语。')

    if (action === 'add') {
      const unsafe = list.filter((term) => !isSafeTerm(term))
      if (unsafe.length) return NO('这些不像术语或疑似凭据，已拒绝：' + unsafe.join('、'))
      const denied = list.filter((term) => !authorizeUserConfirmation(texts, term))
      if (denied.length) {
        return NO('用户这一轮没有明确说已经知道：' + denied.join('、') + '。只提问、只在任务里使用、或出现在举例/引用里，都不算确认。')
      }
      updateStore(vocabPath(), (store) => {
        for (const term of list) setPolicy(store, term, 'no-explain')
        return store
      })
      return OK('已加入免解释清单：' + list.join('、'))
    }
    if (action === 'explain') {
      const denied = list.filter((term) => !authorizeExplainPolicy(texts, term))
      if (denied.length) return NO('用户这一轮没有要求长期解释：' + denied.join('、') + '。一次性的“解释一下”不改变长期偏好。')
      updateStore(vocabPath(), (store) => {
        for (const term of list) setPolicy(store, term, 'explain')
        return store
      })
      return OK('已标记为每次都要解释：' + list.join('、'))
    }
    if (action === 'remove') {
      const store = readStore(vocabPath())
      const missing = list.filter((term) => !findDecisionKey(store, term))
      if (missing.length) return NO('这些词本来就不在长期清单里：' + missing.join('、'))
      const denied = list.filter((term) => !authorizeRevoke(texts, term))
      if (denied.length) return NO('用户这一轮没有要求取消：' + denied.join('、'))
      updateStore(vocabPath(), (store2) => {
        for (const term of list) clearPolicy(store2, term)
        return store2
      })
      return OK('已取消长期设置：' + list.join('、'))
    }
    if (action === 'classify') {
      const category = String(args.category ?? '')
      if (!ALLOWED_CATEGORIES.includes(category)) return NO('类别只能是 common、domain、project 或 unclassified。')
      if (!authorizeClassify(texts)) return NO('用户这一轮没有给出归类说法。')
      updateStore(vocabPath(), (store) => {
        for (const term of list) setCategoryPolicy(store, term, category)
        return store
      })
      return OK('已归类为 ' + category + '：' + list.join('、'))
    }
    return NO('未知动作。' + ACTION_HINT)
  }

  function describeTerm(store, sessionId, term) {
    const key = findDecisionKey(store, term)
    const decision = key ? store.decisions[key] : null
    const pending = sessions.get(sessionId)?.pending ?? getPending(store, sessionId)
    const pendingKey = pending.find((item) => termKey(item) === termKey(term))
    const observation = Object.keys(store.observations ?? {}).find((item) => termKey(item) === termKey(term))
    const parts = []
    if (decision?.policy === 'no-explain') parts.push('历史：用户确认过免解释')
    if (decision?.policy === 'explain') parts.push('历史：用户要求每次都解释')
    if (!decision) parts.push('没有长期设置')
    if (pendingKey) parts.push('本轮用户提到了它，会要求解释一次，覆盖历史设置')
    if (observation) parts.push('观察到使用 ' + String(store.observations[observation]?.count ?? 1) + ' 次')
    return term + '：' + parts.join('；')
  }

  function formatVocab(sessionId) {
    const store = readStore(vocabPath())
    const explain = Object.keys(store.decisions ?? {}).filter((term) => store.decisions[term]?.policy === 'explain')
    const silent = Object.keys(store.decisions ?? {}).filter((term) => store.decisions[term]?.policy === 'no-explain')
    const pending = sessions.get(sessionId)?.pending ?? getPending(store, sessionId)
    const preferences = Object.entries(store.preferences ?? {}).map(([category, policy]) => category + '=' + policy)
    const lines = []
    lines.push('免解释（' + silent.length + '）：' + (silent.length ? silent.join('、') : '无'))
    lines.push('每次解释（' + explain.length + '）：' + (explain.length ? explain.join('、') : '无'))
    lines.push('本轮待解释：' + (pending.length ? pending.join('、') : '无'))
    lines.push('类别偏好：' + (preferences.length ? preferences.join('、') : '无'))
    lines.push('观察词数：' + Object.keys(store.observations ?? {}).length)
    return lines.join('\n')
  }

  return { sessionEnabled, setSessionEnabled }
}

// ---------- 小工具 ----------

function textOf(message) {
  const content = message?.content
  if (typeof content === 'string') return content.trim()
  if (Array.isArray(content)) return content.filter((part) => part?.type === 'text').map((part) => part.text).join(' ').trim()
  return ''
}

function lastUserRequestFromLog(log) {
  if (!Array.isArray(log)) return ''
  let from = 0
  for (let i = log.length - 1; i >= 0; i -= 1) if (log[i]?.type === 'turn/start') { from = i + 1; break }
  for (let i = log.length - 1; i >= from; i -= 1) {
    const event = log[i]
    if (event?.type !== 'user/message' && event?.type !== 'agent/inbox/spliced') continue
    const message = event.data ?? {}
    const kind = message.source?.kind
    if (kind && kind !== 'user') continue
    const text = textOf(message)
    if (text && !NOT_USER_TEXT.test(text)) return text
  }
  return ''
}

// 本机回环判定：空 socket（Unix socket / 内部调用）、IPv6 ::1、
// 127.0.0.0/8 整段、以及 IPv4 映射的十六进制写法（::ffff:7f00:1）。
function isLoopbackAddress(remote) {
  const raw = String(remote ?? '').trim().toLowerCase()
  if (!raw) return true
  if (raw === '::1' || raw === 'localhost') return true
  const mapped = raw.startsWith('::ffff:') ? raw.slice(7) : raw
  if (mapped.startsWith('127.')) return true
  // ::ffff:7f00:1 这类十六进制映射，前两段 7f00:xxxx 覆盖 127.0.0.0/16
  if (mapped.startsWith('7f00:')) return true
  return false
}

function readSessionId(url) {
  const query = String(url ?? '').split('?')[1] ?? ''
  for (const pair of query.split('&')) {
    const [key, value = ''] = pair.split('=')
    if (key !== 'sessionId') continue
    try { return decodeURIComponent(value) } catch { return value }
  }
  return ''
}

async function readBody(req) {
  const chunks = []
  if (req && typeof req[Symbol.asyncIterator] === 'function') {
    for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)))
    return Buffer.concat(chunks).toString('utf8')
  }
  if (req && typeof req.on === 'function') {
    await new Promise((resolve, reject) => {
      req.on('data', (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk))))
      req.on('end', resolve)
      req.on('error', reject)
    })
    return Buffer.concat(chunks).toString('utf8')
  }
  return ''
}

function end(res, status, payload) {
  if (res.statusCode !== undefined) res.statusCode = status
  if (typeof res.setHeader === 'function') res.setHeader('content-type', 'application/json; charset=utf-8')
  if (typeof res.end === 'function') res.end(JSON.stringify(payload))
}

function formatCheckResult(result) {
  const issues = result?.issues ?? []
  if (!issues.length) return '没有发现问题。'
  return issues.map((issue) => '- [' + issue.severity + '] ' + issue.rule + '：' + issue.message).join('\n')
}
