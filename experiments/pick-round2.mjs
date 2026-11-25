// 第二轮实验的场景选择：必须是未参与示例设计的场景
// 已排除：ev-001、ev-002、ev-015（第一轮用过，且 ev-002 的失败形态被写进示例二）
import fs from 'node:fs';

const USED = new Set([
  'ev-001',
  'ev-002',
  'ev-015', // 第一轮正式对比用过
  'ev-003',
  'ev-027', // 早期作废那一轮出现过，一并排除
]);
const MIN_TASK = 20;
const OUT = 'experiments/round2-scenarios.json';

const items = fs.readFileSync('eval/items.jsonl', 'utf8').split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
const dev = items.filter((x) => x.split === 'dev' && !USED.has(x.id) && String(x.task).trim().length >= MIN_TASK);

const has = (x, kind) => x.facts.some((f) => f.kind === kind);
// 与第一轮相同的三种锚点组合，但换样本，保证题型可比、内容不可背
const KINDS = [
  { kind: 'files-and-failures', pick: (x) => has(x, 'modified_files') && has(x, 'tool_failures') },
  { kind: 'files-only', pick: (x) => has(x, 'modified_files') && !has(x, 'tool_failures') },
  { kind: 'failures-only', pick: (x) => !has(x, 'modified_files') && has(x, 'tool_failures') },
];

const picked = [];
for (const k of KINDS) {
  const hit = dev.find((x) => k.pick(x) && !picked.some((p) => p.id === x.id));
  if (!hit) throw new Error('找不到可用样本: ' + k.kind);
  picked.push({
    id: hit.id,
    kind: k.kind,
    sid: hit.sid,
    turn: hit.turn,
    task: hit.task,
    facts: hit.facts,
  });
}

const overlap = picked.filter((p) => USED.has(p.id));
if (overlap.length) throw new Error('与第一轮场景重叠: ' + JSON.stringify(overlap.map((p) => p.id)));

fs.writeFileSync(OUT, JSON.stringify({ excluded: [...USED], scenarios: picked }, null, 2));
console.log(JSON.stringify({ excludedFrom: [...USED], picked: picked.map((p) => ({ id: p.id, kind: p.kind, task: String(p.task).slice(0, 40) })) }, null, 2));
