#!/usr/bin/env node
// 真实 DSH 验证的可回退启动器：只改子进程环境与临时会话开关，不改规则正文或桌面配置
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const os = require('node:os');
const { spawnSync } = require('node:child_process');

const here = __dirname;
const cfg = JSON.parse(fs.readFileSync(path.join(here, 'config.json'), 'utf8'));
const dshHome = process.env.DSH_HOME || path.join(os.homedir(), '.dsh');
cfg.repo = path.resolve(here, '../..');
cfg.stateFile = path.join(dshHome, 'plain-talk.json');
cfg.vocabFile = path.join(dshHome, 'plain-talk-vocab.json');
const repo = cfg.repo;
const abs = (p) => path.isAbsolute(p) ? p : path.join(repo, p);
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const command = process.argv[2] || '';
const arg = process.argv[3] || '';
const turn = process.argv[4] || '';
const resume = process.argv[5] === 'resume';

function selftest() {
  const p = cfg.prompts.turn2;
  const b = p.replaceAll('{arm}', 'baseline');
  const v = p.replaceAll('{arm}', 'v3');
  if (!b.includes('acceptance-baseline.md') || !v.includes('verify-v3.mjs')) throw new Error('prompt substitution failed');
  if (cfg.sessions.baseline === cfg.sessions.v3) throw new Error('session collision');
  if (cfg.arms.baseline === cfg.arms.v3) throw new Error('arm collision');
  console.log(JSON.stringify({ ok: true, sessions: cfg.sessions, arms: cfg.arms }));
}

function prepare() {
  const backupDir = abs(cfg.backupDir);
  if (fs.existsSync(path.join(backupDir, 'prepared.json'))) throw new Error('已有未恢复的备份；先运行 restore');
  fs.mkdirSync(backupDir, { recursive: true });
  const files = {};
  for (const key of ['stateFile', 'vocabFile']) {
    const src = cfg[key];
    const name = key === 'stateFile' ? 'plain-talk.json' : 'plain-talk-vocab.json';
    const dst = path.join(backupDir, name);
    const bytes = fs.existsSync(src) ? fs.readFileSync(src) : null;
    if (bytes) fs.writeFileSync(dst, bytes);
    files[key] = { path: src, backup: dst, existed: Boolean(bytes), sha256: bytes ? sha(bytes) : null };
  }
  const state = JSON.parse(fs.readFileSync(cfg.stateFile, 'utf8'));
  state.sessions ||= {};
  for (const id of Object.values(cfg.sessions)) state.sessions[id] = true;
  fs.writeFileSync(cfg.stateFile, JSON.stringify(state, null, 2) + '\n');
  fs.writeFileSync(path.join(backupDir, 'prepared.json'), JSON.stringify({ at: new Date().toISOString(), files }, null, 2));
  console.log(JSON.stringify({ ok: true, enabledSessions: Object.values(cfg.sessions), backupDir }));
}

function restore() {
  const backupDir = abs(cfg.backupDir);
  const preparedPath = path.join(backupDir, 'prepared.json');
  if (!fs.existsSync(preparedPath)) throw new Error('没有可恢复的备份');
  const prepared = JSON.parse(fs.readFileSync(preparedPath, 'utf8'));
  const restored = {};
  for (const [key, f] of Object.entries(prepared.files)) {
    if (!f.existed) {
      if (fs.existsSync(f.path)) fs.unlinkSync(f.path);
      restored[key] = { path: f.path, removed: true };
      continue;
    }
    const bytes = fs.readFileSync(f.backup);
    if (sha(bytes) !== f.sha256) throw new Error('备份哈希不匹配: ' + key);
    fs.writeFileSync(f.path, bytes);
    if (sha(fs.readFileSync(f.path)) !== f.sha256) throw new Error('恢复后哈希不匹配: ' + key);
    restored[key] = { path: f.path, sha256: f.sha256, ok: true };
  }
  fs.writeFileSync(path.join(backupDir, 'restored.json'), JSON.stringify({ at: new Date().toISOString(), restored }, null, 2));
  console.log(JSON.stringify({ ok: true, restored }));
}

function run() {
  const variant = arg;
  const turnNo = turn;
  if (!cfg.sessions[variant]) throw new Error('未知运行组: ' + variant);
  if (!cfg.prompts[turnNo]) throw new Error('未知轮次: ' + turnNo);
  const prompt = cfg.prompts[turnNo].replaceAll('{arm}', variant);
  const runCwd = process.env.LIVE_CWD || repo;
  const exe = path.join(process.env.LOCALAPPDATA, 'Programs', 'DeepSeek Harness', 'DeepSeek Harness.exe');
  if (!fs.existsSync(exe)) throw new Error('找不到 DSH: ' + exe);
  const base = path.dirname(exe);
  const cli = path.join(base, 'resources', 'app.asar', 'dsh', 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js');
  const outDir = abs(cfg.outputDir);
  fs.mkdirSync(outDir, { recursive: true });
  const sessionArgs = (turnNo === 'turn1' || turnNo === 'crossProject') && !resume ? [] : ['--session-id', cfg.sessions[variant]];
  const args = ['--profile', cfg.profile, 'headless', prompt, ...sessionArgs, '--json'];
  const result = spawnSync(exe, [cli, ...args], {
    cwd: runCwd,
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', PLAIN_TALK_ARM: cfg.arms[variant], PLAIN_TALK_DEFAULT: 'on' },
    stdio: 'inherit',
  });
  const meta = {
    at: new Date().toISOString(),
    variant,
    arm: cfg.arms[variant],
    turn: turnNo,
    session: cfg.sessions[variant],
    cwd: runCwd,
    exit: result.status,
    signal: result.signal,
    prompt,
  };
  fs.writeFileSync(path.join(outDir, variant + '-' + turnNo + '.meta.json'), JSON.stringify(meta, null, 2));
  if (result.status !== 0) process.exit(result.status || 1);
}

if (command === 'selftest') selftest();
else if (command === 'prepare') prepare();
else if (command === 'restore') restore();
else if (command === 'run') run();
else {
  console.error('用法: node run-headless.cjs selftest|prepare|restore|run <baseline|v3> <turn1|turn2|turn3>');
  process.exit(2);
}
