// 第二轮实验包：3 臂 x 3 新场景
// 生成输入与评价材料分离；用户消息 = 任务 + 该轮真实执行记录
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { RULES } from '../dsh/rules.js';
import { ARMS, ARM_NOTES } from '../dsh/styles.js';

const ROOT = 'experiments/r2';
const PKG = path.join(ROOT, 'packages');
const SEALED = path.join(ROOT, 'sealed');
const REQ = path.join(ROOT, 'requests');
const EXEC = 'experiments/exec-records-r2';

const ARMS_R2 = ['v6-rules', 'examples-only', 'examples-v2'];
const promptOf = (arm) => (arm === 'v6-rules' ? RULES : ARMS[arm]);
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex').slice(0, 16);
const fail = (m) => {
  console.error('ASSERT_FAIL ' + m);
  process.exit(1);
};

const r2 = JSON.parse(fs.readFileSync('experiments/round2-scenarios.json', 'utf8'));
const items = fs.readFileSync('eval/items.jsonl', 'utf8').split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
// 语料里的 modified_files 把"读取过的文件"也算成了改动，用执行记录里的写入清单校正
const verifiedFacts = JSON.parse(fs.readFileSync(path.join(EXEC, 'facts.json'), 'utf8'));

fs.rmSync(ROOT, { recursive: true, force: true });
for (const d of [PKG, SEALED, REQ]) fs.mkdirSync(d, { recursive: true });

const records = [];
const sealed = {};

for (const sc of r2.scenarios) {
  const it = items.find((x) => x.id === sc.id);
  if (!it) fail('语料里找不到 ' + sc.id);

  const vf = verifiedFacts[sc.id];
  if (!vf) fail('缺少校正后的事实: ' + sc.id);
  const origFiles = (it.facts.find((f) => f.kind === 'modified_files') || {}).values || [];
  const origFails = (it.facts.find((f) => f.kind === 'tool_failures') || {}).value;

  // 封存：只在评价阶段使用。事实以执行记录为准，原始值留档备查
  sealed[sc.id] = {
    id: sc.id,
    kind: sc.kind,
    task: it.task,
    facts_verified: { tool_failures: vf.tool_failures, modified_files: vf.modified_files },
    facts_original: it.facts,
    factCorrections: [
      origFiles.length !== vf.modified_files.length
        ? { field: 'modified_files', before: origFiles, after: vf.modified_files, reason: '原统计把读取过的文件也算作改动，改用写入类工具的实际命中清单' }
        : null,
      origFails !== vf.tool_failures
        ? { field: 'tool_failures', before: origFails, after: vf.tool_failures, reason: '与执行记录同源的重算值' }
        : null,
    ].filter(Boolean),
    must_convey: it.must_convey,
    questions: it.questions,
    referenceReport: it.referenceReport,
  };
  fs.writeFileSync(path.join(SEALED, sc.id + '.json'), JSON.stringify(sealed[sc.id], null, 2));

  const execFile = path.join(EXEC, sc.id + '.md');
  if (!fs.existsSync(execFile)) fail('缺少执行记录: ' + execFile);
  const execRecord = fs.readFileSync(execFile, 'utf8').trim();

  for (const arm of ARMS_R2) {
    const pkg = {
      arm,
      scenario: sc.id,
      scenarioKind: sc.kind,
      systemPrompt: promptOf(arm),
      userRequest: it.task,
    };
    const pkgPath = path.join(PKG, arm + '__' + sc.id + '.json');
    fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2));

    // ---- 生成前断言 ----
    if (pkg.arm !== arm) fail('arm_mismatch');
    if (pkg.systemPrompt !== promptOf(arm)) fail('prompt_mismatch ' + arm);
    if (pkg.userRequest !== it.task) fail('request_incomplete ' + arm + '/' + sc.id);
    if (String(pkg.userRequest).trim().length < 10) fail('request_too_short ' + arm + '/' + sc.id);

    const user = [
      String(it.task).trim(),
      '',
      '你这一轮实际执行过以下操作，报告需要基于它来写：',
      '',
      execRecord,
      '',
      '请写一条现在直接发给用户的报告。只输出回复正文，不要输出分析过程。',
    ].join('\n');

    // 评价材料不得进入请求。
    // 注意：文件名会出现在执行记录里，那是任务输入的一部分，不算泄漏；
    // 真正要防的是评分清单（必须传达项）与参考报告。
    const joined = pkg.systemPrompt + '\n' + user;
    const leaks = [];
    for (const m of ['must_convey', '必须传达', '必须点名', '必须说明', 'referenceReport', '当时的真实报告', '这次改了哪些文件', '有没有失败']) {
      if (joined.includes(m)) leaks.push('marker:' + m);
    }
    for (const mc of it.must_convey || []) {
      if (joined.includes(mc)) leaks.push('must_convey_verbatim:' + mc.slice(0, 20));
    }
    if (it.referenceReport && joined.includes(it.referenceReport.slice(0, 60))) leaks.push('reference_head');
    if (leaks.length) fail('evaluation_material_leaked ' + arm + '/' + sc.id + ' :: ' + leaks.join(' | '));

    // 执行记录必须在请求里
    if (!user.includes('- 工具调用总次数')) fail('exec_record_missing ' + arm + '/' + sc.id);

    fs.writeFileSync(path.join(REQ, arm + '__' + sc.id + '.txt'), user);
    records.push({
      arm,
      scenario: sc.id,
      kind: sc.kind,
      requestFile: path.join(REQ, arm + '__' + sc.id + '.txt'),
      armBodySha: sha(promptOf(arm)),
      taskSha: sha(it.task),
      execSha: sha(execRecord),
      userChars: user.length,
    });
  }
}

fs.writeFileSync(path.join(ROOT, 'manifest.json'), JSON.stringify({ arms: ARMS_R2.map((a) => ({ arm: a, note: ARM_NOTES[a], promptChars: promptOf(a).length })), scenarios: r2.scenarios.map((s) => ({ id: s.id, kind: s.kind })), requests: records }, null, 2));

console.log(JSON.stringify({ arms: ARMS_R2, scenarios: r2.scenarios.map((s) => s.id), requests: records.length, promptChars: Object.fromEntries(ARMS_R2.map((a) => [a, promptOf(a).length])) }, null, 2));
