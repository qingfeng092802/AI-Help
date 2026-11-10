<!-- README_SYNC: source=working-tree; updated=2026-10-31 -->

<p align="center">
  简体中文 · <a href="./README_EN.md">English</a>
</p>

<h1 align="center">InterviewAssistant</h1>

<p align="center"><b>面试官刚问完，提示板上就有一段 30–45 秒能直接说出口的答案。</b></p>

<p align="center">
  面向正在视频面试的技术人：实时转写问题，按题型给出有上限也有下限的回答；<br>
  数据留在本地，只提示，不代答。
</p>

<p align="center">
  <img alt="version" src="https://img.shields.io/badge/version-2.0.18-blue">
  <img alt="platform" src="https://img.shields.io/badge/platform-Windows%20x64-0078D6">
  <img alt="electron" src="https://img.shields.io/badge/Electron-45-47848F">
  <img alt="react" src="https://img.shields.io/badge/React-18-61DAFB">
  <img alt="typescript" src="https://img.shields.io/badge/TypeScript-5.9-3178C6">
  <img alt="tests" src="https://img.shields.io/badge/unit%20tests-1075%20passing-brightgreen">
</p>

![历史记录：每场面试的问答与评分](docs/images/history.png)

<p align="center">
  <a href="#快速开始">快速开始</a> ·
  <a href="#它解决什么问题">它解决什么问题</a> ·
  <a href="CHANGELOG.md">更新日志</a> ·
  <a href="docs/TROUBLESHOOTING.md">故障排查</a>
</p>

## 它解决什么问题

面试里真正卡住人的不是「不知道」，而是三件更具体的事：

- **听不清**：会议音频有压缩、有口音，专业术语被识别成一串错字；
- **想不起**：项目明明做过，一紧张只剩「我做过一个类似的」；
- **说不成句**：脑子里是散点，说出口没有结构，越说越乱。

这个工具常驻桌面，把面试官的话实时转成文字，判断是不是一个问题，再在屏幕顶部的悬浮提示板里给出一段**有结构、带具体细节、30–45 秒能说完**的答案。

**适合**：有真实项目细节、但临场组织不起来的技术面试者；用视频会议面试，允许使用辅助工具。

**不适合**：需要自动替你说话的场景（它只提示，不代答）；面试方明确要求闭卷或禁止辅助工具的场合。

## 和「临时开个聊天窗口」差在哪

大多数人现在的做法是：把问题复制到另一个窗口，等模型吐出一大段，再自己压缩成能说出口的话。面试里没有 40 秒让你读 800 字。

| 环节 | 手工流程 | 本项目 |
| --- | --- | --- |
| 听清问题 | 反复请对方重复，或事后猜 | 实时转写；专有名词靠热词表纠正 |
| 判断该不该答 | 每句话都要自己判断 | 主进程统一内容门槛，语气词与无意图短句直接丢弃 |
| 组织答案 | 边想边说，容易散 | 按题型给结构，结论先行，首句带量化细节 |
| 记住细节 | 现场回忆，往往只剩「我做过」 | 知识库存项目细节，命中时按条目要点作答 |
| 控制长度 | 说太长被打断，说太短没内容 | 每类题有字数上限，也有下限 |
| 事后复盘 | 凭记忆 | 每场自动落库，可导出，可把没答好的题一键入库 |

## 一次面试里它怎么工作

```text
microphone / system loopback
        |
        v
streaming ASR  (Volcano V3  or  Whisper API)
        |
        v
content gate  -- filler / no intent -->  dropped (diagnostics only)
        |
        v
question type  -->  char budget  (ceiling + floor)
        |
        +-- knowledge-base hit?  -- yes -->  raise budget, answer from entry
        |
        v
model stream  -->  sentence-boundary trim  -->  overlay panel
```

## 五个关键设计

### 1. 每类题有上限，也有下限

只给上限不够：模型经常停在上限的一半，答案「答到了但没展开」。所以每一档还带一个下限，低于下限说明跳过了某个必备环节（通常是证据），提示词会明确要求补上。裁剪按整句砍，不会把词劈成两半。

| 题型 | 上限 | 大致时长 |
| --- | --- | --- |
| 问候 / 确认 | 20 字 | 一句话 |
| 事实确认 | 60 字 | 一两句 |
| 重复提问 | 80 字 | 只补一句增量 |
| 通用 / 技术 / 行为 / 公司 | 200 字 | 30–45 秒 |
| 算法题 | 250 字 | 60 秒 |
| 自我介绍 | 350 字 | 90 秒 |
| 项目深挖 | 1000 字 | 4–5 分钟 |

命中知识库时，上限按条目长度放宽，封顶 800 字；并要求专有名词原样带过来。

### 2. 语气词在唯一出口被拦掉

所有定稿转写只走一个出口，在**主进程**按内容门槛过滤：

- 问候与收尾 → 社交分支，输出上限 120 tokens；
- 去掉标点后不足 2 字 → 丢；
- 去掉首尾语气词后整句都是语气词 → 丢；
- 9 字以内，且没有疑问词、没有问号、没有薪资信号 → 丢。

被丢掉的只回传诊断，不写历史、不进上下文、不花 token。只剥「嗯哦啊呀哈」，不剥「吧 / 呢 / 吗」，否则「物理呢？」这种真问题会被误杀。

### 3. 知识库命中会放宽预算

一条资料可以配最多 8 个别名，因为同一道题有很多问法（「const 的作用」「const 是干嘛的」「说一下 const」），标题对不上就等于没存。

2.0.0 默认只用精确通道；设置里可以打开 BM25 兜底。20 条隐晦问题的离线评测里，漏召从 45% 降到 5%，10 条无关问题误召回 0 条。代价是可能引入少量无关条目，所以默认关闭。

### 4. 追问越深越短，被质疑压到 140 字

追问深度 0 / 1 / ≥2 分别使用原预算的 100% / 50% / 30%；识别到「不对吧」「你确定」「说重点」这类质疑信号时，压到 140 字，只回答被质疑的那一点，不重新背一遍项目。

### 5. 提示板不抢焦点，也尽量不进共享画面

提示板用 `showInactive()` 显示，点它不会把面试页面顶下去，鼠标事件照常可达。代价是收不到键盘事件，所以换角度重答、展开细节、切换音频源都走全局热键：

| 热键 | 作用 |
| --- | --- |
| `Alt+Shift+R` | 换角度重答（覆盖上一轮，旧答案留档） |
| `Alt+Shift+D` | 展开技术细节 |
| `Alt+Shift+M` / `S` / `X` | 麦克风 / 系统音频 / 静音 |

提示板页有「屏幕共享时隐藏提示板」开关（默认关闭）。开启后，主窗口和提示板都会设置内容保护（Windows 上对应 `WDA_EXCLUDEFROMCAPTURE`），对 Zoom / Teams / 腾讯会议这类系统级画面捕获有效；手机拍屏、外接采集卡不在防护范围内。

## 2.0.18 新功能（应用内检查更新）

- **全链路手动更新**：设置页「关于」和托盘右键都能点【检查更新】。发现新版本后弹窗显示 `vX.X.X` 与 Release Notes，由你选【稍后提醒】或【立即更新】；下载时显示百分比进度条；下载完成后才出现【立即重启】。`autoDownload = false`、`autoInstallOnAppQuit = false`，**没有后台自动检查、没有静默下载、没有静默重启**。
- **开发环境中性提示**：`app.isPackaged === false` 时直接返回「当前为开发环境，跳过更新」，不联网、不抛红字。
- **更新源**：`build.publish` 指向 `qingfeng092802/AI-Help`，打包生成 `resources/app-update.yml` 与 `dist/latest.yml`；`electron-updater` / `electron-log` 放在 `dependencies` 才会进 `app.asar`。发布走 `npm run publish:github`（需 `GH_TOKEN`），步骤见 [更新日志](CHANGELOG.md)。
- 单测 1052 / 1052（legacy）+ 223 / 223（Vitest），e2e 30 / 30。

## 2.0.17 修复（多问句漏答 / duplicate 判定收紧）

- **[classifier] 诊断日志**：每题留下当前问题、上一轮问题、最像的历史问题、相似度与判定理由，离线回放不用重跑模型就能核对判定链。
- **duplicate 判定收紧**：阈值 0.75 → 0.88，并改成结构化判定——只有「标点清理后完全相同」或「近乎逐字重复」才算；新增并列问句 / 新疑问词 / 具体项目名不同，三条硬否决一律判新问题。
- **多问句不再落 `fact`**：Q24「有没有 offer？为什么不去？」和 Q26「有没有欣赏的企业家？为什么？」原来被判成 `fact`（60 字、一句话），而 `fact` 被 `MULTI_PART_TYPES` 排除，用户消息里**根本没有** `REQUIRED PARTS` 编号骨架，第二问恒常消失。现在分别判 `fit` / `behavioral`，自动拿到 1. 2. 骨架；编号项不足时补一次生成。
- 单测 982 / 982（legacy）+ 171 / 171（Vitest），e2e 26 / 26。完整四段式记录见 [更新日志](CHANGELOG.md)。

## 2.0.16 修复（超长答案不再上提示板）

- **代码块不再无条件绕过字数预算**：一条 design 题（预算 500 字）的真实答案写了 716 字正文 + **1877 字 Python 代码**，总计 2631 字，只因为含代码围栏就被整段放行，还带着被 `max_tokens` 掐断的半句。现在超过预算 3 倍时丢掉代码块、只留能念出口的正文（`2631 → 706` 字），正文不足 120 字时才判定「代码就是答案主体」并保持原样。
- **另两条「预算可被绕过」的入口一并封掉**：编号项保护锁与「整段无停顿符」兜底原来都能放行任意倍数，现在同用 2 倍上界。正常多分项答案（1.2–1.5 倍）不受影响。
- 单测 974 / 974（legacy）+ 150 / 150（Vitest），e2e 26 / 26。

## 2.0.15 修复（工程债清理）

- **重试预算**：一条提问下三处独立重试（反问重答 / 追问换角度 / 多分项补全）原先各限 1 次、互不知情，最坏叠加成 4 次模型请求。现在共享一个全局预算，上限 2 次，最坏压到 3 次；预算耗尽时按「答非所问 > 重复 > 补全」的优先级牺牲，并留 `[retry_budget]` 日志。
- **BM25 开关单一事实源**：测试 helper 原先硬传 `enableBM25: true`，而线上默认是 `false`，两边配置分叉。默认值移到 `shared/kbLimits.ts` 的 `DEFAULT_ENABLE_BM25`，`settings.ts` 与测试共用；补 3 条断言锁住「默认关闭时的实际行为」，包括把「同义改写召不回」这条**主动取舍**记录成测试。
- **跨 provider token 用量**：原来只解析 OpenAI/DeepSeek 字段，换到 Claude 或 Gemini 时静默无输出。新增 `shared/tokenUsage.ts` 统一归一化三家用量，输出 `[Token]` 行；修掉 Anthropic `input_tokens` 不含缓存导致的严重低估。
- **同名知识库**：重名时列表加「同名」标记，副标题改用创建时间（精确到分钟）。选错库会让检索拿到另一套资料，属于静默错误。
- 单测 972 / 972（legacy）+ 134 / 134（Vitest），e2e 26 / 26。

## 2.0.14 修复

- **真实 HR 面复盘五连修**：短追问/催促语防抖（不再顶走正在读的答案）、知识库三处伪命中断路、复盘要点残句根治、HR 日常题 100 字 / 技术深水区 180 字分档、6 张内置速答卡绕开模型零延迟。
- **提示词内部 4 组硬冲突消解**；自我介绍块不再硬编码候选人真实信息；60,000 字符预算把动态段计入。
- **交付闭环**：`npm ci` 的 ETARGET 修好、版本与文档口径对齐、新测试文件纳入索引、安装包重新打包。
- 单测 972 / 972（legacy）+ 103 / 103（Vitest），e2e 26 / 26。完整四段式记录见 [更新日志](CHANGELOG.md)。

## 2.0.11 修复

- Q3 的「对用户体验和 Agent 形态意味着什么」拆成两个编号项，Agent 形态不再漏答。
- Q5 的「触发机制、任务优先级、权限边界分别怎么设计」拆成三个编号项，权限边界不再被合并掉。
- Super-agent holdout：Q3 73→83、Q5 78→80；单测 923 / 923，e2e 24 / 24。
- 完整 10 题单跑 80.2，Q4/Q10 有单跑波动，未改变结构。完整记录见 `docs/PROMPT-HOLDOUT-SUPER-AGENT-2.0.11.md`。

## 2.0.10 修复

- Q10 这类「流程 + 括号维度」题把「端到端流程」补成第 1 个编号项，再接音色/语速/准确性。
- design 多分项短答（<120 字或编号项不足）最多补一次，正常答案不增加调用。
- KV 日志拆成 `PrefixHit` / `Dynamic` / `Total`，区分静态前缀命中与动态历史增长；答案温度做了默认 vs 0.3 的 A/B，默认胜出。
- 同一 10 题：2.0.9 两跑 81.00，2.0.10 默认两跑 82.70；Q5 +8、Q9 +13、Q10 +2，Q7 -5。完整对比见 `docs/PROMPT-COMPARISON-2.0.9-vs-2.0.10.md`。
- 单测 918 / 918，e2e 24 / 24。

## 2.0.9 修复

- design 改为单点收尾锚点：全部编号项写完后只用一句连到真实项目指标和 JD 岗位要求，不再在每个分项里塞简历例证。
- 分项改用句数约束（每点 1–2 句），并在裁剪器里加编号保护锁：不允许把最后一个 `N.` 及其第一句裁掉。
- project 首句改为「架构 + 结果」复合句；「简历里的/你做的项目/平台」优先判 project，Q1 不再被 concept 抢走。
- DeepSeek 流式响应接入 `usage`，打印真实 `[KV-Cache] Hit` 命中率；评分调用显式 `temperature: 0`。
- 同一 10 题两跑：2.0.8 均分 80.05，2.0.9 均分 81.00；Q5 +10、Q7 +15.5、Q8 +9、Q10 持平，Q9 一次早停拉低均值。
- 单测 915 / 915，e2e 24 / 24；完整对比见 `docs/PROMPT-COMPARISON-2.0.8-vs-2.0.9.md`。

## 2.0.8 修复

- System Prompt 按 KV Cache 前缀重排：`ROLE → 背景 → 知识库 → FOLLOW-UP` 固定在前，历史、题型、长度和命中答案后置；单测断言前缀逐字一致。
- 删除重复的 `SYSTEM DESIGN (HYBRID)`，design 不再硬编码 Trinity/LangGraph；所有 prompt 禁止问号，多分项题不再与八股模板冲突。
- 首句规则按题型分型：经历题首句给真实结果数字，知识/设计题首句给定义或结论；代码语言从简历/JD 推断；评分建议改用真实数据占位符；自我介绍统一三段式。
- 同一 10 道热点题、每版两跑：2.0.7 均分 77.65，2.0.8 均分 80.05（+2.40）；Q4 40→82、Q1 70.5→89，但 Q7/Q10 回退，生成波动明显。
- 单测 907 / 907，e2e 24 / 24；完整对比见 `docs/PROMPT-COMPARISON-2.0.7-vs-2.0.8.md`。

## 2.0.7 修复

- 动作类问题不再落 200 字档：开发/接入/封装/部署/上线/检查/完整流程等词进入 design，Q7 不再在「测试分两层」处断掉，Q3 能写完权重格式、框架、量化、API 封装四段。
- 括号里列出的 3 个以上维度直判 design；用户消息开头必须点名全部维度，Q9 明确回答「锁定风险」。
- 点名 Qwen3.8 / DeepSeek Harness 等具名项目时，非 concept 题也先解析核心机制，再进方案。
- 写了「分三层/分两类/分三步」就必须逐层写完；已写满承诺数时额外放宽 180 字，避免最后一层被硬截。
- 结尾禁止「您问的是不是……」式反问，落库前自动剥离。
- 真实冒烟：Q7 47→83 分（176→789 字，接口 + 三层测试完整）、Q3 52→79（194→548 字，四段齐全）、Q9 73→84（197→382 字，含锁定风险）、Q8 88→88（638 字，无结尾反问）。

## 2.0.6 修复

- 设计/技术/概念题先给这一类系统的通用最佳实践，简历只作末尾一句例子；题目点名 Youtu-Agent、claude-plugins 等新技术时，主体必须是该技术，不能用自己的旧项目套壳。
- 多问必答：题目有多个问号、斜杠并列或括号维度清单时，用户消息里直接给出 `1. 接口 / 2. 前端 / ...` 分项骨架，每项独立编号并带动作 + 验收依据；design 多分项预算按分项数放宽（3 项 420 字、5 项 460 字），不再把最后一项截掉。
- 禁止独占性夸大：不再出现「完全是我一个人独立完成」「没有团队」「就是我一个人从设计到实现」，严格按简历角色描述。
- 嵌套新项目先解析机制；细节不足时用「我推测它的核心机制是……」，禁止一句话带过。
- 修复「学员反馈没听懂」被当成面试官质疑、把 design 预算压到 140 字的问题；转述/引号内的反馈不再触发质疑预算。
- 真实冒烟：Q1 76、Q5 83（137→422 字，1/2/3 覆盖没听懂/跑不通/迭代依据）、Q11 86（478 字，五项齐全）、Q16 79、Q18 92（无排他表述）；5 题均分 83.2。

## 2.0.4 修复

- 遇到 OpenClaw 这类陌生开源项目，concept 题不再说“没深入跟过/我不清楚”，改用三步兜底：开源认知 → 同类框架推测 → GitHub/Star、源码 Demo、Benchmark 评估路径。
- 禁用开场认怂词，兜底要求 300-400 字并三步齐全。
- 真实冒烟：Q39 76→67 分/386 字（三步完整，但 Harness 对比偏弱）、Q47 84→85 分/394 字（插件化 + Trinity 迁移完整）。

## 2.0.3 修复

- Prompt 按题型动态绑定：经历题（项目/行为/自我介绍/求职动机）强绑定简历；技术/概念/通用/算法/公司题直接调用技术知识；设计题先给通用最佳实践，再用简历技术栈做落地对照。
- 新增 `concept`（400 字）与 `fit`（200 字）题型；design 词库扩到记忆/长任务/可观测性/周报/演示/公开课等；题目出现“怎么设计/搭建/评估”优先判 design。
- 全局多问题覆盖：括号里列出的多个维度必须逐项回答。
- 未知冷门技术兜底：承认不熟 → 用 AutoGen/CrewAI 等同类框架推断 → 用 LangGraph 对照，禁止编造具体特性。
- 真实冒烟：Q39 62→76、Q47 63→84、Q28 76→80、Q30 72→78、Q46 62→88、Q63 78→88、Q71 68→74；9 题均分 71.4→82.2。

## 2.0.2 修复

- 准备页的候选人简历现在自动进入 `session.context`，实时题与 JD 同级读取，不再只服务自我介绍。
- 新增 `design` 题型（400 字）；`algorithm` 提升到 800 字 / 1800 tokens；代码围栏免字数裁剪。
- 全局事实红线：简历没有的数字、参数、配置必须标成「假设采用」；行为面无经历就诚实说明。
- 真实冒烟：Q5 58 → 82（代码完整）、Q11 52 → 80（不再编造 300/50）、Q23 68 → 91（代码完整）。

## 2.0.1 新增

内置面经库与一键自我介绍：

- `resources/presets/` 出厂自带两份只读资料：自我介绍方法论、面试避坑指南；准备页可单独勾选。
- 「候选人简历 + JD + 勾选的方法论」→ 约 250 字自我介绍，要求覆盖教育背景、相关经历、岗位匹配、个人性格；超过 300 字自动重试压到 280 字内。
- 行为面题命中避坑资料时，在 LENGTH 行之后注入汉堡三步法（态度 → 支撑 → 边界），不影响前缀缓存。

## 2.0.0 新增

2.0.0 与 1.0.27 源码相同，只是版本线升级。这一版线补齐的能力：

| 能力 | 行为 | 默认 |
| --- | --- | --- |
| 一键备战 | 按 JD 与勾选的知识库生成热词（≤30）和押题（≤12），押题写入单独的「本场押题（AI 推测）」库，标注为推测，不覆盖已有资料 | 手动触发 |
| 复盘闭环 | 历史页生成复盘清单；没命中知识库的问题可一键入库；`kbMatched` / `kbImported` 随 Markdown / TXT / JSON 导出 | 手动触发 |
| 追问预算衰减 | 100% / 50% / 30%；质疑信号压到 140 字 | 开 |
| 知识库缓存 | 正文 normalize、计字、标题规范化缓存；1000 条×5000 字热路径 140.3 → 23.21 ms（本机） | 开 |
| BM25 兜底 | 精确通道全空且手动开启时启用；20 题漏召 45% → 5%，负例误召回 0/10 | 关 |
| ASR 影子纠错 | 只记录疑似错词，不改原文、不进提示词 | 常开（只记录） |
| 说话人判定 v0 | 双路能量二元判断；候选人文本静默留档；外放场景降级为 unknown | 关（实验性） |
| 内容保护 | 主窗口 + 提示板排除系统级画面捕获；`IA_SCREENSHOT_MODE=1` 时豁免 | 手动开启（默认关） |

## 快速开始

### 直接用

打包后的安装包在 `dist/InterviewAssistant-2.0.18-win-x64.exe`，免安装版是 `dist/InterviewAssistant-2.0.18-portable.exe`。`dist/` 不入库，需要在本地构建。

程序未做代码签名（个人项目），首次运行 Windows SmartScreen 可能提示「已保护你的电脑」：点【更多信息】→【仍要运行】。

静默安装：`InterviewAssistant-2.0.18-win-x64.exe /S`，请在 PowerShell 或 CMD 中执行；Git Bash 会把 `/S` 当成路径转换，导致进入安装向导。

### 从源码

本机验证环境：Windows 11 x64、Node.js 24.18.0。

```bash
npm install
npm run dev
```

### 打包

```bash
npm run build:win
npm run dist
```

`build:win` 走完整的 electron-builder 流程；`dist` 是受限环境用的备用路径（跳过 exe 签名与图标编辑，再由脚本补回）。详见 [故障排查](docs/TROUBLESHOOTING.md)。

### 五步配好

1. **设置 → API 配置**：选服务商（DeepSeek、OpenAI、Claude、Gemini、火山方舟，或本地 Ollama），填 Key，点「测试连接」。
2. **设置 → 语音识别**：选豆包流式识别或 Whisper API，填凭证后点「测试语音识别连接」。
3. **设置 → 术语表**：填本场会出现的专业术语；也可以先在一键备战里生成再改。
4. **知识库**：新建资料，导入 PDF / DOCX / Markdown / TXT，或粘贴网页链接。导入 Markdown 前请先读 [知识库 Markdown 文档规范](docs/知识库Markdown规范.md) —— 一个文件是一条答案，文件名就是标题，不解析 front matter，超 1500 字会被静默截断。
5. **面试准备**：填岗位与 JD，勾选本场要用的知识库，点「开始面试」。

## 界面

| 面试准备 | 设置 |
| --- | --- |
| ![面试准备](docs/images/prepare.png) | ![设置](docs/images/settings.png) |

历史记录页见顶部首图：每场面试的问答、评分都在这里。复盘清单可生成，问答与复盘可导出为 Markdown / 纯文本 / JSON。

## 术语表：为什么值得认真填

语音识别对专有名词天然不可靠：`Kubernetes` 会被听成 "CubairNets"，「服务间通信」会被听成「服务监通信」。错字会直接把模型带到错误方向。

用 Whisper `small` (int8) 对同一段语音做可控降质（8kHz 往返重采样模拟会议带宽，再叠白噪），对比「不加热词 / 加热词」的术语命中数（满分 9）：

| 条件 | 纯英文 | 中文夹英文 |
| --- | --- | --- |
| 原始合成语音 | 9 → 9（+0） | 8 → 8（+0） |
| 8kHz 重采样 | 9 → 9（+0） | 7 → 8（+1） |
| 8kHz + 10dB 白噪 | 9 → 9（+0） | **2 → 6（+4）** |
| 8kHz + 5dB 白噪 | **5 → 9（+4）** | **0 → 5（+5）** |

结论：**音频好时热词几乎无感，音频差时它是唯一的救命手段。** 被救回的典型错误：

```text
lane chain        -> LangChain
lane graph        -> LangGraph
MCT               -> MCP
chainer.com pins  -> chain-of-thought
NESER STORES      -> vector store
```

两条必须知道的限制：

1. **`RAG` 修不回来**。中文语境下它稳定被识别成 `react` / `Rat`——`react` 是真实存在的英文词，解码器优先选它。
2. **热词只修术语，不修句子**。干净音频下加英文热词，中文部分反而可能出现新错误。按本场面试的实际领域填，不要无脑堆。

写法是一行一条，支持 `中文=English` 或 `中文 | English` 对照；对照写法会把中英文各自作为一个热词。单条上限 40 字符，超长会被截断，界面会列出是哪几个词。

## 实测与测试

| 判据 | 范围 / 方法 | 读数 | 日期 |
| --- | --- | --- | --- |
| 单测（legacy） | `node _qa/unit/run.cjs`，纯逻辑与数据层 | 1052 / 1052 | 2026-11-11 |
| 单测（Vitest） | `npm run test:unit`，shared 层纯函数 | 223 / 223 | 2026-11-11 |
| UI e2e | Playwright 驱动真实 Electron，AI 走本地 Stub | 30 / 30 | 2026-11-11 |
| 知识库缓存 | 1000 条×5000 字，热路径 | 140.3 → 23.21 ms | 1.0.24 |
| BM25 兜底 | 20 条隐晦问题 + 10 条无关负例 | 漏召 45% → 5%，误召回 0 / 10 | 1.0.27 |
| DeepSeek 前缀缓存 | 同一多轮会话 3 轮，字数约束后置 | 0 → 128 tokens / 轮 | 1.0.26 |
| 内容保护 | Win32 affinity 读回 | 开 `0x11` / 关 `0x0` / 豁免 `0x0` | 1.0.24 |

这些都是本机单机读数，用来证明改动方向，不代表所有机器、所有服务商的普遍效果。完整方法、基线和失败项见 [更新日志](CHANGELOG.md)。

## 隐私与边界

- **数据都在本地**：问答记录、知识库、截图存在数据目录（默认 `文档/InterviewAssistantData/`），格式是普通 JSON + PNG 文件，可以直接备份、直接删。
- **凭证加密存放**：API Key 经系统级加密（Windows 下是 DPAPI）保存，界面只显示掩码，日志里不出现明文。
- **没有遥测**：不上报使用数据，不发统计数据。
- **外发只有两处**：音频流发给所选识别服务商；问题文本与知识库命中片段发给所选模型服务商。除此之外没有第三个出口。
- **屏幕共享保护是尽力而为**：它排除的是系统级画面捕获。手机拍屏、外接采集卡不在防护范围内。
- **它只给提示，不代答**：没有任何自动发言、自动点击或替你参加会议的能力。

使用实时提示、录音、系统音频或屏幕捕获前，请确认符合面试方规则、当地法律与第三方服务条款。

## 已知限制

- 只有 Windows x64 版本。
- 截图问答需要支持图片输入的模型：DeepSeek 的 `deepseek-flash` **支持识图**，`deepseek-v4-pro` 是纯文本模型，选中后者时截图问答会明确提示更换模型。
- **关于截图问答**：本工具默认不包含本地中文 OCR 功能。使用纯文本模型（如 `deepseek-v4-pro`）时，建议直接复制题目文本粘贴；无法复制的题目，推荐使用 QQ / 微信自带的截图提取文字功能，或切换到支持视觉的多模态模型。
- 系统音频捕获要求正在发声的应用使用**默认输出设备**，否则可能录不到。
- 说话人判定 v0 是**实验性功能，默认关闭**：按最近 2 秒双路能量峰值做二元判断，不区分多个面试官。外放场景已验证会降级为 unknown；戴耳机的主路验收仍挂起。出现回答不触发时请关闭此项。
- 音频默认不采集；开始识别时通常选「系统音频」——只有这一路进 ASR，另一路仅在开启门控时用于测电平。
- BM25 兜底默认关闭，开启后可能引入少量无关条目。
- ASR 影子纠错只记录疑似错词，不修改提示词里的原文。
- 豆包热词上限约 100 tokens，超出的按顺序截断。
- **静默安装**：`/S` 请在 PowerShell 或 CMD 中执行；Git Bash 会把它当路径转换。静默安装失败时可直接双击使用向导，或改用 portable 版。
- **命令行启动**：部分 IDE / 工作台会注入 `ELECTRON_RUN_AS_NODE=1`，此时 GUI 进程会以 Node 模式启动并静默退出。双击启动不受影响；命令行启动前请清除该变量。

更多故障排查见 [故障排查](docs/TROUBLESHOOTING.md)。

## 项目结构

```text
resources/presets/            # 内置只读面经资料
src/
├── main/                      # main process
│   ├── index.ts               # entry: single instance, permissions, global hotkeys, tray
│   ├── windows.ts             # main window / overlay / region picker
│   ├── ipc.ts                 # IPC handlers and high-level orchestration
│   ├── capture.ts             # screenshots and scaling
│   ├── ai/                    # provider adapters and prompt assembly
│   ├── asr/                   # Volcano V3 protocol / VAD state machine / Whisper segmentation
│   ├── knowledge/             # file, web and GitHub import
│   ├── search/                # web search for company research
│   └── store/                 # data, settings, credentials, screenshots
├── preload/                   # contextBridge allowlist
├── renderer/                  # three entries: main window / overlay / region
└── shared/                    # shared by both processes
    ├── promptTypes.ts         # question types, char budgets, trimming
    ├── kbMatch.ts             # knowledge-base matching
    ├── followupBudget.ts      # follow-up depth and challenge budget
    ├── phonemeCorrector.ts    # shadow ASR correction
    ├── speakerGate.ts         # dual-channel energy gating
    ├── prepPlan.ts            # one-click prep parsing
    ├── kbLimits.ts            # knowledge-base limits
    ├── stealth.ts             # content protection policy
    ├── mock.ts                # four-dimension mock-interview scoring
    ├── utterances.ts          # transcript classification and dedup
    ├── hotwords.ts            # glossary parsing and token budget
    └── export.ts              # export formats
```

## 技术栈

| 模块 | 技术 |
| --- | --- |
| 客户端 | Electron 45、React 18、TypeScript 5.9、TailwindCSS 3.4 |
| 音频 | Web Audio API、Chromium loopback |
| 语音识别 | 火山引擎流式 ASR（V3）、Whisper API |
| 截图 | Electron desktopCapturer |
| 文档解析 | pdfjs-dist、自研 ZIP 解析器（DOCX） |
| 存储 | JSON 文件（零原生依赖）+ 系统级凭证加密 |
| 外部模型 | Ollama、DeepSeek、OpenAI、Claude、Gemini、火山方舟 |
| 构建 | electron-vite 2.3、electron-builder 25 |

## 开发与测试

```bash
node _qa/unit/run.cjs          # legacy 断言集，1052 条
npm run test:unit              # Vitest，shared 层纯函数，223 条
npm run build && npm run test:e2e
```

**干净克隆后先恢复测试环境**（`dist/` 与 `node_modules/` 都不入库）：

```bash
npm ci
npm --prefix _qa/tools install
npm run typecheck && npm test
```

Vitest 装在 `_qa/tools/` 私有目录、不进根依赖树：根 `package-lock.json` 曾锁着 registry 上不存在的 `@types/unist@2.0.12`，任何 `npm i` 都 ETARGET；现已锁到真实存在的 2.0.11。

单测用 esbuild 把 `tests.ts` 连同真实源码模块打成 CJS 再跑；e2e 用 Playwright 驱动真实 Electron，AI 全部走 `127.0.0.1` 本地 Stub，不会误打真实 API。架构细节见 [项目概览](docs/PROJECT-OVERVIEW.md)。

发版前的人工验证脚本（输出写到 `_qa/data/`）：

| 脚本 | 用途 | 网络 |
| --- | --- | --- |
| `_qa/manual/kv-cache-ab.js` | 前缀缓存 A/B（约 6 次请求） | 需要真实 Key |
| `_qa/manual/real-api-smoke.js` | 一键备战 + 首句量化 + 胶囊 | 需要真实 Key |
| `_qa/manual/review-ui-smoke.js` | 复盘面板 + 一键入库（隔离数据） | 需要真实 Key |
| `_qa/manual/kb-recall.js` | 20 条隐晦问题漏召率 | 不需要 |
| `_qa/manual/real-preset-smoke.cjs` | 内置面经：自我介绍 + 行为面真实冒烟（隔离数据） | 需要真实 Key |
| `_qa/manual/build-asr-samples.js` + `phoneme-correct.js` | 纠错离线评估 | 不需要 |
| `_qa/manual/ocr-winrt.js` | WinRT OCR 桥接与中英识别评估 | 不需要 |

README 里的截图由 `node _qa/e2e/run.cjs screenshot-main.js` 用一次性临时数据生成，不碰真实数据。

## 许可

[package.json](package.json) 声明 MIT，但仓库目前没有 `LICENSE` 文件。若要把源码对外分发，建议先补一份 MIT 许可证原文，并把 README 徽章与许可证文件对齐；仓库内部使用不受影响。

## 下一步

先按[快速开始](#快速开始)跑起来；遇到问题看[故障排查](docs/TROUBLESHOOTING.md)；版本变更与实测数字见[更新日志](CHANGELOG.md)。
