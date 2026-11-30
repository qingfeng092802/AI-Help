# 前端比对报告：pennyzhaozhao/AI-interview-Assistant ↔ 本项目（AI-interview-Assistant-Windows）

日期：2026-11-29
远端克隆位置：`C:\Users\15539\AppData\Local\Temp\ia-upstream-frontend`（`git clone --depth=1`，只读；未安装依赖、未构建、未修改本项目任何代码）
远端版本依据：`README.md` / 最新 tag `v1.3.0`（`962bc2a`，2026-11-24）

---

## 0. 先说要紧的一句：口径与一个前提

**远端没有 Web 前端。** 它的"前端"是两套原生 UI：

- Windows：**WPF XAML** —— `Windows platform/src/InterviewAssistant.App/`
- macOS：**SwiftUI** —— `InterviewAssistant/*.swift`
- `website/` 只是官网宣传页，不是应用界面

本项目是 React（`src/renderer`），所以本文所有比对都是 **XAML ↔ TSX** 的跨栈比对。凡是"布局差异"，有一部分是**平台能力差异**（WPF 有原生窗口阴影/DPI 位图缓存，Electron 没有对应物）而不是设计缺陷，已在表里单独标注。

**视觉风格不在差距清单里。** 本项目 `src/renderer/src/styles.css:12-19` 的暗色 token 与远端 `DESIGN_SYSTEM.md:9-20` 的色板**逐字相同**：

| token | 远端 DESIGN_SYSTEM.md | 本项目 styles.css:12-19 |
| --- | --- | --- |
| Background | `#0B1020` | `--app-bg: 11 16 32` |
| Surface | `#111827` | `--app-surface: 17 24 39` |
| Surface Hover | `#1E293B` | `--app-surface-2: 30 41 59` |
| Text Primary | `#F8FAFC` | `--app-text: 248 250 252` |
| Text Secondary | `#94A3B8` | `--app-muted: 148 163 184` |
| Primary | `#6366F1` | `--app-accent: 99 102 241` |
| Primary Hover | `#4F46E5` | `--app-accent-soft: 79 70 229` |

`tailwind.config.js` 的注释也直接写「对齐原项目 DESIGN_SYSTEM.md 的语义色板」，且额外做了**浅色主题**（`styles.css:25-32`），远端是 `Themes/DarkTheme.xaml` + `Themes/LightTheme.xaml` 两套。

**结论：视觉体系同源，不需要补。真正要补的是「信息架构」和「缺的交互入口」。**

---

## 1. 页面清单：远端

导航只有 5 项（`Windows platform/src/InterviewAssistant.App/ViewModels/MainViewModel.cs:31-38`），标题走 `LocalizationManager.Text(Key)`（`:118`）→ **全 UI 有 i18n**。

| # | 页面 | 文件 | 布局与主要控件 | 核心交互 |
| --- | --- | --- | --- | --- |
| 1 | 外壳 | `MainWindow.xaml:1-108` | 无边框自绘（`WindowChrome` CaptionHeight 46 / CornerRadius 20）；标题栏 + 左 sidebar（**可折叠**，`:90-91`）+ 内容区 + 右上 700×700 光晕 `Ellipse`（`:99`） | `ToggleSidebarCommand`;导航 `ItemsControl ItemsSource={Binding NavigationItems}`（`:73-83`） |
| 2 | Interview（首页） | `Views/HomeView.xaml:1-74` | ScrollViewer + StackPanel Margin 32；3 张 `CardStyle` 卡：①Start Interview / Mock Interview / 知识库选择器（3 个并排按钮，`:20-40`）②Role：`Target role` + `Job description`(Height 170) ③Company Introduction：`Company Name` + `Company Website` + **`Parse Website` 按钮**（内嵌 spinner）+ `Company Notes`(190) + **Markdown 实时预览**（`:64-67`） | 首页触发 Mock 全屏层（`:29-30` + `MainWindow.xaml:104-106` `MockInterviewHost` ZIndex 50） |
| 3 | Director Mode | `Views/DirectorView.xaml:1-82` | 独立深色 token；左右两栏：左「YOUR IP ADDRESS」+「ENTER HOST IP ADDRESS」+ Connect + 状态点；右「WEB CONTROLLER」**142×142 二维码** + `http://<ip>:9999` + 同 Wi-Fi 说明；下方「QUESTION」上一题/下一题 + 当前题 25px；「SEND MARKDOWN CONTENT」 | 手机扫码（无需装 App）远程看题 / 发 Markdown 到提示板 |
| 4 | Knowledge Base | `Views/KnowledgeView.xaml:1-328`（VM 41KB） | **左右两栏**。左：库列表 + Select All / Delete Selected + 每项 Duplicate/Delete + `New Knowledge Base`。右：**五个结构化分区** —— ①Resume（**拖拽上传 PDF/Word** + AI 摘要 + Edit/Replace/Copy/Delete/RegenerateSummary，`:141-174`）②Skills（标签 + `Extract skills from the resume`，`:180-208`）③Projects (GitHub)（`:219-252`）④Materials（Upload File / New note / **New Q&A bank** / Import link，`:260-290`）⑤Custom instructions（`:315-321`）；顶部还有本地索引 `Rebuild index`（`:114-119`） | 右侧编辑自动保存；折叠卡片 "Show all"，**全文永远被使用**（`:292`） |
| 5 | History | `Views/HistoryView.xaml:1-238` | `History Type` 筛选（Formal/Mock，`:25-38`）+ Select All / Delete Selected（`:62/:74`）；Conversation 区；**`Export Evaluation PDF`（仅模拟）**（`:184-187`）；**可编辑 Conversation title**（`:190-192`）；**Summary / Strengths / Improvement Suggestions 三段评语**（`:200/:217/:219`）；QUESTION/ANSWER 卡 + 双击看截图（`:228-236`） | `:238` 注释：评分/反馈只存在于模拟面试，正式面试只显示问答 |
| 6 | Settings | `Views/SettingsView.xaml:1-396`（VM 29KB） | **左侧分组列表 + 右侧二级页**。一级：APPEARANCE（Language / Mode）/ DATA STORAGE（Storage Location + Choose folder / Mock Interviewer Language / Interviewer Speech Language / Organize uploaded resumes with AI / Pause before answering）/ API Configure / Keyboard Shortcuts / Screenshot Mode / Preset Region / Manual Selection / **Hide prompter during screen sharing** / SPEAKER RECOGNITION（Set Up Voices）/ SUPPORT（Report a Problem）/ ABOUT | 二级页：`API Configuration`（`:207-245`，Speech Recognition 与 LLM 分两块，**明确写 Windows 本机识别无需凭据**）/ `Voices`（`:248-265`，声纹 + Recognition Sensitivity）/ `Keyboard Shortcuts`（`:269-296`，Action/Shortcut **表格** + Restore Defaults）/ `About`（`:302-355`）/ `New Feedback`（`:363-396`，可附诊断日志 + 图片） |
| 7 | 提示板 | `Windows/PrompterWindow.xaml:1-113` | 岛状深色 + 细药丸滚动条（`:22`）。`QuestionText`（`:43`）+ **上一题 `PreviousButton`（`:51`）/ 下一题 `NextButton`（`:61`）** + `PreparingText`（`:58`）。工具条：Screenshot / **CodeButton（代码模式）** / Audio / **AiKnowledgeButton** / Mode / **MoreButton（溢出菜单）** / Close（`:71-90`）。截图子态三键：**Add / Finish / Discard（连续多图再成稿）**（`:82-84`）。**代码语言输入 + 快捷语言按钮 python/cpp…**（`:109/:113`） | `:69` 注释「intentionally have no WPF ToolTips」+ `.xaml.cs:98` 拦 `ToolTipOpeningEvent`（防共享屏幕泄露） |
| 8 | 模拟面试 | `Windows/MockInterviewWindow.xaml:1-275` | 五态：Header → Generating questions → **Interview**（Interviewer 提问 + **Replay 回放** + **Start Recording 录音作答** + Clear + Submit Answer）→ Evaluating → **Results**（Score / Interview Evaluation / Strengths / Improvements / Question Review：Your Answer / AI Deep Feedback / Suggested Answer）→ Error | `:161`「Edit the transcript before submitting. **No AI help is shown during mock interviews.**」**→ 语音作答，不是打字** |
| 9 | 模拟面试设置 | `Windows/MockInterviewOptionsWindow.xaml:14-43` | 极简：只有一个题量 stepper（`−` / CountBox 默认 6 / `+` / 「题」）+ 范围提示「3–10」 | 取消 / 确定 |
| 10 | 条目编辑 | `Windows/KnowledgeEntryEditorWindow.xaml:14-45` | `Source title` / `Project description` / `Content` + Markdown 快捷提示 | Cancel / Save |
| 11 | 问答题库编辑 | `Windows/QuestionBankEditorWindow.xaml` | 独立窗口（v1.3.0 新增） | — |
| 12 | 区域选择 | `Windows/RegionSelectionWindow.xaml:1-?`（1026B） | 极简截图选区浮层 | — |

---

## 2. 页面清单：本项目

入口 3 个 HTML（`src/renderer/index.html` / `overlay.html` / `region.html`），主窗 6 页由 `src/renderer/src/App.tsx:52-66` 的 `page` 切换；导航在 `src/renderer/src/components/Sidebar.tsx:21-84`。

| # | 页面 | 文件 | 布局与主要控件 | 核心交互 |
| --- | --- | --- | --- | --- |
| 1 | 外壳 | `App.tsx:50-69` / `Sidebar.tsx:106-153` | `drag-region h-10` + 左 sidebar **固定 `w-[240px]`（不可折叠）** + `<main>`；底部提示板开关 | 订阅 `data:changed` / `settings:changed` / `shortcut:screenshot`（`App.tsx:32-44`） |
| 2 | 面试准备（setup） | `pages/SetupPage.tsx:281-657` | ①目标岗位与 JD（**含候选人简历 textarea**，`:314`）②**一键生成自我介绍**（`:326-376`）③**一键备战**（约 30 热词 + 押题知识库，`:381-419`）④公司信息 + **生成公司调研**（`:423-492`，Markdown 渲染调研摘要）⑤为本场面试选择资料：内置资料（带「系统预置/待补充」徽标）+ 我的知识库（全选 / 同名徽章）⑥开始面试 / 结束面试 / 知识库 ⑦最近记录 3 条 | `presets` 复选框有副作用说明（`:531-532`） |
| 3 | 模拟面试（mock） | `pages/MockPage.tsx:161-*` | 目标岗位 + JD + **题量选项按钮**（`:200`）+ **难度 easy/normal/hard**（`:217`）+ **考哪些知识库**（`:234`）→ 过程态（作答 textarea + Ctrl+Enter，`:483`）→ 报告态（**面试报告** + 强项 / 待改进 / 逐题回顾，`:599-683`） | 打字作答 |
| 4 | 知识库（knowledge） | `pages/KnowledgePage.tsx:229-535` | **三栏** `grid-cols-[280px_minmax(0,1fr)_minmax(0,420px)]`（`:241`）：库列表 / 条目列表 + 搜索 + **粘贴网页或 GitHub 链接**（`:353`）/ 条目编辑器（标题 / **别名** / 正文 / **verbatim 原样输出开关**，`:441`） | 超字数告警（`:397-402`）；同名库徽章（`:271-278`） |
| 5 | 历史（history） | `pages/HistoryPage.tsx:215-535` | 左列表 + 搜索；右详情：标题 + 分数 pill + **导出多格式下拉**（`:240-289`）+ **生成复盘报告**（`:291-298`）+ 删除；**复盘报告面板**（逐题「已命中/未命中知识库」+ **一键入库**，`:310-353`）；**候选人自述（已忽略，AI 未作答）**（`:357-370`）；逐题卡含 **`ASR 疑似错词`**（`:390-398`）+ DimensionBars + 点评 + **看示范答案**折叠（`:447-456`） | 无批量删除、无标题编辑、无三段评语分段 |
| 6 | 提示板设置（overlay） | `pages/OverlayPage.tsx:75-215` | **9 项热键速查文字表**（`:84-108`）；当前状态；屏幕共享隐藏（默认开）；说话人判定 + **自答过滤四档**（`:164-172`）；兼容模式 | 热键说明是**纯文本**，不是可改的表格 |
| 7 | 设置（settings） | `pages/SettingsPage.tsx:434-1274` | **单页滚动**，9 个 Section：外观 / API 配置（服务商卡片 + 模型 + 地址 + Key + 联网搜索 + 语音识别含 Whisper 全参数与热词/误听纠正）/ 截图 / 提示板（热键、字号、不透明度、宽高、静音判定）/ 数据存储 / 高级（大库检索、BM25）/ 关于 | 「界面语言」带 `title="暂未生效"`（`:460`）→ **i18n 未落地** |
| 8 | 悬浮板（overlay window） | `overlay/OverlayApp.tsx`（73KB） | 100px 以内：麦克风/系统音频/静音 三键（`:1378`/`:1511`）、截图问答（`:1533`）、置顶（`:1547`）、收起（`:1561`）、关闭（`:1573`）、**急救卡**（`:1760`）、拖拽调尺寸（`:1776`） | 无 tooltip（`title=` 已全删）；**无上一题/下一题、无代码语言选择、无 More 菜单** |
| 9 | 区域选择 | `region/RegionApp.tsx`（2.6KB） | 截图选区浮层 | 同远端 |

---

## 3. 逐页 / 逐功能比对表

列说明：**建议与优先级** —— 成本按小/中/大，优先级高/中/低；"补"=照远端做，"改"=本项目已有但形态不同，"不补"=明确不做并给理由。

| 维度 / 页面 | 远端仓库 | 本项目 | 差异 | 建议与优先级 |
| --- | --- | --- | --- | --- |
| **技术栈与渲染** | WPF + XAML（`Themes/DarkTheme.xaml` 31KB + `LightTheme.xaml` 31KB），原生窗口阴影/DPI 位图缓存（`Infrastructure/CardRenderCache.cs:6-13`） | Electron + React 18 + Tailwind（`tailwind.config.js` 语义色板走 CSS 变量） | 栈不同；**视觉 token 已同源**；远端 `CardRenderCache` 是 WPF DPI 缓存，React 无对应物 | **不补**（无收益） |
| **视觉风格** | `DESIGN_SYSTEM.md:9-104`（色板/字号/圆角/间距/组件规格/Linear-Cursor-Raycast 风格） | `styles.css:12-32` 七 token 逐字相同 + 浅色主题；`tailwind.config.js` 圆角 12/16/20 对齐 | **无实质差异** | 不补 |
| **导航信息架构** | 5 项（`MainViewModel.cs:31-38`）+ sidebar **可折叠**（`MainWindow.xaml:90-91`） | 6 项（`Sidebar.tsx:21-84`，多一个「提示板」页）+ sidebar **固定 240px 不可折叠**（`Sidebar.tsx:106`） | 本项目多一页；少折叠能力 | **改**：加折叠（成本小 / 优先级低） |
| **首页 / 面试准备** | `HomeView.xaml:1-74`：只有 Role / JD / Company Name / Website + **Parse Website 独立按钮** / Notes + **Markdown 实时预览** | `SetupPage.tsx:281-657`：**多出**「一键生成自我介绍」「一键备战（热词+押题）」「生成公司调研」「内置资料 + 知识库勾选」「最近记录」；简历在首页 | **本项目明显更强**；缺远端两处小交互：`Parse Website` 独立按钮、Notes 的**实时** Markdown 预览（本项目是生成后才渲染） | **改**（成本小 / 优先级低）：Notes 加实时预览；`Parse Website` 合并进「生成公司调研」已有逻辑即可 |
| **Director Mode（局域网遥控）** | `DirectorView.xaml:1-82`：本机 IP + 目标 IP 连接、**142×142 二维码**、`http://<ip>:9999` 手机端 Web 控制器、上一题/下一题、发 Markdown 到远端提示板 | **完全没有** | 远端独有的大功能 | **不补（默认）**：需要 HTTP 服务端 + 二维码库 + 手机 Web 页，成本大，且与「本地优先、单人自用」定位冲突；除非有"别人帮我看题"的真实场景 |
| **知识库：数据结构** | 五分区：Resume（**拖拽上传 PDF/Word + AI 摘要 + Regenerate**）/ Skills（**从简历提取**）/ Projects(GitHub) / Materials（Upload File / New note / **New Q&A bank** / Import link）/ Custom instructions | 扁平 `KnowledgeEntry{title, content, aliases, verbatim}`（`pages/KnowledgePage.tsx:441` 只有 verbatim 开关）；**无分区、无 kind、无上传** | 远端是"结构化候选人档案"，本项目是"条目集合" | **不补**（成本大）：本项目「粘贴纯文本简历 + JD」已覆盖 90% 场景；**唯一值得补的是 Q&A bank 录入入口**（见下） |
| **知识库：Q&A bank** | `Windows/QuestionBankEditorWindow.xaml` + `Services/QuestionBankService.cs`（主问题 + 追问数组），条目在 RAG 里一题一块 | 无录入入口；但 **`src/shared/preparedAnswers.ts` 已能消费**（标题写成问句的条目会被当稿子） | 能力已存在、**入口缺失** | **补**（成本小-中 / 优先级高）：知识库加「新建问答卡」按钮（问题/答案/追问三个框），存成 `title=问题, content=答案` 即可复用现有 preparedAnswers 链路，**不需要新数据类型** |
| **历史：批量操作** | `HistoryView.xaml:62/:74` Select All / Delete Selected | 只能单条删（`HistoryPage.tsx:300-306`） | 缺批量 | **补**（成本小 / 优先级中） |
| **历史：标题与评语** | `:190-192` 可编辑 Conversation title；`:200/:217/:219` **Summary / Strengths / Improvement Suggestions 三段** | 标题只读；`feedback` 一段文本 | 缺可编辑标题、缺三段分段 | **补**（成本小 / 优先级中高）：`session.strengthsText` / `improvementsText` 已存在（`MockPage.tsx:586-587` 已在用），历史页只差按行分段渲染 |
| **历史：导出** | `Export Evaluation PDF`（仅模拟面试，`:184-187`） | **导出多格式下拉**（`HistoryPage.tsx:240-289`，`EXPORT_FORMATS`） | 本项目更全 | 不补 |
| **历史：复盘洞察** | 无「逐题命中知识库」「一键入库」「ASR 疑似错词」「看示范答案」 | `HistoryPage.tsx:310-353` / `:390-398` / `:447-456` 全有 | **本项目明显更强** | 不补 |
| **模拟面试：作答方式** | `MockInterviewWindow.xaml:141/:152` **Replay 回放 + Start Recording 录音**，`:161` 明确「No AI help is shown」 | `MockPage.tsx:483` 打字 textarea + Ctrl+Enter | 交互本质不同 | **补**（成本中 / 优先级中高）：ASR 全链路已具备（`overlay/useAudioCapture.ts`），加一个「按住说」按钮 + 转写回填即可；打字与真实面试差距太大 |
| **模拟面试：设置项** | `MockInterviewOptionsWindow.xaml:14-43` **只有题量 3–10** | 题量 + **难度三档** + **知识库选择** | 本项目更多 | 不补 |
| **模拟面试：报告** | `Results`：Score / Evaluation / Strengths / Improvements / Question Review(Your Answer / AI Deep Feedback / Suggested Answer) | 报告 + 强项 / 待改进 / 逐题回顾（`MockPage.tsx:599-683`） | 近似，本项目逐题有悬浮评分条 | 不补 |
| **设置：信息架构** | **左侧分组 + 右侧二级页**（`SettingsView.xaml:207-396` 五个二级页） | **单页滚动 51KB**，9 个 Section（`SettingsPage.tsx:434-1274`） | 本项目一页到底，找「Whisper API 地址」要滚过 600 行 | **补**（成本中 / 优先级高）：拆成左侧列表 + 右侧面板（外观/API/语音/截图/提示板/数据/高级/关于），视觉层不动 |
| **设置：快捷键** | `:269-296` **Action/Shortcut 表格** + `Restore Defaults` | `OverlayPage.tsx:84-108` 九项热键**只是文字说明**；只有截图 + 语音源两个可改（`SettingsPage.tsx:946/:983`） | 本项目 9 个热键**不能改也不能查表** | **补**（成本小-中 / 优先级高）：先把 9 项做成只读表格（数据现成），再逐步开放为可改 |
| **设置：i18n** | 全 UI `LocalizationManager.Text(Key)`（`MainViewModel.cs:118`） | 「界面语言」带 `title="暂未生效"`（`SettingsPage.tsx:460`） | 本项目 i18n 是**假开关** | **补**（成本大 / 优先级低）：整层抽象改造，单独立项 |
| **设置：声纹** | `Voices` 二级页：声纹注册 + `Recognition Sensitivity`（`:248-265`） | `OverlayPage.tsx:147` 只有一个「忽略候选人自己说话」开关 + 自答过滤四档 | 远端是引擎级声纹，本项目是启发式 | **不补**：引擎成本（CAM++ 28MB + onnx ABI）已评估过，不值；本项目改用「内容判定兜底」方向正确 |
| **设置：反馈/隐私** | `New Feedback`（附诊断日志 + 图片）、Privacy Policy、Terms（`:302-396`） | 无 | 缺 | **不补**：依赖 Cloudflare Worker，与本地优先冲突（此前已判） |
| **ASR：本机离线** | `API Configuration` 明确「**Windows on-device recognition requires no credentials**」（`:213-232`） | 只有 volcano 云端 + whisper 云端 HTTP（`src/main/asr/index.ts:543`） | 本项目无真正离线引擎（R15 缺口） | **可选补**（成本中大 / 优先级中）：先把文档写好（填本地 faster-whisper-server 地址即可），再考虑内嵌引擎 |
| **提示板：题面漫游** | `PrompterWindow.xaml:51/:61` 上一题 / 下一题按钮 | 无 | 缺（紧张时最有用） | **补**（成本小 / 优先级中高）：`recentTurns` 已有，加两个 30×30 按钮即可 |
| **提示板：代码模式** | `:73 CodeButton` + `:109 CodeLanguageInput` + `:113` 快捷语言按钮 | `buildQuestionPrompt` 有 `codeLanguage` 参数（`prompts.ts:1696`）但**提示板无 UI** | 能力在、入口缺失 | **补**（成本小 / 优先级中）：一个语言下拉 + 一个小开关 |
| **提示板：截图多图** | `:82-84` Add / Finish / Discard（连续加图再成稿） | 单张截图问答（`OverlayApp.tsx:1533`） | 缺连续多图 | **补**（成本小-中 / 优先级中） |
| **提示板：溢出菜单** | `:78 MoreButton`（收起次要按钮） | 全部平铺 | 缺 | **补**（成本小 / 优先级低） |
| **提示板：AI 知识库按钮 / Mode** | `:76 AiKnowledgeButton`、`:77 ModeButton` | 无对应（知识库在设置里勾） | 缺 | 不补（本项目走设置页勾选，链路已闭环） |
| **提示板：急救/纠偏** | 无 | Alt+1..4 急救卡、Alt+E 极速纠偏、Alt+X 静默中止、Alt+Shift+R/D/M/S/X（`OverlayPage.tsx:84-108`） | **本项目明显更强** | 不补 |
| **防泄露（tooltip）** | `:69-71` 无 ToolTip + `.xaml.cs:98` 拦 `ToolTipOpeningEvent`；`CaptureExclusion.cs` 对 ToolTip/ContextMenu 弹窗单独排除 | `OverlayApp.tsx` 三处 `title=` 已全删（`1340aad`）；默认开内容保护 + 真机 PoC（`4357fde`） | **已对齐，且本项目有像素级实测证明** | 不补 |
| **空窗/错误态** | 各页有 `No knowledge bases yet.` / `No interview history yet.` / `Mock Interview Failed + Retry` | 有中文空态 + Toast；截图问答有视觉降级重试（`src/shared/visionFallback.ts`） | 近似 | 不补 |

---

## 4. 最值得做的 3–5 条（可直接排期）

### ① 设置页拆成「左侧列表 + 右侧二级页」（优先级高 / 成本中）

**理由**：`SettingsPage.tsx` 单文件 51KB / 840 行、9 个 Section 一页滚到底。远端同类页面是 `SettingsView.xaml:207-396` 的五个二级页，每页只装一类事。本项目最痛的不是功能少，是**功能找不到** ——「Whisper API 地址」「术语表」「误听纠正」这些参数埋在 `:661-924` 的中间段。
**落地**：新增 `pages/settings/` 目录，把现有 Section 拆成 8 个子组件按 key 懒渲染；页面顶部左侧列表复用 `Sidebar.tsx` 的 `NAV_ITEMS` 样式（不引入新组件库）。**只动结构与导航，不动任何 Field 的文案与语义**，回归靠现有 `tests/settings-*.test.ts`。

### ② 快捷键总表（优先级高 / 成本小）

**理由**：本项目已有 **9 个热键**（`OverlayPage.tsx:84-108`），但只有两个可在设置里改（`SettingsPage.tsx:946 screenshot`、`:983 语音源`），其余 7 个**只以一句中文说明存在**。远端 `SettingsView.xaml:269-296` 是 `Action | Shortcut` 表格 + `Restore Defaults`。
**落地**：把 `OverlayPage.tsx:84-108` 那段文字数组提成 `src/shared/hotkeys.ts` 的 `HOTKEY_TABLE`（7 项只读，2 项读设置），在设置页渲染成表格。零新依赖，**半天内完成**，且立刻能作为"热键可配置化"的第一步。

### ③ 知识库加「新建问答卡」入口（优先级高 / 成本小-中）

**理由**：`src/shared/preparedAnswers.ts`（504 行）+ `ipc.ts` 的 `preparedCandidates` 链路**已经完整跑通并做过真实 API 验证**（有稿 4/4 命中、换说法也 4/4），但用户**没有录入入口** —— 现在只能把条目标题手工写成问句（`entryToPrepared` 靠 `INTERROGATIVE_TITLE` 猜）。远端有独立的 `QuestionBankEditorWindow.xaml` + `Services/QuestionBankService.cs`（主问题 + 追问数组）。
**落地**：`pages/KnowledgePage.tsx` 加「新建问答卡」按钮，弹三框（问题 / 答案 / 追问，追问多行）。**不新增数据类型**：存成 `title=问题`、`content=答案`，追问按「Q: …\nA: …」追加到 content，`parseQaMaterial` 已能解析这个格式。这样零 schema 迁移、零迁移风险。

### ④ 模拟面试支持语音作答（优先级中高 / 成本中）

**理由**：远端是 `Replay + Start Recording`（`MockInterviewWindow.xaml:141/:152`），本项目是打字（`MockPage.tsx:483`）。模拟面试的全部意义是练**开口**，打字练的是写。本项目已有完整 ASR 链路与双路采集（`overlay/useAudioCapture.ts`），复用成本远低于从零做。
**落地**：`MockPage.tsx` 作答区加「按住说话」按钮（复用 `useAudioCapture` 的 mic 通道 + `asr:pushAudio`）→ 转写结果填进现有 textarea（保留可编辑，符合远端「Edit the transcript before submitting」）→ 仍用现有 `Ctrl+Enter` 提交。不改评分链路。

### ⑤ 历史页三段评语 + 可编辑标题 + 批量删除（优先级中高 / 成本小）

**理由**：三项都是远端有、本项目缺，且**后端数据已就绪**：`session.strengthsText` / `improvementsText` 已在 `MockPage.tsx:586-587` 按行 split 渲染，历史页却没展示；`database.updateSession` 已能改标题；删除已有单条 handler，批量只是循环。
**落地**：`pages/HistoryPage.tsx` 详情区插入「强项 / 待改进」两个列表（复用 MockPage 的渲染代码，提取成共享组件）；标题换成 inline input + blur 保存；列表加 checkbox + 全选。

---

## 5. 明确不补（避免以后重复讨论）

| 项 | 理由 |
| --- | --- |
| Director Mode 局域网遥控 | 需 HTTP 服务端 + 二维码 + 手机 Web 页；与"本地优先、单人自用"定位冲突；成本大 |
| 知识库五分区 + 简历 PDF/Word 拖拽解析 | 成本大；本项目「粘贴纯文本简历 + JD」已够用；RAG 侧已判不做向量化 |
| 声纹引擎（Voices + Sensitivity） | CAM++ 28MB + onnx ABI + 注册流程；本项目「内容判定兜底」方向已被实测证明有效（438 条真数据误伤 0.7%） |
| 反馈中心 / 日志上传 | 依赖 Cloudflare Worker，与本地优先冲突 |
| `CardRenderCache` | WPF 特有的 DPI 位图缓存，React 无对应物 |
| 全 UI i18n | 成本大（整层抽象），应单独立项而不是夹在 UI 迭代里 |

---

## 6. 未确认项（不猜）

1. **远端 `QuestionBankEditorWindow.xaml` 的具体字段**：文件存在（4682B），但 `loc:Loc Key` 提取为 0 条（可能用 `x:Name` + code-behind 直接赋值），未逐行读，故本报告只写"存在独立编辑器窗口"，不写字段。
2. **远端 `website/` 是否值得参考**：未读。它是官网宣传页，与应用界面无关，判断不影响本报告结论。
3. **远端 macOS SwiftUI 端的页面差异**：`InterviewAssistant/*.swift` 未读（本任务范围是"前端页面"，且本项目对应的是 Windows 端原版）。若需要 macOS 端比对，需另开一轮。
4. **远端 `Windows on-device recognition` 的实际引擎**：只从 UI 文案（`SettingsView.xaml:213-232`）确认"无需凭据"，未读其 ASR provider 实现，故本报告标"可选补"而非"可移植"。
5. **本项目 `界面语言` 开关的真实生效范围**：`SettingsPage.tsx:460` 的 `title="暂未生效"` 是作者自述，未验证是否部分生效。

---

## 7. 复现方式

```powershell
# 远端（只读）
git clone --depth=1 https://github.com/pennyzhaozhao/AI-interview-Assistant.git "$env:TEMP\ia-upstream-frontend"
# 远端前端根目录
#   Windows platform\src\InterviewAssistant.App\   <- WPF
#   InterviewAssistant\                            <- SwiftUI
#   DESIGN_SYSTEM.md                               <- 设计 token（与本项目 styles.css 同源）

# 本项目
#   src/renderer/src/pages\*.tsx   src/renderer/src/components\Sidebar.tsx
#   src/renderer/src/overlay\OverlayApp.tsx        src/renderer/src/styles.css
```