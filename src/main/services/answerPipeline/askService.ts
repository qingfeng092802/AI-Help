import { isHrSmallTalk } from '../../../shared/intentRouter'
import { buildMatchQuery, findKbMatch } from '../../../shared/kbMatch'
import { buildPriorRoundsMemory } from '../../../shared/priorMemory'
import { STAR_STORY_KB_ID } from '../../../shared/storyBank'
import { detectShadowCorrection } from '../../../shared/phonemeCorrector'
import {
  countAnswerChars,
  detectRoleLens,
  findOverusedFillers,
  isContinuationQuestion,
  resolveQuestionType
} from '../../../shared/promptTypes'
import { normalizeInterviewQuery } from '../../../shared/queryNormalizer'
import { createRetryBudget, MAX_TOTAL_RETRIES, type RetryReason } from '../../../shared/retryBudget'
import type { APIConfig, InterviewSession, KnowledgeBase } from '../../../shared/types'
import {
  classifyUtterance,
  detectDuplicateQuestion,
  DUPLICATE_THRESHOLD,
  isShortFollowUpOrPrompt
} from '../../../shared/utterances'
import { streamResponse, type buildCandidateVoiceContext } from '../../ai'
import type { KbTruncationInfo } from '../../ai/prompts'
import { prepareAskContext } from './contextStage'
import { runAnswerPostProcess } from './postProcessStage'
import { runClarificationRetry, runContinuationRetry } from './retryOrchestrator'
import { tryRescueCardShortcut, tryVerbatimShortcut } from './shortcutStage'
import { AnswerPipelineFSM } from './stateMachine'

export interface AskRequestPayload {
  requestId: string
  sessionId: string
  question: string
  saveTurn?: boolean
  charBudget?: number
  skipShortcuts?: boolean
}

export type AskServiceResult =
  | { ok: true; skipped: true; reason: string }
  | { ok: true; text: string; turnId?: string }
  | { ok: false; aborted: true }
  | { ok: false; error: string }

export interface AskBatcher {
  push: (token: string) => void
  flush: () => void
  cancel: () => void
}

export interface AskServiceDeps {
  listSessions: () => InterviewSession[]
  listKnowledgeBases: () => KnowledgeBase[]
  addTurn: (
    sessionId: string,
    input: { question: string; answer: string; speakerLabel: 'interviewer' }
  ) => { id: string } | null | undefined
  updateTurn: (sessionId: string, turnId: string, patch: Record<string, unknown>) => unknown
  buildSessionContext: (sessionId: string) => string
  getSettings: () => {
    language: string
    asrLanguage: string
    enableBM25: boolean
    kbRetrievalEnabled: boolean
    answerOnlyMode: boolean
  }
  getCandidateVoiceEntries: () => Parameters<typeof buildCandidateVoiceContext>[0]
  getApiConfig: () => APIConfig
  getFallbackConfigs?: () => APIConfig[]
  getFirstTokenTimeoutMs?: () => number
  getTemperature: () => number | undefined
  stream: typeof streamResponse
  broadcast: (channel: string, payload?: unknown) => void
  onKbTruncated: (info: KbTruncationInfo) => void
  log: (line: string) => void
  beginAskRequest: () => AbortSignal
  endAskRequest: (signal: AbortSignal) => void
  rememberAnswerForSpeaker: (question: string, answer: string) => void
  createBatcher: (requestId: string) => AskBatcher
  now?: () => number
  clarificationRetryFn?: typeof runClarificationRetry
  continuationRetryFn?: typeof runContinuationRetry
  postProcessFn?: typeof runAnswerPostProcess
}

/** 完整问答编排服务（可脱离 Electron 在 Vitest 中端到端单测）。 */
export async function runAskPipeline(
  payload: AskRequestPayload,
  deps: AskServiceDeps
): Promise<AskServiceResult> {
  const {
    requestId,
    sessionId,
    question,
    saveTurn = true,
    charBudget: budgetCap,
    skipShortcuts = false
  } = payload
  const now = deps.now ?? Date.now
  const askStartedAt = now()

  const verdict = classifyUtterance(question)
  if (verdict.action === 'drop') {
    return { ok: true, skipped: true, reason: verdict.reason }
  }

  const allSessions = deps.listSessions()
  const session = allSessions.find((item) => item.id === sessionId)
  const recentTurns = [...(session?.turns ?? [])].sort((a, b) => a.createdAt - b.createdAt)

  const lastTurnAt = recentTurns.at(-1)?.createdAt ?? 0
  if (lastTurnAt > 0 && isShortFollowUpOrPrompt(question, lastTurnAt)) {
    deps.log(`[short_followup] 主进程兜底拦截：「${question}」`)
    return { ok: true, skipped: true, reason: 'short-followup' }
  }

  const normalizedQuery = normalizeInterviewQuery(question)
  const askedQuestion = normalizedQuery.promptText
  if (normalizedQuery.hotwordHits.length || normalizedQuery.strippedLead) {
    deps.log(
      `[normalize] raw="${question}" -> "${askedQuestion}"` +
        (normalizedQuery.hotwordHits.length
          ? ` hotwords=${normalizedQuery.hotwordHits.map((hit) => `${hit.from}->${hit.to}`).join(',')}`
          : '') +
        (normalizedQuery.strippedLead ? ` lead="${normalizedQuery.strippedLead}"` : '')
    )
  }

  const shortcutDeps = {
    beginAskRequest: deps.beginAskRequest,
    endAskRequest: deps.endAskRequest,
    broadcast: deps.broadcast,
    log: deps.log,
    rememberAnswerForSpeaker: deps.rememberAnswerForSpeaker,
    addTurn: deps.addTurn,
    updateTurn: deps.updateTurn
  }

  const rescueResult = tryRescueCardShortcut({
    skipShortcuts,
    normalizedText: normalizedQuery.normalized,
    requestId,
    sessionId,
    question,
    saveTurn,
    session,
    deps: shortcutDeps
  })
  if (rescueResult.handled) return rescueResult.response

  const recentCandidates = recentTurns.slice(-3).reverse()
  const duplicateVerdict = detectDuplicateQuestion(
    askedQuestion,
    recentTurns.map((turn) => turn.question)
  )
  const repeated = duplicateVerdict.duplicate
    ? recentCandidates.find((turn) => turn.question === duplicateVerdict.matched)
    : undefined

  deps.log(
    `[classifier] decision=${duplicateVerdict.duplicate ? 'duplicate' : 'new'}` +
      ` reason=${duplicateVerdict.reason} best=${duplicateVerdict.score.toFixed(3)}` +
      ` threshold=${DUPLICATE_THRESHOLD}` +
      ` current=${JSON.stringify(askedQuestion)}` +
      ` previous=${JSON.stringify(recentTurns.at(-1)?.question ?? '')}` +
      ` bestMatched=${JSON.stringify(duplicateVerdict.matched)}`
  )

  const previousQuestion = recentTurns.at(-1)?.question ?? ''
  const anchorQuestion =
    [...recentTurns].reverse().find((turn) => !isContinuationQuestion(turn.question))?.question ??
    previousQuestion

  const {
    type: questionType,
    repeatAsIncrement,
    continuation
  } = resolveQuestionType({
    text: askedQuestion,
    isRepeat: Boolean(repeated),
    hasScreenshot: false,
    previousText: anchorQuestion
  })
  deps.log(
    `[classifier] type=${questionType} repeatAsIncrement=${repeatAsIncrement}` +
      ` continuation=${continuation}`
  )

  const baseActiveKBIds = session?.activeKBIds ?? []
  const matchQuery = buildMatchQuery(
    askedQuestion,
    continuation ? anchorQuestion : previousQuestion
  )
  const normalizedMatchQuery = normalizeInterviewQuery(matchQuery).normalized
  const shadowChange = detectShadowCorrection(question)
  const shadowCorrection = shadowChange
    ? { original: shadowChange.from, corrected: shadowChange.to }
    : null
  if (shadowChange) {
    deps.log(`[shadow_correction] ${shadowChange.from} -> ${shadowChange.to}`)
  }

  const sessionContext = deps.buildSessionContext(sessionId)
  const roleLens = detectRoleLens(sessionContext)
  const settings = deps.getSettings()
  const knowledgeBases = deps.listKnowledgeBases()
  const activeKBIds = knowledgeBases.some((kb) => kb.id === STAR_STORY_KB_ID) && !baseActiveKBIds.includes(STAR_STORY_KB_ID)
    ? [...baseActiveKBIds, STAR_STORY_KB_ID]
    : baseActiveKBIds

  const hrGuard = isHrSmallTalk(normalizedQuery.normalized)
  if (hrGuard) deps.log('[kb_guard] HR 闲聊题跳过知识库检索')
  const kbMatch = hrGuard
    ? null
    : findKbMatch(matchQuery, knowledgeBases, activeKBIds, {
        enableBM25: settings.enableBM25,
        role: roleLens,
        normalizedQuery: normalizedMatchQuery
      })
  if (kbMatch) {
    deps.log(
      `[kb_match] via=${kbMatch.via} src=${kbMatch.matchSource} kb=${kbMatch.kbName} entry=${kbMatch.entryTitle}` +
        ` chars=${kbMatch.entryChars}${matchQuery === askedQuestion ? '' : ' ctx=yes'}` +
        (roleLens ? ` role=${roleLens}` : '')
    )
  }

  const matchedEntry = kbMatch
    ? (knowledgeBases
        .find((kb) => kb.id === kbMatch.kbId)
        ?.entries.find((entry) => entry.id === kbMatch.entryId) ?? null)
    : null
  const verbatimResult = tryVerbatimShortcut({
    skipShortcuts,
    matchedEntry,
    requestId,
    sessionId,
    question,
    saveTurn,
    session,
    shadowCorrection,
    deps: shortcutDeps
  })
  if (verbatimResult.handled) return verbatimResult.response

  const prepared = prepareAskContext({
    sessionId,
    session,
    sessionContext,
    recentTurns,
    askedQuestion,
    matchQuery,
    previousQuestion,
    anchorQuestion,
    verdictKind: verdict.kind,
    questionType,
    repeatAsIncrement,
    continuation,
    repeated,
    kbMatch,
    knowledgeBases,
    activeKBIds,
    budgetCap,
    languageSetting: settings.language,
    asrLanguageSetting: settings.asrLanguage,
    kbRetrievalEnabled: settings.kbRetrievalEnabled,
    answerOnlyMode: settings.answerOnlyMode,
    candidateVoiceEntries: deps.getCandidateVoiceEntries(),
    onKbTruncated: deps.onKbTruncated,
    log: deps.log
  })

  // B1-3: 跨轮记忆严格拼在 user message 尾部，不动静态 System Prompt 与 PREFIX_SHA256
  if (session && session.inheritPriorMemory !== false && (session.goalId || session.company)) {
    const priorMemoryBlock = buildPriorRoundsMemory(
      allSessions,
      session,
      session.inheritRounds ?? 2
    )
    if (priorMemoryBlock) {
      prepared.userPrompt = `${prepared.userPrompt}\n\n${priorMemoryBlock}`
      deps.log(`[prior_memory] injected chars=${priorMemoryBlock.length} goal=${session.goalId || session.company}`)
    }
  }

  const config = deps.getApiConfig()
  const signal = deps.beginAskRequest()
  const retryBudget = createRetryBudget()
  const spendRetry = (reason: RetryReason): boolean => {
    if (!retryBudget.spend()) {
      deps.log(`[retry_budget] skip=${reason} used=${retryBudget.used}/${MAX_TOTAL_RETRIES}`)
      return false
    }
    return true
  }

  const fsm = new AnswerPipelineFSM(now())
  const batcher = deps.createBatcher(requestId)
  const temp = deps.getTemperature()
  const retryDeadlineAt = askStartedAt + 45_000
  let lastScreenText = ''
  const syncScreen = (text: string): void => {
    if (text === lastScreenText) return
    lastScreenText = text
    batcher.flush()
    deps.broadcast('ai:replace', { requestId, text })
  }
  const retryCtx = {
    config,
    systemPrompt: prepared.systemPrompt,
    userPrompt: prepared.userPrompt,
    answerMaxTokens: prepared.answerMaxTokens,
    temperature: temp,
    questionType,
    question,
    signal,
    deadlineAt: retryDeadlineAt,
    spendRetry,
    fsm,
    onReplace: (text: string) => {
      syncScreen(text)
    },
    log: deps.log
  }

  const clarificationRetry = deps.clarificationRetryFn ?? runClarificationRetry
  const continuationRetry = deps.continuationRetryFn ?? runContinuationRetry
  const postProcess = deps.postProcessFn ?? runAnswerPostProcess

  try {
    fsm.beginStream()
    let answer = await deps.stream(
      config,
      prepared.systemPrompt,
      prepared.userPrompt,
      prepared.answerMaxTokens,
      {
        onToken: (token) => {
          fsm.recordToken(token, now())
          batcher.push(token)
        },
        signal,
        cacheLabel: questionType,
        temperature: temp,
        fallbackConfigs: deps.getFallbackConfigs?.(),
        firstTokenTimeoutMs: deps.getFirstTokenTimeoutMs?.(),
        onFallback: ({ from, to, reason }) => {
          deps.log(`[fallback] from=${from} to=${to} reason=${JSON.stringify(reason.slice(0, 80))}`)
        },
        onTruncated: () => {
          fsm.markTruncated()
        }
      }
    )
    batcher.flush()
    lastScreenText = fsm.emittedText
    fsm.beginVerify()

    answer = await clarificationRetry(answer, retryCtx)
    if (continuation) {
      answer = await continuationRetry(answer, prepared.previousTurn?.answer ?? '', retryCtx)
    }

    if (signal.aborted) {
      fsm.abort()
      batcher.cancel()
      deps.log(`[answer_aborted] type=${questionType} chars=${countAnswerChars(answer)}`)
      deps.broadcast('ai:done', { requestId, text: '', aborted: true })
      return { ok: false, aborted: true }
    }

    const { answer: finalAnswer, wasTrimmed } = await postProcess({
      answer,
      questionType,
      register: prepared.register,
      explicitPartCount: prepared.explicitPartCount,
      finalCharBudget: prepared.finalCharBudget,
      hasHardBudgetCap: prepared.hasHardBudgetCap,
      skipShortcuts,
      retryCtx,
      syncScreen,
      log: deps.log
    })
    answer = finalAnswer

    fsm.beginCommit()
    deps.log(
      `[answer] type=${questionType} chars=${countAnswerChars(answer)}` +
        ` max=${prepared.finalCharBudget || 'none'} trimmed=${wasTrimmed ? 'yes' : 'no'}` +
        (kbMatch ? ' kb=yes' : '') +
        (fsm.stoppedByLength ? ' server_truncated=yes' : '')
    )
    deps.log(
      `[timing] type=${questionType} prep=${fsm.promptReadyAt - askStartedAt}` +
        ` prompt=${prepared.systemPrompt.length + prepared.userPrompt.length}` +
        ` first=${fsm.firstTokenAt ? fsm.firstTokenAt - askStartedAt : -1}` +
        ` total=${now() - askStartedAt}`
    )

    const overused = findOverusedFillers(answer)
    if (overused.length > 0) {
      deps.log(
        `[filler_overuse] type=${questionType} ` +
          overused.map((item) => `${item.word}=${item.count}`).join(' ')
      )
    }

    let turnId: string | undefined
    // 重新查库：流式期间可能已结束面试、删除会话或切换 dataDir
    const liveSession = deps.listSessions().find((item) => item.id === sessionId)
    if (saveTurn && liveSession && !liveSession.endedAt) {
      const savedTurn = deps.addTurn(sessionId, {
        question,
        answer,
        speakerLabel: 'interviewer'
      })
      turnId = savedTurn?.id
      if (turnId) {
        deps.updateTurn(sessionId, turnId, {
          kbMatched: Boolean(kbMatch),
          shadowCorrection,
          ...(fsm.stoppedByLength ? { isTruncated: true } : {})
        })
      }
    }
    fsm.complete()
    batcher.flush()
    deps.broadcast('ai:done', { requestId, text: answer, turnId })
    deps.rememberAnswerForSpeaker(question, answer)
    return { ok: true, text: answer, turnId }
  } catch (error) {
    fsm.abort()
    batcher.cancel()
    const message = error instanceof Error ? error.message : 'AI 调用失败'
    const liveSessionOnErr = deps.listSessions().find((item) => item.id === sessionId)
    if (fsm.emittedText.trim() && saveTurn && liveSessionOnErr && !liveSessionOnErr.endedAt) {
      try {
        const truncatedTurn = deps.addTurn(sessionId, {
          question,
          answer: fsm.emittedText.trim(),
          speakerLabel: 'interviewer'
        })
        if (truncatedTurn?.id) {
          deps.updateTurn(sessionId, truncatedTurn.id, {
            isTruncated: true,
            kbMatched: Boolean(kbMatch),
            shadowCorrection
          })
          deps.log(
            `[truncated] type=${questionType} chars=${countAnswerChars(fsm.emittedText)}` +
              ` reason=${JSON.stringify(message.slice(0, 40))}`
          )
        }
      } catch (saveError) {
        deps.log(
          `[truncated] save-failed ${saveError instanceof Error ? saveError.message : ''}`
        )
      }
    }
    deps.broadcast('ai:done', { requestId, text: '', error: message })
    return { ok: false, error: message }
  } finally {
    deps.endAskRequest(signal)
  }
}
