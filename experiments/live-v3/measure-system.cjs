const fs = require('node:fs');
const path = require('node:path');
const { decompressAll } = require('../../corpus/zstd.cjs');
const { RULES } = require('../../dsh/rules.js');
const { ARMS } = require('../../dsh/styles.js');

const session = process.argv[2];
const arm = process.argv[3];
const root = path.join(process.env.USERPROFILE || process.env.HOME, '.dsh', 'sessions');
let file = null;
const walk = (d) => {
  if (file) return;
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    if (file) break;
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p);
    else if (e.name.endsWith('.zstd') && path.basename(d) === session) file = p;
  }
};
walk(root);
if (!file) throw new Error('session not found');
const text = decompressAll(fs.readFileSync(file)).text;
const systemLine = text.split(/\r?\n/).map((l) => { try { return JSON.parse(l); } catch { return null; } }).find((e) => e && e.type === 'system/message');
const msg = systemLine.data.message;
const content = typeof msg.content === 'string' ? msg.content : msg.content.map((x) => typeof x === 'string' ? x : x.text || '').join('\n');
const vocabAt = content.indexOf('词汇清单：');
const vocabEnd = content.indexOf('\n\n## ', vocabAt);
const vocabText = vocabAt >= 0 ? content.slice(vocabAt, vocabEnd >= 0 ? vocabEnd : content.length) : '';
const expected = arm === 'v6-rules' ? RULES : ARMS[arm];
const out = {
  session,
  arm,
  systemChars: content.length,
  expectedPromptChars: expected.length,
  expectedPromptPresent: content.includes(expected),
  vocabMarkerPresent: vocabAt >= 0,
  vocabChars: vocabText.length,
  vocabHead: vocabText.slice(0, 220),
  promptOffset: content.indexOf(arm === 'v6-rules' ? '说人话（回复优化）' : '## 示例（学它怎么转换'),
};
console.log(JSON.stringify(out, null, 2));
