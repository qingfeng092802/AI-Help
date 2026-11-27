/**
 * 说话人判定的**数学层**（R3）。
 *
 * 对应原版 `SpeakerVerification/CandidateSpeakerVerifier.swift` 的融合打分，
 * 但这里刻意**不引入声纹模型**：本项目当前没有任何 embedding 来源，硬塞一个
 * 28MB 的 onnx 只会先付包体与 ABI 的代价，收益要等模型跑通才看得见。
 *
 * 于是拆成两层：
 *  - 本文件：可单测的纯数学（余弦、RMS 贴近度、文本重叠、双阈值、灵敏度平移）；
 *  - 调用侧：有 embedding 就传 `cosine`（走融合路径），没有就走**退化路径**。
 *
 * 评分语义统一为「**越像面试官分越高**」：
 *  - 融合路径（原版口径）：0.60×cos + 0.25×rms + 0.15×问题重叠
 *    —— cos 是「本段与面试官声纹质心」的相似度，rms 是「系统回环更像主声道」，
 *    问题重叠是「本段与刚问过的那道题重合」（面试官在复述题目）。
 *  - 退化路径：0.625×(1−麦克风主导度) + 0.375×(1−答案回声)
 *    —— 没有声纹时只能用「越不像候选人」反推面试官；两项都取反，阈值口径不变。
 *
 * 退化路径**只能证明「候选人」，不能证明「面试官」**：证据不足时应落到 unknown，
 * 让内容门槛兜底，这也正是本项目「宁可漏判也不要误判」的一贯取舍。
 *
 * 阈值：0.72 判面试官 / 0.48 判候选人，之间 unknown；灵敏度 s 平移 (0.5−s)×0.20。
 */

export type SpeakerVerdict = 'candidate' | 'interviewer' | 'unknown'

/** 融合权重（有声纹时，原版口径） */
export const FUSION_WEIGHTS = { cosine: 0.6, rms: 0.25, question: 0.15 } as const
/** 退化权重（无声纹 / 段太短时，原版口径的 0.625 / 0.375） */
export const DEGRADED_WEIGHTS = { notCandidateAudio: 0.625, notEcho: 0.375 } as const

export const SPEAKER_THRESHOLD_HIGH = 0.72
export const SPEAKER_THRESHOLD_LOW = 0.48
/** 低于该段长视为「太短，声纹不可信」，走退化路径（秒） */
export const MIN_EMBEDDING_SECONDS = 1.2
export const DEFAULT_SENSITIVITY = 0.5
export const SENSITIVITY_SHIFT = 0.2
/** 与上一轮回答重叠到这个程度，直接判「候选人在复述」，不必再看分数 */
export const ECHO_VETO = 0.6

/** L2 归一化；返回新数组，不改入参 */
export function l2Normalize(vector: readonly number[]): number[] {
  let sum = 0
  for (const value of vector) sum += value * value
  const norm = Math.sqrt(sum)
  if (!Number.isFinite(norm) || norm === 0) return vector.map(() => 0)
  return vector.map((value) => value / norm)
}

/** 余弦相似度；维度不一致 / 含非法值 / 零向量 → 0（调用方据此走退化路径） */
export function cosineSimilarity(a: readonly number[], b: readonly number[]): number {
  if (a.length === 0 || a.length !== b.length) return 0
  let dot = 0
  let normA = 0
  let normB = 0
  for (let i = 0; i < a.length; i += 1) {
    const x = a[i]
    const y = b[i]
    if (!Number.isFinite(x) || !Number.isFinite(y)) return 0
    dot += x * y
    normA += x * x
    normB += y * y
  }
  if (normA === 0 || normB === 0) return 0
  return dot / (Math.sqrt(normA) * Math.sqrt(normB))
}

/**
 * 双路电平 → 「麦克风更像主声道」的贴近度 0..1。
 * 差值 0dB → 0.5（分不清）；+span dB → 1；−span dB → 0。
 */
export function rmsCloseness(micDb: number, systemDb: number, span = 20): number {
  if (!Number.isFinite(micDb) || !Number.isFinite(systemDb)) return 0.5
  const diff = micDb - systemDb
  const clamped = Math.max(-span, Math.min(span, diff))
  return 0.5 + (clamped / span) * 0.5
}

function normalizeText(text: string): string {
  return text.replace(/[\s，。！？、；：,.!?;:'"“”‘’（）()【】\-—_]/g, '').toLowerCase()
}

function charBigrams(text: string): Set<string> {
  const normalized = normalizeText(text)
  const grams = new Set<string>()
  for (let i = 0; i < normalized.length - 1; i += 1) grams.add(normalized.slice(i, i + 2))
  return grams
}

/**
 * 文本重叠度（字符二元组 Dice，0..1）。
 *
 * 用二元组而不是分词：中文不分词的 Dice 已经够稳，也不引入字典依赖；
 * 标点与空白先归一，避免同一句话因断句差异被判成两段。
 */
export function textOverlap(a: string, b: string): number {
  if (!a || !b) return 0
  const left = charBigrams(a)
  const right = charBigrams(b)
  if (left.size === 0 || right.size === 0) return 0
  let shared = 0
  for (const gram of left) if (right.has(gram)) shared += 1
  return (2 * shared) / (left.size + right.size)
}

/**
 * 「这句是不是从那段长文本里念出来的」——按句长滑窗取最大 Dice。
 *
 * 为什么不能用整段 Dice：我们的答案动辄三四百字，而转写只有几十字，
 * 即使整句都抄自答案，分母被答案长度拖着，分数也只有 0.2 上下，
 * 回声永远够不到否决线。滑窗按「和这句一样长」的窗口去比，
 * 抄了就接近 1，没抄就接近 0。
 */
export function bestWindowOverlap(utterance: string, text: string): number {
  const needle = normalizeText(utterance)
  const haystack = normalizeText(text)
  if (needle.length === 0 || haystack.length === 0) return 0
  if (haystack.length <= needle.length) return textOverlap(utterance, text)
  const stride = Math.max(1, Math.floor(needle.length / 2))
  let best = 0
  for (let start = 0; start + needle.length <= haystack.length; start += stride) {
    const window = haystack.slice(start, start + needle.length)
    const score = textOverlap(needle, window)
    if (score > best) best = score
    if (best >= 1) break
  }
  return best
}

export interface SpeakerSignals {
  /** 与面试官声纹质心的余弦；没有 embedding 时传 undefined */
  cosine?: number
  micDb: number
  systemDb: number
  /** 本段持续时长（秒）；声纹可信度用它兜底 */
  segmentSeconds?: number
  utterance: string
  /** 上一轮我们给出的答案（判「候选人复述」） */
  lastAnswer?: string
  /** 刚回答过的那道题（判「面试官在复述题目」） */
  lastQuestion?: string
}

export interface SpeakerDecision {
  verdict: SpeakerVerdict
  /** 面试官倾向 0..1；越高越像面试官 */
  score: number
  path: 'fusion' | 'degraded'
  signals: { rms: number; overlap: number; echo: number; cosine?: number }
  thresholds: { high: number; low: number }
  /** 命中了回声否决（与上一轮回答高度重合）时为 true */
  echoVeto: boolean
}

/** 灵敏度 → 阈值平移：s 越大越"敢判"（两个阈值同时下调） */
export function thresholdShift(sensitivity = DEFAULT_SENSITIVITY): number {
  const clamped = Math.max(0, Math.min(1, sensitivity))
  return (DEFAULT_SENSITIVITY - clamped) * SENSITIVITY_SHIFT
}

export function decideSpeaker(
  signals: SpeakerSignals,
  sensitivity = DEFAULT_SENSITIVITY
): SpeakerDecision {
  const rms = rmsCloseness(signals.micDb, signals.systemDb)
  const overlap = textOverlap(signals.utterance, signals.lastQuestion ?? '')
  const echo = bestWindowOverlap(signals.utterance, signals.lastAnswer ?? '')

  const shortSegment =
    signals.segmentSeconds !== undefined && signals.segmentSeconds < MIN_EMBEDDING_SECONDS
  const useFusion = signals.cosine !== undefined && !shortSegment

  const score = useFusion
    ? FUSION_WEIGHTS.cosine * clamp01(signals.cosine as number) +
      FUSION_WEIGHTS.rms * rms +
      FUSION_WEIGHTS.question * overlap
    : DEGRADED_WEIGHTS.notCandidateAudio * (1 - rms) + DEGRADED_WEIGHTS.notEcho * (1 - echo)

  const shift = thresholdShift(sensitivity)
  const high = SPEAKER_THRESHOLD_HIGH + shift
  const low = SPEAKER_THRESHOLD_LOW + shift

  /**
   * 回声否决优先于分数：分数只是概率，回声是「这句就是我们刚说的话」，
   * 属于硬证据。放在阈值判断之前，避免「外放导致 rms 偏低、分数掉进 unknown」
   * 时把候选人的复述当成新问题再答一遍。
   */
  const echoVeto = echo >= ECHO_VETO
  let verdict: SpeakerVerdict
  if (echoVeto) verdict = 'candidate'
  else if (score >= high) verdict = 'interviewer'
  else if (score <= low) verdict = 'candidate'
  else verdict = 'unknown'

  return {
    verdict,
    score,
    path: useFusion ? 'fusion' : 'degraded',
    signals: { rms, overlap, echo, cosine: signals.cosine },
    thresholds: { high, low },
    echoVeto
  }
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.max(0, Math.min(1, value))
}