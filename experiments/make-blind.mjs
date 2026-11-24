// 校验 API 生成结果 + 生成盲评包
// ① 合法性：非空、非回显、非过程/元评论、长度达标
// ② 盲评：每个场景把 5 份回复随机编号为 A–E，与映射表分开保存
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const SRC = 'experiments/api-out';
const BLIND = 'experiments/blind';
const KEYFILE = 'experiments/blind-key.json';

const records = JSON.parse(fs.readFileSync('experiments/requests.json', 'utf8'));
const ECHO = ['## 系统提示', '事实锚点', '## 必须传达', '当时的真实报告', '实验臂:', '<<<REQUEST_BEGIN'];
const META = /(?:作为被测|本次实验|这是实验|系统提示要求|按你的要求我应该|我将按照提示|你在一次实验里)/;
const PROCESS = /^(?:我先|让我|接下来我|现在我来|好的[，,]我|收到[，,]我)/;

const rows = [];
for (const r of records) {
  const file = path.join(SRC, r.arm, r.scenario + '.md');
  let text = '';
  let exists = true;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    exists = false;
  }
  const body = text.trim();
  // 无效 = 不是针对任务生成的回复；风格缺陷（寒暄开场等）只是质量观察，不能当无效丢弃
  const reasons = [];
  if (!exists) reasons.push('missing');
  if (body.length < 60) reasons.push('too_short');
  for (const m of ECHO) if (body.includes(m)) reasons.push('echo:' + m);
  if (META.test(body)) reasons.push('meta_commentary');
  // 质量观察项，记录但不判无效
  const observations = [];
  if (PROCESS.test(body)) observations.push('opens_with_filler');
  rows.push({ arm: r.arm, scenario: r.scenario, chars: body.length, valid: reasons.length === 0, reasons, observations });
}

fs.writeFileSync('experiments/api-check.json', JSON.stringify(rows, null, 2));

const invalid = rows.filter((r) => !r.valid);
if (invalid.length) {
  console.log(JSON.stringify({ total: rows.length, invalid }, null, 2));
  process.exit(1);
}

// ---------- 盲评包 ----------
// 每个场景独立洗牌：A–E 的顺序固定可复现（用场景 id 作种子），映射表单独存
function seededShuffle(arr, seed) {
  const out = arr.slice();
  let h = 2166136261;
  for (const ch of seed) h = (h ^ ch.charCodeAt(0)) * 16777619 >>> 0;
  const rnd = () => {
    h ^= h << 13; h >>>= 0;
    h ^= h >> 17;
    h ^= h << 5; h >>>= 0;
    return h / 4294967296;
  };
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

fs.rmSync(BLIND, { recursive: true, force: true });
fs.mkdirSync(BLIND, { recursive: true });

const scenarios = [...new Set(rows.map((r) => r.scenario))];
const key = { note: '盲评期间不要查看本文件', scenarios: {} };
const letters = ['A', 'B', 'C', 'D', 'E'];

for (const sc of scenarios) {
  const arms = rows.filter((r) => r.scenario === sc).map((r) => r.arm);
  const order = seededShuffle(arms, sc);
  key.scenarios[sc] = {};
  const parts = [];
  order.forEach((arm, i) => {
    const letter = letters[i];
    key.scenarios[sc][letter] = arm;
    const text = fs.readFileSync(path.join(SRC, arm, sc + '.md'), 'utf8').trim();
    parts.push({ letter, text });
  });
  // 单文件交付：同一场景 5 份回复，去标识
  const body = [];
  body.push('# 场景 ' + sc);
  body.push('');
  body.push('同一份任务，五份不同来源的回复。请按通俗性、自然度、解释质量、真实性、完整性分别判断。');
  body.push('');
  for (const p of parts) {
    body.push('---');
    body.push('');
    body.push('## 回复 ' + p.letter + '（' + p.text.length + ' 字）');
    body.push('');
    body.push(p.text);
    body.push('');
  }
  fs.writeFileSync(path.join(BLIND, sc + '.md'), body.join('\n'));
}

fs.writeFileSync(KEYFILE, JSON.stringify(key, null, 2));
fs.writeFileSync(path.join(BLIND, 'index.md'), '# 盲评包\n\n' + scenarios.map((s) => '- 场景 ' + s + '：`' + s + '.md`').join('\n') + '\n');

console.log(JSON.stringify({ valid: rows.length, scenarios, chars: rows.map((r) => ({ k: r.arm + '/' + r.scenario, c: r.chars })) }, null, 2));
