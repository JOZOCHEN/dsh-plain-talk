// 示例合规自检：六条要求逐条验证，不靠人工读
import { EXAMPLES_V2_ZH, EXAMPLES_V3_ZH, EXAMPLES_V3_CORE_ZH, ARMS, ARM_NOTES } from '../dsh/styles.js';

let failed = 0;
const check = (label, ok, detail = '') => {
  if (!ok) failed += 1;
  console.log((ok ? 'ok   ' : 'FAIL ') + label + (detail ? ' :: ' + detail : ''));
};

const ex = EXAMPLES_V2_ZH;

// 拆出三个示例
const blocks = ex.split(/### 例[一二三]：/).slice(1);
check('拆出三个示例', blocks.length === 3, '得到 ' + blocks.length + ' 个');

// 要求 1：展示原始技术表达与理想用户表达的转换关系
for (const [i, b] of blocks.entries()) {
  const n = ['一', '二', '三'][i];
  check('例' + n + ' 有技术写法与用户写法两段', /技术写法：/.test(b) && /用户写法：/.test(b));
}
check('三例都用同一对标签，不混用措辞', (ex.match(/技术写法：/g) || []).length === 3 && (ex.match(/用户写法：/g) || []).length === 3);

// 要求 2：用普通语言解释结果与意义，而非逐个解释术语
const jargonExplain = /(?:所谓|指的是|定义为|全称是|即[A-Za-z])/g;
check('没有逐词解释术语的句式', !jargonExplain.test(ex));
const analogy = /就像|好比|打个比方|如同|好比说/g;
check('没有使用比喻', !analogy.test(ex));

// 要求 3：只保留有助于理解、判断、核对、操作的信息
// 用可得性检查：每例的用户写法都要给出"用户下一步能做什么/不能做什么"
const userSides = blocks.map((b) => (b.split('用户写法：')[1] || '').trim());
check('例一用户写法说明用户能感知的变化', /没有空子|上限还是|不再/.test(userSides[0]));
check('例二用户写法说明哪些结论不成立', /不能用来判断|按无效处理/.test(userSides[1]));
check('例三用户写法说明用户能否拿到更新', /拿不到这一版|还没提交/.test(userSides[2]));

// 要求 4：事实、数据、状态、验证边界不得变化
// 判据分两层：
//   a) 用户写法里出现的数字必须都在技术写法里出现 —— 防编造
//   b) 体现结果与状态的数字必须保留 —— 筛选可以删位置/调参细节，不能删结论
const nums = (s) => [...new Set((s.match(/\d+(?:\.\d+)?/g) || []))];
const REQUIRED = [
  ['100', '60'], // 例一：上限与时间窗
  ['3', '0'], // 例二：期望 3 条、实际 0 条
  ['4', '3', '12'], // 例三：用例总数、通过数、警告数
];
for (const [i, b] of blocks.entries()) {
  const n = ['一', '二', '三'][i];
  const tech = b.split('用户写法：')[0];
  const user = b.split('用户写法：')[1] || '';
  const invented = nums(user).filter((x) => !nums(tech).includes(x));
  check('例' + n + ' 用户写法没有编造数字', invented.length === 0, '多出 ' + JSON.stringify(invented));
  const lost = REQUIRED[i].filter((x) => !user.includes(x));
  check('例' + n + ' 结果类数字全部保留', lost.length === 0, '缺 ' + JSON.stringify(lost));
}
check('例二保留了"只跑一次"的验证边界', /只跑了这一次|还没有第二次/.test(userSides[1]));
check('例三区分了"通过"与"没定位"', /语法检查过了/.test(userSides[2]) && /还没定位/.test(userSides[2]));
// 筛选：位置类细节应被删掉，位置细节留下会增加理解成本
check('例三删掉了行号这类位置细节', !/第 ?45 ?行/.test(userSides[2]) && !/5000/.test(userSides[2]));

// 要求 5：三个示例结构不同
const shape = (s) => ({
  headers: (s.match(/^#{1,6} /gm) || []).length,
  bullets: (s.match(/^[-*] /gm) || []).length,
  codeBlocks: (s.match(/```/g) || []).length,
  paragraphs: s.trim().split(/\n{2,}/).length,
});
const shapes = userSides.map(shape);
const distinct = new Set(shapes.map((s) => JSON.stringify(s))).size;
check('三例的用户写法结构互不相同', distinct === 3, JSON.stringify(shapes));
check('技术写法里有列表型与段落型并存', shapes.some((s) => s.bullets > 0) && shapes.some((s) => s.bullets === 0));

// 要求 6：跨项目适用，不依赖本项目内部概念
const INTERNAL = [/dsh[-_ ]?plain[-_ ]?talk/i, /plain[-_ ]?talk/i, /\brules\.js\b/, /vocab-policy/, /plain_talk_check/, /\bdsh\b/i, /提示段/, /词汇库/];
for (const [i, b] of blocks.entries()) {
  for (const re of INTERNAL) {
    check('例' + ['一', '二', '三'][i] + ' 不含本项目内部概念 ' + re.source, !re.test(b));
  }
}

// 新臂存在且与旧臂正文不同、其它臂未被改动
check('新增 examples-v2 臂', Boolean(ARMS['examples-v2']));
check('保留 examples-only 旧臂', Boolean(ARMS['examples-only']));
check('两个示例臂正文不同', ARMS['examples-v2'] !== ARMS['examples-only']);
check('examples-v2 有说明文字', Boolean(ARM_NOTES['examples-v2']));
check('v6 仍由 rules.js 提供（占位为空）', ARMS['v6-rules'] === null);

// 新版示例不应把旧示例原样带进来
check('新版不复用旧示例句子', !/TTL 从 3600s/.test(ex) && !/race condition/.test(ex) && !/连接池已扩容/.test(ex));

// 第三轮：例一、例二必须与 v2 完全相同；只允许例三改变
const cutAt3 = (s) => s.indexOf('### 例三');
check('v3 的例一例二与 v2 逐字节相同', EXAMPLES_V3_ZH.slice(0, cutAt3(EXAMPLES_V3_ZH)) === EXAMPLES_V2_ZH.slice(0, cutAt3(EXAMPLES_V2_ZH)));
const v3Ex3 = EXAMPLES_V3_ZH.slice(cutAt3(EXAMPLES_V3_ZH));
check('v3 例三把证据边界写进示例', /推不出|完全没有数据/.test(v3Ex3));
check('v3 例三说明任务无关信息也要报告', /这跟并发无关/.test(v3Ex3) && /具体值我没有写在这里/.test(v3Ex3));
check('v3 例三不把“仍有连接池余量”推成“并发安全”', /先跑 300 并发/.test(v3Ex3) && /还不能把并发/.test(v3Ex3));
check('v3-core 只比 v3 多一句事实约束', EXAMPLES_V3_CORE_ZH.startsWith(EXAMPLES_V3_ZH) && EXAMPLES_V3_CORE_ZH.length > EXAMPLES_V3_ZH.length);
check('v3 和 v3-core 都已注册为实验臂', Boolean(ARMS['examples-v3']) && Boolean(ARMS['examples-v3-core']));
check('两个 v3 臂都有说明', Boolean(ARM_NOTES['examples-v3']) && Boolean(ARM_NOTES['examples-v3-core']));

console.log(failed === 0 ? 'examples-selftest: all passed' : 'examples-selftest: ' + failed + ' failed');
process.exit(failed === 0 ? 0 : 1);
