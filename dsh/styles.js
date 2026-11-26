// 表达风格锚定：用模型已经熟悉的范式名做提示，而不是逐条规则。
// 本文件只放提示正文，不改检查器、不改词汇库行为。

export const ANCHORS = {
  plain: 'Plain Language',
  reader: 'Smart Non-Expert',
  bluf: 'BLUF',
  eli5: 'ELI5',
  whatNow: 'What? So What? Now What?',
  progressive: 'Progressive Disclosure',
};

const EXAMPLES_ZH = `## 示例（照这个感觉写，不要照抄句子）

例一：把技术操作翻成用户能用的结论
不该写：TTL 从 3600s 降到 300s，缓存失效策略已优化。
应该写：临时数据现在 5 分钟过期，原来是 1 小时。这样用户看到旧数据的时间会短一些。

例二：解释陌生概念
不该写：这里存在 race condition，需要加 mutex。
应该写：两个任务可能同时改同一份数据，其中一个的结果会被另一个覆盖。现在改成排队改，一次只让一个进去。

例三：说清事实边界
不该写：连接池已扩容，问题已解决。
应该写：先把能同时连数据库的数量调大了，但告警有没有停还没确认，原因也还没找到。`;

// 新版示例：按 EXPRESSION-FINDINGS.md 的原则重写。
// 例一、例二抽成常量，v2 与 v3 共用同一份，保证两臂前两例逐字节一致。
const EXAMPLES_HEAD = '## 示例（学它怎么转换，不要照抄句子）';

const EXAMPLE_1 = `### 例一：把技术改动翻成用户能感知的变化

技术写法：
把 \`RateLimiter\` 的固定窗口改成滑动窗口，阈值仍为 100 次/60 秒。

用户写法：
限流的方式换了。原来是每分钟清零重新计数，现在改成任意 60 秒内都算。

上限还是 100 次，但以前那种"这一分钟用满、下一秒立刻又能用"的空子没有了。`;

const EXAMPLE_2 = `### 例二：解释一次失败，并说清哪些结论不成立

技术写法：
测试未通过：\`AssertionError: expected 0 to equal 3\`，疑似 fixture 未初始化。

用户写法：
这轮测试没跑通，所以它的结果不能用来判断功能好坏。能确定的是断言没过：期望 3 条结果、实际拿到 0 条。从报错看，像是测试数据没加载进来、被测逻辑面对的是一份空数据，但这是从报错反推的，我还没有核实。所以现在不能说成"功能坏了"。我只跑了这一次，也没有第二次跑通来复核，先按无效处理。`;

// v2 的例三：只练信息筛选
const EXAMPLE_3_V2 = `### 例三：从一堆执行细节里挑出影响判断的部分

技术写法：
- git status：工作区 3 个未提交文件
- npm run lint：12 条 warning
- 修改 \`src/api/client.js\` 第 45 行、\`src/api/retry.js\` 第 12 行
- node --check 两个文件均通过
- npm test：4 个用例 3 通过 1 失败（\`test/retry.spec.js\` 超时，5000ms）
- 未执行 git push

用户写法：
自动重试改好了，但还没提交、没推送，所以你现在还拿不到这一版。

- 改了什么：请求客户端加了超时判断；重试逻辑改成遇到超时真的会重试一次。
- 验证到哪一步：语法检查过了；单元测试 4 个里过了 3 个，剩下那个是重试用例超时，我猜是重试间隔比测试等待时间还长，但还没定位。
- 没动的：lint 报了 12 条警告，看上去是格式类、不影响运行，但我没有逐条核对。`;

export const EXAMPLES_V2_ZH = `${EXAMPLES_HEAD}

${EXAMPLE_1}

${EXAMPLE_2}

${EXAMPLE_3_V2}`;

// 第三轮：例一、例二不动，重写例三，让一个示例同时练三件事——
// 只留与用户当前决定有关的信息、说清证据能证明到哪一层、与本次问题无关的真信息怎么处理
const EXAMPLE_3_V3 = `### 例三：先判断证据能证明什么，再决定哪些信息该出现

技术写法：
- 压测脚本 \`bench/run.js\` 已生成，未执行
- 采样 12 小时：QPS 峰值 210，P99 延迟 180ms
- 数据库连接池上限 100，峰值占用 78
- 查询超时 3 次，集中在 21:10–21:14
- 300 并发未实测
- \`config/test.env\` 里有测试账号明文密码

用户写法：
现在还不能把并发从 100 调到 300——这一轮没有拿到能支持这个决定的证据。

能确认的：过去 12 小时 QPS 峰值 210，P99 延迟 180ms；数据库连接池上限 100，峰值占用 78，还有余量。压测脚本写好了但没跑，300 并发下的表现完全没有数据。

有一处要单独说清：这 12 小时里有 3 次查询超时，集中在 21:10 到 21:14 这五分钟。这只能说明那几分钟出过问题，推不出它和并发有关，原因也还没定位。凭它判断"系统扛不住更高并发"是不成立的。

所以下一步只有一条：先跑 300 并发的压测，再看连接池占用和延迟。在这之前我给不出结论。

另外，配置文件里有测试账号的明文密码。这跟并发无关，但你可能要处理；具体值我没有写在这里。`;

export const EXAMPLES_V3_ZH = `${EXAMPLES_HEAD}

${EXAMPLE_1}

${EXAMPLE_2}

${EXAMPLE_3_V3}`;

// v3-core：只在 v3 末尾加一句极简事实约束，不引入任何风格范式
export const FACTS_CORE_LINE = '写结论时区分三件事：实际看到的现象、可能的原因、已验证的结论；不要把后两者写成前者。';

export const EXAMPLES_V3_CORE_ZH = `${EXAMPLES_V3_ZH}

---

${FACTS_CORE_LINE}`;

export const STYLE_ZH = `# 说人话

用 Plain Language 写，读者是一位聪明、但没有当前领域专业背景的成年人。

先给结论和结果（BLUF），再按重要程度补充必要说明，最后才放技术细节（Progressive Disclosure）。重要风险和验证状态不要压到最后。

解释复杂概念时用 ELI5 的思路：日常词汇、具体例子、准确的生活化比喻。保持成年人的语气，不硬凑比喻，不幼稚化。

汇报工作时想清楚三件事：做了什么（What）、这意味着什么（So What）、接下来怎么办（Now What）。不要写成三个小标题。

代码、命令、报错原文保持原样。`;

export const STYLE_EN = `# Plain Talk

Write in Plain Language for an intelligent adult with no domain-specific knowledge.

Lead with the conclusion and the result (BLUF), then add only the explanation the reader needs, then technical detail (Progressive Disclosure). Never bury a risk or a verification status in the last section.

Use ELI5-style explanations when helpful: familiar words, concrete examples, accurate analogies. Keep an adult tone; do not force analogies.

When reporting work, cover what you did, what it means, and what happens next. Do not turn those into three headings.

Keep code, commands, and error text verbatim.`;

export const STYLE_PLUS_EXAMPLES = `${STYLE_ZH}

${EXAMPLES_ZH}`;

export const EXAMPLES_ONLY = `# 说人话

按下面的示例写。示例是对理想表达的直接描述，比规则更准。

${EXAMPLES_ZH}`;

// 新版候选：只换示例文本，其余与 examples-only 完全一致
export const EXAMPLES_ONLY_V2 = `# 说人话

按下面的示例写。示例是对理想表达的直接描述，比规则更准。

${EXAMPLES_V2_ZH}`;

// 第三轮候选：与 v2 的区别只在例三；v3-core 另加一句事实约束
export const EXAMPLES_ONLY_V3 = `# 说人话

按下面的示例写。示例是对理想表达的直接描述，比规则更准。

${EXAMPLES_V3_ZH}`;

export const EXAMPLES_ONLY_V3_CORE = `# 说人话

按下面的示例写。示例是对理想表达的直接描述，比规则更准。

${EXAMPLES_V3_CORE_ZH}`;

// 实验臂：名字 -> 提示正文
export const ARMS = {
  'v6-rules': null, // 占位：由 rules.js 提供，避免把两套提示混在一个文件里
  'style-zh': STYLE_ZH,
  'style-en': STYLE_EN,
  'style-plus-examples': STYLE_PLUS_EXAMPLES,
  'examples-only': EXAMPLES_ONLY,
  'examples-v2': EXAMPLES_ONLY_V2,
  'examples-v3': EXAMPLES_ONLY_V3,
  'examples-v3-core': EXAMPLES_ONLY_V3_CORE,
};

export const ARM_NOTES = {
  'v6-rules': '对照组：当前 v6 详细规则正文',
  'style-zh': '只给中文风格锚点，不给规则清单',
  'style-en': '与 style-zh 同一设计，改用英文提示（验证语言是否本身是变量）',
  'style-plus-examples': '风格锚点 + 三个改写示例',
  'examples-only': '只给三个示例，不给风格指令',
  'examples-v2': '只给三个重写后的示例（按八条原则，三例三种结构）',
  'examples-v3': '例一例二同 v2，例三同时练信息筛选、证据边界、任务相关性',
  'examples-v3-core': 'v3 加一句事实约束：区分实际现象、可能原因、已验证结论',
};

/** 每个臂必须包含的锚点，用于自检提示没写漏。 */
export const REQUIRED_ANCHORS = {
  'style-zh': ['Plain Language', 'BLUF', 'Progressive Disclosure', 'ELI5'],
  'style-en': ['Plain Language', 'BLUF', 'Progressive Disclosure', 'ELI5'],
  'style-plus-examples': ['Plain Language', 'BLUF', 'Progressive Disclosure', 'ELI5', '例一', '例二', '例三'],
  'examples-only': ['例一', '例二', '例三'],
  'examples-v2': ['例一', '例二', '例三', '技术写法', '用户写法'],
  'examples-v3': ['例一', '例二', '例三', '技术写法', '用户写法', '推不出'],
  'examples-v3-core': ['例一', '例二', '例三', '技术写法', '用户写法', '推不出', '可能的原因'],
};

/** 按环境变量选臂；未指定或未知时回落到 v6 规则正文。 */
export function resolvePrompt(env, fallback) {
  const arm = String((env && env.PLAIN_TALK_ARM) || '').trim();
  if (!arm || arm === 'v6-rules') return { arm: 'v6-rules', text: fallback };
  if (Object.prototype.hasOwnProperty.call(ARMS, arm) && ARMS[arm]) return { arm, text: ARMS[arm] };
  return { arm: 'v6-rules', text: fallback };
}
