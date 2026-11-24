// 敏感物清单核对：输出单个 JSON，避免长文本被二次压缩后误读
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const repo = process.argv[2] || process.cwd();
const tryGit = (args) => {
  try {
    return { ok: true, out: execFileSync('git', args, { cwd: repo, maxBuffer: 1e7 }).toString() };
  } catch (e) {
    return { ok: false, out: '' };
  }
};

const mustIgnore = ['corpus/extract/turns.jsonl', 'corpus/extract/sessions.jsonl', 'corpus/extract/stats.json', 'eval/items.jsonl', 'corpus/_zstd.cjs'];
const ignored = {};
for (const f of mustIgnore) ignored[f] = tryGit(['check-ignore', '-q', f]).ok;

const tracked = tryGit(['ls-files']).out.split(/\r?\n/).filter(Boolean);
const leakedPaths = tracked.filter((f) => f.startsWith('corpus/') || f.startsWith('eval/items'));

const SECRET = [
  /\bsk-[A-Za-z0-9_-]{16,}/,
  /\bghp_[A-Za-z0-9]{20,}/,
  /\bgithub_pat_[A-Za-z0-9_]{20,}/,
  /-----BEGIN (?:RSA |OPENSSH |EC )?PRIVATE KEY-----/,
  /\bxox[baprs]-[A-Za-z0-9-]{10,}/,
];
const secretFiles = [];
const home = process.env.USERPROFILE || process.env.HOME || '';
const homeRe = home ? new RegExp(home.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&'), 'i') : null;
const homeFiles = [];

for (const f of tracked) {
  let text = '';
  try {
    text = fs.readFileSync(path.join(repo, f), 'utf8');
  } catch {
    continue;
  }
  if (SECRET.some((re) => re.test(text))) secretFiles.push(f);
  if (homeRe && homeRe.test(text)) homeFiles.push(f);
}

const problems = [];
for (const [f, ok] of Object.entries(ignored)) if (!ok) problems.push('not_ignored:' + f);
if (leakedPaths.length) problems.push('tracked_corpus_paths:' + leakedPaths.join(','));
if (secretFiles.length) problems.push('secret_patterns:' + secretFiles.join(','));
if (homeFiles.length) problems.push('home_paths:' + homeFiles.join(','));

console.log(
  JSON.stringify(
    {
      branch: tryGit(['branch', '--show-current']).out.trim(),
      trackedFiles: tracked.length,
      ignored,
      leakedPaths,
      secretFiles,
      homeFiles,
      problems,
      verdict: problems.length ? 'BLOCK' : 'SAFE',
    },
    null,
    2
  )
);
process.exit(problems.length ? 1 : 0);
