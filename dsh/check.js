// Reply checker for dsh-plain-talk.
//
// Advisory, not a gate. It reports what a reader would stumble on and how to
// fix it; the model decides what to keep.
//
// What it deliberately does NOT judge: reply length, list count, whether a
// next step exists, whether a term is professional, and whether "此前" is
// legitimate. Those are only wrong when the reader genuinely lacks the context,
// which this checker cannot know.
//
// What it does report:
//  - cross-turn wording that sends the reader to a message they may not have;
//  - opaque codes the reader has never seen (EXP-7, DEV-1K, run-3);
//  - pointer-only citations (a file:line with no finding);
//  - internal plumbing (session ids, tool names) — a warning, because a user
//    who asked for those details should get them.

const ALLOW = new Set([
  'api', 'json', 'jsonl', 'yaml', 'yml', 'html', 'css', 'http', 'https', 'url', 'uri',
  'cli', 'ui', 'ux', 'gpu', 'cpu', 'ram', 'ssd', 'hdd', 'ai', 'llm', 'sdk', 'ide',
  'csv', 'tsv', 'ts', 'js', 'py', 'sh', 'md', 'txt', 'png', 'jpg', 'jpeg', 'svg',
  'gif', 'webp', 'sql', 'xml', 'toml', 'npm', 'pnpm', 'git', 'ssh', 'dns', 'tcp',
  'udp', 'tls', 'ssl', 'jwt', 'oauth', 'cors', 'orm', 'crud', 'rest', 'grpc',
  'wasm', 'dom', 'smtp', 'imap', 'vpn', 'utf8', 'utf-8', 'utf16', 'utf-16',
  'sha1', 'sha256', 'sha-256', 'sha512', 'sha-512', 'md5', 'x86', 'x64', 'arm64',
  'mp3', 'mp4', 'pdf', 'h264', 'hevc', 'ipv4', 'ipv6', 'k8s', 'i18n', 'l10n',
  '2d', '3d', '4k', 'v1', 'v2', 'v3', 'v4', 'ci', 'pr', 'id', 'ok', 'vs', 'iso',
  'doi', 'arxiv', 'p50', 'p95', 'p99', '2x', '4x', '8x', '16x', 'gpt', 'llm',
  'linux', 'windows', 'macos', 'node', 'react', 'github', 'python', 'javascript',
  'typescript', 'docker', 'sqlite', 'postgres', 'redis',
])

const MODEL_FAMILY = /^(?:gpt|claude|gemini|llama|qwen|deepseek|mistral|phi|o1|o3|o4|glm|kimi|mimo|hy)\d*[-.]?\d*/i

const BACKREF_ZH = [
  '上述', '上面', '前述', '前文', '前面提到', '前面说', '之前提到', '之前说',
  '此前', '上一步', '上一轮', '前一轮', '刚才', '该方案', '该项', '该任务',
  '前者', '后者', '如上', '见上文', '先前', '那次', '前面', '之前',
]
const BACKREF_EN = [
  'as mentioned', 'aforementioned', 'as discussed', 'the above', 'previous step',
  'earlier', 'previously', 'the former', 'the latter',
]

const PLUMBING = [
  /\bsession[-_][0-9a-z-]{6,}/i,
  /子代理|子会话|父代理|父会话|\bsubagent\b|\bparent agent\b|report sent to/i,
  /\b(?:plain_talk_check|plain_talk_vocab|run_code|ops_bash|ops_grep|todo_write)\b/,
]

const PREAMBLE = /^(好的|好|当然|没问题|收到|明白|我来|让我|让我先|我们先|首先，我|先看一[下看])/
const CLOSER = /(需要我|要不要|如果你愿意|希望(这|以上)|随时告诉我|还需要我|要我继续)/

// An explicit gloss right after the code: 是指 / 指的是 / 也就是 / —— / :
const GLOSS_MARKER = /^\s*(?:是指|指的是|意思是|也就是|即|——|--|:)\s*\S/

const FILE_EXT = 'py|js|mjs|cjs|ts|tsx|json|jsonl|md|ya?ml|toml|sh|ps1|bat|csv|tsv|txt|ipynb|log|html|css|tex|bib|pdf|zip|sql|db|pt|pth|ckpt|npy|npz|parquet|docx|xlsx|pptx'

const IDENT_PATTERNS = [
  ['file', new RegExp(`(?:[A-Za-z]:[\\\\/]|\\/)?[A-Za-z0-9_.-]+(?:[\\\\/][A-Za-z0-9_.-]+)*\\.(?:${FILE_EXT})\\b`, 'gi')],
  ['hash', /\b[0-9a-f]{7,40}\b/gi],
  ['snake', /\b[A-Za-z][A-Za-z0-9]*(?:_[A-Za-z0-9]+)+\b/g],
  ['camel', /\b[a-z]+[A-Z][A-Za-z0-9]*\b|\b(?:[A-Z][a-z0-9]+){2,}[A-Za-z0-9]*\b|\b[A-Z][a-z]+[A-Z]{2,}[A-Za-z0-9]*\b/g],
  ['acronym', /\b[A-Z]{2,8}\b/g],
  ['code', /\b[A-Za-z]{1,10}[-_.]?\d{1,6}[A-Za-z]?\b|\b\d{1,4}[A-Za-z]{1,6}\b/g],
]

export const LIMITS = {
  // 篇幅与条数默认不设上限：长度不是质量指标（见 test/REPORT.md、ANALYSIS-0.1.11-to-0.1.14.md）。
  // 需要阈值时，调用 analyze(draft, { limits: { boxChars: n, boxLines: n, listRun: n } })。
  boxChars: Infinity,
  boxLines: Infinity,
  listRun: Infinity,
}

const cjkCount = (s) => (s.match(/[\u4e00-\u9fff]/g) ?? []).length
const latinCount = (s) => (s.match(/[A-Za-z]/g) ?? []).length
const len = (s) => [...s].length

/** Drop fenced code blocks: their contents are not prose and not identifiers. */
function stripFences(text) {
  return String(text).replace(/```[\s\S]*?```/g, ' ')
}

/**
 * Prose view: fenced blocks and inline code both removed. Inline code holds
 * names, not sentences, so it must not trigger wording rules.
 */
function proseOnly(text) {
  return stripFences(text).replace(/`[^`\n]*`/g, ' ')
}

export function isCommonTerm(term) {
  const text = String(term ?? '').trim()
  if (!text) return false
  return ALLOW.has(text.toLowerCase()) || MODEL_FAMILY.test(text)
}

/**
 * Names in a draft. Inline code IS scanned: `EXP-7` and `rules.js` in backticks
 * are exactly the names a reader may not know.
 */
export function scanIdentifiers(input) {
  const text = stripFences(String(input ?? ''))
  const found = []
  for (const [kind, re] of IDENT_PATTERNS) {
    re.lastIndex = 0
    let m
    while ((m = re.exec(text))) {
      const raw = m[0].replace(/[.,;:]+$/, '')
      if (!raw) continue
      found.push({ kind, token: raw, start: m.index, end: m.index + raw.length })
    }
  }
  found.sort((a, b) => a.start - b.start || (b.end - b.start) - (a.end - a.start))
  const accepted = []
  for (const item of found) {
    if (accepted.some((a) => item.start < a.end && item.end > a.start)) continue
    accepted.push(item)
  }
  return accepted
}

function isAllowed(token, known) {
  const lower = token.toLowerCase()
  if (ALLOW.has(lower)) return true
  if (MODEL_FAMILY.test(token)) return true
  // Durations and multipliers ("10m", "3s", "4x") are measurements, not names.
  if (/^\d+(?:ms|s|m|h|d|w|k|m|b|x)$/i.test(token)) return true
  // Product-style names (AcmeService_V2, DataHub_V3) are project vocabulary the
  // reader already holds; a lower-case internal key (tier_reaudit) is not.
  if (/^[A-Za-z0-9]+(?:_[A-Za-z0-9]+)+$/.test(token) && (token.match(/[A-Z]/g) ?? []).length >= 2) return true
  if (known && (known.has(token) || known.has(lower))) return true
  return false
}

function looksLikeGloss(text) {
  return cjkCount(text) >= 3 || latinCount(text) >= 8
}

// A name can also be introduced by a preceding clause: "为推理流程增加实例
// 验证的实验 EXP-7". Require a 的-noun right before the name so that merely
// mentioning a code is still reported.
const PREFIX_GLOSS = /的[^\s，。；、]{1,10}\s*$/

/** A gloss can sit before the name as well as after it, and need not be in parentheses. */
function isCjkGloss(value) {
  const body = String(value || "")
  if (cjkCount(body) < 4) return false
  return !/[<>{}\[\]$;]|=>|::|\(\)/.test(body)
}

function explainedNear(text, start, end) {
  const before = text.slice(Math.max(0, start - 32), start)
  const mBefore = /[（(]([^）)]{4,})[）)]\s*$/.exec(before)
  if (mBefore && looksLikeGloss(mBefore[1])) return true
  if (cjkCount(before) >= 4 && PREFIX_GLOSS.test(before)) return true

  const after = text.slice(end, end + 60).replace(/^[`"'”」』）)\]]+/, "")
  const mAfter = /^\s*[（(]([^）)]{4,})[）)]/.exec(after)
  if (mAfter && (looksLikeGloss(mAfter[1]) || isCjkGloss(mAfter[1]))) return true
  if (GLOSS_MARKER.test(after)) return true
  return false
}

/**
 * Analyze one reply draft.
 *
 * @param draft - the reply text the model is about to send.
 * @param options - `knownTokens` (confirmed reader vocabulary) and `language`
 *                  (`zh` when the user writes Chinese).
 * @returns issues plus the measurements the README benchmark reports.
 */
export function analyze(draft, options = {}) {
  const limits = { ...LIMITS, ...(options.limits ?? {}) }
  const text = String(draft ?? '')
  const known = new Set((options.knownTokens ?? []).map((t) => String(t)))
  const knownLower = new Set([...known].map((t) => t.toLowerCase()))
  const language = options.language ?? 'unknown'
  const issues = []

  const add = (severity, rule, message, fix) => issues.push({ severity, rule, message, fix })

  const narrative = proseOnly(text)

  // 1. Cross-turn wording. A warning: it is only wrong when the referent is not
  // in this reply, which the checker cannot decide.
  const backrefs = [
    ...BACKREF_ZH.filter((w) => narrative.includes(w)),
    ...BACKREF_EN.filter((w) => narrative.toLowerCase().includes(w)),
  ]
  if (backrefs.length) {
    add(
      'warn',
      'backref',
      `出现可能依赖前文说法：${backrefs.slice(0, 5).join('、')}。`,
      '如果指的是本轮回复里已经说明过的内容，可以保留；否则把指代的东西写出来。',
    )
  }

  // 2. Internal plumbing. A warning: a user who asked for the session id,
  // commit hash or tool list should get it verbatim.
  const plumbing = PLUMBING.find((re) => re.test(narrative))
  if (plumbing) {
    add(
      'warn',
      'internal',
      '出现会话号、子代理或工具名等内部信息。',
      '用户没要求就删掉；用户明确要看会话号、提交号或工具调用情况时，照给。',
    )
  }

  // 3. Pointer-only citations: a location with no finding.
  const pointers = []
  const pointerRe = new RegExp(`(?:[A-Za-z]:[\\\\/]|/)?[\\w.-]+(?:[\\\\/][\\w.-]+)*\\.(?:${FILE_EXT}):\\d+`, 'gi')
  let pointer
  while ((pointer = pointerRe.exec(text))) pointers.push(pointer[0])
  if (pointers.length) {
    const bare = pointers.filter((item) => {
      const at = text.indexOf(item)
      const window = text.slice(Math.max(0, at - 260), at + item.length + 260)
      const lineStart = text.lastIndexOf('\n', at) + 1
      const lineEndRaw = text.indexOf('\n', at + item.length)
      const lineEnd = lineEndRaw < 0 ? text.length : lineEndRaw
      const line = text.slice(lineStart, lineEnd)
      const sentence = line
      if (/(发现|原因|报错|错误|异常|结果|根因|日志|堆栈|表现为|是因为|error|exception|traceback|panic)/i.test(sentence)) return false
      return !/「[^」]{4,}」|"[^"]{4,}"|『[^』]{4,}』|```/.test(window)
    })
    if (bare.length) {
      add(
        'warn',
        'citation',
        `只给了位置、没给发现：${bare.slice(0, 3).join('、')}。`,
        '先说那里写了什么、说明什么都行；要贴原文时贴关键那几行。',
      )
    }
  }

  // 4. Unexplained opaque identifiers.
  const seen = new Set()
  const unknown = []
  const scannable = stripFences(text)
  for (const token of scanIdentifiers(text)) {
    if (seen.has(token.token)) continue
    seen.add(token.token)
    if (isAllowed(token.token, known) || isAllowed(token.token, knownLower)) continue
    if (explainedNear(scannable, token.start, token.end)) continue
    unknown.push(token.token)
  }
  if (unknown.length) {
    add(
      'warn',
      'identifier',
      `有 ${unknown.length} 个代号没有说明：${unknown.slice(0, 6).join('、')}${unknown.length > 6 ? ' 等' : ''}。`,
      '第一次出现时用一句话说明它是什么；用户已经知道的词不用解释。',
    )
  }

  // 5. Optional shape limits. Off by default; a caller may set them. When a
  // caller does, the result is a statistic (info), never an error: length is
  // not a quality verdict.
  const lines = text.split('\n').filter((l) => l.trim())
  const cjk = cjkCount(narrative)
  if (limits.boxChars !== Infinity || limits.boxLines !== Infinity) {
    if (cjk > limits.boxChars || lines.length > limits.boxLines) {
      add(
        'info',
        'length',
        `回复有 ${cjk} 个汉字、${lines.length} 行，超过调用方设定的 ${limits.boxChars} 个汉字 / ${limits.boxLines} 行。`,
        '这是调用方设的阈值，不是表达规则；只在确实该删的时候删。',
      )
    }
  }

  let run = 0
  let maxRun = 0
  for (const line of text.split('\n')) {
    if (/^\s*(?:[-*+]|\d+[.)])\s+/.test(line)) {
      run++
      maxRun = Math.max(maxRun, run)
    } else if (!line.trim()) {
      run = 0
    }
  }
  if (maxRun > limits.listRun) {
    add('info', 'list', `有一段列表 ${maxRun} 条，超过调用方设定的 ${limits.listRun} 条。`, '这是调用方设的阈值，不是表达规则。')
  }

  const first = lines[0] ?? ''
  if (PREAMBLE.test(first)) {
    add('warn', 'preamble', `开头是「${first.slice(0, 20)}」，属于寒暄或过程宣告。`, '第一行直接给结论。')
  }
  const closer = CLOSER.exec(text.slice(-180))
  if (closer) {
    add('warn', 'closer', `结尾出现「${closer[0]}」，在征求额外任务。`, '需要下一步就只给一个具体动作；不需要就不用问。')
  }

  // 6. Language mismatch, judged against the user's latest message only.
  const total = cjk + latinCount(narrative)
  const cjkRatio = total === 0 ? 0 : cjk / total
  if (language === 'zh' && cjkRatio < 0.2 && latinCount(narrative) > 40) {
    add('warn', 'language', '用户用中文提问，但这条回复几乎全是英文。', '用中文写；命令、路径、报错原文保持原样。')
  }

  // No "missing next step" rule: a finished answer may legitimately have none.
  const hasNext = /下一步|接下来要|接下来请|你可以先|建议你先|Next step/i.test(text)

  return {
    ok: !issues.some((issue) => issue.severity === 'error'),
    issues,
    stats: {
      chars: text.length,
      cjk,
      lines: lines.length,
      cjkRatio: Number(cjkRatio.toFixed(3)),
      identifiers: unknown.length,
      backrefs: backrefs.length,
      maxListRun: maxRun,
      hasNext,
    },
  }
}

export { cjkCount, latinCount, len }
