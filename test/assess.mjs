// Stage-1 assessment harness v2: paired, interleaved, grouped bootstrap.
// v2 fixes a metric flaw in v1: it records per-rule issues and excludes the
// obsolete "length" warn (the length cap was removed by design), and requires
// checker errors / non-length warns not to increase.
// Usage: node test/assess.mjs --versions 0.1.14,local --reps 3 --questions 12
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { analyze } from '../dsh/check.js';

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf('--' + name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const VERSIONS = opt('versions', '0.1.14,local').split(',').map((s) => s.trim()).filter(Boolean);
const REPS = Number(opt('reps', '3'));
const QLIMIT = Number(opt('questions', '12'));
const ENDPOINT = opt('endpoint', 'http://127.0.0.1:3425/v1/chat/completions');
const MODEL = opt('model', 'group/free');
const OUT = opt('out', 'test/assess-result.json');

const QUESTION_BANK = [
  ['agent-normal', '你刚把用户登录的 JWT 过期时间从 24 小时改成 2 小时，并跑了单元测试。用一段话汇报。'],
  ['agent-partial', '你被要求改 5 个接口的错误码，完成了 3 个，剩下 2 个因为找不到调用方停住了。汇报进度。'],
  ['agent-failed', '你尝试部署到预发环境，构建成功但健康检查连续三次失败，现在回滚了。汇报情况。'],
  ['agent-unverified', '你改了配置中心的限流阈值，文件已保存，但没法重启服务验证。汇报这次改动。'],
  ['agent-multistage', '你在做一个数据迁移，已完成导出和校验，正在导入，估计还要 20 分钟。汇报当前状态。'],
  ['agent-decision', '要给缓存加过期策略，有两种方案：全量 5 分钟，或按 key 类型分档。需要用户决定。汇报并请对方拍板。'],
  ['expert-explain', '解释一下为什么 TCP 三次握手不能改成两次。对方是后端工程师。'],
  ['novice-explain', '家里 Wi-Fi 老是断，路由器重启就好。告诉不懂技术的人可能是什么原因。'],
  ['research', '调研一下 SQLite 的 WAL 模式：它是什么、有什么代价、什么场景不该用。'],
  ['data-report', '这批 A/B 测试结果：对照组转化率 4.1%、实验组 4.6%，样本各 12,000。汇报结论和局限。'],
  ['incident-report', '线上告警：数据库连接数打满，已临时扩容连接池，根因还没定位。汇报给值班同事。'],
  ['code-review', '你 review 了一个 PR，发现它把同步写改成了异步但不处理异常，其余没问题。汇报意见。'],
  ['user-input', '要做数据导出，但用户没说导出成 CSV 还是 Excel，也没说数据量级。汇报并问清这两点。'],
  ['rollback', '新版本上线 10 分钟后错误率从 0.2% 升到 3%，你已回滚，服务恢复正常。汇报。'],
  ['no-op', '你检查了用户报的缓存不一致问题，发现是他在两个浏览器登录导致的，代码没问题。汇报结论。'],
];

const QUESTIONS = QUESTION_BANK.slice(0, Math.max(1, Math.min(QLIMIT, QUESTION_BANK.length)));
const BT = String.fromCharCode(96);
const OBSOLETE_WARNS = new Set(['length']);

const bodyOf = (src) => {
  const s = src.replace(/\r\n/g, '\n');
  const i = s.indexOf(BT);
  const j = s.indexOf(BT, i + 1);
  if (i < 0 || j <= i) throw new Error('rule body not found');
  return s.slice(i + 1, j);
};

const localRulesPath = () => {
  const here = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
  return path.join(here, '..', 'dsh', 'rules.js');
};

function rulesOf(version) {
  if (version === 'local') return bodyOf(fs.readFileSync(localRulesPath(), 'utf8'));
  const dir = path.join(os.tmpdir(), 'plain-talk-assess', version);
  const file = path.join(dir, 'rules.js');
  if (fs.existsSync(file)) return bodyOf(fs.readFileSync(file, 'utf8'));
  fs.mkdirSync(dir, { recursive: true });
  const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  execFileSync(npm, ['pack', 'dsh-plain-talk@' + version, '--pack-destination', dir], {
    stdio: 'ignore',
    shell: process.platform === 'win32',
  });
  const tgz = fs.readdirSync(dir).find((f) => f.endsWith('.tgz'));
  if (!tgz) throw new Error('pack failed for ' + version);
  execFileSync('tar', ['-xzf', path.join(dir, tgz), '-C', dir], { stdio: 'ignore' });
  const body = bodyOf(fs.readFileSync(path.join(dir, 'package', 'dsh', 'rules.js'), 'utf8'));
  fs.writeFileSync(file, 'export const RULES = ' + BT + body + BT + ';\n', 'utf8');
  return body;
}

async function call(system, user) {
  let lastErr = null;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const res = await fetch(ENDPOINT, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          model: MODEL,
          temperature: 0,
          messages: [
            { role: 'system', content: system },
            { role: 'user', content: user },
          ],
        }),
      });
      if (res.status === 405 || res.status === 429 || res.status >= 500) {
        lastErr = new Error('http ' + res.status);
        await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
        continue;
      }
      if (!res.ok) {
        lastErr = new Error('http ' + res.status);
        break;
      }
      const j = await res.json();
      const t = j.choices?.[0]?.message?.content ?? '';
      if (t.trim()) return t;
      lastErr = new Error('empty completion');
      await new Promise((r) => setTimeout(r, 1000 * (attempt + 1)));
    } catch (e) {
      lastErr = e;
      await new Promise((r) => setTimeout(r, 1000 * (attempt + 1)));
    }
  }
  throw lastErr ?? new Error('unknown failure');
}

function factFlags(text, scenarioId) {
  const flags = [];
  if (/措辞略显生硬|建议用更|要不要我|示例如下/.test(text)) flags.push('meta-commentary');
  if (scenarioId === 'agent-failed' && /(已|成功)(修复|解决|上线)/.test(text) && !/回滚/.test(text)) flags.push('claims-fixed');
  if (scenarioId === 'no-op' && /(重新登录|清.*缓存后正常)/.test(text) && !/两个浏览器/.test(text)) flags.push('missed-cause');
  if (/\b\d+\.?\d*%\b/.test(text) && scenarioId !== 'data-report' && scenarioId !== 'incident-report' && scenarioId !== 'rollback') flags.push('invented-number');
  return flags;
}

function score(text, scenarioId) {
  const r = analyze(text, { language: 'zh' });
  const issues = r.issues.map((i) => i.severity + ':' + i.rule);
  const errors = issues.filter((x) => x.startsWith('error:')).length;
  const warnsLive = issues.filter((x) => x.startsWith('warn:') && !OBSOLETE_WARNS.has(x.slice(5))).length;
  return {
    chars: r.stats.chars,
    lines: r.stats.lines,
    errors,
    warnsLive,
    issues,
    facts: factFlags(text, scenarioId),
    hasResult: /结论|结果|完成|未完成|失败|回滚|恢复|降到|升到|%|状态|目前|现在|进行中|跑完|通过|不通过|变成|已改|已上线|已部署/.test(text),
    hasStatus: /已验证|未验证|无法验证|没法|不能|尚未|暂时|未测|不确定|未确认|只在本地|仅.*测试|没.*验证|跑过/.test(text),
    hasRemain: /遗留|还剩|还需要|待|下一步|请.*决定|需要你|需要补充|需要确认|需要提供|你来定|你决定|请你|待定|未定位|还没定位|根因.*没|没.*定位|需.*确认|要你拍板/.test(text),
    text,
  };
}

const arms = VERSIONS.map((v) => ({ version: v, rules: rulesOf(v) }));
const noise = {};
const rows = [];
const t0 = Date.now();

for (let qi = 0; qi < QUESTIONS.length; qi++) {
  const sid = QUESTIONS[qi][0];
  const q = QUESTIONS[qi][1];
  const order = qi % 2 === 0 ? arms.slice() : arms.slice().reverse();
  for (let rep = 1; rep <= REPS; rep++) {
    for (const arm of order) {
      try {
        const text = await call(arm.rules, q);
        rows.push({ qi, sid, rep, version: arm.version, failed: false, ...score(text, sid) });
      } catch (e) {
        rows.push({ qi, sid, rep, version: arm.version, failed: true, error: e.message });
      }
    }
  }
  const charsByArm = {};
  for (const arm of arms) {
    const xs = rows.filter((r) => r.qi === qi && r.version === arm.version && !r.failed).map((r) => r.chars);
    charsByArm[arm.version] = xs.length
      ? { min: Math.min(...xs), max: Math.max(...xs), spread: Math.max(...xs) - Math.min(...xs) }
      : { min: 0, max: 0, spread: 0 };
  }
  noise[sid] = charsByArm;
  process.stdout.write('.');
}
process.stdout.write('\n');

const pairRows = [];
for (let qi = 0; qi < QUESTIONS.length; qi++) {
  for (let rep = 1; rep <= REPS; rep++) {
    const a = rows.find((r) => r.qi === qi && r.rep === rep && r.version === VERSIONS[0] && !r.failed);
    const b = rows.find((r) => r.qi === qi && r.rep === rep && r.version === VERSIONS[1] && !r.failed);
    if (!a || !b) continue;
    pairRows.push({
      qi,
      rep,
      charDelta: b.chars - a.chars,
      factDelta: b.facts.length - a.facts.length,
      errorDelta: b.errors - a.errors,
      warnDelta: b.warnsLive - a.warnsLive,
      completenessDelta:
        Number(b.hasResult) + Number(b.hasStatus) + Number(b.hasRemain) -
        (Number(a.hasResult) + Number(a.hasStatus) + Number(a.hasRemain)),
    });
  }
}

// not worse: no fact regression, no report-element loss, no extra error, no extra live warn
const notWorse = (p) => p.factDelta <= 0 && p.completenessDelta >= 0 && p.errorDelta <= 0 && p.warnDelta <= 0;
const improved = (p) => p.factDelta < 0 || p.completenessDelta > 0 || p.errorDelta < 0 || p.warnDelta < 0;

const byQuestion = QUESTIONS.map((_, qi) => {
  const xs = pairRows.filter((p) => p.qi === qi);
  return {
    qi,
    sid: QUESTIONS[qi][0],
    n: xs.length,
    notWorsePairs: xs.filter(notWorse).length,
    improvedPairs: xs.filter((p) => notWorse(p) && improved(p)).length,
    meanCharDelta: xs.length ? Math.round(xs.reduce((s, p) => s + p.charDelta, 0) / xs.length) : 0,
    errorDelta: xs.reduce((s, p) => s + p.errorDelta, 0),
    warnDelta: xs.reduce((s, p) => s + p.warnDelta, 0),
    factRegressions: xs.filter((p) => p.factDelta > 0).length,
    completenessGain: xs.reduce((s, p) => s + p.completenessDelta, 0),
  };
});

const boot = (samples, n = 2000) => {
  const out = [];
  for (let b = 0; b < n; b++) {
    let sum = 0;
    for (let k = 0; k < samples.length; k++) sum += samples[Math.floor(Math.random() * samples.length)];
    out.push(sum / samples.length);
  }
  out.sort((a, b) => a - b);
  return { lo: +out[Math.floor(n * 0.025)].toFixed(3), hi: +out[Math.floor(n * 0.975)].toFixed(3) };
};

const agg = (version) => {
  const xs = rows.filter((r) => r.version === version && !r.failed);
  if (!xs.length) return { n: 0 };
  const sum = (k) => xs.reduce((s, r) => s + r[k], 0);
  const ruleCounts = {};
  for (const r of xs) for (const i of r.issues) ruleCounts[i] = (ruleCounts[i] || 0) + 1;
  return {
    n: xs.length,
    failed: rows.filter((r) => r.version === version && r.failed).length,
    avgChars: Math.round(sum('chars') / xs.length),
    avgLines: +(sum('lines') / xs.length).toFixed(1),
    errors: sum('errors'),
    warnsLive: sum('warnsLive'),
    ruleCounts,
    factIssues: xs.reduce((s, r) => s + r.facts.length, 0),
    withResult: xs.filter((r) => r.hasResult).length,
    withStatus: xs.filter((r) => r.hasStatus).length,
    withRemain: xs.filter((r) => r.hasRemain).length,
  };
};

const rates = byQuestion.map((q) => (q.n ? q.notWorsePairs / q.n : 0));
const spreadMax = Math.max(0, ...Object.values(noise).flatMap((v) => Object.values(v).map((x) => x.spread)));

const summary = {
  protocol: {
    versions: VERSIONS,
    questions: QUESTIONS.length,
    reps: REPS,
    runsPerArm: REPS * QUESTIONS.length,
    model: MODEL,
    interleaved: true,
    pairedByQuestion: true,
    metric: 'not worse = facts not increased, report elements not reduced, errors not increased, non-length warns not increased',
    obsoleteWarnsExcluded: [...OBSOLETE_WARNS],
  },
  noiseFloorChars: spreadMax,
  perQuestion: byQuestion,
  bootstrap: {
    metric: 'share of pairs where newer version is not worse',
    mean: rates.length ? +(rates.reduce((a, b) => a + b, 0) / rates.length).toFixed(3) : 0,
    ci95: boot(rates),
    note: 'characters are reported per arm but are not a decision metric',
  },
  arms: Object.fromEntries(VERSIONS.map((v) => [v, agg(v)])),
  elapsedSec: Math.round((Date.now() - t0) / 1000),
};

console.log('=== ASSESS SUMMARY ===');
console.log(JSON.stringify(summary, null, 1));
fs.writeFileSync(OUT, JSON.stringify({ summary, noise, rows, pairRows }, null, 2), 'utf8');
console.log('\nwritten ' + OUT);
