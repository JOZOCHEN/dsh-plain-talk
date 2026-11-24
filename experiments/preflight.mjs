// 链路预检：三步全绿才允许批量生成
// ① 预检断言（实验包有效性） ② 路由验证（三类行为都能识别） ③ 试跑输出合法性
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';

const run = (args) => {
  try {
    return { code: 0, out: execFileSync('node', args, { encoding: 'utf8', maxBuffer: 1e7 }) };
  } catch (e) {
    return { code: e.status || 1, out: String(e.stdout || '') + String(e.stderr || '') };
  }
};

const steps = [];

const pre = run(['experiments/assert-pre.mjs']);
steps.push({ step: 'pre-assert', ok: pre.code === 0, detail: pre.code === 0 ? JSON.parse(pre.out).asserted + ' 份请求断言通过' : pre.out.slice(0, 300) });

const routing = [];
for (const mode of ['normal', 'wrong-path', 'echo']) {
  const r = run(['experiments/routing-test.mjs', mode]);
  routing.push({ mode, ok: r.code === 0 });
}
steps.push({ step: 'routing', ok: routing.every((r) => r.ok), detail: routing });

let pilotOk = false;
let pilotDetail = '没有试跑输出';
const reqFile = 'experiments/requests/PILOT.txt';
if (fs.existsSync('experiments/out/pilot/pilot.md')) {
  // 试跑不在 requests.json 里，直接按同一套规则校验这一份
  const { validate } = await import('./assert-post.mjs');
  const rows = validate([{ arm: 'pilot', scenario: 'pilot' }]);
  pilotOk = rows[0].valid;
  pilotDetail = rows[0];
} else if (fs.existsSync('experiments/pilot-result.json')) {
  pilotOk = false;
  pilotDetail = '试跑子代理未产出文件：' + fs.readFileSync('experiments/pilot-result.json', 'utf8').slice(0, 200);
}
steps.push({ step: 'pilot', ok: pilotOk, detail: pilotDetail });

const allGreen = steps.every((s) => s.ok);
fs.writeFileSync('experiments/preflight.json', JSON.stringify({ allGreen, steps }, null, 2));
console.log(JSON.stringify({ allGreen, steps }, null, 2));
process.exit(allGreen ? 0 : 1);
