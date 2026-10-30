export type EnergySpeaker = 'candidate' | 'interviewer' | 'unknown'

/** 实验性功能：真机出现过系统回环电平读不到导致误拦截，默认关闭 */
export const DEFAULT_SPEAKER_GATING = false

/** 两路差值达到该值才敢下结论（dB）。外放/蓝牙下两路都高，差值小 → unknown */
export const SPEAKER_MARGIN_DB = 15
/** 判候选人还要求系统回环接近底噪：外放时系统也响，必须退回 unknown */
export const CANDIDATE_SYSTEM_FLOOR_DB = -45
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
  if (micActive && diff >= SPEAKER_MARGIN_DB && systemDb <= CANDIDATE_SYSTEM_FLOOR_DB) {
    return 'candidate'
  }
  if (systemActive && -diff >= SPEAKER_MARGIN_DB) return 'interviewer'
  return 'unknown'
}

export interface EnergySample {
  at: number
  db: number
}

/**
 * 取最近 windowMs 内的峰值（dBFS，越接近 0 越响）。
 *
 * 为什么不能用瞬时值：ASR 是 VAD 静音约 900ms 后才定稿的，定稿那一刻
 * 采集到的往往已经是静音（真机实测 -100），而这句话的能量在 1 秒前。
 */
export function trailingPeak(samples: EnergySample[], now: number, windowMs = 2000): number {
  let peak = Number.NEGATIVE_INFINITY
  for (const sample of samples) {
    if (now - sample.at > windowMs) continue
    if (sample.db > peak) peak = sample.db
  }
  return peak
}
