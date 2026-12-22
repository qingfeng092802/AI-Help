import { BrowserWindow, ipcMain } from 'electron'
import { logger } from '../logger'
import { broadcastToAll } from '../windows'
import { PROVIDERS } from '../../shared/providers'
import {
  ALLOWED_SECRET_KEYS,
  MAX_TURN_TEXT,
  SESSION_WRITABLE_KEYS,
  TURN_TEXT_KEYS,
  TURN_WRITABLE_KEYS
} from '../../shared/ipcContract'
import { isLoopbackHost } from '../../shared/url'
import { MAX_FALLBACK_PROVIDERS } from '../../shared/providerFallback'
import type { AIProvider, AppSettings } from '../../shared/types'

export {
  ALLOWED_SECRET_KEYS,
  MAX_TURN_TEXT,
  SESSION_WRITABLE_KEYS,
  TURN_TEXT_KEYS,
  TURN_WRITABLE_KEYS
}

export function assertValidProvider(provider: unknown): string {
  if (typeof provider !== 'string' || !Object.prototype.hasOwnProperty.call(PROVIDERS, provider)) {
    throw new Error(`不支持的服务商：${String(provider)}`)
  }
  return provider
}

export function assertValidSecretKey(name: unknown): string {
  if (typeof name !== 'string' || !ALLOWED_SECRET_KEYS.has(name)) {
    throw new Error(`不支持的凭证键名：${String(name)}`)
  }
  return name
}

export function pickWritable(
  patch: unknown,
  allowed: Set<string>
): Record<string, unknown> {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return {}
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(patch as Record<string, unknown>)) {
    if (!allowed.has(key) || value === undefined) continue
    if (allowed === TURN_WRITABLE_KEYS && TURN_TEXT_KEYS.has(key) && typeof value === 'string') {
      out[key] = value.slice(0, MAX_TURN_TEXT)
    } else {
      out[key] = value
    }
  }
  return out
}

/**
 * 设置写入的护栏。
 *
 * 1. `dataDir` 必须走 `settings:chooseDataDir`（迁移文件并重建实例）；
 * 2. `apiURLs` 的协议只允许 https，或本机 http（如 Ollama）。
 */
export function sanitizeSettingsPatch(patch: Partial<AppSettings>): Partial<AppSettings> {
  const next: Partial<AppSettings> = { ...patch }

  if ('dataDir' in next) {
    logger.warn('[settings] 已忽略通过 settings:patch 修改 dataDir 的请求（请走 chooseDataDir）')
    delete next.dataDir
  }

  if (next.apiURLs && typeof next.apiURLs === 'object') {
    const urls = { ...(next.apiURLs as Record<string, string>) }
    for (const [provider, raw] of Object.entries(urls)) {
      const value = String(raw ?? '').trim()
      if (!value) {
        urls[provider] = ''
        continue
      }
      let parsed: URL
      try {
        parsed = new URL(value)
      } catch {
        throw new Error(`${provider} 的接口地址格式无效`)
      }
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        throw new Error(`${provider} 的接口地址必须是 http 或 https`)
      }
      if (parsed.protocol === 'http:' && !isLoopbackHost(parsed.hostname)) {
        throw new Error(
          `${provider} 的接口地址用 http 时只允许本机（如 http://localhost:11434），其它地址请用 https`
        )
      }
      urls[provider] = value
    }
    next.apiURLs = urls
  }

  if (next.fallbackProviders !== undefined) {
    if (!Array.isArray(next.fallbackProviders)) {
      next.fallbackProviders = []
    } else {
      const valid: AIProvider[] = []
      const seen = new Set<string>()
      for (const raw of next.fallbackProviders) {
        if (typeof raw !== 'string') continue
        if (!Object.prototype.hasOwnProperty.call(PROVIDERS, raw)) continue
        if (seen.has(raw)) continue
        seen.add(raw)
        valid.push(raw as AIProvider)
        if (valid.length >= MAX_FALLBACK_PROVIDERS) break
      }
      next.fallbackProviders = valid
    }
  }

  if (next.fallbackFirstTokenTimeoutMs !== undefined) {
    const raw = Number(next.fallbackFirstTokenTimeoutMs)
    if (!Number.isFinite(raw) || raw <= 0) {
      next.fallbackFirstTokenTimeoutMs = 0
    } else {
      next.fallbackFirstTokenTimeoutMs = Math.min(30_000, Math.max(2_000, Math.round(raw)))
    }
  }

  return next
}

/* ============================== 写库必须广播 ============================== */

export function mutating<T extends unknown[], R>(
  channels: readonly string[],
  fn: (...args: T) => R
): (...args: T) => R {
  return (...args: T): R => {
    const result = fn(...args)
    for (const channel of channels) broadcastToAll(channel)
    return result
  }
}

export function mutatingAsync<T extends unknown[], R>(
  channels: readonly string[],
  fn: (...args: T) => Promise<R>,
  shouldBroadcast: (result: R) => boolean = () => true
): (...args: T) => Promise<R> {
  return async (...args: T): Promise<R> => {
    const result = await fn(...args)
    if (shouldBroadcast(result)) {
      for (const channel of channels) broadcastToAll(channel)
    }
    return result
  }
}

/** 常用通道组合 */
export const DATA_CHANGED = ['data:changed'] as const
export const SETTINGS_CHANGED = ['settings:changed'] as const
/** 既换了数据又改了设置（如切换数据目录、清空全部数据） */
export const DATA_AND_SETTINGS = ['data:changed', 'settings:changed'] as const

/* ============================== IPC 来源校验 ============================== */

let senderGuardInstalled = false

export function isTrustedFrameUrl(url: string, devUrl?: string): boolean {
  if (!url) return false
  if (url.startsWith('file://')) return true
  if (devUrl) {
    try {
      return new URL(url).origin === new URL(devUrl).origin
    } catch {
      return false
    }
  }
  return false
}

export function installSenderGuard(): void {
  if (senderGuardInstalled) return
  senderGuardInstalled = true

  const isTrustedSender = (senderId: number): boolean =>
    BrowserWindow.getAllWindows().some(
      (window) => !window.isDestroyed() && window.webContents.id === senderId
    )

  const isTrustedEvent = (event: Electron.IpcMainInvokeEvent | Electron.IpcMainEvent): boolean => {
    if (!isTrustedSender(event.sender.id)) return false
    const frame = event.senderFrame
    if (!frame || frame !== event.sender.mainFrame) return false
    return isTrustedFrameUrl(frame.url, process.env.ELECTRON_RENDERER_URL)
  }

  const originalHandle = ipcMain.handle.bind(ipcMain)
  ipcMain.handle = ((channel: string, listener: (...args: never[]) => unknown) =>
    originalHandle(channel, (event, ...args) => {
      if (!isTrustedEvent(event)) {
        logger.warn(`[ipc] 拒绝来自非应用窗口的调用: ${channel}`)
        throw new Error('拒绝调用：来源窗口不可信')
      }
      return (listener as (e: unknown, ...a: unknown[]) => unknown)(event, ...args)
    })) as typeof ipcMain.handle

  const originalOn = ipcMain.on.bind(ipcMain)
  ipcMain.on = ((channel: string, listener: (...args: never[]) => void) =>
    originalOn(channel, (event, ...args) => {
      if (!isTrustedEvent(event)) {
        logger.warn(`[ipc] 丢弃来自非应用窗口的消息: ${channel}`)
        return
      }
      ;(listener as (e: unknown, ...a: unknown[]) => void)(event, ...args)
    })) as typeof ipcMain.on
}
