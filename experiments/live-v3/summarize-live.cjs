const fs = require('node:fs');
const path = require('node:path');
const root = 'experiments/live-v3/runs';
const groups = {
  baseline: ['baseline-turn1-bounded', 'baseline-turn2', 'baseline-turn3'],
  v3: ['v3-turn1', 'v3-turn2', 'v3-turn3'],
  'v3-cross': ['v3-cross-project'],
};
const out = {};
for (const [arm, names] of Object.entries(groups)) {
  const runs = names.map((n) => JSON.parse(fs.readFileSync(path.join(root, n + '.summary.json'), 'utf8')));
  out[arm] = {
    sessions: [...new Set(runs.map((r) => r.sessionId))],
    runs: runs.map((r) => ({
      file: path.basename(r.file),
      finalReason: r.finalReason.kind,
      finalChars: r.finalChars,
      modelCalls: r.modelCalls,
      toolCalls: r.toolCalls,
      failedTools: r.failedTools,
      tokenUsage: r.tokenUsage,
    })),
    totals: {
      modelCalls: runs.reduce((n, r) => n + r.modelCalls, 0),
      toolCalls: runs.reduce((n, r) => n + r.toolCalls, 0),
      failedTools: runs.reduce((n, r) => n + r.failedTools, 0),
      finalChars: runs.reduce((n, r) => n + r.finalChars, 0),
      inputTokens: runs.reduce((n, r) => n + r.tokenUsage.inputTokens, 0),
      outputTokens: runs.reduce((n, r) => n + r.tokenUsage.outputTokens, 0),
      cacheReadTokens: runs.reduce((n, r) => n + r.tokenUsage.cacheReadTokens, 0),
      totalTokens: runs.reduce((n, r) => n + r.tokenUsage.totalTokens, 0),
    },
  };
}
const b = out.baseline.totals;
const v = out.v3.totals;
out.comparison = {
  totalTokensDelta: v.totalTokens - b.totalTokens,
  totalTokensPct: +(((v.totalTokens - b.totalTokens) / b.totalTokens) * 100).toFixed(1),
  outputTokensDelta: v.outputTokens - b.outputTokens,
  toolCallsDelta: v.toolCalls - b.toolCalls,
  modelCallsDelta: v.modelCalls - b.modelCalls,
};
fs.writeFileSync('experiments/live-v3/metrics.json', JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));
