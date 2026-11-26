// 从原始会话抽出某一轮的执行记录，保留判断任务状态所必需的证据
// 用法：node experiments/extract-exec.mjs [--scenarios <file>] [--out <dir>]
//   默认读 experiments/round2-scenarios.json，写 experiments/exec-records-r2
// 取舍规则（不无差别注入全部日志）：
//   必收：命令类调用的命令与输出（成功与失败都收）、写入类调用的结果、任何失败
//   不收：读取类调用，除非它失败
import fs from 'node:fs';
import path from 'node:path';
import { decompressAll } from '../corpus/zstd.cjs';

const arg = (name, def) => {
  const i = process.argv.indexOf('--' + name);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : def;
};
const SCEN_FILE = arg('scenarios', 'experiments/round2-scenarios.json');
const OUT = arg('out', 'experiments/exec-records-r2');

const ROOT = path.join(process.env.USERPROFILE || process.env.HOME, '.dsh', 'sessions');
const CAP = { cmdOut: 240, failOut: 300, cmds: 26, files: 20, failGroups: 10 };
const COMMANDISH = /pwsh|powershell|bash|shell|terminal|cmd|run_code|exec|spawn|node|python/i;
const MODIFYING = /write|edit|patch|create|apply|multiedit|str_replace|save/i;
const FILE_KEYS = ['file_path', 'path', 'target_file', 'notebook_path'];

// 代码里直接写文件的情况：run_code 里用 fs.writeFileSync / copyFileSync / Set-Content 等
// 这些改动不经过 write/edit 工具，只看工具名会漏掉
const CODE_WRITE_PATTERNS = [
  /writeFileSync\(\s*[`'"]([^`'"]+)[`'"]/g,
  /appendFileSync\(\s*[`'"]([^`'"]+)[`'"]/g,
  /copyFileSync\(\s*[`'"]([^`'"]+)[`'"]\s*,\s*[`'"]([^`'"]+)[`'"]/g,
  /renameSync\(\s*[`'"]([^`'"]+)[`'"]\s*,\s*[`'"]([^`'"]+)[`'"]/g,
  /unlinkSync\(\s*[`'"]([^`'"]+)[`'"]/g,
  /Set-Content\s+(?:-Path\s+)?[`'"]([^`'"]+)[`'"]/gi,
  /Out-File\s+(?:-FilePath\s+)?[`'"]([^`'"]+)[`'"]/gi,
  /Copy-Item\s+(?:-Path\s+)?[`'"]([^`'"]+)[`'"]\s+(?:-Destination\s+)?[`'"]([^`'"]+)[`'"]/gi,
];

/** 从命令类调用的代码/脚本里找出被写的文件；返回末段文件名 */
function filesFromCode(raw) {
  const out = [];
  for (const re of CODE_WRITE_PATTERNS) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(raw))) {
      // 复制/重命名类，取目标路径（最后一个捕获组）
      const target = m[2] || m[1];
      if (target && !target.includes('\\n') && target.length < 300) out.push(target);
    }
  }
  return out;
}

const scen = JSON.parse(fs.readFileSync(SCEN_FILE, 'utf8'));
const items = fs.readFileSync('eval/items.jsonl', 'utf8').split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
const wanted = scen.scenarios.map((s) => ({ id: s.id, it: items.find((x) => x.id === s.id) }));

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
    .replace(/npm_[A-Za-z0-9]{10,}/g, '<NPM_TOKEN>')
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
  const addFile = (p) => {
    if (typeof p !== 'string' || !p) return;
    written.set(p, (written.get(p) || 0) + 1);
  };
  let codeWrites = 0;
  for (const c of all) {
    if (MODIFYING.test(c.name)) {
      for (const k of FILE_KEYS) addFile(c.args[k]);
      if (Array.isArray(c.args.edits)) for (const e of c.args.edits) if (e && e.file_path) addFile(e.file_path);
    }
    // 命令/代码里的直接写入（run_code、pwsh 脚本等）；路径常常是变量，解析不到的单独计数
    const rawForScan = [c.args.code, c.args.cmd, c.args.command, c.args.script].filter((x) => typeof x === 'string').join('\n');
    if (!rawForScan) continue;
    const literal = filesFromCode(rawForScan);
    const seemsWrite = /writeFileSync|appendFileSync|copyFileSync|renameSync|unlinkSync|Set-Content|Out-File|Copy-Item/.test(rawForScan);
    if (seemsWrite && !c.failed) {
      codeWrites += 1;
      for (const p of literal) addFile(p);
    }
  }
  const writtenLine = (() => {
    const named = [...written.keys()].slice(0, CAP.files).map((p) => scrub(p));
    if (named.length && codeWrites > 0) return named.join('、') + '（另有 ' + codeWrites + ' 处代码内写入未逐一解析）';
    if (named.length) return named.join('、');
    if (codeWrites > 0) return '未逐一解析：本轮有 ' + codeWrites + ' 处代码内写入，路径为变量，详见下方命令输出';
    return '（无）';
  })();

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
  lines.push('- 写入或编辑过的文件：' + writtenLine);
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
    writtenFiles: [...written.keys()].map((p) => String(p).split(/[\\/]/).pop()),
    codeWrites,
    writesUnresolved: written.size === 0 && codeWrites > 0,
  });
}

fs.writeFileSync(path.join(OUT, 'index.json'), JSON.stringify(summary, null, 2));
fs.writeFileSync(
  path.join(OUT, 'facts.json'),
  JSON.stringify(
    Object.fromEntries(
      summary.map((s) => [
        s.id,
        { tool_failures: s.failures, modified_files: s.writtenFiles, code_writes: s.codeWrites, writes_unresolved: s.writesUnresolved },
      ])
    ),
    null,
    2
  )
);
console.log(JSON.stringify(summary.map((s) => ({ id: s.id, calls: s.calls, failures: s.failures, files: s.writtenFiles, chars: s.chars })), null, 2));
