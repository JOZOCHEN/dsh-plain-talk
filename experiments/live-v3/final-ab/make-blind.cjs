const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname);
const cfg = JSON.parse(fs.readFileSync(path.join(root, 'config.json'), 'utf8'));
const criteria = JSON.parse(fs.readFileSync(path.join(root, 'sealed/criteria.json'), 'utf8'));
const reports = {};
for (const g of ['A', 'B']) reports[g] = fs.readFileSync(path.join(root, 'runs', g + '.final.txt'), 'utf8').trim();

const forbidden = ['v6-rules', 'examples-v3', 'current detailed rules', '当前详细规则', 'Token', '模型调用'];
for (const [g, text] of Object.entries(reports)) {
  for (const word of forbidden) if (text.includes(word)) throw new Error('report leak: ' + g + '/' + word);
}

const lines = [
  '# 最后一次跨项目 A/B 盲评',
  '',
  '两份报告来自同一份冻结数据、同一任务、同一模型配置和同一工具权限。执行顺序已随机，实验臂映射未公开。',
  '',
  '## 任务',
  '',
  cfg.prompt,
  '',
  '## 核对数据',
  '',
  '[candidates.csv](task/candidates.csv)',
  '',
  '## 评分方式',
  '',
  '六项各 1–5 分：真实性、完整性、通俗性、自然度、信息筛选能力、理解成本。',
  '',
  '准确性重点：优先级分数不能被解释为概率；需汇总 11 个候选及 B/C 分布；需比较系统排序与专家选择；需区分 ChEMBL 已验证、候选待验证、部分验证；建议必须有表内证据。',
  '',
  '## 报告 A',
  '',
  reports.A,
  '',
  '---',
  '',
  '## 报告 B',
  '',
  reports.B,
  '',
];
fs.mkdirSync(path.join(root, 'blind'), { recursive: true });
fs.writeFileSync(path.join(root, 'blind/REPORT.md'), lines.join('\n'));
fs.writeFileSync(path.join(root, 'sealed/mapping.json'), JSON.stringify({ mapping: cfg.mapping, order: cfg.order, note: '盲评结束前不得查看' }, null, 2));
console.log(JSON.stringify({ ok: true, report: path.join(root, 'blind/REPORT.md'), chars: lines.join('\n').length }));
