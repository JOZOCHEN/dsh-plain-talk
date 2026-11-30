// dsh-plain-talk — host half.
//
// Four jobs:
//  - one persisted switch per Session (`$DSH_HOME/plain-talk.json`) that the
//    composer button flips over the loopback state route;
//  - one system-prompt section whose text appears only while that Session's
//    switch is on;
//  - one reader vocabulary (`$DSH_HOME/plain-talk-vocab.json`) shared by every
//    Session: observations never change wording, only explicit confirmations do;
//  - two optional tools: a reply self-check and vocabulary maintenance.
//
// Research requests are still two-phase, but the second phase is now an
// explanation, not a confirmation: "调研 X" marks X as needing a gloss for this
// Session, and the mark is cleared when the turn ends. It is never promoted to
// "the user knows X".
//
// The plugin writes no session events: switches and vocabulary are sidecar
// files, and the prompt sections are derived state.

import { readFileSync, mkdirSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { RULES } from './rules.js'
import { analyze } from './check.js'
import { CATEGORIES, researchTargets } from './vocab.js'
import { resolvePrompt } from './styles.js'
import {
  authorizePreference,
  authorizeUserConfirmation,
  clearPending,
  clearPreference,
  detectExplainRequest,
  isAutoLearnable,
  listDecisions,
  listPreferences,
  markPending,
  pendingFor,
  readStore,
  recordObservation,
  removeDecision,
  renderPromptBlock,
  resolveVocabPath,
  sanitizeTerm,
  selectTerms,
  setObservationCategory,
  setPolicy,
  setPreference,
  statusOf,
  updateStore,
} from './vocab-policy.js'

export const name = 'plain-talk'

// systemPrompt and tools are required; webServer is reached through ctx.inject
// so the plugin still mounts in profiles without the Web surface.
export const inject = ['systemPrompt', 'tools']

const SECTION_NAME = 'plain-talk'
// After the persona (0) and next to the other reply-style sections, before
// tool guidance (100+).
const SECTION_ORDER = 55

const ROUTE_STATE = '/plain-talk/state'
const MAX_BODY = 8 * 1024
const MAX_SESSIONS = 256
const MAX_RECENT_TEXTS = 4
const MAX_RECENT_TEXT_CHARS = 4000

/** New Sessions start off; one click turns the mode on and records that choice.
 *  PLAIN_TALK_DEFAULT=on makes unseen Sessions start on. */
const DEFAULT_ON = String(process.env.PLAIN_TALK_DEFAULT ?? 'off').toLowerCase() === 'on'

// Runtime notices the user did not write: never user language, never vocabulary.
const NOT_USER_TEXT = /^(?:Time sampled|Elapsed since|Current runtime context|Current working directory|<system-reminder>)/i

const TERM_TOKEN = /[\p{L}\p{N}][\p{L}\p{N}._+-]*/gu
const HAN = /[\u4e00-\u9fff]/u

function dshHome() {
  return process.env.DSH_HOME && process.env.DSH_HOME.length > 0
    ? process.env.DSH_HOME
    : join(homedir(), '.dsh')
}

function statePath() {
  return join(dshHome(), 'plain-talk.json')
}

function emptyState() {
  return { version: 1, sessions: {} }
}

function readState() {
  try {
    const parsed = JSON.parse(readFileSync(statePath(), 'utf8'))
    const raw = parsed && typeof parsed === 'object' && parsed.sessions && typeof parsed.sessions === 'object' ? parsed.sessions : {}
    const sessions = {}
    for (const [id, value] of Object.entries(raw)) {
      if (typeof id === 'string' && id.length > 0 && typeof value === 'boolean') sessions[id] = value
    }
    return { version: 1, sessions }
  } catch {
    // A missing, unreadable or malformed file reads as "no choices recorded";
    // DEFAULT_ON then applies, and a broken file can never lock the mode on.
    return emptyState()
  }
}

function sessionEnabled(state, sessionId) {
  if (typeof sessionId !== 'string' || sessionId.length === 0) return false
  if (Object.prototype.hasOwnProperty.call(state.sessions, sessionId)) return state.sessions[sessionId] === true
  return DEFAULT_ON
}

function persistJson(file, value) {
  mkdirSync(dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`
  writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
  renameSync(tmp, file)
}

function setSessionEnabled(state, sessionId, enabled) {
  if (typeof sessionId !== 'string' || sessionId.length === 0) throw new Error('sessionId is required')
  const sessions = { ...state.sessions }
  sessions[sessionId] = enabled === true
  while (Object.keys(sessions).length > MAX_SESSIONS) {
    const oldest = Object.keys(sessions)[0]
    if (oldest === undefined) break
    delete sessions[oldest]
  }
  return { version: 1, sessions }
}

function sessionIdOf(context) {
  const agent = context === undefined || context === null ? undefined : context.agent
  if (agent === undefined || agent === null) return undefined
  const direct = agent.session !== undefined && agent.session !== null ? agent.session.id : undefined
  if (typeof direct === 'string' && direct.length > 0) return direct
  if (typeof agent.id === 'string' && agent.id.length > 0) return agent.id
  return undefined
}

/** The Session's directory, when the runtime exposes it. */
function cwdOf(agent) {
  try {
    const session = agent && agent.session
    const header = session && session.header
    const value = (header && header.cwd) || (session && session.cwd) || (agent && agent.cwd)
    return typeof value === 'string' && value.length > 0 ? value : undefined
  } catch {
    return undefined
  }
}

function projectName(cwd) {
  if (typeof cwd !== 'string' || cwd.length === 0) return undefined
  const parts = cwd.split(/[\\/]/).filter(Boolean)
  const last = parts[parts.length - 1]
  return last && last.length >= 3 ? last : undefined
}

function textOf(message) {
  if (!message || !Array.isArray(message.content)) return ''
  return message.content.filter((b) => b && b.type === 'text' && typeof b.text === 'string').map((b) => b.text).join('\n')
}

/**
 * The user's own latest words, read from the committed session history.
 *
 * The prompt section is assembled before the step runs, so on the first step of
 * a fresh session the plugin's event listener may not have seen the message
 * yet. Reading the derived history avoids that gap; the in-memory copy stays as
 * a fallback for runtimes that do not expose it.
 */
function latestUserTextFromSession(agent) {
  try {
    const session = agent && agent.session
    if (!session) return ''
    const events = Array.isArray(session.log)
      ? session.log
      : Array.isArray(session.log?.events)
        ? session.log.events
        : Array.isArray(session.eventsSnapshot)
          ? session.eventsSnapshot
          : null
    if (!events) return ''
    for (let index = events.length - 1; index >= 0; index -= 1) {
      const event = events[index]
      if (!event || event.type !== 'user/message') continue
      const data = event.data || {}
      const source = data.source
      if (source && source.kind && source.kind !== 'user') continue
      const text = textOf(data)
      if (!text) continue
      if (NOT_USER_TEXT.test(text.trim())) continue
      return text
    }
  } catch {
    // Runtimes without a readable session fall back to the in-memory copy.
  }
  return ''
}

/**
 * Candidate observation terms in one user message.
 * Free Chinese prose is not tokenized into "terms": only ASCII-shaped tokens
 * count, plus whatever the research pattern already picked as a subject.
 */
function observationCandidates(text, research) {
  const targets = new Set(research)
  const out = []
  for (const match of String(text ?? '').matchAll(TERM_TOKEN)) {
    const raw = match[0].replace(/[._+-]+$/, '')
    if (raw.length < 2) continue
    if (!isAutoLearnable(raw)) continue
    if (HAN.test(raw) && !targets.has(raw)) continue
    out.push(raw)
    if (out.length >= 12) break
  }
  return [...new Set(out)]
}

function isLoopback(req) {
  const address = req && req.socket ? req.socket.remoteAddress : undefined
  if (typeof address !== 'string') return false
  return address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1'
}

async function readJson(req) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > MAX_BODY) return undefined
    chunks.push(chunk)
  }
  try {
    const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : undefined
  } catch {
    return undefined
  }
}

function sendJson(res, status, body) {
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(JSON.stringify(body))
}

const VALID_SESSION_ID = /^[A-Za-z0-9_.:-]{1,200}$/

export function apply(ctx) {
  let state = readState()
  const vocabFile = resolveVocabPath({ home: dshHome() })
  let store = readStore(vocabFile)

  // Per-Session memory. Never persisted, never sent anywhere.
  const recentText = new Map()
  const latestText = new Map()

  const rememberUserText = (sessionId, text) => {
    const value = String(text).slice(0, MAX_RECENT_TEXT_CHARS)
    const previous = recentText.get(sessionId) ?? []
    if (previous.length > 0 && previous[previous.length - 1] === value) return false
    latestText.set(sessionId, value)
    const list = [...previous, value]
    while (list.length > MAX_RECENT_TEXTS) list.shift()
    recentText.set(sessionId, list)
    while (recentText.size > MAX_SESSIONS) {
      const oldest = recentText.keys().next().value
      if (oldest === undefined) break
      recentText.delete(oldest)
      latestText.delete(oldest)
    }
    return true
  }

  /** Record one user-authored text: pending research marks, observations, nothing else. */
  const ingestUserText = (sessionId, text) => {
    if (!rememberUserText(sessionId, text)) return
    if (!sessionEnabled(state, sessionId)) return
    // A research subject may be an experiment code ("调研 EXP-23"): codes are
    // exactly what must be explained, so they may be pending even though they
    // are never learned as vocabulary.
    const research = researchTargets(text).map((term) => sanitizeTerm(term)).filter(Boolean)
    const pending = research.filter((term) => !pendingFor(store, sessionId).includes(term))
    const observed = observationCandidates(text, research)
    if (pending.length === 0 && observed.length === 0) return
    // Re-read at write time so another window's confirmation is not overwritten.
    store = updateStore(vocabFile, (fresh) => {
      for (const term of pending) markPending(fresh, sessionId, term)
      for (const term of observed) recordObservation(fresh, term, { session: sessionId })
      return fresh
    })
  }

  const userTextsFor = (sessionId) => recentText.get(String(sessionId)) ?? []

  // Terms the checker may treat as known: only explicit confirmations, plus the
  // current project name (the reader is working in it, not being explained it).
  const knownFor = (sessionId, agent) => {
    // Read the file: the CLI or another window may have edited it since startup.
    const current = readStore(vocabFile)
    const tokens = new Set(listDecisions(current, 'no-explain').map((decision) => decision.term))
    const project = projectName(cwdOf(agent))
    if (project) tokens.add(project)
    return [...tokens]
  }

  // 语言判断只看用户最近一条有效请求，不看历史累计比例。
  const languageFor = (sessionId) => {
    const text = latestText.get(String(sessionId))
    if (!text) return 'unknown'
    const zh = (text.match(/[\u4e00-\u9fff]/g) ?? []).length
    const latin = (text.match(/[A-Za-z]/g) ?? []).length
    if (zh + latin === 0) return 'unknown'
    return zh / (zh + latin) >= 0.3 ? 'zh' : 'en'
  }

  ctx.effect(() => ctx.on('session/event', (session, event) => {
    if (!event) return
    const sessionId = session?.id ?? session?.sessionId
    if (!sessionId) return
    const id = String(sessionId)

    // A finished turn means its gloss has been delivered: the pending mark
    // expires. It never becomes a confirmed "the user knows this".
    if (event.type === 'turn/end') {
      if (pendingFor(store, id).length > 0) {
        store = updateStore(vocabFile, (fresh) => {
          clearPending(fresh, id)
          return fresh
        })
      }
      return
    }

    // The prompt is assembled before the user message reaches the log, so the
    // inbox splice is the earliest point where this turn's words are readable.
    if (event.type === 'agent/inbox/spliced') {
      const inserted = Array.isArray(event.data?.inserted) ? event.data.inserted : []
      for (const message of inserted) {
        const source = message?.source
        if (source && source.kind !== 'user') continue
        const text = textOf(message)
        if (!text) continue
        if (NOT_USER_TEXT.test(text.trim())) continue
        ingestUserText(id, text)
      }
      return
    }

    if (event.type !== 'user/message') return
    // Only the human's own words count. Approval notices, runtime reminders and
    // time-sampled injects are not the user's language.
    const source = event.data?.source
    if (source && source.kind !== 'user') return
    const text = textOf(event.data)
    if (!text) return
    if (NOT_USER_TEXT.test(text.trim())) return

    ingestUserText(id, text)
  }))

  // Prompt section: empty string when the Session's switch is off.
  ctx.effect(() => ctx.systemPrompt.section({
    name: SECTION_NAME,
    order: SECTION_ORDER,
    text: (context) => {
      try {
        const sessionId = sessionIdOf(context)
        if (!sessionId) return ''
        return sessionEnabled(state, sessionId) ? resolvePrompt(process.env, RULES).text : ''
      } catch {
        return ''
      }
    },
  }))

  // Reader vocabulary: only this turn's relevant confirmed terms, as data.
  ctx.effect(() => ctx.systemPrompt.section({
    name: SECTION_NAME + ':vocab',
    order: SECTION_ORDER + 1,
    text: (context) => {
      try {
        const sessionId = sessionIdOf(context)
        if (!sessionId) return ''
        if (!sessionEnabled(state, sessionId)) return ''
        const id = String(sessionId)
        const texts = userTextsFor(id)
        const taskText = latestUserTextFromSession(context?.agent) || (texts.length ? texts[texts.length - 1] : '')
        const current = readStore(vocabFile)
        // 类别级偏好是全局设定，没有本轮任务文本时也要生效。
        if (!taskText && listPreferences(current).length === 0) return ''
        const overrides = taskText
          ? [...new Set([...detectExplainRequest(taskText), ...pendingFor(current, id)])]
          : []
        const selection = selectTerms(current, {
          taskText,
          recentTexts: texts.slice(-3),
          explainOverride: overrides,
        })
        return renderPromptBlock(selection)
      } catch {
        return ''
      }
    },
  }))

  // Loopback state route used by the composer button.
  ctx.inject(['webServer'], (scope) => {
    const server = scope.webServer
    if (!server || typeof server.register !== 'function') return
    scope.effect(() => server.register({
      kind: 'exact',
      path: ROUTE_STATE,
      handler: async (req, res) => {
        try {
          if (!isLoopback(req)) return sendJson(res, 403, { ok: false, error: 'loopback only' })
          const url = new URL(req.url ?? '/', 'http://127.0.0.1')
          if (req.method === 'GET') {
            const sessionId = url.searchParams.get('sessionId')
            if (!sessionId || !VALID_SESSION_ID.test(sessionId)) {
              return sendJson(res, 400, { ok: false, error: 'sessionId is required' })
            }
            return sendJson(res, 200, {
              ok: true,
              sessionId,
              enabled: sessionEnabled(state, sessionId),
              defaultOn: DEFAULT_ON,
            })
          }
          if (req.method === 'POST') {
            const body = await readJson(req)
            if (!body) return sendJson(res, 400, { ok: false, error: 'invalid JSON body' })
            const sessionId = typeof body.sessionId === 'string' ? body.sessionId : ''
            if (!VALID_SESSION_ID.test(sessionId)) {
              return sendJson(res, 400, { ok: false, error: 'sessionId is required' })
            }
            if (typeof body.enabled !== 'boolean') {
              return sendJson(res, 400, { ok: false, error: 'enabled must be a boolean' })
            }
            state = setSessionEnabled(state, sessionId, body.enabled)
            persistJson(statePath(), state)
            return sendJson(res, 200, { ok: true, sessionId, enabled: body.enabled, defaultOn: DEFAULT_ON })
          }
          return sendJson(res, 405, { ok: false, error: 'method not allowed' })
        } catch (error) {
          return sendJson(res, 500, { ok: false, error: error?.message ?? 'state route failed' })
        }
      },
    }))
  })

  // Optional self-check tool. Advisory: it never blocks sending.
  ctx.effect(() => ctx.tools.register({
    name: 'plain_talk_check',
    description:
      'Optional self-check of one reply draft. Reports what a reader would stumble on: ' +
      'cross-turn wording, internal identifiers, pointer-only citations and unexplained codes. ' +
      'It does not judge whether a reply is good, and length is never an issue. ' +
      'There is no obligation to call it, and no obligation to obey every suggestion. ' +
      'All user-facing strings are Chinese.',
    parameters: {
      type: 'object',
      properties: {
        draft: { type: 'string', description: 'The full reply text you are about to send.' },
      },
      required: ['draft'],
      additionalProperties: false,
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          ok: { type: 'boolean' },
          issues: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                severity: { type: 'string' },
                rule: { type: 'string' },
                message: { type: 'string' },
                fix: { type: 'string' },
              },
            },
          },
          stats: {
            type: 'object',
            properties: {
              chars: { type: 'number' },
              cjk: { type: 'number' },
              lines: { type: 'number' },
              cjkRatio: { type: 'number' },
              identifiers: { type: 'number' },
              backrefs: { type: 'number' },
              maxListRun: { type: 'number' },
              hasNext: { type: 'boolean' },
            },
          },
        },
      },
      render: (_args, value) => [{ type: 'text', text: renderCheck(value) }],
    },
    async execute(args, exec) {
      const draft = typeof args?.draft === 'string' ? args.draft : ''
      const sessionId = exec?.agent?.id ? String(exec.agent.id) : ''
      return analyze(draft, {
        knownTokens: knownFor(sessionId, exec?.agent),
        language: languageFor(sessionId),
      })
    },
  }))

  // Reader vocabulary maintenance.
  ctx.effect(() => ctx.tools.register({
    name: 'plain_talk_vocab',
    description:
      'Maintain what this reader already knows. Actions: list, status, add, explain, remove, classify. ' +
      'add marks terms as "the user confirmed they know it" and is refused unless the real user message said so. ' +
      'explain marks terms as "always give a short gloss". remove deletes one confirmation. ' +
      'Maintain what this reader already knows. Actions: list, status, add, explain, remove, classify, preference. ' +
      'add marks terms as "the user confirmed they know it" and is refused unless the real user message said so. ' +
      'explain marks terms as "always give a short gloss". remove deletes one confirmation. ' +
      'classify only changes a term category (common/domain/project/unclassified), which never suppresses an explanation. ' +
      'preference sets a whole category to "explain" or "no-explain" ("不要传 auto，用 preference 的 clear 分支"). ' +
      'All user-facing strings are Chinese.',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['list', 'status', 'add', 'explain', 'remove', 'classify', 'preference'] },
        terms: { type: 'array', items: { type: 'string' }, description: 'Terms for add/explain/remove.' },
        term: { type: 'string', description: 'One term for status/classify.' },
        category: { type: 'string', enum: Object.keys(CATEGORIES) },
        scope: { type: 'string', enum: ['decisions', 'observed'], description: 'list scope; defaults to decisions.' },
        policy: { type: 'string', enum: ['explain', 'no-explain', 'auto'], description: 'preference policy; auto clears it.' },
      },
      required: ['action'],
      additionalProperties: false,
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          ok: { type: 'boolean' },
          text: { type: 'string' },
        },
      },
      render: (_args, value) => [{ type: 'text', text: String(value?.text ?? '') }],
    },
    async execute(args, exec) {
      store = readStore(vocabFile)
      const action = String(args?.action ?? '')
      const sessionId = exec?.agent?.id ? String(exec.agent.id) : ''
      const terms = (Array.isArray(args?.terms) ? args.terms : []).map((term) => String(term).trim()).filter(Boolean)

      if (action === 'list') {
        store = readStore(vocabFile)
        const noExplain = listDecisions(store, 'no-explain').map((decision) => decision.term)
        const explain = listDecisions(store, 'explain').map((decision) => decision.term)
        const observations = Object.keys(store.observations || {})
        const pending = pendingFor(store, sessionId)
        const preferences = listPreferences(store)
        const show = (items) => (items.length > 12 ? items.slice(0, 12).join('、') + ' …' : items.join('、'))
        if (args?.scope === 'observed') {
          const top = Object.entries(store.observations || {})
            .sort((a, b) => (b[1].count || 0) - (a[1].count || 0))
            .map(([term]) => term)
          return {
            ok: true,
            text: top.length
              ? `观察到 ${top.length} 个词（只做统计，不影响解释）：${show(top)}`
              : '还没有观察到任何词。',
          }
        }
        const lines = [
          `已确认 ${noExplain.length + explain.length} 条（不用解释 ${noExplain.length} / 需要解释 ${explain.length}），观察记录 ${observations.length} 条（不影响措辞），本会话待解释 ${pending.length} 条。`,
        ]
        if (noExplain.length) lines.push(`不用解释：${show(noExplain)}`)
        if (explain.length) lines.push(`需要解释：${show(explain)}`)
        if (pending.length) lines.push(`本轮要解释：${show(pending)}`)
        if (preferences.length) {
          lines.push('类别偏好：' + preferences.map((p) => `${CATEGORIES[p.category]}=${p.policy === 'explain' ? '要解释' : '不用解释'}`).join('；'))
        }
        if (!noExplain.length && !explain.length) lines.push('还没有确认过的词；观察记录不会改变措辞。')
        return { ok: true, text: lines.join('\n') }
      }

      if (action === 'status') {
        const term = String(args?.term ?? '').trim()
        const info = statusOf(store, term)
        if (!info.safe) return { ok: false, text: `「${term}」不是可用词条（可能是文件名、路径、代号或会话号），不会进入词汇库。` }
        const policyText = info.policy === 'no-explain' ? '不用解释（用户确认过）' : info.policy === 'explain' ? '需要解释（用户要求）' : '未确认：按任务语境决定'
        const seen = info.observation ? `观察 ${info.observation.count} 次，类别「${CATEGORIES[info.observation.category] ?? '待归类'}」` : '没有观察记录'
        return { ok: true, text: `「${info.term}」：${policyText}；${seen}${info.pendingIn.length ? `；正在会话 ${info.pendingIn.length} 个中待解释` : ''}。` }
      }

      if (action === 'add' || action === 'explain') {
        if (terms.length === 0) return { ok: false, text: '没有要处理的词：给 terms 一个非空数组。' }
        const accepted = []
        const rejected = []
        for (const term of terms) {
          const safe = sanitizeTerm(term)
          if (!safe) {
            rejected.push(`${term}（文件名/路径/代号不入库）`)
            continue
          }
          if (action === 'add') {
            const texts = userTextsFor(sessionId)
            if (!authorizeUserConfirmation(texts, safe)) {
              rejected.push(`${safe}（用户没有明确说过「${safe} 我懂/不用解释」，不能由 Agent 代为确认）`)
              continue
            }
          }
          accepted.push(safe)
        }
        if (accepted.length) {
          const policy = action === 'add' ? 'no-explain' : 'explain'
          const note = action === 'add' ? '用户明确确认' : '用户要求解释'
          // Re-read at write time: a confirmation made in another window survives.
          store = updateStore(vocabFile, (fresh) => {
            for (const term of accepted) setPolicy(fresh, term, policy, note)
            return fresh
          })
        }
        const parts = []
        if (accepted.length) {
          parts.push(action === 'add' ? `已记为不用解释：${accepted.join('、')}` : `已记为需要解释：${accepted.join('、')}`)
        }
        if (rejected.length) parts.push(`未通过：${rejected.join('；')}`)
        if (!accepted.length && action === 'add') {
          parts.push('本轮直接解释这些词就行；用户明确说过以后不用解释时再记。')
        }
        return { ok: accepted.length > 0, text: parts.join('\n') }
      }

      if (action === 'remove') {
        if (terms.length === 0) return { ok: false, text: '没有要删除的词：给 terms 一个非空数组。' }
        const removed = []
        store = updateStore(vocabFile, (fresh) => {
          for (const term of terms) if (removeDecision(fresh, term)) removed.push(String(term).trim())
          return fresh
        })
        if (removed.length === 0) return { ok: true, text: '这些词本来就没有确认记录。' }
        return { ok: true, text: `已删除确认：${removed.join('、')}` }
      }

      if (action === 'classify') {
        const term = String(args?.term ?? '').trim()
        const category = String(args?.category ?? '')
        if (!term || !CATEGORIES[category]) {
          return { ok: false, text: `需要 term 和有效 category（${Object.keys(CATEGORIES).join(' / ')}）。` }
        }
        let applied = false
        store = updateStore(vocabFile, (fresh) => {
          applied = setObservationCategory(fresh, term, category)
          return fresh
        })
        if (!applied) return { ok: false, text: `「${term}」不是可用词条，没有归类。` }
        return { ok: true, text: `已把「${term}」归到「${CATEGORIES[category]}」。归类只影响整理，不影响是否解释。` }
      }

      if (action === 'preference') {
        const category = String(args?.category ?? '')
        const policy = String(args?.policy ?? '')
        if (!CATEGORIES[category]) {
          return { ok: false, text: `需要 category（${Object.keys(CATEGORIES).join(' / ')}）。` }
        }
        if (policy === 'auto') {
          let cleared = false
          store = updateStore(vocabFile, (fresh) => {
            cleared = clearPreference(fresh, category)
            return fresh
          })
          return { ok: true, text: cleared ? `已取消「${CATEGORIES[category]}」的类别偏好。` : `「${CATEGORIES[category]}」本来就没有类别偏好。` }
        }
        if (!['explain', 'no-explain'].includes(policy)) {
          return { ok: false, text: 'policy 只接受 explain / no-explain / auto（auto 表示取消）。' }
        }
        if (!authorizePreference(userTextsFor(sessionId), policy)) {
          return {
            ok: false,
            text: `用户没有说过「${CATEGORIES[category]}默认${policy === 'explain' ? '解释' : '不用解释'}」这类话，不能由 Agent 代为设定。这次按具体情况处理就好。`,
          }
        }
        store = updateStore(vocabFile, (fresh) => {
          setPreference(fresh, category, policy, '用户明确要求')
          return fresh
        })
        return {
          ok: true,
          text: `已设定：${CATEGORIES[category]}默认${policy === 'explain' ? '给一句解释' : '不用解释'}。它只影响这一类词，具体词上的确认仍然优先。`,
        }
      }

      return { ok: false, text: `未知 action「${action}」。用 list / status / add / explain / remove / classify / preference。` }
    },
  }))

  const decisions = Object.keys(store.decisions || {}).length
  const observations = Object.keys(store.observations || {}).length
  console.log(
    `[plain-talk] host active (default ${DEFAULT_ON ? 'on' : 'off'}; section ${SECTION_NAME}@${SECTION_ORDER}; ` +
      `vocab ${decisions} confirmed / ${observations} observed)`,
  )
}

function renderCheck(value) {
  const issues = Array.isArray(value?.issues) ? value.issues : []
  const stats = value?.stats ?? {}
  const label = { error: '必须改', warn: '建议改', info: '参考' }
  if (issues.length === 0) {
    return `说人话自检：没有发现明确问题。\n字数 ${stats.chars ?? 0}，行数 ${stats.lines ?? 0}，未解释代号 ${stats.identifiers ?? 0}，回指 ${stats.backrefs ?? 0}。`
  }
  const errors = issues.filter((issue) => issue.severity === 'error').length
  const warns = issues.filter((issue) => issue.severity === 'warn').length
  const infos = issues.length - errors - warns
  const header = [`说人话自检：${errors} 个必须改，${warns} 个建议改${infos ? `，${infos} 条参考` : ''}。`, '']
  const lines = header
  for (const issue of issues) {
    lines.push(`[${label[issue.severity] ?? '建议改'}] ${issue.message}`)
    if (issue.fix) lines.push(`  改法：${issue.fix}`)
  }
  return lines.join('\n')
}
