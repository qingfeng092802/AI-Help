import { globalShortcut } from 'electron'
import { logger } from '../../logger'
import { writeDiagLog } from '../../container'
import { triggerOverlayCommand, triggerScreenshotCapture } from '../../services/hotkeyManager'
import { handleTyped } from '../typedIpc'

const MEDIA_KEYS = ['MediaPlayPause', 'MediaNextTrack', 'MediaPreviousTrack'] as const
let mediaKeysEnabled = false

function unregisterMediaKeys(): void {
  for (const key of MEDIA_KEYS) {
    try {
      globalShortcut.unregister(key)
    } catch {
      /* ignore */
    }
  }
}

/**
 * B3-4：蓝牙耳机媒体键控制（默认关闭，用户手动开启）：
 * - MediaPlayPause -> 重新生成 / 快答
 * - MediaNextTrack -> 触发截图
 * - MediaPreviousTrack -> 展开 / 补充细节
 */
export function setMediaKeysControlEnabled(enabled: boolean): {
  enabled: boolean
  registered: string[]
  failed: string[]
} {
  unregisterMediaKeys()
  mediaKeysEnabled = Boolean(enabled)
  if (!mediaKeysEnabled) {
    writeDiagLog('[media_keys] disabled')
    return { enabled: false, registered: [], failed: [] }
  }

  const registered: string[] = []
  const failed: string[] = []

  const bindings: Array<[typeof MEDIA_KEYS[number], () => void]> = [
    [
      'MediaPlayPause',
      () => {
        writeDiagLog('[media_keys] MediaPlayPause -> regenerate')
        triggerOverlayCommand('regenerate')
      }
    ],
    [
      'MediaNextTrack',
      () => {
        writeDiagLog('[media_keys] MediaNextTrack -> screenshot')
        triggerScreenshotCapture()
      }
    ],
    [
      'MediaPreviousTrack',
      () => {
        writeDiagLog('[media_keys] MediaPreviousTrack -> expand')
        triggerOverlayCommand('expand')
      }
    ]
  ]

  for (const [key, handler] of bindings) {
    try {
      const ok = globalShortcut.register(key, handler)
      if (ok) {
        registered.push(key)
      } else {
        failed.push(key)
        logger.warn(`[media_keys] ${key} 被其他程序占用`)
      }
    } catch (error) {
      failed.push(key)
      logger.warn(`[media_keys] 注册 ${key} 失败:`, error)
    }
  }

  return { enabled: mediaKeysEnabled, registered, failed }
}

export function registerMediaKeysHandlers(): void {
  handleTyped('mediaKeys:status', () => ({ enabled: mediaKeysEnabled }))

  handleTyped('mediaKeys:setEnabled', (_event, enabled: boolean) =>
    setMediaKeysControlEnabled(Boolean(enabled))
  )
}
