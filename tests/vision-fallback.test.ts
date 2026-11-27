/**
 * 视觉降级判据（R10 上半）。
 *
 * 这里只测「该不该重试」这一件事，不碰网络——因为重试错一次的真实代价是
 * 用户看到两段回答拼在一起，或者白等两个 120 秒超时。
 */
import { describe, expect, it } from 'vitest'
import { shouldRetryWithoutImage, type VisionFallbackInput } from '../src/shared/visionFallback'

const base: VisionFallbackInput = {
  hasImage: true,
  tokensEmitted: false,
  aborted: false,
  failure: { message: 'model does not support image input', status: 400 }
}

describe('shouldRetryWithoutImage', () => {
  it('带图 + 未吐 token + 服务商拒绝图片 → 重试', () => {
    expect(shouldRetryWithoutImage(base)).toBe(true)
  })

  it('没带图 → 不重试（没有可降级的东西）', () => {
    expect(shouldRetryWithoutImage({ ...base, hasImage: false })).toBe(false)
  })

  it('已经吐过 token → 不重试（否则两段回答会拼在一起）', () => {
    expect(shouldRetryWithoutImage({ ...base, tokensEmitted: true })).toBe(false)
  })

  it('用户已取消 → 不重试（取消是明确指令）', () => {
    expect(shouldRetryWithoutImage({ ...base, aborted: true })).toBe(false)
  })

  it.each([401, 403])('鉴权失败 %i → 不重试（去掉图也不会好）', (status) => {
    expect(shouldRetryWithoutImage({ ...base, failure: { message: 'invalid api key', status } })).toBe(false)
  })

  it('超时 → 不重试（不让用户再等一个 120 秒）', () => {
    expect(
      shouldRetryWithoutImage({
        ...base,
        failure: { message: '请求超时（120 秒内未完成），请检查网络或稍后重试。' }
      })
    ).toBe(false)
  })

  it('被新提问取消 → 不重试', () => {
    expect(
      shouldRetryWithoutImage({
        ...base,
        failure: { message: '已取消上一次生成（你发起了新的提问）' }
      })
    ).toBe(false)
  })

  it('500 / 模型不存在等其它失败 → 重试（纯文本可能就通了）', () => {
    expect(shouldRetryWithoutImage({ ...base, failure: { message: 'oops', status: 500 } })).toBe(true)
    expect(shouldRetryWithoutImage({ ...base, failure: { message: 'model not found' } })).toBe(true)
  })
})