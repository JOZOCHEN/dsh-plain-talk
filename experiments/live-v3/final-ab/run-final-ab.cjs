#!/usr/bin/env node
// 最后一次跨项目 A/B：只改子进程实验臂，默认规则和桌面配置不变
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');

const here = __dirname;
const repo = path.resolve(here, '../../..');
const root = path.join(repo, 'experiments/live-v3/final-ab');
const cfg = JSON.parse(fs.readFileSync(path.join(root, 'config.json'), 'utf8'));
const dshHome = process.env.DSH_HOME || path.join(os.homedir(), '.dsh');
const stateFile = path.join(dshHome, 'plain-talk.json');
const vocabFile = path.join(dshHome, 'plain-talk-vocab.json');
const backupDir = path.join(root, 'backup');
const runsDir = path.join(root, 'runs');
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const abs = (p) => path.isAbsolute(p) ? p : path.join(repo, p);
const command = process.argv[2] || '';
const group = process.argv[3] || '';

function selftest() {
  if (cfg.mapping.A === cfg.mapping.B) throw new Error('arm collision');
  if ([...cfg.order].sort().join(',') !== 'A,B') throw new Error('order must contain A and B');
  const bytes = fs.readFileSync(path.join(root, 'work/A/candidates.csv'));
  if (sha(bytes).toUpperCase() !== cfg.snapshotSha256.toUpperCase()) throw new Error('snapshot hash mismatch');
  const b = fs.readFileSync(path.join(root, 'work/B/candidates.csv'));
  if (sha(b).toUpperCase() !== cfg.snapshotSha256.toUpperCase()) throw new Error('B snapshot mismatch');
  if (!cfg.prompt.includes('优先级分数与概率')) throw new Error('task boundary missing');
  console.log(JSON.stringify({ ok: true, mapping: cfg.mapping, order: cfg.order, snapshotSha256: cfg.snapshotSha256 }));
}

function prepare() {
  if (fs.existsSync(path.join(backupDir, 'prepared.json'))) throw new Error('已有未恢复的最终验收备份');
  fs.mkdirSync(backupDir, { recursive: true });
  fs.mkdirSync(runsDir, { recursive: true });
  const files = {};
  for (const [key, src, name] of [['state', stateFile, 'plain-talk.json'], ['vocab', vocabFile, 'plain-talk-vocab.json']]) {
    const bytes = fs.readFileSync(src);
    const dst = path.join(backupDir, name);
    fs.writeFileSync(dst, bytes);
    files[key] = { path: src, backup: dst, sha256: sha(bytes) };
  }
  const state = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  state.sessions ||= {};
  for (const id of Object.values(cfg.sessions)) state.sessions[id] = true;
  fs.writeFileSync(stateFile, JSON.stringify(state, null, 2) + '\n');
  fs.writeFileSync(path.join(backupDir, 'prepared.json'), JSON.stringify({ at: new Date().toISOString(), files }, null, 2));
  console.log(JSON.stringify({ ok: true, backupDir }));
}

function restoreVocab() {
  const prepared = JSON.parse(fs.readFileSync(path.join(backupDir, 'prepared.json'), 'utf8'));
  const f = prepared.files.vocab;
  const bytes = fs.readFileSync(f.backup);
  if (sha(bytes) !== f.sha256) throw new Error('vocab backup hash mismatch');
  fs.writeFileSync(vocabFile, bytes);
  if (sha(fs.readFileSync(vocabFile)) !== f.sha256) throw new Error('vocab restore hash mismatch');
  console.log(JSON.stringify({ ok: true, vocabSha256: f.sha256 }));
}

function restoreAll() {
  const prepared = JSON.parse(fs.readFileSync(path.join(backupDir, 'prepared.json'), 'utf8'));
  const restored = {};
  for (const [key, f] of Object.entries(prepared.files)) {
    const bytes = fs.readFileSync(f.backup);
    if (sha(bytes) !== f.sha256) throw new Error(key + ' backup hash mismatch');
    fs.writeFileSync(f.path, bytes);
    if (sha(fs.readFileSync(f.path)) !== f.sha256) throw new Error(key + ' restore hash mismatch');
    restored[key] = { path: f.path, sha256: f.sha256, ok: true };
  }
  fs.writeFileSync(path.join(backupDir, 'restored.json'), JSON.stringify({ at: new Date().toISOString(), restored }, null, 2));
  console.log(JSON.stringify({ ok: true, restored }));
}

function vocabStats() {
  const before = JSON.parse(fs.readFileSync(path.join(backupDir, 'plain-talk-vocab.json'), 'utf8'));
  const afterBytes = fs.readFileSync(vocabFile);
  const after = JSON.parse(afterBytes);
  const added = Object.keys(after.terms).filter((k) => !(k in before.terms));
  const changed = Object.keys(before.terms).filter((k) => k in after.terms && JSON.stringify(before.terms[k]) !== JSON.stringify(after.terms[k]));
  return {
    beforeTerms: Object.keys(before.terms).length,
    afterTerms: Object.keys(after.terms).length,
    beforeSha256: sha(fs.readFileSync(path.join(backupDir, 'plain-talk-vocab.json'))),
    afterSha256: sha(afterBytes),
    added,
    changed,
  };
}

function run() {
  if (!['A', 'B'].includes(group)) throw new Error('group must be A or B');
  if (!cfg.order.includes(group)) throw new Error('group not in randomized order');
  restoreVocab();
  const work = path.join(root, 'work', group);
  const csv = path.join(work, 'candidates.csv');
  if (sha(fs.readFileSync(csv)).toUpperCase() !== cfg.snapshotSha256.toUpperCase()) throw new Error('pre-run snapshot mismatch');
  const beforeFiles = fs.readdirSync(work).sort();
  const exe = path.join(process.env.LOCALAPPDATA, 'Programs', 'DeepSeek Harness', 'DeepSeek Harness.exe');
  if (!fs.existsSync(exe)) throw new Error('DSH executable missing');
  const cli = path.join(path.dirname(exe), 'resources', 'app.asar', 'dsh', 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js');
  const outFile = path.join(runsDir, group + '.jsonl');
  const result = spawnSync(exe, [cli, '--profile', cfg.profile, 'headless', cfg.prompt, '--json'], {
    cwd: work,
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', PLAIN_TALK_ARM: cfg.mapping[group], PLAIN_TALK_DEFAULT: 'on' },
    stdio: 'inherit',
  });
  const lines = fs.readFileSync(outFile, 'utf8').split(/\r?\n/).filter(Boolean);
  let actualSession = null;
  for (const line of lines) {
    if (line.startsWith('[plain-talk]')) continue;
    try { const e = JSON.parse(line); if (e.sessionId) { actualSession = e.sessionId; break; } } catch {}
  }
  const afterFiles = fs.readdirSync(work).sort();
  const meta = {
    at: new Date().toISOString(),
    group,
    arm: cfg.mapping[group],
    session: actualSession,
    cwd: work,
    exit: result.status,
    signal: result.signal,
    csvSha256: sha(fs.readFileSync(csv)).toUpperCase(),
    beforeFiles,
    afterFiles,
    extraFiles: afterFiles.filter((f) => !beforeFiles.includes(f)),
    vocab: vocabStats(),
  };
  fs.writeFileSync(path.join(runsDir, group + '.meta.json'), JSON.stringify(meta, null, 2));
  console.log(JSON.stringify(meta, null, 2));
  if (result.status !== 0) process.exit(result.status || 1);
}

if (command === 'selftest') selftest();
else if (command === 'prepare') prepare();
else if (command === 'restore-vocab') restoreVocab();
else if (command === 'restore-all') restoreAll();
else if (command === 'run') run();
else {
  console.error('usage: node run-final-ab.cjs selftest|prepare|restore-vocab|restore-all|run <A|B>');
  process.exit(2);
}
