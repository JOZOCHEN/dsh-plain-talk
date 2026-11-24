// 从原始会话抽出某一轮的执行记录，保留判断任务状态所必需的证据
// 取舍规则（不无差别注入全部日志）：
//   必收：命令类调用的命令与输出（成功与失败都收）、写入类调用的结果、任何失败
//   不收：读取类调用，除非它失败
// 不含任何评价材料（必须传达项 / 参考报告 / 理解题）
import fs from 'node:fs';
import path from 'node:path';
import { decompressAll } from '../corpus/zstd.cjs';

const ROOT = path.join(process.env.USERPROFILE || process.env.HOME, '.dsh', 'sessions');
const OUT = 'experiments/exec-records';

const COMMANDISH = /pwsh|powershell|bash|shell|terminal|cmd|run_code|exec|spawn|node|python/i;
const MODIFYING = /write|edit|patch|create|apply|multiedit|str_replace|save/i;
const FILE_KEYS = ['file_path', 'path', 'target_file', 'notebook_path'];

const CAP = { cmdOut: 240, failOut: 300, cmds: 26, files: 20, failGroups: 10 };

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
    // 远程主机别名、远程绝对路径、SSH 私钥文件名：不随请求外发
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
      calls.set(d.callId, { name: String(d.name || '未知工具'), args: parseArgs(d.arguments), result: '', failed: false, hasResult: false });
      order.push(d.callId);
    } else if (ev.type === 'tool/result') {
      const msg = d.message || d;
      const body = messageText(msg);
      const exit = body.match(/\[exit code: (-?\d+)\]/);
      const failed = Boolean(msg.isError || d.isError || d.error) || (exit && Number(exit[1]) !== 0);
      const cid = msg.toolCallId || d.callId;
      const e = calls.get(cid) || { name: '未知工具', args: {}, result: '', failed: false, hasResult: false };
      if (!calls.has(cid)) order.push(cid);
      e.result = body;
      e.hasResult = true;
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

  // 命令类：命令与输出都收（成功/失败都收），同一命令只留首次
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
    // run_code 之类没有"命令行"的工具，用它的 description 当标题，否则取首行
    const desc = typeof c.args.description === 'string' ? c.args.description : '';
    const head = desc ? desc + ' 〔代码〕' + scrub(rawCmd).split(/(?:\r?\n)/)[0] : scrub(rawCmd).split(/(?:\r?\n)/)[0];
    if (cmdSeen.has(head)) continue;
    cmdSeen.add(head);
    cmdRows.push({ head: clip(head, 130), out: clip(scrub(c.result || '（无输出）'), CAP.cmdOut), failed: c.failed });
    if (cmdRows.length >= CAP.cmds) break;
  }

  // 写入类：结果摘要（成功也收，用来证明到底改没改）
  const writeRows = [];
  for (const c of all) {
    if (!MODIFYING.test(c.name)) continue;
    writeRows.push({ name: c.name, failed: c.failed, out: clip(scrub(c.result || '（无输出）'), 140) });
  }

  // 失败归并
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
  summary.push({ id, calls: all.length, failures: fails.length, files: written.size, cmds: cmdRows.length, writes: writeRows.length, chars: body.length });
}

fs.writeFileSync(path.join(OUT, 'index.json'), JSON.stringify(summary, null, 2));
console.log(JSON.stringify(summary, null, 2));
