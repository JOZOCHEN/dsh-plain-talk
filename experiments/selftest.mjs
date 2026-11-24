// 实验臂选择自检：默认保持 v6，显式指定才切换，未知值回落
import { RULES } from '../dsh/rules.js';
import { ARMS, resolvePrompt } from '../dsh/styles.js';

let failed = 0;
const check = (label, actual, expected) => {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) failed += 1;
  console.log((ok ? 'ok   ' : 'FAIL ') + label + ' => ' + JSON.stringify(String(actual).slice(0, 40)));
};

const a = resolvePrompt({}, RULES);
check('未指定时用 v6', a.arm, 'v6-rules');
check('未指定时正文就是规则原文', a.text === RULES, true);

const b = resolvePrompt({ PLAIN_TALK_ARM: 'style-zh' }, RULES);
check('指定 style-zh 生效', b.arm, 'style-zh');
check('style-zh 正文含锚点', b.text.includes('Plain Language') && b.text.includes('BLUF'), true);

const c = resolvePrompt({ PLAIN_TALK_ARM: 'no-such-arm' }, RULES);
check('未知臂回落到 v6', c.arm, 'v6-rules');

// 插件层：设置环境变量后，实际注册的系统提示段应换成对应正文
process.env.PLAIN_TALK_ARM = 'style-plus-examples';
process.env.PLAIN_TALK_DEFAULT = 'on';
const mod = await import('../dsh/index.js');
const sections = [];
mod.apply({
  effect(fn) { const d = fn(); return typeof d === 'function' ? d : () => {}; },
  inject() { return () => {}; },
  on() { return () => {}; },
  systemPrompt: { section(s) { sections.push(s); return () => {}; } },
  tools: { register() { return () => {}; } },
  logger: { info() {}, warn() {}, error() {}, debug() {} },
});
const rulesSection = sections.find((s) => String(s.name).includes(':vocab') === false && typeof s.text === 'function');
const text = rulesSection.text({ agent: { id: 'arm-test' } });
check('插件实际下发 style-plus-examples', text === ARMS['style-plus-examples'], true);

delete process.env.PLAIN_TALK_ARM;
console.log(failed === 0 ? 'arm-selftest: all passed' : 'arm-selftest: ' + failed + ' failed');
process.exit(failed === 0 ? 0 : 1);
