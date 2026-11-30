// Vocabulary helpers: what may count as a term, how to classify one, and how to
// read "research X" out of one user message.
//
// No file I/O lives here on purpose. dsh/vocab-policy.js is the only writer of
// the vocabulary file, so an observation can never turn itself into "the user
// already knows this word".

export const CATEGORIES = {
  common: '常识词汇',
  domain: '专业词汇',
  project: '项目 / 产品名',
  unclassified: '待归类',
}

// A term has to be short enough to sit inside a prompt line.
export const MAX_TERM_LEN = 48

// Observations are diagnostics, not knowledge. Keep a bounded sample.
export const MAX_OBSERVATIONS = 500

const FILE_EXT =
  /\.(?:py|js|mjs|cjs|ts|tsx|json|jsonl|md|ya?ml|toml|sh|ps1|bat|csv|tsv|txt|ipynb|log|html|css|tex|bib|pdf|zip|sql|db|pt|pth|ckpt|npy|npz|parquet|docx|xlsx|pptx)$/i
// Codes never become reader knowledge: explaining them is the plugin's job, so
// remembering one would hide the next unexplainable use.
const CODE_LIKE = /^[A-Za-z]{1,10}[-_.]?\d{1,6}[A-Za-z]?$|^\d{1,4}[A-Za-z]{1,6}$|^[0-9a-f]{7,40}$/i
const SESSION_LIKE = /^session[-_][0-9a-z-]{6,}$/i
const URL_LIKE = /^[a-z][a-z0-9+.-]*:\/\//i

export function isCodeLike(term) {
  return CODE_LIKE.test(String(term ?? '').trim())
}

/**
 * Could this string plausibly be a term the reader already holds?
 * File names, paths, URLs, commit hashes, session ids and experiment codes are
 * tasks artifacts, not vocabulary.
 */
export function isTermShaped(raw) {
  const text = String(raw ?? '').trim()
  if (!text || text.length > MAX_TERM_LEN) return false
  if (/\s/.test(text)) return false
  if (text.includes('/') || text.includes('\\')) return false
  if (FILE_EXT.test(text)) return false
  if (URL_LIKE.test(text)) return false
  if (SESSION_LIKE.test(text)) return false
  if (isCodeLike(text)) return false
  if (!/[\p{L}\p{N}]/u.test(text)) return false
  return true
}

/** Classify one term from its shape alone. Category is not knowledge level. */
export function classify(term, cwdName) {
  const text = String(term ?? '').trim()
  if (!text) return 'unclassified'
  if (cwdName && text === cwdName) return 'project'
  if (/^[A-Za-z0-9]+(?:_[A-Za-z0-9]+)+$/.test(text) && (text.match(/[A-Z]/g) ?? []).length >= 2) return 'project'
  if (/^[A-Z][A-Za-z0-9]+$/.test(text) && /[A-Z]/.test(text.slice(1))) return 'project'
  if ((text.match(/[\u4e00-\u9fff]/g) ?? []).length >= 2) return 'domain'
  if (/^[A-Z]{2,8}$/.test(text)) return 'domain'
  return 'unclassified'
}

/** Extract "research X" subjects from one user message. */
export function researchTargets(text) {
  const found = []
  const input = String(text ?? '')
  // A captured phrase may carry a code inside it ("调研 XR-77 这个实验"):
  // the code is the subject, not the surrounding words.
  const codePattern = /\b[A-Za-z]{1,10}[-_.]?\d{1,6}[A-Za-z]?\b/g
  const push = (phrase) => {
    const codes = phrase.match(codePattern) ?? []
    if (codes.length > 0) {
      for (const code of codes) if (code.length >= 2) found.push(code)
      return
    }
    if (phrase.length >= 2) found.push(phrase)
  }
  // One word, not the rest of the sentence: "调研 幂等性 是什么机制" asks about
  // 幂等性, and "是什么机制" is the question, not a term.
  const zh = /(?:调研|研究|调查|了解一下|了解下|查一下|查查|梳理一下|分析一下)\s*([^\s。！？；;,，、]{1,40})/g
  let m
  while ((m = zh.exec(input))) {
    const term = m[1].trim().replace(/^(?:一下|下)\s*/, '').replace(/[，,、\s]+$/, '')
    push(term)
  }
  const en = /\b(?:research|investigate|look into|study)\s+([A-Za-z0-9][A-Za-z0-9 ._/-]{1,40})/gi
  while ((m = en.exec(input))) {
    const term = m[1].trim().replace(/[.,;:\s]+$/, '')
    push(term)
  }
  return [...new Set(found)]
}
