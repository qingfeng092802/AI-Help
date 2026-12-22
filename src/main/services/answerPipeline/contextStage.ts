import { withAnswerOnlyMode } from '../../../shared/answerOnly'
import {
  createAnswerLanguageState,
  resolveAnswerLanguage,
  type AnswerLanguageState
} from '../../../shared/answerLanguage'
import { createEvidenceLedger } from '../../../shared/evidenceLedger'
import {
  computeFollowupDepth,
  decayedCharBudget,
  detectChallengeSignal
} from '../../../shared/followupBudget'
import {
  budgetWithKbMatch,
  buildSubjectPrefix,
  type findKbMatch
} from '../../../shared/kbMatch'
import { planKbInjection } from '../../../shared/kbRetrieval'
import {
  buildPreparedBlock,
  entryToPrepared,
  recommendedMaxTokens,
  selectPreparedAnswers
} from '../../../shared/preparedAnswers'
import {
  charBudgetForParts,
  classifyInterviewRegister,
  detectNamedTechs,
  extractExplicitParts,
  HR_DAILY_MAX_CHARS,
  maxTokensFor,
  QUESTION_BUDGETS,
  SHORT_INTRO_CHARS,
  TECH_DEEP_MAX_CHARS,
  type InterviewRegister,
  type QuestionType
} from '../../../shared/promptTypes'
import { selectInterviewTip } from '../../../shared/presets'
import type { ConversationTurn, InterviewSession, KnowledgeBase } from '../../../shared/types'
import { appendCandidateVoiceContext, buildCandidateVoiceContext } from '../../ai'
import {
  buildQuestionPrompt,
  buildSplitBrainGuardBlock,
  buildSystemPrompt,
  DEFAULT_KB_LIMITS,
  detectPrimaryCodeLanguage,
  ORAL_FORMAT_LINE,
  type KbTruncationInfo
} from '../../ai/prompts'
import { findPresetByKind } from '../../knowledge/presets'

const MAX_LANGUAGE_STATES = 64
const answerLanguageStates = new Map<string, AnswerLanguageState>()

export function clearAnswerLanguageState(sessionId: string): void {
  answerLanguageStates.delete(sessionId)
}

export function clearAllAnswerLanguageStates(): void {
  answerLanguageStates.clear()
}

export interface PrepareAskContextInput {
  sessionId: string
  session: InterviewSession | undefined
  sessionContext: string
  recentTurns: ConversationTurn[]
  askedQuestion: string
  matchQuery: string
  previousQuestion: string
  anchorQuestion: string
  verdictKind: string
  questionType: QuestionType
  repeatAsIncrement: boolean
  continuation: boolean
  repeated: ConversationTurn | undefined
  kbMatch: ReturnType<typeof findKbMatch>
  knowledgeBases: KnowledgeBase[]
  activeKBIds: string[]
  budgetCap?: number
  languageSetting: string
  asrLanguageSetting: string
  kbRetrievalEnabled: boolean
  answerOnlyMode: boolean
  candidateVoiceEntries: Parameters<typeof buildCandidateVoiceContext>[0]
  onKbTruncated: (info: KbTruncationInfo) => void
  log: (line: string) => void
}

export interface PreparedAskContext {
  systemPrompt: string
  userPrompt: string
  answerMaxTokens: number
  finalCharBudget: number
  hasHardBudgetCap: boolean
  explicitPartCount: number
  register: InterviewRegister
  previousTurn: ConversationTurn | null
}

/** 组装单次问答的 system/user prompt 与字数/token 预算（无副作用，便于单测）。 */
export function prepareAskContext(input: PrepareAskContextInput): PreparedAskContext {
  const {
    sessionId,
    session,
    sessionContext,
    recentTurns,
    askedQuestion,
    matchQuery,
    previousQuestion,
    anchorQuestion,
    verdictKind,
    questionType,
    repeatAsIncrement,
    continuation,
    repeated,
    kbMatch,
    knowledgeBases,
    activeKBIds,
    budgetCap,
    languageSetting,
    asrLanguageSetting,
    kbRetrievalEnabled,
    answerOnlyMode,
    candidateVoiceEntries,
    onKbTruncated,
    log
  } = input

  const shortVersion = /(简单|简短|简要|一句话|快速)/.test(askedQuestion)

  const tipsPreset = questionType === 'behavioral' ? findPresetByKind('interview-tips') : null
  const presetTip =
    tipsPreset && activeKBIds.includes(tipsPreset.id)
      ? selectInterviewTip(tipsPreset, matchQuery)
      : null
  if (presetTip) {
    log(`[preset_tip] title=${presetTip.title} chars=${presetTip.content.length}`)
  }

  const extraRules: string[] = []
  if (verdictKind === 'social') {
    extraRules.push('这是寒暄或收尾，用一句不超过 20 字的话回应，不要展开。')
  }
  if (continuation) {
    extraRules.push(
      `对方说的是「${askedQuestion}」，这是接着上一题（${anchorQuestion}）往下问，不是新题。` +
        '不要重复上一题已经讲过的内容，直接补充新的：项目题补下一个项目，' +
        '或者补上一题的难点、失败尝试、量化结果；技术题补下一个点（边界条件、失败场景、参数取舍）。' +
        '不要重新自我介绍，也不要用「还有一点」「还有一些」这种空话开头，第一句就要给实质内容。'
    )
  }
  if (repeatAsIncrement) {
    extraRules.push(
      `你上一轮已经回答过「${repeated!.question}」，这次不要重复。` +
        '只补一句增量（80 字以内，要带一个具体细节）；如果对方复述的数字或事实与你说的不一致，第一句先纠正。'
    )
  } else if (repeated) {
    extraRules.push(
      `对方又让你讲一次「${repeated.question}」。这次要**完整重讲一遍**，` +
        '不是补充：换一个切入顺序（比如先讲结论再讲项目），但覆盖的信息量要和标准答案相当，' +
        '不要只说「补充一点」。'
    )
  }

  const previousTurn =
    (recentTurns.at(-1)?.question === askedQuestion
      ? recentTurns.slice(0, -1)
      : recentTurns
    ).at(-1) ?? null
  const splitBrainGuard = buildSplitBrainGuardBlock({
    previousTurn,
    currentQuestion: askedQuestion,
    questionType
  })
  if (splitBrainGuard) {
    const mode = /ground_truth_override/.test(splitBrainGuard)
      ? 'ground_truth_override'
      : 'ambiguous_followup_guard'
    log(
      `[split_brain] mode=${mode} prev=${JSON.stringify(recentTurns.at(-1)?.question ?? '')}` +
        ` spoken=${JSON.stringify((recentTurns.at(-1)?.actualSpokenAnswer ?? '').slice(0, 40))}`
    )
    extraRules.push(splitBrainGuard.trim())
  }

  extraRules.push(
    '【实时语音容错铁律】若面试官的话是残缺半句（如「那性能这块…」）或隐式陈述' +
      '（如「带我过一下 Y」），直接当作完整提问切入核心作答。严禁输出' +
      '「为了确保理解正确，您是指…」这种废话反问，这会导致面试直接社死。'
  )
  extraRules.push(ORAL_FORMAT_LINE)

  const codeLanguage = detectPrimaryCodeLanguage(sessionContext)
  const subjectPrefix = buildSubjectPrefix(
    askedQuestion,
    continuation ? anchorQuestion : previousQuestion
  )
  if (subjectPrefix) {
    log(`[subject] inherit=${subjectPrefix} question=${askedQuestion}`)
  }

  const appLanguageCode = languageSetting === 'en' ? 'en-US' : 'zh-CN'
  let languageState = answerLanguageStates.get(sessionId)
  if (!languageState) {
    languageState = createAnswerLanguageState()
    if (answerLanguageStates.size >= MAX_LANGUAGE_STATES) {
      const oldestKey = answerLanguageStates.keys().next().value
      if (oldestKey !== undefined) answerLanguageStates.delete(oldestKey)
    }
    answerLanguageStates.set(sessionId, languageState)
  } else {
    answerLanguageStates.delete(sessionId)
    answerLanguageStates.set(sessionId, languageState)
  }
  const resolvedLanguage = resolveAnswerLanguage(
    asrLanguageSetting || 'zh-CN',
    askedQuestion,
    languageState,
    appLanguageCode
  )

  const userPrompt =
    buildQuestionPrompt(
      askedQuestion,
      resolvedLanguage.languageCode,
      codeLanguage,
      questionType,
      subjectPrefix,
      {
        explicitlyRequested: resolvedLanguage.explicitlyRequested,
        followsInterviewer: resolvedLanguage.followsInterviewer
      }
    ) + (extraRules.length ? `\n\n${extraRules.join('\n')}` : '')

  const followupDepth = computeFollowupDepth(
    recentTurns.map((turn) => turn.question),
    askedQuestion
  )
  const challenged = detectChallengeSignal(askedQuestion)
  const explicitPartCount = extractExplicitParts(askedQuestion).length
  const hasNamedTech = detectNamedTechs(askedQuestion).length > 0
  const rawBudget = kbMatch
    ? budgetWithKbMatch(QUESTION_BUDGETS[questionType].maxChars, kbMatch.entryChars)
    : charBudgetForParts(questionType, explicitPartCount, hasNamedTech)
  const baseCharBudget = shortVersion ? Math.min(rawBudget, SHORT_INTRO_CHARS) : rawBudget
  if (explicitPartCount >= 2) {
    log(
      `[multi_part] type=${questionType} parts=${explicitPartCount} ` +
        `tech=${hasNamedTech ? 'yes' : 'no'} budget=${baseCharBudget}`
    )
  }
  const charBudget = decayedCharBudget(baseCharBudget, followupDepth, challenged)

  const register = classifyInterviewRegister(askedQuestion, questionType)
  const registerCap =
    register === 'hr_daily'
      ? HR_DAILY_MAX_CHARS
      : register === 'tech_deep'
        ? TECH_DEEP_MAX_CHARS
        : undefined
  const effectiveCharBudget =
    registerCap !== undefined ? Math.min(charBudget, registerCap) : charBudget
  const hasHardBudgetCap = typeof budgetCap === 'number' && budgetCap > 0
  const cappedBudget = hasHardBudgetCap
    ? Math.min(effectiveCharBudget, Math.floor(budgetCap))
    : effectiveCharBudget
  const finalCharBudget = cappedBudget
  const budgetOverride =
    typeof budgetCap === 'number'
      ? cappedBudget
      : followupDepth > 0 || challenged || registerCap !== undefined
        ? effectiveCharBudget
        : undefined
  if (budgetOverride !== undefined) {
    log(
      `[budget] depth=${followupDepth} challenged=${challenged} register=${register}` +
        ` base=${baseCharBudget} -> ${cappedBudget}` +
        (typeof budgetCap === 'number' ? ` cap=${budgetCap}` : '')
    )
  }

  const baseTokens = maxTokensFor(questionType)
  const maxTokens =
    verdictKind === 'social'
      ? Math.min(120, baseTokens)
      : budgetOverride !== undefined
        ? Math.max(200, Math.min(baseTokens, Math.ceil(cappedBudget * 2.5)))
        : kbMatch
          ? Math.max(baseTokens, Math.ceil(charBudget * 2.5))
          : baseTokens

  const evidenceLedger = createEvidenceLedger(session?.turns ?? [])
  const alreadyMentioned = evidenceLedger.anchors.map((anchor) => anchor.label)
  if (alreadyMentioned.length >= 3) {
    log(
      `[evidence] anchors=${evidenceLedger.size} repeated=${evidenceLedger.repeated.length} ` +
        `inject=${Math.min(alreadyMentioned.length, 12)}`
    )
  }

  const kbPlan = planKbInjection({
    knowledgeBases,
    activeIDs: activeKBIds,
    question: matchQuery,
    mustInclude: kbMatch ? { kbId: kbMatch.kbId, entryId: kbMatch.entryId } : null,
    enabled: kbRetrievalEnabled
  })
  if (kbPlan.reason === 'retrieved') {
    log(
      `[kb_retrieval] top=${kbPlan.selected.length}/${kbPlan.totalEntries} chars=${kbPlan.totalChars}`
    )
  }

  const preparedCandidates = kbPlan.knowledgeBases
    .filter((base) => kbPlan.activeIDs.includes(base.id))
    .flatMap((base) => base.entries.filter((entry) => entry.isEnabled).flatMap(entryToPrepared))
  const preparedPreviousQuestion =
    recentTurns.length >= 2 ? recentTurns[recentTurns.length - 2]?.question : undefined
  const prepared = selectPreparedAnswers(preparedCandidates, {
    question: matchQuery,
    previousQuestion: preparedPreviousQuestion,
    retrievedQuestions: kbPlan.selected.map((entry) => entry.title)
  })
  const preparedBlock = buildPreparedBlock(prepared)
  if (prepared.length > 0) {
    log(
      `[prepared] candidates=${preparedCandidates.length} picked=${prepared.length} chars=${preparedBlock.length}`
    )
  }

  const answerMaxTokens = recommendedMaxTokens(prepared, maxTokens)

  const systemPrompt = withAnswerOnlyMode(
    appendCandidateVoiceContext(
      buildSystemPrompt({
        context: sessionContext,
        knowledgeBases: kbPlan.knowledgeBases,
        activeIDs: kbPlan.activeIDs,
        kbPlacement: kbPlan.placement,
        recentTurns,
        kbLimits: DEFAULT_KB_LIMITS,
        onKbTruncated,
        questionType,
        kbFocus: kbMatch
          ? { entryTitle: kbMatch.entryTitle, entryChars: kbMatch.entryChars }
          : undefined,
        charBudgetOverride: budgetOverride,
        presetTip: presetTip ?? undefined,
        alreadyMentioned,
        shortVersion,
        register,
        preparedBlock
      }),
      buildCandidateVoiceContext(candidateVoiceEntries)
    ),
    answerOnlyMode
  )

  return {
    systemPrompt,
    userPrompt,
    answerMaxTokens,
    finalCharBudget,
    hasHardBudgetCap,
    explicitPartCount,
    register,
    previousTurn
  }
}
