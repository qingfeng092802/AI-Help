import { afterEach, describe, expect, it, vi } from 'vitest'
import { TokenBatcher } from '../src/main/ipc/tokenBatcher'
import { AnswerPipelineFSM } from '../src/main/services/answerPipeline/stateMachine'

describe('TokenBatcher (16ms 帧对齐流式合批)', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('首字 0ms 立即广播 firstToken 与首个 token，不等待合批窗口', () => {
    vi.useFakeTimers()
    const events: string[] = []
    const batcher = new TokenBatcher({
      requestId: 'req-1',
      intervalMs: 16,
      emitFirstToken: (id) => events.push(`first:${id}`),
      emitToken: (id, tok) => events.push(`tok:${id}:${tok}`)
    })

    batcher.push('你')
    expect(events).toEqual(['first:req-1', 'tok:req-1:你'])
  })

  it('后续 16ms 内的多个 token 合并为单次 IPC 广播', () => {
    vi.useFakeTimers()
    const tokens: string[] = []
    const batcher = new TokenBatcher({
      requestId: 'req-2',
      intervalMs: 16,
      emitFirstToken: () => {},
      emitToken: (_id, tok) => tokens.push(tok)
    })

    batcher.push('首')
    batcher.push('先')
    batcher.push('，')
    batcher.push('我')
    batcher.push('们')

    expect(tokens).toEqual(['首'])
    vi.advanceTimersByTime(16)
    expect(tokens).toEqual(['首', '先，我们'])
  })

  it('flush() 在 replace/done 前同步清空缓冲，保证事件严格保序', () => {
    vi.useFakeTimers()
    const events: string[] = []
    const batcher = new TokenBatcher({
      requestId: 'req-3',
      intervalMs: 16,
      emitFirstToken: () => {},
      emitToken: (_id, tok) => events.push(`tok:${tok}`)
    })

    batcher.push('A')
    batcher.push('B')
    batcher.push('C')
    batcher.flush()
    events.push('done')

    expect(events).toEqual(['tok:A', 'tok:BC', 'done'])
  })

  it('cancel() 丢弃未发送缓冲且忽略后续推送', () => {
    vi.useFakeTimers()
    const tokens: string[] = []
    const batcher = new TokenBatcher({
      requestId: 'req-4',
      intervalMs: 16,
      emitFirstToken: () => {},
      emitToken: (_id, tok) => tokens.push(tok)
    })

    batcher.push('A')
    batcher.push('B')
    batcher.cancel()
    batcher.push('C')
    vi.advanceTimersByTime(50)

    expect(tokens).toEqual(['A'])
  })
})

describe('AnswerPipelineFSM (状态机与截断状态隔离)', () => {
  it('首次被服务端截断后，若重试完整成功则清除 stoppedByLength 标记', () => {
    const fsm = new AnswerPipelineFSM(1000)
    fsm.beginStream()
    expect(fsm.recordToken('半', 1050)).toBe(true)
    expect(fsm.recordToken('句', 1060)).toBe(false)
    fsm.markTruncated()
    expect(fsm.stoppedByLength).toBe(true)
    expect(fsm.firstTokenAt).toBe(1050)
    expect(fsm.emittedText).toBe('半句')

    fsm.beginVerify()
    fsm.beginRetry()
    fsm.adoptRetryResult(false)
    expect(fsm.stoppedByLength).toBe(false)
    expect(fsm.phase).toBe('VERIFYING')

    fsm.beginCommit()
    fsm.complete()
    expect(fsm.phase).toBe('COMPLETED')
  })

  it('首次正常结束但重试被截断时，stoppedByLength 正确置位为 true', () => {
    const fsm = new AnswerPipelineFSM(2000)
    fsm.beginStream()
    fsm.recordToken('完整', 2010)
    expect(fsm.stoppedByLength).toBe(false)

    fsm.beginRetry()
    fsm.adoptRetryResult(true)
    expect(fsm.stoppedByLength).toBe(true)
  })
})
