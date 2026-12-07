/**
 * 闲置淡出判据单测。
 *
 * 关键反例：流式输出中不许淡（用户正在看长答案）、关闭时不许淡、
 * 时钟回拨（idle 为负）不许淡。
 */
import { describe, expect, it } from 'vitest'
import { shouldDim } from '../src/shared/overlayIdle'

const base = { now: 100_000, lastActivity: 100_000, autoHideSeconds: 30, streaming: false }

describe('shouldDim', () => {
  it('刚有活动不淡', () => {
    expect(shouldDim({ ...base, lastActivity: 99_000 })).toBe(false)
  })

  it('闲置到点就淡', () => {
    expect(shouldDim({ ...base, lastActivity: 60_000 })).toBe(true)
  })

  it('差 1 毫秒不到点不淡', () => {
    expect(shouldDim({ ...base, lastActivity: 70_001 })).toBe(false)
  })

  it('关闭（0 秒）永不淡', () => {
    expect(shouldDim({ ...base, autoHideSeconds: 0, lastActivity: 0 })).toBe(false)
  })

  it('负数当作关闭', () => {
    expect(shouldDim({ ...base, autoHideSeconds: -5, lastActivity: 0 })).toBe(false)
  })

  it('流式输出中永不淡', () => {
    expect(shouldDim({ ...base, streaming: true, lastActivity: 0 })).toBe(false)
  })

  it('时钟回拨不淡', () => {
    expect(shouldDim({ ...base, lastActivity: 200_000 })).toBe(false)
  })
})