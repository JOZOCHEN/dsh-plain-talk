// 评估判据 v2
// 旧判据的三个硬伤，逐条改掉：
//   1) AND 门把 4 个维度压成 1 bit：方向、幅度全丢，且"任一变差即判差"没有零假设支撑
//   2) 零假设下 notWorse 期望既不是 1.0 也不是 0.5（置换检验给的是 0.42 量级），
//      所以"CI 越过 0.5 就算赢"这条门槛没有依据
//   3) 3 次重复被当成 3 个独立样本：重复是同一道题的测量重复，分析单元只能是题
//
// 新判据：
//   - 分析单元 = 题（n=questions）；重复先在同一题内平均
//   - 逐维报告配对差值的均值与 95%CI（t 分布，df=n-1），不合成单一 bit
//   - 判定 = 非劣性：每维一个事先声明的 margin，CI 下界 > -margin 才算非劣
//   - 四态分开：better / non-inferior / equivalent / worse / inconclusive / untested
//     "证据不足"绝不能被写成"更差"，"零方差"也绝不能被算成"通过"
//   - 样本量由 MDE 反推，不允许"跑到 CI 越过某条线为止"

const fs = require('fs');

const IN = process.argv[2] || 'test/assess-stage2.json';
const OUT = process.argv[3] || 'test/stage2-verdict.json';

// 事先声明的非劣性边界（绝对值，越小越严）。改动这里等于改验收标准，必须写进 CHANGELOG。
const MARGIN = {
  comp: 0.25,     // 报告三要素计数（满分 3）：平均最多掉 0.25 个要素
  err: 0.1,       // 每次回答的错误数
  warn: 0.1,      // 每次回答的有效告警数（length 告警两边都剔除，见下）
  logChars: 0.05, // 篇幅相对变化，5%
};

const data = JSON.parse(fs.readFileSync(IN, 'utf8'));
const rows = data.rows.filter((r) => !r.failed);
const VERSIONS = data.summary.protocol.versions;
const NQ = data.summary.protocol.questions;
const REPS = data.summary.protocol.reps;

// length 告警在 0.1.15 被有意取消，比较时两边都剔除，否则基线会用自己的上限判定自己违规
const liveWarn = (r) => (r.issues || []).filter((x) => x.indexOf('warn:') === 0 && x !== 'warn:length').length;
const comp = (r) => Number(r.hasResult) + Number(r.hasStatus) + Number(r.hasRemain);

// 冗余（filler）= check.js 已经判出来的寒暄、结尾征询、跨轮指代
const FILLER_CODES = new Set(['warn:preamble', 'warn:closer', 'error:backref']);
const fillerOf = (r) => (r.issues || []).filter((x) => FILLER_CODES.has(x)).length;

const mean = (xs) => xs.reduce((s, x) => s + x, 0) / xs.length;
const sd = (xs) => {
  const m = mean(xs);
  return Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / Math.max(1, xs.length - 1));
};
const T_TABLE = { 11: 2.201, 12: 2.179, 15: 2.131, 20: 2.086, 24: 2.064, 30: 2.042, 40: 2.021, 60: 2.0, 120: 1.98 };
const tCrit = (df) => T_TABLE[df] || 1.96;

// ---- 1. 按题聚合：重复视为测量重复，先平均 ----
const perQ = [];
for (let qi = 0; qi < NQ; qi++) {
  const A = [];
  const B = [];
  for (let rep = 1; rep <= REPS; rep++) {
    const a = rows.find((r) => r.qi === qi && r.rep === rep && r.version === VERSIONS[0]);
    const b = rows.find((r) => r.qi === qi && r.rep === rep && r.version === VERSIONS[1]);
    if (a && b) {
      A.push(a);
      B.push(b);
    }
  }
  if (!A.length) continue;
  const avg = (xs, f) => mean(xs.map(f));
  const charsA = avg(A, (r) => r.chars);
  const charsB = avg(B, (r) => r.chars);
  perQ.push({
    qi,
    sid: A[0].sid,
    reps: A.length,
    base: { comp: avg(A, comp), err: avg(A, (r) => r.errors), warn: avg(A, liveWarn), chars: charsA, facts: avg(A, (r) => r.facts.length), filler: avg(A, fillerOf) },
    next: { comp: avg(B, comp), err: avg(B, (r) => r.errors), warn: avg(B, liveWarn), chars: charsB, facts: avg(B, (r) => r.facts.length), filler: avg(B, fillerOf) },
    // log 比控制题目自身的长短，raw 差值会被长答案主导
    logChars: Math.log((charsB + 20) / (charsA + 20)),
  });
}

const n = perQ.length;
const tc = tCrit(n - 1);

const dimSpec = [
  { key: 'comp', margin: MARGIN.comp, higherIsWorse: false },
];

// 护栏：不要求证明非劣，只在区间确认显著变差时否决。
// 理由：这两维在 12 题下的测量分辨率（0.30 / 0.39）远大于 ±0.1 的边界，要求非劣等于要求不可能的结果。
const guardSpec = [
  { key: 'err', margin: MARGIN.err, higherIsWorse: true },
  { key: 'warn', margin: MARGIN.warn, higherIsWorse: true },
];

const evaluate = (spec) => {
  const xs = perQ.map((p) => (spec.key === 'logChars' ? p.logChars : p.next[spec.key] - p.base[spec.key]));
  const base = perQ.map((p) => p.base[spec.key === 'logChars' ? 'chars' : spec.key]);

  const m = mean(xs);
  const s = sd(xs);
  const se = s / Math.sqrt(n);
  const lo = m - tc * se;
  const hi = m + tc * se;

  // 统一折算到"越大越好"的坐标，判定逻辑只写一份
  const gMean = spec.higherIsWorse ? -m : m;
  const gLo = spec.higherIsWorse ? -hi : lo;
  const gHi = spec.higherIsWorse ? -lo : hi;

  // 零方差分两种：指标在题间根本不取值（死门），还是两臂输出完全一致（等价）
  const metricHasSpread = sd(base) > 1e-9 || sd(xs) > 1e-9;
  const zeroDelta = s < 1e-12 && Math.abs(m) < 1e-12;

  let verdict;
  if (zeroDelta && !metricHasSpread) verdict = 'untested';      // 这套题永远触发不了该维度
  else if (zeroDelta) verdict = 'equivalent';                    // 输出一致，且指标本身能取值
  else if (gLo > 0) verdict = 'better';
  else if (gLo > -spec.margin) verdict = 'non-inferior';
  else if (gHi < 0) verdict = 'worse';
  else verdict = 'inconclusive';                                 // 跨过边界：非劣没证成，也没证成更差

  return {
    dim: spec.key,
    meanDelta: +m.toFixed(4),
    sd: +s.toFixed(4),
    ci95: [+lo.toFixed(4), +hi.toFixed(4)],
    margin: spec.margin,
    goodDirectionMean: +gMean.toFixed(4),
    goodDirectionCI: [+gLo.toFixed(4), +gHi.toFixed(4)],
    verdict,
    // 80% 功效、双侧 0.05 下，n 道题能检出的最小效应
    mde80: +(2.8 * s / Math.sqrt(n)).toFixed(4),
    // 要检出当前观测效应需要多少道题；效应为 0 时无解
    nForObserved: Math.abs(m) < 1e-9 ? null : Math.ceil((2.8 * s / Math.abs(m)) ** 2),
  };
};

const results = dimSpec.map(evaluate);
const guardrails = guardSpec.map(evaluate);
const allDims = [...results, ...guardrails];

// ---- 1b. 诊断指标：只报告，不设门槛，不参与总体判定 ----
// 篇幅：取消上限本就是要允许长答案，用"平均长度不许涨"去卡它等于判死设计意图。
// 注水：沿用 check.js 已产出的告警，不新增一套正则；它是诊断项，不是验收项。
const diagnose = (key, values, note) => {
  const m = mean(values);
  const s = sd(values);
  const se = s / Math.sqrt(values.length);
  return {
    key,
    meanDelta: +m.toFixed(4),
    ci95: [+(m - tc * se).toFixed(4), +(m + tc * se).toFixed(4)],
    mde80: +(2.8 * s / Math.sqrt(values.length)).toFixed(4),
    gate: false,
    note,
  };
};
const diagnostics = [
  diagnose('logChars', perQ.map((q) => q.logChars), 'reply length ratio; informational only, no cap is enforced by design'),
  diagnose('filler', perQ.map((q) => q.next.filler - q.base.filler), 'count of preamble/closer/backref warnings; diagnostic only'),
];

// ---- 2. 死门检查：这套题能不能真的触发事实退化 ----
const factsNeverFires = perQ.every((p) => p.base.facts === 0 && p.next.facts === 0);
const deadGates = {
  facts: factsNeverFires,
  note: factsNeverFires
    ? 'factFlags never fires on this question set; the "facts must not regress" claim is unfalsifiable here'
    : 'facts dimension varies',
};

// ---- 3. 总体判定 ----
// 顺序很重要：显著更差 > 证据不足 > 有更好 > 仅非劣
const compResult = results.find((r) => r.dim === 'comp');
const alarm = guardrails.filter((r) => r.verdict === 'worse');
const untestedDims = allDims.filter((r) => r.verdict === 'untested').map((r) => r.dim);

let overall;
if (alarm.length) overall = 'worse';                                        // 护栏确认退化 -> 否决
else if (!compResult) overall = 'inconclusive';
else if (compResult.verdict === 'worse') overall = 'worse';
else if (compResult.verdict === 'inconclusive' || compResult.verdict === 'untested') overall = 'inconclusive';
else if (compResult.verdict === 'better') overall = 'better';
else overall = 'non-inferior';

// ---- 4. 样本量建议：按 MDE 反推，不按"跑到显著为止" ----
// ---- 5. 方差分解：决定"加题"还是"加重复" ----
// 重复是同一道题的测量重复，只有题数能真正买到精度；先算 within/between 再谈样本量。
const varOf = (xs) => {
  const m = mean(xs);
  return xs.reduce((s, x) => s + (x - m) ** 2, 0) / Math.max(1, xs.length - 1);
};
const alloc = {};
for (const r of allDims) {
  const xs = perQ.map((q) => (r.dim === 'logChars' ? q.logChars : q.next[r.dim] - q.base[r.dim]));
  const qMean = xs.reduce((s, x) => s + x, 0) / xs.length;
  let ssWithin = 0;
  let dfWithin = 0;
  for (const q of perQ) {
    const ds = [];
    for (let rep = 1; rep <= q.reps; rep++) {
      const a = rows.find((x) => x.qi === q.qi && x.rep === rep && x.version === VERSIONS[0]);
      const b = rows.find((x) => x.qi === q.qi && x.rep === rep && x.version === VERSIONS[1]);
      if (a && b) ds.push(r.dim === 'logChars' ? Math.log((b.chars + 20) / (a.chars + 20)) : (r.dim === 'comp' ? comp(b) - comp(a) : (r.dim === 'err' ? b.errors - a.errors : liveWarn(b) - liveWarn(a))));
    }
    const m = ds.reduce((s, x) => s + x, 0) / ds.length;
    for (const x of ds) { ssWithin += (x - m) ** 2; dfWithin += 1; }
  }
  const varWithin = ssWithin / Math.max(1, dfWithin);
  const betweenEst = varOf(xs) - varWithin / REPS;
  // between 估成负数说明题间信号低于测量噪声，这时只能用 R=1
  const varBetween = betweenEst > 0 ? betweenEst : 0;
  const eff = Math.abs(xs.reduce((s, x) => s + x, 0) / xs.length);
  alloc[r.dim] = {
    varWithin: +varWithin.toFixed(4),
    varBetween: +varBetween.toFixed(4),
    icc: +(varBetween / (varBetween + varWithin || 1)).toFixed(3),
    // 固定“生成次数”预算时 R=1 恒优于 R>1：同一题的重复不带来独立信号
    optimalRepsForFixedBudget: 1,
    betweenEstimable: betweenEst > 0,
    // 按 R=1 估算：要有多少道题才能检出当前观测到的效应
    questionsAtR1: eff < 1e-9 ? null : Math.ceil((2.8 ** 2) * (varBetween + varWithin) / (eff ** 2)),
  };
}

const mdeTable = [12, 24, 48, 96, 200].map((nn) => {
  const row = { questions: nn };
  for (const r of results) row[r.dim] = +(2.8 * r.sd / Math.sqrt(nn)).toFixed(3);
  return row;
});

const out = {
  generatedFrom: IN,
  note: 'analysis unit = question (reps averaged first); no AND-gate; per-dimension non-inferiority against pre-declared margins',
  versions: VERSIONS,
  questions: n,
  repsPerQuestion: REPS,
  margins: MARGIN,
  dimensions: results,
  guardrails,
  details: perQ.map((p) => ({
    qi: p.qi,
    sid: p.sid,
    reps: p.reps,
    base: Object.fromEntries(Object.entries(p.base).map(([k, v]) => [k, +v.toFixed(2)])),
    next: Object.fromEntries(Object.entries(p.next).map(([k, v]) => [k, +v.toFixed(2)])),
    logChars: +p.logChars.toFixed(3),
  })),
  deadGates,
  overall,
  untestedDims,
  mdeTable,
  diagnostics,
  varianceDecomposition: alloc,
  // 这套数只能当冒烟测试：题库是手写的 12 道题，不是从真实请求里抽样的样本，
  // 区间只描述这 12 道题，不能外推；也不能当发版验收。
  evidenceClass: 'smoke-test',
  samplingFrame: 'none: 12 hand-written probes from test/assess.mjs QUESTION_BANK; intervals describe these probes only',
  metricLimitation: 'comp/err/warn are produced by dsh/check.js, whose rules mirror the same spec the model follows: this measures compliance with our checklist, not reader utility',
  warnings: [
    'untested dimensions must not be counted as passing',
    'guardrails only veto on a confirmed regression; they do not require proof of non-inferiority',
    'length and filler are diagnostics: they never gate the verdict',
    'do not raise the question count until a CI crosses a line; pick the count from mdeTable for the effect size you care about',
    'margins are the acceptance criteria; changing one changes the release decision',
  ],
};

fs.writeFileSync(OUT, JSON.stringify(out, null, 2));
console.log(JSON.stringify({ overall, untestedDims, dimensions: results.map((r) => ({ dim: r.dim, mean: r.meanDelta, ci: r.ci95, verdict: r.verdict })) }, null, 2));
