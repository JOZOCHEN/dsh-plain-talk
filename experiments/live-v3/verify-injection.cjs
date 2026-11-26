const fs = require('fs');
const path = require('path');
const { decompressAll } = require('../../corpus/zstd.cjs');

const root = path.join(process.env.USERPROFILE || process.env.HOME, '.dsh', 'sessions');
const session = process.argv[2];
const marker = process.argv[3] || '说人话（回复优化）';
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
if (!found) {
  console.log(JSON.stringify({ session, found: false }));
  process.exit(2);
}
const text = decompressAll(fs.readFileSync(found)).text;
console.log(JSON.stringify({ session, file: found, bytes: fs.statSync(found).size, marker, present: text.includes(marker), chars: text.length }, null, 2));
