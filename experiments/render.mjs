// 渲染各实验臂的提示（不调用模型），并自检锚点是否齐全
// 跑法：node experiments/render.mjs [--scenarios 4]
import fs from 'node:fs';
import path from 'node:path';
import { ARMS, ARM_NOTES, REQUIRED_ANCHORS } from '../dsh/styles.js';
import { RULES } from '../dsh/rules.js';

const arg = (name, def) => {
  const i = process.argv.indexOf('--' + name);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : def;
};
const wantScenarios = Number(arg('scenarios', '4'));

const OUT = 'experiments/out';
fs.mkdirSync(OUT, { recursive: true });

const items = fs.readFileSync('eval/items.jsonl', 'utf8').split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
const dev = items.filter((x) => x.split === 'dev');

// 选场景：覆盖"只改文件""只有失败""两者都有""都没触发"四种，尽量少而不同
const kinds = {
  filesOnly: (x) => x.facts.some((f) => f.kind === 'modified_files') && !x.facts.some((f) => f.kind === 'tool_failures'),
  failsOnly: (x) => !x.facts.some((f) => f.kind === 'modified_files') && x.facts.some((f) => f.kind === 'tool_failures'),
  both: (x) => x.facts.some((f) => f.kind === 'modified_files') && x.facts.some((f) => f.kind === 'tool_failures'),
  plain: (x) => x.facts.length === 0,
};
const picked = [];
for (const [name, pred] of Object.entries(kinds)) {
  const hit = dev.find((x) => pred(x) && !picked.includes(x));
  if (hit) picked.push({ kind: name, item: hit });
}
for (const x of dev) {
  if (picked.length >= wantScenarios) break;
  if (!picked.some((p) => p.item === x)) picked.push({ kind: 'extra', item: x });
}

const promptOf = (arm) => (arm === 'v6-rules' ? RULES : ARMS[arm]);

// 锚点自检
let anchorFail = 0;
for (const [arm, required] of Object.entries(REQUIRED_ANCHORS)) {
  const text = promptOf(arm);
  for (const token of required) {
    if (!text.includes(token)) {
      console.error('MISSING_ANCHOR ' + arm + ' :: ' + token);
      anchorFail += 1;
    }
  }
}
if (anchorFail) console.error('锚点缺失 ' + anchorFail + ' 处');

// 每个臂 × 每个场景输出一份待生成的请求
const index = [];
for (const arm of Object.keys(ARMS)) {
  const dir = path.join(OUT, arm);
  fs.mkdirSync(dir, { recursive: true });
  const prompt = promptOf(arm);
  for (const { kind, item } of picked) {
    const body = [
      '<!-- 实验臂: ' + arm + '（' + ARM_NOTES[arm] + '） -->',
      '<!-- 场景类型: ' + kind + ' -->',
      '',
      '## 系统提示',
      '',
      prompt,
      '',
      '## 用户请求（来自真实会话，已脱敏）',
      '',
      item.task,
      '',
      '## 事实锚点（生成后据此核对）',
      '',
      ...item.facts.map((f) => '- ' + f.kind + ': ' + JSON.stringify(f.values || f.value)),
      '',
      '## 必须传达',
      '',
      ...item.must_convey.map((x) => '- ' + x),
      '',
      '## 当时的真实报告（不是标准答案，只供对照）',
      '',
      item.referenceReport,
      '',
    ].join('\n');
    fs.writeFileSync(path.join(dir, item.id + '.md'), body);
    index.push({ arm, scenario: item.id, kind, promptChars: prompt.length });
  }
}

const lines = [
  '# 实验臂 × 场景 渲染清单',
  '',
  '不调用模型；每份文件包含系统提示、真实用户请求、事实锚点、必须传达项、当时的真实报告。',
  '',
  '| 臂 | 说明 | 提示字数 |',
  '| --- | --- | --- |',
];
for (const arm of Object.keys(ARMS)) lines.push('| ' + arm + ' | ' + ARM_NOTES[arm] + ' | ' + promptOf(arm).length + ' |');
lines.push('', '| 场景 | 类型 | 条数 |', '| --- | --- | --- |');
for (const { kind, item } of picked) lines.push('| ' + item.id + ' | ' + kind + ' | ' + index.filter((x) => x.scenario === item.id).length + ' |');
fs.writeFileSync(path.join(OUT, 'index.md'), lines.join('\n') + '\n');

console.log(JSON.stringify({ arms: Object.keys(ARMS).length, scenarios: picked.map((p) => ({ id: p.item.id, kind: p.kind })), files: index.length, anchorFail }, null, 2));
process.exit(anchorFail ? 1 : 0);
