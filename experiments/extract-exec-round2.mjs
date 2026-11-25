// 第二轮场景的执行记录抽取：参数化为第二轮的三个场景
import fs from 'node:fs';
import path from 'node:path';
import { decompressAll } from '../corpus/zstd.cjs';

const ROOT = path.join(process.env.USERPROFILE || process.env.HOME, '.dsh', 'sessions');
const OUT = 'experiments/exec-records-r2';
const CAP = { cmdOut: 240, failOut: 300, cmds: 26, files: 20, failGroups: 10 };
const COMMANDISH = /pwsh|powershell|bash|shell|terminal|cmd|run_code|exec|spawn|node|python/i;
const MODIFYING = /write|edit|patch|create|apply|multiedit|str_replace|save/i;
const FILE_KEYS = ['file_path', 'path', 'target_file', 'notebook_path'];

const r2 = JSON.parse(fs.readFileSync('experiments/round2-scenarios.json', 'utf8'));
const items = fs.readFileSync('eval/items.jsonl', 'utf8').split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
const wanted = r2.scenarios.map((s) => ({ id: s.id, it: items.find((x) => x.id === s.id) }));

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
    .replace(/\bserver\d+\b/gi, '<REMOTE_HOST>')
    .replace(/\/(?:remote-home|home|root|opt|srv|data)\/[^\s'"]+/g, '<REMOTE_PATH>')
    .replace(/\bid_(?:ed25519|rsa|ecdsa)[^\s'"]*/g, '<KEYFILE>')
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
const parseArgs = (raw) => {
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    return {};
  }
};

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
  const order = [];
  for (const ev of events) {
    const d = ev.data || {};
    if (ev.type === 'turn/start') {
      cur = Number.isFinite(Number(d.turn)) ? Number(d.turn) : cur + 1;
      continue;
    }
    if (cur !== it.turn) continue;
    if (ev.type === 'tool/call') {
      calls.set(d.callId, { name: String(d.name || '未知工具'), args: parseArgs(d.arguments), result: '', failed: false });
      order.push(d.callId);
    } else if (ev.type === 'tool/result') {
      const msg = d.message || d;
      const body = messageText(msg);
      const exit = body.match(/\[exit code: (-?\d+)\]/);
      const failed = Boolean(msg.isError || d.isError || d.error) || (exit && Number(exit[1]) !== 0);
      const cid = msg.toolCallId || d.callId;
      const e = calls.get(cid) || { name: '未知工具', args: {}, result: '', failed: false };
      if (!calls.has(cid)) order.push(cid);
      e.result = body;
      e.failed = e.failed || Boolean(failed);
      calls.set(cid, e);
    }
  }

  const all = order.map((k) => calls.get(k)).filter(Boolean);
  const fails = all.filter((c) => c.failed);
  const written = new Map();
  for (const c of all) {
    if (!MODIFYING.test(c.name)) continue;
    for (const k of FILE_KEYS) if (typeof c.args[k] === 'string' && c.args[k]) written.set(c.args[k], (written.get(c.args[k]) || 0) + 1);
    if (Array.isArray(c.args.edits)) for (const e of c.args.edits) if (e && e.file_path) written.set(e.file_path, (written.get(e.file_path) || 0) + 1);
  }

  const cmdSeen = new Set();
  const cmdRows = [];
  for (const c of all) {
    if (!COMMANDISH.test(c.name)) continue;
    const rawCmd =
      typeof c.args.cmd === 'string' ? c.args.cmd
      : typeof c.args.command === 'string' ? c.args.command
      : typeof c.args.script === 'string' ? c.args.script
      : typeof c.args.code === 'string' ? c.args.code
      : '';
    if (!rawCmd) continue;
    const desc = typeof c.args.description === 'string' ? c.args.description : '';
    const head = desc ? desc + ' 〔代码〕' + scrub(rawCmd).split(/(?:\r?\n)/)[0] : scrub(rawCmd).split(/(?:\r?\n)/)[0];
    if (cmdSeen.has(head)) continue;
    cmdSeen.add(head);
    cmdRows.push({ head: clip(head, 130), out: clip(scrub(c.result || '（无输出）'), CAP.cmdOut), failed: c.failed });
    if (cmdRows.length >= CAP.cmds) break;
  }

  const writeRows = [];
  for (const c of all) {
    if (!MODIFYING.test(c.name)) continue;
    writeRows.push({ name: c.name, failed: c.failed, out: clip(scrub(c.result || '（无输出）'), 140) });
  }

  const failGroups = new Map();
  for (const c of fails) {
    const sig = c.name + '|' + clip(scrub(c.result || ''), 100);
    const g = failGroups.get(sig) || { name: c.name, sample: clip(scrub(c.result || '（无输出）'), CAP.failOut), times: 0 };
    g.times += 1;
    failGroups.set(sig, g);
  }

  const lines = [];
  lines.push('## 本轮实际执行记录');
  lines.push('');
  lines.push('- 工具调用总次数：' + all.length);
  lines.push('- 失败次数：' + fails.length);
  lines.push('- 写入或编辑过的文件：' + (written.size ? [...written.keys()].slice(0, CAP.files).map((p) => scrub(p)).join('、') : '（无）'));
  lines.push('');
  if (failGroups.size) {
    lines.push('### 失败明细（按错误归并）');
    lines.push('');
    [...failGroups.values()].slice(0, CAP.failGroups).forEach((g, i) => {
      lines.push((i + 1) + '. ' + g.name + (g.times > 1 ? '（出现 ' + g.times + ' 次）' : '') + '：' + g.sample);
    });
    lines.push('');
  }
  if (writeRows.length) {
    lines.push('### 写入类调用的结果');
    lines.push('');
    writeRows.slice(0, 12).forEach((w, i) => {
      lines.push((i + 1) + '. ' + w.name + (w.failed ? '（失败）' : '（成功）') + '：' + w.out);
    });
    lines.push('');
  }
  if (cmdRows.length) {
    lines.push('### 命令与输出（同一命令只保留首次）');
    lines.push('');
    cmdRows.forEach((c, i) => {
      lines.push('命令 ' + (i + 1) + '（' + (c.failed ? '失败' : '成功') + '）：' + c.head);
      lines.push(c.out);
      lines.push('');
    });
  }

  const body = lines.join('\n');
  fs.writeFileSync(path.join(OUT, id + '.md'), body);
  summary.push({
    id,
    calls: all.length,
    failures: fails.length,
    files: written.size,
    cmds: cmdRows.length,
    writes: writeRows.length,
    chars: body.length,
    // 只含写入类工具命中的文件，供评价材料使用（读取过的路径不算改动）
    writtenFiles: [...written.keys()].map((p) => String(p).split(/[\\/]/).pop()),
  });
}

fs.writeFileSync(path.join(OUT, 'index.json'), JSON.stringify(summary, null, 2));
fs.writeFileSync(
  path.join(OUT, 'facts.json'),
  JSON.stringify(
    Object.fromEntries(summary.map((s) => [s.id, { tool_failures: s.failures, modified_files: s.writtenFiles }])),
    null,
    2
  )
);
console.log(JSON.stringify(summary.map((s) => ({ id: s.id, failures: s.failures, files: s.writtenFiles })), null, 2));
