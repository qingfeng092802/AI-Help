/**
 * 更新状态的渲染层单例。
 *
 * 为什么不用 props / 页面内 useState：托盘右键的「检查更新」在设置页没打开时
 * 也会触发，弹窗必须能出现在任意页面。所以状态放在模块级、弹窗挂在 App 根部，
 * 设置页和弹窗读同一份快照。
 *
 * 主进程是唯一事实源：这里不发号施令，只订阅 `updater:state` 广播，
 * 用户动作一律走 IPC 交给主进程控制器裁决。
 */
import { useSyncExternalStore } from 'react'
import {
  createInitialUpdaterState,
  reduceUpdaterState,
  type UpdaterState
} from '@shared/updaterState'

let snapshot: UpdaterState = createInitialUpdaterState()
const listeners = new Set<() => void>()
let started = false

function publish(next: UpdaterState): void {
  snapshot = next
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function getSnapshot(): UpdaterState {
  return snapshot
}

/** App 挂载时调用一次：补拉当前状态 + 订阅后续广播 */
export function initUpdaterStore(): void {
  if (started) return
  started = true
  void window.api.updater.getState().then(publish).catch(() => undefined)
  window.api.updater.onState(publish)
}

export function useUpdaterState(): UpdaterState {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}

/** 「稍后提醒」：只把弹窗收起来，阶段状态保留（下载中不会被打断） */
export function dismissUpdaterDialog(): void {
  publish(reduceUpdaterState(snapshot, { type: 'dismiss' }))
}

/** 重新打开被收起的弹窗（设置页里的「查看更新状态」用） */
export function reopenUpdaterDialog(): void {
  if (!snapshot.dismissed) return
  publish({ ...snapshot, dismissed: false })
}

export const updaterActions = {
  check: () => window.api.updater.check(),
  download: () => window.api.updater.download(),
  install: () => window.api.updater.install()
}
