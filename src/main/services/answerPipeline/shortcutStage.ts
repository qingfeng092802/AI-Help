import { countAnswerChars } from '../../../shared/promptTypes'
import { isVerbatimEntry } from '../../../shared/kbMatch'
import { buildRescueAnswer, matchRescueCard } from '../../../shared/rescueCards'
import type { InterviewSession, KnowledgeEntry } from '../../../shared/types'

export interface ShortcutTurnPatch {
  [key: string]: unknown
  kbMatched?: boolean
  cuePoints?: string[]
  shadowCorrection?: { original: string; corrected: string } | null
}

export interface ShortcutDeps {
  beginAskRequest: () => AbortSignal
  endAskRequest: (signal: AbortSignal) => void
  broadcast: (channel: string, payload?: unknown) => void
  log: (line: string) => void
  rememberAnswerForSpeaker: (question: string, answer: string) => void
  addTurn: (
    sessionId: string,
    input: { question: string; answer: string; speakerLabel: 'interviewer' }
  ) => { id: string } | null | undefined
  updateTurn: (sessionId: string, turnId: string, patch: ShortcutTurnPatch) => unknown
}

export type ShortcutResult =
  | { handled: false }
  | { handled: true; response: { ok: true; skipped: true; reason: 'aborted' } }
  | { handled: true; response: { ok: true; text: string; turnId?: string } }

function emitAndPersistShortcut(params: {
  requestId: string
  sessionId: string
  question: string
  text: string
  saveTurn: boolean
  session: InterviewSession | undefined
  patch: ShortcutTurnPatch
  deps: ShortcutDeps
}): ShortcutResult {
  const { requestId, sessionId, question, text, saveTurn, session, patch, deps } = params
  const signal = deps.beginAskRequest()
  try {
    // 速答卡/逐字稿同样是「答案上屏」，先让提示板进入阅读锁定态；直推全文避免分片拖延
    deps.broadcast('ai:firstToken', { requestId })
    if (!signal.aborted && text) {
      deps.broadcast('ai:token', { requestId, token: text })
    }
    if (signal.aborted) {
      return { handled: true, response: { ok: true, skipped: true, reason: 'aborted' } }
    }

    let turnId: string | undefined
    if (saveTurn && session && !session.endedAt) {
      const saved = deps.addTurn(sessionId, {
        question,
        answer: text,
        speakerLabel: 'interviewer'
      })
      turnId = saved?.id
      if (turnId) {
        deps.updateTurn(sessionId, turnId, patch)
      }
    }
    deps.broadcast('ai:done', { requestId, text, turnId })
    deps.rememberAnswerForSpeaker(question, text)
    return { handled: true, response: { ok: true, text, turnId } }
  } finally {
    deps.endAskRequest(signal)
  }
}

/** 高频必考速答卡短路：命中即直出，不标 kbMatched（避免混淆复盘与一键入库）。 */
export function tryRescueCardShortcut(params: {
  skipShortcuts: boolean
  normalizedText: string
  requestId: string
  sessionId: string
  question: string
  saveTurn: boolean
  session: InterviewSession | undefined
  deps: ShortcutDeps
}): ShortcutResult {
  if (params.skipShortcuts) return { handled: false }
  const rescueCard = matchRescueCard(params.normalizedText)
  if (!rescueCard) return { handled: false }

  const text = buildRescueAnswer(rescueCard)
  params.deps.log(`[rescue_card] id=${rescueCard.id} chars=${countAnswerChars(text)}`)
  return emitAndPersistShortcut({
    requestId: params.requestId,
    sessionId: params.sessionId,
    question: params.question,
    text,
    saveTurn: params.saveTurn,
    session: params.session,
    patch: { cuePoints: [...rescueCard.cues] },
    deps: params.deps
  })
}

/** 知识库逐字稿短路：命中标了 `verbatim` 的条目时绕开模型原样输出。 */
export function tryVerbatimShortcut(params: {
  skipShortcuts: boolean
  matchedEntry: KnowledgeEntry | null
  requestId: string
  sessionId: string
  question: string
  saveTurn: boolean
  session: InterviewSession | undefined
  shadowCorrection: { original: string; corrected: string } | null
  deps: ShortcutDeps
}): ShortcutResult {
  if (params.skipShortcuts || !isVerbatimEntry(params.matchedEntry)) {
    return { handled: false }
  }
  const entry = params.matchedEntry!
  const text = String(entry.content).trim()
  params.deps.log(`[kb_verbatim] entry=${entry.title} chars=${countAnswerChars(text)}`)
  return emitAndPersistShortcut({
    requestId: params.requestId,
    sessionId: params.sessionId,
    question: params.question,
    text,
    saveTurn: params.saveTurn,
    session: params.session,
    patch: {
      kbMatched: true,
      shadowCorrection: params.shadowCorrection
    },
    deps: params.deps
  })
}
