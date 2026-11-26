# 改写示例设计（示例驱动版）

> **已存档，不再维护。** 示例正文的唯一来源是 `dsh/styles.js`（`EXAMPLES_V2_ZH` / `EXAMPLES_V3_ZH`），本文件只保留当时的推演过程。

日期：2026-11-25
状态：候选方案，未接入默认规则，未发布。

## 一、为什么改成对示例

现行做法用规则描述"不要怎么写"，模型要从否定句里反推期望的表达。上一轮实验里只给示例的臂平均分最高（24.7/30），且三个场景中两处第一，说明从具体示例学习比从抽象规则推断更有效。这一版把示例从"三句小提醒"改成"成对的原始表达与改写结果"，教的是信息转换，不是措辞模仿。

## 二、三个示例各教什么

| 示例 | 教的能力 | 原始表达 | 用户可读表达 |
| --- | --- | --- | --- |
| `tech-change` | 说清功能怎么变了，而不是用了什么机制 | 词汇库 schema migration、observations 与 decisions 解耦、动态注入、no-explain policy | 个人词汇库改造完成：确认过熟悉的词才免解释，回答时参考这些设置，主动询问仍会解释 |
| `technical-failure` | 说清问题为什么让结果不可信，而不解释故障原理 | A/B benchmark 无有效产出、BODYLEN=1、预期 1106、node --check exit=0 | 现在还不能判断新版好坏；脚本本应读 1106 字符只读到 1 个；语法过了但没有有效效果测试；下一步先修脚本 |
| `execution-report` | 从执行日志里筛出结果、证据和未完成项 | 236 次 tool calls、51 次失败、stale ref、old_string mismatch、npm test missing script | 任务未完成、npm 与 GitHub 未更新；改了 rules.js 和临时脚本；51 次失败的方向；语法过但没测效果；下一步顺序 |

每个示例都写明 **保留什么**（`keep`）与 **丢掉什么**（`drop`），以及事实来源（`evidence`）。三条事实已由 `experiments/verify-examples.mjs` 逐项核对到原始记录：

- `tech-change`：`dsh/vocab-policy.js`（观察层只排序、不进提示词）、`dsh/index.js`（`listDecisions(userVocab, 'no-explain')`）、`dsh/vocab-cli.js`（`movedToObservations`）
- `technical-failure`：`experiments/exec-records/ev-002.md` 命令 17 与命令 22
- `execution-report`：`experiments/exec-records/ev-001.md` 的工具次数、失败次数、写入文件与 npm 报错

## 三、信息转换表

| Agent 掌握的信息 | 用户应该收到的信息 |
| --- | --- |
| 技术操作 | 实际发生了什么变化 |
| 专业术语 | 含义或实际作用 |
| 执行日志 | 任务结果与重要证据 |
| 错误信息 | 问题及其影响 |
| 测试结果 | 哪些结论已经得到验证 |
| 未完成事项 | 当前障碍及后续行动 |

语言风格是结果，信息转换才是要教的行为。

## 四、实验安排

| 臂 | 内容 | 本轮 |
| --- | --- | --- |
| A | 现行详细规则 | 基线，保留 |
| B | 原三句小示例（`packages/examples-only`） | 跑 |
| C | 新三组改写示例（`packages/rewrite-examples`） | 跑 |
| D | 新示例 + 极简核心指令（`packages/rewrite-plus-core`） | 已生成，本轮不跑 |

B 与 C 只差 `systemPrompt`：三个场景的 `userRequest` 与 `outputContract` 与 B 完全一致，其他变量不动。

限制：

1. 三个场景就是写示例时用的场景，只能检验模型是否学会预期行为，不能用来证明泛化优势。正式比较要用未参与设计的新场景。
2. 每臂三份报告，只能看方向，不能作显著性结论。
3. `dsh-plain-talk` 是给其他用户的开源插件，示例后续要覆盖不同类型的任务，避免只学会本项目的表达习惯。

## 五、插件收敛方向

目标形态三个部分：极简核心指令、改写示例、个人词汇库。检查器降级为辅助工具，不再承担表达控制责任。本轮不动默认规则、不发布，只准备候选示例与实验臂。
