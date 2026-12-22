import {
  CLARIFICATION_FALLBACK,
  countAnswerChars,
  countNumberedItems,
  decideClarificationAction,
  shouldRetryMultiPart,
  stripClosingClarifyingQuestion,
  trimToCharBudget,
  type QuestionType
} from '../../../shared/promptTypes'
import type { RetryReason } from '../../../shared/retryBudget'
import { ANSWER_REPEAT_THRESHOLD, questionSimilarity } from '../../../shared/utterances'
import type { APIConfig } from '../../../shared/types'
import { streamResponse } from '../../ai'
import { AnswerPipelineFSM } from './stateMachine'

export interface RetrySharedContext {
  config: APIConfig
  systemPrompt: string
  userPrompt: string
  /** 与首次生成完全一致的 max_tokens 预算，避免重试被截断或参数漂移 */
  answerMaxTokens: number
  temperature?: number
  questionType: QuestionType
  question: string
  signal: AbortSignal
  /** 整次问答的重试截止时间戳（剩余不足 5s 时跳过重试，避免连续超时卡死） */
  deadlineAt?: number
  spendRetry: (reason: RetryReason) => boolean
  fsm: AnswerPipelineFSM
  onReplace: (text: string) => void
  log: (line: string) => void
}

const MIN_RETRY_REMAINING_MS = 5_000

function hasRetryTime(ctx: RetrySharedContext): boolean {
  if (ctx.deadlineAt === undefined) return true
  const remaining = ctx.deadlineAt - Date.now()
  if (remaining < MIN_RETRY_REMAINING_MS) {
    ctx.log(`[retry_budget] skip=deadline remainingMs=${Math.max(0, remaining)}`)
    return false
  }
  return true
}

/**
 * 1. 反问兜底重试：统一继承 answerMaxTokens / temperature / cacheLabel / onTruncated，
 *    采用重试结果时通过 fsm.adoptRetryResult 同步更新截断标记。
 */
export async function runClarificationRetry(
  answer: string,
  ctx: RetrySharedContext
): Promise<string> {
  if (
    decideClarificationAction(answer, false) !== 'retry' ||
    !hasRetryTime(ctx) ||
    !ctx.spendRetry('clarification')
  ) {
    return answer
  }

  ctx.fsm.beginRetry()
  let retryTruncated = false
  try {
    const retry = await streamResponse(
      ctx.config,
      ctx.systemPrompt,
      `${ctx.userPrompt}\n\n（不要反问。直接按最近一轮的话题作答；如果指代不清，先用一句话说明你理解的是哪个话题，然后回答。）`,
      ctx.answerMaxTokens,
      {
        onToken: () => {},
        signal: ctx.signal,
        cacheLabel: `${ctx.questionType}-clarification-retry`,
        temperature: ctx.temperature,
        onTruncated: () => {
          retryTruncated = true
        }
      }
    )
    const trimmed = retry.trim()
    if (!trimmed) {
      ctx.fsm.beginVerify()
      return answer
    }
    if (decideClarificationAction(trimmed, true) === 'accept') {
      ctx.fsm.adoptRetryResult(retryTruncated)
      ctx.onReplace(trimmed)
      return trimmed
    }
    ctx.fsm.adoptRetryResult(false)
    ctx.onReplace(CLARIFICATION_FALLBACK)
    ctx.log(`[clarification_fallback] type=${ctx.questionType} question=${ctx.question.slice(0, 60)}`)
    return CLARIFICATION_FALLBACK
  } catch (retryError) {
    if (ctx.signal.aborted) throw retryError
    ctx.fsm.beginVerify()
    return answer
  }
}

/**
 * 2. 追问重复兜底重试：同样继承 answerMaxTokens / temperature / onTruncated。
 */
export async function runContinuationRetry(
  answer: string,
  previousAnswer: string,
  ctx: RetrySharedContext
): Promise<string> {
  if (!previousAnswer) return answer
  const similarity = questionSimilarity(answer, previousAnswer)
  if (
    similarity < ANSWER_REPEAT_THRESHOLD ||
    !hasRetryTime(ctx) ||
    !ctx.spendRetry('continuation')
  ) {
    return answer
  }

  ctx.fsm.beginRetry()
  let retryTruncated = false
  try {
    const retry = await streamResponse(
      ctx.config,
      ctx.systemPrompt,
      `${ctx.userPrompt}\n\n（你刚才那段和上一题几乎重复了。换一个完全不同的项目或角度重答，` +
        '不许再用上一题讲过的例子、数字和句式。）',
      ctx.answerMaxTokens,
      {
        onToken: () => {},
        signal: ctx.signal,
        cacheLabel: `${ctx.questionType}-continuation-retry`,
        temperature: ctx.temperature,
        onTruncated: () => {
          retryTruncated = true
        }
      }
    )
    const candidate = retry.trim()
    if (candidate) {
      const next = questionSimilarity(candidate, previousAnswer)
      ctx.log(
        `[continuation_retry] type=${ctx.questionType} sim=${similarity.toFixed(2)}->${next.toFixed(2)}`
      )
      if (next < similarity) {
        ctx.fsm.adoptRetryResult(retryTruncated)
        ctx.onReplace(candidate)
        return candidate
      }
    }
    ctx.fsm.beginVerify()
    return answer
  } catch (retryError) {
    if (ctx.signal.aborted) throw retryError
    ctx.fsm.beginVerify()
    return answer
  }
}

/**
 * 3. 多问漏答/早停补全重试。
 */
export async function runCompletionRetry(
  answer: string,
  explicitPartCount: number,
  charBudget: number,
  ctx: RetrySharedContext
): Promise<string> {
  if (!shouldRetryMultiPart(ctx.questionType, explicitPartCount, answer)) {
    return answer
  }
  if (!hasRetryTime(ctx) || !ctx.spendRetry('completion')) {
    return answer
  }

  ctx.log(
    `[completion_retry] type=${ctx.questionType} parts=${explicitPartCount} ` +
      `chars=${countAnswerChars(answer)} items=${countNumberedItems(answer)}`
  )
  ctx.fsm.beginRetry()
  let retryTruncated = false
  try {
    const retry = await streamResponse(
      ctx.config,
      ctx.systemPrompt,
      `${ctx.userPrompt}\n\n你上一版只写了 ${countAnswerChars(answer)} 字，编号项不足 ${explicitPartCount} 个。` +
        `请保留以下已有内容，补全到 ${explicitPartCount} 个编号项，输出完整答案，不要只输出补充部分。\n\n` +
        `--- 已写答案 ---\n${answer}`,
      ctx.answerMaxTokens,
      {
        onToken: () => {},
        signal: ctx.signal,
        cacheLabel: `${ctx.questionType}-retry`,
        temperature: ctx.temperature,
        onTruncated: () => {
          retryTruncated = true
        }
      }
    )
    const candidate = stripClosingClarifyingQuestion(
      trimToCharBudget(retry.trim(), charBudget + 180).text
    ).text.trim()
    const currentItems = countNumberedItems(answer)
    const candidateItems = countNumberedItems(candidate)
    if (
      candidate &&
      (candidateItems > currentItems ||
        (candidateItems === currentItems &&
          countAnswerChars(candidate) > countAnswerChars(answer)))
    ) {
      ctx.fsm.adoptRetryResult(retryTruncated)
      ctx.onReplace(candidate)
      ctx.log(
        `[completion_retry_done] type=${ctx.questionType} ` +
          `items=${currentItems}->${candidateItems} chars=${countAnswerChars(candidate)}`
      )
      return candidate
    }
    ctx.fsm.beginVerify()
    return answer
  } catch (retryError) {
    if (ctx.signal.aborted) throw retryError
    ctx.fsm.beginVerify()
    return answer
  }
}
