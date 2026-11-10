/**
 * 更新控制器：把 autoUpdater 的回调事件接到状态机与主进程广播上。
 *
 * 刻意不 import electron / electron-updater —— 依赖通过 `UpdaterPort` 注入，
 * 单测用假的 EventEmitter 就能完整模拟「检查 → 发现 → 下载 → 就绪」，
 * 也顺便把「什么时候才允许 quitAndInstall」这条安全约束钉在纯代码里。
 */
import {
  createInitialUpdaterState,
  reduceUpdaterState,
  type UpdaterEvent,
  type UpdaterState
} from './updaterState'

export const UPDATER_DEV_MESSAGE = '当前为开发环境，跳过更新'
export const UPDATER_BUSY_MESSAGE = '正在处理上一次更新请求，请稍候'
export const UPDATER_NO_DOWNLOAD_MESSAGE = '还没有可下载的新版本'
export const UPDATER_NOT_READY_MESSAGE = '更新尚未下载完成，不能重启安装'

/** 只声明我们真正用到的 autoUpdater 能力，方便 mock */
export interface UpdaterPort {
  on(event: string, listener: (...args: unknown[]) => void): unknown
  checkForUpdates(): Promise<unknown>
  downloadUpdate(): Promise<unknown>
  quitAndInstall(): void
}

export interface UpdaterControllerDeps {
  updater: UpdaterPort
  /** 把状态广播到所有窗口；入参已是可直接序列化的快照 */
  broadcast: (state: UpdaterState) => void
  getVersion: () => string
  /** app.isPackaged：false 时直接返回开发环境提示，不抛错、不发请求 */
  isPackaged: boolean
  log?: (level: 'info' | 'warn' | 'error', message: string) => void
}

export interface ActionResult {
  ok: boolean
  reason?: string
}

export interface UpdaterController {
  getState(): UpdaterState
  /** 手动检查（唯一的检查入口；没有任何后台自动检查） */
  check(): Promise<ActionResult>
  /** 用户点「立即更新」后才会调用 */
  download(): Promise<ActionResult>
  /** 用户点「立即重启」后才会调用 */
  install(): ActionResult
  /** 暴露给单测：直接喂一个 autoUpdater 原始事件 */
  feed(event: string, ...args: unknown[]): void
}

/** GitHub provider 的 releaseNotes 可能是字符串，也可能是 {version,note}[] */
export function toReleaseNotes(raw: unknown): string {
  if (typeof raw === 'string') return raw.trim()
  if (Array.isArray(raw)) {
    return raw
      .map((item) => {
        if (typeof item === 'string') return item.trim()
        if (item && typeof item === 'object') {
          const note = (item as { note?: unknown; version?: unknown }).note
          const version = (item as { note?: unknown; version?: unknown }).version
          return typeof note === 'string' ? `${version ? `## ${String(version)}\n` : ''}${note.trim()}` : ''
        }
        return ''
      })
      .filter(Boolean)
      .join('\n\n')
      .trim()
  }
  return ''
}

function asInfo(raw: unknown): { version?: unknown; releaseNotes?: unknown } {
  return raw && typeof raw === 'object' ? (raw as { version?: unknown; releaseNotes?: unknown }) : {}
}

function errorMessage(raw: unknown): string {
  if (raw instanceof Error) return raw.message
  if (typeof raw === 'string') return raw
  if (raw && typeof raw === 'object') {
    const message = (raw as { message?: unknown }).message
    if (typeof message === 'string') return message
  }
  return '检查更新失败，请稍后重试'
}

/**
 * 把 autoUpdater 的原始事件名 + 参数翻译成状态机事件。
 * 返回 null 表示这个事件我们不上报（例如 update-cancelled）。
 */
export function normalizeUpdaterEvent(event: string, args: unknown[]): UpdaterEvent | null {
  switch (event) {
    case 'checking-for-update':
      return { type: 'checking' }
    case 'update-available': {
      const info = asInfo(args[0])
      return {
        type: 'available',
        version: typeof info.version === 'string' ? info.version : '',
        releaseNotes: toReleaseNotes(info.releaseNotes)
      }
    }
    case 'update-not-available': {
      const info = asInfo(args[0])
      return {
        type: 'unavailable',
        version: typeof info.version === 'string' ? info.version : undefined
      }
    }
    case 'download-progress': {
      const raw = args[0]
      const percent =
        raw && typeof raw === 'object' ? Number((raw as { percent?: unknown }).percent) : NaN
      return { type: 'progress', percent }
    }
    case 'update-downloaded': {
      const info = asInfo(args[0])
      return {
        type: 'downloaded',
        version: typeof info.version === 'string' ? info.version : undefined
      }
    }
    case 'error':
      return { type: 'error', message: errorMessage(args[0]) }
    default:
      return null
  }
}

export function createUpdaterController(deps: UpdaterControllerDeps): UpdaterController {
  const { updater, broadcast, getVersion, isPackaged, log } = deps
  let state = createInitialUpdaterState(getVersion())

  const emit = (event: UpdaterEvent): void => {
    state = reduceUpdaterState(state, event)
    broadcast({ ...state })
  }

  const feed = (event: string, ...args: unknown[]): void => {
    const normalized = normalizeUpdaterEvent(event, args)
    if (!normalized) return
    if (event === 'error') log?.('error', `[updater] ${errorMessage(args[0])}`)
    else log?.('info', `[updater] ${event}`)
    emit(normalized)
  }

  /** 6 类事件全部转发，一个不漏 */
  for (const event of [
    'checking-for-update',
    'update-available',
    'update-not-available',
    'download-progress',
    'update-downloaded',
    'error'
  ]) {
    updater.on(event, (...args: unknown[]) => feed(event, ...args))
  }

  return {
    getState: () => ({ ...state }),

    async check(): Promise<ActionResult> {
      if (!isPackaged) {
        // 开发环境：不抛异常、不打红字、不联网，直接给用户一句人话
        log?.('info', `[updater] ${UPDATER_DEV_MESSAGE}`)
        emit({ type: 'dev', message: UPDATER_DEV_MESSAGE })
        return { ok: false, reason: UPDATER_DEV_MESSAGE }
      }
      if (state.phase === 'checking' || state.phase === 'downloading') {
        return { ok: false, reason: UPDATER_BUSY_MESSAGE }
      }
      emit({ type: 'checking' })
      try {
        await updater.checkForUpdates()
        return { ok: true }
      } catch (error) {
        const message = errorMessage(error)
        log?.('error', `[updater] check failed: ${message}`)
        emit({ type: 'error', message })
        return { ok: false, reason: message }
      }
    },

    async download(): Promise<ActionResult> {
      if (!isPackaged) return { ok: false, reason: UPDATER_DEV_MESSAGE }
      if (state.phase !== 'available') return { ok: false, reason: UPDATER_NO_DOWNLOAD_MESSAGE }
      emit({ type: 'download-started' })
      try {
        await updater.downloadUpdate()
        return { ok: true }
      } catch (error) {
        const message = errorMessage(error)
        log?.('error', `[updater] download failed: ${message}`)
        emit({ type: 'error', message })
        return { ok: false, reason: message }
      }
    },

    install(): ActionResult {
      if (!isPackaged) return { ok: false, reason: UPDATER_DEV_MESSAGE }
      /**
       * 安全底线：只有「下载完成 + 用户主动点了重启」才允许 quitAndInstall。
       * 没有任何定时器 / 启动钩子会走到这里，绝不会在面试中途静默重启。
       */
      if (state.phase !== 'downloaded') return { ok: false, reason: UPDATER_NOT_READY_MESSAGE }
      log?.('info', '[updater] quitAndInstall（用户确认）')
      updater.quitAndInstall()
      return { ok: true }
    },

    feed
  }
}
