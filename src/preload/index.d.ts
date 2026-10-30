import type { WorkbuddyApi } from './index'

/**
 * 渲染进程里 `window.api` 的类型声明。
 *
 * 为什么用 `typeof` 从 preload 实现里取，而不是在这里再抄一份接口：
 * 抄一份就等于维护两份契约，加一个通道时忘了同步，渲染层会在运行时
 * 拿到 `undefined`（TS 却认为它存在）。直接从 `preload/index.ts` 推导，
 * 通道增删只改一处。
 */
declare global {
  interface Window {
    api: WorkbuddyApi
  }
}

export {}
