/**
 * B3-3：纯本地口语表达体检（零 API 成本、可单测）。
 *
 * 指标：
 *  1. 填充词占比：统计「嗯、啊、呃、那个、就是、然后、我觉得」每百字频次与占比（健康线 <4%）。
 *  2. 篇幅与时长提醒：统计字数与作答时长（Mock 用起止时间，实战用 candidateTranscripts 跨度并标粗估），
 *     超过 90 秒或 400 字提示收束。
 *  3. 句首重复检测：识别连续多句用相同连接词开头。
 */

export interface FillerBreakdownItem {
  word: string
  count: number
}

export interface SpeechMetricsResult {
  charCount: number
  durationSec: number | null
  durationEstimated: boolean
  fillerTotal: number
  fillerRatePercent: number
  fillerPer100Chars: number
  fillerHealthy: boolean
  fillerBreakdown: FillerBreakdownItem[]
  tooLongByChars: boolean
  tooLongByDuration: boolean
  repeatedSentenceStarters: Array<{ starter: string; streak: number }>
  tips: string[]
}

export const FILLER_WORDS = ['嗯', '啊', '呃', '那个', '就是', '然后', '我觉得'] as const
export const FILLER_HEALTHY_THRESHOLD_PERCENT = 4
export const MAX_RECOMMENDED_CHARS = 400
export const MAX_RECOMMENDED_DURATION_SEC = 90

const SENTENCE_STARTERS = ['然后', '就是', '但是', '其实', '所以', '因为', '另外', '而且', '我觉得', '首先', '其次']

export function analyzeSpeechMetrics(input: {
  text: string
  durationSec?: number | null
  durationEstimated?: boolean
}): SpeechMetricsResult {
  const raw = String(input.text ?? '').trim()
  const compact = raw.replace(/\s+/g, '')
  const charCount = compact.length

  // 1. 填充词统计
  const breakdown: FillerBreakdownItem[] = []
  let fillerTotal = 0
  let fillerCharTotal = 0

  for (const word of FILLER_WORDS) {
    const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const matches = compact.match(new RegExp(escaped, 'g'))
    const count = matches ? matches.length : 0
    if (count > 0) {
      breakdown.push({ word, count })
      fillerTotal += count
      fillerCharTotal += count * word.length
    }
  }
  breakdown.sort((a, b) => b.count - a.count)

  const fillerPer100Chars = charCount > 0 ? Number(((fillerTotal / charCount) * 100).toFixed(2)) : 0
  const fillerRatePercent =
    charCount > 0 ? Number(((fillerCharTotal / charCount) * 100).toFixed(2)) : 0
  const fillerHealthy = fillerRatePercent < FILLER_HEALTHY_THRESHOLD_PERCENT

  // 2. 篇幅与时长
  const durationSec =
    typeof input.durationSec === 'number' && Number.isFinite(input.durationSec) && input.durationSec >= 0
      ? Math.round(input.durationSec)
      : null
  const durationEstimated = Boolean(input.durationEstimated)
  const tooLongByChars = charCount > MAX_RECOMMENDED_CHARS
  const tooLongByDuration = durationSec !== null && durationSec > MAX_RECOMMENDED_DURATION_SEC

  // 3. 句首重复检测（连续 >= 2 句以同一连接词开头）
  const sentences = raw
    .split(/[。！？!?\n；;]+/)
    .map((s) => s.replace(/^[，,、\s]+/, '').trim())
    .filter((s) => s.length >= 3)

  const repeatedMap = new Map<string, number>()
  let prevStarter = ''
  let streak = 0

  for (const sentence of sentences) {
    const matched = SENTENCE_STARTERS.find((starter) => sentence.startsWith(starter)) || ''
    if (matched && matched === prevStarter) {
      streak += 1
      const best = repeatedMap.get(matched) ?? 0
      if (streak > best) repeatedMap.set(matched, streak)
    } else {
      prevStarter = matched
      streak = matched ? 1 : 0
    }
  }

  const repeatedSentenceStarters = [...repeatedMap.entries()]
    .map(([starter, s]) => ({ starter, streak: s }))
    .sort((a, b) => b.streak - a.streak)

  // 4. 生成精炼口语改进建议
  const tips: string[] = []
  if (!fillerHealthy && breakdown.length > 0) {
    const top = breakdown
      .slice(0, 2)
      .map((item) => `「${item.word}」×${item.count}`)
      .join('、')
    tips.push(`填充词占比 ${fillerRatePercent}%（高于 ${FILLER_HEALTHY_THRESHOLD_PERCENT}% 健康线），高频词：${top}，停顿换气替代口头禅。`)
  }
  if (tooLongByDuration) {
    tips.push(
      `本题作答约 ${durationSec} 秒${durationEstimated ? '（粗估）' : ''}，超过 ${MAX_RECOMMENDED_DURATION_SEC} 秒建议线，先给结论再分点收束。`
    )
  } else if (tooLongByChars) {
    tips.push(`本题字数 ${charCount} 字，超过 ${MAX_RECOMMENDED_CHARS} 字建议线，建议控制在 3 点以内。`)
  }
  if (repeatedSentenceStarters.length > 0) {
    const first = repeatedSentenceStarters[0]
    tips.push(`检测到连续 ${first.streak} 句用「${first.starter}」开头，可改用「结论 / 做法 / 结果」结构衔接。`)
  }

  return {
    charCount,
    durationSec,
    durationEstimated,
    fillerTotal,
    fillerRatePercent,
    fillerPer100Chars,
    fillerHealthy,
    fillerBreakdown: breakdown,
    tooLongByChars,
    tooLongByDuration,
    repeatedSentenceStarters,
    tips
  }
}
