import type { InterviewSession } from './types'

export const PRIOR_MEMORY_MIN_TARGET = 800
export const PRIOR_MEMORY_MAX_CHARS = 1500

const FACTUAL_QUESTION_PATTERN =
  /(薪资|期望|离职|到岗|入职|offer|城市|base|项目|指标|qps|p99|延迟|成本|规模|团队|职责|架构|数据|上线|收益|难点|成绩|量化)/i

function clip(text: string, maxLen: number): string {
  const cleaned = String(text ?? '').replace(/\s+/g, ' ').trim()
  if (cleaned.length <= maxLen) return cleaned
  return `${cleaned.slice(0, Math.max(0, maxLen - 1))}…`
}

/**
 * 从同 Goal（或同公司）的前序轮次中提取跨轮记忆摘要（压缩至 <= 1500 字）：
 * - 已回答的事实类 Q&A（优先 actualSpokenAnswer，其次 answer）
 * - 复盘短板（improvementsText）
 *
 * 严格约束：该块仅拼入 ai:ask 的 user message 尾部 `<prior_rounds_memory>...</prior_rounds_memory>`，
 * 严禁写入静态 System Prompt 或修改静态 context 前缀，确保 PREFIX_SHA256 缓存命中率不变。
 */
export function buildPriorRoundsMemory(
  allSessions: InterviewSession[],
  currentSession: InterviewSession | null | undefined,
  maxRounds = 2
): string {
  if (!currentSession) return ''
  const limit = Math.max(0, Math.min(5, Math.floor(maxRounds)))
  if (limit === 0) return ''

  const goalId = currentSession.goalId?.trim()
  const company = currentSession.company?.trim().toLowerCase()
  if (!goalId && !company) return ''

  const priorSessions = allSessions
    .filter((s) => {
      if (s.id === currentSession.id) return false
      if (s.startedAt > currentSession.startedAt) return false
      if (goalId && s.goalId === goalId) return true
      if (!goalId && company && s.company?.trim().toLowerCase() === company) return true
      return false
    })
    .sort((a, b) => b.startedAt - a.startedAt)
    .slice(0, limit)
    .reverse()

  if (priorSessions.length === 0) return ''

  const sections: string[] = []
  let totalChars = 0

  for (const session of priorSessions) {
    const header = `【前序轮次：${session.roundLabel || session.title || session.role}】`
    const lines: string[] = [header]

    const answeredTurns = [...session.turns]
      .filter((t) => (t.actualSpokenAnswer || t.answer || '').trim().length > 0)
      .sort((a, b) => a.createdAt - b.createdAt)

    const factualTurns = answeredTurns.filter(
      (t) =>
        FACTUAL_QUESTION_PATTERN.test(t.question) ||
        /\d+(%|ms|s|万|亿|k|qps|tps)/i.test(t.actualSpokenAnswer || t.answer)
    )
    const picked = (factualTurns.length > 0 ? factualTurns : answeredTurns).slice(-5)

    for (const turn of picked) {
      const spoken = (turn.actualSpokenAnswer || turn.answer || '').trim()
      lines.push(`- Q: ${clip(turn.question, 60)} | 已答口径: ${clip(spoken, 150)}`)
    }

    if (session.improvementsText?.trim()) {
      lines.push(`- 复盘短板提醒：${clip(session.improvementsText, 200)}`)
    }

    if (lines.length <= 1) continue
    const block = lines.join('\n')
    if (totalChars + block.length > PRIOR_MEMORY_MAX_CHARS) {
      const remaining = PRIOR_MEMORY_MAX_CHARS - totalChars
      if (remaining > 80) {
        sections.push(clip(block, remaining))
      }
      break
    }
    sections.push(block)
    totalChars += block.length + 2
  }

  if (sections.length === 0) return ''
  return `<prior_rounds_memory>\n以下为同一岗位前序轮次中候选人已陈述过的事实口径与复盘提醒，请保持数字与口径一致，勿前后矛盾：\n${sections.join('\n\n')}\n</prior_rounds_memory>`
}
