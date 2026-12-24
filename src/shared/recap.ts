import type { InterviewSession } from './types'

export interface RecapResult {
  originallyAsked: string
  youJustSaid: string
  remainingPoints: string
  generatedAt: number
}

export const RECAP_WINDOW_MS = 5 * 60 * 1000

/**
 * B2-5：抽取最近 3–5 分钟的面试官转写与 candidateTranscripts 候选人自述，
 * 供走神 Recap 轻量 Prompt 生成 3 行前情回顾。
 */
export function collectRecentRecapContext(
  session: InterviewSession | null | undefined,
  now = Date.now(),
  windowMs = RECAP_WINDOW_MS
): string {
  if (!session) return ''
  const cutoff = now - windowMs

  const recentTurns = [...session.turns]
    .filter((t) => t.createdAt >= cutoff)
    .sort((a, b) => a.createdAt - b.createdAt)
  const effectiveTurns =
    recentTurns.length > 0 ? recentTurns : [...session.turns].sort((a, b) => a.createdAt - b.createdAt).slice(-2)

  const recentCandidate = (session.candidateTranscripts ?? [])
    .filter((c) => c.at >= cutoff)
    .slice(-8)

  const lines: string[] = []
  if (effectiveTurns.length > 0) {
    lines.push('【最近面试官提问与记录】')
    for (const t of effectiveTurns.slice(-3)) {
      lines.push(`- 面试官问：${t.question.slice(0, 120)}`)
      const spoken = (t.actualSpokenAnswer || t.answer || '').trim()
      if (spoken) lines.push(`  回答/参考：${spoken.slice(0, 180)}`)
    }
  }

  if (recentCandidate.length > 0) {
    lines.push('【候选人最近自述片段】')
    for (const c of recentCandidate) {
      lines.push(`- ${c.text.slice(0, 120)}`)
    }
  }

  return lines.join('\n').trim()
}

/**
 * 解析模型返回的 3 行 Recap 文本为结构化字段，容错兜底避免前端显示空白。
 */
export function parseRecapThreeLines(raw: string, now = Date.now()): RecapResult {
  const lines = String(raw ?? '')
    .split(/\r?\n/)
    .map((l) => l.replace(/^[-*•\d.)\s]+/, '').trim())
    .filter(Boolean)

  let originallyAsked = ''
  let youJustSaid = ''
  let remainingPoints = ''

  for (const line of lines) {
    if (!originallyAsked && /(最初问|他问|问题|原题)/.test(line)) {
      originallyAsked = line.replace(/^[^：:]+[：:]\s*/, '').trim()
    } else if (!youJustSaid && /(刚才说到|你说到|已讲|已答)/.test(line)) {
      youJustSaid = line.replace(/^[^：:]+[：:]\s*/, '').trim()
    } else if (!remainingPoints && /(还没答|未答|待补|缺口|补充)/.test(line)) {
      remainingPoints = line.replace(/^[^：:]+[：:]\s*/, '').trim()
    }
  }

  return {
    originallyAsked: originallyAsked || lines[0] || '暂无最近提问记录',
    youJustSaid: youJustSaid || lines[1] || '暂无候选人自述记录',
    remainingPoints: remainingPoints || lines[2] || '可补充具体量化指标或落地结果',
    generatedAt: now
  }
}
