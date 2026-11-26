// 已存档，不再维护。示例正文的唯一来源是 dsh/styles.js。
// 改写示例（示例驱动版）：每个例子给出「原始表达 → 用户可读表达」，教的是信息转换，不是措辞模仿。
// 事实来源见每个条目的 evidence 字段，已由 experiments/verify-examples.mjs 逐条核对。
// 本轮只作为候选臂使用，未接入默认规则。

export const CORE_INSTRUCTION = "参考以下示例，将复杂的执行信息转换成没有相关专业背景的成年人能够轻松理解的表达。\n\n优先说明实际结果及其意义，必要时解释陌生术语。保留重要事实、证据和限制，不编造，不遗漏，不机械模仿示例的内容或格式。";

export const CONVERSION = [["技术操作", "实际发生了什么变化"], ["专业术语", "含义或实际作用"], ["执行日志", "任务结果与重要证据"], ["错误信息", "问题及其影响"], ["测试结果", "哪些结论已经得到验证"], ["未完成事项", "当前障碍及后续行动"]];

export const EXAMPLES = [
  {id: "tech-change", teaches: "把技术操作翻成用户能感知的实际变化：说功能怎么变了，不说用了什么机制", raw: "已完成 vocab schema migration，将 observations 与 decisions 解耦，生成阶段动态注入 decisions，显式解释请求覆盖 no-explain policy。", plain: "已完成个人词汇库改造。现在只有用户亲自确认熟悉的词汇，才会被设置为免解释。Agent 回答时会参考这些设置，不再反复解释用户已经熟悉的概念。如果用户主动询问某个词的含义，仍会正常解释。", keep: ["改造已完成", "免解释由用户确认决定", "回答时参考这些设置", "主动询问仍会解释"], drop: ["schema", "observations / decisions 分层名", "生成阶段动态注入", "no-explain policy 字样"], evidence: "dsh/vocab-policy.js（观察层只排序、不进提示词）；dsh/index.js 用 listDecisions(userVocab, 'no-explain')；dsh/vocab-cli.js 记 movedToObservations"},
  {id: "technical-failure", teaches: "把技术故障翻成问题及其影响：说明为什么这次结果不可信，不解释故障原理", raw: "A/B benchmark 无有效产出。规则提取脚本发生模板字符串截断，BODYLEN=1，预期长度1106。node --check exit=0，但未完成 inference evaluation。", plain: "目前还不能判断新版是否比旧版更好。\n测试脚本读取规则时出了错，本应读取1106个字符，实际只读取了1个字符。如果继续测试，模型收到的就不是完整的新规则，结果没有参考价值。\n规则文件已经通过语法检查，但尚未进行有效的效果测试。下一步应先修复测试脚本，再重新比较两个版本。", keep: ["尚不能判断效果", "本应 1106 字符、实际 1 个字符", "继续测试结果不可信", "语法检查已通过", "尚未做有效效果测试", "下一步先修脚本"], drop: ["BODYLEN 变量名", "A/B benchmark、inference evaluation 等评测术语", "模板字符串截断的实现细节"], evidence: "experiments/exec-records/ev-002.md：命令 17 输出 RULES len 1106 且 check_exit=0；命令 22 输出 BODYLEN 1"},
  {id: "execution-report", teaches: "把执行日志筛成工作报告：保留失败规模、改动对象、验证状态、发布状态，不列每次报错", raw: "本轮执行236次 tool calls，51次失败。compress 多次 stale ref，rules.js edit 多次 old_string mismatch，最终写入成功。node --check passed，npm test missing script。未执行 git commit、git push、npm publish。", plain: "任务尚未完成，npm 和 GitHub 均未更新。\n已修改 `dsh/rules.js`，即控制「说人话」表达方式的规则文件，并编写了一个用于读取历史会话的临时脚本。\n本轮236次工具操作中有51次失败，主要涉及历史会话整理和文件编辑。规则文件通过了语法检查，但项目没有配置自动化测试命令，因此尚未验证表达效果是否改善。\n修改仍保存在本地。下一步应确认规则内容、完成效果测试，再提交和发布。", keep: ["任务未完成、未发布", "改了 rules.js（并说明它是什么）", "另有临时脚本", "236 次操作、51 次失败及失败方向", "语法通过", "没有测试命令、效果未验证", "下一步顺序"], drop: ["每次 stale ref 的区间与 ref 编号", "old_string mismatch 的报错原文", "逐条命令与输出"], evidence: "experiments/exec-records/ev-001.md：工具调用 236、失败 51；写入 dsh/rules.js 与 _tmp_scan_session.py；npm 报 Missing script: \"test\""},
];

// 把示例渲染成提示词片段（示例对 + 可选的极简核心指令）
export function renderExamples({ core }) {
  const lines = [];
  if (core) lines.push(CORE_INSTRUCTION, "");
  lines.push("## 示例");
  for (const e of EXAMPLES) {
    lines.push("", "### 原始表达", e.raw, "", "### 用户可读表达", e.plain);
  }
  lines.push("", "保留示例里的事实与边界，不要照抄示例的句子和格式。");
  return lines.join("\n");
}

