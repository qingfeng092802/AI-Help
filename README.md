<p align="center">  
  简体中文 · <a href="./README_EN.md">English</a>  
</p>

<h1 align="center">InterviewAssistant</h1>

<p align="center"><b>听清面试官在问什么，给你一段能直接说出口的答案。</b></p>

<p align="center">  
  <img alt="version" src="https://img.shields.io/badge/version-1.0.20-blue">  
  <img alt="platform" src="https://img.shields.io/badge/platform-Windows%2010%2B-0078D6">  
  <img alt="license" src="https://img.shields.io/badge/license-MIT-green">  
  <img alt="electron" src="https://img.shields.io/badge/Electron-33-47848F">  
  <img alt="react" src="https://img.shields.io/badge/React-18-61DAFB">  
  <img alt="tests" src="https://img.shields.io/badge/tests-754%20passing-brightgreen">  
</p>

![历史记录](docs/images/history.png)

---


## 手动验证脚本

发版前的人工验证脚本（都在 `_qa/manual/`，输出写到 `_qa/data/`）：

```bash
./node_modules/electron/dist/electron.exe _qa/manual/kv-cache-ab.js      # 方向 5：前缀缓存 A/B（约 6 次请求）
./node_modules/electron/dist/electron.exe _qa/manual/real-api-smoke.js  # 一键备战 + 首句量化/胶囊
./node_modules/electron/dist/electron.exe _qa/manual/review-ui-smoke.js # 复盘面板 + 一键入库（隔离数据）
./node_modules/electron/dist/electron.exe _qa/manual/ocr-winrt.js        # 方向 3：WinRT OCR 桥接与中英识别评估
node _qa/manual/kb-recall.js                                            # 方向 4：20 条隐晦问题漏召率
node _qa/manual/build-asr-samples.js && node _qa/manual/phoneme-correct.js  # 方向 1：纠错离线评估
```

前三个需要本机真实 DeepSeek Key（会产生少量 API 费用）；后两个不需要网络。


## 它是什么

一个常驻桌面的面试辅助工具。面试进行时，它把对方说的话实时转成文字，判断这句话是不是一个问题，  
然后在你屏幕顶部的一块悬浮面板里给出答案——**30 到 45 秒能说完、有具体细节、不用再改就能念**。

它不做题库背诵，也不生成长篇大论。它解决的是三个很具体的问题：

- **听不清** —— 网络会议音质差、有口音、专业术语被识别成一串错字；
- **想不起** —— 明明做过，一紧张只剩「我做过一个类似的项目」；
- **说不成句** —— 脑子里是散点，说出来没有结构，越说越乱。

**适合**：正在准备技术面试、用视频会议面试、手上有真实项目细节但临场组织不起来的人。

**不适合**：需要自动替你说话的场景（它只给提示，不代答）；面试方明确要求闭卷或禁止辅助工具的场合。

---

## 和「随手问一句 AI」差在哪

大多数人现在的做法是：把问题复制到另一个窗口，等模型吐出一大段，再自己压缩成能说出口的话。  
这个流程在面试里行不通——你没有 40 秒去读一段 800 字的答案。

| 环节   | 手工流程           | 用这个工具                 |
| ---- | -------------- | --------------------- |
| 听清问题 | 反复请对方重复，或者事后猜  | 实时转写；专有名词靠热词表纠正       |
| 组织答案 | 边想边说，容易散       | 按题型给结构，结论先行           |
| 记住细节 | 现场回忆，往往只剩「我做过」 | 知识库存着你的项目细节，命中时按原文要点答 |
| 控制长度 | 说太长被打断，说太短没内容  | 每类题有字数上限，也有下限         |
| 事后复盘 | 凭记忆            | 每场自动存问答，可导出           |



---

## 四个关键设计

### 1. 答案有上限，也有下限

每类问题有独立的字数预算，不是一句「简洁一点」能替代的：

| 题型                | 上限     | 大致时长    |
| ----------------- | ------ | ------- |
| 问候 / 确认           | 20 字   | 一句话     |
| 事实确认              | 60 字   | 一两句     |
| 重复提问              | 80 字   | 只补一句增量  |
| 通用 / 技术 / 行为 / 公司 | 200 字  | 30–45 秒 |
| 算法题               | 250 字  | 60 秒    |
| 自我介绍              | 350 字  | 90 秒    |
| 项目深挖              | 1000 字 | 4–5 分钟  |

只给上限不够：实测模型会停在上限的一半，答案变成「答到了但没展开」。所以每一档还带一个  
**下限**——低于下限说明跳过了某个必备环节（通常是「证据」），提示词会明确要求补上。  
裁剪时按整句砍，不会把一个词劈成两半。

### 2. 语气词在源头拦掉

一场真实面试的 96 条转写里，有 24 条是「嗯 / 对 / OK」。旧版本每一条都触发了一整段回答，  
既浪费额度，又把历史记录冲成噪音。

现在所有定稿文本只走一个出口，在**主进程**按内容门槛过滤：

- 问候与收尾 → 走社交分支，输出上限压到 120 tokens；
- 去掉标点后不足 2 字 → 丢；
- 去掉首尾语气词后整句都是语气词 → 丢；
- 9 字以内、且没有疑问词、没有问号、没有薪资信号 → 丢。

被丢掉的只回传一条诊断，不写历史、不进上下文、不花 token。细节上有一条容易踩的：  
**只剥「嗯哦啊呀哈」，不剥「吧 / 呢 / 吗」**——否则「物理呢？」这种真问题会被误杀。

### 3. 知识库命中会放宽预算

命中一条资料时，字数上限按条目长度放宽，并要求「按条目要点作答、专有名词原样带过来」。  
不这么做就会出现这种情况：资料库里存了 272 字的答案，模型只答 140 字摘要，  
用户以为 AI 根本没读资料库。

一条资料可以配最多 8 个「其他叫法」，因为同一道题面试官有十几种问法  
（「const 的作用」「const 是干嘛的」「说一下 const」），标题对不上就等于没存。

### 4. 提示板不抢焦点

提示板用 `showInactive()` 显示，点它不会把面试页面顶下去，鼠标事件照常可达。  
代价是它收不到键盘事件，所以语音源切换只能走全局热键（默认 `Alt+Shift+M` / `S` / `X`）。

---

## 工作方式

```text
mic / system audio
        |
        v
  speech-to-text   (Doubao streaming ASR  or  Whisper API)
        |
        v
  content gate  --filler / no intent-->  dropped (diagnostics only)
        |
        v
  question type  (general / technical / behavioral / intro / project / company)
        |
        +-- knowledge-base hit?  --yes-->  raise char budget, answer from the entry
        |
        v
  model stream  -->  char-budget trim  -->  overlay panel
```

---

## 界面

| 面试准备 | 设置 |
| ---- | -- |
| 面试准备 | 设置 |

历史记录页见顶部首图：每场面试的问答、截图、评分都在这里，可导出为 Markdown / 纯文本 / JSON。

---

## 快速开始

### 直接用

装 `dist/InterviewAssistant-<版本>-win-x64.exe`，或者用免安装版 `portable.exe`。  
首次运行系统可能提示「已保护你的电脑」——程序未做代码签名（个人项目），  
点【更多信息】→【仍要运行】即可。

### 从源码

```bash
npm install
npm run dev
```

### 打包

```bash
npm run build:win
npm run dist
```

`build:win` 走完整的 electron-builder 流程；`dist` 是受限环境用的备用路径  
（跳过 exe 签名与图标编辑，再由脚本补回）。详见 [常见问题](docs/TROUBLESHOOTING.md)。

### 五步配好

1. **设置 → API 配置**：选服务商（推荐 DeepSeek，或本地 Ollama），填 Key，点「测试连接」。
2. **设置 → 语音识别**：选豆包流式识别或 Whisper API，填凭证后点「测试语音识别连接」。
3. **设置 → 术语表**：填本场会出现的专业术语，见下一节。
4. **知识库**：新建资料，导入 PDF / DOCX / Markdown / TXT，或粘贴网页链接。
5. **面试准备**：填岗位与 JD，勾选本场要用的知识库，点「开始面试」。

---

## 术语表：为什么值得认真填

语音识别对专有名词天然不可靠——`Kubernetes` 会被听成 “CubairNets”，  
“服务间通信” 会被听成 “服务监通信”。术语错字会直接把模型带到错误方向。

用 Whisper `small` (int8) 对同一段语音做可控降质（8kHz 往返重采样模拟会议软件带宽，  
再叠白噪），对比「不加热词 / 加热词」的术语命中数（满分 9）：

| 条件             | 纯英文           | 中文夹英文         |
| -------------- | ------------- | ------------- |
| 原始合成语音         | 9 → 9（+0）     | 8 → 8（+0）     |
| 8kHz 重采样       | 9 → 9（+0）     | 7 → 8（+1）     |
| 8kHz + 10dB 白噪 | 9 → 9（+0）     | **2 → 6（+4）** |
| 8kHz + 5dB 白噪  | **5 → 9（+4）** | **0 → 5（+5）** |

结论很明确：**音频好时热词几乎无感，音频差时它是唯一的救命手段**。被救回的典型错误：

```text
lane chain        -> LangChain
lane graph        -> LangGraph
MCT               -> MCP
chainer.com pins  -> chain-of-thought
NESER STORES      -> vector store
```

两条必须知道的限制：

1. **`RAG` 修不回来**。中文语境下它稳定被识别成 `react` / `Rat` —— `react` 是真实存在的英文词，  
   解码器优先选它，提示词偏置压不过一个真实词。
2. **热词只修术语，不修句子**。干净音频下加英文热词，中文部分反而可能出现新错误  
   （「核心是」→「和心事」）。所以按本场面试的实际领域填，不要无脑堆。

|                                                   |                            |
| ------------------------------------------------- | -------------------------- |
| 写法是一行一条，支持 `中文=English` 或 \`中文                    | English\` 对照；对照写法会把中英文各自作为 |
| 一个热词，因为两种念法都可能被听错。单条上限 40 字符，超长会被截断，界面会明确列出是哪几个词。 |                            |

---

## 隐私与边界

- **数据都在本地**：问答记录、知识库、截图存在数据目录（默认 `文档/InterviewAssistantData/`），  
  格式是普通 JSON + PNG 文件，可以直接备份、直接删。
- **凭证加密存放**：API Key 经系统级加密后保存，界面只显示掩码，日志里不出现明文。
- **没有遥测**：不上报使用数据，不发统计数据。
- **外发只有两处**：音频流发给所选识别服务商；问题文本与知识库命中片段发给所选模型服务商。  
  除此之外没有第三个出口。
- **屏幕共享保护是尽力而为**：它排除的是系统级画面捕获（Zoom / Teams / 腾讯会议等主流软件有效）。  
  手机拍屏、外接采集卡不在防护范围内。
- **它只给提示，不代答**：没有任何自动发言、自动点击或替你参加会议的能力。

使用实时提示、录音、系统音频或屏幕捕获前，请确认符合面试方规则、当地法律与第三方服务条款。

---

## 已知限制

- 只有 Windows 版本。
- 截图问答需要支持图片输入的模型；DeepSeek 目前没有公开的多模态模型，选它时截图问答会给出明确提示。
- **关于截图问答**：本工具默认不包含本地中文 OCR 功能（由于 Windows 各版本环境差异及性能权衡）。如果您使用 DeepSeek 等纯文本模型，建议直接复制题目文本粘贴；如果您遇到无法复制的题目，推荐使用 QQ/微信自带的截图提取文字功能，或配置支持视觉的多模态大模型。
- 系统音频捕获要求正在发声的应用使用**默认输出设备**，否则可能录不到。
- 说话人判定 v0 为**实验性功能，默认关闭**：按最近 2 秒双路能量峰值做二元判断（麦克风明显高于系统回环、且系统接近底噪，才算候选人），不区分多个面试官。外放场景已验证会降级为 unknown；戴耳机的主路验收仍挂起。若出现回答不触发，请关闭此项。
- 音频默认不采集；开始识别时通常选「系统音频」——只有这一路进 ASR，另一路（麦克风或回环）仅在开启门控时用于测电平。若开启「说话人门控」，部分外放/特殊声卡环境可能误判；发现 AI 不回答请关闭此项。
- 豆包热词上限约 100 tokens，超出的按顺序截断。
- **静默安装**：安装包支持 `/S`（`InterviewAssistant-<版本>-win-x64.exe /S`），请在 PowerShell 或 CMD 中执行；Git Bash 会把 `/S` 当成路径转换，导致进入安装向导。静默安装失败时可直接双击使用向导，或改用 portable 版。
- **命令行启动**：部分 IDE / 工作台会注入 `ELECTRON_RUN_AS_NODE=1`，此时 GUI 进程会以 Node 模式启动并静默退出。双击启动不受影响；命令行启动前请清除该变量。
- **临时目录**：`.tmp-ui-audit/` 是本地取证目录，已加入 `.gitignore`；若被句柄占用删不掉，重启后手动删除即可。

更多故障排查见 [常见问题](docs/TROUBLESHOOTING.md)。

---

## 项目结构

```text
src/
├── main/                      # 主进程
│   ├── index.ts               # 入口：单实例、权限、全局热键、托盘
│   ├── windows.ts             # 主窗口 / 提示板 / 框选窗口
│   ├── ipc.ts                 # 全部 IPC 处理器与高层编排
│   ├── capture.ts             # 截图与缩放
│   ├── ai/                    # 6 家服务商的调用适配与提示词组装
│   ├── asr/                   # 火山引擎 V3 协议 / VAD 状态机 / Whisper 分段
│   ├── knowledge/             # 文件、网页与 GitHub 导入
│   ├── search/                # 公司调研的联网搜索
│   └── store/                 # 数据、设置、凭证、截图
├── preload/                   # contextBridge 白名单 API
├── renderer/                  # 三个入口：主窗口 / 提示板 / 框选
└── shared/                    # 主进程与渲染进程共用
    ├── promptTypes.ts         # 题型分类、字数预算、裁剪规则
    ├── kbMatch.ts             # 知识库命中检测
    ├── mock.ts                # 模拟面试的四维打分
    ├── utterances.ts          # 转写分类与去重
    ├── hotwords.ts            # 术语表解析与 token 预算
    └── export.ts              # 导出格式
```

---

## 技术栈

| 模块   | 技术                                          |
| ---- | ------------------------------------------- |
| 客户端  | Electron 33、React 18、TypeScript、TailwindCSS |
| 音频   | Web Audio API、Chromium loopback             |
| 语音识别 | 火山引擎流式 ASR（V3 二进制协议）、Whisper API            |
| 截图   | Electron desktopCapturer                    |
| 文档解析 | pdfjs-dist、自研 ZIP 解析器（DOCX）                 |
| 存储   | JSON 文件（零原生依赖）+ 系统级凭证加密                     |
| 外部模型 | Ollama、DeepSeek、OpenAI、Claude、Gemini、火山方舟   |

---

## 开发与测试

```bash
node _qa/unit/run.cjs
node _qa/e2e/run.cjs main.js
node _qa/e2e/run.cjs filler-guard-main.js
node _qa/e2e/run.cjs mock-main.js
node _qa/e2e/run.cjs export-main.js
```

当前共 754 条断言：单元测试 605 条（纯逻辑与数据层），e2e 149 条  
（主验收 25、语气词拦截 34、模拟面试 63、导出 27）。

e2e 脚本用干净的环境变量启动 Electron，避免外部注入的 `ELECTRON_RUN_AS_NODE`  
让应用以 Node 模式启动；启动前还会做一次语法预检——主进程里的语法错误不会像 Node 那样退出，  
而是弹框后一直挂着。需要真实模型与额度的用例默认跳过，确认要跑时加 `IA_ALLOW_REAL_API=1`。

README 里的截图由 `node _qa/e2e/run.cjs screenshot-main.js` 用一次性临时数据生成，不碰真实数据。

---

## 许可

MIT License（见 `package.json`）。
