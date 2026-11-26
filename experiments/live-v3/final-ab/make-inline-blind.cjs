const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname);
const cfg = JSON.parse(fs.readFileSync(path.join(root, 'config.json'), 'utf8'));
const csv = fs.readFileSync(path.join(root, 'task/candidates.csv'), 'utf8');
const a = fs.readFileSync(path.join(root, 'runs/A.final.txt'), 'utf8');
const b = fs.readFileSync(path.join(root, 'runs/B.final.txt'), 'utf8');
const out = [
  '# 单文件匿名盲评包',
  '',
  '只能依据本文件内容评分。报告 A、B 与 CSV 已完整附在下面，不要读取任何其他文件。',
  '',
  '## 任务',
  '',
  cfg.prompt,
  '',
  '## 原始 CSV',
  '',
  '```csv',
  csv.trim(),
  '```',
  '',
  '## 报告 A',
  '',
  a.trim(),
  '',
  '## 报告 B',
  '',
  b.trim(),
  '',
  '## 评分要求',
  '',
  'A、B 分别给真实性、完整性、通俗性、自然度、信息筛选、理解成本六项 1–5 分。每个事实错误必须引用本文件中的短原文；不得引入本文件没有的药物、列名、研究标识或数字。',
].join('\n');
fs.writeFileSync(path.join(root, 'blind/INLINE.md'), out);
console.log(out.length);
