/**
 * 动态追问的返回解析。
 *
 * 模型可能返回：散文、JSON 里套 markdown、缺 category、问句过长。
 * 这里只做一件事——把「能用的一句追问」挑出来，其余一律判死，
 * 让上层重试或如实报错，而不是把半截文本塞进题库。
 */
export interface MockFollowup {
  question: string
  category: string
}

/** 追问的合理长度：太短是「嗯？」，太长是又出了一道新题 */
const MIN_CHARS = 6
const MAX_CHARS = 120
const FALLBACK_CATEGORY = '追问'
const MAX_CATEGORY_CHARS = 8

export function normalizeMockFollowup(payload: unknown): MockFollowup | null {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null
  const record = payload as Record<string, unknown>
  if (typeof record.question !== 'string') return null
  // 换行压成空格：追问是一句话，界面上不该出现断行
  const question = record.question.replace(/\s+/g, ' ').trim()
  if (question.length < MIN_CHARS || question.length > MAX_CHARS) return null
  const rawCategory = typeof record.category === 'string' ? record.category.trim() : ''
  const category = rawCategory ? rawCategory.slice(0, MAX_CATEGORY_CHARS) : FALLBACK_CATEGORY
  return { question, category }
}