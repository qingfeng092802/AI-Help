import { logger } from './logger'
import {
  app,
  BrowserWindow,
  desktopCapturer,
  dialog,
  globalShortcut,
  session,
  webContents as webContentsModule
} from 'electron'
import { abortActiveAsk, services } from './container'
import {
  closeDatabase,
  flushDatabase,
  initServices,
  readSettings,
  registerIpcHandlers,
  setShortcutUpdater,
  stopDuoServer
} from './ipc'
import {
  createMainWindow,
  createOverlayWindow,
  enableTrayOnly,
  getMainWindow,
  getOverlayWindow,
  markQuitting,
  setTrayUpdateHandler,
  toggleOverlay
} from './windows'
import { initUpdater } from './updater'
import { DEFAULT_SCREENSHOT_SHORTCUT } from '../shared/hotkeys'

/**
 * 默认关闭硬件加速。
 *
 * 透明悬浮窗 + GPU 合成在部分 Windows 环境（虚拟机、远程桌面、老旧显卡驱动）
 * 下会出现黑屏、闪烁，甚至让 GPU 进程崩溃并连带主进程退出。
 * 本应用是纯文本 UI，软件渲染完全够用，因此默认走软件渲染以保证兼容性。
 *
 * 需要恢复硬件加速时，设置环境变量 INTERVIEW_ASSISTANT_ENABLE_GPU=1 再启动。
 */
if (process.env.INTERVIEW_ASSISTANT_ENABLE_GPU !== '1') {
  app.disableHardwareAcceleration()
  app.commandLine.appendSwitch('disable-gpu')
  app.commandLine.appendSwitch('disable-gpu-compositing')
  /**
   * 还必须关掉 **GPU 进程沙箱**。
   *
   * 实测（Windows 11 22H2 26200 + 软件渲染）：只加前两个开关时，Chromium 仍会为
   * 软件光栅化起一个独立的 GPU 进程，而该进程在这类环境下会以 0xC0000005
   * （访问违例）**连续崩溃**；崩满 6 次后 Chromium 直接终止整个应用：
   *
   *   GPU process exited unexpectedly: exit_code=-1073741819   ×6
   *   FATAL:gpu_data_manager_impl_private.cc(423) GPU process isn't usable. Goodbye.
   *
   * 用户侧表现就是「双击后窗口一闪就消失 / 重启之后再也打不开」——
   * 看起来像应用坏了，其实是 GPU 进程崩了把主进程带走了。
   * 加上这个开关后实测 GPU 崩溃次数 6 → 0，应用可正常启动。
   *
   * 安全影响：**这个开关只关 GPU 进程的沙箱**。全部 4 个渲染窗口（主窗、提示板、
   * 框选、快捷键提示窗）已在 windows.ts 中通过 `BASE_WEB_PREFERENCES` 启用 OS 级
   * `sandbox: true`（叠加 `contextIsolation: true`、`nodeIntegration: false`）；
   * 若极端 Windows 环境出现渲染进程兼容性问题，可设
   * `INTERVIEW_ASSISTANT_DISABLE_RENDERER_SANDBOX=1` 应急关闭。
   * 补偿措施：4 个窗口均带严格 CSP、只加载本地页面、窗口层统一 deny 新窗口与外部导航、
   * 权限请求校验来源。想恢复 GPU 默认行为，设 INTERVIEW_ASSISTANT_ENABLE_GPU=1 即可。
   */
  app.commandLine.appendSwitch('disable-gpu-sandbox')
}

let currentScreenshotShortcut = ''

/* ============================== 单实例 ============================== */

/**
 * 由「设置 → 重启应用」拉起的新实例，先等一下再抢单实例锁。
 *
 * `app:restart` 是「先 relaunch、后 exit」，新进程往往在旧进程还没退完时就起来了，
 * 于是抢不到锁 → 走下面 `handedOffToRunningInstance` 分支 → 弹一句「程序已经在运行了」
 * 然后自己退出。用户看到的就是**点了重启之后应用再也打不开**。
 *
 * 给旧进程 1.2 秒把锁放开，这个竞态就没了。只在重启路径上生效，
 * 正常启动不会多等这 1.2 秒。
 */
if (process.argv.includes('--ia-restarted')) {
  // Atomics.wait 在 Node 主线程上是允许的（浏览器里不行），用来做精确的同步等待
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1200)
}

const gotLock = app.requestSingleInstanceLock()

/**
 * 本次启动是否要把控制权交给已经在运行的实例。
 *
 * 历史上这里是 `if (!gotLock) app.quit()`，用户侧的表现是「双击新版本安装包什么都没发生」，
 * 或者「界面还是旧的那一套」——因为启动请求被静默交接给了旧进程，
 * 而那个旧进程已经没有主窗口（只剩隐藏的提示板），它会用旧代码重建主窗口。
 *
 * 现在不能静默退出，至少要让用户知道：
 *   1. 本次启动只是唤醒了已在运行的窗口；
 *   2. 如果界面不像最新版，说明跑着的是旧进程，怎么彻底结束它。
 */
let handedOffToRunningInstance = false

if (!gotLock) {
  handedOffToRunningInstance = true
} else {
  app.on('second-instance', () => {
    const window = getMainWindow()
    if (window) {
      if (window.isMinimized()) window.restore()
      /**
       * 必须显式 show()。
       *
       * `focus()` 只会把**已经显示**的窗口提到前台，**不会**让隐藏的窗口变可见。
       * 而主窗口在几种情况下会停留在隐藏态：`ready-to-show` 因首帧没画出来而没触发、
       * 或者上一次「重启应用」把进程换掉时窗口状态没接上。
       * 这时用户双击图标只会走到这里 —— 只 focus 的话就是「点了完全没反应、打不开」。
       */
      window.show()
      window.focus()
    } else {
      createMainWindow()
    }
  })
}

/* ============================== 权限与会话 ============================== */

function configureSession(): void {
  /**
   * 权限只发给「应用自己的窗口」。
   *
   * 以前是 `callback(['media','audioCapture','videoCapture','display-capture'].includes(permission))`
   * —— 不看 webContents、也不看 origin。任何在该 session 里跑起来的页面（含被导航
   * 进来的远程页）都能**无提示**拿到麦克风与「整个主屏画面 + 系统正在播放的声音」。
   * 对面试辅助工具来说，那等于静默录屏录音。
   */
  const isTrusted = (contents: Electron.WebContents | null, requestingUrl: string): boolean => {
    if (!contents) return false
    if (!BrowserWindow.fromWebContents(contents)) return false
    try {
      const parsed = new URL(requestingUrl)
      if (parsed.protocol === 'file:') return true
      const devUrl = process.env['ELECTRON_RENDERER_URL']
      return !!devUrl && parsed.origin === new URL(devUrl).origin
    } catch {
      return false
    }
  }

  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback, details) => {
    const allowed = ['media', 'audioCapture', 'videoCapture', 'display-capture']
    if (!allowed.includes(permission)) {
      callback(false)
      return
    }
    const requestingUrl = details?.requestingUrl ?? webContents?.getURL() ?? ''
    if (!isTrusted(webContents, requestingUrl)) {
      logger.warn(`[permission] 已拒绝非应用页面的 ${permission} 请求: ${requestingUrl.slice(0, 200)}`)
      callback(false)
      return
    }
    callback(true)
  })

  /**
   * 系统音频回环。
   *
   * Windows 上 Chromium 支持把「整个屏幕」的音频作为 loopback 捕获，
   * 这正是替代原版 ScreenCaptureKit 系统音频的关键：
   *   audio: 'loopback'  → 拿到系统正在播放的声音
   * 渲染进程随后只保留音频轨、丢弃视频轨。
   *
   * ⚠️ 实测结论（2026-11-28，`_qa/e2e/r14-loopback-poc.js`）：
   * `audio: 'loopback'` 录的是**整块声卡**，**包含本应用自己播放的声音**，
   * 且没有参数能排除本进程（原版 macOS 有 `excludesCurrentProcessAudio`）。
   * 目前本项目不播放任何音频，所以没问题；但**将来若加 TTS / 提示音 / 语音播报**，
   * 声音会被自己的 ASR 录回去。届时必须先处理，手段见
   * `_qa/r14-loopback-poc-2026-11-28.md` 第六节（暂停送 ASR / 换输出设备 / AEC）。
   */
  session.defaultSession.setDisplayMediaRequestHandler(
    (request, callback) => {
      /**
       * 这里也必须校验来源：`useSystemPicker: false` 意味着**不会弹系统选择器**，
       * 直接就把主屏画面 + loopback 音频交出去。不校验的话，任何跑在该 session
       * 里的页面调一次 getDisplayMedia 就能静默录屏。
       */
      const frame = request.frame
      const frameUrl = frame?.url ?? ''
      const owner = frame ? (webContentsModule.fromFrame(frame) ?? null) : null
      if (!isTrusted(owner, frameUrl)) {
        logger.warn(`[permission] 已拒绝非应用页面的屏幕捕获请求: ${frameUrl.slice(0, 200)}`)
        callback({})
        return
      }
      desktopCapturer
        .getSources({ types: ['screen'] })
        .then((sources) => {
          if (sources.length === 0) {
            callback({})
            return
          }
          callback({ video: sources[0], audio: 'loopback' })
        })
        .catch(() => callback({}))
    },
    { useSystemPicker: false }
  )
}

/* ============================== 全局热键 ============================== */

function registerScreenshotShortcut(accelerator: string): boolean {
  if (currentScreenshotShortcut) {
    globalShortcut.unregister(currentScreenshotShortcut)
    currentScreenshotShortcut = ''
  }
  if (!accelerator) return false

  try {
    const ok = globalShortcut.register(accelerator, () => {
      const window = getMainWindow()
      // 通知界面开始截图；具体用预设区域还是手动框选由渲染进程决定
      window?.webContents.send('shortcut:screenshot')
      getOverlayWindow()?.webContents.send('shortcut:screenshot')
    })
    if (ok) currentScreenshotShortcut = accelerator
    return ok
  } catch (error) {
    logger.error('[hotkey] 注册全局热键失败:', error)
    return false
  }
}

/** 供设置页在用户改快捷键后调用 */
export function updateScreenshotShortcut(accelerator: string): boolean {
  return registerScreenshotShortcut(accelerator)
}

/* ============================== 启动 ============================== */

app.whenReady().then(() => {
  if (handedOffToRunningInstance) {
    dialog.showMessageBoxSync({
      type: 'info',
      title: 'Notes',
      message: '程序已经在运行了',
      detail:
        '本次启动已经把控制权交给已经打开的那个实例。\n\n' +
        '如果你看到的界面不是最新版（例如顶栏按钮点击没有反应），说明计算机里还留着一个旧版本的进程。\n' +
        '请按 Ctrl+Shift+Esc 打开任务管理器，在「详细信息」中结束所有 Notes 进程，然后重新启动。',
      buttons: ['好']
    })
    app.exit(0)
    return
  }

  configureSession()
  initServices()
  setShortcutUpdater(registerScreenshotShortcut)
  registerIpcHandlers()
  /**
   * 只做初始化：注册事件转发与日志，**不发起任何检查**。
   * 更新检查只由设置页的「检查更新」按钮触发，避免面试途中抢带宽或弹窗。
   */
  const updaterController = initUpdater()
  setTrayUpdateHandler(() => {
    void updaterController.check()
  })

  createMainWindow()
  // 悬浮提示板随主窗口一起预创建加载，但不提前 showInactive/hide，
  // 避免透明无边框窗口在未加载完成时破坏 Chrome_RenderWidgetHostHWND 命中链
  createOverlayWindow()

  // 托盘化：主窗口从任务栏拿掉，常驻托盘（关窗 = 隐藏，退出走托盘菜单）
  void enableTrayOnly()

  /**
   * 注册截图热键。
   *
   * 必须用**设置里保存的**快捷键，不能硬编码默认值：设置页会把用户改的键写进
   * settings.json，但启动时若只注册默认值，用户自定义的键重启后就失效了
   * （设置页却仍显示着他改的那个键，属于最容易被当成「软件坏了」的一类问题）。
   * 默认值只在用户从未改过（字段为空）时兜底。
   */
  const savedShortcut = readSettings()?.screenshotShortcut
  registerScreenshotShortcut(savedShortcut || DEFAULT_SCREENSHOT_SHORTCUT)

  app.on('activate', () => {
    if (!getMainWindow()) createMainWindow()
  })
})

app.on('window-all-closed', () => {
  app.quit()
})

process.on('uncaughtException', (error) => {
  logger.error('[main] uncaughtException:', error)
})

process.on('unhandledRejection', (reason) => {
  logger.error('[main] unhandledRejection:', reason)
})

app.on('before-quit', () => {
  // 放行 close 拦截，让「退出」真的退出（关窗在托盘模式下只是隐藏）
  markQuitting()
  try {
    abortActiveAsk()
  } catch {
    /* ignore */
  }
  try {
    services.asr?.stop()
  } catch {
    /* ignore */
  }
  flushDatabase()
})

app.on('will-quit', () => {
  globalShortcut.unregisterAll()
  void stopDuoServer()
  closeDatabase()
})

// 让托盘/任务栏图标的右键菜单不出现默认项
app.on('browser-window-created', (_event, window) => {
  window.setMenu(null)
})

export { toggleOverlay }
