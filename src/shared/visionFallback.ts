/**
 * 带图请求失败后的降级判据。
 *
 * 场景：用户贴了一张截图提问，模型/服务商却因为「不支持图片输入」「图片过大」
 * 「多模态字段名不对」直接报错。原实现是整次失败——用户看到一条报错，
 * 明明纯文本也能答个七八成。
 *
 * 但不能无脑重试，下面每一种情况重试都是错的：
 *  - 没带图：没什么可降级的；
 *  - 已经吐过 token：界面上已有半截回答，再来一次会把两段内容拼在一起；
 *  - 用户已取消：重试等于违背取消指令；
 *  - 鉴权失败（401/403）：去掉图也不会好，白白多打一次接口；
 *  - 超时：已经等了一个超时周期，再等一个只会让用户等更久。
 *
 * 这个判断放在 shared 里，是为了让「为什么这次重试/不重试」进单测，
 * 而不是散在 catch 里靠肉眼保证。
 */

export interface VisionFailure {
  message: string
  /** HTTP 状态码（服务商返回过响应时才有） */
  status?: number
}

export interface VisionFallbackInput {
  hasImage: boolean
  /** 本次请求是否已经回调过 token */
  tokensEmitted: boolean
  aborted: boolean
  failure: VisionFailure
}

const AUTH_FAILURES = new Set([401, 403])

export function shouldRetryWithoutImage(input: VisionFallbackInput): boolean {
  const { hasImage, tokensEmitted, aborted, failure } = input
  if (!hasImage) return false
  if (tokensEmitted) return false
  if (aborted) return false
  if (failure.status !== undefined && AUTH_FAILURES.has(failure.status)) return false

  // 超时与取消都不该触发第二次长请求
  if (failure.message.includes('请求超时')) return false
  if (failure.message.includes('已取消上一次生成')) return false

  return true
}