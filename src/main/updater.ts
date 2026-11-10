/**
 * 主进程更新服务的 Electron 胶水层。
 *
 * 纯逻辑（状态流转 / 事件归一化 / 什么时候允许重启）全在
 * `shared/updaterController.ts`，这里只负责把真的 `autoUpdater`、
 * `electron-log` 和窗口广播接上去，方便单测用假实现替换。
 *
 * 更新源不在这里硬编码：electron-builder 会根据 `publish` 配置生成
 * `resources/app-update.yml`，electron-updater 启动时自动读取它。
 */
import { app } from 'electron'
import { autoUpdater } from 'electron-updater'
import log from 'electron-log'
import {
  createUpdaterController,
  type UpdaterController,
  type UpdaterPort
} from '../shared/updaterController'
import type { UpdaterState } from '../shared/updaterState'
import { broadcastToAll } from './windows'

/** 主进程 → 渲染进程的状态广播通道 */
export const UPDATER_STATE_CHANNEL = 'updater:state'

let controller: UpdaterController | null = null

export function initUpdater(): UpdaterController {
  if (controller) return controller

  /**
   * 绝不静默下载。面试进行中下载上百 MB 会抢带宽，更糟的是某些配置下
   * 下载完会自动装。只有用户在弹窗里点了「立即更新」才走 downloadUpdate()。
   */
  autoUpdater.autoDownload = false
  /** 双保险：连「退出时自动安装」也关掉，重启只能由用户点按钮触发 */
  autoUpdater.autoInstallOnAppQuit = false

  /** electron-updater 要求的 Logger 接口（info/warn/error/debug），electron-log 直接满足 */
  autoUpdater.logger = log
  log.transports.file.level = 'info'
  log.transports.console.level = 'info'

  controller = createUpdaterController({
    updater: autoUpdater as unknown as UpdaterPort,
    broadcast: (state: UpdaterState) => broadcastToAll(UPDATER_STATE_CHANNEL, state),
    getVersion: () => app.getVersion(),
    isPackaged: app.isPackaged,
    log: (level, message) => {
      if (level === 'error') log.error(message)
      else if (level === 'warn') log.warn(message)
      else log.info(message)
    }
  })

  log.info(
    `[updater] 初始化完成 version=${app.getVersion()} packaged=${app.isPackaged} ` +
      'autoDownload=false autoInstallOnAppQuit=false（无后台自动检查）'
  )
  return controller
}

/**
 * IPC 取控制器。正常启动时 `initUpdater()` 已在 app.whenReady 里调用过；
 * 这里兜底一次是为了让「还没 ready 就收到渲染层请求」不返回 undefined。
 */
export function getUpdaterController(): UpdaterController {
  return controller ?? initUpdater()
}
