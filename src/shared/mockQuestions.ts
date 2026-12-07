/**
 * 自定义题目解析（结构化题库的轻量形态）。
 *
 * 用户在模拟面试里粘贴自己的题库时，格式五花八门：
 * 「1. 题目」「- 题目」「• 题目」、空行、重复题。这里统一成干净列表。
 *
 * 上限 20 道：再多就不是「一场面试」了，模型与界面都撑不住。
 */
export const MAX_CUSTOM_MOCK_QUESTIONS = 20

const LIST_PREFIX = /^\s*(?:[-*•·]|\d+\s*[.)、:：]|[一二三四五六七八九十]+[、.)])\s*/

export function parseCustomQuestions(text: string): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const cleaned = line.replace(LIST_PREFIX, '').trim()
    if (!cleaned) continue
    if (seen.has(cleaned)) continue
    seen.add(cleaned)
    out.push(cleaned)
    if (out.length >= MAX_CUSTOM_MOCK_QUESTIONS) break
  }
  return out
}