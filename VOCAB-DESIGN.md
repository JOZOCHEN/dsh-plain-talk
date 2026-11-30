# 个人词汇库设计

> 状态：本文第 2–6 节是设计稿（0.1.15 之前）。实际落地的实现与设计稿有出入的地方，
> 以文末第 8 节为准；第 8 节记录的是代码当前真正的行为。

目标：让「哪些词不用解释」由使用者本人决定，并且这个决定**真的影响生成**。

## 1. 现状与问题

现有 `~/.dsh/plain-talk-vocab.json`：

```
{ version, updatedAt, terms: { <term>: {category, firstSeen, lastSeen, count, sessions[], source} }, pending: {} }
```

- 272 条词，全部来自自动观察；`pending` 为空。
- 里面混着代码符号（如 `saved_path`）、缩写、以及使用者确实在用的术语，**无法区分「见过」和「懂」**。
- 只有存储，没有读取路径：没有任何代码把它注入生成，所以它对回复没有任何影响。

三个结论：**观察不是决定**、**存储没有消费方**、**没有增删查入口**。

## 2. 数据模型（两层）

```jsonc
{
  "version": 2,
  "updatedAt": "...",
  "observations": {            // 只记录"见过"，绝不用于生成
    "saved_path": { "count": 10, "firstSeen": "...", "lastSeen": "...", "sessions": ["..."], "contexts": ["code_symbol"] }
  },
  "decisions": {               // 使用者确认过，唯一影响生成的层
    "IRF6":      { "policy": "no-explain", "decidedAt": "...", "note": "基因名，领域内通用" },
    "mechagent-next-phase": { "policy": "explain", "decidedAt": "...", "note": "自造阶段代号" }
  },
  "pending": {                 // 推荐队列，只提示，不生效
    "backpressure": { "proposal": "no-explain", "why": "近 30 天出现 7 次，使用者未要求解释", "evidence": {...} }
  }
}
```

规则：

- `policy` 只有两个值：`no-explain` / `explain`。
- **只有 `decisions` 参与生成**。`observations` 和 `pending` 不参与。
- 迁移：把现有 272 条整体搬进 `observations`，`decisions` 从空开始。宁可一开始全部要解释，也不要把没确认过的词当免解释。

## 3. 增删查入口

```
dsh-plain-talk vocab list [--policy no-explain|explain]
dsh-plain-talk vocab add <term> --policy no-explain|explain [--note "..."]
dsh-plain-talk vocab remove <term>
dsh-plain-talk vocab suggest          # 看 pending 推荐，不自动入库
dsh-plain-talk vocab accept <term>    # 把推荐转成决定（仍需指定 policy）
dsh-plain-talk vocab reject <term>    # 丢弃推荐
dsh-plain-talk vocab scan             # 只更新 observations，不产生决定
```

- `add` 是唯一能把词变生效的路径。
- `suggest` 的推荐逻辑可以自动跑，但**永远只写 `pending`**。
- 推荐依据必须可解释：出现次数、最近出现时间、使用者是否曾要求解释过该词、是否出现在代码符号上下文。推荐理由要能显示出来，让使用者判断。

## 4. 生成时怎么用（关键）

### 4.1 不注入整库

按当前任务挑选，只注入与本次相关的子集：

```
候选 = decisions 中 policy=explain 的（优先，全量但要截断）
     + decisions 中 policy=no-explain 且与当前任务相关的（按相关度取前 N）
```

相关度打分（简单即可，别上向量库）：

```
score(term) = 2 * (term 出现在本轮用户请求或最近 3 轮上下文)
            + 1 * (term 出现在当前工作目录的最近改动文件列表里)
            + log(1 + 最近 7 天在本会话/本项目的出现次数)
```

- 取 `no-explain` 侧 top 20、`explain` 侧优先全量（通常个位数）。
- 注入形态是两行短清单，不是长文档：

```
读者已确认免解释：IRF6、GAS6、TMEM173、UC8179
需解释（首次出现必须给一句人话）：mechagent-next-phase、fail-closed、single-flight
```

- 估算：20 条词约 60–120 token，可接受。

### 4.2 必须真的接进生成

现在插件的注入点在提示词改写。词汇库要挂到同一处，每轮按上面的算法生成，而不是启动时算一次。判据：删掉词汇库文件后，同一请求的回复中「免解释词」是否还会被解释——如果不变，说明没接上。

### 4.3 显式解释请求优先

使用者说「解释一下 X」「X 是什么」时，本轮对该词强制按 `explain` 处理，**覆盖 `no-explain` 决定**。会话内生效，不写回 `decisions`（避免一次好奇污染长期设置）。若要长期生效，提示使用者执行 `vocab add X --policy explain`。

## 5. 明确不做

- 不根据「使用者打过这个词」自动判为免解释——这是当前数据模型的原罪。
- 不做「使用者在纠正我们时用了该词 → 判定他懂」这类推断：语料里 97.2% 的反应是新指令，无法据以判断理解程度。
- 不引入向量检索；272 条量级用关键词相关度足够。

## 6. 落地步骤

1. 迁移脚本：v1 → v2（`terms` → `observations`，`decisions`/`pending` 初始化）。**不丢数据，不自动产生决定。**
2. CLI：`list/add/remove/suggest/accept/reject/scan`，全部读改同一文件，写前加锁。
3. 注入：在提示词组装处按 4.1 生成两行清单。
4. 自检：`node dsh/vocab-selftest.cjs`，断言四件事——推荐不自动生效、删除后不生效、相关度截断有效、显式解释覆盖生效。

## 7. 已确证与未确证

- 已确证：现有 272 条全为自动观察，无确认记录；无读取路径。`[本机文件核对]`
- 未确证：词汇库能改善理解。没有任何对照实验，只能作为设计假设。`[需 EVAL-PLAN 验证]`
