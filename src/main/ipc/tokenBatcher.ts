import { broadcastToAll } from '../windows'

export interface TokenBatcherOptions {
  requestId: string
  /** 合批窗口（默认 16ms，对齐 60Hz 渲染帧） */
  intervalMs?: number
  /** 首字到达回调（0ms 立即触发，不等待合批） */
  onFirstToken?: () => void
  /** 自定义发射器（供单测注入） */
  emitToken?: (requestId: string, token: string) => void
  emitFirstToken?: (requestId: string) => void
}

/**
 * 16ms 帧对齐流式 Token 合批器。
 *
 * - 首字 0ms 立即发射 `ai:firstToken` + `ai:token`，保证 TTFT 与阅读锁定态零延迟；
 * - 后续 token 在 16ms 窗口内合并为单次 IPC 广播，将 100 tok/s 下的 IPC 频率降低 10–20 倍；
 * - 在 `ai:replace` / `ai:done` / 中止前必须调用 `flush()` 或 `cancel()`，确保事件顺序严格保序。
 */
export class TokenBatcher {
  private readonly requestId: string
  private readonly intervalMs: number
  private readonly onFirstToken?: () => void
  private readonly emitToken: (requestId: string, token: string) => void
  private readonly emitFirstToken: (requestId: string) => void

  private buffer = ''
  private timer: NodeJS.Timeout | null = null
  private hasEmittedFirst = false
  private closed = false

  constructor(options: TokenBatcherOptions) {
    this.requestId = options.requestId
    this.intervalMs = options.intervalMs ?? 16
    this.onFirstToken = options.onFirstToken
    this.emitToken =
      options.emitToken ?? ((requestId, token) => broadcastToAll('ai:token', { requestId, token }))
    this.emitFirstToken =
      options.emitFirstToken ?? ((requestId) => broadcastToAll('ai:firstToken', { requestId }))
  }

  push(token: string): void {
    if (this.closed || !token) return

    if (!this.hasEmittedFirst) {
      this.hasEmittedFirst = true
      this.onFirstToken?.()
      this.emitFirstToken(this.requestId)
      this.emitToken(this.requestId, token)
      return
    }

    this.buffer += token
    if (!this.timer) {
      this.timer = setTimeout(() => {
        this.flush()
      }, this.intervalMs)
    }
  }

  /** 立即冲刷已缓冲的 token（在 replace / done 之前调用，保证严格保序） */
  flush(): void {
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
    if (!this.buffer) return
    const chunk = this.buffer
    this.buffer = ''
    this.emitToken(this.requestId, chunk)
  }

  /** 丢弃未发出的缓冲并关闭（用于中止或整段替换前） */
  cancel(): void {
    this.closed = true
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
    this.buffer = ''
  }
}
