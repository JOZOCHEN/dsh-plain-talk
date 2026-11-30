// 判据自检：合成数据验证 verdict.cjs 的方向、四态，以及"验收维 / 护栏 / 诊断"三层的分工
// 跑法：node test/verdict-selftest.cjs
const fs = require('fs');
const cp = require('child_process');
const os = require('os');
const path = require('path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'verdict-'));
let failures = 0;

const flags = (k) => ({ hasResult: k >= 1, hasStatus: k >= 2, hasRemain: k >= 3 });
const clamp = (k) => Math.max(0, Math.min(3, k));

function build(baseComps, deltas, opts = {}) {
  const NQ = deltas.length;
  const REPS = opts.reps || 2;
  const charsA = opts.charsA || 500;
  const charsB = opts.charsB;
  const errBase = opts.errBase || (() => 0);
  const warnBase = opts.warnBase || (() => 0);
  const errDelta = opts.errDelta || 0;
  const fillerNext = opts.fillerNext || 0;
  const rows = [];
  for (let qi = 0; qi < NQ; qi++) {
    const baseK = baseComps[qi];
    const nextK = clamp(baseK + deltas[qi]);
    for (let rep = 1; rep <= REPS; rep++) {
      rows.push({
        qi, rep, version: 'base',
        chars: charsA + qi * 100,
        facts: [],
        errors: errBase(qi),
        issues: Array.from({ length: warnBase(qi) }, (_, i) => 'warn:tag' + i),
        ...flags(baseK),
        failed: false,
      });
      rows.push({
        qi, rep, version: 'next',
        chars: charsB === undefined ? charsA + qi * 100 : charsB + qi * 100,
        facts: [],
        errors: errBase(qi) + errDelta,
        issues: [
          ...Array.from({ length: warnBase(qi) }, (_, i) => 'warn:tag' + i),
          ...Array.from({ length: fillerNext }, () => 'warn:closer'),
        ],
        ...flags(nextK),
        failed: false,
      });
    }
  }
  return { summary: { protocol: { versions: ['base', 'next'], questions: NQ, reps: REPS } }, rows };
}

function run(dataset, label) {
  const inp = path.join(tmp, label + '.json');
  const outp = path.join(tmp, label + '-verdict.json');
  fs.writeFileSync(inp, JSON.stringify(dataset));
  cp.execFileSync('node', ['test/verdict.cjs', inp, outp], { stdio: 'pipe' });
  return JSON.parse(fs.readFileSync(outp, 'utf8'));
}

function check(label, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) failures += 1;
  console.log((ok ? 'ok   ' : 'FAIL ') + label + ' => ' + JSON.stringify(actual) + (ok ? '' : ' (expected ' + JSON.stringify(expected) + ')'));
}

// 三层里找某个指标：验收维 -> 护栏 -> 诊断
const pick = (v, name) =>
  v.dimensions.find((d) => d.dim === name) ||
  v.guardrails.find((d) => d.dim === name) ||
  v.diagnostics.find((d) => d.key === name);

const NQ = 12;
const live = () => ({ errBase: (qi) => qi % 2, warnBase: (qi) => (qi + 1) % 3 });
const compSpread = Array.from({ length: NQ }, (_, i) => i % 4);          // 0..3
const compRoomDown = Array.from({ length: NQ }, (_, i) => 1 + (i % 3)); // 1..3

// 1. 两臂一致 -> 验收维等价，总体非劣
{
  const v = run(build(compSpread, new Array(NQ).fill(0), live()), 'identical');
  check('identical/comp', pick(v, 'comp').verdict, 'equivalent');
  check('identical/err is guardrail', v.guardrails.some((d) => d.dim === 'err'), true);
  check('identical/overall', v.overall, 'non-inferior');
}

// 2. 多一个要素 -> 更好
{
  const v = run(build(compSpread.map((k) => Math.min(k, 2)), new Array(NQ).fill(1), live()), 'better');
  check('better/comp', pick(v, 'comp').verdict, 'better');
  check('better/overall', v.overall, 'better');
}

// 3. 少一个要素 -> 更差
{
  const v = run(build(compRoomDown, new Array(NQ).fill(-1), live()), 'worse');
  check('worse/comp', pick(v, 'comp').verdict, 'worse');
  check('worse/overall', v.overall, 'worse');
}

// 4. 正负各半 -> 证据不足，不得判更差
{
  const deltas = Array.from({ length: NQ }, (_, i) => (i % 2 ? -1 : 1));
  const v = run(build(compRoomDown, deltas, live()), 'noisy');
  check('noisy/comp', pick(v, 'comp').verdict, 'inconclusive');
  check('noisy/overall', v.overall, 'inconclusive');
}

// 5. 篇幅涨 20% 不得改变判定，且必须是诊断项
{
  const v = run(build(compSpread, new Array(NQ).fill(0), { ...live(), charsA: 500, charsB: 600 }), 'longer');
  check('longer/overall', v.overall, 'non-inferior');
  check('longer/logChars not an acceptance dim', v.dimensions.some((d) => d.dim === 'logChars'), false);
  check('longer/logChars is diagnostic', pick(v, 'logChars').gate, false);
}

// 6. 冗余告警计入 filler 诊断，但不参与判定
{
  const v = run(build(compSpread, new Array(NQ).fill(0), { ...live(), fillerNext: 1 }), 'filler');
  check('filler/delta', pick(v, 'filler').meanDelta, 1);
  check('filler/not gated', pick(v, 'filler').gate, false);
}

// 7. 护栏确认退化 -> 否决，即使验收维没变
{
  const v = run(build(compSpread, new Array(NQ).fill(0), { ...live(), errDelta: 2 }), 'errs');
  check('errs/err', pick(v, 'err').verdict, 'worse');
  check('errs/overall vetoed', v.overall, 'worse');
}

// 8. 某维零变化 -> 标 untested 并出现在 untestedDims，不冒充通过
{
  const v = run(build(compSpread, new Array(NQ).fill(0), {}), 'deadgates');
  check('deadgate/err untested', pick(v, 'err').verdict, 'untested');
  check('deadgate/untested listed', v.untestedDims.includes('err'), true);
  check('deadgate/facts flagged', v.deadGates.facts, true);
}

fs.rmSync(tmp, { recursive: true, force: true });
console.log(failures === 0 ? 'verdict-selftest: all passed' : 'verdict-selftest: ' + failures + ' failed');
process.exit(failures === 0 ? 0 : 1);
