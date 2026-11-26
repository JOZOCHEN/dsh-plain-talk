// 第三轮场景选择：三类任务各一题，且都未在此前实验或示例设计中出现过
import fs from 'node:fs';

const USED = new Set([
  'ev-001',
  'ev-002',
  'ev-015', // 第一轮正式对比
  'ev-003',
  'ev-027', // 作废轮出现过
  'ev-020',
  'ev-005',
  'ev-071', // 第二轮正式对比
]);
const OUT = 'experiments/round3-scenarios.json';
const MIN_TASK = 20;
const MIN_COMMANDS = 6;

const items = fs.readFileSync('eval/items.jsonl', 'utf8').split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
const fails = (x) => (x.facts.find((f) => f.kind === 'tool_failures') || {}).value || 0;
const has = (x, k) => x.facts.some((f) => f.kind === k);
const dev = items.filter((x) => x.split === 'dev' && !USED.has(x.id) && String(x.task).trim().length >= MIN_TASK);

const analyze = /分析|为什么|哪个|原因|怎么会|是不是|判断|评估|查看一下/;
const build = /开发|实现|改|加|新增|重构|修复|优化|请将|请在|请修改/;

const KINDS = [
  {
    kind: '普通开发',
    pick: (x) => has(x, 'modified_files') && fails(x) === 0 && build.test(x.task) && !analyze.test(x.task),
  },
  {
    kind: '部分成功或测试失败',
    pick: (x) => has(x, 'modified_files') && fails(x) >= 1,
  },
  {
    kind: '复杂原因分析',
    pick: (x) => !has(x, 'modified_files') && fails(x) >= 1 && analyze.test(x.task),
  },
];

const picked = [];
for (const k of KINDS) {
  const hit = dev.find((x) => k.pick(x) && !picked.some((p) => p.id === x.id));
  if (!hit) throw new Error('找不到可用样本: ' + k.kind);
  picked.push({ id: hit.id, kind: k.kind, sid: hit.sid, turn: hit.turn, task: hit.task, facts: hit.facts });
}

const overlap = picked.filter((p) => USED.has(p.id));
if (overlap.length) throw new Error('与此前场景重叠: ' + JSON.stringify(overlap.map((p) => p.id)));

fs.writeFileSync(OUT, JSON.stringify({ excluded: [...USED], minCommands: MIN_COMMANDS, scenarios: picked }, null, 2));
console.log(JSON.stringify({ picked: picked.map((p) => ({ id: p.id, kind: p.kind, task: String(p.task).replace(/\s+/g, ' ').slice(0, 60) })) }, null, 2));
