# 恢复说明（2026-10-29）

工作区目录被清空后，从 WorkBuddy 自己的会话历史里把源码重建了出来。
这份文件记录**恢复了什么、怎么恢复的、还差什么**，别删。

## 结论先说

| 东西 | 状态 | 在哪 |
| --- | --- | --- |
| 应用安装包 1.0.20 | ✅ 完好 | `dist/InterviewAssistant-1.0.20-win-x64.exe` |
| 已安装的 1.0.18 | ✅ 完好 | `D:\viwew\InterviewAssistant\InterviewAssistant.exe` |
| 你的数据（历史 / 知识库 / 密钥） | ✅ 完好 | `%APPDATA%\interview-assistant-win` |
| 源码 90 个文件 | ✅ 已重建 | 本目录 |
| 构建配置 15 个文件 | ❌ 缺失 | 见文末清单，需重新生成 |

**数据没丢。** `%APPDATA%\interview-assistant-win` 里的 `diag.log`、`settings.json`、
`secrets.json`（DPAPI 加密的 API 密钥）和 `data\`（会话历史、知识库）全部原样保留，
日期到 10-29 23:30 还在写。装回 1.0.20 就能接着用。

## 源码是怎么找回来的

WorkBuddy 每次改文件都会留两份痕迹，都在 `C:\Users\15539\.workbuddy-ai\` 下：

1. **会话记录** `projects/<项目>/<会话>.jsonl`
   每一次 `Write` 带完整内容、每一次 `Edit` 带 old/new 字符串。按时间顺序重放，
   就是文件在会话结束时的真实状态 → 用 `_recover/replay.py` 重建了 63 个文件。

2. **改动前快照** `file-history/<会话>/<内容哈希>@vN`
   每次改动**前**把整个文件存一份。对「只被 Edit 过、没有 Write 基线」的文件
   （早于本会话创建的那些），拿最后一条 Edit 的 `old_string` 当指纹去快照里找，
   命中它的最新一版就是「最后一条编辑动手前」的完整内容，套上这条编辑即得最终版
   → 用 `_recover/recover_bases.py` 找回了 28 个文件。

两个坑值得记下来：

- **换行**：磁盘上是 CRLF，会话里的 `old_string` 是 LF。不归一化，一条都对不上，
  第一版就是这么「全部 0 命中」的。
- **快照的 `@vN` 不是时间顺序**：`v1` 和 `v20` 内容可能一模一样（20 个槽位循环覆盖），
  所以不能按版本号大小判断新旧，只能按文件 mtime 排序。

校验：`package.json` 是 `1.0.20`、`promptTypes.ts` 里有「第五次校准」和
`general: { maxChars: 200 }`、`ipc.ts` 里 70 个 `ipcMain.handle`（与 IPC 审计的
70 个通道一致）、`_qa/unit/tests.ts` 2648 行。说明重建的是**最后一次改动之后**的状态。

## 还差什么（15 个文件）

这些是脚手架和打包配置，当初是用 shell 命令（heredoc）建的，从来没经过编辑器，
所以既没有 Write 记录也没有快照：

```
electron.vite.config.ts
tsconfig.json / tsconfig.node.json / tsconfig.web.json
electron-builder.yml
tailwind.config.js / postcss.config.js
scripts/pack-win.js / scripts/check-icon.js
src/renderer/index.html
src/renderer/src/main.tsx
src/renderer/src/env.d.ts
src/renderer/src/assets/*.css
resources/icon.png（打包图标）
```

`package.json` 里 `dist` / `check:icon` / `typecheck:*` 都指向它们，缺了跑不起来。
好在都是标准 electron-vite 模板 + 本项目少量定制，重新生成后
`npm install && npm run typecheck && npm run build` 能验证是否一致。

## 怎么再跑起来

```bash
npm install            # node_modules 没恢复，需要重装
npm run build          # 需要先补齐上面 15 个文件
npm run typecheck
node _qa/e2e/run.cjs filler-guard-main.js
```

只想要能用的程序：直接装 `dist/InterviewAssistant-1.0.20-win-x64.exe`，
它和原来的数据目录是同一套，装完历史记录还在。

## 恢复脚本

`_recover/replay.py`、`_recover/recover_bases.py` 留着——以后再有类似情况可以直接用，
改掉里面的 `PROJ` 常量即可。

---

## 最终状态（2026-10-30 验证通过）

上面「还差构建配置」那段已经补完了，项目现在是**可编译、可运行、测试全绿**的。

### 补齐的构建配置

| 文件 | 作用 |
|---|---|
| `tsconfig.json` / `tsconfig.node.json` / `tsconfig.web.json` | 主进程 + 渲染进程两套编译域，`@shared` / `@renderer` 别名 |
| `electron.vite.config.ts` | 三渲染入口：`index.html` / `overlay.html` / `region.html` |
| `tailwind.config.js` / `postcss.config.js` | `app-*` 色板与组件类 |
| `src/renderer/*.html` + `src/renderer/src/{main,overlay,region}.tsx` | 三个页面的挂载点 |
| `electron-builder.yml` + `scripts/pack-win.js` | 打包配置（跳过 winCodeSign，绕开解压失败） |

### 类型检查补回的缺失契约

恢复出来的源码里有几处「停在了加字段之前」的版本，对着调用点反向补齐：

- `ConversationTurn.dimensions`（四维打分）与 JSON 导出里的 `feedback` / `suggestedAnswer` / `dimensions`
- `AppSettings.searchProvider` 默认值、`VolcanoCallbacks.onDisconnected?`、`AsrManagerEvents.onDropped?`
- `AsrManager.emitUtterance()`（ASR 唯一出口，语气词在这里被拦掉）
- `kbMatch.normalizeAliases()`（别名拆分 / 剥空 / 去重 / 封顶 8 条）
- `windows.setOverlayRebuildHandler()` + `overlay:rebuilt` 通知
- `hotwords.HOTWORD_PRESETS` / `HotwordBudget.words`
- `preload/index.d.ts` 的 `declare global { interface Window { api } }`
- `store.ts` 的 `PageKey` 加 `'mock'` + `mockReportId`
- `KnowledgePage` 的「其他叫法」输入框与搜索

### 验证结果

```
npx tsc -b                     → 0 error
npm run build                  → 主进程 215 kB / preload 7.2 kB / 渲染 3 个入口
node _qa/unit/run.cjs          → 605 / 605
node _qa/e2e/run.cjs main.js   → 25 / 25
node _qa/e2e/run.cjs filler-guard-main.js → 34 / 34
node _qa/e2e/run.cjs mock-main.js         → 63 / 63
node _qa/e2e/run.cjs export-main.js       → 27 / 27
```

### 两个环境坑（换机器重跑时会再遇到）

1. **`npx tsc -b` 会往 `src/` 里吐 `.js`**：两个 tsconfig 都是 `composite: true` 且没有
   `outDir`，`-b` 模式会就地 emit。日常验证请用 `npm run typecheck`（带 `--noEmit --composite false`）。
2. **`node_modules/electron/dist` 缺失**：`electron` 的 postinstall 下载会失败，
   但缓存里有现成的 `electron-v33.4.11-win32-x64.zip`
   （`%LOCALAPPDATA%\electron\Cache\<hash>\`），7z 解到 `node_modules/electron/dist`
   再写 `path.txt` = `electron.exe` 即可，不需要联网。
