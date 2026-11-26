const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname);
const out = {};
for (const g of ['A', 'B']) {
  const s = JSON.parse(fs.readFileSync(path.join(root, 'runs', g + '.summary.json'), 'utf8'));
  const meta = JSON.parse(fs.readFileSync(path.join(root, 'runs', g + '.meta.json'), 'utf8'));
  out[g] = {
    session: s.sessionId,
    completed: s.finalReason.kind === 'completed',
    modelCalls: s.modelCalls,
    toolCalls: s.toolCalls,
    failedTools: s.failedTools,
    finalChars: s.finalChars,
    tokenUsage: s.tokenUsage,
    snapshotSha256: meta.csvSha256,
    extraFilesAtEnd: meta.extraFiles,
    vocab: meta.vocab,
  };
}
out.delta_B_minus_A = {
  modelCalls: out.B.modelCalls - out.A.modelCalls,
  toolCalls: out.B.toolCalls - out.A.toolCalls,
  finalChars: out.B.finalChars - out.A.finalChars,
  totalTokens: out.B.tokenUsage.totalTokens - out.A.tokenUsage.totalTokens,
  totalTokensPct: +(((out.B.tokenUsage.totalTokens - out.A.tokenUsage.totalTokens) / out.A.tokenUsage.totalTokens) * 100).toFixed(1),
};
fs.writeFileSync(path.join(root, 'metrics.json'), JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));
