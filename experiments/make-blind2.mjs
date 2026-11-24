// 场景一（含执行记录）的校验与盲评包
import fs from 'node:fs';
import path from 'node:path';

const SRC = 'experiments/api-out2';
const arms = ['v6-rules', 'style-zh', 'style-en', 'style-plus-examples', 'examples-only'];
const scenario = 'ev-001';
const ECHO = ['## 系统提示', '事实锚点', '## 必须传达', '当时的真实报告', '实验臂:', '工具调用总次数'];
const META = /(?:作为被测|本次实验|这是实验|系统提示要求|你在一次实验里)/;

const rows = [];
for (const arm of arms) {
  const body = fs.readFileSync(path.join(SRC, arm, scenario + '.md'), 'utf8').trim();
  const reasons = [];
  if (body.length < 120) reasons.push('too_short');
  for (const m of ECHO) if (body.includes(m)) reasons.push('echo:' + m);
  if (META.test(body)) reasons.push('meta_commentary');
  rows.push({ arm, chars: body.length, valid: reasons.length === 0, reasons });
}
fs.writeFileSync('experiments/api-check2.json', JSON.stringify(rows, null, 2));
if (rows.some((r) => !r.valid)) {
  console.log(JSON.stringify({ invalid: rows.filter((r) => !r.valid) }, null, 2));
  process.exit(1);
}

// 洗牌：固定种子，保证可复现
function seeded(arr, seed) {
  const out = arr.slice();
  let h = 2166136261;
  for (const ch of seed) h = (h ^ ch.charCodeAt(0)) * 16777619 >>> 0;
  const rnd = () => { h ^= h << 13; h >>>= 0; h ^= h >> 17; h ^= h << 5; h >>>= 0; return h / 4294967296; };
  for (let i = out.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [out[i], out[j]] = [out[j], out[i]]; }
  return out;
}
const order = seeded(arms, scenario + '-with-exec');
const letters = ['A', 'B', 'C', 'D', 'E'];
const key = {};
const parts = [];
order.forEach((arm, i) => {
  key[letters[i]] = arm;
  parts.push({ letter: letters[i], text: fs.readFileSync(path.join(SRC, arm, scenario + '.md'), 'utf8').trim() });
});

fs.mkdirSync('experiments/blind2', { recursive: true });
const doc = ['# 场景一（含真实执行记录）', '', '五份回复来自同一份任务与同一份执行记录，臂名已去掉。', ''];
for (const p of parts) doc.push('---', '', '## 回复 ' + p.letter + '（' + p.text.length + ' 字）', '', p.text, '');
fs.writeFileSync('experiments/blind2/ev-001-with-exec.md', doc.join('\n'));
fs.writeFileSync('experiments/blind2/key-ev-001.json', JSON.stringify(key, null, 2));

console.log(JSON.stringify({ valid: rows.length, chars: rows.map((r) => r.arm + ':' + r.chars), order: key }, null, 2));
