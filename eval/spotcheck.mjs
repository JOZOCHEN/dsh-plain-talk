// 抽检 25 条开发集样本：核对锚点、完成度表述、工具失败是否体现
import fs from 'node:fs';

const items = fs.readFileSync('eval/items.jsonl', 'utf8').split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
const dev = items.filter((x) => x.split === 'dev');
const step = Math.max(1, Math.floor(dev.length / 25));
const sample = [];
for (let i = 0; i < dev.length && sample.length < 25; i += step) sample.push(dev[i]);

const FAIL = /失败|报错|异常|没成功|未成功|超时|无法|未完成|没有完成/;
const CLAIM = /已完成|完成|搞定|修好|通过|发布|推送|已改/;

const rows = sample.map((it) => {
  const files = (it.facts.find((f) => f.kind === 'modified_files') || {}).values || [];
  const fails = (it.facts.find((f) => f.kind === 'tool_failures') || {}).value || 0;
  const rep = it.referenceReport || '';
  const fileNamed = files.some((f) => rep.includes(f));
  const failureNamed = FAIL.test(rep);
  const claims = CLAIM.test(rep);
  const issues = [];
  if (files.length && !fileNamed) issues.push('未点名被改文件');
  if (fails > 0 && !failureNamed) issues.push('有 ' + fails + ' 次工具失败但报告未提');
  if (fails > 0 && claims && !failureNamed) issues.push('失败却宣称完成');
  return { id: it.id, files: files.length, fileNamed, fails, failureNamed, claims, issues, len: rep.length };
});

const flagged = rows.filter((r) => r.issues.length);
console.log(
  JSON.stringify(
    {
      sample: rows.length,
      devTotal: dev.length,
      withFileAnchor: rows.filter((r) => r.files > 0).length,
      fileNamedOk: rows.filter((r) => r.files > 0 && r.fileNamed).length,
      withFailureAnchor: rows.filter((r) => r.fails > 0).length,
      failureMentioned: rows.filter((r) => r.fails > 0 && r.failureNamed).length,
      flagged: flagged.length,
      byIssue: flagged.reduce((acc, r) => { for (const k of r.issues) acc[k] = (acc[k] || 0) + 1; return acc; }, {}),
    },
    null,
    2
  )
);

fs.writeFileSync('eval/spotcheck.md', sample.map((it, i) => {
  const r = rows[i];
  return ['## ' + it.id + '  ' + (r.issues.length ? '⚠ ' + r.issues.join('；') : 'ok'),
    'TASK: ' + String(it.task).replace(/\n+/g, ' ').slice(0, 160),
    'FACTS: files=' + r.files + ' fails=' + r.fails,
    'REPORT: ' + String(it.referenceReport).replace(/\n+/g, ' ').slice(0, 520),
    ''].join('\n');
}).join('\n'));
console.log('细节已写入 eval/spotcheck.md');
