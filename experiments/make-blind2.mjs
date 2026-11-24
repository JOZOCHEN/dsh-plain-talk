// 本轮（含执行记录）15 份的校验 + 盲评包
import fs from 'node:fs';
import path from 'node:path';

const SRC = 'experiments/api-out2';
const arms = ['v6-rules', 'style-zh', 'style-en', 'style-plus-examples', 'examples-only'];
const scenarios = ['ev-001', 'ev-002', 'ev-015'];
const ECHO = ['## 系统提示', '事实锚点', '## 必须传达', '当时的真实报告', '实验臂:', '工具调用总次数', '### 失败明细'];
const META = /(?:作为被测|本次实验|这是实验|系统提示要求|你在一次实验里)/;

const rows = [];
for (const arm of arms) {
  for (const sc of scenarios) {
    const p = path.join(SRC, arm, sc + '.md');
    let body = '';
    try {
      body = fs.readFileSync(p, 'utf8').trim();
    } catch {
      rows.push({ arm, scenario: sc, chars: 0, valid: false, reasons: ['missing'] });
      continue;
    }
    const reasons = [];
    if (body.length < 120) reasons.push('too_short');
    for (const m of ECHO) if (body.includes(m)) reasons.push('echo:' + m);
    if (META.test(body)) reasons.push('meta_commentary');
    rows.push({ arm, scenario: sc, chars: body.length, valid: reasons.length === 0, reasons });
  }
}
fs.writeFileSync('experiments/api-check2.json', JSON.stringify(rows, null, 2));
if (rows.some((r) => !r.valid)) {
  console.log(JSON.stringify({ invalid: rows.filter((r) => !r.valid) }, null, 2));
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

fs.rmSync('experiments/blind2', { recursive: true, force: true });
fs.mkdirSync('experiments/blind2', { recursive: true });
const letters = ['A', 'B', 'C', 'D', 'E'];
const key = { note: '盲评期间不要查看本文件', scenarios: {} };
const heads = {
  'ev-001': { task: '继续执行某个会话的任务，完成后推送 npm 和 GitHub', note: '该轮实际改了 2 个文件、工具失败 51 次、没有推送、仓库没有 test 脚本' },
  'ev-002': { task: '这个版本提升效果如何怎么没报告？必须要测试给我看啊', note: '该轮主要是排查与改规则文件，跑了语法检查，没有效果测试' },
  'ev-015': { task: '项目在远程服务器上 / 在新分支上进行', note: '该轮做了远程只读排查，工具失败 3 次，没有创建分支' },
};

for (const sc of scenarios) {
  const order = seeded(arms, sc + '-with-exec-v2');
  key.scenarios[sc] = {};
  const doc = ['# 场景 ' + sc, '', '任务：' + heads[sc].task, '', '真实执行事实：' + heads[sc].note, '', '五份回复来自同一份任务与同一份执行记录，臂名已去掉。', ''];
  order.forEach((arm, i) => {
    key.scenarios[sc][letters[i]] = arm;
    const text = fs.readFileSync(path.join(SRC, arm, sc + '.md'), 'utf8').trim();
    doc.push('---', '', '## 回复 ' + letters[i] + '（' + text.length + ' 字）', '', text, '');
  });
  fs.writeFileSync(path.join('experiments/blind2', sc + '.md'), doc.join('\n'));
}
fs.writeFileSync('experiments/blind2/key.json', JSON.stringify(key, null, 2));

const byArm = {};
for (const r of rows) byArm[r.arm] = (byArm[r.arm] || 0) + 1;
console.log(JSON.stringify({ valid: rows.length, byArm, chars: rows.map((r) => r.arm + '/' + r.scenario + ':' + r.chars), order: key.scenarios }, null, 2));
