# R14 能力 PoC：Electron 在 Windows 上的 loopback 是否包含本进程音频

**结论：包含。** 本应用自己播放的声音会被 `audio: 'loopback'` 录进去。
**但本项目当前没有任何播放音频的功能**，所以 R14 不是现存缺陷，而是「将来加 TTS/提示音时会踩的坑」。建议：记入清单、加护栏注释，不投入实现。

- 日期：2026-11-28
- 脚本：`_qa/e2e/r14-loopback-poc.js`（复现：`node _qa/e2e/run.cjs r14-loopback-poc.js`）
- 环境：electron 45.1.0 / chrome 156.0.8078.49 / win32 / 采样率 48kHz

## 一、问题是什么

原版 macOS 用 ScreenCaptureKit，可以设 `excludesCurrentProcessAudio = true`，因此 App 自己播放的 TTS / 提示音不会被自己的 ASR 录回去形成循环。

本项目在 `src/main/index.ts:174` 用 `session.defaultSession.setDisplayMediaRequestHandler` + `audio: 'loopback'` 拿系统音频，这是「整块声卡回环」，没有排除本进程的参数。`src/renderer/src/overlay/useAudioCapture.ts:152` 再 `getDisplayMedia({ video: true, audio: true })` 取音频轨。

「到底包不包含本进程音频」是能力问题，Chrome/Electron 没有对应 API 文档保证，只能实测。

## 二、怎么测的

用三个窗口分离「外部声音」与「本应用的声音」：

| 窗口 | 角色 | 播放 |
| --- | --- | --- |
| `captureWin` | 采集方，跑 FFT 分析 | 不播 |
| `externalWin` | 冒充 Zoom / 腾讯会议那一路外部声音 | 440 Hz |
| `selfWin` | 冒充本项目 overlay 播 TTS / 提示音 | 1000 Hz |

采集用和主进程完全相同的 handler 配置（`desktopCapturer.getSources` + `callback({ video, audio: 'loopback' })`），在采集窗口里对录到的音频做 8192 点 FFT，统计 440 Hz 与 1000 Hz 附近频带（±20/±25 Hz）的峰值均值。

四次对照：

1. 都不播（静音基线）
2. 只 externalWin 播 440 Hz（验证 loopback 通路是通的）
3. externalWin 播 440 Hz **且** selfWin 播 1000 Hz（混合场景）
4. 只 selfWin 播 1000 Hz（自己单独发声时）

## 三、实测数据（8bit 频谱峰值，满量程 255）

| 对照 | avg440 | avg1000 | maxAll |
| --- | --- | --- | --- |
| 1. 静音 | **0** | **0** | 0 |
| 2. 只外部 440Hz | **165** | 1 | 185 |
| 3. 外部 440 + 自身 1000 | **148** | **140** | 177 |
| 4. 只自身 1000Hz | 2 | **149** | 167 |

## 四、判读

- **正对照成立**：静音时两个频带都是 0，说明没有别的声音混进来。
- **loopback 通路可用**：外部 440 Hz 峰值 165，通路通的。
- **自我回灌成立**：只播自身 1000 Hz 时，录到 149 —— 本进程音频确实进了 loopback。
- **混合场景两者都在**：148 / 140，两边都录得到，不存在「后播的盖掉另一个」的频谱竞争。

结论：**Electron 45 在 Windows 上的 `audio: 'loopback'` 不排除本进程音频。**

## 五、对本项目的实际影响：目前为零

我核查了全仓，应用自身**没有任何播放音频的代码**：

```
$ grep -r "speechSynthesis|new Audio|createOscillator|\.play(" src/
src/renderer/src/overlay/useAudioCapture.ts:71   const contextRef = useRef<AudioContext | null>(null)
src/renderer/src/overlay/useAudioCapture.ts:180  const context = new AudioContext()
```

仅有的两处 `AudioContext` 都在采集侧（分析波形），不是播放。本项目没有 TTS、没有提示音、没有语音播报 —— 答案只上屏不朗读。

所以 R14 描述的那个「自己录自己 → 无限循环」场景，**在本项目当前形态下不会发生**。它不是现存 bug。

## 六、建议

**不投入实现，改为「护栏 + 记录」**：

1. **加护栏注释**：在 `src/main/index.ts:174` 那个 handler 上方写清「loopback 包含本进程音频（2026-11-28 实测）」，在 `useAudioCapture.ts` 的 system 分支同样标注。防止将来有人加 TTS 时不知不觉踩进去。
2. **将来若真要加 TTS/提示音**，按成本从低到高有三条路（届时再评估，现在不做）：
   - **最省事**：播放期间暂停往 ASR 送音频（`asr:pushAudio` 打个门禁）。缺点是朗读期间外部声音也听不到。
   - **最干净**：播放走另一个输出设备（比如让用户把 App 声音路由到第二块声卡/虚拟设备），loopback 只录主设备。
   - **最复杂**：采集侧做自适应回声消除（AEC）。成本高，且现有内容门槛 `classifyUtterance` 已能滤掉大部分非问句，不划算。
3. **从待办清单移除 R14**，避免它继续占「未完成」的格子 —— 它依赖的是一个当前不存在的功能。

## 七、这次 PoC 踩的坑（给以后的脚本）

- **`data:text/html` 页面不是安全上下文**（`window.isSecureContext === false`），`navigator.mediaDevices` 直接是 `undefined`。第一次跑就是这样静默失败的，报错还是 `Cannot read properties of undefined`。改用 `loadFile()` 加载本地 html（`file://`）才有 mediaDevices。
- 第一次跑时我的判读逻辑给了「已天然排除」的错误结论 —— 因为 `selfCaptured` 在 `ok:false` 时恒为 false。**判读必须先校验每个对照的 `ok`，不能让「测量失败」被当成「否」**。这次是回头核对才发现，已改成显式「无结论」分支。
- FFT 分析放渲染进程做（WebAudio 现成），主进程只负责起窗口和取结果，比在主进程算省事得多。
