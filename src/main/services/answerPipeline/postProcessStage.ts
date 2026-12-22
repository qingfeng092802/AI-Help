import {
  countAnswerChars,
  promisedEnumeration,
  stripClosingClarifyingQuestion,
  tidyAnswerTail,
  trimToCharBudget,
  type InterviewRegister,
  type QuestionType
} from '../../../shared/promptTypes'
import { annotateTechTerms } from '../../../shared/rescueCards'
import { runCompletionRetry, type RetrySharedContext } from './retryOrchestrator'

export interface PostProcessInput {
  answer: string
  questionType: QuestionType
  register: InterviewRegister
  explicitPartCount: number
  /** 收紧后的字数上限（含 registerCap 与调用方硬上限 budgetCap） */
  finalCharBudget: number
  /** 是否来自调用方显式硬上限（如 Alt+4 极简重述 50 字）：为 true 时不允许枚举完整度 +180 突破 */
  hasHardBudgetCap: boolean
  /** 跳过补全重试（如极简重述） */
  skipShortcuts: boolean
  retryCtx: RetrySharedContext
  syncScreen: (text: string) => void
  log: (line: string) => void
  /** 可注入的补全重试实现（仅供单测验证预算与守卫分支） */
  completionRetryFn?: typeof runCompletionRetry
}

export interface PostProcessResult {
  answer: string
  wasTrimmed: boolean
}

/**
 * 回答后处理管线：
 * 1. 半句收尾清理（tidyAnswerTail）
 * 2. 收紧预算硬裁剪（trimToCharBudget，遵守 hasHardBudgetCap）
 * 3. 剥离末尾反问（stripClosingClarifyingQuestion）
 * 4. 统一 syncScreen 去重广播 ai:replace，杜绝屏幕与落库分叉
 * 5. 多问补全重试（受 skipShortcuts / budgetCap < 100 守卫）
 * 6. 技术深水区生僻 API 中文锚点注释并再次同步屏幕
 */
export async function runAnswerPostProcess(input: PostProcessInput): Promise<PostProcessResult> {
  const {
    questionType,
    register,
    explicitPartCount,
    finalCharBudget,
    hasHardBudgetCap,
    skipShortcuts,
    retryCtx,
    syncScreen,
    log,
    completionRetryFn = runCompletionRetry
  } = input

  let answer = input.answer

  const tidied = tidyAnswerTail(answer)
  if (tidied.trimmed) {
    log(
      `[length_tail] type=${questionType} ` +
        `${countAnswerChars(answer)}->${countAnswerChars(tidied.text)}`
    )
    answer = tidied.text
  }

  const enumeration = promisedEnumeration(answer)
  const enumerationComplete = Boolean(
    !hasHardBudgetCap && enumeration && enumeration.delivered >= enumeration.count
  )
  if (enumerationComplete && enumeration) {
    log(
      `[enumeration_complete] type=${questionType} ` +
        `promised=${enumeration.count} delivered=${enumeration.delivered} budget+180`
    )
  }

  let wasTrimmed = false
  if (finalCharBudget > 0) {
    const effectiveBudget = enumerationComplete ? finalCharBudget + 180 : finalCharBudget
    const limited = trimToCharBudget(answer, effectiveBudget)
    if (limited.trimmed) {
      const fenceDropped = answer.includes('```') && !limited.text.includes('```')
      log(
        `[length_trim] type=${questionType} ${countAnswerChars(answer)}->${countAnswerChars(limited.text)}` +
          (fenceDropped ? ' fence=yes' : '')
      )
      answer = limited.text
      wasTrimmed = true
    }
  }

  const closingQuestion = stripClosingClarifyingQuestion(answer)
  if (closingQuestion.trimmed) {
    log(
      `[closing_question] type=${questionType} ` +
        `${countAnswerChars(answer)}->${countAnswerChars(closingQuestion.text)}`
    )
    answer = closingQuestion.text
  }

  syncScreen(answer)

  if (!skipShortcuts && !(hasHardBudgetCap && finalCharBudget < 100)) {
    answer = await completionRetryFn(answer, explicitPartCount, finalCharBudget, retryCtx)
  }

  if (register === 'tech_deep') {
    const annotated = annotateTechTerms(answer)
    if (annotated !== answer) {
      answer = annotated
      syncScreen(answer)
    }
  }

  return { answer, wasTrimmed }
}
