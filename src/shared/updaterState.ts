/**
 * 检查更新的状态机（纯函数，不依赖 Electron）。
 *
 * 为什么要抽出来：autoUpdater 的 6 个事件是**回调式**的，UI 那边却需要
 * 一个确定的当前状态（按钮文案、该显示哪个弹窗、进度条百分比）。
 * 把「事件 → 状态」的映射写成 reducer，单测就能用假事件完整跑一遍状态流转，
 * 不用起 Electron、不用连 GitHub。
 */

export type UpdaterPhase =
  | 'idle'
  | 'checking'
  | 'available'
  | 'downloading'
  | 'downloaded'
  | 'unavailable'
  | 'error'
  /** 开发环境：不检查、不报错、不弹红字 */
  | 'dev'

export interface UpdaterState {
  phase: UpdaterPhase
  /** 本机当前版本 */
  currentVersion: string
  /** 服务端最新版本（只有 available/downloaded 时有值） */
  availableVersion: string
  /** Release Notes 原文（Markdown） */
  releaseNotes: string
  /** 下载进度 0..100 */
  percent: number
  /** 面向用户的说明 / 错误文本 */
  message: string
  /** 用户点了「稍后提醒」：隐藏弹窗但保留阶段状态 */
  dismissed: boolean
}

export type UpdaterEvent =
  | { type: 'checking' }
  | { type: 'available'; version: string; releaseNotes?: string }
  | { type: 'unavailable'; version?: string }
  | { type: 'download-started' }
  | { type: 'progress'; percent: number }
  | { type: 'downloaded'; version?: string }
  | { type: 'error'; message: string }
  | { type: 'dev'; message: string }
  | { type: 'dismiss' }
  | { type: 'reset' }

export function createInitialUpdaterState(currentVersion = ''): UpdaterState {
  return {
    phase: 'idle',
    currentVersion,
    availableVersion: '',
    releaseNotes: '',
    percent: 0,
    message: '',
    dismissed: false
  }
}

/** 百分比必须是 0..100 的有限数——进度事件来自网络层，可能给 NaN / 越界值 */
function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.min(100, Math.max(0, Math.round(value)))
}

export function reduceUpdaterState(state: UpdaterState, event: UpdaterEvent): UpdaterState {
  switch (event.type) {
    case 'reset':
      return createInitialUpdaterState(state.currentVersion)

    case 'checking':
      return {
        ...state,
        phase: 'checking',
        availableVersion: '',
        releaseNotes: '',
        percent: 0,
        message: '',
        dismissed: false
      }

    case 'available':
      return {
        ...state,
        phase: 'available',
        availableVersion: event.version || '',
        releaseNotes: event.releaseNotes ?? '',
        percent: 0,
        message: '',
        dismissed: false
      }

    case 'unavailable':
      return {
        ...state,
        phase: 'unavailable',
        availableVersion: event.version || state.currentVersion,
        percent: 0,
        message: '已是最新版本',
        dismissed: false
      }

    case 'download-started':
      return { ...state, phase: 'downloading', percent: 0, message: '', dismissed: false }

    case 'progress':
      /**
       * 进度事件高频到达，必须保留 dismissed：用户点了「稍后提醒」之后，
       * 后面的进度包不能把弹窗又顶回屏幕上。
       */
      return {
        ...state,
        phase: state.phase === 'downloaded' ? 'downloaded' : 'downloading',
        percent: clampPercent(event.percent),
        dismissed: state.dismissed
      }

    case 'downloaded':
      return {
        ...state,
        phase: 'downloaded',
        availableVersion: event.version || state.availableVersion,
        percent: 100,
        message: '更新已就绪，是否重启应用？',
        dismissed: false
      }

    case 'error':
      return { ...state, phase: 'error', message: event.message, dismissed: false }

    case 'dev':
      return { ...state, phase: 'dev', message: event.message, dismissed: false }

    case 'dismiss':
      return { ...state, dismissed: true }
  }
}

/** 「稍后提醒」之后是否还要保留一个可再次唤起的安装入口 */
export function canInstall(state: UpdaterState): boolean {
  return state.phase === 'downloaded'
}

export function canDownload(state: UpdaterState): boolean {
  return state.phase === 'available'
}
