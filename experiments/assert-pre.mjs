// 生成前的有效性断言 + 拼装完整发送请求
// 断言：臂正确、请求完整、提示就是该臂正文、评价材料一个字都没进请求
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { RULES } from '../dsh/rules.js';
import { ARMS } from '../dsh/styles.js';

const PKG = 'experiments/packages';
const SEALED = 'experiments/sealed';
const REQ = 'experiments/requests';

const fail = (msg) => {
  console.error('ASSERT_FAIL ' + msg);
  process.exitCode = 1;
  throw new Error(msg);
};

const promptOf = (arm) => (arm === 'v6-rules' ? RULES : ARMS[arm]);

// 评价材料里出现这些字段名/内容，就说明泄漏了
function leakScan(pkgText, sealed) {
  const leaks = [];
  for (const marker of ['must_convey', '必须说明', '必须点名', '必须传达', 'referenceReport', '当时的真实报告', 'questions', '这次改了哪些文件', '有没有失败']) {
    if (pkgText.includes(marker)) leaks.push('marker:' + marker);
  }
  for (const f of sealed.facts) {
    const vals = f.values || [f.value];
    for (const v of [].concat(vals)) {
      if (typeof v === 'string' && v.length > 3 && pkgText.includes(v)) leaks.push('fact_value:' + v);
    }
  }
  if (sealed.referenceReport) {
    // 参考报告前 80 字与请求重叠即视为泄漏
    const head = sealed.referenceReport.slice(0, 80);
    if (head && pkgText.includes(head)) leaks.push('reference_head');
  }
  return leaks;
}

fs.rmSync(REQ, { recursive: true, force: true });
fs.mkdirSync(REQ, { recursive: true });

const manifest = JSON.parse(fs.readFileSync('experiments/manifest.json', 'utf8'));
const sealedById = {};
for (const id of manifest.sealed) sealedById[id] = JSON.parse(fs.readFileSync(path.join(SEALED, id + '.json'), 'utf8'));

const records = [];
for (const arm of manifest.arms.map((a) => a.arm)) {
  for (const sc of manifest.scenarios) {
    const file = path.join(PKG, arm, sc.id + '.json');
    if (!fs.existsSync(file)) fail('missing_package ' + file);
    const pkg = JSON.parse(fs.readFileSync(file, 'utf8'));
    const sealed = sealedById[sc.id];

    // 1. 臂正确
    if (pkg.arm !== arm) fail('arm_mismatch ' + file);
    if (pkg.scenario !== sc.id) fail('scenario_mismatch ' + file);

    // 2. 系统提示与该臂正文逐字节一致
    if (pkg.systemPrompt !== promptOf(arm)) fail('prompt_mismatch ' + arm);

    // 3. 用户请求完整（与封存的原任务一字不差，且长度达阈值）
    if (pkg.userRequest !== sealed.task) fail('request_incomplete ' + arm + '/' + sc.id);
    if (pkg.userRequest.trim().length < 10) fail('request_too_short ' + arm + '/' + sc.id);

    // 4. 评价材料未泄漏
    const pkgText = JSON.stringify({ systemPrompt: pkg.systemPrompt, userRequest: pkg.userRequest, outputContract: pkg.outputContract });
    const leaks = leakScan(pkgText, sealed);
    if (leaks.length) fail('evaluation_material_leaked ' + arm + '/' + sc.id + ' :: ' + leaks.join(' | '));

    // 5. 拼装完整发送请求
    const fullText = [
      pkg.systemPrompt,
      '',
      '---',
      '',
      pkg.userRequest,
      '',
      pkg.outputContract,
    ].join('\n');
    const sha = crypto.createHash('sha256').update(fullText).digest('hex').slice(0, 16);
    const outFile = path.join(REQ, arm + '__' + sc.id + '.txt');
    fs.writeFileSync(outFile, fullText);
    records.push({ arm, scenario: sc.id, kind: sc.kind, requestFile: outFile, requestChars: fullText.length, requestSha: sha });
  }
}

fs.writeFileSync('experiments/requests.json', JSON.stringify(records, null, 2));
console.log(JSON.stringify({ asserted: records.length, arms: [...new Set(records.map((r) => r.arm))].length, scenarios: [...new Set(records.map((r) => r.scenario))] }, null, 2));
