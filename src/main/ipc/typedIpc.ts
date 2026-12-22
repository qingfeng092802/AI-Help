import { ipcMain, type IpcMainInvokeEvent } from 'electron'
import type { IpcInvokeMap } from '../../shared/ipcContract'

/**
 * 强类型 `ipcMain.handle` 封装：编译期锁死频道名与参数元组，防止主/预加载/渲染三端签名漂移。
 */
export function handleTyped<K extends keyof IpcInvokeMap>(
  channel: K,
  handler: (
    event: IpcMainInvokeEvent,
    ...args: IpcInvokeMap[K]['args']
  ) => IpcInvokeMap[K]['return'] | Promise<IpcInvokeMap[K]['return']>
): void {
  ipcMain.handle(channel, (event, ...args) =>
    handler(event, ...(args as IpcInvokeMap[K]['args']))
  )
}
