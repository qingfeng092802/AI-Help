import { isFollowUpQuestion } from './kbMatch'

/** 质疑/压力面时的字数上限 */
export const CHALLENGE_CHAR_BUDGET = 140

/**
 * 当前问题是第几层连续追问。
 *
 * 只数「历史末尾连续的追问链」：上一题是追问、上上题也是追问…… 直到遇到一个新话题。
 * 新话题或首轮返回 0。
 */
export function computeFollowupDepth(previousQuestions: string[], current: string): number {
  if (previousQuestions.length === 0) return 0
  if (!isFollowUpQuestion(current)) return 0
  let depth = 1
  for (let i = previousQuestions.length - 1; i > 0; i -= 1) {
    if (isFollowUpQuestion(previousQuestions[i])) depth += 1
    else break
  }
  return depth
}

/** 质疑/压力信号：宁可少判，判错就把预算压得过短 */
const CHALLENGE = /(不对吧|不是这样|你确定|重新说|再想想|这个不对|你说错了|没听懂|听错了吧|别绕|说重点|站不住|说不通)/

/**
 * 转述语境里的「没听懂 / 说不通」是产品反馈，不是面试官质疑。
 *
 * 2026-10-31 实测：Q5「学员反馈"没听懂 / 跑不通"，你会怎么迭代这个案例？」
 * 命中 CHALLENGE 的「没听懂」，把 design 的 400 字预算压到 140，
 * 模型每次都在 137-145 字收尾，只来得及写一两个分点。
 */
const REPORTED_FEEDBACK_CONTEXT = /(学员|用户|客户|观众|听众|读者|反馈|问卷|评论|访谈)/
const REPORTED_FEEDBACK_PHRASE = /(没听懂|说不通|听错了吧|你说错了)/
const QUOTED_CHALLENGE = /[“"「'](?:没听懂|说不通|听错了吧|你说错了)[”"」']/

export function detectChallengeSignal(question: string): boolean {
  const text = String(question ?? '')
  if (!CHALLENGE.test(text)) return false
  if (REPORTED_FEEDBACK_CONTEXT.test(text) && REPORTED_FEEDBACK_PHRASE.test(text)) return false
  if (QUOTED_CHALLENGE.test(text)) return false
  return true
}

/**
 * 追问越深，预算越短：首轮 100%，二次 50%，三次及以后 30%（封顶由基准决定）。
 * 质疑面固定约 140 字；任何情况下不超过原题型预算，也不低于 40 字。
 */
export function decayedCharBudget(base: number, depth: number, challenged: boolean): number {
  if (challenged) return Math.min(base, CHALLENGE_CHAR_BUDGET)
  if (depth <= 0) return base
  const multiplier = depth === 1 ? 0.5 : 0.3
  return Math.min(base, Math.max(40, Math.round(base * multiplier)))
}
