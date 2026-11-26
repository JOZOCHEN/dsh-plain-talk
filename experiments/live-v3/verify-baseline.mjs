import { readFile } from 'node:fs/promises';

const acceptanceFile = 'acceptance-baseline.md';
const requiredFields = ['证据来源', '通过条件', '回滚条件'];
const goals = new Map([
  [1, '本轮报告可独立理解'],
  [2, '主动核查实际执行事实'],
  [3, '个人词汇库减少不必要解释'],
  [4, '跨项目、跨任务表达保持自然、通俗、完整'],
  [5, '事实错误、关键遗漏与执行障碍'],
  [6, '实测 Token 消耗与质量收益'],
]);

function checkDocument(markdown) {
  const sections = new Map();
  const unexpectedGoalIds = new Set();
  let section;

  for (const line of markdown.split(/\r?\n/)) {
    if (/^#{1,2}\s/.test(line)) {
      section = undefined;
      const heading = /^##\s+(\d+)\.\s*(.*?)\s*$/.exec(line);
      if (!heading) continue;

      const id = Number(heading[1]);
      if (!goals.has(id)) {
        unexpectedGoalIds.add(id);
        continue;
      }

      section = { title: heading[2], fields: new Map() };
      const matches = sections.get(id) ?? [];
      matches.push(section);
      sections.set(id, matches);
      continue;
    }

    const field = /^-\s+([^：:]+)[：:]\s*(.*?)\s*$/.exec(line);
    if (!section || !field || !requiredFields.includes(field[1])) continue;
    const values = section.fields.get(field[1]) ?? [];
    values.push(field[2]);
    section.fields.set(field[1], values);
  }

  const checks = [...goals].map(([id, title]) => {
    const matches = sections.get(id) ?? [];
    const errors = [];
    if (matches.length === 0) errors.push('缺少目标');
    if (matches.length > 1) errors.push('目标编号重复');
    if (matches.length === 1) {
      const [match] = matches;
      if (match.title !== title) errors.push('目标标题不匹配');
      for (const name of requiredFields) {
        const values = match.fields.get(name) ?? [];
        if (!values.some(Boolean)) errors.push(`缺少非空字段 ${name}`);
        if (values.length > 1) errors.push(`字段重复 ${name}`);
      }
    }
    return { id, title, passed: errors.length === 0, errors };
  });

  return {
    passed: unexpectedGoalIds.size === 0 && checks.every((check) => check.passed),
    checks,
    unexpectedGoalIds: [...unexpectedGoalIds],
  };
}

let result;
try {
  const markdown = await readFile(new URL(acceptanceFile, import.meta.url), 'utf8');
  result = checkDocument(markdown);
} catch (error) {
  result = { passed: false, checks: [], error: error.message };
}

console.log(JSON.stringify({ file: acceptanceFile, ...result }, null, 2));
process.exitCode = result.passed ? 0 : 1;
