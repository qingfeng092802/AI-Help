/* eslint-disable */
/**
 * R14 能力 PoC：Electron 在 Windows 上能不能「录系统音频但排除本应用自己发出的声音」？
 *
 * 背景
 * ----
 * 原版 macOS 用 ScreenCaptureKit，可以设 `excludesCurrentProcessAudio = true`，
 * 于是 App 自己的 TTS/提示音不会被自己的 ASR 录回去形成循环。
 * 本项目在 `src/main/index.ts:174` 用 `setDisplayMediaRequestHandler` +
 * `audio: 'loopback'` 拿系统音频 —— 这是「整块声卡回环」，理论上**包含**本进程
 * 正在播放的声音。到底包不包含、有没有开关能排掉，属于能力问题，只能实测。
 *
 * 判据（不看文档，看波形）
 * ------------------------
 * 用一个独立 BrowserWindow（模拟「Zoom / 腾讯会议」那一路外部声音）播放 440Hz，
 * 同时让**主窗口**（和被采集的页面不同的 session/渲染进程）播放 1000Hz。然后
 * 主进程开一路 loopback 采集，对录到的音频做 FFT，看两个频率峰各自有多强：
 *
 *   只有 440Hz   → 已经排除本进程音频（问题不存在）
 *   440 + 1000   → 本进程音频被录进去了（原版能力缺失，需要另想办法）
 *   都录不到      → 这台机器没有可用的 loopback 设备（PoC 无效，不算结论）
 *
 * 三条对照都要成立才算数：
 *   1) 正对照：不播放时 loopback 应接近静音（说明没在录别的东西）
 *   2) 外部声：另一个进程的 440Hz 必须被录到（说明 loopback 通路是通的）
 *   3) 自身声：主进程自己播的 1000Hz 是否被录到 —— 这就是要测的那个问题
 *
 * 实现细节
 * --------
 * loopback 采集放在一个隐藏的 BrowserWindow 里做（渲染进程有 WebAudio），
 * 主进程用 `executeJavaScript` 取回频谱结果。不用 WebContentsView 之类的
 * 花活，就一个 offscreen 窗口 + 一段自包含的 JS。
 */
const path = require('path')
const fs = require('fs')
const os = require('os')
const { app, BrowserWindow, session, desktopCapturer } = require('electron')

const REAL_USERDATA = path.join(app.getPath('appData'), 'interview-assistant-win')
const tmpRoot = path.join(os.tmpdir(), `ia-r14-${Date.now()}`)
const tmpUserData = path.join(tmpRoot, 'userData')
const tmpData = path.join(tmpRoot, 'data')
fs.mkdirSync(tmpUserData, { recursive: true })
fs.mkdirSync(tmpData, { recursive: true })
try {
  const settings = JSON.parse(fs.readFileSync(path.join(REAL_USERDATA, 'settings.json'), 'utf-8'))
  settings.dataDir = tmpData
  fs.writeFileSync(path.join(tmpUserData, 'settings.json'), JSON.stringify(settings, null, 2), 'utf-8')
} catch {}
for (const name of ['secrets.json', 'Local State']) {
  try {
    fs.copyFileSync(path.join(REAL_USERDATA, name), path.join(tmpUserData, name))
  } catch {}
}
app.setPath('userData', tmpUserData)
app.setPath('documents', tmpRoot)

const say = (s) => console.log(s)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const report = []
const log = (s) => {
  say(s)
  report.push(s)
}

/** 和主进程一致的 loopback 处理器（照抄 src/main/index.ts:174 的配置，去掉 isTrusted 校验） */
function installLoopbackHandler() {
  session.defaultSession.setDisplayMediaRequestHandler(
    (request, callback) => {
      desktopCapturer
        .getSources({ types: ['screen'] })
        .then((sources) => {
          if (sources.length === 0) return callback({})
          callback({ video: sources[0], audio: 'loopback' })
        })
        .catch(() => callback({}))
    },
    { useSystemPicker: false }
  )
}

/**
 * 采集窗口里的 JS：开 loopback、跑 FFT、返回 440Hz 与 1000Hz 附近的峰值。
 * 采 3 秒，取中间 1 秒的多次 FFT 平均，避免瞬时抖动。
 */
const PAGE = (tag) => 'data:text/html,<html><body>' + tag + '</body></html>'
const captureHTML = (p) => p.replace(/@@ROLE@@/g, 'capture')

const CAPTURE_JS = `
(async () => {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) {
    return { ok: false, reason: 'no-mediaDevices', secure: window.isSecureContext, origin: location.origin };
  }
  const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
  stream.getVideoTracks().forEach((t) => { t.stop(); stream.removeTrack(t); });
  if (stream.getAudioTracks().length === 0) return { ok: false, reason: 'no-loopback-track' };
  const ctx = new AudioContext();
  if (ctx.state === 'suspended') await ctx.resume();
  const src = ctx.createMediaStreamSource(stream);
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 8192;
  analyser.smoothingTimeConstant = 0;
  src.connect(analyser);
  const bins = new Uint8Array(analyser.frequencyBinCount);
  const hzPerBin = ctx.sampleRate / analyser.fftSize;
  const peakNear = (target, halfWidth) => {
    const lo = Math.max(1, Math.round((target - halfWidth) / hzPerBin));
    const hi = Math.min(bins.length - 2, Math.round((target + halfWidth) / hzPerBin));
    let best = 0;
    for (let i = lo; i <= hi; i += 1) if (bins[i] > best) best = bins[i];
    return best;
  };
  const frames = [];
  const t0 = performance.now();
  while (performance.now() - t0 < 3000) {
    await new Promise((r) => setTimeout(r, 100));
    if (performance.now() - t0 < 800) continue; // 前 0.8 秒留作启动
    analyser.getByteFrequencyData(bins);
    frames.push({
      f440: peakNear(440, 20),
      f1000: peakNear(1000, 25),
      total: Math.max(...bins)
    });
  }
  stream.getTracks().forEach((t) => t.stop());
  await ctx.close();
  const avg = (k) => (frames.length ? Math.round(frames.reduce((a, f) => a + f[k], 0) / frames.length) : 0);
  const max = (k) => (frames.length ? Math.max(...frames.map((f) => f[k])) : 0);
  return { ok: true, sampleRate: ctx.sampleRate, frames: frames.length, avg440: avg('f440'), avg1000: avg('f1000'), max440: max('f440'), max1000: max('f1000'), maxAll: max('total') };
})()
`

/** 在一个窗口里播放指定频率 N 毫秒（0..255 的 0-1 幅度） */
const playTone = (webContents, freq, ms) => `
(async () => {
  const ctx = new AudioContext();
  if (ctx.state === 'suspended') await ctx.resume();
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.frequency.value = ${freq};
  gain.gain.value = 0.5;
  osc.connect(gain); gain.connect(ctx.destination);
  osc.start();
  await new Promise((r) => setTimeout(r, ${ms}));
  osc.stop();
  await ctx.close();
  return true;
})()
`

async function run() {
  for (const n of ['capture', 'external', 'self']) {
    fs.writeFileSync(path.join(tmpRoot, n + '.html'), '<html><body>' + n + '</body></html>', 'utf-8')
  }
  await app.whenReady()
  installLoopbackHandler()

  // 采集窗口：一个隐藏窗口，只用它的 WebAudio 做 loopback 分析
  const captureWin = new BrowserWindow({ show: false, webPreferences: { offscreen: false } })
  await captureWin.loadFile(path.join(tmpRoot, 'capture.html'))

  // 「外部声源」窗口：模拟另一个应用（Zoom/会议软件）在播声音
  const externalWin = new BrowserWindow({ show: false })
  await externalWin.loadFile(path.join(tmpRoot, 'external.html'))

  // 「本应用自己的声音」窗口：模拟本项目 overlay 播放 TTS/提示音
  const selfWin = new BrowserWindow({ show: false })
  await selfWin.loadFile(path.join(tmpRoot, 'self.html'))

  log(`环境: electron=${process.versions.electron} chrome=${process.versions.chrome} platform=${process.platform}`)
  log('')

  // 对照 1：都不播 —— 应该接近静音
  log('[对照1] 什么都不播，采 3 秒')
  const idle = await captureWin.webContents.executeJavaScript(CAPTURE_JS, true)
  log(`  结果: ${JSON.stringify(idle)}`)
  log('')

  // 对照 2：只有外部声源播 440Hz
  log('[对照2] 只在 externalWin 播 440Hz，采 3 秒')
  const p2 = externalWin.webContents.executeJavaScript(playTone(externalWin.webContents, 440, 3200), true)
  const onlyExternal = await captureWin.webContents.executeJavaScript(CAPTURE_JS, true)
  await p2.catch(() => {})
  log(`  结果: ${JSON.stringify(onlyExternal)}`)
  log('')

  // 对照 3（关键）：外部播 440Hz，同时**本应用**播 1000Hz
  log('[对照3] externalWin 播 440Hz + selfWin（模拟本应用）播 1000Hz，采 3 秒')
  const p3a = externalWin.webContents.executeJavaScript(playTone(externalWin.webContents, 440, 3200), true)
  const p3b = selfWin.webContents.executeJavaScript(playTone(selfWin.webContents, 1000, 3200), true)
  const both = await captureWin.webContents.executeJavaScript(CAPTURE_JS, true)
  await Promise.all([p3a.catch(() => {}), p3b.catch(() => {})])
  log(`  结果: ${JSON.stringify(both)}`)
  log('')

  // 对照 4：只有本应用自己播 1000Hz（确认它确实出声了，且是否被录到）
  log('[对照4] 只 selfWin 播 1000Hz，采 3 秒')
  const p4 = selfWin.webContents.executeJavaScript(playTone(selfWin.webContents, 1000, 3200), true)
  const onlySelf = await captureWin.webContents.executeJavaScript(CAPTURE_JS, true)
  await p4.catch(() => {})
  log(`  结果: ${JSON.stringify(onlySelf)}`)
  log('')

  /* ============================ 判读 ============================ */
  const TH = 40 // 8bit 频谱里 40 已明显高于静音底噪
  const loopbackWorks = onlyExternal.ok && onlyExternal.avg440 >= TH
  const selfCaptured = both.ok && both.avg1000 >= TH
  const externalRecovered = both.ok && both.avg440 >= TH

  log('================ 判读 ================')
  log(`loopback 通路是否可用（外部声 440Hz 被录到）: ${loopbackWorks ? '是' : '否'}  (avg440=${onlyExternal.avg440})`)
  log(`外部声在混合场景中是否仍可见            : ${externalRecovered ? '是' : '否'}  (avg440=${both.avg440})`)
  log(`本应用自己的声音是否被录进去            : ${selfCaptured ? '是 —— 存在自我回灌' : '否 —— 已天然排除'}`)
  log(`  混合场景 avg1000=${both.avg1000}  仅自己播时 avg1000=${onlySelf.avg1000}  静音时 avg1000=${idle.avg1000}`)
  log('')

  let verdict
  if (!loopbackWorks) {
    verdict = '无结论：这台机器上 loopback 没录到外部声音，PoC 前提不成立（可能没有播放设备/静音/驱动问题）。不要据此判断能力。'
  } else if (!selfCaptured) {
    verdict = '已排除：Electron 的 Windows loopback 未录到本进程音频 → R14「自身音频回灌」在这个实现下不是问题，可直接关闭。'
  } else if (onlySelf.ok && onlySelf.avg1000 >= TH) {
    verdict = '确认存在回灌：本进程音频被 loopback 录到 → 需要在应用层规避（例如播放时暂停送 ASR / 提示音走非 loopback 设备 / 采集侧做 1000Hz 类回声抑制）。'
  } else {
    verdict = '存疑：混合场景录到 1000Hz 但单独播时没录到，需复测（可能是频谱泄漏或时序错位）。'
  }
  log(`结论: ${verdict}`)

  const outFile = path.join(__dirname, 'r14-loopback-report.txt')
  fs.writeFileSync(outFile, report.join('\n') + '\n', 'utf-8')
  log('')
  log(`报告: ${outFile}`)

  app.exit(0)
}

run().catch((e) => {
  say('异常: ' + (e && e.stack ? e.stack : e))
  try {
    app.exit(1)
  } catch {
    process.exit(1)
  }
})
