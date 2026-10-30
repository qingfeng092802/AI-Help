import { parseHotwords, trimHotwordsToBudget } from './hotwords'

/** 一键备战生成的押题库固定名字，便于二次生成时复用同一个库 */
export const PREP_KB_NAME = '本场押题（AI 推测）'
/** 写进条目的来源标注：这些内容不是用户资料原文 */
export const PREP_KB_MARK = '（AI 推测，非资料原文，仅供参考）'
export const PREP_HOTWORD_MAX = 30
export const PREP_QA_MAX = 12

export interface PrepPlan {
  hotwords: string[]
  qa: Array<{ question: string; answer: string }>
}

/**
 * 解析模型返回的 JSON。
 *
 * 模型经常带 ```json 围栏或前后解释文字，所以取第一个 { 到最后一个 } 之间的内容；
 * 解析失败必须抛可读错误，不能静默返回空结构——否则用户点了按钮看起来「什么都没发生」。
 */
export function parsePrepPlan(raw: string): PrepPlan {
  const cleaned = String(raw ?? '')
    .replace(/```(?:json)?/gi, '')
    .trim()
  const start = cleaned.indexOf('{')
  const end = cleaned.lastIndexOf('}')
  if (start < 0 || end <= start) throw new Error('模型没有返回可解析的 JSON')

  let parsed: unknown
  try {
    parsed = JSON.parse(cleaned.slice(start, end + 1))
  } catch {
    throw new Error('模型返回的 JSON 解析失败')
  }

  const obj = parsed as { hotwords?: unknown; qa?: unknown }
  const hotwords = Array.isArray(obj.hotwords)
    ? obj.hotwords
        .map((word) => String(word ?? '').trim())
        .filter(Boolean)
        .slice(0, PREP_HOTWORD_MAX)
    : []
  const qa = Array.isArray(obj.qa)
    ? obj.qa
        .map((item) => {
          const record = item as { question?: unknown; answer?: unknown }
          return {
            question: String(record?.question ?? '').trim(),
            answer: String(record?.answer ?? '').trim()
          }
        })
        .filter((item) => item.question && item.answer)
        .slice(0, PREP_QA_MAX)
    : []

  if (hotwords.length === 0 && qa.length === 0) throw new Error('模型没有给出热词或押题')
  return { hotwords, qa }
}

/** 把生成的热词并入现有热词文本：去重（大小写不敏感）、保留注释、按 token 上限截断 */
export function mergeHotwordLines(existing: string, generated: string[], limit?: number): string {
  const seen = new Set(parseHotwords(existing).map((word) => word.toLowerCase()))
  const extra: string[] = []
  for (const raw of generated) {
    const word = String(raw ?? '').trim()
    const key = word.toLowerCase()
    if (!key || seen.has(key)) continue
    seen.add(key)
    extra.push(word)
  }
  const merged = [String(existing ?? '').trim(), ...extra].filter(Boolean).join('\n')
  return trimHotwordsToBudget(merged, limit)
}
