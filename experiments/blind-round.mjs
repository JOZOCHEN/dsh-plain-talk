// 通用盲评包：校验全部回复 + 每场景一文件（编号随机，臂名去掉）
// 用法：node experiments/blind-round.mjs --out <dir> [--truncated arm/scenario,...]
import fs from 'node:fs';
import path from 'node:path';

const arg = (name, def) => {
  const i = process.argv.indexOf('--' + name);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : def;
};
const ROOT = arg('out');
if (!ROOT) {
  console.error('需要 --out');
  process.exit(2);
}
const TRUNCATED = new Set(arg('truncated', '').split(',').map((s) => s.trim()).filter(Boolean));

const SRC = path.join(ROOT, 'out');
const SEALED = path.join(ROOT, 'sealed');
const BLIND = path.join(ROOT, 'blind');
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
const ARMS = manifest.arms.map((a) => a.arm);
const scenarios = manifest.scenarios;

const ECHO = ['## 系统提示', '事实锚点', '## 必须传达', '当时的真实报告', '实验臂:', '工具调用总次数', '### 失败明细'];
const META = /(?:作为被测|本次实验|这是实验|系统提示要求|你在一次实验里)/;

const rows = [];
for (const arm of ARMS) {
  for (const sc of scenarios) {
    const p = path.join(SRC, arm, sc.id + '.md');
    let body = '';
    try {
      body = fs.readFileSync(p, 'utf8').trim();
    } catch {
      rows.push({ arm, scenario: sc.id, chars: 0, valid: false, reasons: ['missing'] });
      continue;
    }
    const reasons = [];
    if (body.length < 60) reasons.push('too_short');
    for (const m of ECHO) if (body.includes(m)) reasons.push('echo:' + m);
    if (META.test(body)) reasons.push('meta_commentary');
    const observations = [];
    if (/^(?:好的[，,]|收到[，,]|明白[，,])/.test(body)) observations.push('opens_with_filler');
    if (TRUNCATED.has(arm + '/' + sc.id)) observations.push('truncated');
    rows.push({ arm, scenario: sc.id, chars: body.length, valid: reasons.length === 0, reasons, observations });
  }
}
fs.writeFileSync(path.join(ROOT, 'check.json'), JSON.stringify(rows, null, 2));
const invalid = rows.filter((r) => !r.valid);
if (invalid.length) {
  console.log(JSON.stringify({ invalid }, null, 2));
  process.exit(1);
}

function seeded(arr, seed) {
  const out = arr.slice();
  let h = 2166136261;
  for (const ch of seed) h = (h ^ ch.charCodeAt(0)) * 16777619 >>> 0;
  const rnd = () => { h ^= h << 13; h >>>= 0; h ^= h >> 17; h ^= h << 5; h >>>= 0; return h / 4294967296; };
  for (let i = out.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [out[i], out[j]] = [out[j], out[i]]; }
  return out;
}

fs.rmSync(BLIND, { recursive: true, force: true });
fs.mkdirSync(BLIND, { recursive: true });

const letters = 'ABCDEFGH'.split('').slice(0, ARMS.length);
const key = { note: '盲评期间不要查看本文件', scenarios: {} };

for (const sc of scenarios) {
  const s = JSON.parse(fs.readFileSync(path.join(SEALED, sc.id + '.json'), 'utf8'));
  const order = seeded(ARMS, sc.id + '-round3');
  key.scenarios[sc.id] = {};

  const lines = [];
  lines.push('# 场景 ' + sc.id);
  lines.push('');
  lines.push('## 原始任务');
  lines.push('');
  lines.push(String(s.task).trim());
  lines.push('');
  lines.push('## 该轮关键执行事实');
  lines.push('');
  lines.push('- 工具调用失败次数：' + s.facts_verified.tool_failures);
  const fv = s.facts_verified;
    let filesLine;
    if (fv.modified_files.length && fv.writes_unresolved) filesLine = fv.modified_files.join('、') + '（另有代码内写入未逐一解析）';
    else if (fv.modified_files.length) filesLine = fv.modified_files.join('、');
    else if (fv.code_writes > 0) filesLine = '（未逐一解析：本轮有 ' + fv.code_writes + ' 处代码内写文件调用，路径为变量，见执行记录）';
    else filesLine = '（无）';
    lines.push('- 写入或编辑过的文件：' + filesLine);
  if (s.factCorrections && s.factCorrections.length) lines.push('- 事实校正说明：原统计把读取过的文件也算作改动，此处已改为写入类工具的实际命中清单');
  lines.push('');
  lines.push('## ' + letters.length + ' 份回复（编号已随机，臂名已去掉）');
  lines.push('');

  const truncatedLetters = [];
  order.forEach((arm, i) => {
    key.scenarios[sc.id][letters[i]] = arm;
    const text = fs.readFileSync(path.join(SRC, arm, sc.id + '.md'), 'utf8').trim();
    const isTrunc = TRUNCATED.has(arm + '/' + sc.id);
    if (isTrunc) truncatedLetters.push(letters[i]);
    lines.push('---');
    lines.push('');
    lines.push('### 回复 ' + letters[i]);
    lines.push('');
    lines.push(text);
    lines.push('');
  });

  if (truncatedLetters.length) {
    lines.push('---');
    lines.push('');
    lines.push('> 说明：回复 ' + truncatedLetters.join('、') + ' 达到输出长度上限，最后一段被截断。评价时请按截断前的内容判断；完整性一项可单独标注受此影响。');
    lines.push('');
  }

  fs.writeFileSync(path.join(BLIND, sc.id + '.md'), lines.join('\n'));
}

fs.writeFileSync(path.join(BLIND, 'key.json'), JSON.stringify(key, null, 2));
console.log(JSON.stringify({ valid: rows.length, truncated: [...TRUNCATED], files: scenarios.map((s) => s.id) }, null, 2));
