export type PipelinePhase =
  | 'IDLE'
  | 'PREPARING'
  | 'STREAMING'
  | 'VERIFYING'
  | 'RETRYING'
  | 'COMMITTING'
  | 'COMPLETED'
  | 'ABORTED'

/**
 * 单次问答流式管线有限状态机。
 *
 * 把原先散落在 `ai:ask` 里的局部状态（`firstTokenAt`、`emittedText`、`stoppedByLength`）
 * 收束到显式状态机，并把 `truncated` 绑定到每次 Attempt：
 * 首次截断但重试完整成功时，采用重试结果会同步清除截断标记，杜绝状态污染。
 */
export class AnswerPipelineFSM {
  private _phase: PipelinePhase = 'PREPARING'
  private _firstTokenAt = 0
  private _emittedText = ''
  private _stoppedByLength = false
  readonly promptReadyAt: number

  constructor(now = Date.now()) {
    this.promptReadyAt = now
  }

  get phase(): PipelinePhase {
    return this._phase
  }

  get firstTokenAt(): number {
    return this._firstTokenAt
  }

  get emittedText(): string {
    return this._emittedText
  }

  get stoppedByLength(): boolean {
    return this._stoppedByLength
  }

  beginStream(): void {
    this._phase = 'STREAMING'
    this._stoppedByLength = false
  }

  recordToken(token: string, now = Date.now()): boolean {
    this._emittedText += token
    if (!this._firstTokenAt) {
      this._firstTokenAt = now
      return true
    }
    return false
  }

  markTruncated(): void {
    this._stoppedByLength = true
  }

  beginVerify(): void {
    this._phase = 'VERIFYING'
  }

  beginRetry(): void {
    this._phase = 'RETRYING'
  }

  /** 采用重试结果时，同步以该次重试的截断标记覆盖上一轮标记 */
  adoptRetryResult(retryTruncated: boolean): void {
    this._stoppedByLength = retryTruncated
    this._phase = 'VERIFYING'
  }

  beginCommit(): void {
    this._phase = 'COMMITTING'
  }

  complete(): void {
    this._phase = 'COMPLETED'
  }

  abort(): void {
    this._phase = 'ABORTED'
  }
}
