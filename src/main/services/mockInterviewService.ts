import {
  averageAnsweredScore,
  DEFAULT_MOCK_COUNT,
  DEFAULT_MOCK_DIFFICULTY,
  MOCK_QUESTION_COUNTS,
  normalizeEvaluation,
  normalizeQuestions,
  normalizeSummary,
  parseJsonLoose,
  type MockDifficulty,
  type MockSummary
} from '../../shared/mock'
import {
  INTERVIEWER_STYLE_PROMPTS,
  ROUND_FOCUS_PROMPTS,
  type InterviewerStyle,
  type RoundFocus
} from '../../shared/mockAnalytics'
import { normalizeMockFollowup } from '../../shared/mockFollowup'
import { MAX_CUSTOM_MOCK_QUESTIONS } from '../../shared/mockQuestions'
import { countAnswerChars } from '../../shared/promptTypes'
import { callAIModel } from '../ai'
import {
  buildMockFeedbackSystemPrompt,
  buildMockFollowupSystemPrompt,
  buildMockQuestionSystemPrompt,
  buildMockSummarySystemPrompt,
  DEFAULT_KB_LIMITS,
  knowledgeBaseTextWithStats
} from '../ai/prompts'
import { services, writeDiagLog } from '../container'
import { currentAPIConfig, resolvedAsrLanguage } from './configBuilder'

export interface MockStartInput {
  role?: string
  context?: string
  activeKBIds?: string[]
  count?: number
  difficulty?: MockDifficulty
  customQuestions?: string[]
  interviewerStyle?: InterviewerStyle
  roundFocus?: RoundFocus
}

export interface MockEvaluateInput {
  sessionId?: string
  turnId?: string
  answer?: string
}

function mockOutputLanguage(): string {
  return resolvedAsrLanguage(services.settings)
}

function buildMockMaterial(input: {
  role: string
  context: string
  activeKBIds: string[]
  interviewerStyle?: InterviewerStyle
  roundFocus?: RoundFocus
}): string {
  const parts: string[] = []
  if (input.role) parts.push(`目标岗位：${input.role}`)
  if (input.interviewerStyle && INTERVIEWER_STYLE_PROMPTS[input.interviewerStyle]) {
    parts.push(INTERVIEWER_STYLE_PROMPTS[input.interviewerStyle])
  }
  if (input.roundFocus && ROUND_FOCUS_PROMPTS[input.roundFocus]) {
    parts.push(ROUND_FOCUS_PROMPTS[input.roundFocus])
  }
  if (input.context) parts.push(input.context)

  const stats = knowledgeBaseTextWithStats(
    services.database.listKnowledgeBases(),
    input.activeKBIds,
    DEFAULT_KB_LIMITS
  )
  if (stats.text) {
    parts.push(`候选人准备过的知识库内容（至少有一题要问到这里面）：\n${stats.text}`)
  }
  if (stats.usedEntries < stats.totalEntries || stats.cutChars > 0) {
    writeDiagLog(
      `[mock_kb_truncated] entries=${stats.usedEntries}/${stats.totalEntries} cut=${stats.cutChars}`
    )
  }
  return parts.join('\n\n')
}

function endActiveMockSessions(): void {
  for (const session of services.database.listSessions()) {
    if (session.kind !== 'mock' || session.endedAt) continue
    services.database.updateSession(session.id, { endedAt: Date.now() })
  }
}

export async function startMockInterview(payload: MockStartInput) {
  const input = payload ?? {}
  const role = String(input.role ?? '').trim()
  if (!role) throw new Error('请先填写目标岗位——出题需要知道面的是什么岗')

  const requested = Number(input.count)
  const count = (MOCK_QUESTION_COUNTS as readonly number[]).includes(requested)
    ? requested
    : DEFAULT_MOCK_COUNT
  const difficulty: MockDifficulty =
    input.difficulty === 'easy' || input.difficulty === 'hard'
      ? input.difficulty
      : DEFAULT_MOCK_DIFFICULTY

  const context = String(input.context ?? '').trim()
  const activeKBIds = Array.isArray(input.activeKBIds)
    ? input.activeKBIds.filter((id): id is string => typeof id === 'string')
    : []

  const startedAt = Date.now()
  const customQuestions = Array.isArray(input.customQuestions)
    ? input.customQuestions
        .map((item) => String(item ?? '').trim())
        .filter(Boolean)
        .slice(0, MAX_CUSTOM_MOCK_QUESTIONS)
    : []

  let questions: ReturnType<typeof normalizeQuestions>
  if (customQuestions.length > 0) {
    questions = customQuestions.map((question) => ({ question, category: '自定义' }))
    writeDiagLog(`[mock_start] custom questions=${questions.length}`)
  } else {
    const raw = await callAIModel(
      currentAPIConfig(services),
      buildMockQuestionSystemPrompt(mockOutputLanguage(), count, difficulty),
      buildMockMaterial({
        role,
        context,
        activeKBIds,
        interviewerStyle: input.interviewerStyle,
        roundFocus: input.roundFocus
      }),
      2000
    )
    questions = normalizeQuestions(parseJsonLoose(raw), count)

    if (questions.length === 0) {
      writeDiagLog(`[mock_questions_failed] chars=${raw.length}`)
      throw new Error(
        '没能生成题目（模型返回的内容不是题目列表）。请再试一次；' +
          '如果反复失败，把目标岗位和岗位描述写得更具体一些。'
      )
    }
  }

  endActiveMockSessions()

  const session = services.database.createSession({
    title: `模拟面试 · ${role} · ${new Date(startedAt).toLocaleString('zh-CN', {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit'
    })}`,
    role,
    context,
    activeKBIds,
    kind: 'mock'
  })

  for (const item of questions) {
    services.database.addTurn(session.id, {
      question: item.question,
      answer: '',
      speakerLabel: 'interviewer',
      category: item.category
    })
  }

  writeDiagLog(
    `[mock_start] difficulty=${difficulty} asked=${questions.length} requested=${count}` +
      ` custom=${customQuestions.length}`
  )
  return session
}

export async function evaluateMockAnswer(payload: MockEvaluateInput) {
  const sessionId = String(payload?.sessionId ?? '')
  const turnId = String(payload?.turnId ?? '')
  const answer = String(payload?.answer ?? '').trim()

  const session = services.database.listSessions().find((item) => item.id === sessionId)
  const turn = session?.turns.find((item) => item.id === turnId)
  if (!session || !turn) throw new Error('找不到这道题，这场模拟面试可能已被删除')
  if (!answer) throw new Error('先写点内容再提交，空答案没法评分')

  const previousScore = turn.score > 0 ? turn.score : turn.previousScore
  services.database.updateTurn(sessionId, turnId, {
    answer,
    score: 0,
    ...(previousScore !== undefined ? { previousScore } : {}),
    feedback: '',
    suggestedAnswer: '',
    dimensions: null
  })

  const material = [
    session.role && `目标岗位：${session.role}`,
    session.context,
    `问题：${turn.question}`,
    `候选人的回答：\n${answer}`
  ]
    .filter(Boolean)
    .join('\n\n')

  const startedAt = Date.now()
  let evaluation: ReturnType<typeof normalizeEvaluation> = null
  let failure = ''

  try {
    const raw = await callAIModel(
      currentAPIConfig(services),
      buildMockFeedbackSystemPrompt(mockOutputLanguage()),
      material,
      1800,
      undefined,
      0
    )
    evaluation = normalizeEvaluation(parseJsonLoose(raw))
    if (!evaluation) {
      writeDiagLog(`[mock_evaluate_failed] unparsable chars=${raw.length}`)
      failure = '模型没有按格式返回评分。答案已经保存，可以点「重新评分」再试一次。'
    }
  } catch (error) {
    failure = error instanceof Error ? error.message : '评分失败'
    writeDiagLog(`[mock_evaluate_failed] ${failure}`)
  }

  if (!evaluation) {
    return { ok: false, error: failure, savedAnswer: true }
  }

  const updated = services.database.updateTurn(sessionId, turnId, {
    score: evaluation.score,
    ...(previousScore !== undefined ? { previousScore } : {}),
    feedback: evaluation.feedback,
    suggestedAnswer: evaluation.suggestedAnswer,
    dimensions: evaluation.dimensions
  })

  writeDiagLog(
    `[mock_evaluate] score=${evaluation.score} prev=${previousScore ?? 'none'} chars=${countAnswerChars(answer)}` +
      ` dims=${evaluation.dimensions ? 'yes' : 'no'} ms=${Date.now() - startedAt}`
  )
  return { ok: true, evaluation, turn: updated }
}

export async function generateMockFollowup(payload: { sessionId?: string; turnId?: string }) {
  const sessionId = String(payload?.sessionId ?? '')
  const turnId = String(payload?.turnId ?? '')
  const session = services.database.listSessions().find((item) => item.id === sessionId)
  const turn = session?.turns.find((item) => item.id === turnId)
  if (!session || !turn) throw new Error('找不到这道题，这场模拟面试可能已被删除')
  const answer = turn.answer.trim()
  if (!answer) throw new Error('先回答这道题，再让面试官追问')

  const priorTurns = [...session.turns]
    .filter((item) => item.id !== turn.id && item.createdAt <= turn.createdAt)
    .sort((a, b) => a.createdAt - b.createdAt)
    .slice(-3)
  const priorHistoryBlock =
    priorTurns.length > 0
      ? `本场前序问答记录（避免重复追问已讲过的点）：\n${priorTurns
          .map(
            (item, idx) =>
              `${idx + 1}. 问：${item.question}\n   答：${(item.answer || '（未作答）').slice(0, 240)}`
          )
          .join('\n')}`
      : ''

  const material = [
    session.role && `目标岗位：${session.role}`,
    session.context?.trim() && `候选人背景与岗位上下文：\n${session.context.trim().slice(0, 1800)}`,
    priorHistoryBlock,
    `当前面试官问的问题：${turn.question}`,
    `候选人的回答：\n${answer}`
  ]
    .filter(Boolean)
    .join('\n\n')

  const raw = await callAIModel(
    currentAPIConfig(services),
    buildMockFollowupSystemPrompt(mockOutputLanguage()),
    material,
    400
  )
  const followup = normalizeMockFollowup(parseJsonLoose(raw))
  if (!followup) {
    writeDiagLog(`[mock_followup_failed] unparsable chars=${raw.length}`)
    throw new Error('没生成出可用的追问，请再点一次')
  }

  const created = services.database.addTurn(session.id, {
    question: followup.question,
    answer: '',
    speakerLabel: 'interviewer',
    category: followup.category
  })
  writeDiagLog(`[mock_followup] chars=${followup.question.length} category=${followup.category}`)
  return { ok: true, turn: created }
}

export async function generateMockSummary(sessionId: string) {
  const session = services.database
    .listSessions()
    .find((item) => item.id === String(sessionId ?? ''))
  if (!session) throw new Error('找不到这场模拟面试')

  const turns = [...session.turns].sort((a, b) => a.createdAt - b.createdAt)
  const answered = turns.filter((turn) => turn.answer.trim().length > 0)
  if (answered.length === 0) throw new Error('还没有任何作答，先答一题再生成总评')

  const fallbackScore = averageAnsweredScore(turns)
  const transcript = turns
    .map((turn, index) => {
      const lines = [`第 ${index + 1} 题（${turn.category || '面试题'}）：${turn.question}`]
      lines.push(turn.answer.trim() ? `回答：${turn.answer.trim()}` : '（未作答）')
      if (turn.score > 0) lines.push(`得分：${turn.score}`)
      if (turn.feedback.trim()) lines.push(`点评：${turn.feedback.trim()}`)
      return lines.join('\n')
    })
    .join('\n\n')

  const material = [
    session.role && `目标岗位：${session.role}`,
    session.context,
    `面试记录：\n${transcript}`
  ]
    .filter(Boolean)
    .join('\n\n')

  let summary: MockSummary | null = null
  try {
    const raw = await callAIModel(
      currentAPIConfig(services),
      buildMockSummarySystemPrompt(mockOutputLanguage()),
      material,
      1600
    )
    summary = normalizeSummary(parseJsonLoose(raw), fallbackScore)
    if (!summary) writeDiagLog(`[mock_summary_failed] unparsable chars=${raw.length}`)
  } catch (error) {
    writeDiagLog(
      `[mock_summary_failed] ${error instanceof Error ? error.message : String(error)}`
    )
  }

  const final: MockSummary = summary ?? {
    overallScore: fallbackScore,
    summary: '',
    strengths: [],
    improvements: []
  }

  const updated = services.database.updateSession(session.id, {
    overallScore: final.overallScore,
    summaryFeedback: final.summary,
    strengthsText: final.strengths.join('\n'),
    improvementsText: final.improvements.join('\n'),
    endedAt: session.endedAt ?? Date.now()
  })

  writeDiagLog(
    `[mock_summary] score=${final.overallScore} degraded=${summary ? 'no' : 'yes'}` +
      ` answered=${answered.length}/${turns.length}`
  )
  return { ok: true, summary: final, session: updated, degraded: !summary }
}
