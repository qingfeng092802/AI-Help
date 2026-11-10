# InterviewAssistant · Windows 版 项目概览

> 一个跑在 Windows 上的实时面试辅助桌面应用：把面试官的语音实时转成文字，交给大模型生成一段可以直接说出口的回答，显示在屏幕顶部一块不抢焦点、不进录屏的悬浮提示板上。

本文是**项目级说明**，讲清楚它是什么、能做什么、用了什么技术、内部怎么组织。安装步骤、常见故障排查、具体踩坑记录见根目录 [`README.md`](../README.md)。

---

## 目录

- [1. 项目定位](#1-项目定位)
- [2. 使用场景](#2-使用场景)
- [3. 功能清单](#3-功能清单)
- [4. 技术栈](#4-技术栈)
- [5. 系统架构](#5-系统架构)
- [6. 关键实现](#6-关键实现)
- [7. 数据模型](#7-数据模型)
- [8. 工程质量](#8-工程质量)
- [9. 已知限制与未实现](#9-已知限制与未实现)
- [10. 快速开始](#10-快速开始)
- [11. 合规提示](#11-合规提示)

---

## 1. 项目定位

| 项 | 内容 |
| --- | --- |
| 产品形态 | Windows 桌面应用（Electron），单机运行，不依赖自建服务端 |
| 代码来源 | [pennyzhaozhao/AI-interview-Assistant](https://github.com/pennyzhaozhao/AI-interview-Assistant)（macOS/iOS，SwiftUI）的 **Windows 重写版** |
| 重写原因 | 原版依赖 SwiftUI / SwiftData / AppKit / ScreenCaptureKit / Apple Speech，这些框架在 Windows 上不存在，无法通过改代码移植 |
| 保留内容 | 产品逻辑、提示词设计、数据模型字段、视觉规范 |
| 规模 | `src/` 下 76 个文件；其中 `ipc.ts` / `prompts.ts` / `promptTypes.ts` / `kbMatch.ts` 四件已超 6600 行 |
| 许可证 | MIT |

**它不是「语音转文字工具」，也不是「题库」。** 核心链路只有一条：听到问题 → 判断这是不是一个真问题 → 生成一段口语化、能直接念出来的回答 → 显示在不影响面试的窗口里。

---

## 2. 使用场景

```
面试前                面试中                        面试后
─────┬──────────────────┬─────────────────────────────┬──────
     │                  │                             │
填岗位 + JD        系统音频识别面试官语音          历史记录回看
导入知识库         麦克风识别自己说的话            导出 Markdown/TXT/JSON
配置热词           AI 流式生成回答                 核对当时说了什么
测试连接           截图问答（共享屏幕的题目）
                   ↑ 悬浮提示板，不抢焦点、不进录屏
```

典型的一场技术面试：面试官在腾讯会议里提问 → 应用捕获**系统音频** → 豆包流式 ASR 转写 → 内容门槛过滤掉「嗯」「对」这类语气词 → 合并被切碎的半句 → 命中真问题后调模型 → 答案逐字出现在提示板上 → 用户照着说。面试官让看代码时，按 `Ctrl+Shift+S` 截屏，模型直接读图回答。

---

## 3. 功能清单

### 3.1 面试准备（SetupPage）

- 填写**目标岗位**与 **JD**，作为系统提示词的核心上下文，直接影响回答的侧重点与术语层级。
- 填写**公司信息**：公司名、官网、已知业务/技术栈。可一键「调研」，抓取官网正文交给模型总结成背景资料。
- 勾选本场启用的**知识库**（可多选），按预算注入提示词。
- 展示最近记录，一键继续查看。
- 点「开始面试」创建会话，提示板自动出现。

### 3.2 实时语音识别（双链路）

| 链路 | 实现 | 特点 |
| --- | --- | --- |
| 豆包流式 ASR（默认） | 火山引擎 V3 二进制 WebSocket 协议，端点 `bigmodel_async` | 低延迟、边说边出字，服务端 VAD 断句（`end_window_size = 900ms`） |
| Whisper API | 任意兼容 `POST /v1/audio/transcriptions` 的服务 | 客户端静音检测切段，段满后整段上传；可接 OpenAI / Groq / 本地 faster-whisper |

- **双音源**：麦克风（自己）与系统音频（面试官）。系统音频走 Chromium loopback（`getDisplayMedia` + `audio: 'loopback'`），拿到流后立即丢弃视频轨。
- 三种状态：麦克风 / 系统音频 / 静音，各自有全局快捷键（默认 `Alt+Shift+M` / `Alt+Shift+S` / `Alt+Shift+X`）。
- 自适应噪声基线：启动后学习环境噪声，动态判断「是否在说话」，用于状态提示（豆包链路的断句仍由服务端负责）。
- 凭证支持**两套鉴权**：新版控制台的 `X-Api-Key`，或旧版 `App ID + Access Token`；两者都填时以 API Key 为准。
- 连接测试会显示真实失败原因（HTTP 状态码、`X-Tt-Logid`、服务端响应原文），而不是笼统的「连接失败」。

### 3.3 AI 回答生成

- **流式输出**：SSE 逐 token 推送到提示板，首字延迟即用户感知的响应速度。
- **六家服务商**：Ollama（本地）、DeepSeek、OpenAI、Claude、Gemini、火山方舟。前四家与火山走 OpenAI 兼容协议，Claude 走 Messages API，Gemini 走 `generateContent`。
- **每轮可中止**：新一轮提问会 abort 上一次未完成的请求，避免两个答案交叉写入。
- **内容门槛**：不是所有转写都值得调模型。纯语气词（嗯/哦/对/好的）、无提问意图的短句会被直接丢弃，不产生任何 API 请求。
- **近重复检测**：用字符二元组 Dice 系数（阈值 0.75）判断是否与最近 3 轮重复，重复时压缩输出预算（`max_tokens` 从 420 降到 260）。
- **动态输出预算**：寒暄类 120 tokens、重复提问 260、普通问题 420，配合提示词里的硬字数上限，抑制「一问就写小作文」。
- **澄清兜底**：模型若回了「没太听清 / 您是指」，会整体重生成一次，而不是把这句话留在历史里。
- **提示板保留全部问答**：历史题目 + 当前题目一起渲染，窗口高度不变，靠滚轮回看。

### 3.4 截图问答

- 两种模式：**预设区域**（记住上次框选的位置，一键截同一块）与**手动框选**（全屏半透明遮罩上拖框）。
- 全局快捷键 `Ctrl+Shift+S`，可在设置里重新录制。
- 截图后统一缩放到最长边 1568px 再送模型，控制 token 消耗。
- 需要多模态模型。按 `modelSupportsVision(provider, model)` 判定：DeepSeek 的 `deepseek-flash` 支持图像理解，`deepseek-v4-pro` 不支持，选中后者时截图按钮会明确提示更换模型，不会静默失败。
- 走**结构化技术提示词**：算法题强制输出「思路 / 步骤 / 代码 / 复杂度」四段，代码放 fenced code block；非算法题输出可读的技术解释。

### 3.5 知识库（KnowledgePage）

- 多知识库，每个库下多条条目，可单独启用/禁用。
- **导入格式**：PDF（pdfjs-dist）、DOCX（自研极简 ZIP 读取器 + `word/document.xml` 解析，不引原生依赖），以及 TXT / Markdown / HTML / RTF / CSV / JSON / XML / YAML 等文本格式；另支持网页 / GitHub 链接。
- 网页抓取会剥离脚本样式、提取正文与标题，失败时给出可读原因。
- 条目级增删改查与全文搜索。
- 注入提示词时按**预算裁剪**（默认 60,000 字符），超出时按优先级截断并回报裁剪信息，不会让请求因超长直接失败。

### 3.6 公司调研

输入公司官网 URL，抓取正文（截断 12,000 字符）交给模型，输出一段「这家公司做什么、技术栈大概是什么、面试可能问什么」的背景摘要，可一键写回面试准备的公司信息里。

### 3.7 悬浮提示板（Overlay）

这是整个产品的交互核心，也是踩坑最多的地方。

| 特性 | 实现 |
| --- | --- |
| 形态 | 无边框、透明、置顶窗口，默认吸附当前显示器**顶部居中**，可自由拖动 |
| 尺寸 | 默认 620×260，最小 360×160，最大不超过显示器工作区；右下角自绘斜纹手柄缩放，尺寸持久化 |
| 层级 | `screen-saver`，可覆盖全屏会议/共享窗口 |
| 不抢焦点 | `focusable: false`，点击按钮不会把面试页面顶下去 |
| 收起 | `Ctrl+Enter` 收起成透明小圆环，点圆环或再按一次展开 |
| 防录屏 | `setContentProtection(true)`，对应 Windows 的 `WDA_EXCLUDEFROMCAPTURE`，共享屏幕时对方看不到 |
| 兼容模式 | 透明窗口在个别显卡/DWM 异常环境下会整窗收不到鼠标事件，可切换为不透明窗口 |
| 历史回看 | 渲染「第 1 题 … 第 N 题」+ 当前题块，滚轮翻看；窗口高度不随内容变化 |

顶栏按钮：麦克风 / 系统音频 / 静音 / 截图 / 收起 / 关闭。未开始会话时按钮半透明，并在内容区显示「去主窗口开始面试」的引导横幅。

### 3.8 历史记录与导出（HistoryPage）

- 按场次列出：标题、岗位、时间、时长、题目数，支持搜索。
- 详情逐题展示问题、回答、截图（点击放大）。
- **导出整场**，三种格式：

| 格式 | 内容 | 适用 |
| --- | --- | --- |
| Markdown `.md` | 标题层级 + 元信息表格 + 每题的问答与截图 | 存档、发给人看 |
| 纯文本 `.txt` | 无标记纯文本 | 粘进邮件/聊天 |
| JSON `.json` | 原始结构 + `schemaVersion` | 自己写脚本分析 |

导出时截图复制到同级 `<文件名>.assets/` 目录，正文改用相对路径，整个文件夹搬走也不丢图。写入位置由主进程弹系统保存对话框选择。

### 3.9 设置（SettingsPage）

- **外观**：语言（中文/英文）、主题（浅色/深色/跟随系统）。
- **API 配置**：服务商、地址、模型、API Key，支持「测试连接」。
- **语音识别**：服务商、语言、资源 ID、凭证、热词表、误听纠正表，支持「测试语音识别连接」。
- **截图**：快捷键录制、预设/手动模式、区域选择。
- **提示板**：字号、透明度、宽高滑块、恢复默认尺寸。
- **数据存储**：数据目录切换（含数据与截图迁移）、清空数据、打开数据目录。
- **提示板专用页**：显示/隐藏、防截屏开关、兼容模式开关——这三项使用频率最高、也最容易出问题，所以从设置里独立成一页。

---

## 4. 技术栈

### 4.1 运行与框架

| 层 | 技术 | 版本 | 用途 |
| --- | --- | --- | --- |
| 运行时 | Electron | 45.1.0 | 桌面容器、窗口、全局热键、截图、safeStorage |
| UI | React | 18.3.1 | 主窗口、提示板、框选层 |
| 语言 | TypeScript | 5.9.3 | 全量类型覆盖，主/渲染两套 tsconfig |
| 构建 | electron-vite | 2.3.0 | 主进程 / preload / 渲染进程三产物构建 |
| 打包 | electron-builder | 25.1.8 | NSIS 安装包 + portable 免安装版 |
| 样式 | TailwindCSS | 3.4.17 | 原子化样式，配合 CSS 变量做主题 |
| 状态 | Zustand | 5.0.2 | 渲染进程轻量状态管理 |
| Markdown | react-markdown + remark-gfm | 9.0.1 / 4.0.0 | 答案渲染（含代码块） |
| PDF | pdfjs-dist | 4.9.155 | PDF 文本提取 |
| WebSocket | ws | 8.18.0 | 火山流式 ASR |

> 运行时依赖是 `ws`、`pdfjs-dist` 和 `minisearch` 三个（`minisearch` 供 BM25 兜底检索）。其余全部在 devDependencies 里由构建期处理，安装包体积与攻击面都更小。

### 4.2 平台能力映射

| 能力 | macOS 原版 | Windows 版 |
| --- | --- | --- |
| 系统音频 | ScreenCaptureKit | Chromium loopback（`setDisplayMediaRequestHandler` + `getDisplayMedia`） |
| 麦克风 | AVFoundation | Web Audio API（`ScriptProcessor` 采集 + 重采样到 16kHz） |
| 截图 | ScreenCaptureKit | `desktopCapturer` |
| 凭证加密 | Keychain | Electron `safeStorage`（Windows 下为 DPAPI） |
| 全局热键 | Carbon | `globalShortcut` |
| 防录屏 | `sharingType = .none` | `setContentProtection`（`WDA_EXCLUDEFROMCAPTURE`） |
| 本地存储 | SwiftData | JSON 文件（结构对齐 SwiftData 模型） |

### 4.3 为什么不用 SQLite

`better-sqlite3` 需要针对 Electron ABI 重编译，依赖 Visual Studio Build Tools。一旦用户机器上没有编译环境，「装完就能跑」就不成立。当前数据量（单机、几百场、每场几十轮）用 JSON 全量读写完全够用，因此选择**零原生依赖**方案。

代价是每次写入重写整个 JSON。数据层已用「写临时文件 + rename」保证原子性，并做了外置截图（`shots/<turnId>.png`），避免把 base64 图片塞进 JSON 导致文件膨胀。

---

## 5. 系统架构

### 5.1 进程模型

```
┌──────────────────────────────────────────────────────────────┐
│                        主进程 (Node)                          │
│                                                              │
│  index.ts        生命周期 / 全局热键 / 单实例锁 / 托盘          │
│  windows.ts      主窗口 · 提示板 · 框选窗口                    │
│  ipc.ts          69 个 IPC 处理器，全部业务编排（约 2900 行）   │
│  capture.ts      desktopCapturer 截图 + 缩放                  │
│  ai/             6 家服务商适配 + 提示词构建 + SSE 解析         │
│  asr/            火山 V3 协议 · Whisper 分段 · VAD 状态机       │
│  knowledge/      PDF/DOCX/TXT 提取 · 网页抓取                  │
│  store/          JSON 数据库 · 设置 · DPAPI 凭证 · 截图存储     │
└───────────────┬──────────────────────────────┬───────────────┘
                │ contextBridge（白名单）        │
        ┌───────┴────────┐            ┌────────┴─────────┐
        │  主窗口渲染进程  │            │  提示板渲染进程    │
        │  React + Zustand│            │  React + WebAudio │
        │  4 个页面        │            │  顶栏 + 问答流     │
        └─────────────────┘            └──────────────────┘
                │
        ┌───────┴────────┐
        │  框选窗口渲染    │  全屏遮罩 + 拖拽选区
        └────────────────┘
```

- `contextIsolation: true`、`nodeIntegration: false`、`sandbox: false`（preload 需要 Node 能力）。
- 渲染进程**不能**直接访问 fs、网络、子进程，只能调用 preload 暴露的白名单方法。
- 三个窗口共用同一个 preload，但各自加载不同的 HTML 入口。

### 5.2 一次提问的完整数据流

```
系统音频 (WebAudio)
   │  PCM 16kHz 单声道
   ▼
asr:pushAudio  ──►  AsrManager  ──►  火山 WebSocket（二进制帧 + gzip）
                                        │  definite 结果
                                        ▼
                              emitUtterance()
                                        │
                        ┌───────────────┴───────────────┐
                        │ classifyUtterance()           │
                        │  语气词 / 太短 / 无意图 → 丢弃  │
                        └───────────────┬───────────────┘
                                        │ 通过
                                        ▼
                        提示板：静默窗口合并碎片（1200ms）
                                        │ 立即提问 或 静默到期
                                        ▼
                              ai:ask（主进程）
                                        │
                    ┌───────────────────┼────────────────────┐
                    │ 内容门槛兜底        │ 近重复检测          │ 动态 maxTokens
                    └───────────────────┴────────────────────┘
                                        ▼
                          buildSystemPrompt + streamResponse
                                        │ SSE token
                                        ▼
                          提示板逐字渲染 → ai:done → 落库 → 刷新历史
```

关键点：**过滤发生在主进程的 ASR 出口**（`AsrManager.emitUtterance`），而不是渲染层。这样历史库、`recentTurns`、token 预算里都不会混进语气词，所有消费方共享同一份干净数据。

### 5.3 目录结构

```text
src/
├── main/                     # 主进程
│   ├── index.ts              # 入口：单实例、权限、热键、托盘
│   ├── windows.ts            # 三类窗口的创建与尺寸策略
│   ├── ipc.ts                # 全部 IPC 处理器（约 2900 行，按域分节）
│   ├── capture.ts            # 截图、区域裁剪、缩放
│   ├── export.ts             # 导出落盘：复制截图 + 写文件
│   ├── ai/
│   │   ├── index.ts          # 6 家服务商、SSE 解析、超时与中止
│   │   └── prompts.ts        # 系统提示词、知识库预算、题型判定
│   ├── asr/
│   │   ├── index.ts          # 链路分发、VAD 状态机、Whisper 分段
│   │   ├── volcano.ts        # 火山 V3 二进制协议
│   │   └── volcanoMessages.ts# 帧编解码
│   ├── knowledge/
│   │   ├── importer.ts       # PDF / DOCX / 文本提取
│   │   └── web.ts            # 网页抓取与正文清洗
│   └── store/
│       ├── database.ts       # 会话与知识库（原子写）
│       ├── settings.ts       # 设置（深合并）
│       ├── secrets.ts        # DPAPI 加密凭证
│       ├── shots.ts          # 外置截图文件
│       └── migrate.ts        # 数据目录迁移
├── preload/                  # contextBridge 白名单 + 类型声明
├── renderer/
│   ├── index.html            # 主窗口
│   ├── overlay.html          # 提示板
│   ├── region.html           # 框选层
│   └── src/
│       ├── pages/            # 准备 / 知识库 / 提示板 / 历史 / 设置
│       ├── components/       # Sidebar、Toast、Markdown、SettingsSection
│       ├── overlay/          # 提示板 UI + 音频采集
│       ├── region/           # 框选交互
│       └── lib/              # store、i18n、草稿持久化
└── shared/                   # 主/渲染共用，纯函数、可单测
    ├── types.ts              # 全部共享类型
    ├── providers.ts          # 6 家服务商元数据 + 地址规范化
    ├── hotwords.ts           # 热词解析、token 预算、预设、纠正表
    ├── utterances.ts         # 转写分类、合并判定、相似度
    ├── sessions.ts           # 活跃会话的唯一判定规则
    ├── export.ts             # 三种格式的纯格式化函数
    └── url.ts                # 外链白名单
```

`shared/` 的设计原则：**不 import Electron、不碰 fs、不依赖 DOM**，因此可以被 Node 单测直接覆盖，也能被主进程与渲染进程同时使用，避免两边各写一套规则产生分叉。

---

## 6. 关键实现

### 6.1 火山引擎 V3 二进制协议

不是普通的 JSON WebSocket，而是自定义二进制帧：

- 4 字节帧头（协议版本 / 头长度 / 消息类型 / 序列化方式 / 压缩方式）
- 事件号 + 连接 ID + 序号（`seq`）
- payload 为 gzip 压缩的 JSON

实现要点：

- 鉴权头：`X-Api-App-Key` / `X-Api-Access-Key`（旧版）或 `X-Api-Key`（新版），加 `X-Api-Resource-Id`、`X-Api-Connect-Id`。
- 音频以 16kHz 单声道 PCM 分块推送（`ScriptProcessor` 4096 帧，约 256ms 一块），末包用**负序号 + `NEG_WITH_SEQUENCE`** 标记（官方文档称这是最高频故障点）。
- 服务端 `end_window_size = 900ms` 控制断句（推荐区间 800–1000ms），配合 `show_utterances: true` 拿到逐句定稿。
- 热词通过 `request.corpus.context` 传递，**必须是字符串**（对象需二次序列化）——写成对象时服务端不报错但热词静默失效。

### 6.2 转写过滤：三层防御

真实场次（16.5 分钟、96 条转写）的量化结果：纯语气词 24 次、≤3 字 28 次，**合并逻辑一次都没触发**。原因是火山给每条定稿都自动加标点，「靠句末标点判断完整句」永远为真。

现在的做法：

| 层 | 位置 | 规则 |
| --- | --- | --- |
| 1. 内容门槛 | `shared/utterances.ts` `classifyUtterance()` | 剥离「嗯哦啊呀哈」后为空 → 丢弃；核心长度 < 2 → 丢弃；无提问意图且 < 9 字 → 丢弃；问候与收尾单独识别为 `social` |
| 2. 静默窗口合并 | 提示板 | 不立即提问的碎片先挂起，1200ms 内无新碎片则合并提交；挂起超过 2600ms 强制提交；出现长问句或累计 140 字立即提问 |
| 3. 主进程兜底 | `ai:ask` | 渲染层若漏判，主进程再跑一次 `classifyUtterance()`，命中即返回 `{ skipped: true }`，不发请求、不弹错 |

分类器有 96 条真实场次冻结样本（`_qa/fixtures/real-session-2026-10-18.json`）做回放，当前结果：**58 提问 / 3 寒暄 / 35 丢弃**。任何规则改动都必须先过这套样本，防止「修好一个、误杀三个」。

一个必须记住的细节：剥语气词时**只能剥「嗯哦啊呀哈」，绝不能剥「吧/呢/吗」**，否则「物理呢？」会被误杀。

### 6.3 提示词工程

系统提示词不是一句「你是面试助手」，而是**分层组合**：

| 层 | 内容 | 位置 |
| --- | --- | --- |
| `ROLE_AND_FORMAT` | 角色、输出形态、段落数、口头禅、事实一致性、澄清安全出口、内容优先级 | `prompts.ts` |
| `LENGTH_INSTRUCTIONS[type]` | 该题型的汉字上限 | `shared/promptTypes.ts` |
| `QUESTION_TYPE_BLOCKS[type]` | 该题型的作答策略 + 正/反示例 | `prompts.ts` |
| `FOLLOW_UP_HANDLING` | 追问只答增量、保持前后一致 | `prompts.ts` |
| 知识库 / 上下文 | 预算裁剪与最近 8 轮注入 | 既有逻辑，未改动 |

**为什么分层**：单份提示词里「禁止任何列表」和「技术解释要分步骤」会互相打架，模型只能二选一。分层后「口语分点」只在 technical 分支被显式允许（`第一…第二…` 是口语，`1. 2. 3.` 是 Markdown），其它题型仍然禁止任何列表形态。

题型判定（`classifyQuestionType`）的优先级固定：`screenshot → duplicate → greeting → confirm → technical → behavioral → general`。技术先于行为面，是为了让「你们团队用什么技术栈」判成技术题而不是团队协作题。

几条硬约束：

1. **字数上限与 token 预算同向**：`minTokens ≥ maxChars × 2`，否则答案会先被 token 截断，字数约束形同虚设。映射表由单测遍历校验。
2. **口头禅禁止堆砌，不写频次数字**：只给「一次自然、反复出现就是 AI 味」的判断标准和一个正面示范。输出侧只统计超限（`>2` 次）并写诊断日志，默认不重写。
3. **澄清允许一次「带猜测的确认」**：`「您问的是不是 X？如果是的话……」`，必须紧跟实质回答；整句反问仍然禁止。
4. **事实一致性**：与前文冲突时以已说过的为准，数字错误要显式纠正（「是 470 多，不是 450」）。
5. **乱码推断**：明显是同音误识别时按上下文猜，禁止回「没听清 / 您是指」。
6. **上下文窗口**：注入最近 8 轮问答，保证指代与前后一致。

知识库注入有独立预算（60,000 字符），按条目优先级截断，裁剪时回调上层提示用户，而不是让请求超长失败。知识库是参考资料不是台词，与 JD 或已说过的经历冲突时，以 JD 和本人经历为准。

维护细节（判定词表、映射表、澄清流程、改完跑什么）见 [`_qa/PROMPTS.md`](../_qa/PROMPTS.md)。

### 6.4 截图链路

```
快捷键 / 按钮
   │
   ├─ 预设模式：读取 settings.screenshotRegion → captureRegion()
   └─ 手动模式：打开全屏透明框选窗口 → 拖拽 → 回传区域 → captureRegion()
                        │
                        ▼
              desktopCapturer（含 DPI 缩放换算）
                        │
                        ▼
              downscaleForModel(maxEdge = 1568)
                        │
                        ▼
              base64 data URL → 多模态模型
```

DPI 换算是易错点：`desktopCapturer` 返回的是物理像素，而框选坐标是逻辑像素，必须乘 `scaleFactor`，否则 125% 缩放下截出来的区域会偏移。

### 6.5 窗口与防截屏

提示板有三个互相冲突的需求，实现上是靠参数组合解决的：

| 需求 | 手段 | 冲突点 |
| --- | --- | --- |
| 不抢焦点 | `focusable: false` | 收不到键盘事件 → 快捷键必须用全局热键 |
| 透明圆角 | `transparent: true` | 透明窗口的命中测试在个别环境会把整窗判成可穿透 → 提供不透明兼容模式 |
| 不被录屏 | `setContentProtection(true)` | 与部分采集卡/远程桌面驱动冲突 → 做成开关，默认开启 |
| 覆盖全屏 | `setAlwaysOnTop(true, 'screen-saver')` | 必须尊重用户取消置顶的选择，窗口重建时不能无条件置顶 |

提示板 `resizable: false`，系统不提供缩放边缘，所以右下角的缩放手柄是**自绘**的，并且必须标 `-webkit-app-region: no-drag`，否则会被顶栏的拖拽区域吃掉，拖动时整块板子乱飞。

### 6.6 数据与凭证

- 数据文件：`<数据目录>/interview-assistant.json`，结构对齐原 SwiftData 模型。
- 写入策略：写临时文件 → `rename` 覆盖，避免断电/崩溃留下半个 JSON。
- 截图外置：`<数据目录>/shots/<turnId>.png`，JSON 里只存相对路径；读取时按需转 data URL。
- 凭证：`safeStorage.encryptString()` → base64 → 存 `%APPDATA%/InterviewAssistant/`；解密失败（换机器、DPAPI 失效）时降级为「未配置」，不会让应用起不来。
- 数据目录迁移：JSON 覆盖、`shots/` 合并（不覆盖同名文件），迁移后提示板与主窗口都会刷新。

### 6.7 IPC 设计

- 全部走 `ipcMain.handle` / `invoke`（除少数单向事件），preload 用 `contextBridge.exposeInMainWorld` 暴露白名单对象。
- **写操作必须广播 `data:changed`**：主窗口与提示板是两个独立渲染进程，且提示板窗口常驻不重建。少一次广播，提示板就会停在旧状态（历史上出现过「开始面试后截图按钮永久失效」）。
- 通道按域分组：`ai:` / `asr:` / `capture:` / `kb:` / `session:` / `settings:` / `overlay:` / `app:` / `window:` / `diag:`。
- 安全边界：渲染进程不能指定任意写入路径（导出由主进程弹对话框）；外链只允许 `http/https` 且经白名单校验，一律交给系统浏览器。

---

## 7. 数据模型

```ts
InterviewSession {
  id, title, role, context, activeKBIds
  kind: 'formal' | 'mock'
  startedAt, endedAt, updatedAt
  overallScore, summaryFeedback, strengthsText, improvementsText
  turns: ConversationTurn[]
}

ConversationTurn {
  id, question, answer
  category, feedback, suggestedAnswer, score
  speakerLabel: 'unknown' | 'candidate' | 'interviewer'
  screenshotData?: string | null   // 相对路径 shots/xx.png 或 data URL
  createdAt
}

KnowledgeBase { id, name, desc, createdAt, updatedAt, entries: KnowledgeEntry[] }
KnowledgeEntry { id, title, content, source, createdAt, updatedAt, isEnabled }
```

- 会话的「进行中」判定统一由 `selectActiveSession()` 决定（未结束且 `startedAt` 最新）。主窗口与提示板共用这一个函数，避免两边各写一套导致「提示板认为有会话、主窗口显示开始面试」的分叉。
- 设置项 `AppSettings` 覆盖外观、API、ASR、截图、提示板、数据目录六组，约 30 个字段。

---

## 8. 工程质量

### 8.1 检查与测试

| 层次 | 内容 |
| --- | --- |
| 类型检查 | `tsconfig.node.json` + `tsconfig.web.json` 两套，`npm run typecheck` |
| 单元测试 | `_qa/unit/tests.ts`（esbuild 打包，**972 项**）+ `tests/*.test.ts`（Vitest，**103 项**），覆盖热词预算、转写分类、提示词构建、导出格式、数据迁移、URL 白名单等纯逻辑 |
| 真实场次回放 | 96 条冻结转写样本，锁定分类器行为（58 / 3 / 35） |
| e2e | `_qa/e2e/playwright/` 下 26 个用例，用真实 Electron 进程跑，AI 请求指向本地 stub |
| IPC 审计 | `_qa/ipc-audit.cjs`，检查「写通道必须广播」「订阅的通道必须真有发送方」 |
| 打包校验 | `npm run check:icon` 解析 PE 资源，确认 exe 内嵌图标正确 |

e2e 覆盖的主要场景：

| 脚本 | 覆盖点 |
| --- | --- |
| `full-round-main.js` | 完整一轮：配置 → 提问 → 流式 → 落库 → 历史 |
| `session-main.js` | 会话创建/结束/删除、广播、活跃态一致性 |
| `filler-guard-main.js` | 语气词零请求、真问题正常发问、重复检测、澄清兜底 |
| `utterance-merge-main.js` | 碎片合并、静默窗口、长问句立即提问 |
| `overlay-history-main.js` | 全部问答可见、窗口尺寸不变、滚轮可翻 |
| `nav-overlay-main.js` / `two-toggles-main.js` | 提示板显示/隐藏、防截屏、兼容模式 |
| `export-main.js` | 三种格式落盘、截图随行、取消与错误分支 |
| `shortcut-persist-main.js` / `draft-main.js` | 快捷键持久化、草稿保存 |
| `real-output-main.js` / `model-ab-main.js` / `followup-main.js` | 真实模型输出质量（**默认跳过**，需 `IA_ALLOW_REAL_API=1` 显式放行） |

> 真实 API 测试会消耗用户额度，因此加了环境变量闸门，默认直接退出。其余全部指向 `127.0.0.1` 本地 stub，零成本。

### 8.2 构建与打包

```bash
npm run dev          # 开发（热更新）
npm run build        # 只构建 out/
npm run build:dir    # 构建 + 生成 dist/win-unpacked（快速验证）
npm run build:win    # 构建 + NSIS 安装包 + portable
npm run dist         # 受限环境打包（跳过符号链接步骤，手工补图标）
```

产物：

| 文件 | 说明 |
| --- | --- |
| `dist/InterviewAssistant-2.0.14-win-x64.exe` | NSIS 安装包，可选目录、建快捷方式 |
| `dist/InterviewAssistant-2.0.14-portable.exe` | 免安装版 |
| `dist/win-unpacked/` | 未打包目录，直接运行 `InterviewAssistant.exe` |

打包带入 `ws`、`pdfjs-dist` 与 `minisearch` 三个运行时依赖，其余文件被 `files` 白名单排除。`dist/` 本身不入库，需本地构建。

---

## 9. 已知限制与未实现

### 9.1 限制

| 限制 | 原因 / 影响 |
| --- | --- |
| 仅 Windows x64 | 打包配置只出 x64；未做 ARM64 与 Linux/macOS 构建 |
| 系统音频需默认输出设备 | Chromium loopback 跟随默认输出；播放声音的应用切到非默认设备时可能捕获不到 |
| `deepseek-v4-pro` 不支持截图问答 | 该模型为纯文本；`deepseek-flash` 已支持识图。按模型判定，选中前者时截图按钮明确提示更换模型 |
| 火山热词上限约 100 tokens | `bigmodel_async` 端点限制；超限按顺序截断，靠后的词先丢 |
| 热词救不了 `RAG` | 中文语境下稳定被识别成 `react`，真实英文词压过解码偏置 |
| 数据全量读写 JSON | 单机规模够用；十万轮以上需换 SQLite |
| token 用量统计只覆盖 DeepSeek | 仅 DeepSeek 分支解析 `usage` 与前缀缓存命中；Claude / Gemini 分支不解析，KV 日志恒为 null |
| 提示板历史全量渲染 | 长场次（数百轮）首屏渲染开销上升，暂未做虚拟滚动 |

### 9.2 未实现（原版有，Windows 版未做）

- **本地说话人识别**：原版用 sherpa-onnx CAMPPlus 做声纹分离，区分面试官与候选人。当前只有基于双路能量峰值的 v0 二元判定，默认关闭。
- **局域网 Director 模式**：多设备协同。

> 模拟面试已在 1.0.18 实现：`MockPage.tsx` + `shared/mock.ts` 四维打分，`mock:start` / `evaluate` / `summary` 三个 IPC 通道，历史记录页可回看评分。

---

## 10. 快速开始

```bash
# 环境：Windows 10 1809+ / Node.js 18+
npm install
npm run dev
```

首次使用顺序：

1. **设置 → API 配置**：选服务商（推荐 DeepSeek 或本地 Ollama），填 Key，点「测试连接」。
2. **设置 → 语音识别**：选豆包或 Whisper，填凭证，点「测试语音识别连接」。
   - 豆包的资源 ID 必须与控制台开通的「版本 × 套餐」完全一致，否则握手 401。
   - 新版控制台只需 `API Key`；旧版才用 `App ID + Access Token`。
3. **设置 → 术语表**：填本场会出现的专业术语（一行一条，支持 `中文=English`）。
4. **知识库**：新建资料，导入 PDF / DOCX / Markdown / TXT 或网页链接。
5. **面试准备**：填岗位与 JD，勾选知识库，点「开始面试」。
6. 提示板出现在屏幕顶部居中，选「系统音频」开始识别面试官。

快捷键：

| 操作 | 默认键 |
| --- | --- |
| 截图问答 | `Ctrl+Shift+S` |
| 切到麦克风 | `Alt+Shift+M` |
| 切到系统音频 | `Alt+Shift+S` |
| 静音 | `Alt+Shift+X` |
| 收起/展开提示板 | `Ctrl+Enter` |

详细故障排查（豆包 401、`load grant not found`、打包符号链接失败等）见 [`README.md`](../README.md)。

---

## 11. 合规提示

本项目会捕获系统音频、麦克风与屏幕内容，并调用第三方大模型服务。使用前请确认：

- 符合面试方（公司/平台）的规则与要求；
- 符合当地法律关于录音、录屏与个人信息处理的规定；
- 符合所使用模型服务商的服务条款。

请勿用于欺骗、冒充、未经授权的录制或其他违规用途。软件按 MIT 许可证「按原样」提供，不附带任何担保。
