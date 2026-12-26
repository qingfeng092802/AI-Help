import { app, ipcMain, shell } from 'electron'
import fs from 'fs'
import type { AudioSource } from '../../../shared/types'
import { isAllowedExternalUrl } from '../../../shared/url'
import { captureFullScreen, captureRegion, downscaleForModel } from '../../capture'
import {
  flushDatabase,
  getDuoStatus,
  refreshDuoToken,
  scheduleOverlaySizePersist,
  services,
  startDuoServer,
  stopDuoServer,
  stopRecognitionAndNotify,
  writeDiagLog
} from '../../container'
import { logger } from '../../logger'
import {
  applyAsrShortcuts,
  getStaticShortcutConflicts,
  toggleOverlayCollapsedFromAnywhere,
  triggerAsrSource
} from '../../services/hotkeyManager'
import { handleTyped } from '../typedIpc'
import {
  applyContentProtection,
  broadcastToAll,
  createMainWindow,
  createRegionWindow,
  getMainWindow,
  getOverlayBoundsSize,
  getOverlayWindow,
  hideOverlay,
  hideShortcutSheet,
  isContentProtectionEnabled,
  isOverlayClickThrough,
  isOverlayCollapsed,
  isOverlayPinned,
  isOverlayVisible,
  isShortcutSheetVisible,
  isTrayReady,
  rebuildOverlayWindow,
  resizeOverlayTo,
  restoreClickThroughAfterInputMode,
  setOverlayAlwaysOnTop,
  setOverlayClickThrough,
  setOverlayCollapsed,
  setOverlayOpaque,
  showOverlay,
  submitRegionSelection,
  suspendClickThroughForInputMode,
  toggleOverlay,
  toggleOverlayClickThrough
} from '../../windows'

let shortcutUpdater: ((accelerator: string) => boolean) | null = null

export function setShortcutUpdater(fn: (accelerator: string) => boolean): void {
  shortcutUpdater = fn
}

export function registerCaptureHandlers(): void {
  handleTyped('capture:full', async () => {
    const captured = await captureFullScreen()
    return downscaleForModel(captured)
  })

  handleTyped('capture:region', async () => {
    hideOverlay()
    const region = await createRegionWindow()
    showOverlay()
    if (!region) return null
    const captured = await captureRegion(region)
    services.settings.patch({ screenshotRegion: region })
    return downscaleForModel(captured)
  })

  ipcMain.on(
    'capture:submitRegion',
    (_event, region: { x: number; y: number; width: number; height: number } | null) => {
      submitRegionSelection(region)
    }
  )

  handleTyped('capture:preset', async () => {
    const region = services.settings.get('screenshotRegion')
    const captured = region ? await captureRegion(region) : await captureFullScreen()
    return downscaleForModel(captured)
  })
}

export function registerWindowHandlers(): void {
  handleTyped('overlay:show', () => {
    showOverlay()
    return true
  })

  handleTyped('overlay:hide', () => {
    stopRecognitionAndNotify()
    hideOverlay()
    return false
  })

  handleTyped('overlay:toggle', () => {
    const wasVisible = getOverlayWindow()?.isVisible() ?? false
    const visible = toggleOverlay()
    if (wasVisible && !visible) stopRecognitionAndNotify()
    return visible
  })

  handleTyped('overlay:isVisible', () => isOverlayVisible())

  handleTyped('overlay:resizeTo', (_event, width: number, height: number) => {
    const applied = resizeOverlayTo(width, height)
    scheduleOverlaySizePersist(applied.width, applied.height)
    getOverlayWindow()?.webContents.send('overlay:size', applied)
    return true
  })

  handleTyped('overlay:getSize', () => getOverlayBoundsSize())

  handleTyped('overlay:setContentProtection', (_event, enabled: boolean) => {
    applyContentProtection(enabled)
    services.settings.patch({ hiddenFromScreenCapture: enabled })
    return enabled
  })

  handleTyped('overlay:setAlwaysOnTop', (_event, enabled: boolean) => {
    setOverlayAlwaysOnTop(enabled)
    services.settings.patch({ overlayPinned: enabled === true })
    return enabled
  })

  handleTyped('overlay:setInputMode', (_event, enabled: boolean) => {
    const window = getOverlayWindow()
    if (!window) return false
    if (enabled) {
      suspendClickThroughForInputMode()
      window.setFocusable(true)
      if (!window.isVisible()) showOverlay()
      window.focus()
      writeDiagLog('[overlay] input-mode on')
      return true
    }
    window.blur()
    window.setFocusable(false)
    restoreClickThroughAfterInputMode()
    writeDiagLog('[overlay] input-mode off')
    return true
  })

  handleTyped('overlay:setClickThrough', (_event, enabled: boolean) =>
    setOverlayClickThrough(enabled === true)
  )
  handleTyped('overlay:toggleClickThrough', () => toggleOverlayClickThrough())
  handleTyped('overlay:isClickThrough', () => isOverlayClickThrough())

  handleTyped('window:minimize', () => getMainWindow()?.minimize())
  handleTyped('window:maximize', () => {
    const window = getMainWindow()
    if (!window) return false
    if (window.isMaximized()) window.unmaximize()
    else window.maximize()
    return window.isMaximized()
  })
  handleTyped('window:close', () => getMainWindow()?.close())
  handleTyped('window:isMaximized', () => getMainWindow()?.isMaximized() ?? false)
}

export function registerAppHandlers(): void {
  handleTyped('app:version', () => app.getVersion())

  handleTyped('app:openDataDir', async () => {
    const dir = services.settings.get('dataDir')
    fs.mkdirSync(dir, { recursive: true })
    await shell.openPath(dir)
    return dir
  })

  handleTyped('app:openExternal', async (_event, url: string) => {
    if (!isAllowedExternalUrl(url)) {
      logger.warn(`[app] 已拒绝打开非 http(s) 链接: ${String(url).slice(0, 200)}`)
      return false
    }
    await shell.openExternal(url)
    return true
  })

  handleTyped('app:showMainWindow', () => {
    createMainWindow()
    return true
  })

  handleTyped('app:restart', () => {
    flushDatabase()
    app.relaunch({ args: process.argv.slice(1).concat(['--ia-restarted']) })
    app.exit(0)
    return true
  })

  handleTyped('overlay:isContentProtected', () => isContentProtectionEnabled())

  handleTyped('overlay:setSpeakerGating', (_event, enabled: boolean) => {
    const next = Boolean(enabled)
    services.asr.setSpeakerGating(next)
    services.settings.patch({ speakerGating: next })
    return next
  })

  handleTyped('overlay:setCollapsed', (_event, collapsed: boolean) => {
    const value = setOverlayCollapsed(collapsed === true)
    broadcastToAll('overlay:collapsed-changed', value)
    return value
  })

  handleTyped('overlay:toggleCollapsed', () => toggleOverlayCollapsedFromAnywhere())
  handleTyped('overlay:isCollapsed', () => isOverlayCollapsed())
  handleTyped('overlay:isAlwaysOnTop', () => isOverlayPinned())
  handleTyped('app:isTrayReady', () => isTrayReady())
  handleTyped('app:getRecoveryWarning', () => services.database.getRecoveryWarning())
  handleTyped('app:getStaticShortcutConflicts', () => getStaticShortcutConflicts())

  handleTyped('app:applyAsrShortcuts', () =>
    applyAsrShortcuts(services.settings.get('asrShortcuts'))
  )

  handleTyped('overlay:triggerAsrSource', (_event, source) => {
    triggerAsrSource(source as AudioSource)
    return true
  })

  handleTyped('overlay:applyRenderMode', () => {
    setOverlayOpaque(services.settings.get('overlayOpaque'))
    rebuildOverlayWindow()
    return true
  })

  handleTyped('shortcuts:hide', () => {
    hideShortcutSheet()
    return false
  })

  handleTyped('shortcuts:isVisible', () => isShortcutSheetVisible())

  handleTyped('app:setScreenshotShortcut', (_event, accelerator: string) => {
    if (!shortcutUpdater) return false
    return shortcutUpdater(accelerator)
  })

  ipcMain.on('diag:log', (_event, msg: string) => {
    writeDiagLog(msg)
  })

  handleTyped('duo:status', () => getDuoStatus())
  handleTyped('duo:start', async (_event, preferredHost?: string) => startDuoServer(preferredHost))
  handleTyped('duo:stop', async () => stopDuoServer())
  handleTyped('duo:refreshToken', () => refreshDuoToken())
}
