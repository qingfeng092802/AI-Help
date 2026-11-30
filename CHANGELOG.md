# 更新日志

**当前版本 2.0.31**（2026-11-30）

这份文档记录**每一个版本改了什么、为什么改、改完的实测数字**。写法统一成四段：

- **起因** —— 用户原话或实测暴露的问题，尽量保留原话
- **根因** —— 定位到的真实原因（不是猜的，都有日志或对照实验）
- **改动** —— 落到哪些文件、具体改了什么
- **实测** —— 改前 / 改后的数字对比；没有数字的改动不写进这里

只写「优化了体验」这种话没有意义——三个月后没人知道优化了什么，也没法判断能不能回退。

---

## 版本速览

| 版本 | 日期 | 主题 | 单测 |
| --- | --- | --- | --- |
| [2.0.31](#2031--首句给结构不给字数--项目名强制带证据--信息密度) | 11-30 | 首句结构替代字数 / 项目名带证据 / 信息密度 | 641 + 1058 |
| [2.0.30](#2030--结构优先与绝对断言封禁45-题实测修复) | 11-30 | 结构优先 / 绝对断言禁令 / 项目名预算 / 列举下限 | 640 + 1058 |
| [2.0.29](#2029--字数口径统一--连问分诊落地--主窗口视觉铺平) | 11-30 | 字数目标口径 / 连问拦截 / 四页视觉统一 | 603 + 1058 |
| [2.0.28](#2028--prompt-体系审查解掉-4-处冲突--修静态前缀随题型浮动) | 11-30 | 首句规则收敛 / 技术题减重 / 前缀逐轮一致 | 603 + 1058 |
| [2.0.21](#2021--双轨状态防分裂--模糊追问兜底--极速纠偏) | 11-11 | 双轨防分裂 / 模糊追问兜底 / Alt+E 纠偏 | 1052 + 223 |
| [2.0.23](#2023--prompt-终极调优--实战防翻车补丁) | 11-11 | 口语感 / 八股解绑 / Alt+X 清屏 / Alt+5 保命卡 | 1054 + 233 |
| [2.0.24](#2024--提示词降维抗压容错与防穿帮) | 11-11 | 交叉题解绑 / ASR 语义容错 / Alt+X 垫话 / 字数弹性 / 提示板尺寸修复 | 1055 + 258 |
| [2.0.25](#2025--取消新追问排队与阅读锁定恢复直接覆盖) | 11-11 | 取消排队 / 阅读锁定，新问题直接覆盖 | 1055 + 258 |
| [2.0.26](#2026--提示板排版重做提词器级连续段落) | 11-11 | 连续段落 / 首句大字报 / 行距 1.9 / 去残影 | 1055 + 258 |
| [2.0.27](#2027--提示板恢复聊天流--双字号配置) | 11-11 | 聊天流堆叠 / 自动滚底 / 标题+正文双字号 | 1055 + 258 |
| [2.0.20](#2020--纯自用实战体验大改造) | 11-11 | 阅读锁定 / 电报体 / 回声丢弃 / 垫话 / 急救卡 | 1023 + 189 |
| [2.0.18](#2018--应用内检查更新) | 11-10 | 应用内检查更新（electron-updater） | 982 + 189 |
| [2.0.17](#2017--多问句漏答与-duplicate-判定收紧) | 11-10 | 多问句漏答 / duplicate 判定收紧 | 982 + 171 |
| [2.0.16](#2016--超长答案不再上提示板) | 11-10 | 超长答案不再上提示板 | 974 + 150 |
| [2.0.15](#2015--工程债清理) | 11-10 | 重试预算 / BM25 单一事实源 / 跨 provider token 用量 | 972 + 134 |
| [2.0.14](#2014--真实-hr-面复盘闭环--提示词冲突消解--交付闭环) | 11-10 | HR 面复盘 5 大模块 / 提示词冲突消解 / 交付闭环 | 972 + 103 |
| [2.0.13](#2013--输入归一化--意图路由--会话证据账本) | 11-09 | 输入归一化 / 意图路由 / 证据账本 | 969 + 54 |
| [2.0.12](#2012--deepseek-截图问答修复) | 11-08 | DeepSeek 截图问答修复 | 928 |
| [2.0.11](#2011--q3q5-分项覆盖) | 10-31 | Q3/Q5 分项覆盖 | 923 |
| [2.0.10](#2010--q10-流程拆分--短答重试--kv-双指标) | 10-31 | Q10 流程拆分 + 短答重试 + KV 双指标 | 918 |
| [2.0.9](#209--收尾锚点--句数约束--编号保护) | 10-31 | 收尾锚点 + 句数约束 + 编号保护 | 915 |
| [2.0.8](#208--kv-cache-重排--指令去重--首句分型) | 10-31 | KV Cache 重排 + 指令去重 + 首句分型 | 907 |
| [2.0.7](#207--动作类问题防腰斩) | 10-31 | 动作类问题防腰斩 + 分项点名 + 结尾反问拦截 | 875 |
| [2.0.6](#206--客观直答与多问必答) | 10-31 | 客观直答 + 多问必答 + 独占性夸大修复 | 855 |
| [2.0.4](#204--开源新技术高情商兜底) | 10-31 | 开源新技术三步兜底 | 832 |
| [2.0.3](#203--prompt-动态绑定与题型扩展) | 10-31 | 题型动态绑定 + concept/fit + 多维覆盖 | 828 |
| [2.0.2](#202--简历上下文与设计算法预算修复) | 10-31 | 简历上下文 + 设计/算法预算 + 事实红线 | 789 |
| [2.0.1](#201--内置面经库与一键自我介绍) | 10-31 | 内置面经库 + 一键自我介绍 | 765 |
| [2.0.0](#200--版本线升级与-1027-同代码) | 10-30 | 版本线升级（代码同 1.0.27） | 738 |
| [1.0.27](#1027--asr-影子纠错--bm25-灰度检索) | 10-30 | 影子纠错 + BM25 灰度 | 738 |
| [1.0.26](#1026--音频封板--kv-cache-重排--复盘闭环) | 10-30 | 封板/缓存重排/首句量化/复盘 | 726 |
| [1.0.25](#1025--说话人判定-v0-与复盘留档) | 10-30 | 候选人门控/复盘留档/静默安装 | 707 |
| [1.0.24](#1024--第一批能力补齐) | 10-30 | 热键/隐身/缓存/留档/预算/备战/高亮 | 681 |
| [1.0.23](#1023--提示板主题与尺寸electron-45历史评分回看) | 10-30 | 主题/尺寸/Electron/历史评分 | 631 |
| [1.0.22](#1022--提示板看不穿圆角消失) | 10-30 | 提示板透光 + 圆角 | 630 |
| [1.0.21](#1021--设计系统丢失导致侧边栏与控件走样) | 10-30 | 恢复被丢失的设计系统 | 630 |
| [1.0.20](#1020--上线前全检的修复) | 10-30 | 上线前全检修复（安全 + 数据完整性） | 630 |
| [1.0.19](#1019--ai-应用岗的题型缺口与追问重复) | 10-25 | AI 应用岗题型 + 追问去重 | 604 |
| [1.0.18](#1018--模拟面试与面试打分) | 10-23 | 模拟面试 + 四维打分 | 566 |
| [1.0.17](#1017--带应答前缀的追问) | 10-23 | 「好的，继续」这类追问 | 491 |
| [1.0.16](#1016--语音链路白等-12-秒) | 10-23 | 语音出答案慢 2 秒 | 475 |
| [1.0.15](#1015--还有吗不再答还有一点) | 10-20 | 纯追问继承上一题题型 | 475 |
| [1.0.14](#1014--说了两个项目只讲一个) | 10-20 | 不许开一个交付不了的清单 | 460 |
| [1.0.13](#1013--悬浮窗长答案不跟尾) | 10-20 | 提示板跟随滚动 | 460 |
| [1.0.12](#1012--真实会话导出暴露的四个缺陷) | 10-20 | 半句 / 降级 / 题型 / 寒暄 | 458 |
| [1.0.11](#1011--playwright-真-ui-e2e) | 10-20 | 真窗口自动化测试 | 439 |
| [1.0.10](#1010--技术题预算-150--180) | 10-20 | 技术题写不完 | 439 |
| [1.0.9](#109--联网搜索只接公司调研) | 10-20 | 答题链路不联网 | 439 |
| [1.0.8](#108--别名系统--上下文合并) | 10-20 | 知识库命中率 80% → 92% | 427 |
| [1.0.7](#107--比较类问句的尾巴不占分母) | 10-20 | 「有啥不一样」漏判 | 410 |
| [1.0.6](#106--token-级覆盖率修掉-conststatic-串味) | 10-20 | 答错条目 | 401 |
| [1.0.5](#105--1500-字截断变成看得见) | 10-20 | 长条目被静默截断 | 395 |
| [1.0.4](#104--条目没起标题时的兜底) | 10-20 | 空标题导致两条通道全断 | 391 |
| [1.0.3](#103--反向匹配与字数下限) | 10-20 | 条目比问题短就命中不了 | 381 |
| [1.0.2](#102--知识库保真度第一轮) | 10-20 | 答的和库里存的不一样 | 367 |
| [1.0.1](#101--题型扩到-11-种项目题-1000-字) | 10-19 | 题型与预算重定 | 348 |
| [1.0.0](#100--首个可分发版本) | 10-19 | 提示词分层 + 转写过滤 + 导出 | 303 |

---

## 2.0.31 · 首句给结构不给字数 · 项目名强制带证据 · 信息密度

**2026-11-30**

### 起因

2.0.30 的 45 题 live A/B 把 7 条修复的成效算清楚了：整体 7.64 → **7.92（+0.28）**，四维与五个分节全线上涨，12 题升 ≥0.5。但同一份报告暴露了**两条规则本身写错了**：

- **#24 掉了 1.40**（7.80 → 6.40）。评分员原话：「整体偏框架，没提 LLM-as-judge 的一致性校准，也没说样本量和显著性，最后『Trinity 里就是这么做的』一带而过，**缺具体数字**」。基线那版明明有 `0.9586 → 0.9952` 的量化对比。
- **首句 >45 字从 4 题涨到 6 题**，而且六条全是定义题，47–64 字不等（#8 有 64 字）—— 比放宽前更差。

### 根因

1. **M-5 犯了个低级错误：给了字数额度。** 原措辞是「定义题首句放宽到 40 个汉字」，本意是给「Promise.all 是一票否决，race 是抢第一个结果」这类必须一口气说完的并列定义留空间。实际效果是模型把「放宽到 40」读成「定义题可以写长句」，一路写到 47–64 字。**放行字数就是放行，模型只会往上用满。**
2. **M-3 同时下了两道禁令，把它们打成了一条。** 「最多提一次项目名」+「禁内部工具名顶替通用手段」叠在一起，模型的最优解变成「项目名压到一句空话、一个数字都不给」—— 恰好把 #24 最有说服力的量化证据一起砍掉了。而 #40 又没压住（从「堆组件名」变成「堆 452 项断言」），说明这条规则在该收敛的地方没收敛、该给证据的地方过度收敛。
3. **形态类规则已经到顶。** delivery +0.33、usable +0.44 涨得漂亮，但 correct 只涨 0.22、depth 只涨 0.18。四条下降题（#24 −1.40、#26 −0.60、#42 −0.80、#44 −0.50）的评语全部指向同一件事：**字写规矩了，但没有更多事实被讲出来**。

### 改动

| 文件 | 位置 | 改法 |
| --- | --- | --- |
| `src/main/ai/prompts.ts` | `ORAL_FORMAT_LINE` ① 的例外句 | 删掉「放宽到 40 个汉字」，换成「首句仍限 25 字，但允许『X 是 Y』接『它的核心机制是 Z』的两句结构」——**给句子结构，不给字数**，并明写「首句不许因为『这是定义题』就变长」 |
| `src/main/ai/prompts.ts` | `buildQuestionBinding` OBJECTIVE 分支 `NAME BUDGET` | 改成「最多一次，**且每次出现必须跟着一个具体数字、量化对比或明确的工程载体**；只提名字不带证据（『我在 Trinity 里就是这么做的』）比不提更糟」 |
| `src/main/ai/prompts.ts` | 新增 `INFO_DENSITY_LINE`（548 字符），在 `dynamicParts` 无条件注入 | 「优先给出背景里的具体数字、参数、文件名或工具名，而不是泛泛而谈」；给了对照示例（「做了完整的评测体系」vs「固定 200 条基准集、单变量消融、nDCG 0.9586→0.9952」）；声明「载体要落到能被追问的粒度」；末句堵死它变成编造的借口：「这一节只决定已有的先用哪个，不决定能不能补一个」 |

**为什么 `INFO_DENSITY_LINE` 放 `dynamicParts` 而不是 `LENGTH_INSTRUCTIONS`**：那 15 条是题型专属字数行，同一句公共约束复制 15 遍既冗余，又会撞上 `noTipPrompt.trimEnd().endsWith(LENGTH_INSTRUCTIONS.behavioral)` 这类尾部断言；更关键的是 `registerLine`（hr_daily / tech_deep）与 `kbFocus` 两个分支根本不走 `LENGTH_INSTRUCTIONS`，塞在那边会漏掉最常命中的档位。放 `dynamicParts` 覆盖 15 题型 × 全部档位（单测里专门验了 `register: 'hr_daily'` 那一支）。

### 实测

- `npm run typecheck` 0 error
- `npm run test:unit` **43 files / 641 passed**（2.0.30 是 640，本轮 +1 条信息密度断言）
- `npm run test:legacy` **1058 / 1058**
- `npm run eval:prompt:mock` 确定性门禁全绿
- `tests/prompt-v2027.test.ts` **15 passed** —— 五个题型的静态前缀 SHA-256 全部仍是原值，`INFO DENSITY` / `首句仍限 25 字` / `NAME BUDGET` 三个新标记都验过「不在 prefix 里」
- **live 效果未测**：这三条改动的真实收益要再跑一轮 45 题 A/B 才知道。单测只能证明「约束注进去了」，而上一版 M-5 的错误恰恰是「注进去了但用错了」，所以这里不做推断。

---

## 2.0.30 · 结构优先与绝对断言封禁（45 题实测修复）

**2026-11-30**

### 起因

用「AI 应用开发工程师」岗位 45 道真题真跑了一遍（真实 API、真实提示词链、真实简历 + 真实知识库），
逐题保留原文并四维打分。总均分 7.64，但失分最集中的三处都不是「不会」，而是提示词自己打架：

- **#10 与 #38 都只有 5.5 分**，现象相同 —— 讲到第二点就断。#10「第二是断点续跑」后面直接没了，
  异常恢复、幂等重放、超时人工介入全缺；#38 前端只到「不要每来一个字符就 setState」就停。
- **#40 只有 4.5 分**：「截断后的假绿产物拦截率达到了百分之百」—— 没依据的绝对化数字。
- **#40 通篇 AgentDeck/SpecKit**，没讲 lint / 类型检查 / CI 门禁 / 覆盖率 / PR 评审，
  评分员原话「像背自家模板」。
- 另有 4 题首句超 45 字（#16/#18/#25/#27），都是必须一口气说完的并列定义。

### 根因

`LENGTH_INSTRUCTIONS.technical`（≤330 字）与 `.concept`（≤400 字）的硬目标，和题型块要求的
「三段结构 / 逐点展开」互相挤压 —— 模型优先服从字数，把结构砍了。而 `FACT_LOCK_BLOCK` 只管
「项目数字」，不管「技术论断里的绝对量词」；`QUESTION_TYPE_BLOCKS.technical` 已禁「贴岗位」，
却没禁「用内部工具名顶替通用手段」。

### 改动

| 落点 | 内容 |
| --- | --- |
| `src/shared/promptTypes.ts` `LENGTH_INSTRUCTIONS.technical` | 加 `STRUCTURE BEATS BUDGET`：结构没讲完时允许跑到约 450 字，再在下一个句号收尾 |
| 同上 `.concept` / `.design` | 分别放宽到约 520 / 650 字；原目标值（≤330/≤400/≤550）保持不变，供既有断言比对 |
| `src/main/ai/prompts.ts` `FACT_LOCK_BLOCK` | 新增【禁止绝对断言】：禁「百分之百/压到零/绝对不会有」，拿不准的机制禁「只能/必须/一定」 |
| 同上 `buildQuestionBinding` OBJECTIVE 分支 | 新增 `NAME BUDGET`：技术题最多提一次自己的项目名，禁内部工具名顶替通用手段 |
| 同上 `QUESTION_TYPE_BLOCKS.concept` | 新增 `ENUMERATION FLOOR`：列举题至少三项，每项一句机制 |
| 同上 `ORAL_FORMAT_LINE` | ① 定义类题首句放宽到 40 字（其余仍 25）；新增 ④ 禁止「您随时打断我」这类对考官说的话 |

静态前缀一个字节没动 —— `tests/prompt-v2027.test.ts` 的五个题型 SHA-256 全部仍是原值。

### 实测

| 指标 | 2.0.29 | 2.0.30 |
| --- | --- | --- |
| `test:unit` | 43 files / 631 | **43 files / 640**（+9 条 M-1…M-7 断言） |
| `test:legacy` | 1058 | **1058** |
| `eval:prompt:mock` | 确定性门禁全绿 | **全绿** |
| `prompt-v2027` 前缀 SHA | 15 passed | **15 passed** |
| 静态前缀长度 | 14,392 字符 | **14,392 字符**（未变） |

45 题的格式体检（同一批题、同一评分口径）：超 400 字 8 题、首句超 45 字 4 题、绝对化断言 2 题、
内部实现替代通用手段 1 题、代码围栏 / 列表符号 / 铺垫式开场 / 迎合式收尾 **全部 0 题**。
本次只改提示词、未重跑 45 题；live A/B 留待下次跑测验证这六条是否真的把分数抬起来。

**未覆盖**：`M-7` 只补了数字口径的边界例句（「七成多的会话命中九成以上」这种分布描述不算换算），
未改判据本身；HR 分节均分偏低（6.89）是 context 缺姓名/学校/城市等硬事实导致，提示词解不了，
需要在设置里加个人信息字段注入 context。
## 2.0.29 · 字数口径统一 + 连问分诊落地 + 主窗口视觉铺平

**2026-11-30**

### 起因

v2.0.28 的审查报告末尾留了两处「测试断言锁死了文本、所以没敢动」的冲突。用户拍板：**改断言、改文案，稳定优先**——
这两条在实战里都致命，比断言本身值钱。同一轮还要求把主窗口剩下四页按 `DESIGN_SYSTEM.md` 铺平，作为「架构与视觉双双稳定」的收尾版。

### 根因

- **字数口径三套并存**：`ROLE_AND_FORMAT` 里同时写着 `The LENGTH line ALWAYS wins`（永远优先）和
  `Every LENGTH cap below is a SOFT REFERENCE`（软参考），而 15 条 `LENGTH_INSTRUCTIONS` 逐条写 `HARD LENGTH CAP`（硬上限）。
  模型面对三个词随机挑一个执行——要么把半句话切掉，要么写超了硬收。
- **连问分诊被架空**：`ROLE_AND_FORMAT`（静态前缀，离题目几万 token）声明「三问以上首问详答、其余 ≤50 字，此规则赢过 MULTI-PART」，
  但 `buildMultiPartDirective` 拼在 **user message 末尾**、离题目最近，无条件要求「从 1. 开始编号 + 每点 strictly 1 to 2 short sentences」。
  近因压过远因，模型照着编号写小作文。

### 改动

- `src/shared/promptTypes.ts`：11 处 `- HARD LENGTH CAP:` + 3 处 `- LENGTH CAP:` → `- LENGTH TARGET:`；
  新增导出 `LENGTH_TARGET_RULE`（「目标是软参考，解释复杂机制可轻微超出，在下一个句号处自然收尾，绝不写半句，也不许为凑字数灌水」）；
  `technical` / `design` 里各自那句软参考说明删掉，由常量统一承担，不再重复。
- `src/main/ai/prompts.ts`：`baseLengthLine` 的兜底分支改为「`LENGTH_TARGET_RULE` + 题型字数行」；
  规则行拼在字数行**之前**，所以 `_qa/unit/tests.ts:3578` 那条 `trimEnd().endsWith(LENGTH_INSTRUCTIONS.behavioral)` 仍然成立，不用改。
- `src/main/ai/prompts.ts` `buildMultiPartDirective`：`parts.length >= 3` 时在最前面插【连问拦截】段，
  把 ROLE_AND_FORMAT 的分诊策略声明为最高优先级、本段编号规则降级为短句陈述。
  只在 ≥3 项时加——2 项时「首问详答 + 其余 ≤50 字」本身不成立，写了就是一条执行不了的规则。
- 断言同步：`_qa/unit/tests.ts`（`533` / `2211` / `3563`）、`tests/prepared-prompt.test.ts:73`、
  `tests/prompt-v2023.test.ts:71-73`、`tests/prompt-v2024.test.ts:156-167` / `247` / `250`。
- 主窗口视觉：`SetupPage` / `MockPage` 容器 `px-10 py-10`、页头 28px/600 + 13px 副标、
  `SetupPage` 6 处 / `MockPage` 3 处 `.card` 去卡片改 `mb-10`、分组名统一 13px/灰；
  `KnowledgePage` / `HistoryPage` 栏内边距 `p-4` → `p-5`；
  `.label` 全局 12px 大写 → **15px 常规**，与设置页 `Row` / `Field` 标题同字号。
  **`OverlayPage` 按用户要求一字未动。**

### 实测

| 项目 | 结果 |
| --- | --- |
| typecheck | 0 错误 |
| Vitest | 603 / 603（42 files） |
| legacy | 1058 / 1058 |
| `eval:prompt:mock` | 全绿；结论行「维持现状（新版无可测收益）」 |
| 静态前缀 | `prompt-v2027.test.ts` 15 tests 通过 → SHA-256 与长度均未变 |
| 设置页 | 4179px（与 v2.0.28 持平），h1 28px，分组名 13px，`overflowX 0` |
| 准备页 | 1859px，h1 28px/600，字段标签 15px，`overflowX 0` |
| 模拟面试 | 1073px，同上 |
| 知识库 / 历史记录 | 分栏不滚整页，`overflowX 0` |

### 未覆盖

- 报告里的建议 1、2（把冻结前缀从 14585 字压到 11000、把 CONTENT PRIORITY 挪到动态段）**本轮明确不做**——
  动静态前缀要重冻哈希，v2.0.29 是稳定版，这类结构性重构留给 v3.0。
- 历史页的真实浏览器截图这次是空列表（harness 里没有会话），只验证了分栏骨架与内边距。

---

## 2.0.28 · Prompt 体系审查：解掉 4 处冲突 + 修静态前缀随题型浮动

**2026-11-30**

### 起因

要求对 Prompt 体系做一次深度健康审查与瘦身：冲突、冗余、注意力、缓存与安全四个维度，
并在**不破坏静态前缀 SHA-256 冻结**的前提下直接改代码，改完 typecheck / test:unit / test:legacy 必须全绿。

### 根因

- **project 首句三处打架**：题型块要「首句含架构 + 量化结果」、`buildFirstSentenceRule` 要「不要把数字塞进首句」、
  user message 的 `buildExperienceFirstSentenceDirective` 要「首句必须含真实结果指标」。同一道项目题，三个互相否定的首句要求。
- **静态前缀随题型浮动（缓存杀手）**：知识库段的可用额度算的是 `PROMPT_CHAR_BUDGET - 静态部分 - 动态部分`，
  而动态部分含历史 / 题型块 / 字数行 / 账本——对话越长裁得越狠。
  45 条 × 940 字的知识库下实测：greeting 前缀 57858 字、technical / behavioral / project 均 41163 字，
  **两种长度意味着换一次题型缓存当场失效一次**。

### 改动

- `src/main/ai/prompts.ts` 新增 `DYNAMIC_RESERVE_CHARS = 9_000`；`buildBoundedKnowledgeBaseSection` 改用静态部分 + 预留额度算裁员，
  并保留一轮「按硬额度再收」的兜底（`contentLimit ×0.6`、`maxEntries ×0.7`，上限 8 轮）。
  效果：知识库段的裁剪结果不再受对话长度影响，前缀逐轮一致。
- `QUESTION_TYPE_BLOCKS.project` 删掉第二份首句规则（只留一行指针指向 `FIRST SENTENCE RULE`）；
  `buildFirstSentenceRule` 的 project 分支改成「首句点名项目 + 是什么，量化结果放同句或下一句，不许缺价值暗示、不许报简历没有的数字」。
- `QUESTION_TYPE_BLOCKS.technical` 1794 → 1274 字符：CROSS-OVER 四行合一行、口播枚举与禁 Markdown 合一行、checkable anchor 砍掉后半句。
- `buildSplitBrainGuardBlock` 的口述原文从「插两次」改成第二次用指代——原来整段口述贴在 user message 末尾，会盖掉题型块。
- `_qa/prompt-metrics.cjs`（度量）、`_qa/prompt-prefix-stability.cjs`（前缀稳定性对照）、`_qa/prompt-audit-2026-11-30.md`（审查报告）。

### 实测

| 项目 | 改前 | 改后 |
| --- | --- | --- |
| 系统提示词平均长度 | 17502 字符 | 17445（−0.3%） |
| technical | 19322 | 18802 |
| design | 18462 | 18269 |
| project | 19994 | 19851 |
| 题型块合计 | 14905 | 14074（−831） |
| 前缀长度（45 条 ×940 字知识库） | 57858 / 41163（2 种） | 41163（4 题型逐字一致） |
| Vitest | — | 603 / 603 |
| legacy | — | 1058 / 1058 |

**瘦身幅度只有 0.3%，原因已写进报告**：静态前缀 14585 字占平均总长的 83%，且 SHA-256 冻结，
可动的只有约 2900 字（17%）。「瘦身 25%」这个前提在数学上不成立——要真瘦身必须先松开前缀冻结，那是 v3.0 的事。

### 未覆盖

- 前缀稳定性 bug 在**默认配置下不触发**（默认库限额 10 条 × 400 字 = 4000 字符，远低于稳定上限），
  只有大库长对话才暴露；报告里如实标注了这一点。
- `CLOSING ANCHOR` 三处逐字重复、「不许编造」20+ 处、「结尾禁问句」三处——都在冻结前缀或断言锁定范围内，本轮没动。

---

## 2.0.27 · 提示板恢复聊天流 + 双字号配置

**2026-11-11**

### 起因

v2.0.26 为了「只渲染当前题」把历史列表整个删了，用户实测后要求改回聊天记录式布局：
旧问答保留、新问答向下生成、旧内容自然向上顶。同时要能分别调「问题标题字号」和「正文字号」。

### 根因

- v2.0.26 的「只渲染一条」确实消灭了重影，但代价是旧题一出现就消失，面试中想回看上一题没门。
- 重影的真正成因是**同一题被渲染了两次**（历史列表 + live 区），不是「渲染历史」本身。

### 改动

- `OverlayApp.tsx`：单一数据源 `items = turns (+ 正在生成的这一题)`，一个 `map` 渲染全部；
  **任何时刻一个 turn 只出现一次**，从结构上根除重影。每条 `mb-5` + 左边框，无 `absolute`。
  最后一条高亮（`border-accent/50`、答案 `text-app-text`），历史条目淡化（答案 `opacity-60`、题目 `text-app-muted`）。
- 自动滚底：`items.length` 或 `answer` 变化时 `scrollTop = scrollHeight`；用户往上滚（`onWheel`）
  关掉跟随，滚回底部（`onScroll` 判定 <24px）重新打开。
- 字号拆成两个：`overlayTitleFontSize`（默认 14，11–20）与 `overlayBodyFontSize`（默认 18，14–28），
  旧字段 `overlayFontSize` 保留作兜底。设置页「字号」拆成「问题标题字号」「正文字号」两个滑块。
- `OverlayAnswer.tsx`：首句放大改为正文 +6px（18 → 24），正文字号下限降到 12 只作防呆。

### 实测

| 项目 | 结果 |
| --- | --- |
| typecheck | 0 错误 |
| Vitest | 258 / 258 |
| legacy | 1055 / 1055 |
| e2e | 34 / 34（+「聊天流：三题依次堆叠」） |

新用例连发三题，断言：前两题成为 `overlay-turn`（历史）、最后一题是 `overlay-live`、
三条 `getBoundingClientRect()` 严格上下不重叠、`position !== 'absolute'`、
容器 `scrollHeight - scrollTop - clientHeight < 48`（自动滚到底）。

### 未覆盖

- 「往上翻看历史时暂停自动滚动」只有 `onWheel` / `onScroll` 的实现，e2e 没模拟滚轮
  （Playwright 的 `mouse.wheel` 在无边框透明窗口里不稳定），需要真机确认手感。
- 历史条目最多保留本场全部 turns，场次很长时 DOM 节点会多；暂未做虚拟列表。

---

## 2.0.26 · 提示板排版重做：提词器级连续段落

**2026-11-11**

### 起因

用户实测反馈：提示板文字全挤在左侧、几乎每个短语都在换行、行距极挤，
真实面试里视线频繁跳跃、极易看错行；左上角/左下角还残留上一题的灰色重影。

### 根因

- v2.0.20 的「电报体大字报」把答案按 ≤25 字切成一条条独立 `<div>`——那是为**扫读**
  设计的，但候选人实际是在**念**，切卡等于人为制造换行。
- 正文 `line-height: 1.5` 在深色半透明底上会让上下行粘成一片。
- 历史列表（`turns.map`）和 live 区同时渲染当前题，落库那一刻同一段话出现两次，
  就是截图里那两处残影。

### 改动

- `OverlayAnswer.tsx` 重写：删掉 `splitTelegramCards` 切卡，改成首句（到第一个句号/问号，
  ≤40 字）单独放大 + 其余整段放进**同一个 `<p>`**，`white-space: pre-wrap` 自然折行。
  正文字号下限 15px（原来跟随设置可低到 13），首句 +8px。
- `styles.css`：新增 `.overlay-body`（`line-height: 1.9`、`pre-wrap`、`break-word`）；
  `.overlay-lead` 加粗 + 亮色；`.metric-pill` / `.term-pill` 对比度与内边距加大
  （accent 32% / 天蓝 24%，`padding: 1px 6px`）；删除 `.overlay-cards` / `.overlay-card`。
- `OverlayApp.tsx`：删除 `turns.map` 历史列表，**只渲染一条**——流式中用 `question/answer`，
  落库后回落到 `turns.at(-1)`，旧题彻底不进 DOM。
- 根容器同步改成 `fixed inset-0`，不再依赖任何尺寸测量。

### 实测

| 项目 | 结果 |
| --- | --- |
| typecheck | 0 错误 |
| Vitest | 258 / 258 |
| legacy | 1055 / 1055 |
| e2e | 33 / 33 |

e2e 的「电报体」用例改写成「提词器排版」：断言 `overlay-card` 数量为 0、正文只有一个 `<p>`、
`white-space: pre-wrap`、行高 ≥ 28px、正文宽度 ≥ live 区 85%、首句字号比正文大 4px 以上。
另外三条原本直调 `ai.ask` 的用例改走 `asr:utterance` 真链路（直调不设 `question`，
live 区不渲染），并在断言前等流式推完。

### 未覆盖

- 提示板内不再回翻历史问答（回看交给「历史记录」页）——这是用户明确要求，
  但确实少了一个现场回看的入口。
- 真机（真实 ASR + 会议软件）排版观感仍需用户确认。

---

## 2.0.25 · 取消新追问排队与阅读锁定，恢复直接覆盖

**2026-11-11**

### 起因

用户实测反馈：v2.0.20 加的「防顶屏排队」在真实面试里太繁琐——答案上屏后提示板进入
阅读锁定，新问题只压进队列、屏幕不动，顶栏提示「新追问已排队 · Alt+Shift+T 切换」，
右上角还挂一个琥珀色胶囊。面试节奏本来就快，多按一次键、多看一眼提示，反而比被顶走
更打断。用户要的是：**新问题直接覆盖当前屏幕并开始回答**，不需要额外点击或快捷键。

### 根因

「保护正在读的答案」和「跟上面试官的新问题」在提示板上是互斥的。v2.0.20 选了前者，
但真实场次里后者的代价更高：面试官问完新题就在等你答，屏幕上却还是上一题的答案，
等于答非所问。锁定态还额外引入三个状态（`readingLockRef` / `queued` / `queuedRef`）、
一条全局热键和一个胶囊组件，任何一处漏清都会让下一场开局卡住。

### 改动

- `OverlayApp.tsx`：删除 `readingLockRef`、`queued` / `queuedRef`、`setReadingLock()`、
  `clearQueued()`、`enqueueQuestion()`、`takeQueuedQuestion()`；`handleQuestion()` 去掉
  阅读锁定分支与 `options.force`（只保留「短催促合并」这一层拦截）；删除 `overlay:queued`
  胶囊 UI、顶栏「新追问已排队」文案、裸 Tab 切换、`overlay:next-question` 监听；
  清理 8 处 `setReadingLock(...)` / `clearQueued()` 调用点（会话结束、窗口隐藏、重建、
  Alt+E 重刷、极简重述、急救卡等）。
- `ipc.ts`：删除 `OVERLAY_NEXT_SHORTCUT = 'Alt+Shift+T'` 常量与对应 `globalShortcut.register` 块。
- `styles.css`：删除 `.overlay-queued` / `-text` / `-key` 四个规则。
- `OverlayPage.tsx`：设置页快捷键列表把 `Alt+Shift+T` 换成 `Alt+X 静默中止`。
- **保留 Alt+X**：仍然 abort 在途生成 + 清掉长稿 + 留一句收尾垫话。
- **旧请求一定被 abort**：主进程 `beginAskRequest()` 在每次 `ai:ask` 开头就
  `activeAskController?.abort()`，任意时刻只有一条在跑；渲染端 `requestIdRef` 会丢掉
  旧请求残留的 token，不会出现两段答案交错。

### 实测

| 项目 | 结果 |
| --- | --- |
| typecheck | 0 错误 |
| Vitest | 258 / 258 |
| legacy | 1055 / 1055 |
| e2e | **33 / 33**（+「新问题直接覆盖，不排队」） |

e2e 新增用例：第一题答案上屏后（旧版此刻会进入阅读锁定），直接投第二题转写，断言题面
立刻变成第二题、`overlay-queued` 数量为 0、顶栏不含「排队」、两题都落库。

### 未覆盖

- 流式**中途**覆盖没有单独造慢速 Stub 复测（stub 一次性推完 chunk）；但覆盖路径与
  「答案上屏后覆盖」完全同一条，旧请求由主进程 abort 兜底。
- 真机（真实 ASR + 会议软件）节奏验证仍需要用户按指令第四点手工确认。

---

## 2.0.24 · 提示词降维：抗压、容错与防穿帮

**2026-11-11**

### 起因

用户反馈 v2.0.23 的规则层叠太厚，在真实嘈杂面试环境里容易「顾此失彼」：

1. 「面试官经常问交叉问题（如『你在项目里是怎么用 Redis 的』），如果一律禁止提简历，会显得像背书」。
2. 「ASR 经常错字连篇且没有标点，当前系统过度依赖标点符号来判定连问和分项」。
3. 「为了避免 AI 味加入了『其实』『说白了』，但每道题都用，念的时候像念经」。
4. 「`Alt+X` 直接清屏太突兀；`Alt+5` 的话术太长，极难顺滑念出」。
5. 「280 字和 450 字的上限，会让模型在遇到复杂场景时突然砍断句子」。

### 根因

- v2.0.23 的 M2 把禁言令写成**无条件**绝对规则，而且在 `CONTENT PRIORITY`、
  `QUESTION_TYPE_BLOCKS.technical` / `concept`、`OBJECTIVE KNOWLEDGE (DIRECT)` 三处重复表述；
  同一件事说三遍，模型遇到「结合你的实践」就会收到互相打架的指令。
- 连问分诊与 `MULTI-PART COVERAGE` 的触发条件都挂在「问号 / 逗号分隔」上，
  而 ASR 原始文本常常两者都没有——规则本身没错，但根本进不了触发分支。
- 口头禅从「禁用书面语」变成「鼓励口语过渡」后只管了**单题内**频率，没管**跨题**复用，
  于是每道答案都用同一个开头。
- `Alt+X` 把「掐断生成」和「清空屏幕」绑成同一个动作，念到一半被打断时屏幕全白，
  等于当面承认卡壳；`Alt+5` 静态卡 100 多字，念完之前面试官已经在等下一句。
- 字数上限是硬数字，`max_tokens` 与 `trimToCharBudget` 双重收紧。裁剪本身按句边界，
  问题出在**预算不给收尾余量**：复杂题在权衡讲到一半就被切。

### 改动

**M1 技术题按「纯客观 / 交叉」分流**（`prompts.ts`、`promptTypes.ts`）

- `CONTENT PRIORITY` 把 `IGNORE my resume entirely` 限定为 PURE objective knowledge question，
  新增 `CROSS-OVER EXCEPTION`：题面带「你们项目中」「结合你的实践」或明确指向具体应用场景时，
  先给一句客观原理，再自然带出「像我之前在项目里…」的落地经验。
- `BANNED ACTIONS` 改为 `BANNED ACTIONS (PURE OBJECTIVE QUESTIONS ONLY)`，删掉
  `Do NOT try to connect a generic technology concept to the candidate's past experience` 这条绝对禁令；
  `Examples must be industry examples` 与「结尾不许补『我在项目里也用过』」都改成只在纯客观题生效。
  禁用词清单 `Trinity / nDCG / StackPilot` 原样保留。
- `QUESTION_TYPE_BLOCKS.technical` 删掉 `never bolt...`、`What is banned is 「我在 XX 项目里」`、
  `then and only then` 三处绝对表述，改成「纯客观题只讲技术本身 / 交叉题允许一个相关项目」；
  `concept` 题型块与 `LENGTH_INSTRUCTIONS.concept` 同步。`company` 题的 `isCompany` 例外未动。

**M2 ASR 噪声的语义容错**（`prompts.ts`）

- `ROLE_AND_FORMAT` 新增 `【ASR 噪声容错】ASR NOISE TOLERANCE`：按语义补全句读与意图，
  明确「不要因为缺乏问号就判定它不是提问」，并点名「再 / 另外 / 还有 / 以及」这类
  无标点并列连接词也算多个诉求。
- `RAPID-FIRE TRIAGE` 新增 `TRIGGER BY MEANING, NOT PUNCTUATION`；`MULTI-PART COVERAGE`
  同步认 `SEVERAL PARALLEL REQUESTS recognisable from meaning alone`。
  两条都落在**提示词层**，没有动 `classifyQuestionType` / `extractExplicitParts` 的正则——
  30 题实测调过的分类边界不该为了「容错」被重新撬开。
- 全串仍不含字面 `?` / `？`：新文案一律用「问号」汉字词或 "question mark" 表述，保住 KV 静态前缀门禁。

**M3 口头禅不复用**（`prompts.ts`）

- `FILLER DISCIPLINE` 追加：单次回答最多用一次「其实」或「说白了」，
  **绝对禁止连续两个回答用相同口头禅开头**；每题必须变换开场方式
  （直接给结论 / 引入场景 / 指出问题 / 接上一句）。

**M4 UI 防穿帮**（`rescueCards.ts`、`OverlayApp.tsx`、`ipc.ts`、`preload/index.ts`）

- `Alt+X` 从「一键清屏」改成「静默中止」：主进程仍 `abortActiveAsk()` + 广播 `overlay:clear`；
  渲染端 `silentAbort()` 清掉题面 / 答案 / 垫话 / 排队 / 阅读锁，但把 `abortFiller` 设为
  `ABORT_FILLER_LINE`（「好的面试官，关于这块我先简单汇报到这里。」）并渲染成独立卡片。
  新题到来 / 急救卡 / 会话结束时清空。**不动会话、不停音频采集**，`requestIdRef` 仍置空。
- `Alt+5` 的 `honest-switch` 从 100 多字砍到 34 字，停在「我的思路是……」，
  推导内容交给屏幕下方的通用结构；`cues` 与胶囊提示同步。
- 新增 e2e 用例直接投 `overlay:clear`，断言长稿没了、垫话在、空态块不渲染。

**M5 字数弹性**（`promptTypes.ts`）

- `QUESTION_BUDGETS`：technical 280 → **330**、design 450 → **550**；
  `minTokens` 700 → 800 / 1100 → 1300，仍满足 `maxChars × 2 ≤ minTokens`。
  用户口径是「1.2 倍弹性缓冲」，按给定数字取整落到 330 / 550（1.18× / 1.22×）。
- 两档 `LENGTH_INSTRUCTIONS` 写明「上限是软参考，逻辑没讲完就在下一个句号自然收尾，绝不切半句」；
  `ORAL NATURALNESS` 再加一条对所有题型生效的 `SOFT REFERENCE` 规则。
- `charBudgetForParts` 的 640 天花板**刻意不动**：它是「念得完」的保护线，派生预算随 base 自动抬
  （design 3 项 570、5 项 610），裁剪端本来按句边界动刀。

### 实测

| 项目 | 结果 |
| --- | --- |
| typecheck | 0 错误 |
| Vitest | **258 / 258**（+25：`prompt-v2024` 16 条 + `overlay-size` 9 条） |
| legacy | **1055 / 1055**（+1） |
| e2e | **32 / 32**（+Alt+X 垫话、+双击手柄复位） |
| KV 静态前缀 | 五段顺序不变；跨题型 / 历史 / 内置资料 / 分档逐字一致；全串无问号 |

- 旧断言按 v2.0.24 语义同步（**不是删断言**）：预算 330 / 550、多分项 cap 570 / 610 / 630 / 640、
  `Do not exceed 570 / 610`、Alt+5 话术 ≤40 字、垫话逐字一致。
- `docs/PROMPTS-EXPORT-2.0.24.md` 由 `_qa/export-prompts.ts` 直接调真实函数生成，可逐字复核本版提示词。

### 未覆盖

- 真实模型在「你们项目里怎么用 Redis」上的表现**未做本版复测**；离线断言只证明约束已注入。
- `Alt+X` 全局热键本身与会议软件抢键仍需手工验证（Playwright 只覆盖事件之后的链路）。
- ASR 语义分诊是提示词层判断，代码层 `extractExplicitParts` 仍按标点抽分项；无标点连问不会触发
  `REQUIRED PARTS` 骨架，靠模型自己分诊，极端连问待真机复测。口头禅跨题不复用同理，需真人连念几题。

### 修订 · 提示板拖大后出现「大面积空白」（2026-11-11 晚）

真实反馈：拖了一下右下角缩放手柄，提示板变成 1126×579（默认 620×260 的 3.2 倍面积），
内容只有两行电报体短卡，剩下是半透明空白，还和主窗口大面积重叠，看起来像布局坏了。

根因（三条叠加）：

- `overlay:resizeTo` 把**渲染端请求的原始尺寸**写进设置，而 `resizeOverlayTo` 内部已经
  clamp 过一轮——两边不一致，设置里存的是没落地的数。
- `rememberOverlaySize` 恢复时只校验下限，持久化里的超大值会在下次启动原样恢复，
  一次误拖变成永久故障。
- 根容器用 `h-screen / w-screen`（100vw / 100vh），在透明无边框窗口连续 `setBounds`
  + 175% 缩放下，视口与窗口实际尺寸可能短暂不一致，面板只占窗口一部分，其余全透明。

修复：

- 尺寸常量与钳位抽到 `src/shared/overlaySize.ts`（纯函数，Vitest 可直接跑）；
  `OVERLAY_MAX = 900×480`，再按当前工作区 72% / 62% 收口。
- `resizeOverlayTo` 返回**真正落地**的尺寸，`overlay:resizeTo` 用它持久化；
  `rememberOverlaySize` 同样过钳位。
- 根容器改 `h-full / w-full`，`html / body / #root` 补 `width: 100%`。
- 缩放手柄**双击恢复默认尺寸**：`resizeTo(0, 0)` 走复位分支，不新增 IPC；
  判定用 `pointerdown` 的 `detail >= 2`（`preventDefault` 会吃掉 dblclick）。

实测：Vitest **258 / 258**（+9，`tests/overlay-size.test.ts`）、legacy 1055 / 1055、
e2e **32 / 32**（+双击复位）。用户侧 `settings.json` 已备份
（`settings.json.bak-overlay-20261111`）并恢复为 620×260。

### 追加修复 · 正文只占左侧 1/3（同日 22:00）

现象：窗口已经是 1126px 宽，正文却只占左边约 375px，右侧大片空白、句子提前换行。

- 根因：透明无边框窗口连续 `setBounds` 后，Chromium 的 **CSS 视口单位停在旧值**
  （`100vw` 仍是拖动前的 375px）。`h-screen / w-screen`、`w-full` 全部按旧宽度排版，
  换单位（vw → %）没用——百分比最终也挂在视口上。
- 修复：
  - 主进程 `resizeOverlayTo` 之后调 `webContents.invalidate()`，强制重建合成层、对齐视口；
  - `overlay:resizeTo` 把**真实落地尺寸**通过 `overlay:size` 推给渲染端；
  - 渲染端用这个像素值直接设根容器 `style.width / height`，并监听 `resize` 兜底；
  - 容器链补 `w-full / min-w-0`（`overlay-shell` / `overlay-turns` / `overlay-turn` / `overlay-live`）。
- 核对结论：正文链上**没有** `max-w-*`，也没有 `word-break: break-all`。
  `max-width: 82%` 只属于「新追问」胶囊，`word-break: break-word` 只属于 Markdown 正文，
  都是合理用法——提前换行纯粹是容器宽度不对。

### 追加修复 2 · 正文仍只占左侧 1/3 的真正根因（同日 22:36）

用户装完 2.0.25 复测，现象不变。查运行时数据：提示板窗口实际 **896×344**，正文只占 ~340px。

- **真正根因**：`window.innerWidth` 在透明无边框 + 175% 缩放下**停在窗口创建时的旧值**
  （896 的窗口报 340）。上一版把根容器宽度设成 `innerWidth`，等于把错误值固化；
  而 `overlay:size` 只在 `resizeTo` 时推送，**启动路径根本不经过它**，所以永远修不回来。
- 修复：
  - 主进程新增 `overlay:getSize`（返回 `getBounds()`）；渲染端挂载时主动拉一次，
    并在 80 / 350 / 900ms 各补一次（首帧布局、DPI 重算都发生在之后）。
  - `createOverlayWindow` 绑 `on('resize')` + `did-finish-load`，任何尺寸变化都推
    `overlay:size`（40ms 节流）；`showOverlay()` 显示时也推一次。
  - 渲染端 `apply()` 打一条 `viewport(source) main=.. inner=.. dpr=..`（只前 3 次），
    下次再有异常，diag.log 直接给出三者关系。
- **测试里的假绿也修了**：原来断言 `shell.width ≈ innerWidth - 12`，两者一样错时仍然通过；
  现在改成 `shell.width ≈ 主进程 bounds - 12`，误差 < 6px。
- e2e 新增断言：拖动后 `overlay-shell` 宽度必须等于 `innerWidth - 12`（左右各 6px 内边距），
  误差 < 6px，且 `innerWidth > 700`。

---

## 2.0.23 · Prompt 终极调优 + 实战防翻车补丁

**2026-11-11**

### 起因

用户实测反馈三条：

1. 「回答过于干瘪像提纲，缺乏网页版 DeepSeek 的自然、开放与深度」。
2. 「回答技术八股题（如 Redis 原理）时，模型总是强行拉扯简历里的项目（如 Trinity），显得知识面极窄」。
3. 真实面试高压下要防「被连珠炮提问」「念到一半被打断」「遇到完全盲区大脑空白」。

### 根因

- 字数被 `200` 字硬上限与 `Aim for 180–200, never past 200` 地板两头夹住：技术原理题写不完一个权衡，
  又被下限逼着凑字，结果只能是提纲式短句。
- `ROLE_AND_FORMAT` 把「首先/其次」绝对禁用、把「第一句必须带量化指标」写成硬规则、
  把 `Never ask a question back` 一刀切——三条一起把口语感削平。
- `CONTENT PRIORITY` 只有一条 `my real background → JD → …`，不分题型：技术八股题也优先从简历找锚点，
  于是 RDB/AOF 也能扯到 Trinity / nDCG。
- 提示板是 `focusable: false`，被打断时既没有掐断生成的入口，也没有清空屏幕的入口；
  急救卡只有 4 张，遇到「完全没做过」的盲区没有话术。

### 改动

**M1 解开格式枷锁**（`src/shared/promptTypes.ts`、`src/main/ai/prompts.ts`）

- `QUESTION_BUDGETS`：technical 200 → **280**、general 200 → **250**、design 400 → **450**；
  `minTokens` 同步上调，保持 `maxChars × 2 ≤ minTokens`。
- 三档 `LENGTH_INSTRUCTIONS` 删掉 `Aim for … never past 200` 地板与 `FLOOR` 字样，
  改成「不设下限、按问题深度自然展开：一句背景、一句权衡、再讲结论」；
  多分项文案里的 design cap 改为动态读 `QUESTION_BUDGETS.design.maxChars`（原来硬编码 400）。
- `ROLE_AND_FORMAT`：书面连接词从「绝对禁用」降级为「避免」，给出
  `「其实」「我个人觉得」「另外一点是」「第一点」`；允许答案中间的设问/反问，只保留
  「不能以问号结尾、不把问题抛回面试官」；允许 15 字以内的自然开场缓冲
  （仍禁止「我分三块说」这类结构预览）。设问示例改成无字面问号的写法，
  避免破坏「系统提示词全串不含 ? / ？」这条 KV 前缀门禁。
- `buildFirstSentenceRule()`：量化指标从首句强制项改为「自然融入第二/第三句」。
- Few-Shot 换成口语范例：技术题「这题其实挺典型的…一阶 RC / SOS2 分段」，
  通用题「这块其实是我平时花时间最多的地方…」。

**M2 技术八股题彻底解绑简历**（`src/main/ai/prompts.ts`）

- `CONTENT PRIORITY` 改成按题型分流：technical / concept **完全忽略简历**，直接调用模型技术知识库；
  只有 project / behavioral / intro / fit 才以简历为源。
- `OBJECTIVE KNOWLEDGE (DIRECT)` 新增 `BANNED ACTIONS`，点名禁止 Trinity / nDCG / StackPilot /
  公司名 / 简历百分比，并禁止把通用概念硬连到候选人经历（除非题目明说「结合你的项目」）；
  收尾句也禁止补「这个我在项目里也用过」。
- technical 题型块删掉「可以在结尾提一句我的项目」，改为 `Answer the TECHNOLOGY ITSELF`，
  例子默认用业界通用案例（微信、淘宝、Redis 官方实现、开源框架）。

**M3 极端场景防翻车**（`prompts.ts`、`rescueCards.ts`、`ipc.ts`、`preload/index.ts`、`OverlayApp.tsx`）

- `RAPID-FIRE TRIAGE`：一次提 3 个及以上问题时，第一个核心问题给亮点，
  后续每题 ≤2 句 / 50 字，快速覆盖全部维度；触发时覆盖 MULTI-PART COVERAGE 的编号段落要求。
- `Alt+X` 一键清屏：主进程 `globalShortcut` 注册 → `abortActiveAsk()` 掐断在途流式请求 →
  广播 `overlay:clear`；渲染端 `clearScreen()` 清空题目/答案/垫话/排队/阅读锁定并把
  `requestIdRef` 置空（abort 前已发出的 token 因 requestId 不匹配被丢弃）。
  **不动会话、不停音频采集**。preload 另开 `ai:abort` 给可聚焦窗口的 keydown 兜底。
- `Alt+5 坦诚换题`：`PANIC_SLOTS` 扩到 5，新增静态卡 `honest-switch`
  （「这块我确实没有直接落地过，但我底层对类似架构比较熟悉…」），
  放在 `PANIC_ONLY_CARDS`，不进自动正则匹配表，避免短路真问题。

**M4 验证与发版**（`tests/prompt-v2023.test.ts`、`_qa/unit/tests.ts`、`tests/*.test.ts`、`docs/PROMPTS-EXPORT-2.0.23.md`）

- 新增 10 条 Vitest 验收：两道题的题型/预算/口语门禁、单题不套分点骨架、
  禁用词只出现在禁令示例、KV 前 5 段静态前缀顺序与逐字一致。
- legacy 20 处旧断言按 v2.0.23 语义同步（**不是删断言**）：预算 250/280/450、
  多分项 cap 470/510/640、`LENGTH CAP` 替代 `HARD LENGTH CAP`、`TECHNOLOGY ITSELF`、
  首句不再强制量化、急救槽位 4 → 5 并新增 Alt+5 卡断言。
- 版本升至 `2.0.23`（`package.json` / `package-lock.json` / 徽章 / 速览表 / 安装包名）；
  CHANGELOG、中英文 README、`docs/使用说明.txt` 同步，打包产物 nsis + portable 齐备。
- 生成 `docs/PROMPTS-EXPORT-2.0.23.md`：直接调用 `buildSystemPrompt()` 等真实函数导出，
  可逐字复核 ROLE / CONTENT PRIORITY / BANNED ACTIONS / LENGTH CAP / RAPID-FIRE TRIAGE。
  顺带修好 `_qa/export-prompts.ts`：版本号改读 `package.json`，并修正 KV 重构后
  `bindingFor()` 恒返回空串的问题（旧快照里每个题型都被误标成「无绑定块」）。

### 实测

| 项目 | 结果 |
| --- | --- |
| typecheck | 0 错误 |
| Vitest | **233 / 233**（+10） |
| legacy | **1054 / 1054**（+2） |
| e2e | **30 / 30** |
| 真实模型双题（deepseek-flash） | 见下 |

- **人味**：关知识库跑「说说你对前端性能优化的理解」→ general / 250 字档 / 实际 **210 字**，
  开头「性能优化我觉得先得分清楚瓶颈在哪」、中段「说白了就是三条线」「另外一点是别过度渲染」，
  连续成段、带具体手段（代码分割、虚拟滚动、精确 selector），不是分点提纲。
  挂知识库时命中《前端性能优化你一般怎么做》，预算按条目放宽到 390、实际 360 字——
  这是既有的「命中知识库以条目为准」规则，不是新字数上限失效。
- **解绑**：「Redis 持久化 RDB 和 AOF 的区别」→ concept / 400 字档 / 实际 **348 字**，
  全文只讲 RDB 快照、AOF 追加日志、fork 压力、AOF 重写、混合持久化与订单场景，
  **Trinity / nDCG / 简历项目 0 次出现**。
- **KV Cache**：真实链路第 2 题前缀命中 **87.5%**（11648 / 13306）、无知识库复测 **80.1%**；
  离线单测断言前 5 段（ROLE → 背景 → 岗位视角 → 知识库 → 追问处理）顺序固定、
  只改动态输入时前缀逐字一致。
- 存档：`_qa/fe10/out/fe-10-live-202611101733.md`（双题）、
  `_qa/fe10/out/fe-10-live-202611101734.md`（无 KB 人味复测）。

### 未覆盖

- `Alt+X` 的**全局热键本身** Playwright 到不了全局快捷键层，验证的是热键之后的
  `overlay:clear` / `ai:abort` 事件链；真实会议软件里与其它软件抢快捷键仍需手工验证。
- 连问分诊依赖模型听指令，只有提示词级单测；一次真面试提 3 问的效果未做真机复测。
- 设问句示例刻意不含字面问号，模型实际生成的设问是否自然，需要真人念一遍。

---

## 2.0.21 · 双轨状态防分裂 + 模糊追问兜底 + 极速纠偏

**2026-11-11**

> 编号说明：这一版原本按任务书叫 **2.0.19**，但 2.0.20 已经打包发版。
> electron-updater 按 semver 比较，倒着发版本号会让已经装上 2.0.20 的机器
> 永远收不到这一版的更新，所以顺延成 2.0.21。

### 起因

两类现场事故，共同的根因是**「AI 以为我说过的话」和「我真说过的话」是两份东西，
而系统里只存了前者**。

1. 候选人 A 的实际口述：面试官问「你平时用什么工具」，候选人说「Codex」。
   AI 的建议稿写的是 Claude Code，候选人不熟，只挑了其中一句「配合 MCP 用」。
   结果面试官追问「那它和 Claude Code 比呢」，AI 继续顺着 Claude Code 往下编。
   候选人当场改口：「呃…我说的其实是 Codex」——面试官立刻听出前后不一致。
2. 候选人 B 在被问「为什么喜欢它」时，答案开头直接是「喜欢 TideShift 是因为…」，
   而 TideShift 是**两题之前**的项目。上一轮根本没有口述，AI 只能从建议稿里挑个名字猜。

### 根因

- `ConversationTurn` 只有一个 `answer` 字段，装的是 **AI 建议稿**。
  历史注入时它被写成 `My previous answer: …`，模型读到这句就默认「这是我说的」，
  于是顺着一个候选人从未说过的方案往下接。**双轨分裂是注入文案造成的，不是模型笨**。
- 模糊追问（「为什么喜欢它」「细节呢」）在提示词里没有任何兜底。
  模型唯一能抓的东西就是上一条历史里的产品名，不猜就等于不答。
- 说错了以后没有任何补救入口：改设置页要 30 秒，这道题早就过去了。

### 改动

**M1 双轨事实字段**（`src/shared/types.ts`、`src/main/store/database.ts`）

- `ConversationTurn` 新增 `actualSpokenAnswer?: string` 与
  `truthSource?: 'ai_assumed' | 'mic_captured' | 'manual_override'`。
- 落库默认 `truthSource: 'ai_assumed'`——"没采到"这个状态必须显式写下来，
  否则区分不了「候选人确实说了等于建议稿的话」和「根本没采到」。

**M2 口述采集与念稿拦截**（`src/shared/utterances.ts`、`src/main/ipc.ts`）

- `calcBigramOverlap(textA, textB)`：**有向覆盖率**（分母是 A 的 bigram 数）。
  Dice 系数在这里不可用——分母被长答案撑大，实测只有 0.1 左右，永远到不了 0.35 的阈值。
- `isRepeatingAnswer(asrText, currentAnswer)`：覆盖 ≥ 0.35 判为念稿回声，
  渲染端 `feedUtterance` 直接丢弃，不发模型请求。
- `isAmbiguousFollowUp(rawQuestion)`：剥句首语气词 → 有明确实体则 false →
  ≤18 字判模糊 → 19–30 字命中「为什么/这个/刚才/细节」才算模糊 → 更长的一律不判
  （长句自带主语，塞三点式反而把答案写废）。
  实体判定除了词表，还加了「≥3 个连续拉丁字母」的兜底，
  否则 MADDPG / vLLM 这类词表外的产品名会被漏掉。
- 主进程 `onCandidate` 回调把门控判定为「候选人本人在说」的文本**累积**到最近一轮的
  `actualSpokenAnswer`，`truthSource = 'mic_captured'`；已标 `manual_override` 的轮次不覆盖。

**M3 防分裂圆场引擎**（`src/main/ai/prompts.ts`、`src/main/ipc.ts`）

- `renderHistoryTurn(turn)`：有口述时历史写成
  `【候选人实际口述】…`，**不再**把 AI 建议稿标成 `My previous answer`。
- 新增 `buildSplitBrainGuardBlock()`，两个互斥分支：
  - **A `ground_truth_override`**：上一轮有口述且与建议稿重合 < 0.25 →
    把「建议稿」与「实际口述」并列摆出来，要求 100% 顺着口述圆场、
    补齐技术细节、**严禁再提原方案**。
  - **B `ambiguous_followup_guard`**：上一轮没有口述 + 当前是模糊追问 →
    句首不许出现单一产品名，改用「它 / 这套方案」；细节题给
    ①主流程克制 ②耗时操作即时反馈 ③异常断网兜底，合理性题给
    ①早期验证合理 ②规模化隐患 ③加契约校验兜底。
- 注入位置：`extraRules`（用户消息尾部），**不进** `staticParts`。

**M4 论据台账按口述抽**（`src/shared/evidenceLedger.ts`）

- `ledgerTextOf(turn)` = 有口述取口述，否则取建议稿。
  `createEvidenceLedger` 与 `collectUsedEvidenceAnchors` 统一走它——
  否则「已用过 40% 降幅」会去抑制一个候选人从未说出口的数字。

**M5 Alt+E 极速纠偏**（`src/main/ipc.ts`、`src/renderer/src/overlay/OverlayApp.tsx`）

- 全局热键 `Alt+E`（别名 `Alt+Shift+E`：Alt+E 在 Chrome/Edge 里是主菜单，
  个别机器上会被输入法占掉，两个都注册）。
- 提词板顶部弹单行输入，占位符「我刚实际说了... (如：Codex工具，回车重刷)」。
  打开时主进程把窗口临时改成可聚焦（`overlay:setInputMode`），
  回车 / Esc / 失焦 / 60 秒无动作立刻还原——提示板抢焦点会让人在会议软件里打不出字。
- 回车后：写 `actualSpokenAnswer` + `manual_override` → 重刷**当前这一题**。
  目标轮次由渲染进程按题面精确指定（`turnId`），不默认取最后一条：
  读完答案再按 Alt+E 时最后一轮就是当前题，默认取会改错对象。
- 当前题已落库 → `saveTurn: false` 后覆盖它自己的答案（旧答案进
  `supersededAnswers`），历史里不会多出一条重复的题。

### 实测

| 项 | 改前 | 改后 |
| --- | --- | --- |
| KV Cache 静态前缀 | 5 段 | **5 段逐字未变**（单测锁死：只改题型/历史/内置资料时前缀字节完全一致） |
| 历史里"我说过的话" | 100% 是 AI 建议稿 | 有口述即改为 `【候选人实际口述】` |
| 模糊追问的产品名 | 从建议稿里猜 | 分支 B 强制可替换主语 |
| 说错之后的补救 | 改设置页（约 30 秒） | 按 Alt+E，回车即重刷 |
| 单测 | 1023 + 189 | **1052 + 223** |
| e2e | 29 | **30**（新增「Alt+E 纠偏」全链路用例） |

### 诚实标注

- **`Alt+E` 会吞掉 Chrome/Edge 的主菜单**（全局热键优先级高于应用）。
  自用可接受，介意就按别名 `Alt+Shift+E`，或改 `OVERLAY_OVERRIDE_SHORTCUTS`。
- **`mic_captured` 依赖说话人门控**：门控关闭时采不到口述，
  分支 A 只能靠手动 Alt+E 触发。这是有意为之——把非门控的麦克风文本当口述，
  等于把候选人的「嗯」「对」记成事实。
- **口述重合度用的是有向覆盖率，不是 Dice**。这条口径第一次写错过：
  Dice 的分母被长建议稿撑大，实测只有 0.1 左右，阈值 0.35 永远碰不到。
  另外口述短于 9 字时覆盖率不可信（「Codex」4 个 bigram 里 3 个能在
  「Claude Code…」里找到，算出 0.75），此时按 0 处理。

---

## 2.0.20 · 纯自用实战体验大改造

**2026-11-11**

### 起因

用户明确「目前该工具仅用于真实求职面试自用」，要求停掉开源分发的包袱，把全部精力放到悬浮窗和语音流的实战体验上。原话里的两个痛点：

> 看答案时被新问题刷屏打断。
> 自己念屏幕上的答案被麦克风录进去，触发无限死循环。

这两个都不是「答得不好」，而是**答得再好也读不下去**。所以本轮不改提示词、不改模型，只改「屏幕如何呈现」和「哪句话可以不算问题」。

### 根因

- **刷屏**：`feedUtterance` 里所有真问题都直接走 `handleQuestion` → `setAnswer('')`，屏幕无条件重排。原来那道 `isShortFollowUpOrPrompt` 只挡「嗯，有吗」这类催促语，挡住的是「追问」，挡不住「新题」。
- **死循环**：ASR 与 TTS 之间没有任何「这句话是不是我自己刚说的」判定。候选人念稿 → 麦克风收回 → 当成新问题 → 再生成一段几乎一样的答案 → 接着念。
- **读不动**：`OverlayAnswer` 是「首句放大 + 其余整段 Markdown」。360px 宽的悬浮窗里，300 字就是一大段，眼睛没有落点。
- **首字延迟**：1.2–2.0 秒的空白期只有一行「正在生成回答…」，现场最像「卡住了」的就是这两秒。

### 改动

**① 阅读锁定态（`ipc.ts` / `OverlayApp.tsx`）**

- `ai:ask` 在 `onToken` 第一次被调用时广播 `ai:firstToken`（速答卡与逐字稿两条静态路径也补发了）。渲染端收到即进入锁定：新问题**只入队**，`question` / `answer` / `streaming` 一个都不动。
- 右上角出现琥珀色胶囊 `新追问：… / Alt+Shift+T 切换`，同一位置可点。只保留最新一条并显示 `+N`——面试中回看三条前的问题没有意义。
- 接管路径：`Alt+Shift+T` 全局热键、胶囊点击、渲染端 `Tab` keydown（第三条仅在窗口可聚焦时生效，见下）。
- 解除锁定的时机只有四个：接管新题、结束面试、隐藏提示板、窗口重建。**没有按时间自动解除**——自动解除等于把「读答案时被刷屏」这个原始痛点按 60 秒一次的节奏重放一遍。

**② 电报体大字报（`shared/telegramText.ts` / `OverlayAnswer.tsx`）**

- 新增纯函数 `splitTelegramCards`：按句末标点切句 → 句内在逗号/顿号/冒号处断 → 仍超长才硬切，硬切不切断英文单词、不留 3–5 字的孤立碎卡。
- 卡片 ≤ 25 字、行高 1.5、条间 5px 留白；结论卡单独放大（上限 40 字，装得下「Redis 命中率提到 98%，下单链路压到 400 毫秒。」这种带指标的结论）。
- 含 ``` 的答案整段交回 Markdown——代码切碎就没法看了。
- 行内 `**` / `__` / 反引号标记剥掉保留文字（卡片留白已经承担强调作用），顺手清掉剥标记后夹在汉字之间的空格。

**③ 念稿回声丢弃（`shared/utterances.ts`）**

- `isRepeatingAnswer(asrText, currentAnswer)`：字符二元组**覆盖率**（不是 Dice——分母被几百字的答案拉大，短片段永远够不到阈值）≥ 0.35 判定为回声，静默丢弃。
- 两道防误杀：转写 < 12 字不判、答案 < 30 字不判。漏拦一次只是重复生成一段答案，误拦一次是**面试官的问题被吞掉**，代价不对称。
- 命中后不弹错，只在卡片底部留一句 6 秒的静默提示「已忽略与答案重复的语音（可能是您在念稿）」。

**④ 追问主语继承（`shared/kbMatch.ts` / `main/ai/prompts.ts`）**

- 「有看过哪一些啊？」只有 8 个字，宾语完全依赖上一题。`buildSubjectPrefix` 生成 `【承接上题：看过哪些技术源码】`，贴在提示词最外层。
- 前缀**不参与**分支判定与预算：`buildQuestionPrompt` 拆成 core + wrapper，`lastIndexOf` 定位题面再插前缀，上一题里的「区别 / 原理」不会把一道「有哪些坑」误送进八股分支。
- 判据与 `isFollowUpQuestion` 分开：后者同时驱动字数衰减（首轮 100% / 二次 50%），把「哪些 / 他们」加进去会让独立的短问题被砍半。新增 `shouldInheritSubject` 只影响提示词。

**⑤ 0ms 垫话器（`shared/fillerPhrases.ts`）**

- 按题型给 3–5 句能立刻说出口的开场（技术：「这个问题我从原理和落地两部分跟您聊一下……」；项目：「您是问我那个系统的具体实现对吧，我分两点讲……」）。
- 灰黄色小字显示在题干下方，首字到达后淡出（保留占位，避免正文往上跳一行）。
- greeting / confirm / fact 故意不配：这几类答案本身只有 20–80 字，垫话反而拖成三句。

**⑥ 嘴瓢急救（`shared/rescueCards.ts` / `askCommands.ts`）**

- 底部常驻四个胶囊：`Alt+1 防AI质疑` / `Alt+2 交互细节` / `Alt+3 前端架构` / `Alt+4 极简重述`，全部走全局热键（提示板 `focusable: false`，收不到键盘）。
- 1–3 复用已有速答卡（`ai-dependency` / `favorite-product`）+ 新增 `frontend-arch`，静态上屏、零延迟、零 token。`frontend-arch` **不进** `RESCUE_CARDS` 的自动匹配表：一句「你们前端架构怎么演进的」被固定稿短路掉，比没有这张卡更糟。
- 4 走模型：把屏幕上这段答案整段带进 `ai:ask`，`charBudget: 50` 硬卡上限（只写「不超过 50 字」是建议，模型照样写 200 字），`skipShortcuts: true` 跳过速答卡短路——题面里带着上一段答案，其中的「加班」「源码」会命中速答卡正则。
- 静态急救卡不落库：它没有对应的面试官提问，写进 turn 会把复盘记录污染成「第 12 题：［防AI质疑］…」。

**⑦ 关于「裸 Tab」的诚实说明**

指令要求「在 `OverlayApp.tsx` 监听 Tab」。实测不可行：提示板是 `focusable: false` 的窗口，永远收不到键盘事件（同一原因导致语音源切换、重答都只能用全局热键）。三条路都试过：

1. 裸 `Tab` 注册成全局热键 → 把整个系统的 Tab 劫持掉（切焦点、缩进全废），绝对不行；
2. 只在有排队时注册裸 Tab → 排队可能持续几分钟，那几分钟里用户的 Tab 全是废的，比不注册更糟；
3. 让窗口临时可聚焦 → 面试中抢走会议软件的焦点，可能连带废掉它的静音热键。

最终用 `Alt+Shift+T`（T 承接 Tab 的语义），胶囊同时可点；渲染端的 `Tab` keydown 保留，开发机与将来改成可聚焦窗口时不用再改代码。

**⑧ 关于「移除打包门禁 / 防注入声明」**

这两块在 `2.0.18` 里只是**计划**（见 `.tmp-eval/修改明细文档.md` 的 M1/M2），代码里从未落地，本轮没有可移除的改动。`2.0.18` 的应用内检查更新按用户「先搁置」的要求**保持原样未动**——它不发任何启动检查、不后台轮询，留着不产生分发包袱。

### 实测

| 项 | 改前 | 改后 |
| --- | --- | --- |
| typecheck | 0 | 0 |
| Vitest | 189 | 189 / 189 |
| legacy | 982 | **1023 / 1023**（新增 41 条） |
| e2e | 27 | **29 / 29**（新增电报体切卡、急救胶囊两条） |
| 电报体切卡（112 字样例） | 1 段 | 7 张卡，最长 19 字，无孤立碎卡 |
| 回声判定（照念 22 字片段） | 触发新问题 | 命中丢弃；换说法复述不命中 |
| 承接前缀 | 无 | `【承接上题：看过哪些技术源码】` 10/10 命中用例 |
| 急救卡 | 无 | Alt+1..3 静态零延迟，Alt+4 硬上限 50 字 |

阅读锁定态与回声丢弃的**触发路径**（`ai:firstToken` → 锁定、`asr:utterance` → 回声判定）需要真实音频流，e2e 里没有 ASR 注入钩子，因此这两条只有纯函数单测 + 诊断日志（`[subject]` / 回声丢弃行）+ 手工真机验证，没有自动化端到端覆盖。**这是本轮唯一没被自动化兜住的链路，改动时请留意。**

---

## 2.0.18 · 应用内检查更新

**2026-11-10**

### 起因

用户要求补齐「全链路检查更新」：基于现有 electron-builder 产物接 `electron-updater`，手动检查、用户确认后才下载、下载完再确认才重启，开发环境不能弹红字报错。

指令里写的是「升级版本号到 **2.0.13**」，但当前版本已是 **2.0.17**。electron-updater 用 semver 比较，降到 2.0.13 会让所有已装 2.0.17 的用户**永远收不到更新**，还会覆盖同名产物。开工前对齐后改为顺延到 **2.0.18**。

### 根因

这不是「功能缺失」而是「链路缺件」，逐层补齐：

- 项目用独立的 `electron-builder.yml`（`--config` 指定），`package.json` 里**没有** `build` 字段，也没有 `publish`：打包出来的 `app-update.yml` 不存在，electron-updater 拿不到更新源。现在两处都写、并由单测逐字段核对，避免「配置分叉」这个老毛病复发。
- `electron-updater` / `electron-log` 必须进 **`dependencies`** 而不是 devDependencies：electron-builder 只把生产依赖打进 `app.asar`，放错地方会在打包版里 `Cannot find module`。
- autoUpdater 的 6 个事件是回调式的，UI 需要确定的当前状态；直接把回调散在 IPC 里会变成「谁都能触发重启」。所以先抽纯 reducer，再让控制器裁决「什么时候允许 quitAndInstall」。

### 改动

- 新增 `shared/updaterState.ts`（8 阶段 reducer + 进度夹取 + `canDownload/canInstall`）、`shared/updaterController.ts`（事件归一化、三动作守卫、开发环境中性返回）。纯逻辑零 Electron 依赖，单测可用假 emitter 跑全链路。
- 新增 `main/updater.ts`：`autoDownload = false`、`autoInstallOnAppQuit = false`、`autoUpdater.logger = electron-log`，6 类事件转发到 `updater:state`。**没有任何启动自动检查、没有定时器、没有后台轮询**。
- `preload/index.ts` 暴露 `updater.check / download / install / getState / onState / onUpdaterProgress`；`ipc.ts` 注册 4 个 handle（第 4 个补当前状态，供设置页晚于托盘检查打开时用）。typed 订阅用 add/remove 单 listener，不复用通用 `on()` 的 `removeAllListeners`，避免多个订阅互相顶掉。
- UI：全局 `UpdateDialog` 挂在 `App` 根部（托盘触发检查时设置页可能没打开），设置页「关于」加【检查更新】按钮 + 状态文案，托盘右键加「检查更新…」。发现新版本显示 vX.X.X + Release Notes（走既有 Markdown 组件，外链仍过白名单），下载显示百分比进度条，就绪后才有【立即重启】。
- `scripts/pack-win.js` 新增 `--publish=always` 开关：默认只打本地包，只有显式带这个参数且设了 `GH_TOKEN` 才会上传 GitHub Release。`npm run publish:github` 是唯一发布入口。
- 新增 `tests/updater.test.ts`（18 条）。

### 实测

| 项 | 结果 |
| --- | --- |
| Vitest | 189 / 189（新增 18 条，含 mock autoUpdater 的完整状态流转） |
| legacy | 982 / 982 |
| typecheck | 0 错 |
| e2e | 27 / 27（新增 updater.spec.ts 真窗口验证开发环境跳过） |
| 打包产物 | `dist/InterviewAssistant-2.0.18-win-x64.exe` + `-portable.exe` + `latest.yml` + `win-unpacked/resources/app-update.yml` |
| 打包版依赖 | `app.asar` 内含 `electron-updater` / `electron-log`（放 dependencies 才打进去） |

口径：本版**没有连真实 GitHub 去验证一次端到端升级**——那需要先发布 Release，而发布要在用户桌面终端完成（本机 GitHub 需走 4780 代理 + 浏览器授权，沙箱弹不出授权窗）。已验证的是：状态流转、开发环境跳过、发布配置、打包产物与 `app-update.yml` 落盘。发布后首次真机检查更新仍需在装了 2.0.17 的机器上点一次【检查更新】确认。

### 发布步骤（在用户桌面 PowerShell 5.1 执行，逐行，不要用 `&&`）

**第一步必须是切目录**：路径含空格，用 `Set-Location -LiteralPath` 加引号。
在家目录（`C:\Users\15539`）直接跑会报 `src refspec main does not match any` /
`Failed to resolve 'HEAD'` / `ENOENT package.json` —— 那三句都是「不在项目里」。

**本次 v2.0.18 的 `git push` 与 `v2.0.18` Tag 已由助手完成**（`775695f..56487c3 main -> main`、`[new tag] v2.0.18`）。所以本次只需要下面三行中的第 1、2、4 行；中间那三行 git 命令是**后续版本**发版时才要跑的，重复跑会报 `already exists`。

```powershell
Set-Location -LiteralPath 'D:\workbuddy outside\2026-10-16-18-34-55\AI-interview-Assistant-Windows'
$env:GH_TOKEN = 'ghp_你的真实PAT'
git push origin main
git tag -a v2.0.18 -m "v2.0.18 应用内检查更新"
git push origin v2.0.18
npm run publish:github
```

`GH_TOKEN` 必须是**真实的** GitHub PAT（`ghp_…` / `github_pat_…`，需 repo 权限），
不要把文档里的 `<...>` 占位符整行复制——`pack-win.js` 会检查尖括号/空格/中文/过短
并提前报错，免得拿假 token 去撞一个看不懂的 401。

`publish:github` 会重新出包并创建 GitHub Release，上传 exe / portable / blockmap /
`latest.yml`。之后 2.0.17 客户端点【检查更新】就能看到 v2.0.18 和这段 Release Notes。

---

## 2.0.17 · 多问句漏答与 duplicate 判定收紧

**2026-11-10**

### 起因

用户下达「最高优先级」修复令：duplicate 误判污染所有面试题输出，要求按「先加日志、不乱改 → 收紧阈值 → 修 Q24 多问漏答 → 30 题回放」四步执行。依据是 2.0.15 真实验证后的复盘结论：30 题里 Q24 / Q26 被压到 35–91 字，怀疑被 `detectDuplicateQuestion` 判成重复提问。

### 根因

**诊断阶段先纠正了三处归因，这一条比改动本身重要。**

1. **Q24 / Q26 从来不是 duplicate。** 把 30 题按 `ipc.ts` 的判定链做纯逻辑回放，结果 **0 个 duplicate**：Q24 最高相似度 0.091、Q26 最高 0.320，离 0.75 的阈值极远。翻真实运行日志，两题是：
   ```
   [multi_part] type=fact parts=2 tech=no budget=160
   [answer] type=fact chars=53 max=160 trimmed=no
   ```
   **题型是 `fact`**，而且多问扩容逻辑没失效（60 → 160 字）。模型只写 35–89 字，是它主动停了，不是预算把它砍了。
2. **日志里那几行 `type=duplicate` 来自方差实验。** `variance-probe.cjs` 把同一道题在**同一个 session 连问 3 次**（Q20、Q1 各 3 遍），`part=3 / chars=62` 的重复判定完全合法。上一轮把这两组日志剪在一起，得出「连问不同题会误判重复」的结论，是拼接错误。
3. **`classifyQuestionType()` 的 duplicate 分支在主链路根本不会被命中。** 它是 shared 层纯函数，`resolveQuestionType` 调用它时固定传 `isDuplicate: false`；真正的判定在 `ipc.ts` 的 `questionSimilarity(...) >= DUPLICATE_THRESHOLD`。所以 `[classifier]` 日志必须落在 `ipc.ts` 的判定点，才有「上一轮问题原文」和「相似度」可打。

**Q24 漏答的真实链条**（三条叠在一起，缺一不可）：

- `FACT` 正则命中「有没有」→ 判 `fact`；
- `MULTI_PART_TYPES` **明确排除 fact**（注释写着「fact 是一句话题型，强行编号只会把 20 字变成 60 字」），于是用户消息里**根本没有** `REQUIRED PARTS` 的 `1. / 2.` 骨架；
- `QUESTION_TYPE_BLOCKS.fact` 写「One sentence」、`LENGTH_INSTRUCTIONS.fact` 写「≤60 字，一句话」。

第一问「有没有 offer」答完就收，第二问「为什么不去」恒常消失。`fit` / `behavioral` 都在 `MULTI_PART_TYPES` 里——**改对题型，编号骨架自动就有，不用动提示词静态前缀**。

### 改动

- **诊断日志**：`ipc.ts` 每题打两行 `[classifier]`——`decision / reason / best / threshold / current / previous / bestMatched` 与 `type / repeatAsIncrement / continuation`，离线回放不必重跑模型。
- **duplicate 收紧**：`DUPLICATE_THRESHOLD` 0.75 → **0.88**（实测合法重复仍在内：逐字 1.000、少主语 0.923、少「再」0.941；「有没有 offer？」vs「有没有 offer？为什么不去？」0.783 出局）。新增 `detectDuplicateQuestion()` 返回结构化判定，三条硬否决优先于分数：新增并列问句、新增疑问词、具体项目名不同（Trinity vs AgentDeck）。只有「标点清理后完全相同」是无条件通道。
- **多问句不落 fact**：`classifyQuestionType` 的 `FACT` 分支里，若 `extractExplicitParts(text).length >= 2`，按话题归 `fit`（offer / 离职 / 动机）或 `behavioral`。单问句仍判 `fact`，60 字不变。
- **编号骨架压过类型块**：`buildMultiPartDirective` 对 `fit` / `behavioral` 追加一条动态覆盖声明（`OVERRIDES any structure named in the question-type block`），因为 `fit` 的「three beats」、`behavioral` 的「STAR one story」会跟编号模板抢指令。**只加这两类**，其余题型的用户消息逐字不变，避免搅动整场 30 题。放在用户消息（动态段），KV 静态前缀未改。
- **格式兜底重试**：`shouldRetryMultiPart()` 把短答重试从「只对 design」扩到 `fit` / `behavioral` 的多问句，且这两类**只在编号项不足时**重试（不用 design 的 120 字下限，短而完整的两问答案不该多花一次请求）。全局重试预算仍是 2。
- 新增 `tests/duplicate-classifier.test.ts`（21 条）；legacy 补 8 条断言。

### 实测

30 题真实 API 回放（`report-30q-2.0.17-final.json`，30 ask + 30 eval，0 失败）：

| 项 | 基线 2.0.15 | 2.0.17 |
| --- | --- | --- |
| Q24「有没有 offer？为什么不去？」 | 54 字 / 68 分，只有前半问 | **154 字 / 78 分**，`1. 有没有` + `2. 为什么不去` 两问齐全 |
| Q26「有没有欣赏的企业家？为什么？」 | 73 字 / 68 分，散文一句话 | **209 字 / 72 分**，`1.` + `2.` 两问齐全 |
| 全场 `[classifier]` 判 duplicate | — | **0 次**（60 行日志逐题可查） |
| 平均分 / 平均字数 | 75.6 / 261 | **76.0 / 265** |
| 显著变长（>+60 字） | — | 3 题：Q24、Q26 是修复目标，Q17 +66 字（`design`，72→84 分，属采样波动） |
| 显著变短（<-60 字） | — | 1 题：Q2 -94 字（417→323，采样波动） |
| Vitest / legacy / typecheck / e2e | 150 / 974 / 0 / 26 | **171 / 982 / 0 / 26** |

口径：单次采样的已知方差是 **20–28 分**（同题连跑 3 次 Q20 = 100/72/72），所以 **76.0 vs 75.6 不声称提升、也不声称退化**。能确定的是结构性结果：两问都答了、编号格式稳定、全场 0 duplicate、其余 28 题没有系统性变长（平均字数只 +4）。KV 静态前缀逐字未变，`[Token]` 62 行与 `[KV-Cache]` 62 行逐一对应。

交付复验：`git worktree` 干净检出时发现新单测读了未入库的评测产物 `_qa/data/fe-hr-30-2.0.12-run1.json`，在干净检出里整个文件加载失败。已把 30 题题干**逐字内联进测试**，不依赖任何外部文件；随后干净检出 typecheck 0 错、legacy 982/982、Vitest 171/171。这是继 2.0.14 之后第二次靠干净检出抓到交付缺口。

代价：阈值提到 0.88 后，换语序的重复（「做一下自我介绍」vs「请再做一次自我介绍」0.571）不再被捕获。可接受的理由：`resolveQuestionType` 本来就不把 `intro` / `project` 降级成 duplicate，少判一次只会得到完整重讲，不会得到半句答案。

---

## 2.0.16 · 超长答案不再上提示板

**2026-11-10**

### 起因

2.0.15 的 144 次真实 API 验证（0.35 元）跑完后，诊断日志里有一条对不上账的行：

```
[answer] type=design chars=2218 max=500 trimmed=no
```

design 题预算 500 字，实际推上提示板 2218 字，而且 `trimmed=no` 说明裁剪根本没动手。2218 字约 11 分钟口播——面试里没有人能念完，这条答案等于废掉。用户据此下达修复指令。

### 根因

**先前的归因是错的。** 我在上一轮总结时判断这是「编号项保护锁没有上界」：`trimWouldDropLastNumberedItem` 为了不切掉最后一项，会整段放行。这个判断听起来合理，但实测复现时发现，把上界加进编号项保护锁之后，那条 2218 字的答案**依然原样放行**。

真正的入口是 `containsCodeFence`：

```ts
/** 代码块优先于字数：只要出现围栏就整段放行 */
if (containsCodeFence(source)) return { text: source, trimmed: false }
```

把 23 题报告里那条答案拆开看——716 字正文 + **1877 字 Python 代码**，总计 2631 字。`source.includes('```')` 一眼命中，函数在第一个 `if` 就返回了，后面的按句截断、编号项保护、分句补满全部不会执行。日志里那 2218 字是另一次生成，形态相同。

这条规则本身是对的（算法题把函数拦腰砍断，比答案超字数更糟），错在**没有上界**：它把「代码不该被切断」偷换成了「含代码的答案不受字数约束」。顺带还盖住了第二个洞——`tidyAnswerTail` 同样在有围栏时整段跳过，于是被 `max_tokens` 掐断的半句「……正是我后面」直接上了提示板。

### 改动

- `src/shared/promptTypes.ts` 新增 `CODE_FENCE_MAX_RATIO = 3`：总长在 3 倍以内照旧整段放行（算法题 800 字预算下，1200–2000 字代码不受影响）；超过 3 倍则**丢掉代码块、只留正文**，再走普通截断。不切代码是因为切一半比超长更糟，而提示板上的答案是给人念的——1877 字代码既念不出来也来不及看。
- 新增 `stripCodeFences()`：去掉围栏块，包括被 `max_tokens` 掐断、没有闭合围栏的那一段；紧贴在代码块前面、自己没有内容的一行小标题（`3. 代码：`）也一起删掉，否则代码没了只剩一个空壳标题。
- 新增 `FENCE_PROSE_FLOOR = 120`：正文不足 120 字时判定「代码才是答案主体」，保持原样。没有这条，一道纯代码算法题会被剥成「思路如下。」五个字。
- 剥完代码补一次 `tidyAnswerTail`：正文自己也可能停在半句（Q5 就停在「……正是我后面」），而调用方的 tidy 在有围栏时是跳过的。
- 同时封掉另外两条同构入口（`NUMBERED_PROTECT_MAX_RATIO = 2`）：编号项保护锁、以及「整段没有任何停顿符」时的兜底放行，原来都能放行任意倍数。正常多分项答案 1.2–1.5 倍，不受影响。
- `src/main/ipc.ts` 的 `[length_trim]` 行补 `fence=yes` 标记——否则从 `2631->706` 看不出是裁剪生效还是丢掉了一整段代码。
- **注释里的错误归因一并改正**：`NUMBERED_PROTECT_MAX_RATIO` 原来写着「2218 字是编号项保护锁放行的」，与事实不符，已改为说明它封的是另一条同构的洞。

### 实测

用 2026-11-10 真实验证留下的 63 条答案原文（非构造样本）逐条重跑 `trimToCharBudget`：

| 项 | 改前 | 改后 |
| --- | --- | --- |
| Q5（design / 预算 500，23 题报告原文） | 2631 字（716 正文 + 1877 代码），整段上板 | **706 字**，`trimmed=yes`，结尾「点单独可测。」 |
| Q5 的代码块 | 1877 字随答案上板 | 丢弃，正文 1 → 2 → 边界情况 → 4 连续可念 |
| 63 条样本误伤（1.3 倍内被裁） | — | **0 条** |
| Vitest | 134 | **150** |
| legacy | 972 | **974** |
| typecheck | 0 错 | 0 错 |

口径：本版**没有重跑真实 API 评测**，不声称分数提升——改动只作用于落库前的裁剪，不碰提示词与 KV 静态前缀（前缀逐字未变）。2631 与 706 这两个数字可复现：`.tmp-eval/probe-trim.cjs` 读 23/30/10 题报告原文直接跑纯函数。

代价说清楚：丢掉代码后，编号会从 `2.` 跳到 `4.`（`3. 代码：` 连同代码一起删了）。这是有意的——留一个空标题比断号更让人分心。

---

## 2.0.15 · 工程债清理

**2026-11-10**

### 起因

2.0.14 交付后，用户问「为什么未动剩余工程债」。逐条核查那 6 项时发现，**上一轮的归类里有三条不准**——不是没时间做，是判断本身有偏差：

- 「BM25 生产/测试开关分叉」原先按「功能开关设计问题」归到 P2，实际是**测试配置污染**：`tests/kb-routing.test.ts` 的 helper 硬传 `enableBM25: true`，而 `settings.ts` 默认 `false`。不过把它改成 `false` 后 103 条依然全绿，说明既有断言本来就走精确通道——**不是假绿，只是缺生产配置的守卫**；legacy 那套（`_qa/unit/tests.ts:3200`）反而早就写对了，它明确测了「开关关闭时行为不变（仍漏召）」。
- 「同名知识库 UI 分不清」这条不成立：列表副标题本来就有「条目数 · 更新日期」。真正分不开的只剩「同名 + 同条目数 + 同日更新」这一种。
- 「`verbatim` 绕过全部后处理」不是缺陷：逐字稿的契约就是一字不改，加术语注音或首句锚点都会违约。

真正站得住的是**重试无全局预算**与**token 统计只认 DeepSeek**，两项本版处理；另外两条按最小改动补齐。

### 根因

- **重试**：`ipc.ts` 三处重试（`clarification` / `continuation` / `completion`）各自只限自己 1 次、顺序执行且无共享计数器。最坏叠加成 4 次模型请求，按单次 8 秒算，面试官要干等半分钟以上——比「答案略短」严重得多。
- **BM25**：默认值以字面量写死在 `settings.ts`，测试另写一份，两处没有共同来源。
- **token 统计**：`formatCacheUsage` 只认 `prompt_tokens` / `prompt_cache_hit_tokens` / `prompt_tokens_details.cached_tokens`（OpenAI/DeepSeek 形态），Claude 与 Gemini 分支从不调用它，于是「看不到 token」不像 bug，像这家 provider 不提供用量。更隐蔽的是 Anthropic 的 `input_tokens` **不含**缓存部分：6000 token 前缀全命中时它可能只剩几十，直接拿来算规模会严重低估。

### 改动

- 新增 `src/shared/retryBudget.ts`：`MAX_TOTAL_RETRIES = 2`、`RETRY_PRIORITY`（答非所问 > 重复 > 补全）、`createRetryBudget()`。`ipc.ts` 三处条件改为 `&& spendRetry('xxx')`，预算耗尽时打 `[retry_budget] skip=` 诊断日志。上限取 2 而非 1：设 1 会砍掉排在最后的 `completion`，design 短答问题原样回来。
- `DEFAULT_ENABLE_BM25` 落到 `shared/kbLimits.ts`（项目既有的「主进程与测试共用常量」文件），`settings.ts` 与测试同时引用。`tests/kb-routing.test.ts` 补 3 条生产配置断言，其中一条把「默认关闭后同义改写召不回」这个**主动取舍**写成测试，另一条锁住默认值本身。
- 新增 `src/shared/tokenUsage.ts`：`TokenUsage` + 三家 parser + `formatTokenUsageLine`。`StreamOptions` / `StreamCallbacks` 加 `onUsage` 回调——用回调而不是改 `streamResponse` 返回值，避免波及 5 处调用点。Claude 分支合并 `message_start` 与 `message_delta` 两处用量；Gemini 取最后一个 `usageMetadata`。旧的 `[KV-Cache]` 行原样保留，新行用 `[Token]` 前缀，两者是缓存命中率与用量的不同视角。
- `KnowledgePage.tsx` 重名时加「同名」标记，副标题改用创建时间（精确到分钟）——不能用 `updatedAt`，两个库同时被编辑过时它会一起变。
- 新增 `tests/retry-budget.test.ts`（10 条）、`tests/token-usage.test.ts`（18 条）；`tests/kb-routing.test.ts` 14 → 17 条。

### 实测

| 项 | 改前 | 改后 |
| --- | --- | --- |
| Vitest | 103 | **134** |
| legacy | 972 | 972 |
| typecheck | 0 错 | 0 错 |
| 单次提问最坏模型请求数 | 4 | **3** |
| Claude / Gemini 的 token 输出 | 无 | `[Token] in=… cached=… out=…` |

口径：本版未跑 30 题真实 API A/B，**不声称答题质量提升**。三项改动都不碰提示词与静态前缀，KV 缓存前缀逐字未变；78.8 仍是唯一基线。

## 2.0.14 · 真实 HR 面复盘闭环 / 提示词冲突消解 / 交付闭环

**2026-11-10**

### 起因

11/10 09:55 一场真实 HR 初面（27 题、12 分 53 秒）的录音转写与导出记录逐题对照，暴露的不是「模型不够聪明」，而是**人机配合断层**：HR 自报家门被命中成 400 字自我介绍；「加班单休」命中《个人技术短板》主动自爆；候选人沉默时 HR 补一句「嗯，有吗？」被当成第 19 题重新生成，正在读的答案被顶走；复盘清单的提示要点是「，模型再强也会飘」「针对第二点，我改成……」这类残句。

随后一轮自查又发现：先前交付里 `annotateTechTerms` 会把模型已写好的中文锚点再包一层、速答卡伪标 `kbMatched`、技术分档与 MULTI-PART 结构指令打架；以及项目本身长期存在的提示词内部冲突、intro 硬编码、预算只算静态段、依赖锁 ETARGET、文档版本漂移。

### 根因

- **检索层**：`entryCategory` 把「加班」和「缺点」归到同一 behavioral 大类，BM25/字面通道靠虚词就能给出高分，类别闸门挡不住同类不同题。
- **触发层**：`handleQuestion` 一进来就 `setAnswer('')`，而 `classifyUtterance` 只判「值不值得问 AI」，带疑问词的短催促会正常通过。
- **提取层**：`compress()` 先剔前导标点、后剥「说白了」起手词，剥完没二次清理；`CONCLUSION_MARK` 里的「核心」「关键」把代词句/承接句吸成结论候选。
- **提示词层**：`ROLE_AND_FORMAT` 禁列表 vs `MULTI-PART COVERAGE` 强制「1.」；`ASR ERROR HANDLING` 禁解释字幕 vs `FOLLOW_UP_HANDLING` 仍示范「你说的如果是指…」；`CLARIFYING SAFELY` 禁 guess-and-confirm vs 追问块要求用它；口播 180–250 字 vs 15 档预算。
- **预算层**：`buildBoundedKnowledgeBaseSection` 的 `remaining = 60000 - otherParts.join('\n').length`，`otherParts` 只含静态段，动态段（8 轮历史 / 题型块 / 账本 / Answer Source）完全没算。
- **交付层**：`package-lock.json` 锁着 registry 上不存在的 `@types/unist@2.0.12`（实测 E404），任何 `npm ci` 都 ETARGET；`tests/` 9 个文件一个都没入库。

### 改动

- 新增 `src/shared/rescueCards.ts`：6 张速答卡（城市破冰 / 加班单休 / 转专业 / AI 依赖质疑 / 看过哪些源码 / 产品交互细节），归一化后、`findKbMatch` 之前硬短路，绕开模型；首行 ≤20 字锚点由 `OverlayAnswer` 首句放大显示；静态 `cuePoints` 落库。
- `src/shared/utterances.ts` 新增 `isShortFollowUpOrPrompt`（整串催促片段覆盖 + 实义名词黑名单 + 60 秒同题窗），`OverlayApp.tsx` 双层拦截，`ipc.ts` 主进程兜底。`src/shared/intentRouter.ts` 新增 `HR_SMALLTALK_GUARD` 第二道防线。
- `src/shared/queryNormalizer.ts` 补 5 组 ASR 热词并修 `blocksBoundary` 对「雷特19」这类混合错词的误拦截；`src/shared/answerOutline.ts` 重写清洗顺序与候选句筛选。
- `src/shared/promptTypes.ts` 新增 `classifyInterviewRegister`（HR 100 字 / 技术 180 字），`src/main/ai/prompts.ts` 两条 LENGTH 指令只进 dynamicParts，静态前缀逐字不变。
- **本版新增**：消解 4 组提示词冲突；`QUESTION_TYPE_BLOCKS.intro` 移除硬编码的姓名/学校/公司/数字与示例串末尾多余 `""`，改为从 context 取；`PROMPT_CHAR_BUDGET` 把动态段计入；LLM 生成路径补首句速瞄锚点；短催促时卡片底部静默提示。
- **交付**：`package.json` / `package-lock.json` 统一 2.0.14，嵌套 `@types/unist` 锁到真实存在的 2.0.11；`npm run test:unit` 所需文件纳入 git 索引；README / README_EN / PROJECT-OVERVIEW 版本、测试数、依赖数与产物名对齐。

### 实测

| 项 | 改前 | 改后 |
| --- | --- | --- |
| `npm ci --dry-run` | ETARGET（`@types/unist@2.0.12` E404） | 通过，71 包可解析 |
| `git ls-files tests/` | 0 | 9 |
| `node _qa/unit/run.cjs` | 972 / 972 | **972 / 972**（无回归） |
| `npm run test:unit` | 103 / 103 | **103 / 103** |
| `npm run typecheck` | 无错误 | 无错误 |
| `npm run test:e2e` | 24 / 24 | **26 / 26**（新增短追问、速答卡两条） |
| `npm run build` + `npm run dist` | 成功 | 成功，产出 2.0.14 安装包 |

### 残留

- 30 题评测未重跑（需真实 API Key 与用户授权，**不声称分数提升**）；2.0.13fix 的 78.8 仍是最新基线。
- `dist/` 不入库；`git status` 仍有大量历史未提交改动，本次只把新文件纳入索引，**未替用户 commit**。
- 三次独立重试无全局预算、`verbatim` 绕过全部后处理、BM25 生产/测试开关分叉、同名知识库 UI 分不清，均未在本次范围内。

---

## 2.0.13 · 输入归一化 / 意图路由 / 会话证据账本

**2026-11-09**

### 起因

同一天两场前端岗真实面试（18:45 与 19:02）的导出记录对比出五类问题：

1. **多一个字就漏判**：「你好，请介绍下你自己。」命中知识库，只多一个「一」的「你好，请介绍一下你自己。」没命中；
2. **ASR 错词直接透传**：面试官说的「全栈」被识别成「全单」，原样进了检索和提示词；
3. **岗位跑偏**：前端岗问「你做过什么项目？」，命中 TideShift 储能优化（通篇 MILP / 热模型 / SOS2）；
4. **复读机**：2 分 35 秒里「210 条 Vitest」说了 3 次，「精确 selector 订阅」「256 帧 + Last-Event-ID」连续四题逐字重复；
5. **提词器痕迹**：面对「全单」，答案开口是「我按前端方向理解这道题，说的是全栈」——真人听语音面试不会去纠正字幕。

另外导出的复盘清单里，每题的「提示要点」都是回答的第一句（「我是陈延，26届本科……」），JD 末尾还带着用户复制时粘进来的「根据这个jd出二十到面试题」。

### 根因

- **没有输入归一化**：`findKbMatch` 直接吃 ASR 原文。句首礼貌语和「一下 / 下」的差异会稀释反向覆盖率；`phonemeCorrector` 只做**影子记录**（`detectShadowCorrection`），一个字都不改，所以错词必然进提示词。
- **BM25 兜底无闸门**：`enableBM25` 默认开启，`BM25_MIN_SCORE = 8` 形同虚设。实测「你对 React 有什么认识」经 BM25 命中「你的缺点是什么」（278 分），「你觉得前端在 AI 产品里和普通电商的最大区别」命中「项目里最难的点」——两条都是 knowledge 类，类别完全兼容，分数靠的全是「你 / 有 / 什 / 么」这类虚词。
- **检索不看岗位**：`detectRoleLens` 只用于拼提示词，`findKbMatch` 拿不到岗位信息，于是储能条目靠字面像「项目题」赢下前端岗的项目题。
- **提示词自己教模型解释错字**：`ROLE_AND_FORMAT` 里写着「If the transcription is ambiguous, open with a declarative anchor: 「我按温度约束这块来理解……」」——模型照着学了。
- **没有任何「已用论据」的概念**：提示词只有最近 8 轮对话文本，没有「这几条已经说过了」的结构化清单，模型只能靠换措辞来「不重复」。
- **导出侧 `firstSentence()`** 就是 `answer.split('。')[0]`，天然只能拿到开场白。

### 改动

- 新增 `src/shared/queryNormalizer.ts`：ASR 同音错词字典（`全单/全站/拳战 → 全栈`、`瑞克特 → React`、`维特 → Vite`、`兰格拉夫 → LangGraph`、`ファストAPI → FastAPI` 等，支持 `extendHotwordRules` 扩展）+ 礼貌前缀反复剥离（最多 8 层）+ 动补结构坍缩。输出 `normalized`（只用于检索）与 `promptText`（用于提示词，保留「讲讲 / 说说」的口语动词）。
- 新增 `src/shared/intentRouter.ts`：17 条高频意图桶，命中即锁定标准题槽，不参与打分；`entryCategory` / `queryCategory` / `isCategoryCompatible` 给 BM25 兜底加类别闸门；`roleWeight` 做岗位方向加权（脱节话题 ×0.35，前端侧 ×1.2）。
- `src/shared/kbMatch.ts`：`findKbMatch` 增加 `role` / `normalizedQuery` 选项；新增 L1 意图槽位；BM25 兜底要求「类别兼容 + 标题或正文反向覆盖率达标」（标题 0.5 / 正文 0.25），逐条过滤而不是只看 top1；归一化串与原文串**同时**作为匹配变体（否则「讲讲」被坍缩成「介绍」后，对标题「讲讲你做的储能优化项目」的覆盖率会从 11/11 掉到 9/11）。
- 新增 `src/shared/evidenceLedger.ts`：从本场所有 turn 抽取证据锚点（数字 + 量纲、高精度小数、技术名词、项目名），维护计数并生成 `already_mentioned_in_this_session` 抑制指令；≥2 次的锚点单独标记为「已复读」。
- `src/main/ai/prompts.ts`：删掉「我按……理解」示范句，新增 `ASR ERROR HANDLING`（禁止任何解释字幕的元话术）与 `ORAL NATURALNESS`（180–250 字目标、每题最多两个精确指标、一个三位以上小数）；`buildSystemPrompt` 新增 `alreadyMentioned`，抑制段落排在历史之后、题型块之前。
- `src/main/ipc.ts`：提问先归一化再进检索与提示词；`sessionContext` 与 `detectRoleLens` 提前到检索之前；每次提问从会话 turn 重建证据账本并注入。
- `src/shared/promptTypes.ts`（同版本内并行的题型判定修正）：`CONCEPT_SUBJECT` 显式收下 React / Vue（此前只靠 `ReAct` 加 `/i` 的大小写巧合命中，「Vue 和 React 的区别」与「Vue2 和 Vue3 有什么区别」差 58/88 分）；FACT 命中具体技术对象（Markdown / 渲染 / 代码块 / 组件 等）时改判 technical，避免「你有没有做过 Markdown 代码块渲染」被 60 字上限砍成一句话。
- 新增 `src/shared/answerOutline.ts`：复盘要点改成三段式提纲（结论 / 动作 / 结果），跳过「我是某某」这类开场白；`export.ts` 用它替换 `firstSentence`。
- 新增 `src/shared/contextSanitizer.ts`：按行剥掉「根据这个 jd 出二十到面试题」这类 Prompt 残留，行内命中只砍命中点之后，保留同行的真实内容；`buildInterviewContext` 与导出都走它。
- 新增 `scripts/kb-governance.js`：知识库治理（默认只报告，`--apply` 前强制备份、幂等）。本次实际修掉 19 条词条：统一技术栈（`Ant Design 5` → 自建组件层，与简历一致）、把 210 条 / 256 帧 / Last-Event-ID / 精确 selector 在非主词条里换成不含精确数字的说法、`finish_reason=length` 改成中文、补齐 4 条差异化词条（前端理解 / React 认识 / AI 产品与电商 / 全栈理解）。
- 新增 Vitest：`tests/*.test.ts` 共 54 条，配置在 `_qa/tools/vitest.config.ts`。**没有装进根 `package.json`** —— 根 `package-lock.json` 锁着 registry 上不存在的 `@types/unist@2.0.12`，装任何新 devDependency 都会 ETARGET 失败，改根依赖树有把工程装不起来的风险。

### 实测

| 项 | 改前 | 改后 |
| --- | --- | --- |
| 「请介绍下你自己」vs「请介绍一下你自己」 | 后者漏判 | 归一化后字符串级相等，均命中同一条 |
| 「你对全单有哪些了解」 | 错词透传，答案解释字幕 | 静默纠正为「全栈」，命中「你对全栈的理解」 |
| 前端岗「你做过什么项目」 | TideShift 储能优化 | 讲讲你做的控制台 |
| 「你对 React 有什么认识」 | BM25 → 你的缺点是什么 | 你对 React 的认识（L1 槽位） |
| 「AI 产品与电商区别」 | BM25 → 项目里最难的点 | AI 产品前端和电商前端的区别 |
| 点名「讲讲你做的储能优化项目」 | — | 仍命中储能条目（岗位降权对点名话题设例外） |
| 复盘清单提示要点 | 回答第一句 | 结论 / 动作 / 结果三段 |
| JD 尾部出题指令 | 原样导出 | 已剥离，同行福利内容保留 |
| `node _qa/unit/run.cjs` | 969 / 969 | **969 / 969**（改 2 条断言以匹配新的三段式要点） |
| `npm run test:unit`（Vitest） | — | **62 / 62** |
| `npm run typecheck`（node + web） | 无错误 | 无错误 |
| `_qa/kb-match-bench.ts` | 14/20，误命中 0 | 14/20，误命中 0（未回归） |
| 知识库 | 43 条 | 43 条（19 条改写 + 4 条新增，备份在 `Documents/InterviewAssistantData/backup/`） |

### 修「自我介绍命中旧稿」：槽位按版本选，不再按最短选（2026-11-09 21:05）

用户问「为什么跟知识库中的答案还是不一样」。查日志（`[kb_match] via=intent entry=做一个自我介绍 chars=281`）与数据文件，两个原因叠在一起：

1. **勾错了库**。他新写的「自我介绍三分钟」(1303 字) 和「简短自我介绍」(758 字) 在第一个「新资料」(4da62f2b)，而那场面试的 `activeKBIds` 里只有第三个「新资料」(81815651)——三个库同名，界面上分不出来。命中的是那个库里 289 字的旧稿。
2. **就算勾对了也选不中**。意图槽位原来按 `entryChars` **升序**取第一条（「越短越像专为这道题写的」），289 字的旧稿永远赢。

**改法**：
- `IntentBucket` 增加 `prefer?: 'shortest' | 'longest'`，自我介绍设为 `longest`。
- `prefer === 'longest'` 时先按问句里的长短线索分流：问「简单 / 简短 / 一句话」找标题带这些词的条目，否则排除它们；同一版本里再按「逐字作答 > 岗位权重 > 字数」排序。

**实测**（真实知识库）：

| 勾选 | 「请做一下自我介绍」 | 「请简单做一下自我介绍」 |
| --- | --- | --- |
| 只勾 81815651（事故现场） | 做一个自我介绍（281） | 做一个自我介绍（281） |
| 三个库全勾（修复后） | **自我介绍三分钟（1211）** | **简短自我介绍（700）** |

顺带记一笔：同名知识库是这个问题的放大器，界面应该显示条数或创建时间加以区分（未做）。

### 知识库条目支持「逐字作答」（2026-11-09 20:50）

用户问：「输入到知识库的自我介绍被问到时能不能百分百一字不差？」

**答案是不能**，而且改动之前情况更糟：命中知识库的默认路径是「按要点重讲」，提示词明确允许改写口语化；当天又把自我介绍抬到 1250 字保底，模型会**扩写**。所以「存进去的稿子」和「念出来的稿子」永远对不上。

**改法**：给 `KnowledgeEntry` 加 `verbatim?: boolean`。命中标了该字段的条目时，**直接输出正文、完全绕开模型**，只保留打字机效果（24 字一片推 token，6ms 间隔）。

- 默认关闭：八股类条目逐字念会带出书面语和 markdown。
- 正文为空的条目即使开了也不生效（`isVerbatimEntry` 兜底），否则会把空串当答案推给提示板。
- 逐字模式不受题型字数预算约束——条目多长就多长，不做 trim。
- 知识库页新增一个开关：「模型改写 / 逐字作答」，逐条切换。

**代价**：逐字模式下模型不再按 JD 调整措辞，也不会重排结构——用户写什么就念什么。要改内容只能改条目。

**单测**：`isVerbatimEntry` 四条（默认关 / 开且非空 / 开但空正文 / 未命中）。

### 自我介绍改成用户的三分钟标准稿（2026-11-09 20:34-20:50）

用户先后给了四段模板和两版成稿（三分钟版 / 两分钟版），最终要求「换成这样」。

**结构**（五段，顺序固定）：
1. 开场与基本信息 — 「面试官好，我叫X，是Y学校Z专业2026届本科生」+ 主攻方向 + 开源项目数 + 测试断言数 + 一句自我定位
2. 项目一（最相关，最细）— 定位 → 我负责的部分 → 技术动作 → 硬难点怎么解 → 量化结果 → 这条链路让我熟悉什么
3. 项目二、项目三（各一到两句）
4. 岗位匹配三点 — 口播编号「第一…第二…第三…」
5. 坦诚短板 + 收尾 — 具体缺口 + 补齐路径 + 公司吸引点 + 谢谢

**字数**：用户说「约 700 字」，实测标准稿 **1212 字**（去空白），短版 **701 字**。所以：
- `QUESTION_BUDGETS.intro` 720/1800 → **1250/2800**
- 目标区间 1100-1200，下限 950（少于它说明项目二/三或匹配三点被跳过）
- 命中知识库时的保底 `INTRO_KB_FLOOR` 950；「简单/简短」走 `SHORT_INTRO_CHARS = 750`
- intro 由此成为唯一比 project（1000）更长的题型，单测不变量改成「除 intro 外 project 最大」

**顺带修掉的两处**：
- 用户原稿里的 `Vtest` / `假缘` / `问教` 是笔误，提示词里明确纠正为 Vitest / 假绿 / 问数，并要求数字原样使用（4 个开源项目、4800+ 断言、11 节点、30 条接口、210 条 Vitest、6 个工具、42 轮、8%→100%、452 项）。
- 全局加了一条口播规则：**不许念代码串**。`finish_reason=length` 说成「模型输出被长度上限截断」，`snapshot 加 done` 说成「一份完整快照加结束信号」，文件路径同理。实测第一版答案里念出了 `finish_reason等于length` 和 `lib/live.ts`。

**实测**（deepseek-flash，真实链路）：1116 / 1242 / 1259 字三次，五段齐全，无代码串残留。

### 自我介绍字数：350 → 550（2026-11-09 20:15，用户指定）

用户原话「自我介绍字数还是太少多一些」。

**根因**：不是模型偷懒，是两条线贴在一起——硬上限 350，提示词里又写「90 秒版 300–350」，模型必然贴着 350 收尾。两场真实面试的自我介绍是 339 / 340 字，正好卡在上限下沿。350 字口播约 1 分 20 秒，讲到「为什么匹配这个岗位」就没了。

**改动**：
- `QUESTION_BUDGETS.intro` 350/900 → **550/1400**（仍满足单测的 `maxChars × 2 ≤ minTokens`）。
- 结构从三段扩成四段：现状 → 最硬的一段证据（问题 + 动作 + 量化结果）→ **一条补充细节** → 岗位匹配。多出来的 200 字必须来自第三段，不许靠形容词注水。
- 命中知识库时的下限抬到 450（`INTRO_KB_FLOOR`）：库里那条「做一个自我介绍」只有 289 字，按它当下限会让四段结构里的「补充细节」整段被跳过。
- 新增 `shortVersion`：面试官说「简单/简短/一句话」时回到 250 字，并且**同时压预算**——只在提示词里写 250 不够，命中知识库时「覆盖条目每个要点」会压过它，实测仍写 446 字。

**实测**（deepseek-flash，真实链路）：

| 问法 | 改前 | 改后 |
| --- | --- | --- |
| 「请介绍一下你自己」 | 339 | **504**（543 含收尾） |
| 「请简单介绍一下你自己」 | 446（提示词说 250 却没压住） | **222** |

### 十题真机压测（2026-11-09 20:00，deepseek-flash）

用前端岗 10 道真实面试题直连模型跑完整链路（归一化 → 检索 → 提示词 → 流式 → 裁剪），共 5 轮，前 4 轮都在修上一轮暴露的问题：

| 轮次 | 暴露 | 修法 |
| --- | --- | --- |
| 1 | 5/10 题被 BM25 错误召回；Q8 问 Flutter 迁移被答成 React 认识 | BM25 只服务 ≤30 字短问题；`streaming` 意图不认裸「流式」 |
| 2 | Q7 仍被 7 字标题「你对前端的理解」整句命中；Q8/Q10 判成 200 字题型只写一半 | 长问题（>30 字）× 短标题（<8 字）不算整句命中；新增 `PLAN_ASK` 归 design |
| 3 | 账本 14 个锚点被 12 上限截断，`Last-Event-ID` 又被复读 | 抑制列表上限 12 → 20 |
| 4 | 命中知识库时「覆盖条目要点」压过「别说已说过」 | 提示词增加冲突规则：条目已讲部分让位 |

第 5 轮结果：3 题命中知识库且都合理，7 题不再误召回；`210 条` 全程只出现一次，`256 帧`/`2774`/`0.9952`/`42 轮` 零复述；无任何解释 ASR 错字的元话术；字数 338–673。

残留问题（已记在 `_qa/fe10/out/` 的报告里）：Q5 第三点只有标题没内容（400 字装不下三个小问）；Q3/Q5 都提 `Last-Event-ID`（两题命中同一条 SSE 资料，不提等于不答）；Q1 被判成 project 预算偏松。

脚本在 `_qa/fe10/live.ts`，必须在 Electron 主进程里跑——API Key 是 DPAPI 加密的，且要先 `app.setName('interview-assistant-win')` 对齐身份，否则解密失败。

其余真机复测未做：需要重新构建并在真实面试里跑一场，确认模型确实不再解释错词、不再复述已用锚点。

---

## 2.0.12 · DeepSeek 截图问答修复

**2026-11-08**

### 起因

用户反馈：「为什么面试助手截屏说 deepseek 无法识别，deepseek 不是有识图功能了吗」。核对官方 API 文档后确认用户是对的 —— `deepseek-flash`（DeepSeek-V4.1-Flash-1017）在官方《模型 & 价格》页标注**图像理解：支持**，并有专门的《图像理解》指南（识别截图文字、分析图表）。

### 根因

`src/shared/providers.ts:61-62` 把 DeepSeek 写死为 `supportsVision: false`，注释「当前无公开多模态模型」是从 Mac 版 Swift 原版继承的**过期事实**：官方 2026-08-21 上线视觉实验模型，之后能力并入 `deepseek-flash`。`ipc.ts:1488` 在**发请求之前**读这个常量就直接广播错误并 return，所以用户看到的「DeepSeek 不支持图片输入」根本不是 API 返回的。最讽刺的是项目默认配置恰好是 `deepseek` + `deepseek-flash`，即支持识图的那个模型。

另一层问题：修复后首次用户反馈「还是不行」—— 因为只重新编译了 `out/`，`dist/` 里的 exe 仍是 11-01 的旧包。核对 `dist/win-unpacked/resources/app.asar` 确认：无 `modelSupportsVision`、仍有 `meta.supportsVision` 与旧报错文案。**代码修复与可运行产物是两件事。**

### 改动

- 新增 `modelSupportsVision(provider, model)`（`src/shared/providers.ts`）：DeepSeek 用 `/^deepseek-(flash|v4-flash)/i` 白名单，`deepseek-v4-pro` 明确判 false；未知模型一律按不支持处理（设置页模型名可自由输入）。
- **没有**只把布尔翻成 `true`：那样 `v4-pro` 会把图片发出去再吃 400，从「明确提示」退化成「莫名失败」。`PROVIDERS.deepseek.supportsVision` 改为 `true` 并重定义语义为「该服务商**存在**支持视觉的模型」，`types.ts` 注释同步。
- `ipc.ts` 的 `ai:askScreenshot` 改按模型判定并重写报错文案（不再劝用户换别家，改为提示切到 `deepseek-flash`）；`ai/index.ts` 的 `providerSupportsVision()` 委托新函数。
- 单测 H 组：原「DeepSeek 不支持图片」断言换成 8 条（flash 支持 / v4-pro 不支持 / 旧视觉名 / 未知模型 / 大小写空格 / OpenAI 支持）。
- 文档同步：`README.md`、`README_EN.md`、`docs/PROJECT-OVERVIEW.md`、`docs/使用说明.txt`；保留「本地中文 OCR 仍缺失」这条真实限制。
- 重新打包出 `2.0.12` 安装包，避免与 11-01 的旧 `2.0.11` 同名混淆。

### 实测

| 项 | 结果 |
| --- | --- |
| `node _qa/unit/run.cjs` | 923 → **928 / 928**，失败 0（新增 8 条断言，改 3 条） |
| `npm run typecheck`（node + web） | 无错误 |
| `npm run build`（electron-vite） | 成功，`out/main/index.js` 323,714 B |
| 旧包 asar 核对 | 含旧判定、无新函数 → 确认「还是不行」是产物未更新 |
| 新包 asar 核对 | 含 `modelSupportsVision(config.provider, config.model)`、旧 `meta.supportsVision` 0 处 |
| 真实 API 视觉调用 | **未做**（需用户自己的 Key 与授权），识别质量、`thinking:disabled` 与图片共存、图片 token 计费待真机确认 |

---

## 2.0.11 · Q3/Q5 分项覆盖

**2026-10-31**

### 起因

Super-agent holdout 中 Q3 两跑只有 74/72：第二问「对用户体验和 Agent 形态意味着什么」只写了用户体验，Agent 形态缺失；Q5 一跑 72，漏掉「权限边界」。共同问题是「A 和 B 意味着什么」「A、B、C 分别怎么设计」这种并列问法没有被拆成独立编号项。

### 改动

- **Q3 影响面拆分**：把「对用户体验和 Agent 形态意味着什么」拆成「用户体验影响」「Agent 形态影响」两个编号项；`会话管理/上下文管理/上下文同步` 进入 design 信号，确保 400 字预算。
- **Q5 分别清单拆分**：识别「触发机制、任务优先级、权限边界分别怎么设计」，拆成三个编号项，权限边界不再被合并进前两项。
- **测试**：新增 Q3/Q5 分类、分项抽取、用户消息骨架断言；单测 923 / 923，e2e 24 / 24。

### 实测

| 题 | 2.0.10 两跑均值 | 2.0.11 两跑均值 | 变化 |
| --- | --- | --- | --- |
| Q3 | 73.0 | 83.0 | +10.0 |
| Q5 | 78.0 | 80.0 | +2.0 |

Q3 两跑都写到了 Agent 形态，Q5 两跑都覆盖权限边界。完整 10 题单跑 80.2，Q1 88、Q3 82、Q5 78；Q4/Q10 单跑波动（72/78），未改变结构。

### 残留

- Q5 仍有一跑 78，优先级公式和权限审批细节不够具体。
- 完整 10 题只跑了一组，Q4/Q10 的单跑波动不能直接归因于本次改动。

---

## 2.0.10 · Q10 流程拆分 + 短答重试 + KV 双指标

**2026-10-31**

### 起因

2.0.9 的 Q9 有一次 79 字/52 分早停，Q10 仍是 80 分、端到端流程缺失；KV 日志只给总 prompt 命中率，动态历史增长会把比例拉低，不能判断前缀是否真的命中。另需要对答案生成温度做 A/B，确认单跑方差是规则问题还是采样问题。

### 改动

- **Q10 流程拆分**：题目同时出现「流程/验收」和括号维度时，把「端到端流程」补成第 1 个编号项，再接音色/语速/准确性；Q10 从三个括号维度变成 4 项。
- **短答重试**：design 多分项答案 <120 字或编号项不足时，最多补一次；把已有答案和缺失项数一起给模型，只有候选更长/更完整才替换。正常答案零额外调用。
- **KV 双指标**：日志从单一 `Hit` 改为 `PrefixHit` + `Dynamic` + `Total`，可区分静态前缀命中和动态历史增长；实测 PrefixHit 稳定、Dynamic 随轮次上升。
- **温度 A/B**：新增 `IA_ANSWER_TEMPERATURE` 诊断开关；默认两跑 83.4/82.0（均值 82.7），0.3 一组 82.4，没有证据支持降温，保留默认。评分调用仍固定 `temperature: 0`。
- **测试**：新增 Q10 流程分项、短答重试、KV 双指标断言；单测 918 / 918，e2e 24 / 24。

### 实测

| 版本 | 两跑均分 |
| --- | --- |
| 2.0.9 | 81.00 |
| 2.0.10 默认 | 82.70（+1.70） |
| 2.0.10 温度 0.3（一组） | 82.4 |

逐题：Q5 80→88（+8）、Q9 65→78（+13，未再出现 79 字早停）、Q10 80→82（+2）、Q6 83→84；Q7 82→77（-5）、Q1/Q2/Q4/Q8 各 -1。Q9 的短答重试在本轮正常答案中没有触发（日志 0 次），由单测覆盖触发/不触发条件。

Q10 已实测按「端到端流程 → 音色 → 语速 → 准确性」写，结尾带项目/JD 锚点；但验收阈值仍偏模糊。

完整明细见 `docs/PROMPT-COMPARISON-2.0.9-vs-2.0.10.md`。

### 残留

- Q7 从 82 回落到 77，判断标准仍偏方法描述；Q10 的阈值和工具选型仍不够具体。
- 短答重试只在单测覆盖，真实 10 题未触发；需要构造短答场景验证。
- KV 双指标已能区分前缀与动态，但 PrefixHit 仍随题目前缀长度波动，尚未做到每题固定。
- 温度 A/B 只有一组 0.3 样本，样本量仍小。

---

## 2.0.9 · 收尾锚点 + 句数约束 + 编号保护

**2026-10-31**

### 起因

2.0.8 的十题对比显示 Q5/Q7/Q8/Q10 出现结构性回退，同时 Q5 两跑 58/82。根因是：KV 重排后题型块贴近生成起点，客观优先规则压过了 JD 与简历证据；模型数不准汉字，第 1/2 个分项写超后吞掉第 3 项，或写了第 3 项却被后置整句裁剪切掉；评分器仍可能受采样波动影响。

### 改动

- **单点收尾锚点**：design 不再在每个分项里挂简历例证，改为全部编号项写完后，只用一句同时连到真实项目指标和 JD 岗位要求。系统题型块和 `MANDATORY FORMAT` 都加 `CLOSING ANCHOR`，并在用户消息末尾再提醒一次。
- **句数约束替代字数约束**：`MANDATORY FORMAT` 改为「每个编号项 1–2 句短句，单点不超过 2 个句号；先写满 N 个点，再补收尾」，删掉 `105 characters per point` 这类模型数不准的约束。
- **编号保护锁**：`trimToCharBudget` 检测编号项；如果裁剪会切掉最后一个 `N.` 或其第一句，整段放行，宁可多几十字也不漏项。
- **项目复合首句**：project 改为「架构 + 结果」同句，如「X 是一个基于状态机编排的多 Agent 评测系统，核心成果是…0.9952」；新增「简历里的/你做的项目/平台」优先判 project，Q1 不再被 concept 抢走。
- **KV Cache 实测日志**：DeepSeek 请求带 `stream_options.include_usage`，从 SSE 结束 chunk 提取 `prompt_cache_hit_tokens` / `cached_tokens`，打印 `[KV-Cache] Hit: … | Type: …`。
- **评分温度**：`mock:evaluate` 调用 `buildMockFeedbackSystemPrompt()` 时显式传 `temperature: 0`，降低裁判自身抖动。
- **测试**：新增编号保护、句数约束、收尾锚点、复合首句、project 分类、KV 用量格式化等断言；单测 915 / 915，e2e 24 / 24。

### 实测

同一 10 题、每版两跑：2.0.8 均分 80.05，2.0.9 均分 81.00（+0.95）。

定点修复：Q5 70.0→80.0（+10.0）、Q7 66.5→82.0（+15.5）、Q8 75.0→84.0（+9.0）、Q10 80.0→80.0（持平）。Q9 一次 52 分（仅 79 字早停）、一次 78 分，两跑均值被拉低；Q1/Q2/Q3 分别 -7/-1/-2。

KV Cache 真实日志从第 2 题起出现：Q1 95.3%，随后多数 59.7%–76.7%，Q10 38.6%。说明固定前缀确实命中缓存，但不是每题稳定 85%+；命中率随前缀长度与历史变化。

项目题复合首句已实测：`Trinity 是一个基于 LangGraph 状态机编排的多 Agent 检索评测平台，核心成果是把 RAG 精排的 nDCG@5 做到 0.9952…`（86 分 / 597 字）。概念题 Q6 首句无阿拉伯数字。

完整明细见 `docs/PROMPT-COMPARISON-2.0.8-vs-2.0.9.md`。

### 残留

- Q9 有一次 79 字早停，属模型单跑异常；需要更多样本确认。
- Q10 持平，端到端配音流程仍不够具体。
- Q1/Q2/Q3 轻微下降，收尾锚点和句数约束对超长设计题有挤压。
- KV 命中率 38.6%–95.3%，尚未达到每题稳定 85%+；日志已可继续做前缀调优。

---

## 2.0.8 · KV Cache 重排 + 指令去重 + 首句分型

**2026-10-31**

### 起因

审查 2.0.7 导出的 `PROMPTS-EXPORT.md` 后发现四类底层问题：动态历史和题型块插在知识库前面，破坏 DeepSeek 的前缀缓存；`SYSTEM DESIGN (HYBRID)` 与 `QUESTION TYPE — SYSTEM DESIGN` 重复；`ROLE_AND_FORMAT` 允许一次反问、`CLARIFYING SAFELY` 又给出问号例句，和底部「禁止结尾反问」自相矛盾；`buildQuestionPrompt` 的多分项题仍会先拼八股模板的「no markdown or bullet points」，与后面的 `1. 2. 3.` 打架。另有首句数字一刀切、python 写死、design 硬编码 Trinity/LangGraph、评分建议编造「大概三成」、自我介绍四段与三段不一致等问题。

### 改动

- **KV Cache 前缀重排**：`buildSystemPrompt` 改为 `ROLE → 背景 → 知识库 → FOLLOW-UP` 四段固定前缀；`Recent Interview Conversation → 题型块 + 绑定 + 首句规则 + LENGTH → 行为面资料 → Answer Source` 全部后置。单测断言同一 context/KB 下不同题型、不同历史的前缀逐字一致。
- **删除重复绑定**：彻底移除 `SYSTEM DESIGN (HYBRID)`；design 只保留 `QUESTION TYPE — SYSTEM DESIGN`，并泛化为 `my resume projects or existing tech stack`，不再硬编码 Trinity/LangGraph。
- **问号清零**：`ROLE_AND_FORMAT` 和 `CLARIFYING SAFELY` 改为陈述句锚定，禁止任何中英文问号；全部题型系统提示词和两次十题答案扫描均为 0 个问号。
- **多分项分支**：`buildQuestionPrompt` 在 `algorithm` 之后、`isBaguwen` 之前增加 multi-part 模板，不再拼「no markdown or bullet points」。
- **首句分型**：project/behavioral/intro/duplicate 要求首句带真实结果数字（不是「三个角色」这类结构数量）；technical/concept/design/company/fit/general 要求首句给定义或结论，数字放后半段但必须有具体数字/工具/基准；其余题型不挂首句规则。
- **动态代码语言**：新增 `detectPrimaryCodeLanguage`，从简历/JD/会话背景推断 TypeScript、Python、Java、Go 等；`ipc` 不再写死 python。
- **评分建议占位符**：`suggestedAnswer` 遇到未知数据改为 `[具体比例，例如 30%]` / `[具体耗时]`，禁止「大概三成」这类假数据。
- **自我介绍三段式**：system 与 user 统一为「身份背景 → 一个最硬的数据证据 → 与岗位的匹配」，删除「个人性格」。
- **热点项目识别**：补充 openJiuwen、hyperframes、openrig、security-audit-skill、hallmark、impeccable、VoiceStudio、claude-plugins-official。
- **测试**：新增 KV 顺序、无 HYBRID、无问号、首句分型、动态语言、三段式自我介绍、占位符等断言；单测 907 / 907，e2e 24 / 24。

### 实测

同一份真实简历、无知识库、同一 10 道热点题，每版跑 2 次，用软件自带四维评分：

| 版本 | 两跑均分 |
| --- | --- |
| 2.0.7 | 77.65 |
| 2.0.8 | 80.05（+2.40） |

逐题均值：Q1 70.5→89.0、Q2 83.0→86.0、Q3 79.5→86.0、Q4 40.0→82.0、Q5 85.0→70.0、Q6 83.0→85.0、Q7 82.5→66.5、Q8 83.0→75.0、Q9 82.0→81.0、Q10 88.0→80.0。

结论：新版有方向性收益，但不是全面稳定提升。Q4 的多问拆解和 design 分类收益最大；Q7/Q10 稳定回退，Q5/Q1 单跑波动大（Q5 58/82，Q1 100/78）。完整明细见 `docs/PROMPT-COMPARISON-2.0.7-vs-2.0.8.md`。

首句验证：概念题 Q6 首句无阿拉伯数字；结果导向经历题首句包含 `0.9952 / 3.66 / 9.23 / 2,383`。但架构型项目题 Q1 仍会先答架构，首句没有结果指标。

### 残留

- KV 只验证了前缀顺序和逐字一致，没有测量真实 DeepSeek 的 cache hit 率。
- Q7 Youtu-Agent 仍常停在第二条判断标准，Q10 VoiceStudio 仍偏流程概述，公开课教学表达不足。
- 架构型项目题会优先回答「整体架构是什么」，首句数字规则被题目第一问覆盖。
- 生成随机性较大，单次高低分不能直接当作版本结论。

---

## 2.0.7 · 动作类问题防腰斩

**2026-10-31**（承接 2.0.6；2.0.6 已发布，本补丁不移动已推送的 tag）

### 起因

公开课与热门开源技术两份 20 题实测暴露同一类问题：包含开发、部署、检查、规划动作的复杂题被归到 technical/general 的 200 字档，回答在关键位置腰斩。Q7 在「测试上分两层」处停住（176 字），Q3 只答了下载和 vLLM（194 字），Q9 漏掉括号里的「锁定风险」（197 字），Q8 结尾还抛出「您问的是不是选型理由这块？」。

根因有三层：动作词没有进入 design 信号；括号里的并列项没有直接触发 design；硬截断只看字数，会把「分三层」的最后一层当超长内容切掉。

### 改动

- **动作词进入 design**：`promptTypes.ts` 增加 `怎么开发/如何开发/怎么接入/如何接入/怎么封装/如何封装/怎么部署/如何部署/怎么上线/如何上线/怎么发布/如何发布/怎么检查/检查哪些/完整流程`；裸动作词通过 `ACTION_TASK` 只在任务口吻下生效，`你开发过哪些项目` 仍然是 project。
- **括号并列项直判 design**：括号里有 3 个以上明确维度（Q9 的可控性/社区/维护/锁定风险）直接走 design，不再落 general。
- **分项开头点名**：用户消息里生成 `针对您提到的 A、B、C、D 四个维度，我的看法是……` 的开头模板，再接 `1. 2. 3.` 分项骨架；每一项要求动作 + 验收依据。
- **点名技术先解析**：Q3 的 Qwen3.8、Q7 的 DeepSeek Harness 等具名项目，非 concept 题也必须在方案前先解析核心机制；细节不足时写「我推测它的核心机制是……」。
- **分项预算**：多分项 design 按项数放宽（3 项 420、4 项 440、5 项 460）；「2 项 + 点名技术」放宽到 620 字，给接口声明和测试用例留空间。
- **数量承诺防截断**：新增 `promisedEnumeration`。回答写了「分三层/分两类/分三步」且已写满承诺数时，裁剪上限额外放宽 180 字，避免最后一层被硬截。
- **全局硬规则**：严禁只提要点就结束，严禁「分三层」只写两层；禁止结尾抛出确认式反问。
- **结尾反问兜底**：`stripClosingClarifyingQuestion` 在落库前删除「您问的是不是 / 您是指 / 你是指……」这类结尾反问，Q8 不再出现。
- **测试**：新增分类、分项抽取、技术解析、预算、数量承诺、结尾反问单测；单测 875 / 875。

### 实测

| 项目 | 结果 |
| --- | --- |
| 单测 | 875 / 875 |
| UI e2e | 24 / 24 |
| Q7 Harness 插件 | 47 分 / 176 字 → 83 分 / 789 字；接口四类 + 单元/契约/集成三层测试完整，不再半路断 |
| Q3 Qwen 部署 | 52 分 / 194 字 → 79 分 / 548 字；权重格式、推理框架、量化、API 封装四段齐全 |
| Q9 自研 vs 开源 | 73 分 / 197 字 → 84 分 / 382 字；开头点名四维，明确回答「锁定风险」 |
| Q8 LangGraph 选型 | 88 分 / 389 字 → 88 分 / 638 字；结尾无「您问的是不是」反问 |
| 4 题均分 | 83.5 |

残留：Q7 对 Harness 仍以「我推测」起手，没有交代查文档/最小插件验证；Q3 的卡数、显存、量化掉点仍是设计假设；Q8 对 CrewAI 仍用「我推测」；Q9 的「两周内换掉」缺真实替换案例。

---

## 2.0.6 · 客观直答与多问必答

**2026-10-31**（版本号从 2.0.4 直接到 2.0.6，跳过 2.0.5）

### 起因

公开课方向 20 题真实简历测试暴露五类问题：设计/技术/概念题开篇就讲 Trinity，把简历当成答案主体；题目列了「接口/前端/联调/测试/监控」却只答一半；项目题出现「完全是我一个人独立完成」这类排他性夸大；题目里的 claude-mem、context-mode 等新项目被一句话带过；`规划/流程/从需求到上线/联调/监控/权限控制/角色权限` 没有被分到 design，答案停在 200 字档。

复测时又暴露两个隐藏缺陷：Q5 的「学员反馈没听懂」被质疑检测当成面试官质疑，design 预算从 400 压到 140，答案每次停在 137 字；Q11 的五个分项在 400 字上限下写到第 4 点就被硬截断，第 5 点「监控」整段消失。Q18 被强制编号后，证明段被挤到 1000 字上限之后。

### 改动

- **客观直答优先**：design / technical / concept 先给这一类系统的通用最佳实践，简历只能作为末尾一句例子；题目点名 Youtu-Agent、claude-plugins 等新技术时，主体必须是该技术，不能用旧项目套壳。
- **嵌套新项目解析**：design/technical 题里出现 claude-mem、context-mode 等新项目，先解析核心机制；细节不足时明确写「我推测它的核心机制是……」，禁止一句话带过。
- **多问必答**：题目有多个问号、斜杠并列、括号维度清单时，在用户消息里直接列出分项骨架（`1. 接口：... / 2. 前端：...`），要求每个分项独立编号并给动作 + 验收依据；design 多分项预算按分项数放宽（3 项 420 字、5 项 460 字），避免最后一项被截。
- **独占性夸大修复**：强绑定简历的分支增加硬规则，禁止「完全是我一个人独立完成的」「没有团队」「就是我一个人从设计到实现」，严格按简历角色（主创/核心开发）描述。
- **design 词库扩充**：新增 `规划|流程|从需求到上线|联调|监控|权限控制|角色权限`；design 多分项增加「低于 250 字意味着漏项」的下限提示。
- **质疑检测纠偏**：`followupBudget.ts` 中，带「学员/用户/客户/反馈/问卷」等转述语境、或引号内的「没听懂/说不通」不再触发 140 字质疑预算；面试官直接说「我没听懂，你重新说」仍然触发。
- **project 不强制分点**：项目叙事题保留自然讲述，避免「怎么组织/怎么证明」被编号后撞 1000 字上限、证明段被截。

### 实测

| 项目 | 结果 |
| --- | --- |
| 单测 | 855 / 855 |
| UI e2e | 24 / 24 |
| Q1 Youtu-Agent | 76 分 / 359 字；三天节奏完整，主体是 Youtu-Agent，无 Trinity 套壳 |
| Q5 反馈迭代 | 72 分 / 137 字 → 83 分 / 422 字；1/2/3 分别覆盖没听懂、跑不通、迭代依据；根因是「没听懂」误触质疑预算 |
| Q11 课程助手 | 63 分 / 418 字（第 5 点被截）→ 86 分 / 478 字；接口/前端/联调/测试/监控五项齐全 |
| Q16 上下文管理 | 79 分 / 424 字；课程内容、学员进度、历史对话三层齐全，claude-mem 机制按「我推测」解析 |
| Q18 项目讲述 | 92 分 / 773 字；无「一个人/没有团队」等排他表述，证明段完整 |
| 5 题均分 | 83.2（Q1/Q5/Q11/Q16/Q18） |

残留：Q1 对 Youtu-Agent 的机制仍以「我推测」起手，未体现查官方文档/仓库；Q16 对 claude-mem 只有推测层，没有具体机制细节；Q11 监控只给指标，未给阈值和告警动作；Q5 用 Trinity 的 1,108 条 Mock 用例类比公开课迭代略牵强。

---

## 2.0.4 · 开源新技术高情商兜底

**2026-10-31**

### 起因

真实面试里遇到 OpenClaw 这类新开源项目，直接说「我没深入跟过/我不清楚」非常减分，显得不关注开源社区。模型训练数据可能缺少项目细节，需要用「开源认知 + 技术迁移 + 学习方法论」的框架回答。

### 改动

- **concept 未知开源技术三步兜底**：1）开源认知开场（近期有关注到/看过架构或 Readme，但没在生产环境大规模部署）；2）基于同类框架推测痛点，并与 LangGraph 对比；3）展示评估路径（GitHub Issue/Star → 源码 Demo → RAG/Agent 管线 Benchmark）。
- **禁用开场认怂词**：`我没深入跟过 / 我不清楚 / 我没实际用过 / 我暂时没有深入用过 / 我不敢乱说`。
- **长度 300-400 字**：兜底框架必须三步齐全，不许只给一句「不熟」。
- 兜底注入放在 `OBJECTIVE KNOWLEDGE (DIRECT)` 之后，作为 concept 的强制性最后约束；单测覆盖三步关键词、禁用词和 300-400 字要求。

### 实测

| 项目 | 结果 |
| --- | --- |
| 单测 | 832 / 832 |
| UI e2e | 24 / 24 |
| Q39 OpenClaw | 76 → 67 分，330 → 386 字；无认怂词，三步框架完整；但对 DeepSeek Harness 的对比被弱化成一句定性 |
| Q47 Harness | 84 → 85 分，361 → 394 字；无认怂词，插件化 + Trinity 迁移完整；未显式使用 GitHub/Star→Demo→Benchmark 评估路径 |

---

## 2.0.3 · Prompt 动态绑定与题型扩展

**2026-10-31**

### 起因

80 题真实简历、无知识库测试暴露四类问题：同一套事实红线既要约束经历题、又要回答客观技术题，导致 Q39/Q47 这类 OpenClaw/Harness 问题被简历绑死；Q28/Q30 仍会为了贴合公开课岗位补“课程交付/两样都干过”；Q46 只答评估一个维度；Q63/Q71 这类记忆/演示设计题被分到 200 字档。

### 改动

- **题型动态绑定**：`project/behavioral/intro/fit` 注入 `RESUME-BOUND (STRONG)`；`technical/concept/general/algorithm/company` 注入 `OBJECTIVE KNOWLEDGE (DIRECT)`；`design` 注入 `SYSTEM DESIGN (HYBRID)`。寒暄/确认/重复/事实不注入。
- **新增 concept / fit 题型**：concept 400 字/1000 tokens，直接调用技术知识；fit 200 字，强绑定简历。MCP/A2A/Harness/Agent Skills 等归 concept，为什么想加入归 fit。
- **design 词库扩展**：记忆、长期、短期、长任务、可观测性、trace、回放、周报、演示、公开课、30分钟、方案设计、设计、搭建、评估等；`怎么设计/搭建/评估` 优先判 design。
- **未知技术兜底**：concept/objective 题遇到冷门新词时，先承认不熟，再从 AutoGen/CrewAI 等同类框架推断，最后用 LangGraph 做对照；禁止编造具体特性/数字/路线图。
- **多维覆盖**：全局 `MULTI-PART COVERAGE`，括号里列出的 A/B/C/D 或多问号必须逐项回答。
- **强绑定收紧**：禁止编造“最难问题、调试故事、失败模式、队友动作、团队规模/独占主导”；没有就承认并给计划。

### 实测

| 项目 | 结果 |
| --- | --- |
| 单测 | 828 / 828 |
| UI e2e | 24 / 24 |
| Q18 项目（控制） | 88 → 88；不再出现“一个人/三个人/六个月”等未证实细节 |
| Q23 公开课设计（控制） | 74 → 84；不再说“这个讲法我在 Trinity 实际跑过” |
| Q28 无实习 | 76 → 80；不再说“案例开发两样都干过” |
| Q30 为什么加入 | 72 → 78；明确“没有正式上过公开课”，交付写成计划 |
| Q39 OpenClaw | 62 → 76；concept 直答 + 兜底，但仍停在抽象层 |
| Q46 四维评估 | 62 → 88；评估/成本/兼容/风险四项全答，411 字 |
| Q47 Harness | 63 → 84；插件架构与 Trinity 可插拔管线对照 |
| Q63 记忆设计 | 78 → 88；388 字，存储/写入/检索/遗忘/失败模式覆盖 |
| Q71 30分钟演示 | 68 → 74；design 406 字，但 Harness 接入细节仍缺 |
| 9 题均分 | 71.4 → 82.2 |

---

## 2.0.2 · 简历上下文与设计/算法预算修复

**2026-10-31**

### 起因

真实简历 23 题、无知识库压测暴露四个问题：准备页填的简历没有进入 `session.context`，实时题读不到；algorithm 的 250 字与 technical 的 200 字把 Q5/Q23 的代码截断；Q11 把简历里没有的 chunk 300 字/overlap 50 字说成既有配置；Q9 等题会补出未证实过的重试次数。

### 改动

- **简历进上下文**：`buildInterviewContext`（renderer 与 shared 两份）在 JD 后加入「候选人简历」，`ai:ask` 从 `session.context` 读取，和 JD 同等地位。
- **预算与题型**：新增 `design` 题型（400 字 / 1000 tokens）；`algorithm` 从 250 字 / 650 tokens 提升到 **800 字 / 1800 tokens**。
- **代码块免裁剪**：`trimToCharBudget` 与 `tidyAnswerTail` 遇到代码围栏直接放行；未闭合围栏也不在 trim 里二次切断。
- **事实红线**：全局 System Prompt 增加「禁止编造简历中不存在的具体数字、参数、阈值或配置」，要求用「假设采用…」「通常我会…」标注设计假设；behavioral 分支增加「没有经历支撑就诚实说明」。
- **测试**：单测覆盖简历注入、design 分类/预算、代码块免裁剪、事实红线；e2e 增加「开始面试后 session.context 含简历」断言。

### 实测

| 项目 | 结果 |
| --- | --- |
| 单测 | 789 / 789 |
| UI e2e | 24 / 24 |
| Q5 LangGraph 路由 | 58 → 82；210 → 1832 字，代码完整闭合 |
| Q11 Chunk/Overlap | 52 → 80；66 → 409 字，300/50 改为设计假设并声明简历事实 |
| Q23 最大子数组和 | 68 → 91；265 → 791 字，代码完整含 assert |
| 5 题复跑均分 | 66.0 → 83.6 |
| 残留 | Q9 仍有未证实的「rounds 最多三轮」，事实红线未 100% 消除 |

---

## 2.0.1 · 内置面经库与一键自我介绍

**2026-10-31**

### 起因

用户整理了一份《秋招面试技巧合集》，希望把方法论变成软件出厂自带的只读资料，而不是每次让模型自由发挥。自我介绍需要一个固定入口：读取方法论 + 简历 + JD，输出 1 分钟左右、能直接念的版本；行为面题则需要在命中时自动带上对应的避坑段落。

### 改动

- **内置资料库**：新增 `resources/presets/01_self_intro.md` 与 `02_interview_tips.md`，启动时扫描为只读注册表；准备页可单独勾选，`extraResources` 随安装包分发到 `resources/presets`。
- **一键生成自我介绍**：准备页新增「候选人简历」与生成按钮。主进程读取勾选的 `01_self_intro.md`，按「教育背景 → 相关经历 → 岗位匹配 → 个人性格」四段生成；超过 300 字自动重试一次压到 280 字内。
- **行为面注入**：`behavioral` 题命中内置避坑资料时，按关键词选出对应章节，插在 LENGTH 行之后以保持前缀缓存稳定。汉堡三步法要求回答包含态度、支撑、边界三层；资料结构优先于默认的 STAR 结构。
- **测试与报告**：新增 `_qa/manual/real-preset-smoke.cjs` 与 `_qa/data/real-preset-smoke.json`，用隔离数据目录 + 真实 DeepSeek 跑通两条链路。

### 实测

| 项目 | 结果 |
| --- | --- |
| 单测 | 765 / 765 |
| UI e2e | 24 / 24 |
| 真实 DeepSeek · 自我介绍 | 273 字，四段齐全（背景 / 经历 / 匹配 / 性格） |
| 真实 DeepSeek · 行为面 | 150 字，命中汉堡三步法；态度 / 支撑 / 边界齐全（支撑用具体观察表达，未出现字面「因为」） |

---

## 2.0.0 · 版本线升级（与 1.0.27 同代码）

**2026-10-30**

### 说明

本次只升级版本线，**不改业务代码**：2.0.0 与 1.0.27 的源码一致，差异仅 package.json 版本号与本段 CHANGELOG。

### 能力总览

1. **硬核防穿帮**：主窗口/提示板内容保护、任务栏无痕、`/S` 静默安装。
2. **智能上下文**：追问深度 0/1/≥2 → 100%/50%/30% 字数预算；LENGTH 后置使 DeepSeek 缓存命中 0 → 128 tokens/轮。
3. **长尾检索与纠错**：BM25 灰度开关（20 条隐晦问题漏召 45% → 5%，默认关闭）；ASR 错词影子模式（只记录不改原文，72 样本召回 87.5%、误改 1.8%）。
4. **极速体验与复盘**：知识库正文缓存（热路径 0.68→0.26 / 21.8→6.64 / 140.3→23.21 ms）、一键复盘与一键入库。

### 实测

单测 738 / 738，e2e 22 / 22，typecheck 0 error；与 1.0.27 相同。

---

## 1.0.27 · ASR 影子纠错 + BM25 灰度检索

**2026-10-30**

### 起因

方向 1 的离线评估显示误改率 1.8%、召回 87.5%，但真实错例样本只有 4 条；方向 4 的 20 条隐晦问题漏召率 45%。两者都先以**零风险/默认关闭**的方式进产品：影子纠错只记录不改原文，BM25 只在精确通道全空且用户显式开启时兜底。

### 改动

- **ASR 影子纠错**：在内容门槛之后、组 Prompt 之前调用纯函数纠错器；命中时写入 turn 的 `shadowCorrection: { original, corrected }`，**原文一字不改**。历史详情显示 💡「ASR 疑似错词」，悬停展示具体替换；Markdown/TXT/JSON 导出均带该字段。
- **BM25 灰度检索**：新增 `minisearch` 依赖；中文用 `Intl.Segmenter` 分词，老环境退化为「拉丁词 + CJK 二元组」。保留标题/别名/正文精确匹配为最高优先级，仅在**精确通道为空**且设置里开启 `enableBM25` 时兜底；结果标注 `matchSource: 'exact' | 'bm25'`。历史诊断日志增加 `src=` 字段。
- 设置页新增「高级 → 启用深度混合检索（BM25）」，默认关闭，文案注明可能引入少量无关条目。

### 实测

| 项目 | 结果 |
| --- | --- |
| 20 条隐晦问题 · 关闭 BM25 | 正确 11/20，漏召 45%（8 条未命中 + 1 条命中错误条目） |
| 20 条隐晦问题 · 开启 BM25 | 正确 **19/20**，漏召 **5%**，BM25 救回 8 条，新增错误 0 |
| 10 条无关问题（负例） | BM25 误召回 **0/10**（负例最高分 4.06，救回样本最低分 20.8，阈值 8） |
| 影子纠错离线（72 条样本） | 召回 87.5%、误改 1.8%（与 1.0.26 评估一致） |
| 单测 / e2e | **738 / 738**、**22 / 22** |

---

## 1.0.26 · 音频封板 + KV Cache 重排 + 复盘闭环

**2026-10-30**

### 起因

方向 2 的真机验收暴露系统回环电平在部分环境不可靠，决定封板；同时用真实 DeepSeek 验证 prompt 布局对缓存命中的影响，并把复盘做成可资产化的闭环。

### 改动

- **音频封板**：说话人门控保持实验性默认关闭；README 明确「默认不采集、通常选系统音频」与误判时的关闭方法；不再改方向 2 代码（紧急崩溃除外）。
- **KV Cache**：字数约束（LENGTH）从系统提示词开头移到**动态内容之后**。真实 DeepSeek 实测同一多轮会话命中从 **0 → 128 tokens/轮**（对照组相同请求命中 896/1030）。
- **首句量化**：非寒暄/确认类题型要求首句是核心结论且含至少一个量化细节，并保留「无数字时用最具体事实、不许编造」的兜底。
- **轻量复盘**：历史页新增「生成复盘报告」（全部问题 + AI 回答 + 是否命中知识库）；未命中的题可一键入库（选库、标题=问题、内容=回答），并写回 `kbImported`；Markdown/TXT 增加「复盘清单」，JSON 增加 `kbMatched`/`kbImported`。

### 实测

| 项目 | 结果 |
| --- | --- |
| 单测 | 726 / 726 |
| e2e | 21 / 21 |
| DeepSeek 缓存（A 现状 vs B 后置） | 0/0/0 vs 0/128/128（三轮回） |
| 首句量化真实冒烟 | 第 1 问首句含 480/120 毫秒、胶囊 2 个；第 2 问首句无数字（模型未完全遵守） |
| 复盘 e2e | 打开复盘面板 → 一键入库 → 知识库出现该问题 |

---

## 1.0.25 · 说话人判定 v0 与复盘留档

**2026-10-30**

### 起因

第一批完成后进入方向 2 v0：只做「麦克风明显高于系统回环 → 候选人在说」的二元判定，不做第二路 ASR、不区分多个面试官。首轮验收发现候选人文本被直接丢弃，复盘看不到，本版补成静默留档。

### 改动

- 采集层同时取两路：主路进 ASR，另一路只测 dBFS 电平（主路麦克风补系统回环，主路系统补麦克风），每 250ms 采样一次，判定时取**最近 2 秒峰值**（ASR 在静音约 900ms 后才定稿，瞬时值会读到 -100）。
- 主进程在 ASR 唯一出口做门控：麦克风比系统高 ≥15dB **且系统 ≤ -45dBFS（接近底噪）**才判 candidate；两路接近或系统也响判 unknown，退回原内容门槛。
- 该功能为实验性，**默认关闭**；提示板页保留开关并标注风险。
- 候选人文本写入会话 `candidateTranscripts`（最多 200 条，单条 ≤500 字，标记 speaker=candidate），历史详情与 Markdown/TXT/JSON 导出都能看到。
- 提示板页新增「说话人判定」开关（默认开），关闭后完全回到原行为。
- 首句高亮明确触发条件：按第一个句末标点切分；带 `**` / `__` / 代码围栏时整段交回 Markdown，不露字面量。
- 知识库缓存预热改为 `setImmediate`，不再占启动与打开知识库的关键路径。
- 质疑信号补「站不住 / 说不通」。

### 实测

| 项目 | 结果 |
| --- | --- |
| 单测 | 719 / 719 |
| e2e | 20 / 20 |
| 门控单测 | 麦克风高→不触发且留档；系统高→正常触发；关闭开关→恢复原行为 |
| 复盘导出 | Markdown / TXT / JSON 三种格式均含候选人自述 |
| 启动预热 | 真实库 2.7ms、300×2000 27ms、1000×5000 167.7ms，均已移出关键路径 |
| v0 真机（外放 + 系统音频，TTS 模拟面试官） | 修复后 `label=unknown`（mic -25.6 / system -18.1），问题正常触发；关闭开关同样触发 |
| v0 真机（戴耳机 / 候选人自说） | **未执行**：需要真人对着麦克风说话，TTS 无法构造“仅麦克风”的能量 |
| v0 默认值 | 关闭（实验性）；戴耳机验收完成前不恢复默认开启 |

---

## 1.0.24 · 第一批能力补齐

**2026-10-30**

### 起因

按升级计划的第一批六项推进（含上一轮的提示板热键基线）。全部改动都不依赖用户侧输入，逐项测试后单独提交。

### 改动

1. **提示板热键**：`Alt+Shift+R` 换角度重答、`Alt+Shift+D` 展开技术细节；覆盖上一轮答案，不新增记录。
2. **屏幕共享隐身**：内容保护扩展到主窗口（原来只有提示板）；`IA_SCREENSHOT_MODE=1` 时两个窗口都豁免，自动化取证与本地录屏不受影响。
3. **知识库缓存**：每条正文的 normalize / 计字 / 标题规范化缓存，标题或别名变化也会重建；启动与 `kb:list` 预热并写 `[kb_cache]` 内存日志。
4. **覆盖留档**：重答时旧答案写入 `supersededAnswers`（最多 1 条），Markdown / TXT / JSON 三种导出都带上。
5. **预算衰减**：追问深度 0/1/≥2 → 100%/50%/30%，质疑面压到 140 字；只改字数行，不重排 prompt。
6. **一键备战**：准备页按 JD + 勾选知识库生成热词与押题；押题写进「本场押题（AI 推测）」知识库并标注推测，不覆盖已有资料；热词可编辑后写入设置。
7. **首句高亮**：提示板首句放大，数字指标与英文专有名词用胶囊底色；代码围栏不切分，其余内容仍走 Markdown。

### 实测

| 项目 | 结果 |
| --- | --- |
| 单测 | 681 / 681 |
| e2e | 20 / 20 |
| 内容保护 | Win32 affinity：开 `0x11`、关 `0x0`、`IA_SCREENSHOT_MODE=1` `0x0` |
| 知识库缓存（热路径） | 12×915 0.68→0.26 ms；300×2000 21.8→6.64 ms；1000×5000 140.3→23.21 ms |
| 缓存内存 | 40 KB / 2.1 MB / 17.6 MB（对应三档） |
| 预算衰减 | 1000→500→300 字、质疑 140 字，单测覆盖边界 |

---

## 1.0.23 · 提示板主题与尺寸、Electron 45、历史评分回看

**2026-10-30**

### 起因

上一轮盘点列出的四项待改进：提示板不跟随主题、折叠/展开尺寸漂移、安全 P1 欠账、发布卫生。

### 根因

- **提示板主题**：提示板是独立窗口，没接主窗口那套 `applyThemeToDom`，主窗口切浅色后它一直是深色。
- **尺寸漂移**：展开时恢复的是启动时注入的「请求尺寸」而不是收起前的实际 bounds；高分屏下两者差 4px，于是每收展一次就缩一点。
- **安全 P1**：F-03 / F-07 / F-15 在本仓库其实已经补过（三窗口统一 `hardenWindow`、IPC 统一 sender 白名单、导入 50MB 上限），但**没有任何回归用例**；真正没做的是 F-09 —— Electron 33 对应 Chromium 130 已 EOL，且仓库无 lockfile。
- **历史评分**：历史详情在源码重建时丢了评分视图，只渲染问答；评分、点评、示范答案、总评都在数据库里却看不到。

### 改动

- `src/renderer/src/lib/theme.ts`（新）—— 抽出 `applyThemeToDom` / `watchSystemTheme`，主窗口与提示板共用一份
- `OverlayApp` —— 首次加载设置与 `settings:changed` 时同步主题
- `src/main/windows.ts` —— 收起成圆环前记录实际 bounds，展开按它恢复
- `HistoryPage` + `components/MockOverview.tsx`（新）—— 恢复整场概览（总分 / 四维 / 总评 / 强项 / 待改进）与逐题评分、点评、示范答案
- Electron `33.4.11 → 45.1.0`，新增 `package-lock.json`
- 新增 `security.spec.ts`（`window.open` / `will-navigate` 两条）与导入体积单测
- `docs/images/*.png` 用修复后的界面重拍；旧安装包归档到 `_recover/dist-archive-2026-10-30/legacy-1.0.20-1.0.21/`

### 实测

| 项目 | 改前 | 改后 |
| --- | --- | --- |
| 提示板主题 | 恒为深色 | 浅色 `rgba(248, 250, 252, 0.72)`、深色 `rgba(11, 16, 32, 0.72)`，随设置实时切换 |
| 收展尺寸 | 624 → 620（每次掉 4px） | 624 → 624 |
| Electron | 33.4.11（Chromium 130，EOL） | 45.1.0（Chromium 156.0.8078.49 / Node 24.22.1） |
| 历史详情 | 只有问答 | 总分 + 四维 + 总评 + 强项/待改进，逐题评分、点评、示范答案 |
| 单测 | 630 | 631（+ 导入体积上限） |
| e2e | 15 条，其中 `收起成圆环再展开` 稳定失败 | 17 条全绿（新增 window.open / will-navigate） |
| 依赖可复现性 | 无 lockfile | `package-lock.json` 锁定全部依赖 |

---

## 1.0.22 · 提示板看不穿、圆角消失

**2026-10-30**

### 起因

1.0.21 装好后用户反馈：「现版本提示栏透明度太低看不见提示栏后面的内容」「提示板倒角没了」，附的截图是一整块深色方板，四周看不到圆角。

### 根因

两个症状是同一个根因：`overlay.html` / `region.html` 在源码重建时被写成了内联 `<style>html,body,#root{background:transparent}</style>`，而 Vite 把样式表 `<link>` 注入在 `<head>` 末尾 —— 同特异度下后者胜出，`body { background: rgb(var(--app-bg)) }` 把整个窗口铺满不透明底色。

- 窗口底色不透明 → 面板 94% 的底色后面什么都透不出来，不透明度滑杆调到 50% 也没用
- 面板圆角外那 6px 留白被同一底色填满 → 18px 圆角在视觉上「消失」

对照原版产物，两个入口页用的是 `<body class="bg-transparent overflow-hidden">`：Tailwind 工具类在 utilities 层，能压过 base 里的 `body` 底色。

另外顺带修一个设计缺陷：不透明度作用在整个面板上（元素级 `opacity`），调低时文字跟着变淡，实际只敢停在 100%。

### 改动

- `src/renderer/overlay.html` / `region.html` —— 去掉内联 `<style>`，恢复原版 `bg-transparent overflow-hidden`（region 另加 `select-none`）
- `src/renderer/src/overlay/OverlayApp.tsx` —— 不透明度改用 CSS 变量 `--overlay-alpha`，只作用于面板底色，文字保持不透明
- `src/renderer/src/styles.css` —— `.overlay-shell` 底色吃 `--overlay-alpha`；去掉 `backdrop-filter: blur(20px)`（20px 模糊会把后面的画面糊成一片，与「看穿」冲突）
- `src/main/store/settings.ts` —— 默认不透明度 0.94 → 0.72
- 版本号 1.0.21 → 1.0.22

### 实测

| 项目 | 修复前 | 修复后 |
| --- | --- | --- |
| body 背景 | `rgb(11, 16, 32)` 不透明 | `rgba(0, 0, 0, 0)` 透明 |
| 面板底色 | 被 body 底色盖死，滑杆无效 | `rgba(11, 16, 32, 0.72)`，随滑杆变化 |
| 元素 opacity | 0.94（文字一起变淡） | 1（文字不透明） |
| 窗口四角像素 | 与面板同色，圆角不可见 | alpha 9/255，18px 圆角可见 |
| 面板中心像素 | —— | alpha 184/255 = 0.72 |
| 单测 | —— | 630 / 630 |
| overlay e2e | —— | 4 通过 / 1 失败：`收起成圆环再展开` 期望 624 实得 620；在 HEAD（未含本版改动）上同样失败，属本机 175% 缩放下的窗口边框取整问题，与本版无关 |

---

## 1.0.21 · 设计系统丢失导致侧边栏与控件走样

**2026-10-30**

### 起因

用户发来截图：「解决该软件前端ui错乱的问题」。截图里侧边栏六个入口全是「图标一行、文字缩进到下一行」，左上角 IA 徽标只剩白字看不见，卡片、输入框、分段控件也都退回浏览器默认样式。

### 根因

不是组件写错，是**构建脚手架重建时把设计系统丢了**。10-29 工作区被清空后源码从会话历史恢复，但 `tailwind.config.js` / `styles.css` 这类「用 shell heredoc 建的、从没经过编辑器」的文件不在恢复范围内，当时按 electron-vite 模板手写补了一份简化版：

- 色板只剩 6 个静态浅色值，`accent` / `app-surface-2` 两个 token 根本不存在（源码引用 40+ 处）
- 组件层只剩重写的近似版 `.card` `.input` `.label` `.btn-*` `.pill`；`.nav-item` `.segmented` `.segmented-item` `.pill-*` `.card-hover` 完全缺失
- 主题变量（`--app-*` + 暗色默认 + `.theme-light` 覆盖）整段没有，设置里的深色/浅色切换形同虚设
- `animate-fade-in` / `animate-pulse-dot` / `drag-region` 一并丢失

`.nav-item` 缺失后，Tailwind Preflight 把 `svg` 设为 `display: block`，按钮默认 `text-align: center`，图标独占一行、文字居中落到第二行——这就是截图里的「错乱」。

### 改动

- `src/renderer/src/styles.css` —— 从会话快照还原原文：主题变量、基础层、组件层（card / card-hover / btn / btn-primary / btn-secondary / btn-ghost / btn-danger / input / label / nav-item / segmented / segmented-item / pill-*）、Markdown、提示板样式；补回 `body.ring-mode` 透明规则
- `tailwind.config.js` —— 色板改回 `rgb(var(--app-*) / <alpha-value>)`，补 `surface-2`、`accent-soft`、圆角刻度（xl 12 / 2xl 16 / 3xl 20）、`fade-in` 与 `pulse-dot` 动画、透明度档位 8/12/15
- 版本号 1.0.20 → 1.0.21

### 实测

| 项目 | 修复前 | 修复后 |
| --- | --- | --- |
| 渲染 CSS 体积 | 32.9 kB | 43.1 kB（原版构建 43.99 kB） |
| 导航项计算样式 | `display: block`，图标与文字上下两行 | `flex` / 高 46px / 图标与文字中线 142↔142、192↔192… |
| IA 徽标背景 | 无（`bg-accent` 不生成） | `rgb(99, 102, 241)` |
| 产物类集合 | 缺 40+ 个组件类与 token 工具类 | 与原版构建逐类比对 338 → 331，差异仅 9 个「当前源码未使用」的旧类 |
| `npm run typecheck` | —— | 0 error |
| `node _qa/unit/run.cjs` | —— | 630 / 630 |
| `run-playwright.cjs navigation` | —— | 3 / 3 |
| 亮色 / 暗色主题 | 暗色主题完全失效 | 两套主题逐页截图核对，全部正常 |

---

## 1.0.20 · 上线前全检的修复

**2026-10-30**

### 起因

用户原话：「做一次上线前全检：代码审查、安全审计、QA测试」，查完接着说「逐个修复」。

三位专家并行审（代码审查 / OWASP + STRIDE 安全审计 / QA 与发布），原始 50 条，去重合并后 36 条：🔴 2 / 🟠 14 / 🟡 13 / 🟢 7，结论是「**当前产物 No-Go**」。完整报告在 `deliverables/gstack/pre-launch-check-v1020-2026-10-30.md`，安全部分单独一份 `security-audit-v1.0.20.md`。

这一版把其中 13 条 P0 全部修掉，另有若干 P1 顺手带上。**没有一条是新功能**，全是补漏。

### 根因

36 条摊开看只有三条线，不是 36 个独立毛病：

1. **安全线：不是「有漏洞」，是「纵深防御缺位」。** 三个窗口都开了 `contextIsolation`，但都没有 `setWindowOpenHandler` 和 `will-navigate` 兜底 —— 渲染层一旦拿到执行权，就能把窗口导航走。权限回调（摄像头/麦克风/屏幕共享）不看请求来源，任何 frame 都能拿到授权。知识库抓取对任意 http(s) 地址无内网限制，实测本地起服务后 `http://127.0.0.1:PORT/internal/secret` 返回 200，302 跳内网也照样跟。**攻击链是现成的**：渲染层执行权 → `settings:patch({apiURLs})` 改端点 → `ai.testConnection` 带着 `Authorization: Bearer <真实密钥>` 发去攻击者地址。当前没有 XSS 入口，所以它是纵深防御问题，但一层防护不能当两层用。

2. **数据线：三个 store 的原子性各写各的。** `database.ts` 早就有 tmp+rename，`settings.ts` 和 `secrets.ts` 都是直接 `writeFileSync` 覆盖 —— 写一半断电就是半个 JSON。更糟的是 `database.ts` 解析失败即静默清空，400ms 后防抖落盘，**用空数据把原文件盖掉**，用户的知识库和会话记录就这么没了，日志里一行都不留。`secrets.ts` 的 `persist()` 每次把内存里的明文整份重新加密，任一次 `isEncryptionAvailable()` 瞬时为 false 就把所有 `enc:` 条目一次性降级成 `raw:` + base64 —— 四条静默销毁路径。

3. **产品线：一处回退。** 模拟面试提交后自动跳到下一题，用户还没看点评就被推走了。这和 1.0.18 明确记下的设计决策（「已评分后停留，等用户点下一题」）正好相反，是改别的东西时顺手带回来的。

### 改动

#### 1. 窗口层：三个窗口统一收口

`src/main/windows.ts` 新增 `hardenWindow(window, { openExternal })`，主窗、悬浮窗、选区窗创建时各调一次：

- `setWindowOpenHandler` 一律 `deny`，主窗例外——走 `shell.openExternal`，且必须过 `isAllowedExternalUrl`
- `will-navigate` 拦掉一切非内部地址
- 内部判定用 `isInternalUrl()`：`new URL()` 解析后逐段比对 origin，**不是 `startsWith`** —— `http://localhost:5173.evil.com` 能过 `startsWith('http://localhost:5173')`

同文件 `setOverlayCollapsed()` 的圆环模式分支原来 `destroy()` 后重建窗口，识别状态既没停也没通知新页面：用户按 `Ctrl+Enter` 收起，界面还写着「正在识别」，8 秒后服务端超时，完全无法归因。改为走 `rebuildOverlayWindow()`。

#### 2. 权限：先证明你是谁

`src/main/index.ts` 的 `configureSession()` 给 `setPermissionRequestHandler` 和 `setDisplayMediaRequestHandler` 都加了 `isTrusted(contents, requestingUrl)`：必须能 `BrowserWindow.fromWebContents()` 反查到自己的窗口，且协议是 `file:` 或 dev origin。屏幕共享那条拿 `WebFrameMain` 时用 `webContents.fromFrame(frame)`（`request.frame.webContents` 这个属性不存在）。

#### 3. SSRF：抓之前先问地址

`src/shared/url.ts` 新增 `isBlockedFetchHost()` / `isLoopbackHost()` / `assertPublicHttpUrl()`，拦 127/8、10/8、172.16-31、192.168/16、169.254/16、100.64-127、≥224、`::1`、fc00::/7、fe80::/10、`::ffff:` 映射，外加 `localhost` / `*.local` / `*.internal`。

`src/main/knowledge/web.ts` 的 `fetchGuarded()` 用 `redirect: 'manual'` **逐跳校验**（最多 5 跳），每一跳都重新做一次 `assertResolvesPublic()` DNS 检查 —— 只查第一次解析挡不住 DNS rebinding。响应体加 `readLimitedText()`，上限 2MB。GitHub README 那条路径补了 6s `AbortController`。

#### 4. CSP：构建期收紧，不是运行期

三个 `index.html` / `overlay.html` / `region.html` 补 `media-src 'self' blob:`、`object-src 'none'`、`base-uri 'none'`、`form-action 'none'`、`frame-src 'none'`，`connect-src` 收窄到 `'self'` + localhost。

`electron.vite.config.ts` 加 `strictCspOnBuild()` 插件（`apply: 'build'`），`transformIndexHtml` 在出包时把 `script-src` 里的 `'unsafe-inline'` 和 `connect-src` 里的 localhost 剥掉 —— dev 模式 HMR 需要它们，生产不需要，靠构建期区分而不是靠人记得改。

#### 5. 导入：先看大小再读

`src/main/knowledge/importer.ts` 加 `MAX_IMPORT_BYTES = 50MB` / `MAX_INFLATE_BYTES = 50MB`。`extractDocument()` 入口 `fs.statSync().size` 一次判断，覆盖下游全部 6 处 `readFileSync`。ZIP 解压用 `zlib.inflateRawSync(raw, { maxOutputLength })` —— 否则 42KB 的 zip 能解出 4GB。

#### 6. 三个 store 的持久化

| 文件 | 改前 | 改后 |
| --- | --- | --- |
| `store/database.ts` | 解析失败静默清空，400ms 后覆盖原文件 | 先备份成 `.corrupt-<ts>`，置 `loadedFromCorrupt`，抑制种子数据落盘 |
| `store/settings.ts` | `writeFileSync` 直接覆盖 | tmp + rename；解析失败同样备份 |
| `store/secrets.ts` | 每次全量重加密，失败即降级成明文 | 三段式：失败项写回原密文 → 未改动项写回原密文 → 只有真正改过的才重加密，加密不可用则拒写并记 `wasLastWriteBlocked()` |

`secrets.ts` 整体重写，加了 `rawCache` / `failedKeys` / `dirtyKeys`，`encrypt()` 不可用时返回 `null` 而不是明文，`decrypt()` 失败返回 `null` 而不是抛。

#### 7. IPC：白名单 + 来源校验

`src/main/ipc.ts`（2149 → 2281 行）：

- `installSenderGuard()` 猴补 `ipcMain.handle` / `ipcMain.on`，所有通道统一校验 `senderId` 属于 `BrowserWindow.getAllWindows()` 之一
- `sanitizeSettingsPatch()` 挡 `dataDir`，`apiURLs` 只允许 loopback 走 http
- `session:update` / `session:updateTurn` 走 `pickWritable()` 白名单（`SESSION_WRITABLE_KEYS` / `TURN_WRITABLE_KEYS`），不再 `Object.assign` 什么都收
- `MAX_TURN_TEXT = 20000` 截断题目与答案
- `asr:pushAudio` 校验 `data instanceof ArrayBuffer || ArrayBuffer.isView(data)`
- `settings:chooseDataDir` 调整顺序：先 `new Database(target)` / `new ScreenshotStore(target)` 建成功，再 `settings.patch({ dataDir })` —— 原来是先写配置后建库，建库失败就留下一个指向空目录的配置

顺带删掉 5 个零调用方的死通道：`ai.stream`、`kb.importPaths`、`asr.forceTrigger`、`overlay.resize`、`overlay.move`。其中 `kb.importPaths` 是「渲染层传任意路径 → 主进程读任意文件」，`overlay.resize/move` 无坐标边界校验。`session.addTurn` 本来也要删，grep 发现 `_qa/e2e/` 三个 fixture 在用它，保留并补了类型校验。

#### 8. 产品回退

`src/renderer/src/pages/MockPage.tsx`：`if (next >= 0) setActiveIndex(next)` 换成 `showToast('已评分，可查看点评后点「下一题」')`。

`src/renderer/src/components/Markdown.tsx`：`<a>` 补 `onAuxClick`（中键）和 `onDragStart` 阻止拖拽 —— 只拦 `onClick` 的话，中键和拖出去都能绕过。

#### 9. 发布工程

三条都是「产物和代码对不上」这一类：

- **图标从来没进过 exe。** `scripts/pack-win.js` 为了绕开 winCodeSign 解压失败，固定传了 `-c.win.signAndEditExecutable=false` —— 代价是 rcedit 不跑，图标和版本信息都不写进 PE 头，任务栏里显示的是 Electron 默认图标。这次补 `build/icon.ico`（`scripts/make-icon.py` 生成，7 个尺寸 16–256），再把打包脚本改成**先试带图标、失败才降级**，降级时打醒目警告。同时把 winCodeSign 缓存手工补齐 —— 7z 只跳过 darwin 的两个符号链接，rcedit 本来就在包里。
- **`npm run dist` 其实一直跑不起来。** 脚本用 `spawnSync('npx.cmd', ...)`，但这台机器上只有 unix 风格的 `npx`，`npx.cmd` 不存在 → ENOENT → `status` 为 `null` → 被 `?? 1` 变成退出码 1，而且一行 builder 输出都没有。表现是「1 秒就失败」。改成 `process.execPath + require.resolve('electron-builder/cli.js')`，跨平台且不吃 PATH。
- **使用说明落后 18 个版本，热键还是错的。** `dist/使用说明.txt` 停在 v1.0.2，里面写的 `Ctrl+← / ↓ / →` 在代码里根本不存在，真实默认值是 `Alt+Shift+M / S / X`；跟着文档按会完全没反应。另外「资料库」早改名「知识库」，1.0.18 的模拟面试、12 种题型、导出功能都没写。现在主副本放 `docs/使用说明.txt`，`{{VERSION}}` / `{{BUILD_DATE}}` 由打包脚本渲染 —— 版本号不可能再和 `package.json` 脱节。
- **`check-icon.js` 的注释在骗人。** 开头写「判据两条：PE 头里有 ICON 资源目录；版本号一致」，实际只查了版本号。补上真正的 PE 资源目录遍历（RVA → 段表 → 文件偏移 → 三层资源树），现在能报出 `RT_GROUP_ICON 1 组 / RT_ICON 7 张`，并用退出码区分完整产物与降级产物。

### 实测

| 项 | 改前 | 改后 |
| --- | --- | --- |
| 单元测试 | 605 / 605 | **630 / 630**（+25 条 SSRF 用例） |
| e2e | 155 / 155 | **149 / 149**（main 25 + filler-guard 34 + mock 63 + export 27，逐项对得上） |
| `npm run typecheck` | 0 error | 0 error |
| `npm run build` | 通过 | 通过 |
| `window.open` 探针 | 返回 `returned-window-proxy`，新增 1 个 webContents | 返回 `returned-null`，**新增 0 个** |
| 生产 CSP | `script-src 'self' 'unsafe-inline'` | `script-src 'self';` / `connect-src 'self';` |
| SSRF PoC（`http://127.0.0.1:PORT/internal/secret`） | 200，302 跳内网也跟 | 拒绝 |
| `ipc.ts` | 2149 行 | 2281 行（+132，全是守卫与白名单） |
| 打包产物 | 1 个（安装版），落后源码 58 个文件 | **2 个**：安装版 92.1MB + 免安装版 91.9MB，与源码同步 |
| exe 图标 / 版本信息 | 无（Electron 默认图标） | `RT_GROUP_ICON 1 组 / RT_ICON 7 张`，版本 1.0.20 |
| 打包冒烟 | ❌ 跑不了（`dist/win-unpacked` 不存在） | ✅ 通过：主页面已加载（面试助手）+ diag.log 已写 |
| 使用说明 | v1.0.2，热键是错的 | v1.0.20，热键 `Alt+Shift+M/S/X` 与代码一致 |

关于 e2e 155 → 149：155 是把 `utterance-merge`（6）和 `session-replay`（4 轮）也算进去的口径，149 是 README 一直用的四项口径，两套都能对上，不是测试丢了。

**两处留档更正**（同一类错误，都是「先怪代码，其实是环境」）：

1. 全检报告里我把 Playwright 的 3 个失败归因为「工具链注入了 `ELECTRON_RUN_AS_NODE`」，这是错的。质量门神复跑证明真因是**上一轮残留的 Electron 进程占着单实例锁** —— `Stop-Process` 清掉 5 个僵尸进程后，同一套用例 6.3 秒内 3/3 通过。如果是环境变量注入，清进程不可能变绿。
2. 这次修完代码重新出包，打包冒烟连挂两次，报「进程存活但无可见窗口」。我一度怀疑是新打的包有问题。查下来是冒烟脚本自己坏了，两层原因叠加：①从 Git Bash 起脚本时 `SystemRoot` / `ComSpec` / `PATH` 根本不在 `os.environ` 里，过滤完子进程没有系统根目录；②它把「首次启动会写 `settings.json`」当必要条件，而 `SettingsStore.load()` 在文件缺失时只回默认值、不落盘 —— 这一条永远为假，脚本从来就不可能通过（以前 `dist/win-unpacked` 不存在，连跑都跑不起来，所以没人发现）。最终用 CDP 拿到决定性证据：同一份产物 `visibilityState=visible`、DOM 渲染 7000+ 字符、视口 1180×800，产物是好的。冒烟已改为按「主页面加载了 `index.html` + `diag.log` 写出」判定，不再用 OS 窗口枚举。

两条都保留在文档里，没有删。

---

## 1.0.19 · AI 应用岗的题型缺口与追问重复

**2026-10-25**

### 起因

用户给了一场真实会话的导出：`AI 应用开发工程师（公开课方向）· 10/25 20:01`，8 题、3 分 09 秒。四道题各踩一个坑，另外在回放时又挖出第五个。

### 1. AI 大模型题被判成 general

| 题 | 题型 | 字数 | 预算 |
| --- | --- | --- | --- |
| 什么是大语言模型？它和传统 NLP 有什么本质区别 | `general` | 161 → **104** | 140 |
| 主流闭源和开源大模型有哪些？分别举例 | `general` | 217 → **117** | 140 |

`TECHNICAL` 词表里有 `机器学习 / 深度学习 / 神经网络 / Transformer / 微调`，却没有 `大语言模型 / 大模型 / LLM / NLP / 预训练 / LoRA / token / embedding / 幻觉`——投 AI 应用岗时这些正是主战场。

→ 补一组 AI 应用词，**仍然不收「模型」本身**（太泛，「你这个模型怎么评估」和「团队协作模型」都会命中）。

### 2. 连着两次「还有吗」，答了同一件事

Q4 和 Q5 都是「还有吗？」，Q5 又把 Q4 讲过的批处理脚本讲了一遍，只换了叙述顺序。两段答案的 Dice 相似度 **0.572**。

根因不是模型笨：两轮的锚点（`anchorQuestion`）都指向 Q3「你都做过什么项目？」，提示词看起来一模一样，模型只被告知「接着上一题」，完全不知道上一轮追问已经补过什么。

→ 两层修：

1. 追问时把**上一段答案的开头**（约 40 字）拼进 `extraRules`，明说「这部分不要再讲」；上一题本身也是追问时，再加一句「上一轮补过的全部作废，必须换角度」。
2. 输出侧兜底：与上一题答案相似度 ≥ **0.45** 就带强指令重生成一次，取「更像上一题」之外的那份。只在追问时生效——面试官复述同一题本来就要内容相近，不能拦。

实测这条兜底**一次都没触发**（22 项回放里 `[continuation_retry]` 计数为 0），提示词那一层就够了。

### 3. 公司了解题：被砍掉 61%，还在编

「你对我们公司有什么了解？」落到 `general`（140 字），模型写了 224 字被按句截到 **87**。更糟的是调研摘要是空壳，模型只好自己补「团队方向偏工程落地，不是只停留在模型本身」——没有任何依据。

→ 新增 `company` 题型（200 字 / 550 tokens），三段式：**我了解到的 → 为什么在意 → 我能补什么**；硬规则是「没资料就明说『我查到的公开信息不多』，然后从 JD 推方向，绝不允许编产品名、客户、融资、团队规模」。

判定放在 `project` 之后、`behavioral` 之前；`technical` 仍在它前面，「你们公司用什么技术栈」照样归技术题。

### 4. 空壳调研摘要还在「面试背景」里

导出里的背景段仍然带着「资料未提及具体公司信息，无法完成摘要。」。1.0.12 的拦截只加在 `ai:researchCompany` 的**出口**，挡不住草稿里已经存下的旧值——它会跟着每一场新会话进提示词。

→ 抽 `shared/research.ts` 的 `isNoInfoResearchSummary()`，在 `buildInterviewContext()` 这个**入口**再拦一次；两处共用同一个正则。顺带把 `buildInterviewContext` 从 renderer 挪进 `shared/`（单测的 esbuild 解析不到 `@shared` 别名，挪过来才能覆盖）。

### 5. 回放时才发现的：两问句被截掉第二问

Q7 问「闭源和开源分别举例」。模型先答闭源（113 字）再答开源（约 90 字），113/180 = **63%** 刚好越过 `trimToCharBudget` 的「不足六成才按分句补」阈值，于是开源那半整段被丢掉——**题目问了两边，答案只答一边**。

→ 阈值 0.6 → **0.75**：剩余预算够 67 字时，会按分句把「开源这边…」补进来。补的是完整分句，末尾补句号，不会出现半句。

这条也说明：字数达标 ≠ 答全。回放脚本因此加了一条**内容断言**（`/闭源/ && /开源/`），不再只看字数。

### 八题回放（真实模型，4 次运行取最后一轮）

| 题 | 题型 | 改前 | 改后 |
| --- | --- | --- | --- |
| 1 你好，请做一下自我介绍 | intro | 515 | 550 |
| 2 你对我们公司有什么了解 | **company** | 87（且编造） | **185**（明说「公开信息不多」） |
| 3 你都做过什么项目 | project | 572 | 852 |
| 4 还有吗 | project | 327 | 408 |
| 5 还有吗（第二次） | project | 398（与 Q4 相似度 0.572） | **870（相似度 < 0.45，换了角度）** |
| 6 什么是大语言模型 | **technical** | 104 | **164** |
| 7 主流闭源/开源模型 | **technical** | 117（只答闭源） | **142（两边都答）** |
| 8 什么是模型的微调 | technical | 177 | 177 |

### 顺手修的一个测试设施坑

e2e 脚本里写错一行（两条语句粘在一起）时，Electron 主进程抛 `SyntaxError` 会**弹错误框并一直挂着**，外层看到的是「跑了十分钟没有任何输出」，完全想不到是脚本自己写错了。`run.cjs` 现在会先用 `vm.Script` 解析一遍入口文件，错了立刻退出并指出行号。

另外：`session.list()[0].activeKBIds` 可能指向早就删掉的库，注入时被静默跳过，表现为「一个库都没进 prompt」而日志里只有 prompt 字数偏小。回放脚本改成先取现存库的 id 集合再取交集——第一版就是这么白跑一轮的。

### 验证

单测 **604**、`session-replay-2` **22**（真实模型）、`filler-guard` **34**、`main.js` **25**、`mock-main` **63**、IPC **70** 通道、Playwright **16** 条，全绿；打包冒烟通过。

---

## 1.0.18 · 模拟面试与面试打分

**2026-10-23**

### 起因

> 能否加一个模拟面试功能，面试打分功能

### 关键发现：不是从零做，是把空壳接通

从 Swift 版移植时**数据模型和提示词都留下了，但从未被调用**：

| 遗留物 | 实际状态 |
| --- | --- |
| `InterviewSessionKind = 'formal' \| 'mock'` | 只有入参和两处标签在用，从没创建过 mock 会话 |
| `overallScore` / `summaryFeedback` / `strengthsText` / `improvementsText` | 建会话时写 0 和空串，之后再没人碰 |
| `turn.score` / `feedback` / `suggestedAnswer` / `category` | 同样只写默认值，历史页和导出都没读过 |
| `buildMockQuestionSystemPrompt` / `buildMockFeedbackSystemPrompt` | 定义在 `prompts.ts`，全项目零调用，纯死代码 |

所以这一版是**接线 + 补质量**，不是设计新结构。

### 会话模型

一场模拟面试 = 一条 `kind='mock'` 会话，每题 = 一轮 turn：出题时写 `question`，作答时写 `answer`，评分写 `score / feedback / suggestedAnswer / dimensions`，总评写会话的四个字段。

**为什么不把题目放渲染进程内存**：切页面、重启就丢，而模拟面试恰恰是「答到一半被打断」概率最高的场景。落库之后「答到第几题」变成 `turns` 上的纯函数（`nextUnansweredIndex`），主窗口、历史页、重启恢复看的是同一份数据。

### 打分：四维各 25 分

`content` 内容完整 / `structure` 结构清晰 / `specificity` 具体可信 / `fit` 岗位匹配，加起来正好 100，不需要加权换算。

一个 72 分没法告诉你下一步练什么；四维能直接看出是「答到了但太散」还是「结构清楚但全是形容词」。

**分项缺失时 `dimensions: null`，不按总分均摊造四个数**——均摊出来的「结构 18 分」看着像真的，实际是把一个数复制了四遍。

### 两条「失败也要正确」的路径

1. **出题失败不留半截会话**：`mock:start` 先出题成功，再建会话、再落题目。反过来一次失败会留下一条 0 道题的模拟面试，既不能继续又占住「进行中」。
2. **评分失败不丢答案**：`mock:evaluate` 先把答案写进 turn 再调模型，失败返回 `{ ok: false, savedAnswer: true }`，界面提示「答案已保存」并允许原地重评。

### 顺带修掉的隔离问题

`selectActiveSession` 原来只看「未结束」。模拟面试一开，提示板就会把它挂成当前会话——面试官刚出的模拟题一到，AI 立刻替你答出来，而模拟面试的全部意义就是自己答；「面试准备」页也会变成「结束面试」。加 `kind` 参数，默认 `'formal'`。

### 新增文件

| 文件 | 作用 |
| --- | --- |
| `src/shared/mock.ts` | 四维类型 + 脏 JSON 解析 + 清洗 + 档位 + 进度统计（纯函数） |
| `src/renderer/src/pages/MockPage.tsx` | 配置 / 答题 / 报告三态 |
| `src/renderer/src/components/ScoreViews.tsx` | 分数徽标、四维条形、分项聚合，三处复用 |
| `src/renderer/src/lib/context.ts` | `buildInterviewContext`，从 SetupPage 抽出来给两页共用 |
| `_qa/e2e/mock-main.js` | 63 项，纯本地 stub 跑全流程 |
| `_qa/e2e/mock-real-main.js` | 19 项，真实模型体检（要 `IA_ALLOW_REAL_API=1`） |
| `_qa/e2e/playwright/mock.spec.ts` | 2 条真 UI 用例 |

### 实测

出题质量：5 道题全部按 JD 走（Redis / MySQL / 消息队列），暖场在前、无重复、最长 36 字。

评分分辨力：

| | 总分 | 内容 | 结构 | 具体 | 匹配 |
| --- | --- | --- | --- | --- | --- |
| 敷衍答案（「我做过一些项目，主要就是写代码…感觉还行吧」） | **28** | 8 | 8 | 6 | 6 |
| 具体答案（含 1.2s→400ms、超时率 3%→0.2%） | **82** | 20 | 22 | 24 | 16 |

**踩过的坑**：第一次跑真实体检，好答案只有 68 分。我以为是评分偏严，加了反向校准。第二次变 58 分，才发现真因是**出题随机**——那一轮 Q2 问「Redis 在交易系统里承担什么角色」，而写死的「好答案」讲的是库存链路优化，**它确实答偏了**。改成先固定前两题再评分，校准后 68 → 82。

### 被测试纠正的 UI 决策

最初提交答案后自动跳下一题。Playwright 第一次跑就挂了：分数回来的同一帧页面就翻页，用户看不到点评和示范答案——而那正是这个功能唯一的价值。改成停在原地，用户点「下一题」。

### 验证

单测 **566**、`mock-main` **63**、`mock-real-main` **19**、`filler-guard` **34**、`main.js` **25**、IPC **70** 通道、Playwright **16** 条，全绿；打包冒烟通过。

---

## 1.0.17 · 带应答前缀的追问

**2026-10-23**

### 起因

> 追问时 还有吗、好的继续等不回答这个问题优化了吗

「还有吗？」1.0.15 已修；**「好的，继续」当时没覆盖**。

### 根因

两层叠加：

1. `isContinuationQuestion()` 的 `CONTINUATION` 是**锚定整句**的（`^(…)$`），而「好的，继续」整串既不等于「继续」，也不等于「好的」。
2. 语音分类器会把它切成 `好的` + `继续` 两个 `CONFIRM_PARTS` 片段 → 判成 `confirm` → 答「好的，我们继续。」。

### 改动

**剥应答前缀再判核心词**（`src/shared/promptTypes.ts`）：

```ts
const CONTINUATION_LEAD = /^(好的|好|嗯+|哦+|噢+|行|可以|没问题|ok|okay|对的|对|是的|是|那|那么|你|您|咱|我们|我)+/i
const CONTINUATION_TAIL = /(吧|啊|呀|哈|嘛)$/
```

长度上限 8 → **10**。刻意**不收「呢」**——「然后呢」里的呢是词的一部分，剥掉只剩「然后」。

**追问的追问会丢话题**：`previousText` 取 `recentTurns.at(-1)`，可「还有吗」→「好的继续」时上一条本身就是追问，继承到 `confirm` 就退化成 `general`。新增 `anchorQuestion`——往回找**最近一个不是追问**的问题，供题型继承、知识库匹配、提示词三处统一使用（`src/main/ipc.ts`）。

### 实测（真实模型 6 次调用，22 秒）

| 题 | 题型 | 字数 | 耗时 | 改前 |
| --- | --- | --- | --- | --- |
| 你好，请做一下自我介绍 | intro | 195–212 | — | 189 字停在「用 SOS2」 |
| 重新做一下自我介绍 | intro | 198–253 | — | 500 字 |
| 做一下自我介绍 | intro | 247–285 | — | 100 字「补充一点」 |
| 你都做了什么项目？ | project | 534–770 | — | 100 字只讲一个 |
| 还有吗？ | project | 348 | 2453ms | 20 字「还有一点。」 |
| **好的，继续** | **project** | **328** | **2528ms** | 判成 confirm |

六轮全部落库，无半句。第六题开头：「工单分类那个项目我再补一个当时没想到的坑，就是线上数据跟训练集分布对不上。」

### 验证

单测 **491**（新增 7 条带前缀正例 + 4 条反例 + 1 条继承断言）、`filler-guard` **34**、`main.js` **25**、IPC **67** 通道、Playwright **14** 条（42.7s），全绿。

---

## 1.0.16 · 语音链路白等 1.2 秒

**2026-10-23**

### 起因

> 为什么现在2秒多才会出答案

### 先量再改

给 ask 链路加分段计时 `[timing] type=… prep=… prompt=… first=… total=…`，用用户真实知识库（16k 字、勾 1 库）实测：

| 题 | prep | prompt | first | total |
| --- | --- | --- | --- | --- |
| 自我介绍 | 4ms | 7141 | 972ms | 2499ms |
| 做了什么项目 | 1ms | 8377 | 336ms | 3030ms |
| 缓存雪崩 | 1ms | 6922 | 465ms | 1779ms |
| 有什么爱好 | 0ms | 7333 | 673ms | 1401ms |

**建提示词 0–4ms，首字 336–972ms，整段 1.4–3.0s。** 所以不是模型慢，也不是拼提示词慢。

真凶在真实 `diag.log` 里：

```
16:49:47.085 收到转写「请介绍一下你自己。」
16:49:48.290 碎片聚合(静默到期) → 提问      ← 白等 1205ms
```

5 个问题里 3 个卡在 `FRAGMENT_MERGE_MS=1200` 的固定等待上。因为 `isImmediateQuestion` 要求「问号 + ≥10 字」：

- 「你都做过什么项目？」8 字 → 差 2 字，等；
- 「请介绍一下你自己。」句号结尾 → 直接不算。

### 改动（`src/shared/utterances.ts`）

- `IMMEDIATE_QUESTION_MIN` 10 → **6**；
- 句号结尾 + 含请求/疑问骨架（`ASK_SHAPE`：请 / 介绍 / 说说 / 什么 / 怎么 / 吗…）→ 立即提问。
  陈述句（「我觉得这个方案可以。」）仍然等合并，逗号结尾也仍然等。

预期语音链路省掉约 1.2 秒，首字从 ~1.8s 降到 ~0.6s。

### 顺带修掉的过期断言

`filler-guard-main.js` 有 3 条断言从 1.0.12 起就一直红着——那轮改了「intro 重复不降级」，这个文件没跟着改，而后几轮没跑它。改成「重复自我介绍要求完整重讲 + 900 tokens + `SELF-INTRODUCTION` 分支」，另加一组「技术题重复仍然 200 tokens + duplicate 分支」。30 → **34** 项。

---

## 1.0.15 · 「还有吗？」不再答「还有一点。」

**2026-10-20**

### 起因

> 第五题追问的还有吗 @截图 回答不行

### 根因

`还有吗` 在 `CONFIRM_PARTS` 里（历史遗留），判成 confirm：20 字预算 + 「应答一句，不引新话题」，于是输出三个字。这类句子**自己不含话题**，单独判题型必然错。

### 改动

- `isContinuationQuestion()`：锚定整句、≤8 字，认「还有吗 / 还有呢 / 继续 / 然后呢 / 展开说说 / 举个例子 / 具体说说 / 再多说点…」
- `resolveQuestionType({ previousText })` 继承上一题题型；`greeting / confirm / duplicate / screenshot` 不参与继承（没有下文可接），退 `general`
- 加一条 `extraRules`：接着往下补、别重复、别用「还有一点」开头

### 实测（五题回放）

第 5 题题型 `project`、**218 字**、开头「还有一个是课程里的检索增强问答…」；四道前置题也全过。单测 460 → **475**。

---

## 1.0.14 · 说了两个项目只讲一个

**2026-10-20**

### 起因

再读同一份真实会话导出（`agent开发 · 10 20 16 49.md`），机械缺陷之外还有个结构问题：第 4 题开头「我独立做过两个开源项目。第一个是…」，讲完 TideShift 就停了——**开了个数，没交付**。这比只说一个更糟：面试官会等着第二个。

### 改动

两处 `LENGTH_INSTRUCTIONS`（`src/shared/promptTypes.ts`）：

- `project`：「never open with a count you do not deliver」
- `intro`：「Do not open a list you cannot finish — one piece of evidence told fully beats two announced and abandoned」

### 实测

| 题 | 字数 | 结构 |
| --- | --- | --- |
| 自我介绍 ×3 | 195 / 253 / 274 | 全部完整句，第三次仍是完整版（没降级） |
| 你都做了什么项目 | **602** | 两个项目分开说：第一个讲问题/角色/方案/最难的点/结果（200+ 条评测集、七成→九成、十几秒→三秒）；第二个讲调度器、时序依赖改回调、漏跑清零；末尾「如果重做…」 |

602 字没到 1000 预算，但**五个 beat 一个不缺**，比凑字数有价值。

---

## 1.0.13 · 悬浮窗长答案不跟尾

**2026-10-20**

### 起因

用户截图：`还有吗？` 只剩题头，正文全在视口外，问「最新消息为什么不会给上一条顶上去」。

### 根因

不是没滚动，是**滚得不够**。原策略是新题把题头顶到视口顶部，答案向下生长，并明确取消了「每个 token 滚到底」（那会把刚开头的内容顶出屏幕）。但漏了一种情况：**答案本身比面板高**——题头顶在顶部，长过一屏之后新字全在下面，用户看到的永远是前几句。

### 改动（`src/renderer/src/overlay/OverlayApp.tsx`）

分两段（`followTailRef`）：

- 整块装得下一屏 → 不动，从头读；
- 装不下 → `scrollTop += liveBottom - boxBottom`，跟着新字走。

用户滚轮向上 → 关掉跟随（`onWheel` 里只有 `deltaY > 0` 才恢复），换新题再打开。

### 顺带补的题型缺口

新写的滚动用例问「讲一下你的项目」，结果 `PROJECT` 只收「讲讲」，`讲一下` 判成 general（140 字），内容太短、装得下一屏，用例的前提断言直接挂了。正则补 `讲(一下|一讲)` / `说(一下|一说)` / `聊(一下|一聊)`。

### 验证

新增 Playwright 用例「答案长过一屏：跟着尾巴滚」（600 字流式回答 + 240px 面板）。Playwright 13 → **14**；单测 458 → **460**。

---

## 1.0.12 · 真实会话导出暴露的四个缺陷

**2026-10-20**

### 起因

用户给了一份真实 4 题会话的导出（`Desktop/agent开发 · 10 20 16 49-20261020-1651.md`）。四道题各踩一个坑。

### 1. 半句落库

第 1 题答案停在「……用 SOS2」。`trimToCharBudget` 管不到——189 字 < intro 350 预算，压根没触发截断。

真凶是流被上游掐断时 `consumeSSE` 读到 `done` 就正常结束，不报错。

→ 新增 `tidyAnswerTail()`：没落在句末标点上就切回最后一个停顿点再补句号，**优先切逗号而不是上一个句号**（切到句号会把刚讲的具体细节整段丢掉）。

→ 被下一次提问 abort 的请求不再落库（`[answer_aborted]`），渲染层收到 `aborted: true` 静默收摊、不弹 toast。

### 2. 重复提问把自我介绍降级成「补充一点」

连问三次，第三次被判 duplicate，答成「补充一点，Trinity 里我用了 LangGraph……」100 字两句。

→ 新增 `resolveQuestionType()`：`intro` / `project` 被重复问**不降级**，改要求「完整重讲一遍、换个切入顺序」。

### 3. 项目题只给 100 字

「你都做了什么项目？」判成 general。`PROJECT` 原表只有「做过」，用户说的是「做**了**」。

→ 正则补 `做(过|了).{0,6}项目` 和 `(哪些|什么|啥|几个)项目`；项目提示词补「复数问法覆盖两个项目时各 ≥400 字，且不许用『另一个就不细说了』收尾」。实测 100 → 770 字。

### 4. 寒暄吞掉正题（回放时才暴露）

「你好，请做一下自我介绍。」被判 social（`GREETING` 只锚定开头），加上「一句不超过 20 字」，答案成了「你好，我这边准备好了，可以开始。」——开场题直接废掉。

→ `classifyUtterance` 改为：剥掉问候前缀后还剩 ≥6 个有效字，就按普通问题走（`GREETING_TAIL_MIN`）。

### 顺带

- intro 提示词加了字数下限：<200 字说明漏了一个 beat（通常是证据），不许停在那。
- 公司调研的空壳摘要（「资料未提及具体公司信息，无法完成摘要。」）不再写进输入框——它会被拼进「面试背景」进系统提示词，等于告诉模型「这家公司没资料」，比留空更糟。

### 验证

单测 439 → **458**（+19）；新增 `_qa/e2e/session-replay-main.js` 做回归。回放四题：题型全对、结尾全完整、落库 4/4、字数 212 / 198 / 247 / 770。

---

## 1.0.11 · Playwright 真 UI E2E

**2026-10-20**

### 起因

用户提交《落地 InterviewAssistant 的自动化 E2E 与全链路实测方案》，要求三层测试。

### 交付物

| 文件 | 作用 |
| --- | --- |
| `playwright.config.ts` | testDir `_qa/e2e/playwright`，workers=1，timeout 120s |
| `helpers/stub-ai-server.ts` | 127.0.0.1 上的 OpenAI 兼容 SSE Stub |
| `helpers/harness.ts` | 隔离 userData、干净 env、按 URL 取窗口、Hook desktopCapturer、音频 Mock |
| `navigation.spec.ts` / `session-flow.spec.ts` / `overlay.spec.ts` | 共 13 条 |
| `_qa/e2e/run-playwright.cjs` | 清 env、查构建产物、锁死 `IA_ALLOW_REAL_API=0` |
| `MANUAL_TEST.md` | 防录屏 / 不抢焦点 / 真实系统音频 / 高 DPI 截图，逐条写清「为什么自动化测不了」 |

### 四个关键设计决策

1. **AI 拦截不能靠 `page.route`**：AI 调用在主进程（Node fetch），Playwright 拦不到。改法是把 `apiURLs.ollama` 指到本地 Stub——协议完全一样，走同一段生产代码。
2. **用 `ollama` provider 而不是 deepseek**：`requiresKey: false`，绕开 safeStorage。测试进程没有主密钥，配 Key 只会换来「未读取到 API Key」。
3. **截图 Hook 是真的 hook**：`electronApp.evaluate` 里覆盖 `desktopCapturer.getSources`。因为 `capture.ts` 编译成 CJS 后是 `electron_1.desktopCapturer.getSources(...)`，调用时才取属性，所以覆盖属性生效，**生产代码一行没改**。
4. **音频 Mock 用 WebAudio 现场合成**静音轨，不往仓库塞二进制；必须有 `getAudioTracks().length === 1`，否则「系统音频」分支直接抛「没有捕获到音频信号」。

### 踩到并解决的坑

- **点击卡在 `visible, enabled and stable` 30 秒**：窗口未显示/未获焦点时 Chromium 停掉 rAF，而 Playwright 的稳定性检查靠连续两帧 rAF。夹具里显式 `show()+focus()`，并等「连续 3 帧尺寸不变」。
- **`firstWindow()` 可能先返回悬浮窗**：启动顺序是 `createMainWindow()` 紧跟 `showOverlay()`，两个窗口首帧谁先出来不确定。一律按 URL 认窗口。
- **Windows 给无边框窗口加了最小跟踪尺寸**：设置写 620、创建后 `getBounds()` 报 624，但后续 `setBounds` 又允许 620。基准一律现场量，不写死数字。
- **展开测试原本测不出东西**：拿默认值 620 去比，「回到 rememberedSize」和「回到 OVERLAY_EXPANDED」两种实现都能过。改成先拖到非默认尺寸再收起/展开。
- **`run-playwright.cjs` 把 `-g "中文用例名"` 当成文件名**，拼成 `中文.spec.ts` → No tests found。规则改为只有纯 ASCII 单词才补 `.spec.ts`。

### 验证

`npm run test:e2e` **13 passed**；老 e2e **25**、单测 **439**、IPC **67** 全部仍绿。全程无外部请求（Stub 记账 + 渲染进程 route 拦截双重校验）。

---

## 1.0.10 · 技术题预算 150 → 180

**2026-10-20**

### 起因

> 技术题增加

### 先量数据

**技术题自然长度分布（60 次，未截断前）**：中位数 146.5 / 均值 146.9 / 区间 80–225。上限 150 砍 40%、170 砍 23%、180 砍 12%、190 砍 7%。

模型是**照着上限写**的（中位数贴着 150），所以改数字会连目标一起抬。

### 改了三处

1. `QUESTION_BUDGETS.technical`：`{ maxChars: 180, minTokens: 450 }`（原 150/400）
2. `LENGTH_INSTRUCTIONS.technical`：`≤180`，并加 `Aim for 160-170, never past 180`——把目标和硬线拉开 20 字，这是全表唯一一次「目标 ≠ 上限」
3. **基数 bug**：命中知识库时 `hard cap` 原来按 `budgetWithKbMatch(0, 条目字数)` 算，技术题条目 47 字 → hard cap 只有 **107**，比题型自己的 180 还紧，等于刚放宽又被掐回去。改成以题型预算为基数 `Math.max`

### 二十轮复测（同脚本同知识库）

| 题目 | 旧均字数 | 新均字数 | 旧截断 | 新截断 |
| --- | --- | --- | --- | --- |
| 自我介绍 | 189 | 193 | 0/20 | 0/20 |
| const | 138 | 151 | 4/20 | 3/20 |
| 死锁 | 118 | **149** | 13/20 | **7/20** |
| 缓存雪崩 | 119 | **148** | 7/20 | 5/20 |
| 那它有什么缺点 | 158 | 164 | 3/20 | 6/20 |
| 爱好 | 112 | 112 | 4/20 | 0/20 |
| **合计** | | | **31/120 (26%)** | **21/120 (17.5%)** |

技术题 +26% 长度，截断率降三分之一。没到理论 12% 是因为目标跟着上移。命中判定仍 120/120、误命中 0。

「缺点」截断反升是连带效应：上一题（雪崩）变长，追问也跟着长，behavioral 预算没动。

---

## 1.0.9 · 联网搜索只接公司调研

**2026-10-20**

### 结论先定：答题链路不做联网

用真实数据（77 场 / 302 问答 / 去重 254 问）验证：按「公司/行业/时效」筛出 16 条（6.3%），逐条看下来真正需要联网的只有 1–3 条（≈1%），其中「你对我们公司有什么了解吗」已被「公司调研」覆盖。

加搜索的代价：首字延迟 697ms（区间 367–1126ms）→ 1.1–2s；搜索结果不可核验；多一个 Key 和账单。

### 选型：DeepSeek Search

- `POST https://api.deepseek.com/v1/tools/search`，Bearer 认证，**复用模型那把 Key**
- 单价 $0.75/千次（≈¥5.4），博查 ¥36/千次、Tavily ≈¥57/千次——便宜一个量级
- 返回 `summary` 600–800 字，官方标注「intended to be read by a model」，正好是 RAG 粒度
- `rerank_score ≥ 1.5` 算高质量，`authority ≥ 3` 算权威，用它做过滤
- 只有 HTTP 200 且有结果才计费；QPS 100

### 实现

- `src/main/search/index.ts`：`searchWeb()` / `formatSearchMaterial()`，`MIN_SCORE=1.2`
- `ai:researchCompany` 一个输入框两种走法：`http(s)` 开头 → 抓官网；其它 → 联网检索
- Key 取法：`search-api-key-<provider>` 优先，没有就复用 `api-key-deepseek`
- 检索模式要求每条事实标年份，没写时间的标「时间未知」，矛盾时以更新的为准
- 设置页新增「联网搜索」一节，明确写「只用于公司调研，答题时不联网」

### 坑

- `SearchProvider` 类型必须放 `shared/types.ts`，不能放 `main/search`——否则 shared 反向依赖 main
- 老配置文件靠 `{ ...defaults, ...parsed }` 自动补新字段，不用写迁移
- 搜索失败必须**抛异常**不能返回空数组：空数组会被上层当成「这家公司网上没信息」

### 验证

单测 427 → **439**（+12）；e2e 23 → **25**（+2：空入参、搜索关闭时的可读错误，两条都不出网）。

---

## 1.0.8 · 别名系统 + 上下文合并

**2026-10-20**

### 别名系统

- `KnowledgeEntry.aliases?: string[]`，老数据靠 `?? []` 容错，不写迁移脚本
- `findKbMatch` 里把「标题 + 别名」放进同一个 `candidates` 池，**不跑第二遍**——跑第二遍的病是：刚过 0.75 的错误标题会抢在 1.0 的别名前面返回
- `normalizeAliases()` 放 shared：去重、剥空、封顶 `KB_ALIAS_MAX=8`（别名是匹配耗时的乘法因子）
- `via` 加 `'alias'`，诊断日志能看出「标题没起作用，全靠别名」
- UI：编辑区「其他叫法」输入框（逗号分隔）+ 列表「+N 叫法」徽标 + 搜索也搜别名

### 上下文合并

- `isFollowUpQuestion()`：≤12 字 + 含指代词（它/这个/那个/该方案/上面/刚才），再排除场景词（项目/经历/工作/实习/公司/团队/岗位/简历/面试官/自我介绍）
- `buildMatchQuery()`：拼上一题的**问题**（不拼答案）
- 拼出来的串**只喂 findKbMatch**，userPrompt 仍是原问题；日志加 `ctx=yes`

### 关键坑：`updateEntry` 的 patch 是白名单式逐个 if 赋值

加一个字段要同时改**四处**：`database.ts`（签名 + 赋值）、`ipc.ts`（patch 类型）、`preload/index.ts`（patch 类型）、`KnowledgePage.tsx`（patch 类型）。漏一处就静默失效——字段传过去被丢掉，零报错。e2e 专门加了 4 条断言盯这个。

### 最终数据（60 问法 × 100 条语料）

改前 29/60（4 误命中）→ 1.0.8 48/60 → +别名 51 → +上下文 52 → 都上 **55/60（92%）**，零误命中。延迟 1.22 → 1.26 ms。

---

## 1.0.7 · 比较类问句的尾巴不占分母

**2026-10-20**

正向覆盖率的分母是**问题自己的字数**，「有啥不一样」「的区别」这些问句框架会白白稀释：

- 「UDP 和 TCP 有啥不一样」12 字，只有 udp/和/tcp 共 7 字能对上 → 7/12 = 0.58 漏判
- 「AOF 和 RDB 的区别」→ 7/10 = 0.70 还是漏

新增 `COMPARE_TAIL`（与 `STOP_WORDS` 分开：前者剥「在问什么关系」，后者剥「怎么问的」），剥掉整段尾巴后只剩两端名词 → 3/3 = 1.0。

**反向必须两边都剥**：标题「进程和线程的区别」剥成「进程和线程」，否则「的/区/别」永远进分母、问题里又永远没有，8 字标题最多 5/8 = 0.625，长问句一律漏判。只有反向能这么做（正向 pool 是标题，剥了只会降分）。

### 十轮基准

| 方案 | 命中 | 误命中 | 命中率 |
| --- | --- | --- | --- |
| 改前 1.0.5 | 29/60 | 4 | 48% |
| 1.0.7 | 48/60 | 0 | 80% |
| +上下文合并 | 52/60 | 0 | 87% |
| +别名 | 51/60 | 0 | 85% |
| 两者都上 | **55/60** | 0 | **92%** |

延迟 0.27 → 1.22 ms/次（最慢 2.62ms，占 LLM 回答的 0.08%）；60 问法 × 10 次结果完全一致。

### 基准脚本的坑

`_qa/fixtures/kb-corpus.ts` 的 `Seed` 不是 `KnowledgeEntry`，必须走 `toKb(allSeeds(), false)` 才能补上 `isEnabled: true`。自己手搓 `[...REAL, ...DECOY]` 会让 `findKbMatch` 全部跳过，表现为「一条都命中不了」，很容易误判成算法坏了。

---

## 1.0.6 · token 级覆盖率，修掉 const→static 串味

**2026-10-20**

### 起因

用户给了一份五层检索优化方案（别名 / 停用词 / BM25 / Chunking / Rerank / 向量），问「怎么样、有效果吗、多大延迟」。为了不空谈，先建了 `_qa/kb-match-bench.ts`：60 条语料（20 条真实八股 + 40 条干扰）+ 20 个真实口播问法。

**第一次跑就撞出一个会答错题的 bug**：问「const 关键字的作用」→ 答「static 关键字的作用」。原因：按**字符**算覆盖率，const 的 c/s/t 在 static 里都找得到，中文「关键字的作用」完全一致 → 9/11 = 0.82 过阈值；且多命中时只按 entryChars 升序排，字数少的 static 反而赢。

### 改动（`src/shared/kbMatch.ts`）

1. `splitTokens()`：英文/数字/`c++` 整体一个 token，汉字逐个。coverage 改 token 级
2. `latinTokens()` + latinGate：问题带英文词时，标题必须至少有一个同款。只在两边都有英文时生效
3. 排序改 `score` 降序 → `entryChars` 升序（覆盖率优先于字数）
4. `STOP_WORDS` + `stripStopWords()`：内置剥提问框架词。**刻意不剥** 的/了/是/怎么/为什么/区别/原理/作用——「怎么解决」是语义单元
5. **原文与剥过两个变体都算，取分高者**。因为剥停用词会误伤：「请你简单介绍一下你自己吧」剥完剩「请你你自己」，把 intro 的关键词「介绍」剥没了

### 基准数据

| 方案 | 命中 | 误命中 |
| --- | --- | --- |
| 改前（字符级） | 5/20 | 1 |
| 当前 | 10/20 | 0 |
| +别名 | 12/20 | 0 |
| +上下文合并 | 13/20 | 0 |
| BM25(bigram) | 12/20 | 0 |
| 组合 | **17/20** | 0 |

耗时全部 <1ms（当前 0.8ms/次，BM25 0.01ms/次，建索引 1.2ms 一次性）。

### 对五层方案的结论

| 方案 | 结论 |
| --- | --- |
| 别名 | ✅ 最值得做（+2，零延迟） |
| 内置停用词 | ✅ 已做（+5，零延迟） |
| 上下文合并 | ✅ 值得做（+3，零延迟） |
| BM25 | △ 有边际收益（+2 但和上下文重叠） |
| Chunking | ❌ 当前是全量注入不是 RAG，前提不成立 |
| Rerank（小模型重排） | ❌ 无候选过载问题，+1s 延迟在面试场景不可接受 |
| 向量（bge-small + WASM） | ✅ 唯一能解语义鸿沟，+30MB 包体、单次 30–80ms |

---

## 1.0.5 · 1500 字截断变成看得见

**2026-10-20**

### 起因

> 正文那么多字，紧靠标题和首行，其余的怎么命中

这是个理解偏差，但查下来它指向一个真实缺陷。

### 机制澄清（实测确认，非推测）

用探针跑 `buildSystemPrompt` 验证：**每次请求都会注入勾选库里所有启用条目的整条正文**。命中（`kbFocus`）只做三件事：① 注入 `Answer Source For This Question`；② 放宽该题字数上限；③ 换掉字数行。

**命中不是检索片段**。510 字条目命中后，首行/中段/尾段/末句全在 prompt 里。所以首行只是「没标题时的替代品」，从来不是「正文的替代品」。

### 顺带发现的真缺陷

探针跑 2508 字的条目：注入只有 1539 字，末句丢了——`DEFAULT_KB_LIMITS.contentLimit = 1500`，`slice` 截断，**模型看不到任何被截标记**，会以为读完了全文。

另一个：标题「项目介绍」问「讲讲你的项目」命中不了（正向 2/6=0.33、反向 2/4=0.5，都过不了 0.75）——印证「标题要写成问句」这个建议。

### 改动

- 新建 `src/shared/kbLimits.ts`：`KB_ENTRY_CHAR_LIMIT=1500`、`KB_MAX_ENTRIES_PER_REQUEST=30`。这些数字原来只在 `main/ai/prompts.ts`，renderer 想提示就得 import 主进程模块
- `KnowledgePage.tsx`：条目列表右侧显示字数，>1500 变琥珀色 + title 提示；编辑区实时显示「超出上限，后 N 字不进提示词」并建议拆条
- 单测 +4：500 字整条进（含末尾）/ 2205 字尾部被截 / 按 1500 精确截 / 常量一致性

### 未做（有意）

没给「项目介绍 vs 讲讲你的项目」加匹配兜底。试过「剥功能词后比对」，会破坏「自我介绍 ← 介绍一下你自己」现有的 3/4 反向命中（「自我」vs「自己」只有 0.5），而加同义词表维护成本高、误判代价大。保持「宁可漏判不可误判」，靠标题写法建议解决。

---

## 1.0.4 · 条目没起标题时的兜底

**2026-10-20**

### 起因

> 是命中知识库内容还是标题，如果没有起标题怎么办

### 现状确认

- 标题是**主通道**（正向 ≥0.75 / 反向 ≥1.0，或 ≥0.75 且无话题锚点）；正文是**副通道**，只认「正文里原样出现这个问题」且问题 ≥6 字。两者同时命中时标题优先；同通道多个命中取字数最少的
- 数据库 `addEntry` / `updateEntry` **不校验标题**，UI 新建默认「新条目」也能被用户删空，从 txt 导入时 `document.title` 也可能是空串——空标题是真实可达的状态

### 空标题的实际后果

`normalize('')` → `''`，`title.length = 0 < KB_MATCH_MIN_TITLE(4)` → 反向恒 0；`titleForward = title && ...` → `''` 为 falsy → 正向恒 false。**两条标题通道全断**，只剩内容副通道。且提示词里会渲染成 `- : 内容`。

### 改动

- `kbMatch.ts` 新增 `effectiveEntryTitle(title, content)`：标题空则用**正文首行**兜底（剥序号、截 30 字）
- `prompts.ts` 两处 `${entry.title}` 改用 `effectiveEntryTitle`，再空则 `（未命名条目）`
- `KnowledgePage.tsx`：列表空标题显示「（未命名）」；标题为空时提示「命中会退化，只能拿正文首行当标题」

### 顺带修掉老 bug

`LEAD_INDEX` 原为 `/^[\s\d一二三四五六七八九十]+[.、）)．]?\s*/`，字符类可无限重复 + 分隔符可选 → 「一一对应关系」「1234567」这种行被**整行吃空**。标题短时看不出来，用正文首行兜底时直接等于没标题。

改成「序号最多 3 位 + 后面必须跟分隔符或空白」：

```ts
/^\s*(?:(?:\d{1,3}|[一二三四五六七八九十]{1,2})[.、）)．]|(?:\d{1,3}|[一二三四五六七八九十]{1,2})\s+)\s*/
```

---

## 1.0.3 · 反向匹配与字数下限

**2026-10-20**

### 起因

用户第二次反馈「还不是很多」：资料库「自我介绍」条目 510 字，AI 只答 340 字。

### 根因

日志 `[answer] type=intro chars=340 max=350` **没有 kb=yes**——根本没命中。标题「自我介绍」比问题「介绍一下你自己」短，单向 `coverage(问题, 标题)` = 4/7 = 0.57。

### 改动

- `kbMatch.ts`：双向匹配。正向 ≥0.75；反向 ≥1.0 无条件命中；反向 ≥0.75 需过 `TOPIC_SHIFT` 闸门。闸门是关键：「介绍一下你自己」和「介绍自己的项目」对「自我介绍」都是 3/4，字面分不开，只能靠问题里多出来的词——前者是「一下你」，后者是「项目」
- `budgetWithKbMatch`：余量 40 → `max(60, 12%)`，硬顶 700 → 800。原因：字数行改成「下限」后，只留 40 字余量会让模型一写长就撞硬截断，整句丢掉最后一个要点
- `lengthLine`：`Aim for about N` → `N characters is the FLOOR, not the target` + `Write at least N`。第一版 aim 写法实测只写到 405/505，模型把 aim 当上限
- `kbFocus` 段补两条：专有名词原样带过来（不许换成「拿过几个奖」）、答完自查要点数量

### 实测（真实模型，两轮）

| 场景 | 条目 | 修复前 | 修复后 |
| --- | --- | --- | --- |
| const 关键字 | 272 字 | 124 字 46%，命中 1/4 | 331/288 字（122%/106%），4/4、3/4 |
| 介绍一下你自己 | 505 字 | 340 字 67%，未命中 | 529/479 字（105%/95%），5/5 |

### 踩坑

`kb-fidelity-main.js` 的 `readDiag()` 原来读整份 diag.log 的最后一条 `[kb_match]`，本轮没命中时会读到上一轮留下的那条，报告里出现「没勾选知识库却有命中」的假证据。改成先记字节偏移，只读之后新写入的那段。

---

## 1.0.2 · 知识库保真度第一轮

**2026-10-20**

### 起因

用户转来外部反馈：资料库里存了「const 关键字的作用」的三点式答案（约 272 字），AI 却答了一版 124 字、要点完全不同的口语答案。

### 先做对照实验，不猜

新建 `_qa/e2e/kb-fidelity-main.js`：同一道题、同一份资料库，跑两次——A 会话不勾选知识库，B 勾选。用「资料库独有词命中数」量化有没有真的用上资料库。

| 情形 | 字数 | 题型/预算 | 要点命中 |
| --- | --- | --- | --- |
| A 没勾选 | 131 | general / 140 | **0/4** |
| B 勾选了 | 124 | general / 140 | **1/4** |

### 三层原因，缺一不可

1. **默认不勾选**：`store.ts` 的 `activeKBIds` 初始 `[]`，新用户建完库直接开面试，资料库一个字都没进 prompt。这是最致命的一层
2. **题型判错**：`TECHNICAL` 词表里没有 `const / volatile / static / 关键字 / 作用域`，「const 关键字的作用」被判成 general（140 字），装不下 272 字的条目
3. **措辞在劝退**：KB 段写的是 `reference material, not a script: adapt them`，`CONTENT PRIORITY` 还把「我的背景」排在资料库前面

### 改动

- `src/shared/kbMatch.ts`（新增）：`findKbMatch()` 只匹配**条目标题**和「正文原样包含问题」，不做语义相似度（宁可漏判不可误判）；`budgetWithKbMatch()` 取 `max(题型预算, min(条目字数+40, 700))`
- `ipc.ts`：命中后放宽 `charBudget` 与 `maxTokens`，打 `[kb_match]` 日志，`[answer]` 行加 `kb=yes`。**注意 `charBudget` 现在在题型判定处算好，后面的硬截断不能再重新取 `QUESTION_BUDGETS`**，否则放宽结果被覆盖
- `prompts.ts`：新增 `kbFocus` 参数，命中时①注入 `Answer Source For This Question` 段，②**换掉题型字数行**（不换就自相矛盾：题型行说 ≤150，资料库 272 字，模型只听得进前面那句）。通用 KB 段改成「有对应条目时它才是事实来源」
- `promptTypes.ts`：`TECHNICAL` 补 C/嵌入式八股词（const / volatile / static / extern / typedef / sizeof / 关键字 / 作用域 / 生命周期 / 结构体 / 枚举 / 宏定义 / 预处理 / 中断 / 寄存器 / 位运算 / 内存对齐 / 大小端 / 野指针 / 内存泄漏 / 函数指针）。**刻意不收「栈」「堆」**，太泛会误伤业务题
- `store.ts`：新增 `kbSelectionTouched`（不持久化），首次进入且用户没动过勾选时**默认全选**；动过就尊重用户

### 实测

| 情形 | 修复前 | 修复后 |
| --- | --- | --- |
| A 没勾选 | 131 字，0/4 | 119 字，0/4 |
| B 勾选了 | 124 字，1/4 | **276 字，3/4** |

---

## 1.0.1 · 题型扩到 11 种，项目题 1000 字

**2026-10-19**

### 起因

用户给了 8 行「题型 - 建议字数 - 预计时长」表，并要求「加一个项目介绍改为 1000 字」。

### 题型从 8 种扩到 11 种

新增 `fact`（简单事实/是非）、`algorithm`（算法思路）、`project`（项目介绍）。

判定顺序（固定）：

```
screenshot → duplicate → greeting → confirm → algorithm → technical
→ fact → intro → project → behavioral → general
```

两条顺序是这次的关键：

- **algorithm 必须在 technical 之前**：`TECHNICAL` 词表里本来就有「算法」「复杂度」，不先判算法题，「手撕反转链表的时间复杂度」会被技术分支接走，给 150 字讲原理。反过来强信号必须窄——`算法` 单独出现不算，否则「你这个调度算法怎么设计的」会吐三段式
- **fact 必须在 technical 之后**：「你熟悉 Linux 吗」含技术词，该归 technical 而不是事实题
- **project 必须在 intro 之后**：`intro` 的负向断言 `(?!的?(项目|经历|作品|工作|公司|实习))` 放行后落到 project

### 预算（以用户表为准，取区间上限）

greeting/confirm 20、fact 60、general 140、technical 150、behavioral 200、algorithm 250、intro 350、**project 1000**、duplicate 80、screenshot 0。

**取上限不取中位数**：`maxChars` 是硬截断线，卡在区间中点会把本来合格的答案砍掉。

### project 1000 字的关键：给分段配额

只写「≤1000」时实测只写到 **662 字**（模型有台阶就下）。在题型块里给六拍标了字数配额（问题 100 / 角色 100 / 方案 250 / 难点 250 / 结果 150 / 反思 100 ≈ 950）之后到 **866 字**。同时保留「每段必须有事实，没事实就删段而不是注水」的反注水规则。

### 其它

- `ipc.ts` 澄清重试从 `Math.min(maxTokens, 600)` 改成直接用 `maxTokens`——project 要 2500 tokens，任何固定上限都会让重试答案断在半句
- **发现 `使用说明.txt` 写错了数据位置**：原文说记录在 `%APPDATA%\interview-assistant-win\interview-assistant.json`，实际在 `Documents\InterviewAssistantData\`。已改正，并补了「卸载重装还能看到旧记录是正常的」这条 FAQ

### 实测

真实模型 6 题（intro / project / technical×2 / fact / general）：272 / **866** / 129 / 108 / 20 / 113 字，全部达标，格式 0 违规。project 长答六拍齐全，角色边界清楚（「预测模型本身不是我做的」），有真实数字也有诚实局限。

---

## 1.0.0 · 首个可分发版本

**2026-10-19**

首个能发给别人装的版本。核心是三条：**回答质量可控、语音链路不漏不误、记录能带走**。

### 提示词按题型分层

新增 `src/shared/promptTypes.ts`：`classifyQuestionType`（固定优先级）、`isClarificationReply`、`decideClarificationAction`（accept / retry / fallback，重试硬上限 1）、`QUESTION_BUDGETS` + `maxTokensFor`、`countFillerWords` / `findOverusedFillers`。

`prompts.ts` 拆成 `ROLE_AND_FORMAT` + `QUESTION_TYPE_BLOCKS` + `LENGTH_INSTRUCTIONS` + `FOLLOW_UP_HANDLING`。

### 转写过滤（`classifyUtterance`）

真实会话复盘发现：96 次提问里有 24 次是纯语气词（25%），一个「嗯」就能触发 250 字回答。

规则：问候/收尾 → social；去标点 <2 字 → 丢；去首尾语气词后命中 FILLER → 丢；≤9 字且无疑问词/无问号/无薪资信号 → 丢。

**关键细节**：只剥「嗯哦啊呀哈」，**不能剥「吧/呢/吗」**（会误杀「物理呢？」）；「喂」靠问候规则先于长度判断保住；「Python？」靠问号豁免；「11K左右」靠薪资正则。

在 96 条真实数据上回放：58 提问 + 3 寒暄 + 35 丢弃，误杀 0。

### 其它

- 合并改成**静默窗口**（原来靠句末标点，但火山 ASR 每条 definite 都自带句号，判定全部为真，1200ms 窗口完全失效）
- 提示板改为**全量回看**：历史列表 + 当前题块，首次打开滚到最新一条
- 面试记录导出：md / txt / json，截图复制到 `<文件名>.assets/` 并改写相对路径
- 语音端到端测试 `voice-interview-main.js`：合成音频 → 真火山 ASR → 真模型 → 提示板，5/5 转写相似度 1.00，端到端平均 7.2s

### 一个测试写法上的坑

`preload` 的 `on()` 是单订阅（内部先 `removeAllListeners`）。我在提示板里注册了 `asr:utterance` 探针 → **把应用自己的监听器清掉了** → 表现为「转写全部正确但从不提问」，排查很久才发现是测试写法问题，不是应用 bug。

结论：e2e 里不要挂任何事件监听，全部走 invoke + 轮询 `session.list()`；要看 `asr:dropped` / `asr:status` 只能读 `diag.log`。

---

## 附录 A · 测试基线演进

| 版本 | 单测 | filler-guard | main | mock | IPC 通道 | Playwright |
| --- | --- | --- | --- | --- | --- | --- |
| 1.0.0 | 303 | 30 | 19 | — | 67 | — |
| 1.0.1 | 348 | 30 | 19 | — | 67 | — |
| 1.0.2 | 367 | 30 | 19 | — | 67 | — |
| 1.0.3 | 381 | 30 | 19 | — | 67 | — |
| 1.0.4 | 391 | 30 | 19 | — | 67 | — |
| 1.0.5 | 395 | 30 | 19 | — | 67 | — |
| 1.0.6 | 401 | 30 | 19 | — | 67 | — |
| 1.0.7 | 410 | 30 | 19 | — | 67 | — |
| 1.0.8 | 427 | 30 | 23 | — | 67 | — |
| 1.0.9 | 439 | 30 | 25 | — | 67 | — |
| 1.0.10 | 439 | 30 | 25 | — | 67 | — |
| 1.0.11 | 439 | 30 | 25 | — | 67 | 13 |
| 1.0.12 | 458 | 30 | 25 | — | 67 | 13 |
| 1.0.13 | 460 | 30 | 25 | — | 67 | 14 |
| 1.0.14 | 460 | 30 | 25 | — | 67 | 14 |
| 1.0.15 | 475 | 30 | 25 | — | 67 | 14 |
| 1.0.16 | 475 | **34** | 25 | — | 67 | 14 |
| 1.0.17 | 491 | 34 | 25 | — | 67 | 14 |
| 1.0.18 | **566** | 34 | 25 | **63** | **70** | **16** |
| 1.0.19 | **604** | 34 | 25 | 63 | 70 | 16 |

跑法：

```bash
npm run typecheck
npx esbuild _qa/unit/tests.ts --bundle --platform=node --format=cjs \
  --outfile=_qa/unit/tests.cjs --external:electron && node _qa/unit/tests.cjs
node _qa/e2e/run.cjs filler-guard-main.js
node _qa/e2e/run.cjs main.js
node _qa/e2e/run.cjs mock-main.js
node _qa/ipc-audit.cjs
npm run test:e2e
```

真实模型脚本（消耗额度，默认跳过）：

```bash
IA_ALLOW_REAL_API=1 node _qa/e2e/run.cjs session-replay-main.js   # 六题回放（10-20 那场）
IA_ALLOW_REAL_API=1 node _qa/e2e/run.cjs session-replay-2-main.js # 八题回放（10-25 那场）
IA_ALLOW_REAL_API=1 node _qa/e2e/run.cjs mock-real-main.js        # 模拟面试体检
IA_ALLOW_REAL_API=1 node _qa/e2e/run.cjs latency-main.js          # 分段计时
IA_ALLOW_REAL_API=1 node _qa/e2e/run.cjs kb-fidelity-main.js      # 知识库保真度
```

---

## 附录 B · 当前预算与上限速查

**题型字数（`maxChars` / `minTokens`）**

| 题型 | 字数 | tokens | 大约口播 |
| --- | --- | --- | --- |
| greeting / confirm | 20 | 120 | 6 秒 |
| fact | 60 | 200 | 17 秒 |
| duplicate | 80 | 200 | 23 秒 |
| general | 140 | 350 | 40 秒 |
| technical | 180 | 450 | 51 秒 |
| behavioral | 200 | 500 | 57 秒 |
| algorithm | 250 | 650 | 71 秒 |
| intro | 350 | 900 | 100 秒 |
| project | 1000 | 2500 | 286 秒 |
| company | 200 | 550 | 57 秒 |
| screenshot | 0（不走该链路） | 800 | — |

**知识库**

| 项 | 值 |
| --- | --- |
| 单条目字符上限 | 1500（超出部分不进提示词，UI 会提示） |
| 单次请求最多条目 | 30 |
| 别名上限 | 8 |
| 匹配延迟 | ≈1.3 ms/次 |
| 命中率（60 问法基准） | 92%，零误命中 |

---

## 附录 C · 已知限制

**打分有随机性。** 同一答案两次可能差几分。提示词用的是「先落进五档锚点、再在档内微调」，实测能把波动压下来，但压不到零。看趋势比看单个数字有意义：28 分和 82 分的区别可信，78 和 82 不必当真。

**知识库匹配是字面匹配，不是语义。** 「栈和堆有啥不一样」←「堆和栈的区别」（词序 + 同义）救不了，「闭包」「原型链」（2–3 字 < `KB_MATCH_MIN_QUERY=4`）也是硬约束。要解语义鸿沟只能上向量，代价是 +30MB 包体、单次 30–80ms。

**模拟面试是打字，不是语音。** 定位是「坐下来练表达」，键盘输入更可控；练口述节奏还是用正式面试 + 语音识别那条链路。

**提示词的字数上限是软引导，真正生效的是输出侧硬截断。** 模型不擅长数字数，`HARD LENGTH CAP` 这类软约束在 200 字量级基本失效——所以预算改动必须配合 `trimToCharBudget` 一起看。

**成本瓶颈在系统提示词，不在回答长度。** 单轮 5 题的系统提示词合计约 8.2k tokens，用户提示词只有 854。要省钱应该做提示词瘦身或利用 DeepSeek 前缀缓存（同一场次连续提问前缀高度重复，缓存命中价约为未命中的 1/10）。

**字数达标不等于答全。** 按整句截断时，第一句占了预算七成以上就会直接收尾，把「第二问」整段丢掉（问「闭源和开源分别举例」，答完闭源就结束）。阈值已经调到 0.75，但两问句仍是最容易被截断的形态——评估答案质量要看覆盖了几个点，不能只看字数。

**上限不等于实际长度。** 把 `general` 从 140 抬到 200 之后，实测「你平时有什么爱好」只写了 113 字——模型对「没什么可说」的话题不会因为预算变大就多写。所以每档除了上限还要有下限（`FLOOR:` 那一句），否则改预算只是改了个数字。反过来，列举型技术题（「闭源和开源分别举例」）给到 200 也只会写 160 左右，这是对的，不该拿原理题的尺子去量它。

