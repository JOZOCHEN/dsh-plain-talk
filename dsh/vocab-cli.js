#!/usr/bin/env node
// 个人词汇库命令入口（离线可用，不依赖宿主）
// 用法：node dsh/vocab-cli.js <command> [...]
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {
  POLICIES,
  emptyStore,
  estimateTokens,
  listDecisions,
  migrateStore,
  removeDecision,
  renderPromptBlock,
  saveStore,
  selectTerms,
  setPolicy,
  sanitizeTerm,
  statusOf,
  resolveVocabPath,
} from './vocab-policy.js';

const argv = process.argv.slice(2);
const opt = (name, fallback = '') => {
  const i = argv.indexOf('--' + name);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : fallback;
};
const flag = (name) => argv.includes('--' + name);
const positional = argv.filter((a, i) => !a.startsWith('--') && !(i > 0 && argv[i - 1].startsWith('--')));

function vocabPath() {
  const explicit = opt('file');
  if (explicit) return path.resolve(explicit);
  const home = process.env.DSH_HOME || path.join(os.homedir(), '.dsh');
  return resolveVocabPath({ home });
}

function backup(file, payload) {
  const dir = path.dirname(file);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const dest = path.join(dir, 'vocab-backup-' + stamp + '.json');
  fs.writeFileSync(dest, payload);
  return dest;
}

function loadRaw(file) {
  if (!fs.existsSync(file)) return { raw: null, store: emptyStore() };
  const raw = fs.readFileSync(file, 'utf8');
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (e) {
    throw new Error('词库不是合法 JSON：' + file + '（' + e.message + '）');
  }
  return { raw, store: parsed };
}

function cmdMigrate() {
  const file = vocabPath();
  const { raw, store } = loadRaw(file);
  const migrated = migrateStore(store);
  let backupPath = null;
  if (raw !== null) backupPath = backup(file, raw);
  saveStore(file, migrated);
  const v1Terms = Object.keys(store.terms || {}).length;
  console.log(
    JSON.stringify(
      {
        file,
        backup: backupPath,
        fromVersion: store.version || 1,
        toVersion: migrated.version,
        movedToObservations: v1Terms,
        decisions: Object.keys(migrated.decisions).length,
        pending: Object.keys(migrated.pending).length,
      },
      null,
      2
    )
  );
}

function withStore(mutate) {
  const file = vocabPath();
  const { store } = loadRaw(file);
  const next = migrateStore(store);
  const result = mutate(next, file);
  saveStore(file, next);
  return result;
}

function cmdStatus() {
  const file = vocabPath();
  const { store } = loadRaw(file);
  const s = migrateStore(store);
  console.log(
    JSON.stringify(
      {
        file,
        exists: fs.existsSync(file),
        version: s.version,
        observations: Object.keys(s.observations || {}).length,
        decisions: Object.keys(s.decisions || {}).length,
        noExplain: listDecisions(s, 'no-explain').length,
        explain: listDecisions(s, 'explain').length,
        pending: Object.keys(s.pending || {}).length,
      },
      null,
      2
    )
  );
}

function cmdList() {
  const policy = opt('policy');
  if (policy && !POLICIES.includes(policy)) throw new Error('--policy 只能是 ' + POLICIES.join(' / '));
  const { store } = loadRaw(vocabPath());
  const s = migrateStore(store);
  for (const d of listDecisions(s, policy || undefined)) console.log(d.policy.padEnd(11) + d.term + (d.note ? '  # ' + d.note : ''));
  if (!listDecisions(s, policy || undefined).length) console.log('（还没有确认过的词）');
}

function cmdSet() {
  const term = positional[1];
  const policy = opt('policy');
  if (!term) throw new Error('用法：set <term> --policy no-explain|explain [--note ...]');
  if (!policy) throw new Error('必须指定 --policy');
  const r = withStore((s) => setPolicy(s, term, policy, opt('note')));
  console.log(JSON.stringify({ term: sanitizeTerm(term), ...r }, null, 2));
}

function cmdRemove() {
  const term = positional[1];
  if (!term) throw new Error('用法：remove <term>');
  const removed = withStore((s) => removeDecision(s, term));
  console.log(JSON.stringify({ term, removed }, null, 2));
}

function cmdWhich() {
  const term = positional[1];
  if (!term) throw new Error('用法：which <term>');
  const { store } = loadRaw(vocabPath());
  const s = migrateStore(store);
  console.log(JSON.stringify(statusOf(s, term), null, 2));
}

function cmdPending() {
  const sub = positional[1] || 'list';
  const term = positional[2];
  const { store } = loadRaw(vocabPath());
  const s = migrateStore(store);
  if (sub === 'list') {
    const sessions = Object.entries(s.pending || {}).filter(([, list]) => list.length);
    if (!sessions.length) console.log('（没有本轮待解释的词）');
    for (const [sessionId, list] of sessions.sort((a, b) => a[0].localeCompare(b[0]))) {
      console.log(sessionId + '  # ' + list.map((item) => item.term).join('、'));
    }
    return;
  }
  if (sub === 'clear') {
    s.pending = {};
    saveStore(vocabPath(), s);
    console.log(JSON.stringify({ action: 'clear', session: term || '*' }, null, 2));
    return;
  }
  throw new Error('用法：pending [list|clear [sessionId]]（待解释的词不会自动变成已知）');
}

function cmdRender() {
  const task = opt('task');
  const limit = Number(opt('limit', '0')) || undefined;
  const budget = Number(opt('budget', '0')) || undefined;
  const overrides = (opt('explain') || '').split(',').map((x) => x.trim()).filter(Boolean);
  const { store } = loadRaw(vocabPath());
  const s = migrateStore(store);
  const sel = selectTerms(s, { taskText: task, limit, tokenBudget: budget, explainOverride: overrides });
  const block = renderPromptBlock(sel);
  console.log(
    JSON.stringify(
      {
        tokenEstimate: sel.tokenEstimate,
        considered: sel.considered,
        noExplain: sel.noExplain.map((x) => x.term),
        explain: sel.explain.map((x) => x.term),
        block,
        blockTokens: estimateTokens(block),
      },
      null,
      2
    )
  );
}

const USAGE = `用法：node dsh/vocab-cli.js <command>
  status                          看当前词库概况
  migrate                         旧格式迁到两层结构（自动备份）
  list [--policy P]               列出确认过的词
  set <term> --policy P [--note]  新增/修改确认
  remove <term>                   删除确认
  which <term>                    看某个词为什么生效/不生效
  pending [list|clear]            看/清空本轮待解释的词（不会变成已知）
  render --task "..." [--limit N] [--budget N] [--explain a,b]
  （所有命令都支持 --file <path> 指定词库文件）`;

const CMD = { status: cmdStatus, migrate: cmdMigrate, list: cmdList, set: cmdSet, remove: cmdRemove, which: cmdWhich, pending: cmdPending, render: cmdRender };

function main() {
  const cmd = positional[0];
  if (!cmd || cmd === 'help' || flag('help')) {
    console.log(USAGE);
    return;
  }
  const fn = CMD[cmd];
  if (!fn) {
    console.error('未知命令：' + cmd + '\n' + USAGE);
    process.exit(2);
  }
  fn();
}

try {
  main();
} catch (e) {
  console.error('错误：' + e.message);
  process.exit(1);
}
