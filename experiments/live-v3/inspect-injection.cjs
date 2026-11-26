const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { decompressAll } = require('../../corpus/zstd.cjs');

const root = path.join(process.env.USERPROFILE || process.env.HOME, '.dsh', 'sessions');
const session = process.argv[2];
const marker = process.argv[3] || '';
let found = null;
const walk = (d) => {
  if (found) return;
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    if (found) break;
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p);
    else if (e.name.endsWith('.zstd') && path.basename(d) === session) found = p;
  }
};
walk(root);
if (!found) throw new Error('session not found: ' + session);
const text = decompressAll(fs.readFileSync(found)).text;
const lines = text.split(/\r?\n/).filter(Boolean);
const hits = [];
for (let i = 0; i < lines.length; i += 1) {
  if (!lines[i].includes(marker)) continue;
  try {
    const e = JSON.parse(lines[i]);
    hits.push({ line: i + 1, type: e.type, keys: Object.keys(e), dataKeys: Object.keys(e.data || {}), snippet: lines[i].slice(Math.max(0, lines[i].indexOf(marker) - 160), lines[i].indexOf(marker) + 500) });
  } catch {
    hits.push({ line: i + 1, raw: true, snippet: lines[i].slice(0, 500) });
  }
}
console.log(JSON.stringify({ session, marker, hits }, null, 2));
