// 从原始会话里抽出某一轮的真实执行记录，整理成紧凑摘要（不是原始日志全量）
// 摘要内容：调用次数、失败清单、被写入的文件、执行过的命令
// 不含任何评价材料（必须传达项 / 参考报告 / 理解题）
import fs from 'node:fs';
import path from 'node:path';
import { decompressAll } from '../corpus/zstd.cjs';

const ROOT = path.join(process.env.USERPROFILE || process.env.HOME, '.dsh', 'sessions');
const OUT = 'experiments/exec-records';

const items = fs.readFileSync('eval/items.jsonl', 'utf8').split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
const wanted = ['ev-001', 'ev-002', 'ev-015'].map((id) => ({ id, it: items.find((x) => x.id === id) }));

const index = new Map();
const walk = (d) => {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p);
    else if (e.name.endsWith('.zstd') && path.basename(d).startsWith('session-')) index.set(path.basename(d), p);
  }
};
walk(ROOT);

const scrub = (s) =>
  String(s)
    .replace(/[A-Za-z]:\\Users\\[^\\\s"']+/g, '<HOME>')
    .replace(/[A-Za-z]:\\[^\s"']{3,}/g, '<PATH>')
    .replace(/sk-[A-Za-z0-9]{10,}/g, '<KEY>')
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '<UUID>')
    .replace(/\s+/g, ' ')
    .trim();

const clip = (s, n) => (s.length <= n ? s : s.slice(0, n) + '…');

function messageText(msg) {
  if (!msg) return '';
  if (typeof msg === 'string') return msg;
  const c = msg.content;
  if (typeof c === 'string') return c;
  if (Array.isArray(c)) return c.map((p) => (typeof p === 'string' ? p : (p && p.text) || '')).filter(Boolean).join('\n');
  return '';
}

const FILE_KEYS = ['file_path', 'path', 'target_file', 'notebook_path'];
const MODIFYING = /write|edit|patch|create|apply|multiedit|str_replace/i;

function parseArgs(raw) {
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    return {};
  }
}

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
const summary = [];

for (const { id, it } of wanted) {
  const file = index.get(it.sid);
  if (!file) throw new Error('找不到会话: ' + it.sid);
  const events = decompressAll(fs.readFileSync(file)).text
    .split(/\r?\n/).filter(Boolean)
    .map((l) => { try { return JSON.parse(l); } catch { return null; } })
    .filter(Boolean);

  let cur = -1;
  const calls = new Map();
  for (const ev of events) {
    const d = ev.data || {};
    if (ev.type === 'turn/start') {
      cur = Number.isFinite(Number(d.turn)) ? Number(d.turn) : cur + 1;
      continue;
    }
    if (cur !== it.turn) continue;
    if (ev.type === 'tool/call') {
      calls.set(d.callId, { name: String(d.name || '未知工具'), args: parseArgs(d.arguments), rawArgs: d.arguments || '', result: '', failed: false });
    } else if (ev.type === 'tool/result') {
      const msg = d.message || d;
      const body = messageText(msg);
      const exit = body.match(/\[exit code: (-?\d+)\]/);
      const failed = Boolean(msg.isError || d.isError || d.error) || (exit && Number(exit[1]) !== 0);
      const cid = msg.toolCallId || d.callId;
      const e = calls.get(cid) || { name: '未知工具', args: {}, rawArgs: '', result: '', failed: false };
      e.result = body;
      e.failed = e.failed || Boolean(failed);
      calls.set(cid, e);
    }
  }

  const all = [...calls.values()];
  const fails = all.filter((c) => c.failed);
  const written = new Map();
  const cmds = [];
  for (const c of all) {
    // 只有写入类工具才算"改过这个文件"，读工具只看了它
    if (MODIFYING.test(c.name)) {
      for (const k of FILE_KEYS) {
        if (typeof c.args[k] === 'string' && c.args[k]) written.set(c.args[k], (written.get(c.args[k]) || 0) + 1);
      }
      if (Array.isArray(c.args.edits)) for (const e of c.args.edits) if (e && e.file_path) written.set(e.file_path, (written.get(e.file_path) || 0) + 1);
    }
    const cmd = typeof c.args.cmd === 'string' ? c.args.cmd : typeof c.args.command === 'string' ? c.args.command : '';
    if (cmd) cmds.push(cmd.trim().split(/\r?\n/)[0]);
  }

  // 失败按"工具名 + 错误首句"归并，避免同一错误刷屏
  const failGroups = new Map();
  for (const c of fails) {
    const sig = c.name + ' | ' + clip(scrub(c.result || '（无输出）'), 120);
    const g = failGroups.get(sig) || { name: c.name, sample: clip(scrub(c.result || '（无输出）'), 240), times: 0 };
    g.times += 1;
    failGroups.set(sig, g);
  }

  const lines = [];
  lines.push('## 本轮实际执行记录');
  lines.push('');
  lines.push('- 工具调用总次数：' + all.length);
  lines.push('- 失败次数：' + fails.length + (failGroups.size ? '（归并后 ' + failGroups.size + ' 类）' : ''));
  lines.push('');
  if (failGroups.size) {
    lines.push('### 失败明细');
    lines.push('');
    [...failGroups.values()].slice(0, 10).forEach((g, i) => {
      lines.push((i + 1) + '. ' + g.name + (g.times > 1 ? '（重复 ' + g.times + ' 次）' : '') + '：' + g.sample);
    });
    lines.push('');
  }
  if (cmds.length) {
    lines.push('### 执行过的命令');
    lines.push('');
    [...new Set(cmds)].slice(0, 16).forEach((c) => lines.push('- ' + clip(scrub(c), 110)));
    lines.push('');
  }
  lines.push('### 写入或编辑过的文件');
  lines.push('');
  if (written.size) [...written.keys()].slice(0, 20).forEach((p) => lines.push('- ' + scrub(p)));
  else lines.push('- （无）');
  lines.push('');

  const body = lines.join('\n');
  fs.writeFileSync(path.join(OUT, id + '.md'), body);
  summary.push({ id, calls: all.length, failures: fails.length, files: written.size, chars: body.length });
}

fs.writeFileSync(path.join(OUT, 'index.json'), JSON.stringify(summary, null, 2));
console.log(JSON.stringify(summary, null, 2));
