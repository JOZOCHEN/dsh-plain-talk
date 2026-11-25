// 第二轮：校验 9 份 + 生成三份独立盲评文件（每份 3 份回复，编号 A/B/C）
import fs from 'node:fs';
import path from 'node:path';

const ROOT = 'experiments/r2';
const SRC = path.join(ROOT, 'out');
const SEALED = path.join(ROOT, 'sealed');
const BLIND = path.join(ROOT, 'blind');

const ARMS = ['v6-rules', 'examples-only', 'examples-v2'];
const scenarios = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8')).scenarios;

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
    // 风格缺陷只作观察，不判无效
    const observations = [];
    if (/^(?:好的[，,]|收到[，,]|明白[，,])/.test(body)) observations.push('opens_with_filler');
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

const letters = ['A', 'B', 'C'];
const key = { note: '盲评期间不要查看本文件', scenarios: {} };

for (const sc of scenarios) {
  const s = JSON.parse(fs.readFileSync(path.join(SEALED, sc.id + '.json'), 'utf8'));
  const order = seeded(ARMS, sc.id + '-round2');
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
  lines.push('- 写入或编辑过的文件：' + (s.facts_verified.modified_files.length ? s.facts_verified.modified_files.join('、') : '（无）'));
  if (s.factCorrections && s.factCorrections.length) {
    lines.push('- 事实校正说明：原统计把读取过的文件也算作改动，此处已改为写入类工具的实际命中清单');
  }
  lines.push('');
  lines.push('## 三份回复（编号已随机，臂名已去掉）');
  lines.push('');

  order.forEach((arm, i) => {
    key.scenarios[sc.id][letters[i]] = arm;
    const text = fs.readFileSync(path.join(SRC, arm, sc.id + '.md'), 'utf8').trim();
    lines.push('---');
    lines.push('');
    lines.push('### 回复 ' + letters[i] + '（' + text.length + ' 字）');
    lines.push('');
    lines.push(text);
    lines.push('');
  });

  fs.writeFileSync(path.join(BLIND, sc.id + '.md'), lines.join('\n'));
}

fs.writeFileSync(path.join(BLIND, 'key.json'), JSON.stringify(key, null, 2));
console.log(JSON.stringify({ valid: rows.length, chars: rows.map((r) => r.arm + '/' + r.scenario + ':' + r.chars), observations: rows.filter((r) => r.observations.length).map((r) => r.arm + '/' + r.scenario) }, null, 2));
