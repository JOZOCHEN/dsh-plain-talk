// 抽查「工具失败」到底是不是真失败：重读原始会话，看失败结果的真实内容
import fs from 'node:fs';
import path from 'node:path';
import { decompressAll } from '../corpus/zstd.cjs';

const items = fs.readFileSync('eval/items.jsonl', 'utf8').split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
const withFails = items.filter((x) => x.facts.some((f) => f.kind === 'tool_failures')).slice(0, 3);

const root = path.join(process.env.USERPROFILE || process.env.HOME, '.dsh', 'sessions');
const index = new Map();
const walk = (d) => {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) {
      if (e.name.endsWith('.zstd') === false && path.basename(d).startsWith('session-') && e.name.endsWith('.zstd')) {
        index.set(path.basename(d), p);
      }
      walk(p);
    } else if (e.name.endsWith('.zstd') && path.basename(d).startsWith('session-')) {
      index.set(path.basename(d), p);
    }
  }
};
walk(root);

for (const it of withFails) {
  const file = index.get(it.sid);
  if (!file) {
    console.log('MISS session ' + it.sid);
    continue;
  }
  const { text } = decompressAll(fs.readFileSync(file));
  const events = text.split(/\r?\n/).filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  const calls = events.filter((e) => e.type === 'tool/call');
  const results = events.filter((e) => e.type === 'tool/result');
  const fails = results.filter((r) => {
    const d = r.data || {};
    if (d.isError || d.error) return true;
    const c = typeof d.content === 'string' ? d.content : '';
    return /\[exit code: [1-9]/.test(c);
  });

  console.log('\n=== ' + it.id + ' sid=' + it.sid.slice(0, 8) + ' calls=' + calls.length + ' failures=' + fails.length);
  fails.slice(0, 5).forEach((f) => {
    const d = f.data || {};
    const c = typeof d.content === 'string' ? d.content : JSON.stringify(d.content || '');
    const exit = (c.match(/\[exit code: (\d+)\]/) || [])[1] || 'n/a';
    console.log('  exit=' + exit + ' name=' + String(d.name || d.toolName || '?').slice(0, 20) + ' head=' + JSON.stringify(c.replace(/\s+/g, ' ').slice(0, 120)));
  });
}
