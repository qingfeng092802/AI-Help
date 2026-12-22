import { app, ipcMain, shell } from 'electron'
import fs from 'fs'
import type { AudioSource } from '../../../shared/types'
import { isAllowedExternalUrl } from '../../../shared/url'
import { captureFullScreen, captureRegion, downscaleForModel } from '../../capture'
import {
  flushDatabase,
  scheduleOverlaySizePersist,
  services,
  stopRecognitionAndNotify,
  writeDiagLog
} from '../../container'
import { logger } from '../../logger'
import {
  applyAsrShortcuts,
  toggleOverlayCollapsedFromAnywhere,
  triggerAsrSource
} from '../../services/hotkeyManager'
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
  isOverlayCollapsed,
  isOverlayPinned,
  isOverlayVisible,
  isShortcutSheetVisible,
  isTrayReady,
  rebuildOverlayWindow,
  resizeOverlayTo,
  setOverlayAlwaysOnTop,
  setOverlayCollapsed,
  setOverlayOpaque,
  showOverlay,
  submitRegionSelection,
  toggleOverlay
} from '../../windows'

let shortcutUpdater: ((accelerator: string) => boolean) | null = null

export function setShortcutUpdater(fn: (accelerator: string) => boolean): void {
  shortcutUpdater = fn
}

export function registerCaptureHandlers(): void {
  ipcMain.handle('capture:full', async () => {
    const captured = await captureFullScreen()
    return downscaleForModel(captured)
  })

  ipcMain.handle('capture:region', async () => {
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

  ipcMain.handle('capture:preset', async () => {
    const region = services.settings.get('screenshotRegion')
    const captured = region ? await captureRegion(region) : await captureFullScreen()
    return downscaleForModel(captured)
  })
}

export function registerWindowHandlers(): void {
  ipcMain.handle('overlay:show', () => {
    showOverlay()
    return true
  })

  ipcMain.handle('overlay:hide', () => {
    stopRecognitionAndNotify()
    hideOverlay()
    return false
  })

  ipcMain.handle('overlay:toggle', () => {
    const wasVisible = getOverlayWindow()?.isVisible() ?? false
    const visible = toggleOverlay()
    if (wasVisible && !visible) stopRecognitionAndNotify()
    return visible
  })

  ipcMain.handle('overlay:isVisible', () => isOverlayVisible())

  ipcMain.handle('overlay:resizeTo', (_event, width: number, height: number) => {
    const applied = resizeOverlayTo(width, height)
    scheduleOverlaySizePersist(applied.width, applied.height)
    getOverlayWindow()?.webContents.send('overlay:size', applied)
    return true
  })

  ipcMain.handle('overlay:getSize', () => getOverlayBoundsSize())

  ipcMain.handle('overlay:setContentProtection', (_event, enabled: boolean) => {
    applyContentProtection(enabled)
    services.settings.patch({ hiddenFromScreenCapture: enabled })
    return enabled
  })

  ipcMain.handle('overlay:setAlwaysOnTop', (_event, enabled: boolean) => {
    setOverlayAlwaysOnTop(enabled)
    services.settings.patch({ overlayPinned: enabled === true })
    return enabled
  })

  ipcMain.handle('overlay:setInputMode', (_event, enabled: boolean) => {
    const window = getOverlayWindow()
    if (!window) return false
    if (enabled) {
      window.setFocusable(true)
      if (!window.isVisible()) showOverlay()
      window.focus()
      writeDiagLog('[overlay] input-mode on')
      return true
    }
    window.blur()
    window.setFocusable(false)
    writeDiagLog('[overlay] input-mode off')
    return true
  })

  ipcMain.handle('window:minimize', () => getMainWindow()?.minimize())
  ipcMain.handle('window:maximize', () => {
    const window = getMainWindow()
    if (!window) return false
    if (window.isMaximized()) window.unmaximize()
    else window.maximize()
    return window.isMaximized()
  })
  ipcMain.handle('window:close', () => getMainWindow()?.close())
  ipcMain.handle('window:isMaximized', () => getMainWindow()?.isMaximized() ?? false)
}

export function registerAppHandlers(): void {
  ipcMain.handle('app:version', () => app.getVersion())

  ipcMain.handle('app:openDataDir', async () => {
    const dir = services.settings.get('dataDir')
    fs.mkdirSync(dir, { recursive: true })
    await shell.openPath(dir)
    return dir
  })

  ipcMain.handle('app:openExternal', async (_event, url: string) => {
    if (!isAllowedExternalUrl(url)) {
      logger.warn(`[app] 已拒绝打开非 http(s) 链接: ${String(url).slice(0, 200)}`)
      return false
    }
    await shell.openExternal(url)
    return true
  })

  ipcMain.handle('app:showMainWindow', () => {
    createMainWindow()
    return true
  })

  ipcMain.handle('app:restart', () => {
    flushDatabase()
    app.relaunch({ args: process.argv.slice(1).concat(['--ia-restarted']) })
    app.exit(0)
    return true
  })

  ipcMain.handle('overlay:isContentProtected', () => isContentProtectionEnabled())

  ipcMain.handle('overlay:setSpeakerGating', (_event, enabled: boolean) => {
    const next = Boolean(enabled)
    services.asr.setSpeakerGating(next)
    services.settings.patch({ speakerGating: next })
    return next
  })

  ipcMain.handle('overlay:setCollapsed', (_event, collapsed: boolean) => {
    const value = setOverlayCollapsed(collapsed === true)
    broadcastToAll('overlay:collapsed-changed', value)
    return value
  })

  ipcMain.handle('overlay:toggleCollapsed', () => toggleOverlayCollapsedFromAnywhere())
  ipcMain.handle('overlay:isCollapsed', () => isOverlayCollapsed())
  ipcMain.handle('overlay:isAlwaysOnTop', () => isOverlayPinned())
  ipcMain.handle('app:isTrayReady', () => isTrayReady())
  ipcMain.handle('app:getRecoveryWarning', () => services.database.getRecoveryWarning())

  ipcMain.handle('app:applyAsrShortcuts', () =>
    applyAsrShortcuts(services.settings.get('asrShortcuts'))
  )

  ipcMain.handle('overlay:triggerAsrSource', (_event, source: AudioSource) => {
    triggerAsrSource(source)
    return true
  })

  ipcMain.handle('overlay:applyRenderMode', () => {
    setOverlayOpaque(services.settings.get('overlayOpaque'))
    rebuildOverlayWindow()
    return true
  })

  ipcMain.handle('shortcuts:hide', () => {
    hideShortcutSheet()
    return false
  })

  ipcMain.handle('shortcuts:isVisible', () => isShortcutSheetVisible())

  ipcMain.handle('app:setScreenshotShortcut', (_event, accelerator: string) => {
    if (!shortcutUpdater) return false
    return shortcutUpdater(accelerator)
  })

  ipcMain.on('diag:log', (_event, msg: string) => {
    writeDiagLog(msg)
  })
}
