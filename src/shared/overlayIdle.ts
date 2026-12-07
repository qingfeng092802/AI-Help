/**
 * 提示板「闲置淡出」判据。
 *
 * 为什么要做成纯函数：这条判据一旦错，代价是「正在念的答案被压到看不见」，
 * 比多显示一会儿糟得多。所以把「什么时候该淡」抽出来单测，渲染层只负责计时器。
 *
 * 规则：
 *   · 关闭（0 秒）→ 永不淡；
 *   · 正在流式输出 → 永不淡（答案还在长，用户正盯着）；
 *   · 距最后一次活动不足 N 秒 → 不淡；
 *   · 其余 → 淡到 DIM_FACTOR，鼠标一动或来新内容立刻恢复。
 */
export const DIM_FACTOR = 0.15

export function shouldDim(params: {
  now: number
  lastActivity: number
  autoHideSeconds: number
  streaming: boolean
}): boolean {
  const { now, lastActivity, autoHideSeconds, streaming } = params
  if (streaming) return false
  if (!Number.isFinite(autoHideSeconds) || autoHideSeconds <= 0) return false
  const idleMs = now - lastActivity
  if (!Number.isFinite(idleMs) || idleMs < 0) return false
  return idleMs >= autoHideSeconds * 1000
}