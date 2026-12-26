import { globalShortcut } from 'electron'
import { logger } from '../logger'
import {
  broadcastToAll,
  getOverlayWindow,
  isOverlayCollapsed,
  setOverlayCollapsed,
  showOverlay,
  toggleOverlayClickThrough,
  toggleShortcutSheet
} from '../windows'
import { ASK_COMMAND_LABELS } from '../../shared/askCommands'
import {
  ASK_COMMAND_SHORTCUTS,
  CAPTURE_DEBUG_SHORTCUT,
  CAPTURE_QUEUE_ADD_SHORTCUT,
  CAPTURE_QUEUE_SEND_SHORTCUT,
  CLICK_THROUGH_SHORTCUT,
  OVERLAY_TOGGLE_SHORTCUT,
  OVERRIDE_SHORTCUTS,
  SHORTCUT_SHEET_SHORTCUT,
  SILENT_ABORT_SHORTCUT,
  panicAccelerator
} from '../../shared/hotkeys'
import { PANIC_SLOTS } from '../../shared/rescueCards'
import type { AppSettings, AudioSource } from '../../shared/types'

export interface HotkeyHooks {
  writeDiagLog: (message: string) => void
  abortActiveAsk: () => boolean
}

/** 当前已注册的语音源热键，换绑前要先解绑 */
let registeredAsrKeys: string[] = []
/** 启动时注册失败的静态热键列表（供主窗口 toast 告知用户） */
let staticShortcutConflicts: string[] = []

function recordStaticShortcutConflict(accelerator: string, label: string, reason = '被其他程序占用'): void {
  const entry = `${label}（${accelerator}，${reason}）`
  if (!staticShortcutConflicts.includes(entry)) {
    staticShortcutConflicts.push(entry)
  }
}

export function getStaticShortcutConflicts(): string[] {
  return [...staticShortcutConflicts]
}

const PANIC_ACCELERATORS: Array<[string, number]> = PANIC_SLOTS.map((spec) => [
  panicAccelerator(spec.slot),
  spec.slot
])

/** 展开/收起提示板：隐藏状态下先显示出来再切换折叠态 */
export function toggleOverlayCollapsedFromAnywhere(): boolean {
  const window = getOverlayWindow()
  if (!window) return false
  if (!window.isVisible()) showOverlay()
  const collapsed = setOverlayCollapsed(!isOverlayCollapsed())
  broadcastToAll('overlay:collapsed-changed', collapsed)
  return collapsed
}

export function registerOverlayToggleShortcut(): void {
  try {
    const ok = globalShortcut.register(OVERLAY_TOGGLE_SHORTCUT, () => {
      toggleOverlayCollapsedFromAnywhere()
    })
    if (!ok) {
      logger.warn(`[hotkey] ${OVERLAY_TOGGLE_SHORTCUT} 被其他程序占用，展开/收起热键不可用`)
      recordStaticShortcutConflict(OVERLAY_TOGGLE_SHORTCUT, '展开/收起提示板')
    }
  } catch (error) {
    logger.warn('[hotkey] 注册展开/收起热键失败:', error)
    recordStaticShortcutConflict(OVERLAY_TOGGLE_SHORTCUT, '展开/收起提示板', '注册失败')
  }
}

export function triggerOverlayCommand(action: 'regenerate' | 'expand'): void {
  const window = getOverlayWindow()
  if (!window) return
  if (!window.isVisible()) showOverlay()
  window.webContents.send('overlay:command', { action })
}

export function triggerOverlayPanic(slot: number): void {
  const window = getOverlayWindow()
  if (!window) return
  if (!window.isVisible()) showOverlay()
  window.webContents.send('overlay:panic', { slot })
}

export function triggerScreenshotCapture(): void {
  const window = getOverlayWindow()
  if (!window) return
  if (!window.isVisible()) showOverlay()
  window.webContents.send('shortcut:screenshot')
}

export function registerAskCommandShortcuts(hooks: Pick<HotkeyHooks, 'writeDiagLog'>): void {
  for (const [accelerator, action] of ASK_COMMAND_SHORTCUTS) {
    const label = ASK_COMMAND_LABELS[action]
    try {
      const ok = globalShortcut.register(accelerator, () => {
        hooks.writeDiagLog(`[hotkey] ${action} accelerator=${accelerator}`)
        triggerOverlayCommand(action as 'regenerate' | 'expand')
      })
      if (!ok) {
        logger.warn(
          `[hotkey] ${accelerator} 被其他程序占用，${label}热键不可用`
        )
        recordStaticShortcutConflict(accelerator, label)
      }
    } catch (error) {
      logger.warn(`[hotkey] 注册 ${accelerator} 失败:`, error)
      recordStaticShortcutConflict(accelerator, label, '注册失败')
    }
  }
}

export function registerOverlayPanicShortcuts(hooks: HotkeyHooks): void {
  for (const [accelerator, slot] of PANIC_ACCELERATORS) {
    const label = `急救卡 ${slot}`
    try {
      const ok = globalShortcut.register(accelerator, () => {
        hooks.writeDiagLog(`[hotkey] panic slot=${slot} accelerator=${accelerator}`)
        triggerOverlayPanic(slot)
      })
      if (!ok) {
        logger.warn(`[hotkey] ${accelerator} 被其他程序占用，${label} 不可用`)
        recordStaticShortcutConflict(accelerator, label)
      }
    } catch (error) {
      logger.warn(`[hotkey] 注册 ${accelerator} 失败:`, error)
      recordStaticShortcutConflict(accelerator, label, '注册失败')
    }
  }

  for (const accelerator of OVERRIDE_SHORTCUTS) {
    try {
      const ok = globalShortcut.register(accelerator, () => {
        hooks.writeDiagLog(`[hotkey] override-open accelerator=${accelerator}`)
        const window = getOverlayWindow()
        if (!window) return
        if (!window.isVisible()) showOverlay()
        window.webContents.send('overlay:override-open')
      })
      if (!ok) {
        logger.warn(`[hotkey] ${accelerator} 被其他程序占用，这个纠偏热键不可用`)
        recordStaticShortcutConflict(accelerator, '口述纠偏')
      }
    } catch (error) {
      logger.warn(`[hotkey] 注册纠偏热键 ${accelerator} 失败:`, error)
      recordStaticShortcutConflict(accelerator, '口述纠偏', '注册失败')
    }
  }

  try {
    const ok = globalShortcut.register(SILENT_ABORT_SHORTCUT, () => {
      const aborted = hooks.abortActiveAsk()
      hooks.writeDiagLog(
        `[hotkey] silent-abort accelerator=${SILENT_ABORT_SHORTCUT} aborted=${aborted}`
      )
      broadcastToAll('overlay:clear')
    })
    if (!ok) {
      logger.warn(`[hotkey] ${SILENT_ABORT_SHORTCUT} 被其他程序占用，静默中止不可用`)
      recordStaticShortcutConflict(SILENT_ABORT_SHORTCUT, '静默中止')
    }
  } catch (error) {
    logger.warn(`[hotkey] 注册 ${SILENT_ABORT_SHORTCUT} 失败:`, error)
    recordStaticShortcutConflict(SILENT_ABORT_SHORTCUT, '静默中止', '注册失败')
  }
}

export function registerShortcutSheetShortcut(hooks: Pick<HotkeyHooks, 'writeDiagLog'>): void {
  try {
    const ok = globalShortcut.register(SHORTCUT_SHEET_SHORTCUT, () => {
      const visible = toggleShortcutSheet()
      hooks.writeDiagLog(`[hotkey] shortcut-sheet visible=${visible}`)
    })
    if (!ok) {
      logger.warn(
        `[hotkey] ${SHORTCUT_SHEET_SHORTCUT} 被其他程序占用，快捷键提示窗不可用`
      )
      recordStaticShortcutConflict(SHORTCUT_SHEET_SHORTCUT, '快捷键提示窗')
    }
  } catch (error) {
    logger.warn(`[hotkey] 注册快捷键提示窗热键失败:`, error)
    recordStaticShortcutConflict(SHORTCUT_SHEET_SHORTCUT, '快捷键提示窗', '注册失败')
  }
}

/** 语音源切换的具体动作：让提示板切到指定音频源（全局热键与诊断接口共用） */
export function triggerAsrSource(source: AudioSource): void {
  getOverlayWindow()?.webContents.send('overlay:setSource', { source })
}

/** 注册/换绑语音源全局热键，返回未生效的条目 */
export function applyAsrShortcuts(shortcuts: AppSettings['asrShortcuts']): string[] {
  for (const acc of registeredAsrKeys) {
    try {
      globalShortcut.unregister(acc)
    } catch {
      /* ignore */
    }
  }
  registeredAsrKeys = []

  const entries: Array<[string, AudioSource, string]> = [
    [shortcuts.microphone, 'microphone', '麦克风'],
    [shortcuts.system, 'system', '系统音频'],
    [shortcuts.mute, 'mute', '静音']
  ]

  const conflicts: string[] = []
  for (const [accelerator, source, label] of entries) {
    if (!accelerator) continue
    try {
      const ok = globalShortcut.register(accelerator, () => triggerAsrSource(source))
      if (ok) {
        registeredAsrKeys.push(accelerator)
      } else {
        conflicts.push(`${label}（${accelerator}，被其他程序占用）`)
      }
    } catch {
      conflicts.push(`${label}（${accelerator}，格式无效）`)
    }
  }
  return conflicts
}

export function registerClickThroughShortcut(hooks: Pick<HotkeyHooks, 'writeDiagLog'>): void {
  try {
    const ok = globalShortcut.register(CLICK_THROUGH_SHORTCUT, () => {
      const enabled = toggleOverlayClickThrough()
      hooks.writeDiagLog(`[hotkey] click-through enabled=${enabled}`)
    })
    if (!ok) {
      logger.warn(`[hotkey] ${CLICK_THROUGH_SHORTCUT} 被其他程序占用，鼠标穿透热键不可用`)
      recordStaticShortcutConflict(CLICK_THROUGH_SHORTCUT, '鼠标穿透')
    }
  } catch (error) {
    logger.warn('[hotkey] 注册鼠标穿透热键失败:', error)
    recordStaticShortcutConflict(CLICK_THROUGH_SHORTCUT, '鼠标穿透', '注册失败')
  }
}

export function triggerCaptureQueue(mode: 'append' | 'send' | 'debug'): void {
  const window = getOverlayWindow()
  if (!window) return
  if (!window.isVisible()) showOverlay()
  window.webContents.send('overlay:capture-queue', { mode })
}

export function registerCaptureQueueShortcuts(hooks: Pick<HotkeyHooks, 'writeDiagLog'>): void {
  const entries: Array<[string, 'append' | 'send' | 'debug', string]> = [
    [CAPTURE_QUEUE_ADD_SHORTCUT, 'append', '截图入队'],
    [CAPTURE_QUEUE_SEND_SHORTCUT, 'send', '队列求解'],
    [CAPTURE_DEBUG_SHORTCUT, 'debug', '报错排错']
  ]
  for (const [accelerator, mode, label] of entries) {
    try {
      const ok = globalShortcut.register(accelerator, () => {
        hooks.writeDiagLog(`[hotkey] capture-queue mode=${mode} accelerator=${accelerator}`)
        triggerCaptureQueue(mode)
      })
      if (!ok) {
        logger.warn(`[hotkey] ${accelerator} 被其他程序占用，${label}热键不可用`)
        recordStaticShortcutConflict(accelerator, label)
      }
    } catch (error) {
      logger.warn(`[hotkey] 注册 ${label} 热键失败:`, error)
      recordStaticShortcutConflict(accelerator, label, '注册失败')
    }
  }
}

export function registerAllStaticShortcuts(hooks: HotkeyHooks): void {
  staticShortcutConflicts = []
  registerOverlayToggleShortcut()
  registerClickThroughShortcut(hooks)
  registerCaptureQueueShortcuts(hooks)
  registerAskCommandShortcuts(hooks)
  registerOverlayPanicShortcuts(hooks)
  registerShortcutSheetShortcut(hooks)
}
