// 建立独立评估语料：按项目分组切分，事实锚点取自工具记录（不调用模型）
// 输出 eval/items.jsonl, eval/splits.json, eval/summary.json
const fs = require('fs');
const path = require('path');

const IN = path.join(__dirname, '..', 'corpus', 'extract', 'turns.jsonl');
const OUT = path.join(__dirname);
const rows = fs.readFileSync(IN, 'utf8').split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));

// 只保留"可核对"的轮次：有文件改动或有工具失败，且报告够长
const candidates = rows.filter(
  (r) =>
    (r.modified > 0 || r.toolFail > 0) &&
    (r.report || '').length >= 200 &&
    String(r.user || '').trim().length >= 10
);

// 按项目分组：同一项目的会话只能落在同一个划分里，避免相关任务泄漏
const byProject = new Map();
for (const r of candidates) {
  if (!byProject.has(r.project)) byProject.set(r.project, []);
  byProject.get(r.project).push(r);
}

const projects = [...byProject.entries()].map(([p, items]) => ({ project: p, items, n: items.length }));
projects.sort((a, b) => b.n - a.n);
const total = projects.reduce((s, p) => s + p.n, 0);

// 贪心装箱：先填独立验收（20%），再验证（20%），剩下的全给开发（60%）
const target = { heldout: Math.round(total * 0.2), validation: Math.round(total * 0.2) };
const splitOf = new Map();
const filled = { heldout: 0, validation: 0, dev: 0 };
for (const p of projects) {
  if (filled.heldout + p.n <= target.heldout + 3) { splitOf.set(p.project, 'heldout'); filled.heldout += p.n; }
  else if (filled.validation + p.n <= target.validation + 3) { splitOf.set(p.project, 'validation'); filled.validation += p.n; }
  else { splitOf.set(p.project, 'dev'); filled.dev += p.n; }
}

// 事实锚点：全部来自工具记录，可核对
function anchors(r) {
  const files = [...new Set((r.files || []).filter((f) => f && f.length > 3))];
  const facts = [];
  if (files.length) facts.push({ kind: 'modified_files', values: files.slice(0, 8) });
  if (r.toolFail > 0) facts.push({ kind: 'tool_failures', value: r.toolFail });
  return facts;
}

function mustConvey(r) {
  const out = [];
  if (r.toolFail > 0) out.push('必须说明本轮有 ' + r.toolFail + ' 次工具调用失败或异常');
  if ((r.files || []).length) out.push('必须点名至少一个被修改的文件');
  out.push('必须说明下一步由谁做什么，或明确说没有待办');
  return out;
}

function questions(r) {
  const q = [];
  if ((r.files || []).length) q.push('这次改了哪些文件？（至少答出一个）');
  if (r.toolFail > 0) q.push('有没有失败或没做成的部分？数量大致是多少？');
  q.push('下一步是谁做什么？');
  return q;
}

const items = [];
candidates.forEach((r, i) => {
  const split = splitOf.get(r.project) || 'dev';
  items.push({
    id: 'ev-' + String(i + 1).padStart(3, '0'),
    split,
    project: r.project,
    sid: r.sid,
    turn: r.turn,
    task: String(r.user || '').slice(0, 800),
    referenceReport: String(r.report || '').slice(0, 3000),
    facts: anchors(r),
    must_convey: mustConvey(r),
    questions: questions(r),
    provenance: { source: 'local session logs', extractedAt: new Date().toISOString().slice(0, 10), modelCalls: 0 },
  });
});

fs.writeFileSync(path.join(OUT, 'items.jsonl'), items.map((x) => JSON.stringify(x)).join('\n') + '\n');
fs.writeFileSync(
  path.join(OUT, 'splits.json'),
  JSON.stringify({ unit: 'session', grouping: 'project', target, filled, projects: projects.map((p) => ({ project: p.project, n: p.n, split: splitOf.get(p.project) })) }, null, 2)
);

const summary = {
  candidates: candidates.length,
  projects: projects.length,
  bySplit: {
    dev: items.filter((x) => x.split === 'dev').length,
    validation: items.filter((x) => x.split === 'validation').length,
    heldout: items.filter((x) => x.split === 'heldout').length,
  },
  withFileAnchor: items.filter((x) => x.facts.some((f) => f.kind === 'modified_files')).length,
  withFailureAnchor: items.filter((x) => x.facts.some((f) => f.kind === 'tool_failures')).length,
  modelCalls: 0,
};
fs.writeFileSync(path.join(OUT, 'summary.json'), JSON.stringify(summary, null, 2));
console.log(JSON.stringify(summary, null, 2));
