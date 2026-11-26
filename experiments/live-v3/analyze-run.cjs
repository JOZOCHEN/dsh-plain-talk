#!/usr/bin/env node
// 从 DSH --json 事件中提取真实 Token usage、工具调用和最终回复；不估算 Token
const fs = require('node:fs');
const path = require('node:path');

const file = process.argv[2];
if (!file) {
  console.error('用法: node analyze-run.cjs <run.jsonl>');
  process.exit(2);
}
const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean);
const events = [];
const bad = [];
let pluginLines = 0;
for (let i = 0; i < lines.length; i += 1) {
  if (lines[i].startsWith('[plain-talk]')) {
    pluginLines += 1;
    continue;
  }
  try {
    events.push(JSON.parse(lines[i]));
  } catch {
    bad.push(i + 1);
  }
}

const sum = (key) => events.reduce((n, e) => n + (Number(e.usage?.[key]) || 0), 0);
const final = events.find((e) => e.type === 'final');
const text = final?.text || '';
const usageEvents = events.filter((e) => e.usage);
const toolCalls = events.filter((e) => e.type === 'tool_call');
const failedTools = events.filter((e) => e.type === 'tool_result' && (e.status === 'failed' || e.isError || e.error));
const out = {
  file,
  eventCount: events.length,
  invalidLines: bad,
  pluginLines,
  sessionId: events.find((e) => e.sessionId)?.sessionId || null,
  finalReason: final?.reason || null,
  finalChars: text.length,
  toolCalls: toolCalls.length,
  failedTools: failedTools.length,
  modelCalls: usageEvents.length,
  tokenUsage: {
    inputTokens: sum('inputTokens'),
    outputTokens: sum('outputTokens'),
    cacheReadTokens: sum('cacheReadTokens'),
    totalTokens: sum('totalTokens'),
  },
  usageAvailable: usageEvents.length > 0,
};
const base = file.replace(/\.jsonl$/, '');
fs.writeFileSync(base + '.summary.json', JSON.stringify(out, null, 2) + '\n');
fs.writeFileSync(base + '.final.txt', text);
console.log(JSON.stringify(out, null, 2));
