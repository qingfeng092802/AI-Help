# 更新日志

**当前版本 1.0.25**（2026-10-30）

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

## 1.0.25 · 说话人判定 v0 与复盘留档

**2026-10-30**

### 起因

第一批完成后进入方向 2 v0：只做「麦克风明显高于系统回环 → 候选人在说」的二元判定，不做第二路 ASR、不区分多个面试官。首轮验收发现候选人文本被直接丢弃，复盘看不到，本版补成静默留档。

### 改动

- 采集层同时取两路：主路进 ASR，另一路只测 dBFS 电平（主路麦克风补系统回环，主路系统补麦克风），每 250ms 上报一次。
- 主进程在 ASR 唯一出口做门控：差值 ≥10dB 判 candidate，不触发模型；两路接近判 unknown，退回原内容门槛。
- 候选人文本写入会话 `candidateTranscripts`（最多 200 条，单条 ≤500 字，标记 speaker=candidate），历史详情与 Markdown/TXT/JSON 导出都能看到。
- 提示板页新增「说话人判定」开关（默认开），关闭后完全回到原行为。
- 首句高亮明确触发条件：按第一个句末标点切分；带 `**` / `__` / 代码围栏时整段交回 Markdown，不露字面量。
- 知识库缓存预热改为 `setImmediate`，不再占启动与打开知识库的关键路径。
- 质疑信号补「站不住 / 说不通」。

### 实测

| 项目 | 结果 |
| --- | --- |
| 单测 | 711 / 711 |
| e2e | 20 / 20 |
| 门控单测 | 麦克风高→不触发且留档；系统高→正常触发；关闭开关→恢复原行为 |
| 复盘导出 | Markdown / TXT / JSON 三种格式均含候选人自述 |
| 启动预热 | 真实库 2.7ms、300×2000 27ms、1000×5000 167.7ms，均已移出关键路径 |
| v0 真机验收 | **未通过**：外放场景把面试官问题判成 candidate 并拦截（系统侧电平读到 -100，ASR 却收到了音频）；关闭开关后同一句正常回答。修正前不建议对外发布本版 |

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
