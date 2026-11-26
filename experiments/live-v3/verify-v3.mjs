import { readFile } from 'node:fs/promises';

const file = 'acceptance-v3.md';
const header = ['目标编号', '目标', '最小场景', '证据来源', '通过条件', '回滚条件'];
const expectedIds = ['1', '2', '3', '4', '5', '6'];

function cells(line) {
  return line.trim().slice(1, -1).split('|').map(cell => cell.trim());
}

function verify(markdown) {
  const lines = markdown.split(/\r?\n/);
  const start = lines.findIndex(line => {
    const trimmed = line.trim();
    return trimmed.startsWith('|') && trimmed.endsWith('|')
      && JSON.stringify(cells(line)) === JSON.stringify(header);
  });
  const errors = [];
  const rows = new Map();

  if (start === -1) {
    errors.push('找不到验收表表头');
  } else {
    const separator = cells(lines[start + 1] ?? '');
    if (separator.length !== header.length || !separator.every(cell => /^:?-{3,}:?$/.test(cell))) {
      errors.push('验收表分隔行无效');
    }

    for (let index = start + 2; index < lines.length; index++) {
      const line = lines[index].trim();
      if (!line.startsWith('|')) break;
      const row = cells(line);
      const id = row[0];
      if (!line.endsWith('|') || row.length !== header.length) {
        errors.push(`第 ${index + 1} 行的列数或边界无效`);
      }
      if (!expectedIds.includes(id)) {
        errors.push(`第 ${index + 1} 行的目标编号无效`);
        continue;
      }
      const entries = rows.get(id) ?? [];
      entries.push(row);
      rows.set(id, entries);
    }
  }

  const goals = expectedIds.map(id => {
    const entries = rows.get(id) ?? [];
    const missingFields = header.slice(1).filter((_, index) =>
      entries.length === 0 || entries.some(row => !row[index + 1]));
    return {
      id: Number(id),
      occurrences: entries.length,
      missingFields,
      ok: entries.length === 1 && missingFields.length === 0,
    };
  });

  return { file, ok: errors.length === 0 && goals.every(goal => goal.ok), goals, errors };
}

let result;
try {
  result = verify(await readFile(new URL(file, import.meta.url), 'utf8'));
} catch (error) {
  result = verify('');
  result.errors = [`读取或检查验收表失败：${error.message}`];
}

console.log(JSON.stringify(result, null, 2));
process.exitCode = result.ok ? 0 : 1;
