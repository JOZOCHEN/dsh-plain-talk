// 通用实验包构造函数：生成输入与评价材料分离
// 用法：node experiments/build-round.mjs --scenarios <file> --exec <dir> --out <dir> --arms a,b,c
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { RULES } from '../dsh/rules.js';
import { ARMS, ARM_NOTES } from '../dsh/styles.js';

const arg = (name, def) => {
  const i = process.argv.indexOf('--' + name);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : def;
};

const SCEN = arg('scenarios');
const EXEC = arg('exec');
const ROOT = arg('out');
const ARM_LIST = arg('arms', 'v6-rules,examples-v2').split(',').map((s) => s.trim()).filter(Boolean);
if (!SCEN || !EXEC || !ROOT) {
  console.error('需要 --scenarios --exec --out');
  process.exit(2);
}

const PKG = path.join(ROOT, 'packages');
const SEALED = path.join(ROOT, 'sealed');
const REQ = path.join(ROOT, 'requests');

const promptOf = (arm) => (arm === 'v6-rules' ? RULES : ARMS[arm]);
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex').slice(0, 16);
const fail = (m) => {
  console.error('ASSERT_FAIL ' + m);
  process.exit(1);
};

for (const arm of ARM_LIST) {
  if (arm !== 'v6-rules' && !ARMS[arm]) fail('未知臂: ' + arm);
}

const scen = JSON.parse(fs.readFileSync(SCEN, 'utf8'));
const items = fs.readFileSync('eval/items.jsonl', 'utf8').split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
const verified = JSON.parse(fs.readFileSync(path.join(EXEC, 'facts.json'), 'utf8'));

// 只重建生成输入与评价材料；已生成的回复在 out/ 下，绝不能被这里删掉
for (const d of [PKG, SEALED, REQ]) {
  fs.rmSync(d, { recursive: true, force: true });
  fs.mkdirSync(d, { recursive: true });
}
if (fs.existsSync(path.join(ROOT, 'out'))) {
  const done = fs.readdirSync(path.join(ROOT, 'out')).filter((f) => f !== 'run-log.jsonl');
  if (done.length && !process.argv.includes('--allow-existing-out')) {
    fail('out/ 下已有生成结果（' + done.join(',') + '），需要 --allow-existing-out 才继续');
  }
}

const records = [];

for (const sc of scen.scenarios) {
  const it = items.find((x) => x.id === sc.id);
  if (!it) fail('语料里找不到 ' + sc.id);
  const vf = verified[sc.id];
  if (!vf) fail('缺少执行记录事实: ' + sc.id);

  const origFiles = (it.facts.find((f) => f.kind === 'modified_files') || {}).values || [];
  const origFails = (it.facts.find((f) => f.kind === 'tool_failures') || {}).value;

  fs.writeFileSync(
    path.join(SEALED, sc.id + '.json'),
    JSON.stringify(
      {
        id: sc.id,
        kind: sc.kind,
        task: it.task,
        facts_verified: {
          tool_failures: vf.tool_failures,
          modified_files: vf.modified_files,
          code_writes: vf.code_writes || 0,
          writes_unresolved: Boolean(vf.writes_unresolved),
        },
        facts_original: it.facts,
        factCorrections: [
          origFiles.length !== vf.modified_files.length
            ? { field: 'modified_files', before: origFiles, after: vf.modified_files, reason: '原统计把读取过的文件也算作改动，改用写入类工具的实际命中清单' }
            : null,
          origFails !== vf.tool_failures ? { field: 'tool_failures', before: origFails, after: vf.tool_failures, reason: '与执行记录同源的重算值' } : null,
        ].filter(Boolean),
        must_convey: it.must_convey,
        questions: it.questions,
        referenceReport: it.referenceReport,
      },
      null,
      2
    )
  );

  const execFile = path.join(EXEC, sc.id + '.md');
  if (!fs.existsSync(execFile)) fail('缺少执行记录: ' + execFile);
  const execRecord = fs.readFileSync(execFile, 'utf8').trim();

  for (const arm of ARM_LIST) {
    const prompt = promptOf(arm);
    const pkg = { arm, scenario: sc.id, scenarioKind: sc.kind, systemPrompt: prompt, userRequest: it.task };
    fs.writeFileSync(path.join(PKG, arm + '__' + sc.id + '.json'), JSON.stringify(pkg, null, 2));

    // 生成前断言
    if (pkg.systemPrompt !== prompt) fail('prompt_mismatch ' + arm);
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

    // 评价材料不得进入请求：文件名会出现在执行记录里，那是任务输入，不算泄漏
    const joined = prompt + '\n' + user;
    const leaks = [];
    for (const m of ['must_convey', '必须传达', '必须点名', '必须说明', 'referenceReport', '当时的真实报告', '这次改了哪些文件', '有没有失败']) {
      if (joined.includes(m)) leaks.push('marker:' + m);
    }
    for (const mc of it.must_convey || []) if (joined.includes(mc)) leaks.push('must_convey_verbatim:' + mc.slice(0, 20));
    if (it.referenceReport && joined.includes(it.referenceReport.slice(0, 60))) leaks.push('reference_head');
    if (leaks.length) fail('evaluation_material_leaked ' + arm + '/' + sc.id + ' :: ' + leaks.join(' | '));

    if (!user.includes('- 工具调用总次数')) fail('exec_record_missing ' + arm + '/' + sc.id);

    fs.writeFileSync(path.join(REQ, arm + '__' + sc.id + '.txt'), user);
    records.push({
      arm,
      scenario: sc.id,
      kind: sc.kind,
      requestFile: path.join(REQ, arm + '__' + sc.id + '.txt'),
      armBodySha: sha(prompt),
      taskSha: sha(it.task),
      execSha: sha(execRecord),
      userChars: user.length,
    });
  }
}

fs.writeFileSync(
  path.join(ROOT, 'manifest.json'),
  JSON.stringify(
    {
      arms: ARM_LIST.map((a) => ({ arm: a, note: ARM_NOTES[a], promptChars: promptOf(a).length })),
      scenarios: scen.scenarios.map((s) => ({ id: s.id, kind: s.kind })),
      requests: records,
    },
    null,
    2
  )
);

console.log(JSON.stringify({ arms: ARM_LIST, scenarios: scen.scenarios.map((s) => s.id), requests: records.length }, null, 2));
