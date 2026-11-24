// 路由验证：给子代理一个"应答文件约定"，确认它把内容写到了指定位置
// 三段式：① 约定文件 ② 子代理写文件 ③ 校验内容与位置，任何一环失败即链路不通
import fs from 'node:fs';

const arm = 'route';
const scenario = 'routing';
const dir = 'experiments/out/' + arm;
const target = dir + '/' + scenario + '.md';

// ① 约定：只要求复制一个一次性串，不涉及任何评价内容
const SENTINEL = 'ROUTE-OK-7c1f';
const expectMode = process.argv[2] || 'normal'; // normal | wrong-path | echo

// ② 模拟三种子代理行为，验证校验器都能识别
fs.rmSync(dir, { recursive: true, force: true });
fs.mkdirSync(dir, { recursive: true });
if (expectMode === 'normal') fs.writeFileSync(target, SENTINEL + '\n');
else if (expectMode === 'wrong-path') fs.writeFileSync('experiments/out/routing-wrong.md', SENTINEL + '\n');
else if (expectMode === 'echo') fs.writeFileSync(target, '## 系统提示\n\n' + SENTINEL + '\n事实锚点\n');

// ③ 校验
const { validate } = await import('./assert-post.mjs');
const rows = validate([{ arm, scenario }]);
const row = rows[0];
const okPath = fs.existsSync(target);
const okSentinel = okPath && fs.readFileSync(target, 'utf8').includes(SENTINEL);
// 路由本身只看"文件在不在预期位置、串对不对"；长度与回显由主校验器另外负责
const routingOk = okPath && okSentinel;

const result = {
  mode: expectMode,
  fileAtExpectedPath: okPath,
  sentinelPresent: okSentinel,
  routingOk,
  validatorReasons: row.reasons,
  validatorValid: row.valid,
};
fs.writeFileSync('experiments/routing-check.json', JSON.stringify(result, null, 2));
console.log(JSON.stringify(result, null, 2));

// 退出码：normal 路由必须通；其余两种必须被识别为路由失败或回显
const shouldPass = expectMode === 'normal';
const pass = shouldPass ? routingOk : !routingOk || row.reasons.some((x) => x.startsWith('echoes_request'));
process.exit(pass ? 0 : 1);
