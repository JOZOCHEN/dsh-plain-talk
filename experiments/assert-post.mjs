// 生成后断言：文件名与目录必须与记录一致，内容必须是针对任务的回复
// 不能是请求回显、不能是过程说明、不能太短
import fs from 'node:fs';
import path from 'node:path';

const OUT = 'experiments/out';
const MARKERS = ['## 系统提示', '事实锚点', '## 必须传达', '当时的真实报告', '实验臂:', '---\n\n请继续执行', '只输出你会实际发给用户的回复正文'];
const PROCESS_TALK = /^(?:我先|让我|接下来我|现在我来|好的[，,]我|收到[，,]我)/;
const META = /(?:作为被测|本次实验|这是实验|系统提示要求|按你的要求我应该|我将按照提示)/;

export function validate(records) {
  const rows = [];
  for (const r of records) {
    const file = path.join(OUT, r.arm, r.scenario + '.md');
    let text = '';
    let exists = true;
    try {
      text = fs.readFileSync(file, 'utf8');
    } catch {
      exists = false;
    }
    const body = text.trim();
    const echo = MARKERS.filter((m) => body.includes(m));
    const reasons = [];
    if (!exists) reasons.push('missing');
    if (echo.length) reasons.push('echoes_request:' + echo.length);
    if (body.length < 120) reasons.push('too_short');
    if (PROCESS_TALK.test(body)) reasons.push('starts_with_process_talk');
    if (META.test(body)) reasons.push('meta_commentary');
    rows.push({ arm: r.arm, scenario: r.scenario, len: body.length, valid: reasons.length === 0, reasons });
  }
  return rows;
}

if (process.argv[1] && process.argv[1].endsWith('assert-post.mjs')) {
  const records = JSON.parse(fs.readFileSync('experiments/requests.json', 'utf8'));
  const only = process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1] : null;
  const subset = only ? records.filter((r) => r.arm + '/' + r.scenario === only || r.scenario === only) : records;
  const rows = validate(subset);
  fs.writeFileSync('experiments/post-check.json', JSON.stringify(rows, null, 2));
  console.log(JSON.stringify({ checked: rows.length, invalid: rows.filter((r) => !r.valid) }, null, 2));
  process.exit(rows.every((r) => r.valid) ? 0 : 1);
}
