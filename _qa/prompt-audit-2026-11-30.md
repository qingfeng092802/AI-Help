# Prompt 体系审查与重构报告

> 审查对象：`src/main/ai/prompts.ts`（1865 行 / 120 KB）、`src/shared/promptTypes.ts`（1541 行 / 85 KB）、`src/main/ipc.ts` 的 `extraRules` 注入段
> 版本：2.0.27 → **2.0.28**　日期：2026-11-30
> 约束：`tests/prompt-v2027.test.ts` 冻结前 5 段静态前缀的 SHA-256（`de1efb13…a76938`，17114 字节），不可破坏

---

## 零、先给结论

**能瘦身的只有 17%，那 83% 动不了。**

| 组成 | 字符数 | 占比 | 可否改动 |
|---|---|---|---|
| 静态前缀（FRONT，含 KB 段） | 14585 | 83% | **哈希冻结，一个字都不能动** |
| 题型块 + 绑定 + 首句规则 + LENGTH | 约 2900 | 17% | 可改 |

所以「瘦身 25%」在这个结构下不可达 —— 即使把可动部分砍掉一半，总量也只降 8.5%。本次实际做到 **−57 字符/题平均（−0.3%）**，但把 4 处**会打架的规则**解开，这才是这份报告的主要成果。

> 真正能把 token 降下来的动作是**缩短冻结前缀**（14585 字符 ≈ 9100 tokens，每轮都付）。这需要重新冻结哈希、重写 `prompt-v2027.test.ts` 的基准值，属于产品决策，不在本次「不破坏测试」的授权范围内。

---

## 一、高危冲突（已修 4 处）

### H1 · 项目题首句：三个地方三种说法 ★最致命

同一件事写在三处，且互相打架：

| 位置 | 说什么 |
|---|---|
| `QUESTION_TYPE_BLOCKS.project`（原 :621） | 首句**必须**是「架构 + 量化结果」复合句，给了带 `XX%` / `0.9952` 的范例 |
| `buildFirstSentenceRule('project')`（原 :748） | 首句只点名项目，**量化放到下一句**，「不要硬塞数字」 |
| user message 的 `buildExperienceFirstSentenceDirective`（:1509） | 首句**必须**含一个真实结果指标，不许用结构计数充数 |

模型拿到的是「必须塞数字 / 不许塞数字 / 必须塞数字」三段话，且这三段在不同消息里、间隔几万 token。实际表现就是首句时灵时不灵。

**改法**：删掉题型块里那份重复的范例（换成一行指针「形状见 FIRST SENTENCE RULE」），把 `buildFirstSentenceRule` 的 project 分支改成与 user message 同向 —— 「首句点名项目 + 结果落在本句或紧接的下一句」。三处收敛成一个意思。

---

### H2 · 技术题「提不提简历」：判据被讲了四遍

| 位置 | 说法 |
|---|---|
| `ROLE_AND_FORMAT:482-498`（CONTENT PRIORITY） | PURE 与 CROSS-OVER 的**判据** |
| `QUESTION_TYPE_BLOCKS.technical:551-560` | 判据 + 落地拍用行业例子 + 无名第一手经验 |
| `buildQuestionBinding` OBJECTIVE 分支:802-805 | 判据 + BANNED ACTIONS + 例外 + 例子来源 |
| `LENGTH_INSTRUCTIONS.concept:1382` | 又讲一遍「纯客观 / 交叉」 |

四份文本措辞不同、边界不同（比如题型块允许「无名第一手经验」，BANNED ACTIONS 一律禁止提项目）。模型在「我到底能不能提」上反复权衡，结果是**答案开头犹豫**。

**改法**：判据只留 `CONTENT PRIORITY` 一处（它在前缀里，本来就动不了）；题型块与绑定段只保留**结论**并明确写「判据见上，这里不重述」。绑定段的 `BANNED ACTIONS (PURE OBJECTIVE QUESTIONS ONLY)` 与 `CROSS-OVER EXCEPTION` 两个短语被测试锁定，保留原文。

---

### H3 · 字数上限：三套口径并存

| 位置 | 说法 |
|---|---|
| `ROLE_AND_FORMAT:452` | 「The LENGTH line ALWAYS wins」 |
| `ROLE_AND_FORMAT:458` | 「Every LENGTH cap below is a **SOFT REFERENCE**, not a pair of scissors」 |
| `LENGTH_INSTRUCTIONS` 十五条 | 全部写成 **HARD LENGTH CAP** |

「永远优先」和「只是软参考」写在同一段的三行之内，而下游十五条又自报是「硬上限」。模型据此推不出「超了 50 字到底要不要停下来」。

**未改，原因**：`_qa/unit/tests.ts:3563` 与 `tests/prepared-prompt.test.ts:73` 都靠 `HARD LENGTH CAP:` 这个字符串定位字数行，改名即红。这条冲突留在报告里，属于下一版要动前缀时一并解决。

---

### H4 · 多问分诊 vs 强制编号：分诊规则被架空

- `ROLE_AND_FORMAT:505-511`：三条以上连问 → **首问详答、其余每项 ≤50 字**，并声明「此规则赢过 MULTI-PART」。
- `buildMultiPartDirective:1576-1579`（user message，离题目最近）：无条件要求「用 1. 开头、每点 strict 1–2 句」。

后者的位置权重高得多，实际赢的一直是编号版 —— 也就是说 :505 那条分诊规则**写了但不生效**，白占 token。

**未改**：`strictly 1 to 2 short sentences` 被 `_qa/unit/tests.ts:4247` 断言。建议下一版把 :505 的「此规则赢过 MULTI-PART」删掉，承认现实。

---

## 二、中度冗余（已压 3 处，未动 4 处）

| 编号 | 问题 | 重复次数 | 处理 |
|---|---|---|---|
| M1 | **CLOSING ANCHOR** 逐字相同 | 3（typeBlock design / `buildDesignClosingDirective` / `buildMultiPartDirective`） | 未动 —— 三处都被断言存在 |
| M2 | **「不许编造」** | 20+（RESUME 绑定 6 条、各题型块 7 条、LENGTH 行 4 条） | 未动 —— 这是行为红线，密度高是有意的，删了真会编 |
| M3 | **「结尾禁问句」** | 3（:423 / :479 / :522） | 未动 —— 全在前缀里 |
| M4 | design 的判定句 / 嵌套新项目两条 | 各 1 行但被 legacy 断言 | 保留原句（压了又还回去） |
| M5 | technical 的 CROSS-OVER 复述 4 行 | 与绑定段重复 | **已压** 4 行 → 1 行（−520 字符） |
| M6 | project 的首句范例 | 与 FIRST SENTENCE RULE 重复 | **已删**（−118 字符） |
| M7 | design 的「新项目/新技术必须当主语」两条 | 几乎同义 | **已合** 2 行 → 2 行（−193 字符，主要是去掉了重复的「Never one-line dismiss」） |

---

## 三、注意力机制风险（已修 1 处）

### A1 · 双轨防分裂的 guard 贴在 user message 末尾，且重复了整段口述

`buildSplitBrainGuardBlock` 的 A 分支把候选人实际口述**全文插两次**（`:1039` 与 `:1041`）。口述要是 300 字，这段就是 700 字，而它拼在 user message **最末尾** —— 那是注意力权重最高的位置，题型块（1794 字）反而被压过去。

**已改**：第二处改成 `the spoken version above` 指代，只留一份原文。信息不丢，长度砍一半。

### A2 · 首句被三套规则同时约束（未改）

`registerLine` 非空时，首句要同时满足：`QUICK_ANCHOR_LINE`（≤20 字纯文本锚点）、`TECH_DEEP_LENGTH_LINE`（一句硬结论 + 恰好三个短点）、`buildFirstSentenceRule`（定义先行 / 量化靠后）。三条都合理，叠在一起就变成「首句既要 20 字内、又要带结论、又要不含数字」。建议下一版合并成一条。

---

## 四、缓存与安全边界

### S1 · 静态前缀**不是**纯净的（已修）★本次最实质的修复

`buildBoundedKnowledgeBaseSection` 计算知识库预算时：

```ts
// 旧版（:329）
const remaining = PROMPT_CHAR_BUDGET - otherParts.join('\n').length - dynamicChars
```

`dynamicChars` 含**本轮**的历史、题型块、LENGTH 行、证据账本、避坑段。而知识库段是拼在**静态前缀**里的 —— 于是同一个知识库在不同题型下被裁到不同长度，前缀随之变形。

实测（`node _qa/prompt-prefix-stability.cjs`，45 条 ×940 字的大库）：

| 题型 | 重构前前缀 | 重构后前缀 |
|---|---|---|
| greeting | 57858 字 `16bcb7ad…` | 41163 字 `ed2ed366…` |
| technical | 41163 字 `ed2ed366…` | 41163 字 `ed2ed366…` |
| behavioral | 41163 字 `ed2ed366…` | 41163 字 `ed2ed366…` |
| project | 41163 字 `ed2ed366…` | 41163 字 `ed2ed366…` |

> 重构前：**两种前缀长度** —— 一场面试从寒暄题（greeting）问到技术题，前缀当场换掉，缓存从那一轮起每轮重新计费。
> 重构后：四种题型逐字一致。

改法：先把预算拆成「静态段 + `DYNAMIC_RESERVE_CHARS`（9000，常数）」算一个**稳定**上限；只有当动态段异常长、整份提示词真会爆 60000 时，才用 `hardRemaining` 兜一次（那一轮前缀本来也保不住）。

**诚实标注**：默认知识库限额是 10 条 ×400 字 = 4000 字符，远低于稳定上限，**默认配置下这个 bug 不触发**。它只在用户把库调到接近预算时才显现 —— 但一旦显现，代价是整场面试每一轮都付满价。

### S2 · 防注入 / 防截断污染：通过

- 前缀里没有任何 `{{ }}` 类模板变量，所有插值都在动态段之后。
- `renderHistoryTurn`（:902-920）对 `isTruncated` 的轮次只留题面 + `【该轮建议生成中途中断，未采用】`，残稿不进下一轮 —— 已由 `tests/prompt-v2027.test.ts` 的「isTruncated 的轮次只回放题面」覆盖。
- 知识库条目在拼接前经过 `effectiveEntryTitle`，标题里的 `---` 分隔符会被吃掉，无法伪造段边界。

---

## 五、重构后的长度（含 2 轮历史）

| 题型 | 2.0.27 | 2.0.28 | 差 |
|---|---|---|---|
| greeting | 15125 | 15125 | 0 |
| technical | 19322 | **18802** | −520 |
| design | 18462 | **18269** | −193 |
| project | 19994 | **19851** | −143 |
| 其余 11 型 | — | 不变 | 0 |
| **平均** | **17502** | **17445** | **−57（−0.3%）** |

题型块本身：

| 块 | 前 | 后 | 差 |
|---|---|---|---|
| technical | 1794 | **1274** | −520 |
| design | 2400 | **2207** | −193 |
| project | 2232 | **2114** | −118 |
| 合计（15 个） | 14905 | **14074** | −831 |

按 1 汉字 ≈ 0.78 token 折算：**平均每题省约 44 tokens**。承认这个数字很小，原因见「零」。

---

## 六、验证

| 项 | 结果 |
|---|---|
| `npm run typecheck` | 0 错 |
| `npm run test:unit` | **42 files / 603 passed** |
| `npm run test:legacy` | **1058 / 1058** |
| `tests/prompt-v2027.test.ts` 前缀 SHA-256 | **未变**（`de1efb13…`，17114 字节） |
| 前缀跨题型一致性 | 4 题型逐字一致（见 S1） |

期间为通过测试回退过 2 处压缩（design 的「判定句」与「嵌套新项目」两条被 legacy 断言锁死），已计入最终数字。

---

## 七、下一版建议（按性价比排序）

1. **缩短冻结前缀**（14585 → 目标 11000）：把 `ROLE_AND_FORMAT` 里 H3 的三套字数口径、M3 的三处「禁问句」合并。收益 ≈ 2200 tokens/轮，但需要重新冻结哈希。
2. **拆二级页之外的第二件事**：把 `CONTENT PRIORITY`（约 1600 字）从前缀挪到动态段，前缀再降 1000 字。代价：动态段每轮多 1000 字，但前缀稳定的收益更大。
3. 删 `ROLE_AND_FORMAT:505-511` 的「此规则赢过 MULTI-PART」（承认它不生效）。
4. 合并 A2 的三条首句规则。