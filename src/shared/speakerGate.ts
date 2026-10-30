export type EnergySpeaker = 'candidate' | 'interviewer' | 'unknown'

/** 实验性功能：真机出现过系统回环电平读不到导致误拦截，默认关闭 */
export const DEFAULT_SPEAKER_GATING = false

/** 两路差值达到该值才敢下结论（dB）。外放/蓝牙下两路都高，差值小 → unknown */
export const SPEAKER_MARGIN_DB = 10
/** 低于这个电平当作静音，避免两路都安静时算出无意义的方向 */
export const MIN_ACTIVE_DB = -60

/**
 * 只凭双路能量判断「谁在说」的二元信号。
 *
 * 这是 v0：不区分多个面试官，也不做降噪/回声建模。
 * 判定规则只有一条——两路的 dBFS 差：
 *   麦克风明显高 → candidate
 *   系统回环明显高 → interviewer
 *   两路接近（外放、蓝牙、同时说话）→ unknown，交给内容门槛兜底
 */
export function classifyByEnergy(micDb: number, systemDb: number): EnergySpeaker {
  if (!Number.isFinite(micDb) || !Number.isFinite(systemDb)) return 'unknown'
  const micActive = micDb >= MIN_ACTIVE_DB
  const systemActive = systemDb >= MIN_ACTIVE_DB
  if (!micActive && !systemActive) return 'unknown'
  const diff = micDb - systemDb
  if (micActive && diff >= SPEAKER_MARGIN_DB) return 'candidate'
  if (systemActive && -diff >= SPEAKER_MARGIN_DB) return 'interviewer'
  return 'unknown'
}
