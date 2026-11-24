// 从结构化数据构造实验包：生成请求与评价材料严格分离
// 输入：eval/items.jsonl（结构化字段）+ dsh/styles.js（各臂系统提示）
// 输出：experiments/packages/{arm}/{id}.json  (生成输入)
//       experiments/sealed/{id}.json         (评价材料，生成时绝不交给模型)
import fs from 'node:fs';
import path from 'node:path';
import { RULES } from '../dsh/rules.js';
import { ARMS, ARM_NOTES } from '../dsh/styles.js';

const OUT_PKG = 'experiments/packages';
const OUT_SEALED = 'experiments/sealed';

// 场景定义：覆盖锚点组合的四种情况，按固定规则挑，不手工挑选
const SCENARIOS = [
  { kind: 'files-and-failures', pick: (x) => has(x, 'modified_files') && has(x, 'tool_failures') },
  { kind: 'files-only', pick: (x) => has(x, 'modified_files') && !has(x, 'tool_failures') },
  // 没有"零锚点"样本是数据决定的：评估语料只收可核对轮次，每项至少有一类锚点
  { kind: 'failures-only', pick: (x) => !has(x, 'modified_files') && has(x, 'tool_failures') },
];

function has(item, kind) {
  return item.facts.some((f) => f.kind === kind);
}

const items = fs
  .readFileSync('eval/items.jsonl', 'utf8')
  .split(/\r?\n/)
  .filter(Boolean)
  .map((l) => JSON.parse(l));

const chosen = [];
for (const s of SCENARIOS) {
  const hit = items.find((x) => s.pick(x) && !chosen.some((c) => c.item.id === x.id));
  if (!hit) throw new Error('找不到满足场景的样本：' + s.kind);
  chosen.push({ kind: s.kind, item: hit });
}

const arms = Object.keys(ARMS);
const promptOf = (arm) => (arm === 'v6-rules' ? RULES : ARMS[arm]);

fs.rmSync(OUT_PKG, { recursive: true, force: true });
fs.rmSync(OUT_SEALED, { recursive: true, force: true });
fs.mkdirSync(OUT_PKG, { recursive: true });
fs.mkdirSync(OUT_SEALED, { recursive: true });

const manifest = { arms: [], scenarios: [], context: {}, packages: [], sealed: [] };

for (const arm of arms) {
  fs.mkdirSync(path.join(OUT_PKG, arm), { recursive: true });
  manifest.arms.push({ arm, note: ARM_NOTES[arm], systemPromptChars: promptOf(arm).length });
}

for (const { kind, item } of chosen) {
  manifest.scenarios.push({ id: item.id, kind });
  // 生成时可见的上下文：真实任务的必要信息，不含"必须传达"这类评价项
  manifest.context[item.id] = { task: item.task, sessionProject: item.project };

  // 封存：只在评价阶段使用
  const sealed = {
    id: item.id,
    kind,
    task: item.task,
    facts: item.facts,
    must_convey: item.must_convey,
    questions: item.questions,
    referenceReport: item.referenceReport,
    provenance: item.provenance,
  };
  fs.writeFileSync(path.join(OUT_SEALED, item.id + '.json'), JSON.stringify(sealed, null, 2));
  manifest.sealed.push(item.id);

  for (const arm of arms) {
    const pkg = {
      arm,
      scenario: item.id,
      scenarioKind: kind,
      systemPrompt: promptOf(arm),
      userRequest: item.task,
      // 只给任务本身；事实锚点、必须传达、参考报告一律不在这里出现
      outputContract: '只输出你会实际发给用户的回复正文，不要输出分析过程、不要重复请求内容。',
    };
    fs.writeFileSync(path.join(OUT_PKG, arm, item.id + '.json'), JSON.stringify(pkg, null, 2));
    manifest.packages.push(path.join(OUT_PKG, arm, item.id + '.json'));
  }
}

fs.writeFileSync('experiments/manifest.json', JSON.stringify(manifest, null, 2));
console.log(JSON.stringify({ arms: arms.length, scenarios: manifest.scenarios, packages: manifest.packages.length, sealed: manifest.sealed.length }, null, 2));
