import { logger } from './logger'
import { app, BrowserWindow, Menu, nativeImage, screen, shell, Tray } from 'electron'
import { join } from 'path'
import { isAllowedExternalUrl } from '../shared/url'
import { SCREENSHOT_MODE_ENV, shouldProtectContent } from '../shared/stealth'
import {
  applyContentProtectionTo,
  describeProtectionOutcome,
  type ContentProtectionOutcome
} from '../shared/contentProtection'
import {
  OVERLAY_EXPANDED,
  OVERLAY_COLLAPSED,
  OVERLAY_MIN,
  clampOverlaySize
} from '../shared/overlaySize'

/**
 * 窗口管理。
 *
 * 三种窗口：
 *  - 主窗口：面试准备 / 知识库 / 历史 / 设置
 *  - 悬浮提示板：无边框透明置顶，吸附屏幕顶部居中（对应原版 macOS 的「灵动岛」面板）
 *  - 框选窗口：全屏透明覆盖层，用于手动框选截图区域
 */

const isDev = !!process.env['ELECTRON_RENDERER_URL']
const rendererUrl = process.env['ELECTRON_RENDERER_URL']

/** 应急回滚开关：设为 1 时退回无 OS 级渲染进程沙箱 */
const RENDERER_SANDBOX = process.env.INTERVIEW_ASSISTANT_DISABLE_RENDERER_SANDBOX !== '1'
const BASE_WEB_PREFERENCES = {
  preload: join(__dirname, '../preload/index.js'),
  sandbox: RENDERER_SANDBOX,
  contextIsolation: true,
  nodeIntegration: false
} as const

/**
 * 尺寸常量与钳位规则放在 shared/overlaySize.ts（纯函数，Vitest 可直接跑）；
 * 这里 re-export，保持主进程其余代码原有的导入路径不变。
 */
export {
  OVERLAY_EXPANDED,
  OVERLAY_COLLAPSED,
  OVERLAY_MIN,
  OVERLAY_MAX,
  clampOverlaySize
} from '../shared/overlaySize'

/** app 尚未 ready 时拿不到 display，返回 undefined 让钳位退回固定上限 */
function currentWorkArea(): { width: number; height: number } | undefined {
  try {
    return screen.getPrimaryDisplay().workArea
  } catch {
    return undefined
  }
}

let mainWindow: BrowserWindow | null = null
let overlayWindow: BrowserWindow | null = null
let regionWindow: BrowserWindow | null = null
let shortcutSheetWindow: BrowserWindow | null = null
/** 提示板鼠标穿透状态（刻意不持久化，重启默认可交互防锁死） */
let overlayClickThrough = false
let clickThroughBeforeInputMode: boolean | null = null

/**
 * 托盘「检查更新」的回调，由 index.ts 注入。
 *
 * 不在 windows.ts 里直接 import updater.ts：后者要 import 本文件的
 * broadcastToAll，直接引会形成循环依赖。用 setter 注入，和截图热键
 * 的 `setShortcutUpdater` 是同一套做法。
 */
let trayUpdateHandler: (() => void) | null = null
export function setTrayUpdateHandler(handler: () => void): void {
  trayUpdateHandler = handler
}

function loadRenderer(window: BrowserWindow, page: string): void {
  if (isDev && rendererUrl) {
    void window.loadURL(`${rendererUrl}/${page}`)
  } else {
    void window.loadFile(join(__dirname, `../renderer/${page}`))
  }
}

/**
 * 判断一个 URL 是不是「应用自己的页面」。
 *
 * 用 `new URL()` 逐段比对，**不用** `startsWith`：后者会被
 * `http://localhost:5173.evil.com/x` 这种 host 穿透（前缀相同）。
 */
function isInternalUrl(rawUrl: string): boolean {
  if (!rawUrl) return false
  try {
    const parsed = new URL(rawUrl)
    if (parsed.protocol === 'file:') {
      const target = decodeURIComponent(parsed.pathname).replace(/\\/g, '/').toLowerCase()
      const root = join(__dirname, '../renderer').replace(/\\/g, '/').toLowerCase()
      return target.startsWith(root.endsWith('/') ? root : `${root}/`)
    }
    if (isDev && rendererUrl) {
      return parsed.origin === new URL(rendererUrl).origin
    }
  } catch {
    // 无法解析的 URL 一律当作外部
    return false
  }
  return false
}

/**
 * 窗口层收口 —— 三个窗口统一调用。
 *
 * 修的是这样一个洞：以前只有主窗口设了 `setWindowOpenHandler`，悬浮窗
 * （`createOverlayWindow`）和框选窗（`createRegionWindow`）走 Electron 默认行为
 * —— 允许创建新窗口；而全仓没有 `will-navigate`。悬浮窗恰好是渲染 LLM 回答的
 * 窗口，`Markdown.tsx` 的 `<a>` 只挂了 `onClick`（中键走 `auxclick` 会绕过），
 * 于是「中键点一个链接」就能让应用自有窗口去加载远程页。
 *
 * 实测（`_qa/e2e/_probe-window-open-main.js`）：`window.open` 出来的新窗口
 * 不继承 preload，`typeof window.api === 'undefined'`，所以拿不到 IPC；
 * 但「应用内弹出远程网页」本身就不该发生，一律 deny。
 */
function hardenWindow(window: BrowserWindow, options: { openExternal: boolean }): void {
  window.webContents.setWindowOpenHandler(({ url }) => {
    /**
     * 主窗口保留「外链交给系统浏览器」，但必须过白名单。
     * `shell.openExternal` 会把 URL 交给系统按注册的协议处理器执行 ——
     * `file:`、自定义协议都会被真的打开，属于不安全跳转。
     */
    if (options.openExternal && isAllowedExternalUrl(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })

  window.webContents.on('will-navigate', (event, url) => {
    if (isInternalUrl(url)) return
    event.preventDefault()
    if (options.openExternal && isAllowedExternalUrl(url)) void shell.openExternal(url)
  })
}

/* ============================== 主窗口 ============================== */

export function createMainWindow(): BrowserWindow {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.show()
    mainWindow.focus()
    return mainWindow
  }

  mainWindow = new BrowserWindow({
    width: 1180,
    height: 800,
    minWidth: 940,
    minHeight: 620,
    show: false,
    autoHideMenuBar: true,
    backgroundColor: '#141413',
    // Windows 上隐藏原生标题栏但保留系统窗口按钮，兼顾观感与可用性
    titleBarStyle: 'hidden',
    titleBarOverlay: {
      color: '#181816',
      symbolColor: '#a1a09a',
      height: 36
    },
    webPreferences: {
      ...BASE_WEB_PREFERENCES
    }
  })

  mainWindow.on('ready-to-show', () => mainWindow?.show())

  // 外链交给系统浏览器（白名单），窗口层统一收口：拒绝新窗口 + 拦截外部导航
  hardenWindow(mainWindow, { openExternal: true })

  // 主窗口同样要进隐身范围：共享屏幕时整个应用都不该出现在画面里。
  // 走 applyContentProtectionTo：单窗口失败只记日志，不能让主窗口创建流程整体抛出去。
  {
    const outcome = applyContentProtectionTo([{ name: 'mainWindow', window: mainWindow }], contentProtection)
    const issue = describeProtectionOutcome(outcome)
    if (issue) logger.warn(`[内容保护] ${issue}`)
  }

  /**
   * 关窗 = 隐藏到托盘（不再退出）。
   *
   * 以前没有托盘图标，这里必须 app.quit()：关掉主窗口后进程会变成没有任何
   * 可见入口的僵尸（提示板只 hide/show、`window-all-closed` 永不触发），
   * 而且单实例锁被它占着，之后启动新版本会被静默交接，表现为「双击安装包没反应」。
   *
   * 现在有托盘了，这个前提变了：托盘是关窗后的唯一入口，
   * 所以关闭只隐藏、真正退出走托盘菜单的「退出」。
   * enableTrayOnly() 只有在托盘**创建成功**时才会把主窗口从任务栏拿掉，
   * 托盘建失败时保留任务栏按钮，用户仍然有可达入口（不会重演僵尸进程事故）。
   */
  mainWindow.on('close', (event) => {
    if (!appQuitting && tray) {
      event.preventDefault()
      mainWindow?.hide()
    }
  })

  mainWindow.on('closed', () => {
    mainWindow = null
    app.quit()
  })

  loadRenderer(mainWindow, 'index.html')
  return mainWindow
}

export function getMainWindow(): BrowserWindow | null {
  return mainWindow && !mainWindow.isDestroyed() ? mainWindow : null
}

/* ============================== 系统托盘 ============================== */

let tray: Tray | null = null
/** 「退出」被点过之后，关窗不再拦截，让窗口真的走完销毁流程 */
let appQuitting = false

/** 托盘「退出」/ app.quit() 前调用，放行 close 事件 */
export function markQuitting(): void {
  appQuitting = true
}

/**
 * 创建托盘图标。
 * 图标取自应用可执行文件本身（打包后 exe 里嵌的就是应用图标，开发态是 Electron 图标）。
 * 返回是否创建成功 —— 失败时**不要**把主窗口从任务栏拿掉，否则用户失去唯一入口。
 */
async function createTray(): Promise<boolean> {
  if (tray) return true
  let image = nativeImage.createEmpty()
  try {
    image = await app.getFileIcon(process.execPath, { size: 'normal' })
  } catch {
    /* ignore */
  }
  if (image.isEmpty()) return false

  tray = new Tray(image)
  // 托盘提示同样是可见文本：屏幕共享时鼠标划过任务栏托盘区就会浮出来。
  // 用中性词，别在这里写「面试助手」。
  tray.setToolTip('Notes')
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: '显示主窗口', click: () => createMainWindow() },
      { label: '显示 / 隐藏提示板', click: () => toggleOverlay() },
      {
        /**
         * 只发起「检查」，不会下载、更不会重启。结果由全局更新弹窗呈现，
         * 所以先把主窗口调出来，用户才看得见发生了什么。
         */
        label: '检查更新…',
        click: () => {
          createMainWindow()
          trayUpdateHandler?.()
        }
      },
      { type: 'separator' },
      {
        label: '退出',
        click: () => {
          markQuitting()
          app.quit()
        }
      }
    ])
  )
  // 左键单击：调出主窗口
  tray.on('click', () => createMainWindow())
  return true
}

/**
 * 托盘化：创建托盘，并把主窗口从任务栏拿掉。
 * 图标在「可见托盘」还是「隐藏栏（^）」由 Windows 的用户设置决定，应用无法指定。
 */
/** 托盘是否已创建（测试与诊断用；为空表示仍在「保留任务栏按钮」的降级态） */
export function isTrayReady(): boolean {
  return tray !== null
}

export async function enableTrayOnly(): Promise<void> {
  const ok = await createTray()
  if (!ok) {
    logger.warn('[tray] 托盘创建失败，保留任务栏按钮作为入口')
    return
  }
  getMainWindow()?.setSkipTaskbar(true)
}

/* ============================== 悬浮提示板 ============================== */

/**
 * 用户上次拖动手柄得到的尺寸。由 ipc.ts 在启动时注入（设置仓库只在那一个地方实例化，
 * 这里若自行 import store 会造出第二个实例、两边状态不一致）。
 * 为 null 时用 OVERLAY_EXPANDED 默认尺寸。
 */
let rememberedSize: { width: number; height: number } | null = null

/**
 * 提示板是否处于「收起成圆环」状态。
 *
 * 状态放主进程：全局热键和界面上的收起按钮都走这里，
 * 避免渲染端自己 setState 一份、主进程再猜一份，导致两边不同步。
 */
let overlayCollapsed = false

/**
 * 收起成圆环期间强制使用透明窗口。
 *
 * 用户开了「兼容模式」时窗口是不透明的，收起后就变成一个深色小方块 —— 不是圆环。
 * 收起时临时切透明、展开时按设置恢复（`transparent` 只在创建时生效，所以只能重建窗口）。
 */
let overlayRingMode = false

export function isOverlayCollapsed(): boolean {
  return overlayCollapsed
}

/**
 * 设置收起/展开，并同步窗口尺寸。
 *
 * 展开时回到**用户上次拖出来的尺寸**（rememberedSize），而不是硬编码默认值 ——
 * 否则用户调好大小、收起再展开，尺寸就被重置了。
 */
/** 以「上边中点」为锚点改尺寸，视觉上不会跑位 */
function applyOverlayBounds(bounds: Electron.Rectangle, target: { width: number; height: number }): void {
  const window = getOverlayWindow()
  if (!window) return
  const { workArea } = screen.getDisplayMatching(bounds)
  const rawX = Math.round(
    Math.min(
      Math.max(bounds.x + (bounds.width - target.width) / 2, workArea.x),
      workArea.x + workArea.width - target.width
    )
  )
  // 150% DPI 下奇数 x 坐标会导致 .5 物理像素舍入，触发窗口宽 +1px（44→45）
  const x = Math.max(workArea.x, rawX & ~1)
  const y = Math.min(Math.max(bounds.y, workArea.y), workArea.y + workArea.height - target.height)
  window.setBounds({ x, y, width: target.width, height: target.height })
}

export function setOverlayCollapsed(collapsed: boolean): boolean {
  const current = getOverlayWindow()
  const bounds = current?.getBounds()

  /**
   * 收起前先记住**实际 bounds**，展开时按它恢复。
   * 启动时注入的 rememberedSize 来自设置里的「请求尺寸」，高分屏下窗口实际
   * bounds 会差几个像素（本机 175% 缩放：请求 620 → 实际 624）——按请求值
   * 恢复就会让每次收展都缩掉几像素。
   */
  if (current && bounds && collapsed && !overlayCollapsed) {
    rememberOverlaySize(bounds.width, bounds.height)
  }

  overlayCollapsed = collapsed
  if (!current || !bounds) return collapsed

  const target = collapsed ? OVERLAY_COLLAPSED : rememberedSize ?? OVERLAY_EXPANDED

  // 兼容模式下「收起成圆环」必须换透明窗口，否则圆环外是深色方块
  const wantRingMode = collapsed && overlayOpaque
  if (wantRingMode !== overlayRingMode) {
    overlayRingMode = wantRingMode
    /**
     * 必须走 `rebuildOverlayWindow()`，不能自己 destroy + create。
     *
     * 以前这里是裸的 `current.destroy(); createOverlayWindow()`：页面被销毁、
     * MediaStream 随之断开，但主进程的 `asr.running` 仍是 true、火山的
     * `connected` 仍是 true —— 界面显示「正在识别」却一个字节收不到，
     * 8 秒后服务端 45000081 超时，用户看到「语音服务器在时限内没等到音频」。
     * 而他只是按了一下收起。
     *
     * `rebuildOverlayWindow()` 会把三件事一起做掉：先停识别 → 重建 → 通知新页面。
     */
    rebuildOverlayWindow()
    applyOverlayBounds(bounds, target)
    return collapsed
  }

  applyOverlayBounds(bounds, target)
  return collapsed
}

/** 启动时把持久化的提示板尺寸告诉窗口模块 */
export function rememberOverlaySize(width: number, height: number): void {
  if (!width || !height) return
  if (width < OVERLAY_MIN.width || height < OVERLAY_MIN.height) return
  // 持久化值同样要过上限：设置里可能留着旧版本（或高分屏误拖）写下的超大尺寸，
  // 只校验下限会把它原样恢复成一块盖住半个屏幕的空白板。
  rememberedSize = clampOverlaySize(width, height, currentWorkArea())
}

export function createOverlayWindow(): BrowserWindow {
  if (overlayWindow && !overlayWindow.isDestroyed()) return overlayWindow

  const { workArea } = screen.getPrimaryDisplay()
  const width = rememberedSize?.width ?? OVERLAY_EXPANDED.width
  const height = rememberedSize?.height ?? OVERLAY_EXPANDED.height

  overlayWindow = new BrowserWindow({
    width,
    height,
    x: Math.round(workArea.x + (workArea.width - width) / 2),
    y: workArea.y,
    frame: false,
    // 兼容模式（overlayOpaque）下不用透明窗口：透明窗口的命中测试依赖
    // 合成器提供的透明度，个别环境会把整窗判成「可穿透」，导致看得到点不到。
    // 但**收起成圆环时必须透明**，否则圆环外面就是一块深色方块 → 用 overlayRingMode 强制。
    transparent: !overlayOpaque || overlayRingMode,
    backgroundColor: overlayOpaque && !overlayRingMode ? '#161b22' : '#00000000',
    resizable: false,
    movable: true,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    hasShadow: false,
    show: false,
    // 提示板不能抢占焦点，否则会把面试页面顶下去
    focusable: false,
    // 构造参数也要跟「用户是否置顶」一致：只在下面 if 里判断不够，
    // 构造时写死 true 会让重建出来的窗口又变成置顶（真实踩过）
    alwaysOnTop: overlayPinned,
    webPreferences: {
      ...BASE_WEB_PREFERENCES,
      // 窗口隐藏时音频采集不能被节流，否则系统音频识别会断流
      backgroundThrottling: false
    }
  })

  // screen-saver 层级可以盖住全屏共享/会议窗口。
  // 注意：必须尊重「用户取消过置顶」——窗口重建（切兼容模式、收起成圆环）时
  // 无条件置顶会把用户的选择悄悄改回去，表现为「明明取消了置顶，它又飘在最上面」。
  if (overlayPinned) overlayWindow.setAlwaysOnTop(true, 'screen-saver')
  overlayWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })

  // 内容保护只作用于「当前窗口」，必须在创建时就应用，否则重启/重建后丢失。
  // 同样走安全包装：提示板常是透明窗口，恰恰是最容易调用失败的那一个。
  {
    const outcome = applyContentProtectionTo([{ name: 'overlayWindow', window: overlayWindow }], contentProtection)
    const issue = describeProtectionOutcome(outcome)
    if (issue) logger.warn(`[内容保护] ${issue}`)
  }

  // 窗口层收口：提示板渲染的是模型回答，中键点链接不能弹出远程窗口
  hardenWindow(overlayWindow, { openExternal: false })

  overlayWindow.on('closed', () => {
    overlayWindow = null
  })

  // 位置变化后重新吸附顶部（用户拖动后仍保持居中）
  overlayWindow.on('moved', () => snapOverlayToTop())

  /**
   * 任何尺寸变化都把真实 bounds 推给渲染端：拖动缩放、收起成圆环、系统 DPI 变化。
   * 只靠 `overlay:resizeTo` 那条路径不够——启动时按 rememberedSize 建窗口、
   * 以及 show() 之后 Chromium 重算视口，都不会经过 resizeTo。
   */
  const created = overlayWindow
  created.on('resize', () => pushOverlaySize(created))
  created.webContents.on('did-finish-load', () => {
    pushOverlaySize(created)
    if (created.isVisible()) resetOverlayHitTest(created)
  })

  loadRenderer(overlayWindow, 'overlay.html')
  return overlayWindow
}

/**
 * 提示板是否使用不透明窗口（兼容模式）。
 *
 * 由 initServices() 按用户设置注入；透明窗口的输入路径在部分环境下会失效，
 * 兼容模式改走普通窗口路径，鼠标事件必然可达。
 */
let overlayOpaque = false

export function setOverlayOpaque(value: boolean): void {
  overlayOpaque = value
}

export function getOverlayWindow(): BrowserWindow | null {
  return overlayWindow && !overlayWindow.isDestroyed() ? overlayWindow : null
}

/**
 * 提示板窗口即将被销毁重建前的回调。
 *
 * 由 ipc 层注入（停掉语音识别）。音频采集活在提示板页面里，窗口一销毁
 * MediaStream 就断了，但主进程的 `asr.running` 还停在 true ——
 * 表现为「界面看着在识别、其实永远没有音频」，最后以服务端超时收场。
 */
let beforeOverlayRebuild: (() => void) | null = null

export function setOverlayRebuildHandler(fn: () => void): void {
  beforeOverlayRebuild = fn
}

/** 通知新页面「窗口刚被重建过」（音频采集已随旧页面销毁） */
function notifyOverlayRebuilt(window: BrowserWindow): void {
  window.webContents.once('did-finish-load', () => {
    if (!window.isDestroyed()) window.webContents.send('overlay:rebuilt')
  })
}

/**
 * 重建提示板窗口。
 *
 * `transparent` 只在创建时生效，所以「切兼容模式」这类改动只能靠销毁重建。
 * 重建会连带杀掉页面里的音频采集，因此这里统一：先停识别 → 重建 → 告知新页面。
 */
export function rebuildOverlayWindow(): void {
  const current = getOverlayWindow()
  if (!current) return
  const bounds = current.getBounds()
  const wasVisible = current.isVisible()
  beforeOverlayRebuild?.()
  current.destroy()
  const created = createOverlayWindow()
  created.setBounds(bounds)
  if (overlayClickThrough) {
    created.setIgnoreMouseEvents(true, { forward: true })
  }
  notifyOverlayRebuilt(created)
  if (wasVisible) {
    created.showInactive()
    resetOverlayHitTest(created)
  }
}

export function isOverlayClickThrough(): boolean {
  return overlayClickThrough
}

export function setOverlayClickThrough(enabled: boolean): boolean {
  overlayClickThrough = Boolean(enabled)
  const window = getOverlayWindow()
  if (window && !window.isDestroyed()) {
    if (overlayClickThrough) {
      window.setIgnoreMouseEvents(true, { forward: true })
    } else {
      window.setIgnoreMouseEvents(false)
    }
  }
  broadcastToAll('overlay:click-through-changed', overlayClickThrough)
  return overlayClickThrough
}

export function toggleOverlayClickThrough(): boolean {
  return setOverlayClickThrough(!overlayClickThrough)
}

export function suspendClickThroughForInputMode(): void {
  if (clickThroughBeforeInputMode !== null) return
  clickThroughBeforeInputMode = overlayClickThrough
  if (overlayClickThrough) setOverlayClickThrough(false)
}

export function restoreClickThroughAfterInputMode(): void {
  if (clickThroughBeforeInputMode === null) return
  const prev = clickThroughBeforeInputMode
  clickThroughBeforeInputMode = null
  if (prev) setOverlayClickThrough(true)
}

/** 吸附到当前显示器顶部居中 */
export function snapOverlayToTop(): void {
  const window = getOverlayWindow()
  if (!window) return
  const bounds = window.getBounds()
  const display = screen.getDisplayMatching(bounds)
  const { workArea } = display
  const rawX = Math.round(workArea.x + (workArea.width - bounds.width) / 2)
  // 对齐偶数逻辑像素，避免 150% DPI 半像素取整导致 width +1px 抖动
  const x = Math.max(workArea.x, rawX & ~1)
  window.setBounds({
    x,
    y: workArea.y,
    width: bounds.width,
    height: bounds.height
  })
}

/**
 * 复位「透明窗口在 hide → showInactive 之后点不到」的命中测试区。
 *
 * 提示板与快捷键提示窗都是透明无边框窗口，都踩这个坑：隐藏再显示后
 * Chromium 会把整窗判成可穿透，所有按钮都点不到。修复办法是让它真的
 * 位移 1px —— 忽略鼠标事件单独调用不管用。
 *
 * 提示板是「透明 + 无边框 + 不抢焦点 + 置顶」窗口，用 `showInactive()` 显示（不能抢焦点，
 * 否则会把面试页面顶下去）。实测在 Windows 上，`hide()` 之后再 `showInactive()`，
 * Chromium 重建合成层时**命中测试区域会丢失** —— 画面照常显示，但鼠标点击进不了页面，
 * 表现为顶栏所有按钮（静音、截图、✕）同时失灵。
 *
 * 佐证：失灵的是**所有**按钮而不是某一个；按钮自身的处理逻辑有 try/catch 且不依赖会话状态；
 * 唯一的变量就是经历了「隐藏 → 显示」。
 *
 * 修复：显式关掉「忽略鼠标事件」，并把窗口几何**真正改一次**再改回来。
 * 必须有一个实际的 1 像素位移 —— 用相同的 bounds 调 setBounds 时，
 * Windows 会认为窗口没变而跳过重算，命中区域依然是坏的。
 * 位移与回位在同一个事件循环里连续发生，肉眼不可见，也不会留下位置漂移。
 */
function resetOverlayHitTest(window: BrowserWindow): void {
  try {
    if (window === overlayWindow && overlayClickThrough) {
      window.setIgnoreMouseEvents(true, { forward: true })
      return
    }
    window.setIgnoreMouseEvents(false)
    // 不透明兼容模式本身命中正常，跳过宽抖动以免非整数 DPI 下出现 ±1px 舍入累积
    if (window === overlayWindow && overlayOpaque && !overlayRingMode) return
    // 实测 Windows 11 + Electron 45：纯位移 (y+1 -> y) 不会触发 WM_SIZE，
    // 命中测试仍停在 Chrome_WidgetWin_1 并返回 WM_MOUSEACTIVATE=4 (MA_NOACTIVATEANDEAT)，
    // 吞掉真实物理点击。改为 width+1 -> width 触发子窗口命中链重建，
    // 恢复命中 Chrome_RenderWidgetHostHWND 并返回 MA_NOACTIVATE(3)。
    const { x, y, width, height } = window.getBounds()
    window.setBounds({ x, y, width: width + 1, height })
    window.setBounds({ x, y, width, height })
  } catch {
    /* 窗口可能正在销毁，忽略 */
  }
}

/**
 * 把提示板的**真实 bounds** 推给渲染端。
 *
 * 为什么不让渲染端用 `window.innerWidth`：透明无边框窗口在 175% 缩放下，
 * Chromium 的视口可能停在窗口创建时的旧值——实测窗口 896x344、渲染端
 * `innerWidth` 只有 340，于是 `w-full` / `100vw` 全按 340 排版，右侧一大片空白。
 * 主进程的 `getBounds()` 才是权威值，所有尺寸变化都从这里推。
 *
 * 40ms 节流：拖动时 resize 会高频触发，每帧发一次 IPC 没必要。
 */
let overlaySizePushTimer: NodeJS.Timeout | null = null

export function pushOverlaySize(window: BrowserWindow): void {
  if (window.isDestroyed()) return
  if (overlaySizePushTimer) clearTimeout(overlaySizePushTimer)
  overlaySizePushTimer = setTimeout(() => {
    overlaySizePushTimer = null
    if (window.isDestroyed()) return
    const { width, height } = window.getBounds()
    window.webContents.send('overlay:size', { width, height })
  }, 40)
}

/** 供渲染端主动拉取一次真实尺寸（挂载时 `innerWidth` 可能还是错的） */
export function getOverlayBoundsSize(): { width: number; height: number } | null {
  const window = getOverlayWindow()
  if (!window) return null
  const { width, height } = window.getBounds()
  return { width, height }
}

export function showOverlay(): void {
  const window = createOverlayWindow()
  snapOverlayToTop()
  window.showInactive() // 不抢焦点
  // 修复「隐藏再重开后按钮全部失灵」：显示之后立刻复位命中测试区域
  resetOverlayHitTest(window)
  // 显示时把真实尺寸推一次：隐藏期间窗口可能被改过（收起/展开/系统缩放）
  pushOverlaySize(window)
  broadcastToAll('overlay:visibility', true)
}

export function hideOverlay(): void {
  const window = getOverlayWindow()
  window?.hide()
  broadcastToAll('overlay:visibility', false)
}

export function toggleOverlay(): boolean {
  const window = getOverlayWindow()
  if (window?.isVisible()) {
    hideOverlay()
    return false
  }
  showOverlay()
  return true
}

export function isOverlayVisible(): boolean {
  return getOverlayWindow()?.isVisible() ?? false
}

/** 调整提示板尺寸（展开 / 收起） */
export function resizeOverlay(width: number, height: number): void {
  const window = getOverlayWindow()
  if (!window) return
  const display = screen.getDisplayMatching(window.getBounds())
  const { workArea } = display
  window.setBounds({
    x: Math.round(workArea.x + (workArea.width - width) / 2),
    y: workArea.y,
    width: Math.round(width),
    height: Math.round(height)
  })
}

/**
 * 用户拖动手柄缩放：只改尺寸，**保持当前位置**。
 *
 * 与 resizeOverlay 的区别很关键：后者会把窗口重新吸附到屏幕顶部居中，
 * 那是给「展开/收起」用的；如果用户手动把提示板拖到了别处再缩放，
 * 用 resizeOverlay 会把窗口猛地拽回顶部居中，体验很跳跃。
 */
export function resizeOverlayTo(
  width: number,
  height: number
): { width: number; height: number } {
  const window = getOverlayWindow()
  // 双击缩放手柄的复位请求：渲染端传 0/0，省掉一条新 IPC
  const reset = width <= 0 || height <= 0
  if (!window) return reset ? { ...OVERLAY_EXPANDED } : clampOverlaySize(width, height)
  const { workArea } = screen.getDisplayMatching(window.getBounds())
  const target = reset ? { ...OVERLAY_EXPANDED } : clampOverlaySize(width, height, workArea)
  rememberedSize = { ...target }
  const [x, y] = window.getPosition()
  window.setBounds({ x, y, width: target.width, height: target.height })
  /**
   * 强制 Chromium 重算视口。
   *
   * 透明无边框窗口在 175% 缩放下连续 setBounds 后，渲染进程不一定收到 resize，
   * 表现为「窗口已经 1126px 宽，100vw 还是拖动前的 375px」——文字只占左边
   * 三分之一，右侧全空。invalidate() 会重建合成层，让视口与 bounds 对齐。
   */
  try {
    window.webContents.invalidate()
  } catch {
    // 窗口正在销毁 / 重建，忽略
  }
  /**
   * 返回的是**真正落地**的尺寸，不是渲染端请求的原始值。
   * 调用方要用它去持久化，否则设置里存的是未 clamp 的数，下次启动又恢复成超大窗口
   * （175% 缩放下 innerWidth 与实际 bounds 还会再差几个像素，误差逐次累积）。
   */
  return { ...target }
}

/**
 * 屏幕共享时隐藏。
 * Electron 的 `setContentProtection` 在 Windows 上对应 WDA_EXCLUDEFROMCAPTURE，
 * 效果与原版 macOS 的 `sharingType = .none` 一致。
 */
let contentProtection = false

/**
 * 屏幕共享时隐藏（主窗口 + 提示板）。
 *
 * Electron 的 `setContentProtection` 在 Windows 上对应 WDA_EXCLUDEFROMCAPTURE，
 * 且**只作用于调用时的那个窗口**——除了「开关被点」，还必须在**窗口创建时**应用一次，
 * 否则重启或重建窗口后保护会悄悄失效。
 * `IA_SCREENSHOT_MODE=1` 时强制关闭，给自动化取证/本地录屏留豁免。
 */
let lastProtectionOutcome: ContentProtectionOutcome | null = null

export function applyContentProtection(enabled: boolean): ContentProtectionOutcome {
  contentProtection = shouldProtectContent(enabled, process.env[SCREENSHOT_MODE_ENV])
  const outcome = applyContentProtectionTo(
    [
      { name: 'mainWindow', window: getMainWindow() },
      { name: 'overlayWindow', window: getOverlayWindow() },
      // 快捷键清单也列着「静默中止 / 嘴瓢急救」，共享屏幕时同样要藏
      { name: 'shortcutSheetWindow', window: getShortcutSheetWindow() }
    ],
    contentProtection
  )
  lastProtectionOutcome = outcome
  const issue = describeProtectionOutcome(outcome)
  if (issue) {
    // 失败不是「功能关了」，而是「以为开着其实没开」——必须留下可查的痕迹
    logger.warn(`[内容保护] ${issue}`)
  }
  return outcome
}

/** 最近一次应用结果（诊断用：日志/管理界面能看到哪个窗口没生效） */
export function contentProtectionStatus(): {
  enabled: boolean
  last: ContentProtectionOutcome | null
} {
  return { enabled: contentProtection, last: lastProtectionOutcome }
}

/** 当前是否启用了屏幕共享隐藏（Electron 没有 isContentProtected()，这里用状态镜像） */
export function isContentProtectionEnabled(): boolean {
  return contentProtection
}

/** 切换提示板是否始终置顶 */
/**
 * 提示板是否置顶。**必须存在主进程**：窗口重建时（切兼容模式、收起成圆环）要按它还原，
 * 只在渲染端存一份的话，重建后就丢了。
 */
let overlayPinned = true

export function isOverlayPinned(): boolean {
  return overlayPinned
}

export function setOverlayAlwaysOnTop(enabled: boolean): void {
  overlayPinned = enabled
  const window = getOverlayWindow()
  if (!window) return
  if (enabled) {
    window.setAlwaysOnTop(true, 'screen-saver')
  } else {
    window.setAlwaysOnTop(false)
  }
}

/* ============================== 框选截图窗口 ============================== */

export function createRegionWindow(): Promise<{ x: number; y: number; width: number; height: number } | null> {
  return new Promise((resolve) => {
    if (regionWindow && !regionWindow.isDestroyed()) {
      regionWindow.focus()
      resolve(null)
      return
    }

    const display = screen.getPrimaryDisplay()
    const { bounds } = display

    regionWindow = new BrowserWindow({
      x: bounds.x,
      y: bounds.y,
      width: bounds.width,
      height: bounds.height,
      frame: false,
      transparent: true,
      backgroundColor: '#00000000',
      alwaysOnTop: true,
      skipTaskbar: true,
      resizable: false,
      movable: false,
      fullscreenable: false,
      hasShadow: false,
      show: false,
      enableLargerThanScreen: true,
      webPreferences: {
        ...BASE_WEB_PREFERENCES
      }
    })

    regionWindow.setAlwaysOnTop(true, 'screen-saver')

    // 窗口层收口：框选层只画一块遮罩，不应该能开新窗口或导航走
    hardenWindow(regionWindow, { openExternal: false })

    let settled = false
    const finish = (result: { x: number; y: number; width: number; height: number } | null): void => {
      if (settled) return
      settled = true
      if (regionWindow && !regionWindow.isDestroyed()) {
        regionWindow.close()
      }
      regionWindow = null
      resolve(result)
    }

    // 渲染进程完成框选后通过 IPC 回传区域；这里暴露一个回调给 ipc 层使用
    regionSelectionResolver = finish

    regionWindow.on('closed', () => {
      regionWindow = null
      if (!settled) {
        settled = true
        regionSelectionResolver = null
        resolve(null)
      }
    })

    regionWindow.once('ready-to-show', () => {
      regionWindow?.show()
      regionWindow?.focus()
    })

    // Esc 取消
    regionWindow.webContents.on('before-input-event', (_event, input) => {
      if (input.key === 'Escape' && input.type === 'keyDown') finish(null)
    })

    loadRenderer(regionWindow, 'region.html')
  })
}

let regionSelectionResolver:
  | ((result: { x: number; y: number; width: number; height: number } | null) => void)
  | null = null

/** 由 IPC 层调用，提交框选结果 */
export function submitRegionSelection(region: {
  x: number
  y: number
  width: number
  height: number
} | null): void {
  regionSelectionResolver?.(region)
  regionSelectionResolver = null
}

/* ============================== 快捷键提示窗 ============================== */

/**
 * 提示窗自动收起计时器。
 *
 * 为什么必须自动收起：这个窗口是「按键时临时瞟一眼」，不是常驻面板。
 * 忘了关就会一直盖在屏幕上，面试官一扭头就看见了。12 秒够看完一遍清单。
 */
const SHORTCUT_SHEET_AUTO_HIDE_MS = 12_000
let shortcutSheetTimer: NodeJS.Timeout | null = null

function clearShortcutSheetTimer(): void {
  if (shortcutSheetTimer) {
    clearTimeout(shortcutSheetTimer)
    shortcutSheetTimer = null
  }
}

/**
 * 快捷键提示窗。
 *
 * 刻意做成**第四个独立窗口**而不是主窗口里的一个弹层：面试时主窗口
 * 可能是最小化的、也在别的虚拟桌面上，用户按热键的那一刻主窗口根本
 * 不在眼前。提示窗必须自己就能置顶出现。
 *
 * 也刻意 `focusable: false`：它一抢焦点，面试页面（浏览器/会议软件）就
 * 掉焦，用户按完热键接着打字会打空。代价是它收不到 Esc，所以收起靠三条
 * 路：再按一次热键、点窗口里的关闭按钮、12 秒自动收起。
 */
export function createShortcutSheetWindow(): BrowserWindow {
  if (shortcutSheetWindow && !shortcutSheetWindow.isDestroyed()) return shortcutSheetWindow
  const { workArea } = screen.getPrimaryDisplay()
  const width = Math.min(620, workArea.width - 80)
  /**
   * 高度按「一屏看完」定：清单有 15 条 + 4 个分组标题（实测内容高约 814
   * CSS px），窗口太矮就变成滚动列表 —— 面试中滚轮找热键是反人性的。
   * 840 是在常见 1080p / 1200p 工作区下的取值，仍留 80px 边距不贴边。
   */
  const height = Math.min(840, workArea.height - 80)
  shortcutSheetWindow = new BrowserWindow({
    width,
    height,
    x: Math.round(workArea.x + (workArea.width - width) / 2),
    y: Math.round(workArea.y + (workArea.height - height) / 2),
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    resizable: false,
    movable: true,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    hasShadow: false,
    show: false,
    focusable: false,
    alwaysOnTop: true,
    webPreferences: {
      ...BASE_WEB_PREFERENCES,
      backgroundThrottling: false
    }
  })
  shortcutSheetWindow.setAlwaysOnTop(true, 'screen-saver')
  shortcutSheetWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
  // 屏幕共享时这张清单同样会露馅（它写着「静默中止」「嘴瓢急救」）。
  // 用户既然开了内容保护，提示窗就必须一起排除在捕获之外。
  {
    const outcome = applyContentProtectionTo(
      [{ name: 'shortcutSheetWindow', window: shortcutSheetWindow }],
      contentProtection
    )
    const issue = describeProtectionOutcome(outcome)
    if (issue) logger.warn(`[内容保护] ${issue}`)
  }
  hardenWindow(shortcutSheetWindow, { openExternal: false })
  shortcutSheetWindow.on('closed', () => {
    shortcutSheetWindow = null
    clearShortcutSheetTimer()
  })
  loadRenderer(shortcutSheetWindow, 'shortcuts.html')
  return shortcutSheetWindow
}

export function getShortcutSheetWindow(): BrowserWindow | null {
  return shortcutSheetWindow && !shortcutSheetWindow.isDestroyed() ? shortcutSheetWindow : null
}

export function isShortcutSheetVisible(): boolean {
  return getShortcutSheetWindow()?.isVisible() ?? false
}

export function showShortcutSheet(): void {
  const window = createShortcutSheetWindow()
  // 窗口可能是复用的、页面早就加载好了，所以不能只靠 did-finish-load：
  // 每次显示都推一次「重新读设置」，这样改了截图键/语音键立刻反映。
  if (!window.webContents.isLoading()) {
    window.webContents.send('shortcuts:refresh')
  } else {
    window.webContents.once('did-finish-load', () => {
      if (!window.isDestroyed()) window.webContents.send('shortcuts:refresh')
    })
  }
  window.showInactive() // 不抢焦点
  // 与提示板同一个坑：hide 后 showInactive，透明窗口的命中测试会失效
  // （关闭按钮点不到），必须做一次真实位移复位。
  resetOverlayHitTest(window)
  clearShortcutSheetTimer()
  shortcutSheetTimer = setTimeout(() => {
    shortcutSheetTimer = null
    const current = getShortcutSheetWindow()
    if (current?.isVisible()) current.hide()
  }, SHORTCUT_SHEET_AUTO_HIDE_MS)
}

export function hideShortcutSheet(): void {
  clearShortcutSheetTimer()
  getShortcutSheetWindow()?.hide()
}

export function toggleShortcutSheet(): boolean {
  if (isShortcutSheetVisible()) {
    hideShortcutSheet()
    return false
  }
  showShortcutSheet()
  return true
}

/* ============================== 生命周期 ============================== */

let broadcastObserver: ((channel: string, payload?: unknown) => void) | null = null

export function setBroadcastObserver(
  fn: ((channel: string, payload?: unknown) => void) | null
): void {
  broadcastObserver = fn
}

export function broadcastToAll(channel: string, payload?: unknown): void {
  // 快捷键提示窗也在这里：设置一变（改了截图键 / 语音键）它要能立刻跟着刷新，
  // 否则用户改完按键、按热键看到的还是旧值——那正是这次要修的那类漂移。
  for (const window of [mainWindow, overlayWindow, shortcutSheetWindow]) {
    if (window && !window.isDestroyed()) {
      window.webContents.send(channel, payload)
    }
  }
  broadcastObserver?.(channel, payload)
}

export function closeAllWindows(): void {
  shortcutSheetWindow?.destroy()
  overlayWindow?.destroy()
  regionWindow?.destroy()
  mainWindow?.destroy()
}
