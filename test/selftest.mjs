// 离线自检：不需要模型网关。校验规则正文契约与检查器行为。
// 设计依据（专家结论）：删除全部固定字数/行数/条数上限；简洁 = 减少理解成本；
// Agent 报告必须交代四要素；禁止元评论。
import fs from 'node:fs';
import path from 'node:path';
import { analyze } from '../dsh/check.js';

const root = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const rulesSrc = fs.readFileSync(path.join(root, '..', 'dsh', 'rules.js'), 'utf8');
const bt = String.fromCharCode(96);
const i = rulesSrc.indexOf(bt);
const j = rulesSrc.indexOf(bt, i + 1);
const body = rulesSrc.slice(i + 1, j).replace(/\r\n/g, '\n');

let pass = 0;
const fails = [];
const check = (name, cond, detail = '') => {
  if (cond) pass++;
  else fails.push(name + (detail ? ' :: ' + detail : ''));
};
const rulesOf = (t) => analyze(t, { language: 'zh' }).issues.map((x) => x.rule);

// 1. 声明与完整性
check('declaration', /export const RULES = `/.test(rulesSrc));
check('body not empty', body.trim().length > 500, 'len=' + body.length);

// 2. 不得存在任何固定长度/条数上限（专家 P0）
check('no 300-char cap', !body.includes('300 字'));
check('no 12-line cap', !body.includes('12 行'));
check('no five-item cap', !body.includes('最多 5 条'));
check('no default-cap wording', !body.includes('默认不超过'));

// 3. 篇幅跟任务走，不设字数上限
check('length follows the task',body.includes('篇幅由任务定'));
check('defines brevity as effort',body.includes('少花力气看懂'));
check('forbids dropping evidence brevity',body.includes('别为了短删掉验证依据'));
check('allows long when needed',body.includes('就写长'));

// 4. 报告顺序：做了什么 → 没做到什么 → 怎么自查 → 可选的下一步
check('report: what done', body.includes('做了什么'));
check('report: what not done', body.includes('没做到什么'));
check('report: self-verification', body.includes('用户怎么自己确认'));
check('report: next step optional', body.includes('有下一步就给一个') && body.includes('没有就不写'));
check('report: no forced tag lines', body.includes('别为了凑格式硬加标签行'));


// 5. 明确禁止元评论（v3 实测缺陷）
check('bans meta commentary', body.includes('别写元评论'));

// 6. 结构：清单一条一件事
check('one item per line', body.includes('一条一件事'));
check('no semicolon stuffing', body.includes('别用分号把三件事挤进一行'));

// 7. 原有硬性禁令仍在
check('bans preamble', body.includes('希望这有帮助'));
check('bans process diary', body.includes('我先…然后…'));
check('bans backref', body.includes('前者') || body.includes('上述'));
check('keeps evidence rule', body.includes('原文'));
check('keeps conclusion first', body.includes('先给结论'));
check('has checklist call', body.includes('plain_talk_check'));
check('self-check stays silent', body.includes('自检过程不写进回复'));
check('no tool narration', body.includes('我会用工具自检'));

// 7b. P0 一致性：用户明确要求时内部信息照给；引用不必整段复制
check('internal info on request', body.includes('用户明确要看时照给'));
check('citation need not quote everything', body.includes('只有用户要核对原文时才贴'));
check('confirmed words not re-explained', body.includes('别再解释'));
check('checker does not gate length', body.includes('不限制篇幅'));

// 7c. 语义转换与事实边界
check('plain-words means explaining the role', body.includes('起什么作用'));
check('no synonym swap', body.includes('不是换个同义词'));
check('written is not verified', body.includes('代码写完和验证通过是两件事'));
check('no fake verification', body.includes('没验证的不写"已验证"'));

// 8. 检查器行为（只验证它按预期抓问题，不依赖模型）
const zhLong = '这是一段用来测试长度规则的中文内容，'.repeat(20);
const issuesOf = (t, o = {}) => analyze(t, { language: 'zh', ...o }).issues;
const has = (t, rule, o = {}) => issuesOf(t, o).some((x) => x.rule === rule);
const severity = (t, rule, o = {}) => (issuesOf(t, o).find((x) => x.rule === rule) ?? {}).severity;

check('no length warning by default', !has(zhLong, 'length'));
check('length is info when configured, not an error', severity(zhLong, 'length', { limits: { boxChars: 100, boxLines: 1 } }), 'info');
check('long analysis is not an error', analyze(zhLong, { language: 'zh' }).ok, true);
check('flags preamble', has('好的，我来看看。' + zhLong, 'preamble'));
check('flags backref', has('上述问题已经修复。' + zhLong, 'backref'));
check('backref is only a warning', severity('上述问题已经修复。' + zhLong, 'backref'), 'warn');
check('flags closer', has('结论：已完成。还需要我做什么？', 'closer'));

// 8b. 不因篇幅、条数、缺少下一步而判定
const eightItems = '结论：都改完了。\n\n' + Array.from({ length: 8 }, (_, i) => `- 第 ${i + 1} 项改动说明`).join('\n');
check('eight-item list is fine', !has(eightItems, 'list'));
check('long reply without next step is fine', !has(zhLong, 'next'));
check('reply without next step still ok', analyze('结论：接口从 180ms 降到 96ms。', { language: 'zh' }).ok);

// 8c. 反引号里的术语要被看到，代码块里的不刷屏
check('inline code identifier is found', has('`EXP-7` 已跑完。', 'identifier'));
check('inline code filename is found', has('改了 `rules.js`。', 'identifier'));
check('fenced code identifiers are ignored', !has('```js\nconst toolName = 1\n```\n结论：改好了。', 'identifier'));
check('bracket gloss accepted', !has('EXP-7（把实例校验加进推理流程的实验）已完成。', 'identifier'));
check('prefix gloss accepted', !has('为推理流程增加实例验证的实验 EXP-7 已完成。', 'identifier'));
check('marker gloss accepted', !has('EXP-7 是指把实例校验加进推理流程的实验。', 'identifier'));

// 8d. 用户明确要求时，会话号只是提醒，不是错误
const withSession = '结论：这次跑的是 session-cc4f58c9-c9bb-43f8。';
check('session id is only a warning', severity(withSession, 'internal'), 'warn');
check('session id does not block', analyze(withSession, { language: 'zh' }).ok, true);

// 8e. 引用：有结论 + 位置就够
check('pointer with finding is fine', has('结论：缓存命中率 71%，见 cache.js:42 的计数逻辑。', 'citation'), false);
check('bare pointer is a warning', severity('结论：改好了，见 cache.js:42。', 'citation'), 'warn');

const clean = analyze('结论：接口从 180ms 降到 96ms。改动是加了 60 秒缓存，命中率 71%。', { language: 'zh' });
check('clean reply has no error', clean.issues.every((x) => x.severity !== 'error'), JSON.stringify(clean.issues));

console.log(`selftest: ${pass} passed, ${fails.length} failed`);
for (const f of fails) console.log('  FAIL ' + f);
process.exit(fails.length ? 1 : 0);
