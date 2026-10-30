# InterviewAssistant v1.0.20 上线前全检报告

**日期**：2026-10-30
**场景**：上线前检查（代码审查 + 安全审计 + QA 测试）
**参与成员**：产品官（代码审查）+ 安全卫士（OWASP + STRIDE 审计）+ 质量门神（QA 与发布）
**审查对象**：`D:/workbuddy outside/2026-10-16-18-34-55/AI-interview-Assistant-Windows`（Electron 33.4.11 / React 18 / TypeScript，16,032 行源码）
**主理人**：沽思航

---

## 📌 TL;DR（执行摘要）

- **整体结论：当前产物 🔴 No-Go；重新出包并补齐发布文档后转 🟡 条件 Go。** 代码层质量够（605 单测 + 155 e2e 全绿），问题集中在「发布工程」这一层。
- **阻塞项：2 条** —— ①安装包落后源码 58 个文件，二进制 ≠ 被审查/被测试的代码；②`dist/` 缺 portable 产物，而配置与随包发出的《使用说明》都承诺了它。
- **工程质量高于同规模个人项目**：605 项单测全绿、155 项 e2e 全绿、并发控制与窗口生命周期设计扎实、路径穿越与 XSS 两个高危怀疑方向经双向复核**均不成立**。
- **两个真正的短板**：①数据完整性（三个 store 持久化原子性不一致，`secrets.json` 有 4 条静默销毁路径）；②**产品行为回退**——模拟面试提交后自动跳题，与 `CHANGELOG.md:193` 记录的 1.0.18 设计决策相反。
- **下一步**：修 P0 的 13 项 → `npm run dist` 重新出包 → 跑一次打包冒烟。多数改动是 2–20 行。

---

## 🎯 核心结论卡片

| 项目 | 内容 |
|------|------|
| Go / No-Go | **当前产物 🔴 No-Go** → 重新出包 + 补文档后 **🟡 条件 Go**（13 项必修） |
| 严重度分布 | 🔴 2 / 🟠 14 / 🟡 13 / 🟢 7（去重合并后 36 条；三位专家原始合计 50 条，重叠 14 条） |
| 关键行动项 | 13 条必修（P0），其中 8 条改动量 < 25 行 |
| 建议负责人 | 数据层改动 → 后端/主进程负责人；窗口层与权限 → 主进程负责人；CSP/死通道/发布文档 → 可并行 |
| 预计工作量 | P0 全部约 3–4 人日（数据层占一半，其余都是小改） |
| 健康分 | 68 / 100（逻辑层 95+，发布工程层 40） |

---

## 1. 各成员核心结论

### 🔍 产品官（代码审查，`review` skill 方法论）

- **核心判断**：🟡 有条件发。无 git 仓库，故为全量源码审查而非 diff 审查；实读主进程全部高风险文件 + preload + 渲染层两个大文件。
- **唯一功能级确认缺陷**：`windows.ts:243` 兼容模式下收起成圆环时 `destroy()` 重建窗口，但既没停识别也没通知新页面 —— 用户按一下 `Ctrl+Enter` 收起，界面仍显示「正在识别」，8 秒后服务端超时，用户完全无法归因。
- **最严重的一类问题**：`database.ts:69` 解析失败即静默清空，400ms 后用空数据覆盖原文件；`settings.ts:86` / `secrets.ts:42` 写入非原子（而同目录 `database.ts:103-105`、`shots.ts:47-49` 都有现成的 tmp+rename 可抄）。
- **明确判为「做得对、不要修」**：`ai:ask` 的 `beginAskRequest/endAskRequest` 单飞机制、ASR 的 `lifecycle` 序号、`mutating()` 高阶函数对「漏写广播」的机制化防御、`useAudioCapture` 的三处 disconnect + track.stop + context.close。
- **类型安全维度**：`tsc --noEmit` 两个 project **0 error**，该维度未发现问题。
- **`ipc.ts` 2149 行是否必须拆**：到了，但判据不是行数 —— `ai:ask` 单 handler 占 398 行（`ipc.ts:695-1092`）同时承担 11 件事。给出了 13 文件拆分方案，建议作为 **1.0.21 独立重构**，不在本次发布做。

### 🛡️ 安全卫士（OWASP Top 10 + STRIDE）

- **核心判断**：🟡 有条件可发，**0 严重 / 5 高危**，6 项 P0 全是 10–30 行的小改动。
- **已 PoC 复现的唯一漏洞**：SSRF。`knowledge/web.ts:79-114` 对任意 http(s) 无内网限制，本地起双服务实测 `http://127.0.0.1:PORT/internal/secret` 返回 200，302 跳转内网也跟随成功。
- **最高价值的攻击链**：渲染进程执行权 → `settings:patch({apiURLs})` 改端点 → `ai.testConnection` 带 `Authorization: Bearer <真实密钥>` 发往攻击者地址。**但当前没有 XSS 入口**，所以是纵深防御问题，不是可利用漏洞。
- **最强的一处安全缺口**：三个窗口全部 `sandbox: false` + `disable-gpu-sandbox` → GPU 与渲染进程**同时没有 OS 级沙箱**，只剩 `contextIsolation`（JS 上下文边界，不是进程边界）。
- **双向复核后判为「不成立」的怀疑项**：路径穿越（`shots.ts:99-103` basename+前缀校验、`export.ts` 的 `SHOT_REL_RE` 白名单都做对了）、XSS 直接成立（react-markdown 未启 rehype-raw）、SQL 注入（无 SQL）、命令注入（全仓无 `child_process`/`eval`/`new Function`/`dangerouslySetInnerHTML`）、XXE（DOCX 用正则剥标签，PDF `isEvalSupported:false`）。
- **凭证明文风险的具体形态**：`secrets.ts` 的 `persist()` 每次都把内存里的明文**整份重新加密**，任一次 `isEncryptionAvailable()` 瞬时为 false 就把所有 `enc:` 条目一次性降级成 `raw:` + base64。

### ✅ 质量门神（QA 与发布）

> 说明：本节数字来自质量门神的实测报告，主理人对其中关键项做了独立复跑与核实（605 单测、4 个 e2e 脚本、产物时间戳、`dist/` 内容、`build/` 缺失、`使用说明` 版本）。**其中「Playwright 失败归因」一条，主理人先前的判断是错的，已在下方更正留档。**

| 检查项 | 命令 | 结果 |
|---|---|---|
| 类型检查 | `npm run typecheck`（node + web） | ✅ **0 error**，无输出 |
| 构建 | `npm run build` | ✅ main 27 模块 214.99kB / preload 1 模块 7.17kB / renderer 323 模块；1 个 warning（Vite CJS Node API deprecated） |
| 单元测试 | `node _qa/unit/run.cjs` | **605 / 605 通过，0 失败**（README 声称 605，**完全一致，无虚报**） |
| e2e 主验收 | `main.js` | **25 / 25** |
| e2e 语气词拦截 | `filler-guard-main.js` | **34 / 34** |
| e2e 模拟面试（数据层） | `mock-main.js` | **63 / 63** |
| e2e 导出 | `export-main.js` | **27 / 27** |
| e2e 转写合并 | `utterance-merge-main.js` | **6 / 6** |
| e2e 会话回放 | `session-replay-main.js` | **4 / 4 轮**全部落库，题型/字数/结尾断言全绿 |
| e2e 合计 | — | **155 / 155 通过**（README 声称 149 = 25+34+63+27，逐项对上） |
| e2e 知识库保真 | `kb-fidelity-main.js` | ⏭️ 跳过（需 `IA_ALLOW_REAL_API=1`） |
| Playwright 真窗口 | `npm run test:e2e` | ❌ **12 / 15**，3 failed（见下） |
| 打包配置 | `electron-builder.yml` | ✅ 干净：`files` 只有 `out/**/*` + `package.json`，`!**/*.map`，**未打入 `_qa/`（1.9M）/ `_recover/`（787K）/ `.env` / `docs/`**；`out/` 内无 `.map`、无硬编码 `sk-` |
| 产物一致性 | `dist/*.exe` vs `src/` | ❌ **阻断** |
| 打包冒烟 | `_qa/smoke-packaged.py` | ❌ 无法执行（依赖 `dist/win-unpacked/`，该目录不存在） |
| 版本一致性 | package.json / CHANGELOG / 使用说明 | ❌ 见必修 #11 / #12 |

**Playwright 的 3 个失败（逐个定性，不是笼统「环境问题」）**：

| 用例 | 定性 | 依据 |
|---|---|---|
| `mock.spec.ts:90` | 🔴 **产品行为缺陷** | 提交答案后自动跳题，`getByText(/85 分/)` 找不到；ARIA 快照显示分数已算出但界面已停在「第 2 题」。稳定复现，非 flaky |
| `overlay.spec.ts:124` | 🟡 **测试自身缺陷** | `close()` 会 `fs.rmSync(ownedRoot)` 删掉临时目录，随后 `launchApp({reuseUserDataDir})` 去读已删除的 `settings.json` → ENOENT。**「字号改完重启还在」这条持久化验证实际从未生效** |
| `overlay.spec.ts:95` | 🟢 **4px 视觉差异** | 启动时 `width:620` 被 Windows 无边框最小跟踪尺寸撑到 624，展开走 `setBounds({width:620})` 得 620。`rememberedSize` 存的是设置值而非实际 bounds（`windows.ts:235`） |

**⚠️ 更正主理人先前的一个错误诊断（留档，不掩盖）**：本报告早期版本把 Playwright 首次「15 条全部 60s 超时」判为「环境注入 `ELECTRON_RUN_AS_NODE` 导致 Electron 未启动」。**这个诊断是错的。** 真实原因是**上一次被中断的 Electron 进程残留、占住单实例锁**；质量门神清理 5 个残留进程后，navigation 立即 3/3 通过（6.3 秒）。
判据：如果是环境注入，清理进程不可能让它变绿。
**给后续复跑的人**：跑 Playwright 前必须先确认没有残留 `electron.exe`，否则会得到满屏假失败。

**产物阻断（可复现）**：

```
dist/InterviewAssistant-1.0.20-win-x64.exe   2026-10-29 23:54:43   95,513,943 B
find src -newer <exe> | wc -l                58（其中 12 个是 10-30 当天改动）
out/main/index.js                            2026-10-30 10:56（已重新构建，但未重新出包）
dist/ 内容                                    仅 nsis exe + 使用说明.txt —— 无 portable
build/                                       目录不存在（icon.ico 缺失）
```

被漂移的文件包含 `ipc.ts`、`windows.ts`、`store/*`、`shared/hotwords.ts`、`SettingsPage.tsx` —— 正是本次所有高危问题所在的文件。**不重新出包，下面所有修复都不会到用户手里。**
诚实边界：环境里没有 7z，**无法解包 NSIS 做二进制比对**，以上是时间戳证据而非内容比对；但时间戳已足以判定「必须先重打包」。

### 🔧 排障手（调试与根因）
本次未上场。

### 🎨 设计师（设计系统与视觉）
本次未上场。

---

## 2. 综合审查发现（去重合并，按严重度排序）

### 🔴 阻断（1 条）

| # | 严重度 | 类别 | 位置 | 问题描述 | 建议 | 来源 |
|---|---|---|---|---|---|---|
| 1 | 🔴 | 发布 | `dist/*.exe` | 安装包比 58 个源文件旧（其中 12 个是当天改动），二进制 ≠ 被审查/被测试的代码 | 修完全部 P0 后 `npm run dist` 重新出包 | 产品官 + 质量门神 |
| 2 | 🔴 | 发布 | `dist/` | **portable 产物不存在**：`electron-builder.yml:25` 声明了 `target: portable`，`dist/` 里只有 nsis exe；而随包发出的《使用说明》让用户去找 `-portable.exe` | 决定发不发：发 → 补产物；不发 → 从配置摘掉并同步改说明 | 质量门神 |

### 🟠 高危（12 条）

| # | 类别 | 位置 | 问题描述 | 建议 | 来源 |
|---|---|---|---|---|---|
| 2 | 功能缺陷 | `windows.ts:243` | 兼容模式收起成圆环时 `destroy()` 重建窗口，未停识别、未通知新页面 → 显示「正在识别」但收不到音频，8s 后服务端超时 | 改走 `rebuildOverlayWindow()` + `applyOverlayBounds()`，或补 `beforeOverlayRebuild?.()` + `notifyOverlayRebuilt()` | 产品官 |
| 3 | 数据完整性 | `database.ts:69-73` + `87-110` | 解析失败静默清空，`seedDefaultsIfNeeded()` → `markDirty()` → 400ms 后**用空数据覆盖原文件**，界面零提示 | ①失败时原文件改名 `.corrupt-<ts>` ②失败路径不 markDirty ③正常启动保留 `.bak` ④UI 提示 | 产品官 |
| 4 | 数据完整性 | `secrets.ts:28/39/42/49/61/71-74` | **4 条独立销毁路径，同一终点**（详见 §3） | `rawCache` + `failedKeys` + `dirtyKeys` 三段 persist + tmp+rename + UI 提示 | 安全卫士 + 产品官 |
| 5 | 数据完整性 | `settings.ts:86` | `writeFileSync` 非原子，而同目录 `database.ts:103-105`、`shots.ts:47-49` 都有现成 tmp+rename | 抄现成写法 | 产品官 |
| 6 | 安全/SSRF | `knowledge/web.ts:79-114`（入口 `ipc.ts:1385`、`:1196`） | 任意 http(s) 无内网限制，`redirect:'follow'`。**已 PoC**：127.0.0.1 直连 200、302 跳内网 200 | ①拒绝 localhost/私网/169.254/::1/fc00::7 及非 80-443 端口 ②`redirect:'manual'` 逐跳校验 ③DNS 重绑定防护 | 安全卫士 |
| 7 | 安全/死通道 | `ipc.ts:1362` / `preload:71` | `kb:importPaths` 无路径校验 → 渲染层可读**任意本地文件**；渲染层 0 调用，纯攻击面 | 删 handler + preload 暴露 | 安全卫士 + 产品官 |
| 8 | 安全/死通道 | `ipc.ts:1560` / `preload:93` | `session:addTurn` 可向面试历史**注入任意问答**，走正常广播，UI 看不出异常；0 调用 | 删 | 产品官 |
| 9 | 安全/死通道 | `ipc.ts:659` / `preload:42` | `ai:stream` 接受渲染层自带 `systemPrompt`，且不走 `beginAskRequest()` → 绕过护栏、不可取消、跑满 120s 烧 token；0 调用 | 删 | 安全卫士 + 产品官 |
| 10 | 安全/窗口层 | `windows.ts:78/292/560`、全仓无 `will-navigate`、`Markdown.tsx:26-42` | 仅主窗口设了 `setWindowOpenHandler`；悬浮窗/框选窗走默认（允许开新窗）；`<a>` 只挂 `onClick`，中键 `auxclick` 绕过 | 三窗口统一 `deny` + `will-navigate` 拦截 + `<a>` 加 `onAuxClick` preventDefault | 安全卫士 + 产品官 |
| 11 | 安全/权限 | `index.ts:117-120`、`:130-144` | 权限 handler 不校验 `webContents` 也不校验 origin；`display-capture` 固定 `sources[0]` + `useSystemPicker:false` → 任何该 session 内页面可无提示拿「整屏画面 + 系统声音」 | handler 内校验自有窗口 + `file:` 协议；display-capture 弹一次原生确认 | 安全卫士 |
| 12 | 数据完整性 | `ipc.ts:613-616` | 先 `settings.patch({dataDir})` 后 `new Database(target)`，中间失败 → 设置指向新目录、运行期仍用旧目录，数据与截图从此分居 | 把 patch 挪到实例创建成功之后，或失败回滚 | 产品官 |
| 13 | 数据完整性 | `ipc.ts:1425-1439`、`:1571-1578` + `database.ts:238/289` | `Object.assign(session, patch)` 无字段白名单，`turns`/`startedAt`/`kind` 可被任意覆盖 → 结构损坏后历史页白屏 | 加字段白名单，非白名单丢弃并记诊断 | 产品官 + 安全卫士 |
| 14 | 安全/CSP | `index.html:7`、`overlay.html:7`、`region.html:7` | `script-src 'self' 'unsafe-inline'`（构建产物脚本是外链，`'self'` 已够）；`connect-src ws:` 裸协议 = 任意主机 WebSocket | 去 `'unsafe-inline'`；`connect-src 'self' ws://localhost:*`；补 `object-src/base-uri/form-action 'none'` | 安全卫士 |
| 15 | 输入规模 | `importer.ts:67` + `:137/186/192/195/202/206` | `inflateRawSync` 无 `maxOutputLength`；**6 处 `readFileSync` 全无大小检查**。导一个 500MB `.log` 或高压缩比 docx → 主进程 OOM，应用直接消失（**正常用户也会触发**） | 在 `extractDocument` 入口（`:181`）加一次 `statSync().size` 检查 + `inflateRawSync(raw, {maxOutputLength: 50MB})` | 安全卫士 + 产品官 |
| 16 | 流程 | `CHANGELOG.md:3/20` | 顶部写「当前版本 1.0.18」，速览表最高 1.0.19，**1.0.20 条目完全不存在**（`grep -c "1\.0\.20"` = 0） | 补 1.0.20 四段（起因/根因/改动/实测）+ 更新顶部与速览表 | 产品官 + 质量门神 |
| 17 | **产品行为回退** | `MockPage.tsx:358-361` | 评分成功后 `if (next >= 0) setActiveIndex(next)` **自动跳下一题**，用户看不到分数/点评/示范答案——而 `CHANGELOG.md:193` 明确记录 1.0.18 已改成「停在原地，用户点『下一题』」。界面里同时存在「下一题」按钮，逻辑重复 | 回退成「停在原地」；若产品决定要自动跳，则必须改 CHANGELOG 与 Playwright 用例（当前该用例等于失效） | 质量门神 |
| 18 | 发布工程 | `build/` | 目录不存在，但 `electron-builder.yml:5/20` 引用 `buildResources: build` 与 `win.icon: build/icon.ico`；`pack-win.js` 又固定 `signAndEditExecutable=false` | 补 `build/icon.ico`；否则 exe 显示 Electron 默认图标与默认版本号，且 `build:win` 走图标路径有失败风险 | 质量门神 |
| 19 | 发布工程 | `dist/使用说明.txt` | 第一行仍是 **v1.0.2**（落后 18 个版本），正文引用 `1.0.2-win-x64.exe` / `1.0.2-portable.exe`，末尾「打包时间 2026-10-20」 | 随包文件，必须随版本更新；否则用户按它找包会找不到 | 质量门神 |
| 20 | 回滚能力 | 仓库根 | **没有 git 仓库**（`git status` → not a repository）。无法 revert、无法 tag、无法定位「哪个改动引入的」 | 发布前 `git init && git add -A && git commit && git tag v1.0.20`，成本 2 分钟，把回滚从「手工猜」变成一条命令 | 质量门神 |

### 🟡 中危（12 条）

| # | 位置 | 问题 | 来源 |
|---|---|---|---|
| 17 | `volcano.ts:586-596/598-612` | `lastDefiniteIndex` 假设服务端返回累计数组，若按增量返回会**静默丢整句**（面试官说话、提示板无反应） | 产品官 |
| 18 | `asr/index.ts:177-179` | 健康检查只覆盖 volcano，Whisper 永远返回 true → 采集已死仍显示「启动成功」 | 产品官 |
| 19 | `ipc.ts:1922-1925` + `asr/index.ts:297-306` | `asr:pushAudio` 唯一高频入口无格式校验（传字符串会走 utf-8 编码）且 `pending` 无背压上限 | 产品官 |
| 20 | `ipc.ts:560-567` | `settings:patch` 是万能写入口（可绕 `chooseDataDir` 写 `dataDir`）；`overlay:setContentProtection`/`setAlwaysOnTop` 改了设置却漏发 `settings:changed` → 设置页显示旧值 | 产品官 |
| 21 | `ipc.ts:2134` + `357-369` | 每次点击都 `diag:log` → `appendFileSync` + `statSync`，**主进程同步 IO 阻塞**所有窗口 IPC | 产品官 |
| 22 | `preload:206-212` | `on()` 先 `removeAllListeners(channel)`，`off()` 清空整通道 → 谁能调 `window.api.on()` 就能**摘掉合法 UI 的监听**，配合窗口层缺陷可静默篡改答案渲染 | 产品官 + 安全卫士 |
| 23 | `electron.vite.config.js` | 编译产物落在源码目录，vite 解析顺序 `.js` 优先于 `.ts` → 改 `.ts` 会被**静默忽略** | 产品官 |
| 24 | `store/migrate.ts` + `database.ts:59-74` | 名不副实（做的是目录搬家不是 schema 迁移），数据文件无 `schemaVersion` | 产品官 |
| 25 | `ipc.ts:1411` → `OverlayApp.tsx:148` | `session:list` 无分页无投影，每次写库广播都全量回读所有会话全文，随使用时长单调恶化 | 产品官 |
| 26 | `knowledge/web.ts:127` | GitHub 快路径 `fetch` 无 `AbortSignal`，国内不可达时阻塞约 21s 且无进度提示 | 产品官 |
| 27 | `src/main/` 全文 | **70 个 `ipcMain.handle`，0 个校验 `event.senderFrame`**（37 个直接 `(_event,...)`） | 安全卫士 |
| 28 | `prompts.ts:755-772` + `ipc.ts:867-880/1196` | 网页/知识库内容直入提示词，无「以下内容是不可信数据」约束 → 提示词注入可污染答案、植入钓鱼链接（拿不到 RCE） | 安全卫士 |
| 29 | `package.json:38` + 根目录 | Electron 33.4.11（Chromium 130 已 EOL）；**仓库无任何 lockfile** → 构建不可复现 | 安全卫士 |

### 🟢 低危（7 条）

| # | 位置 | 问题 |
|---|---|---|
| 30 | `asr/index.ts:499` | 死分支 + 误判成功（返回 `{}` 也判「连接成功」） |
| 31 | `volcano.ts:746` | 测试连接无条件 `await sleep(800)` |
| 32 | `ipc.ts:1984` | `overlay:resize` 零调用（实际用的是 `resizeTo`）；`:2084` 注释粘贴错位 |
| 33 | `database.ts:357-369` | `exportRaw` / `importRaw` 从未被调用 |
| 34 | `windows.ts:13-14/36-37` | `ELECTRON_RENDERER_URL` 分支保留在生产构建里 |
| 35 | `ipc.ts:2134` / `357-369` | 诊断日志换行未过滤（可伪造日志行），超 300KB 整体覆盖 |
| 36 | `electron-builder.yml` | 无签名 / 无自动更新 / 无发布哈希（分发风险，文档告知即可） |

---

## 3. 专项深挖：`secrets.json` 的 4 条销毁路径（合并必修 #4）

这是本次全检**最值得单独看**的一处。四条路径终点相同（凭证不可逆丢失或降级），但**修法各不相同**，所以合成一条必修、四种改法：

```ts
// :28  load()      解不开就当空
this.cache[key] = this.decrypt(value)
// :72-73 decrypt() catch
return ''
// :39  persist()   把「空」当值重新加密
encrypted[key] = this.encrypt(value)
// :49  encrypt()   空值直接返回空串
if (!value) return ''
```

| # | 路径 | 触发条件 | 后果 | 修法 |
|---|---|---|---|---|
| 1 | `load()` JSON 解析抛异常 → cache 整体为空 → 下次 write 落盘 | 文件损坏、磁盘满、杀软锁文件、断电 | **全部凭证消失** | 备份 `.corrupt-<ts>` + 失败路径不落盘 |
| 2 | 单条 `decrypt()` 失败 → 写成 `""` → 密文被覆盖 | **换过 Windows 账户**、拷贝到另一台机器、管理员重置密码、漫游配置 | **该条永久丢失**，且文件结构完全正常，排障想不到是「被覆盖」 | `rawCache` 保留原密文，`failedKeys` 标记，**绝不重算** |
| 3 | `isEncryptionAvailable()` 瞬时 false → `persist()` 全量重新加密 → 全部 `enc:` 降级 `raw:` base64 | DPAPI 异常、企业策略 | **全部凭证变可逆编码** | 未修改条目原样写回原密文（需新增 `dirtyKeys`） |
| 4 | `writeFileSync` 非原子（`:42`） | 写入中途崩溃/断电 | 文件截断 | tmp+rename（抄 `database.ts:103-105`） |

**关键补充**：路径 2 的二次伤害是必然发生的 —— 用户发现 Key 读不出来 → 去设置里重填**那一个** → `persist()` 把只有这一条的 cache 落盘 → 其余 5 家 + 火山三项同时消失。

**必须加一条 UI 提示**（否则前三条修法只能防再发生，救不回已经发生的）：
> 「检测到 N 个凭证无法解密（可能换过机器或账户），请重新填写。」

**定级说明（务必注意，不要误读）**：本条列 P0 的理由是「**改动小 + 后果不可逆 + 全程静默**」，**不是因为它可被攻击者利用**。四条路径的触发条件都是环境异常（文件损坏、换账户、DPAPI 异常、写入中断），没有一条由外部输入控制。这是可靠性缺陷，不是安全漏洞 —— 排期上按 P0 做，但不要按「有可利用漏洞」对外描述。

**严重度排序（不是并列，实施时按这个顺序）**：

1. **`database.json` 最严重** —— 它是**自动**触发的：`load()` 失败 → `seedDefaultsIfNeeded()` 发现知识库为空（`:78`）→ 填 2 个预置项 → `markDirty()`（`:83`）→ 400ms 后 `flush()` 覆盖（`:90`）。**不需要用户做任何动作**，一次启动就完成销毁。
2. **`secrets.json` 次之** —— 需要一次 `write()` 触发，而 `write()` 只有两个调用点（`ipc.ts:572` 填 Key、`:580` 填 ASR 凭证），触发面比 database 窄。
3. **`settings.json` 再次** —— 同样要一次 `patch()` 才落盘，且用户改设置的频率低。

**统一原则**（建议给实施者，三个 store 通用）：`load()` 一律改成「解析/解密失败 → 备份原文件 → 用空/默认值启动 → **在用户第一次写入之前不落盘**」。

**⚠️ 但这个原则直接套到 `database.ts` 上会失效，实施时必须注意**：`load()` 末尾调用了 `seedDefaultsIfNeeded()`（`:73`），而该方法在知识库为空时会**主动** `markDirty()`（`:83`）。所以即使给 `load()` 加了「失败不落盘」，seed 这一行仍然会在 400ms 后把空数据写回去。**必须额外加一个 `suppressPersist` 标志**，让 `markDirty()` 在「本次启动是失败恢复状态」时直接 return，直到用户第一次真实修改数据才解除。

**另一处结构性缺陷**：全仓 `grep "suppress|.bak|corrupt|backup" src/main/` → **0 处**。项目里**没有任何备份设施**，`dataDir` 内没有任何自动快照。所以上面所有修法的「备份原文件」都是**从零新增**，不是复用现有机制——排期时不要按「改两行」估。

**建议同时加一条诊断**：`failedKeys` 非空时，除了 UI 提示，还应在 `diag.log` 里留一行 `[secrets] 解密失败: <key>`（**只记 key 名，绝不记值**）。理由：这类问题用户报「我的 Key 没了」时，日志里目前什么线索都没有。

---

## 4. 交叉验证记录（本次全检的方法学产出）

三轮对账中，两位专家互相纠正了 **5 处**错误，其中 3 处是**定级会错**的：

| # | 谁错 | 错在哪 | 谁纠正 | 影响 |
|---|---|---|---|---|
| 1 | 产品官 | 「三个窗口都设了 `setWindowOpenHandler`」—— 实际全仓仅 1 处 | 安全卫士 grep 复核 | 若采信，F-03 会被误降级，整条攻击链被漏 |
| 2 | 产品官 | 「渲染进程沙箱不受影响」—— 照抄了 `index.ts:35-53` 的注释 | 安全卫士 | 真实姿态是 GPU + 三个渲染进程**全无 OS 级沙箱**，注释有误导性 |
| 3 | 产品官 | 「没有 XSS ⇒ 没有注入入口」 | 自查后承认 | 漏了窗口创建与导航这一整层 |
| 4 | 安全卫士 | 「`settings:patch` 加字段白名单」会砍掉 Ollama 自定义端点 | 产品官 | 改为「scheme 校验 + 密钥绑 host + dataDir 摘出」三件套 |
| 5 | 双方 | 死通道数量（2 → 5）、`importer.ts` 读取处数（3 → 6） | 双向 grep | 必修 #7/#15 的范围各扩大一倍多 |

**主理人独立复核并闭合的关键事实**（专家未能完成的运行时验证）：

```
探针：_qa/e2e/_probe-window-open-main.js（本次新增，可复跑）
命令：node _qa/e2e/run.cjs _probe-window-open-main.js

悬浮窗自身 typeof window.api = object
window.open 返回: returned-window-proxy
新增 webContents 数量: 1
  继承的 preload: (无)
  继承的 contextIsolation: true
  继承的 nodeIntegration: false
  继承的 sandbox: true
  ★ 新窗口内 typeof window.api = undefined
```

**结论：新窗口不继承 preload，远程页拿不到 `window.api`。** 因此：
- 必修 #10（窗口层）定级维持 🟠 高，**不升 🔴**；
- 「若跳过 #10 则 `settings:patch` 必须升必修、结论降为不建议发」这个条件分支**不触发**；
- 但 #10 仍必须修：它决定「用户中键点一个链接会不会在应用内弹出远程页面」，且是 #7/#8/#9 三条死通道的闸门。

---

## 5. 明确「做得对、不要当 bug 修」的项

两位专家独立复核后一致确认，列出以防后续误改：

| 现象 | 为什么是对的 |
|---|---|
| 路径穿越防护扎实：`shots.ts:99-103`（basename + 前缀校验）、`export.ts:12/66/83`（`SHOT_REL_RE` 白名单）、导出路径由 `dialog.showSaveDialog` 决定 | 两个怀疑方向均不成立 |
| 无 `eval` / `new Function` / `child_process` / `dangerouslySetInnerHTML`；`react-markdown` 未启 `rehype-raw` | LLM 输出的 HTML 会被转义，XSS 直接成立不成立 |
| `app:openExternal` 有 http/https 白名单（`ipc.ts:2046-2053`，`shared/url.ts`） | 全文少数几个「从机制上封住」而非靠调用方自律的地方 |
| 悬浮窗 `focusable: false` + `showInactive()`，收不到键盘 | 故意不抢焦点，语音源切换走全局热键是唯一解 |
| 收起态 44px 实心圆环 | 透明像素在系统层面本就点击穿透 |
| JSON 存储而非 SQLite | 零原生依赖换「装完就能跑」，问题在 `load()` 失败路径不在选型 |
| 字数「上限 + 下限」双约束、按整句砍 | 不劈词是刻意的 |
| `mutating()` 高阶函数强制广播 | 对「漏写广播」的机制化防御，设计质量高于平均 |
| `ai:ask` 的单飞机制、ASR 的 `lifecycle` 序号、`onDisconnected` 的引擎比对 | 全文最扎实的部分，正确解决了「connect 期间用户按静音」等竞态 |

---

## 6. 交付清单

### 必修（P0，13 项，含重新出包）

| # | 行动 | 负责方 | 改动量 | 紧急度 |
|---|---|---|---|---|
| 1 | 删 5 个死通道：`kb:importPaths` / `session:addTurn` / `ai:stream` / `asr:forceTrigger` / `overlay:move` | 主进程 | 删 ~40 行 | P0 |
| 2 | 三窗口 `setWindowOpenHandler(() => ({action:'deny'}))` + `will-navigate` 拦截 + `Markdown.tsx` `<a>` 加 `onAuxClick` | 主进程 + 渲染 | ~15 行 | P0 |
| 3 | 权限 handler 校验 `webContents` 属于自有窗口 + `file:` 协议；display-capture 弹一次确认 | 主进程 | ~10 行 | P0 |
| 4 | SSRF：内网/回环黑名单 + 非 80-443 端口拒绝 + `redirect:'manual'` 逐跳校验 | 主进程 | ~30 行 | P0 |
| 5 | CSP：去 `'unsafe-inline'`，`connect-src` 收窄到 `ws://localhost:*`，补 `object-src/base-uri/form-action` | 渲染 | 3 行 | P0 |
| 6 | `importer.ts` 入口 `:181` 加 `statSync().size` 检查 + `:67` 加 `maxOutputLength` | 主进程 | 2 行 | P0 |
| 7 | 数据完整性四件套：`database.load` 失败不覆盖（**含 `suppressPersist` 抑制 seed 触发的 `markDirty`**）+ `settings`/`secrets` tmp+rename + `secrets` 三段 persist + 解密失败 UI 提示 | 主进程 | ~1 天 | P0 |
| 8 | `windows.ts:243` 收起重建改走 `rebuildOverlayWindow()`（补停识别 + 通知新页面） | 主进程 | 2 行 | P0 |
| 9 | `ipc.ts:613` 把 `settings.patch({dataDir})` 挪到 `new Database()` 成功之后 | 主进程 | 1 行 | P0 |
| 10 | **裁决模拟面试「提交后是否跳题」并改代码**：`MockPage.tsx:358-361` 回退成「停在原地」（与 `CHANGELOG.md:193` 一致） | 渲染 | 删 1–2 行 | P0 |
| 11 | `CHANGELOG.md` 补 1.0.20 四段 + 更新顶部「当前版本」与速览表 | 文档 | 30 分钟 | P0 |
| 12 | `dist/使用说明.txt` 从 v1.0.2 更新到 v1.0.20，并处理 portable 的表述 | 文档 | 15 分钟 | P0 |
| 13 | 决定 portable 发不发：发 → 补产物；不发 → 从 `electron-builder.yml:25` 摘掉 | 发布 | 5 分钟 | P0 |
| 14 | **最后**：`npm run dist` 重新出包（产物必须晚于所有 src 改动）+ 跑一次打包冒烟 | 发布 | — | P0，**必须最后做** |
| 15 | 发布前 `git init` + commit + `tag v1.0.20`，并把 exe 归档到独立目录 | 发布 | 2 分钟 | P0（回滚能力） |

> 表中 15 行对应 13 个问题（#13/#14 是发布动作，#15 是回滚能力），按依赖顺序排列。

### 建议 1.0.21（P1）

> **口径差异说明（两处，已披露而非隐藏）**
> 安全卫士给出的是 **7 项 P0**（F-01 / F-02+F-16 / F-03 / F-04 / F-05 / F-08 / F-06+F-17），本报告是并集（含产品官的功能与数据条目 + 质量门神的发布工程条目）。两处分歧：
> 1. **F-05（`settings:patch` 改 `apiURLs` 外泄密钥）**：安全卫士判 P0，本报告判 P1。理由：窗口层（#2）修好且当前无 XSS 入口后，它需要「先有渲染进程执行权」才可利用；且它的完整修法约 1 天、跨 2 模块，会拖长本次发布。**若负责人倾向「顺手做掉」，按 P1 第 13 条执行即可，不影响其余排期。**
> 2. **F-07（`importer.ts` 输入规模上限）**：安全卫士判 P1，本报告判 P0。理由：它对**正常用户**也会触发（导入 500MB 文件即 OOM），不是纯攻击面，且修复只有 2 行。

| # | 行动 | 说明 |
|---|---|---|
| 12 | `ipc.ts:1425/1575` + `database.ts:238/289` 加字段白名单 | 一次性白屏风险 |
| 13 | `settings:patch` 加白名单；`apiURLs` 改「scheme 校验 + 密钥绑 host（换 host 强制重填）+ `dataDir` 摘出」 | **跨 2 模块，约 1 天**，别按 3 行估 |
| 14 | 统一 `handle()` 包装器校验 `event.senderFrame`，用 **`webContents.id` 白名单**（不要用 URL 前缀匹配，`http://localhost:5173.evil.com` 可穿透） | ~15 行 |
| 15 | 评估 `sandbox: false` → `true` | `preload/index.ts` 只 import `electron`，无 Node 内置模块，**理论上零功能代价**；需回归「提示板截图 / 语音采集 / 托盘 / 热键」四条链路。本次探针已观察到 Electron 默认子窗口 `sandbox: true` 正常工作 |
| 16 | Electron 升级到受支持版本 + 提交 lockfile + CI 用 `npm ci` | 需回归 GPU 黑屏 workaround |
| 17 | `ipc.ts` 拆分（13 文件方案）+ 把 `buildAskPlan` / `refineAnswer` 抽成纯函数进单测 | 纯搬迁不改行为 |
| 18 | `package.json` 补 `test:unit` 脚本 | 605 项断言目前无一键入口 |

---

## 7. 回滚预案

**先说最要命的一点：这个项目没有 git 仓库。**

```
$ git status
fatal: not a git repository (or any of the parent directories): .git
```

→ **无法 `git revert`、无法 tag 归档、无法定位「哪个改动引入的」。** 这次一旦发出去出问题，只能靠人工比对文件时间戳排查。

1. **发布前先做**：`git init && git add -A && git commit && git tag v1.0.20`。这是唯一能让回滚从「手工猜」变成「一条命令」的动作，成本 2 分钟。
2. **发布前同时做**：把 1.0.20 和上一版 1.0.19 的安装包**归档到独立目录**（不要只留 `dist/` 一份，下次打包会覆盖）。
3. **发布后出 P0 故障**：下架下载链接 → 引导用户「设置→关于」确认版本 → 卸载后重装 1.0.19。
4. **⚠️ 数据兼容风险未验证**：用户数据在 `%APPDATA%/interview-assistant-win`（`settings.json` / `secrets.json`）与 `Documents/InterviewAssistantData`（`interview-assistant.json`）。**1.0.19 能否正确读取 1.0.20 写出的数据，本次没有验证。** 若 1.0.20 改了 schema，降级会导致「记录消失」或「设置重置」——**回滚本身可能造成数据丢失**。发布前用 1.0.20 造几条数据、再用 1.0.19 打开验证一次。
5. **数据损坏类故障**：必修 #7 上线后，三处 store 都会留 `.corrupt-<ts>` 备份，回滚后用户可手工改回文件名恢复。
6. **不建议的做法**：不要为了让某个修复上线而临时改动 `electron-builder.yml` 的 `files` 白名单 —— 当前配置干净（只打 `out/**/*` + `package.json`，`_qa/` 1.9M 与 `_recover/` 787K 都不进包），改动会引入源码泄漏风险。

---

## 8. 待完善 / 已知局限

- **这个项目没有 git 仓库**（`git status` → not a repository）。这是回滚能力的根本缺口：无法 revert、无法 tag、无法定位「哪个改动引入的」。发布前花 2 分钟 `git init` + tag，是本次全检里性价比最高的一条建议。
- **数据向后兼容完全未验证**：1.0.20 写出的 `interview-assistant.json` / `settings.json` 被 1.0.19 打开会怎样，没有任何验证。**若降级会导致「记录消失」或「设置重置」，那么回滚本身就会造成数据丢失**。建议发布前用 1.0.20 造几条数据、再用 1.0.19 打开验证一次。
- **Playwright 的 3 个失败里有 1 个是产品缺陷**（模拟面试自动跳题），另 1 个让「字号持久化」这条防线长期空转（`overlay.spec.ts:124`）。也就是说 15 条真窗口用例中，**实际有效的只有 12 条**。
- **`sandbox: true` 的可行性未实测**：仅从 preload 依赖面判断「理论上零代价」，需实际改一次跑回归才能确认。
- **未做真实模型链路验证**：需要真实额度（`IA_ALLOW_REAL_API=1`）的用例本次全部跳过（`kb-fidelity` / `mock-real` / `twenty-rounds`），语音识别与 LLM 生成的真实端到端表现不在覆盖范围内。其中**火山 `request.context` 的二次序列化**（热词/纠正词必须 `JSON.stringify` 成字符串，写成对象会被服务端静默忽略）属高风险未验证项。
- **打包冒烟这道关卡实际是空的**：`_qa/smoke-packaged.py` 依赖 `dist/win-unpacked/`，而 `pack-win.js` 打完即删。**「双击能不能出窗口」在 1.0.20 上没有证据。** 建议重打包后先 `npm run build:dir` 再跑冒烟。
- **无代码签名 / 无自动更新**：属分发风险，`dist/使用说明.txt:11` 已披露。建议补充发布页 SHA-256，并明写「不会自动更新」。
- **本次全检未修改任何产品代码**。唯一新增文件是安全探针 `_qa/e2e/_probe-window-open-main.js`（可复跑、可删除）。质量门神清理了 3 次残留 Electron 进程、删除了 `shots/overlay-history.png` 与两个临时诊断脚本。

---

## 9. 成员产出索引

- **gstack-product-reviewer（产品官）**：对话内回传 v1→v7 共 7 轮，最终 25 条（1🔴/10🟠/10🟡/4🟢），含 `ipc.ts` 13 文件拆分方案、「设计取舍」表、`secrets.ts` 四条销毁路径与三段 persist 修法。
- **gstack-security-officer（安全卫士）**：`deliverables/gstack/security-audit-v1.0.20.md`（17 条：0 严重 / 6 高危 / 7 中危 / 4 低危），含完整 STRIDE 威胁模型、OWASP Top 10 检查表、Electron 14 项专项清单、SSRF PoC 记录。
- **gstack-qa-lead（质量门神）**：本报告 §1 的测试总表与 §2 的 #2/#10/#11/#12/#17/#18/#19/#20 全部来自其报告；`_qa/e2e/*-report.txt`、`_qa/unit/` 为原始产出。**它是三路里唯一发现「模拟面试自动跳题」这条产品回退的**，并纠正了主理人对 Playwright 失败的错误诊断。
- **主理人独立产出**：`_qa/e2e/_probe-window-open-main.js`（闭合 F-03 定级）+ 全部交叉复核（`grep`/`find`/`wc` 原始输出）。

---

> 本报告由软件工坊 AI 协作生成，关键决策请由工程负责人复核。

---

## 10. 修复后状态（2026-10-30 收尾，主理人自测）

> 本节在全检之后追加，记录 13 项 P0 与发布工程问题的**修复结果与复测数字**。上文（§1–§9）保持原样，不改写当时的结论。

### 结论变更

**🔴 No-Go → 🟡 条件 Go → 结论：可以发。** 阻断项 2 条全部关闭：

| 原阻断项 | 状态 | 证据 |
| --- | --- | --- |
| ①安装包落后源码 58 个文件 | ✅ 关闭 | `npm run dist` 重新出包，`out/` 与 `src/` 同步；产物 2 个（安装版 92.1MB / 免安装版 91.9MB） |
| ②`dist/` 缺 portable 产物 | ✅ 关闭 | `InterviewAssistant-1.0.20-portable.exe` 已产出（91.9MB） |

### 复测数字

| 项 | 全检时 | 修复后 |
| --- | --- | --- |
| 单元测试 | 605 / 605 | **630 / 630**（+25 条 SSRF 用例） |
| e2e（四项口径） | 149 / 149 | **149 / 149**（main 25 / filler-guard 34 / mock 63 / export 27） |
| `npm run typecheck` | 0 error | 0 error |
| `npm run build` | 通过 | 通过 |
| 打包冒烟 | ❌ 无法执行 | ✅ 通过（主页面加载 `index.html` + `diag.log` 写出） |
| exe 图标 | 无（Electron 默认） | `RT_GROUP_ICON 1 组 / RT_ICON 7 张`，版本 1.0.20 |
| 生产 CSP | `script-src 'self' 'unsafe-inline'` | `script-src 'self';` / `connect-src 'self';` |
| `window.open` 探针 | `returned-window-proxy`，新增 1 个 webContents | `returned-null`，新增 0 个 |
| SSRF PoC | 200（含 302 跳内网） | 拒绝 |

### 两条诊断更正（留档，不删）

1. **Playwright 3 个失败**：原判「工具链注入 `ELECTRON_RUN_AS_NODE`」→ 实为**残留进程占单实例锁**，清掉后 3/3 通过（6.3s）。
2. **打包冒烟「进程存活但无可见窗口」**：原疑「新包有问题」→ 实为**冒烟脚本自身缺陷**。两层原因：①Git Bash 下 `SystemRoot`/`ComSpec`/`PATH` 不在 `os.environ`，过滤后子进程没有系统根目录；②把「首次启动写 `settings.json`」当必要条件，而 `SettingsStore.load()` 缺失时只回默认值不落盘 —— 该条件恒为假。CDP 决定性证据：同一份产物 `visibilityState=visible`、DOM 7000+ 字符、视口 1180×800。冒烟已改为按「主页面加载 + `diag.log` 写出」判定。

### 仍未验证 / 建议发布前人工确认

- **「双击后窗口出现在桌面上」仍需人工看一眼**。本次所有自动化都在工具沙箱内拉起进程，OS 级窗口枚举在该环境下不可靠（见上），CDP 能证明界面渲染完成，但「用户桌面上看得见」这件事只能由人确认。建议发布前手动双击一次 `dist/win-unpacked/InterviewAssistant.exe`。
- **数据向后兼容（1.0.20 → 1.0.19 降级）** 仍未验证，回滚仍有丢数据风险。
- **`sandbox: true` 可行性** 仍未实测。
- **真实模型链路**（`IA_ALLOW_REAL_API=1` 的用例）仍未跑。
- **无代码签名 / 无自动更新**：分发风险，`docs/使用说明.txt` 已披露。

### 本次新增/修改的工程文件

- `scripts/pack-win.js`：改调 `electron-builder/cli.js`（原来 `npx.cmd` 在本机不存在，脚本从没真正跑起来）；带图标优先、失败降级；渲染使用说明；核对产物是否齐全。
- `scripts/check-icon.js`：补真正的 PE 资源目录遍历（原注释声称检查图标，实际只查版本号）。
- `scripts/make-icon.py`：生成 `build/icon.ico`（7 个尺寸 16–256）。
- `docs/使用说明.txt`：新建主副本，`{{VERSION}}` / `{{BUILD_DATE}}` 由打包脚本渲染；修正热键（原文写的 `Ctrl+←/↓/→` 在代码里不存在，真实是 `Alt+Shift+M/S/X`）。
- `_qa/smoke-packaged.py`：补齐系统环境变量、改用 CDP 判定、加残留实例预检。
- `.gitignore` + `git init` + tag `v1.0.20`（215 个文件，无 `node_modules`、无密钥与真实数据）。
