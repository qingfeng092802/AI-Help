import { logger } from '../../logger'
import { ipcMain } from 'electron'
import { modelSupportsVision, PROVIDERS } from '../../../shared/providers'
import { withAnswerOnlyMode } from '../../../shared/answerOnly'
import {
  createAnswerLanguageState,
  resolveAnswerLanguage
} from '../../../shared/answerLanguage'
import type { AnswerLanguageState } from '../../../shared/answerLanguage'
import {
  classifyUtterance,
  detectDuplicateQuestion,
  DUPLICATE_THRESHOLD,
  isShortFollowUpOrPrompt
} from '../../../shared/utterances'
import {
  charBudgetForParts,
  classifyInterviewRegister,
  countAnswerChars,
  detectNamedTechs,
  detectRoleLens,
  extractExplicitParts,
  findOverusedFillers,
  HR_DAILY_MAX_CHARS,
  isContinuationQuestion,
  maxTokensFor,
  QUESTION_BUDGETS,
  resolveQuestionType,
  SHORT_INTRO_CHARS,
  TECH_DEEP_MAX_CHARS
} from '../../../shared/promptTypes'
import {
  budgetWithKbMatch,
  buildMatchQuery,
  buildSubjectPrefix,
  findKbMatch,
  isVerbatimEntry
} from '../../../shared/kbMatch'
import { planKbInjection } from '../../../shared/kbRetrieval'
import {
  buildPreparedBlock,
  entryToPrepared,
  recommendedMaxTokens,
  selectPreparedAnswers
} from '../../../shared/preparedAnswers'
import { normalizeInterviewQuery } from '../../../shared/queryNormalizer'
import { isHrSmallTalk } from '../../../shared/intentRouter'
import { buildRescueAnswer, matchRescueCard } from '../../../shared/rescueCards'
import { createEvidenceLedger } from '../../../shared/evidenceLedger'
import { computeFollowupDepth, decayedCharBudget, detectChallengeSignal } from '../../../shared/followupBudget'
import { MAX_TOTAL_RETRIES, createRetryBudget, type RetryReason } from '../../../shared/retryBudget'
import { PREP_KB_MARK, PREP_KB_NAME, parsePrepPlan } from '../../../shared/prepPlan'
import {
  ANALYSIS_GAP_MAX,
  ANALYSIS_PROBE_MAX,
  ANALYSIS_STRENGTH_MAX,
  RESUME_MIN_CHARS,
  RESUME_MIN_TEXT_CHARS,
  RESUME_PDF_MAX_BYTES,
  parseResumeAnalysis,
  resumeTooShort
} from '../../../shared/resumeAnalysis'
import { selectInterviewTip } from '../../../shared/presets'
import { detectShadowCorrection } from '../../../shared/phonemeCorrector'
import type { APIConfig, AIProvider } from '../../../shared/types'
import {
  AIError,
  appendCandidateVoiceContext,
  buildCandidateVoiceContext,
  callAIModel,
  streamResponse,
  testConnection
} from '../../ai'
import {
  buildCompanyResearchSystemPrompt,
  buildQuestionPrompt,
  buildSelfIntroPrompt,
  buildSplitBrainGuardBlock,
  buildStructuredTechnicalSystemPrompt,
  buildSystemPrompt,
  DEFAULT_KB_LIMITS,
  detectPrimaryCodeLanguage,
  ORAL_FORMAT_LINE,
  type KbTruncationInfo
} from '../../ai/prompts'
import { splitDataUrl } from '../../capture'
import { extractPdfText } from '../../knowledge/importer'
import { findPresetByKind } from '../../knowledge/presets'
import { fetchUrl } from '../../knowledge/web'
import { formatSearchMaterial, searchWeb } from '../../search'
import { broadcastToAll } from '../../windows'

/* ============================== 模块化服务与护栏（Step 1–2 已抽离） ============================== */

import {
  abortActiveAsk,
  beginAskRequest,
  endAskRequest,
  rememberAnswerForSpeaker,
  services,
  writeDiagLog
} from '../../container'
import { DATA_CHANGED, mutatingAsync } from '../guards'
import {
  answerTemperature as readAnswerTemperature,
  apiConfigFor as buildApiConfigFor,
  buildSessionContext as buildSessionContextWithDb,
  currentAPIConfig as readCurrentAPIConfig
} from '../../services/configBuilder'


const apiConfigFor = (provider: AIProvider): APIConfig => buildApiConfigFor(services, provider)
const currentAPIConfig = (): APIConfig => readCurrentAPIConfig(services)
const buildSessionContext = (sessionId: string): string =>
  buildSessionContextWithDb(services.database, sessionId)
const answerTemperature = (): number | undefined => readAnswerTemperature(services.settings)

function notifyKbTruncated(info: KbTruncationInfo): void {
  const reasons: string[] = []
  if (info.usedEntries < info.totalEntries) {
    reasons.push(`条数超限（注入 ${info.usedEntries}/${info.totalEntries} 条）`)
  }
  if (info.cutChars > 0) {
    reasons.push(`单条字数超限（每条最多 ${info.contentLimit} 字，共裁掉 ${info.cutChars} 字）`)
  }
  if (info.shrunkByBudget) {
    reasons.push(`总预算不足（注入 ${info.injectedChars}/${info.budget} 字符）`)
  }
  logger.warn(`[ai] 知识库上下文已裁剪：${reasons.join('；') || '原因未知'}`)
  broadcastToAll('ai:kbTruncated', info)
}


import { TokenBatcher } from '../tokenBatcher'
import { AnswerPipelineFSM } from '../../services/answerPipeline/stateMachine'
import {
  runClarificationRetry,
  runContinuationRetry
} from '../../services/answerPipeline/retryOrchestrator'
import { runAnswerPostProcess } from '../../services/answerPipeline/postProcessStage'

const MAX_LANGUAGE_STATES = 64
const answerLanguageStates = new Map<string, AnswerLanguageState>()

export function clearAnswerLanguageState(sessionId: string): void {
  answerLanguageStates.delete(sessionId)
}

export function clearAllAnswerLanguageStates(): void {
  answerLanguageStates.clear()
}

export function registerAiHandlers(): void {
  /**
   * 渲染端 Alt+X 的兜底通道（开发机 / 可聚焦窗口收得到 keydown）。
   *
   * 正式包里生效的是主进程的全局热键，但两条路径共用同一个 abort 动作，
   * 保证「按键 → 掐断流式输出」不依赖全局热键是否被别的软件抢注。
   * 广播 overlay:clear 让屏幕一起清掉长稿并留下收尾垫话；渲染端本地也执行一次，零 IPC 延迟。
   */
  ipcMain.handle('ai:abort', () => {
    const aborted = abortActiveAsk()
    writeDiagLog(`[ipc] ai:abort aborted=${aborted}`)
    broadcastToAll('overlay:clear')
    return { ok: true, aborted }
  })

  ipcMain.handle('ai:testConnection', async (_event, providerOverride?: string) => {
    /**
     * 指定了服务商就必须连它的地址、模型、密钥一起换。
     *
     * 原来只改了 `provider` 字段，`apiURL / apiKey / model` 仍是当前服务商的 ——
     * 于是「测试其他服务商」永远用错密钥去打错的地址，必然失败，
     * 而且失败原因看起来像「Key 无效」，很容易把用户带偏。
     */
    const config = providerOverride
      ? apiConfigFor(providerOverride as AIProvider)
      : currentAPIConfig()
    return testConnection(config)
  })

  /**
   * 高层编排：识别到的问题 → 组装提示词 → 流式回答 → 写入历史。
   * 对应原版 `ReceiverCoordinator` 里处理语音问题的那条链路。
   *
   * 注意：这里没有「底层流式调用」的裸通道。曾经有一个 `ai:stream`
   * 允许渲染进程自带 systemPrompt 直接调模型，它绕过了 `beginAskRequest()`
   * 的单飞与取消机制（结束面试也停不下来，会跑满 120 秒继续烧 token），
   * 且渲染进程里零调用方 —— 已删除。需要新链路请走 `ai:ask` / `ai:askScreenshot`。
   */
  /**
   * 回答语言状态已上移至模块级（支持 session:end/delete 与切换数据目录时清理）。
   */

  ipcMain.handle(
    'ai:ask',
    mutatingAsync(
      DATA_CHANGED,
      async (
        _event,
        payload: {
          requestId: string
          sessionId: string
          question: string
          saveTurn?: boolean
          /**
           * 硬字数上限（渲染端极少用）。
           *
           * 目前只有一个调用方：提示板的 `Alt+4 极简重述`——那条链路要的是
           * 「一句话说清楚」，而题型预算最低也有 200 字。不在这里卡死，
           * 提示词里写「不超过 50 字」只是建议，模型照样会写 200 字。
           */
          charBudget?: number
          /**
           * 跳过「速答卡 / 逐字稿」两条硬短路。
           *
           * 只有 `Alt+4 极简重述` 用：它的题面里塞着**上一段完整答案**，
           * 那段文字里的「加班」「源码」等词会命中速答卡的正则，
           * 结果用户按的是「压缩这段」，屏幕上却跳出一张 HR 通稿。
           */
          skipShortcuts?: boolean
        }
      ) => {
        const {
          requestId,
          sessionId,
          question,
          saveTurn = true,
          charBudget: budgetCap,
          skipShortcuts = false
        } = payload

        /**
         * 计时起点。用户反馈「要两秒多才出字」，而这条链路上有四段可能慢：
         * 建提示词（读库、拼上下文）、建连、首字、逐字。不打点就只能猜。
         * 结果写一行 `[timing]`，见下面 answer 日志旁边。
         */
        const askStartedAt = Date.now()

        /**
         * 兜底：ASR 出口（AsrManager.emitUtterance）已经过滤过语气词，
         * 这里再判一次，防的是将来新增调用点绕过那个出口。
         * 返回 skipped 而不是报错 —— 过滤是正常行为，不该弹错误提示。
         */
        const verdict = classifyUtterance(question)
        if (verdict.action === 'drop') {
          return { ok: true, skipped: true, reason: verdict.reason }
        }

        const session = services.database.listSessions().find((item) => item.id === sessionId)
        const recentTurns = [...(session?.turns ?? [])].sort((a, b) => a.createdAt - b.createdAt)

        /**
         * 短追问 / 催促语的**主进程兜底**。
         *
         * 主拦截在提示板 `OverlayApp.feedUtterance` / `handleQuestion`：那里才知道
         * 「上一题答案是不是正显示在屏幕上」。这里再挡一次，防的是将来新增调用点
         * 绕过渲染层直接打 ai:ask，把正在展示的答案顶走。
         *
         * 必须要求本场已有 turn：开局第一句就是「有吗」时没有可锁定的答案，
         * 应该照常提问。
         */
        const lastTurnAt = recentTurns.at(-1)?.createdAt ?? 0
        if (lastTurnAt > 0 && isShortFollowUpOrPrompt(question, lastTurnAt)) {
          writeDiagLog(`[short_followup] 主进程兜底拦截：「${question}」`)
          return { ok: true, skipped: true, reason: 'short-followup' }
        }

        /**
         * 提问归一化（输入层）。
         *
         * 两件事在这里一次做完：
         *   1. **同音错词静默纠正**——ASR 把「全栈」听成「全单」时，原样送进
         *      知识库和提示词，模型会先解释「我按前端方向理解这道题」，
         *      这是最典型的提词器痕迹（2026-11-09 真实记录）；
         *   2. **口语前缀与助词坍缩**——「你好，请介绍下你自己」和
         *      「面试官您好，请介绍一下你自己」必须归一成同一串，
         *      否则只差一个助词就漏判知识库。
         *
         * `askedQuestion` 用于检索与提示词；`question`（原始转写）仍然写进
         * turn.question，因为导出记录要如实反映「当时听到的是什么」。
         */
        const normalizedQuery = normalizeInterviewQuery(question)
        const askedQuestion = normalizedQuery.promptText
        if (normalizedQuery.hotwordHits.length || normalizedQuery.strippedLead) {
          writeDiagLog(
            `[normalize] raw="${question}" -> "${askedQuestion}"` +
              (normalizedQuery.hotwordHits.length
                ? ` hotwords=${normalizedQuery.hotwordHits.map((hit) => `${hit.from}->${hit.to}`).join(',')}`
                : '') +
              (normalizedQuery.strippedLead ? ` lead="${normalizedQuery.strippedLead}"` : '')
          )
        }

        /**
         * 高频必考速答卡：命中即短路，不再进知识库检索、不再调模型。
         *
         * 2026-11-10 真实 HR 面里，HR 自报家门被命中成《自我介绍》、
         * 「加班单休」被命中成《个人技术短板》。这类题有唯一正确且必须简短的
         * 答法，交给覆盖率检索本身就是错的。放在归一化之后、findKbMatch 之前，
         * 伪命中从根上消失；绕开模型则保证零首字延迟、答案一字不差。
         *
         * 首行是 ≤20 字的速答锚点，提示板会把它当首句放大显示（3 秒速瞄）。
         * 静态 cues 落进 turn.cuePoints，复盘清单不再机器抽残句。
         */
        const rescueCard = skipShortcuts ? null : matchRescueCard(normalizedQuery.normalized)
        if (rescueCard) {
          const text = buildRescueAnswer(rescueCard)
          writeDiagLog(`[rescue_card] id=${rescueCard.id} chars=${countAnswerChars(text)}`)
          const signal = beginAskRequest()
          try {
            // 速答卡也是「答案即将上屏」，同样要让提示板进阅读锁定态，
            // 否则卡片刚出、下一句转写就把屏幕刷掉了；直推全文避免人为 6ms 分片拖延
            broadcastToAll('ai:firstToken', { requestId })
            if (!signal.aborted && text) {
              broadcastToAll('ai:token', { requestId, token: text })
            }
            if (signal.aborted) return { ok: true, skipped: true, reason: 'aborted' }

            let cardTurnId: string | undefined
            if (saveTurn && session && !session.endedAt) {
              const saved = services.database.addTurn(sessionId, {
                question,
                answer: text,
                speakerLabel: 'interviewer'
              })
              cardTurnId = saved?.id
              if (cardTurnId) {
                services.database.updateTurn(sessionId, cardTurnId, {
                  /**
                   * 刻意**不**标 kbMatched：速答卡在 findKbMatch 之前就短路了，
                   * 它从来没命中过用户的知识库。标 true 会让复盘清单显示
                   * 「已命中知识库」，也会把这题从「一键入库」候选里错误排除。
                   * 命中来源看 [rescue_card] 诊断日志即可。
                   */
                  cuePoints: [...rescueCard.cues]
                })
              }
            }
            broadcastToAll('ai:done', { requestId, text, turnId: cardTurnId })
            rememberAnswerForSpeaker(question, text)
            return { ok: true, text, turnId: cardTurnId }
          } finally {
            endAskRequest(signal)
          }
        }

        /**
         * 近乎逐字重复的提问（本场 Q5 与 Q8 的自我介绍答案逐字相同）。
         * 不做「直接跳过」—— 面试官重复问往往是因为没听清，跳过会让候选人彻底沉默；
         * 改成只答增量，并允许在开头纠正对方听错的地方。
         */
        const recentCandidates = recentTurns.slice(-3).reverse()
        /**
         * 2026-11-10：从「一个 Dice 分数」换成结构化判定
         * （逐字相同 / 新增并列问句 / 具体名词不同三条硬否决），见
         * `detectDuplicateQuestion`。此前 0.75 会把「有没有 offer？」
         * 和「有没有 offer？为什么不去？」判成同一题。
         */
        const duplicateVerdict = detectDuplicateQuestion(
          askedQuestion,
          recentTurns.map((turn) => turn.question)
        )
        const repeated = duplicateVerdict.duplicate
          ? recentCandidates.find((turn) => turn.question === duplicateVerdict.matched)
          : undefined

        /**
         * [classifier] 诊断行：duplicate 误判会污染整场评测，必须能回溯「为什么」。
         *
         * 保留 current / previous / bestMatched / score / reason 五项，离线回放
         * 不重跑模型也能验证判定链。注意 500 字上限，JSON 串只留问题原文。
         */
        writeDiagLog(
          `[classifier] decision=${duplicateVerdict.duplicate ? 'duplicate' : 'new'}` +
            ` reason=${duplicateVerdict.reason} best=${duplicateVerdict.score.toFixed(3)}` +
            ` threshold=${DUPLICATE_THRESHOLD}` +
            ` current=${JSON.stringify(askedQuestion)}` +
            ` previous=${JSON.stringify(recentTurns.at(-1)?.question ?? '')}` +
            ` bestMatched=${JSON.stringify(duplicateVerdict.matched)}`
        )

        /**
         * 上一题的问题文本。三处要用，先算出来：
         *   1. 题型继承——「还有吗」「继续」这类纯追问本身不含话题；
         *   2. 知识库匹配的追问补全（见下面的 `buildMatchQuery`）；
         *   3. 追问提示词里那句「接着上一题」。
         */
        const previousQuestion = recentTurns.at(-1)?.question ?? ''
        /**
         * 追问的追问：「还有吗」→「好的，继续」。
         *
         * 只取最近一条会丢话题——上一题本身也是追问，它的题型判出来是 confirm，
         * 继承下去就退化成 general（140 字）。所以往回找到最近一个**有话题**的问题。
         */
        const anchorQuestion =
          [...recentTurns].reverse().find((turn) => !isContinuationQuestion(turn.question))
            ?.question ?? previousQuestion

        /**
         * 题型判定。只决定「怎么答」和「给多少 token」，不决定「要不要答」——
         * 后者已经由上面的 classifyUtterance 决定，两者不要混。
         *
         * screenshot 目前走 buildStructuredTechnicalSystemPrompt（见 ai:askScreenshot），
         * 不经过这里，所以 hasScreenshot 恒为 false；保留该入参是为了将来接入时不改签名。
         *
         * ── 重复提问对 intro / project 不降级（2026-10-20）──────────────────
         *
         * 真实会话里连问三次「做一下自我介绍」，第三次被判成 duplicate，
         * 答案是「补充一点，Trinity 里我用了 LangGraph……」——一百字、两句，
         * 完全没法当开场白念。duplicate 的「只答增量」对追问是对的，对
         * **整段交付型**的题（自我介绍、项目讲述）是错的：面试官重复问，
         * 要的就是再听一遍完整的。
         *
         * ── 纯追问继承上一题（2026-10-20）────────────────────────────────
         *
         * 同一场会话第 5 题「还有吗？」命中了 `CONFIRM_PARTS`，套 20 字预算，
         * 回答是「还有一点。」三个字。这类句子自己没有话题，题型必须往上继承。
         */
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
        writeDiagLog(
          `[classifier] type=${questionType} repeatAsIncrement=${repeatAsIncrement}` +
            ` continuation=${continuation}`
        )

        /**
         * 知识库命中检测。
         *
         * 用户反馈「AI 答的和资料库里存的不一样」，实测（kb-fidelity-main.js）
         * 确认了两层原因：没勾选知识库时资料库压根没进 prompt；勾选了也会被
         * 题型字数上限压成摘要。这里负责第二层：命中后放宽预算并要求按条目要点答。
         *
         * 只查标题和「正文原样包含问题」，不做语义匹配——宁可漏判，不可误判。
         */
        /**
         * 「请简单介绍一下自己」要的是 60 秒版。
         *
         * 只认明确的简短指令：裸「介绍」不算。判定放在调用点是因为
         * `buildSystemPrompt` 拿不到原句，只有题型。
         *
         * 光在提示词里写「≤250」不够：命中知识库时「覆盖条目每个要点」
         * 会压过它，实测仍写出 446 字。所以这里同时把预算压到 250，
         * 由 `trimToCharBudget` 兜底——提示词负责「想写短」，裁剪负责「必须短」。
         */
        const shortVersion = /(简单|简短|简要|一句话|快速)/.test(askedQuestion)

        const activeKBIds = session?.activeKBIds ?? []
        /**
         * 追问补全：把上一题的问题拼进来**只用于匹配**。
         *
         * 「那它有什么缺点」「这个有什么好处」这种问法离开上一题就是无意义的字符串，
         * 实测（`_qa/kb-match-10rounds.ts` G5）靠这一步能把追问的命中从 2/6 提到 6/6。
         *
         * 注意 `matchQuery` 绝不能进 prompt——`userPrompt` 用的仍是原始 `question`。
         */
        const matchQuery = buildMatchQuery(
          askedQuestion,
          continuation ? anchorQuestion : previousQuestion
        )
        /**
         * 检索用的规范串：追问补全之后再过一遍归一化。
         *
         * 补进来的上一题是**原始转写**（可能带「全单」这类错词），
         * 不重新归一化会让刚修好的错词从上一题重新漏进来。
         */
        const normalizedMatchQuery = normalizeInterviewQuery(matchQuery).normalized
        /**
         * 影子纠错：只记录疑似错词，question 原文一个字都不改——
         * 影子模式的价值是攒真机错例，任何自动替换都要等影子数据复核后再开。
         */
        const shadowChange = detectShadowCorrection(question)
        const shadowCorrection = shadowChange
          ? { original: shadowChange.from, corrected: shadowChange.to }
          : null
        if (shadowChange) {
          writeDiagLog(`[shadow_correction] ${shadowChange.from} -> ${shadowChange.to}`)
        }

        /**
         * 面试背景要提前算：岗位视角（前端 / 后端）参与知识库检索，
         * 而不只是参与提示词。放在 kbMatch 之后会出现「检索时还不知道
         * 这是前端岗」——正是「做过什么项目」答成储能优化的原因。
         */
        const sessionContext = buildSessionContext(sessionId)
        const roleLens = detectRoleLens(sessionContext)

        /**
         * HR 闲聊护栏：速答卡没接住的边缘问法，也不能被 400 字的长条目劫持。
         * 主修复在更上游的 rescueCards，这里只兜「正则没覆盖到」的那一层。
         */
        const hrGuard = isHrSmallTalk(normalizedQuery.normalized)
        if (hrGuard) writeDiagLog(`[kb_guard] HR 闲聊题跳过知识库检索`)
        const kbMatch = hrGuard
          ? null
          : findKbMatch(matchQuery, services.database.listKnowledgeBases(), activeKBIds, {
              enableBM25: services.settings.get('enableBM25'),
              role: roleLens,
              normalizedQuery: normalizedMatchQuery
            })
        if (kbMatch) {
          writeDiagLog(
            `[kb_match] via=${kbMatch.via} src=${kbMatch.matchSource} kb=${kbMatch.kbName} entry=${kbMatch.entryTitle}` +
              ` chars=${kbMatch.entryChars}${matchQuery === askedQuestion ? '' : ' ctx=yes'}` + (roleLens ? ` role=${roleLens}` : '')
          )
        }

        /**
         * 逐字作答：命中标了 `verbatim` 的条目时，直接输出正文，不经过模型。
         *
         * 为什么必须绕开模型：命中知识库的默认路径是「按要点重讲」，
         * 提示词允许改写口语化、也会按题型字数放宽或压缩——自我介绍这类
         * 逐字打磨过的稿子，走这条路一定会变。只有跳过模型才能保证一字不差。
         *
         * 打字机效果仍然保留：分片推 token。一次性推整段会让提示板闪一下，
         * 用户会以为界面卡了。
         */
        const matchedEntry = kbMatch
          ? (services.database
              .listKnowledgeBases()
              .find((kb) => kb.id === kbMatch.kbId)
              ?.entries.find((entry) => entry.id === kbMatch.entryId) ?? null)
          : null
        if (!skipShortcuts && isVerbatimEntry(matchedEntry)) {
          const text = String(matchedEntry!.content).trim()
          writeDiagLog(
            `[kb_verbatim] entry=${matchedEntry!.title} chars=${countAnswerChars(text)}`
          )
          const signal = beginAskRequest()
          try {
            // 逐字稿直出同样是「答案上屏」，先让提示板进阅读锁定态；直推避免长稿拖延 75–150ms
            broadcastToAll('ai:firstToken', { requestId })
            if (!signal.aborted && text) {
              broadcastToAll('ai:token', { requestId, token: text })
            }
            if (signal.aborted) return { ok: true, skipped: true, reason: 'aborted' }

            let verbatimTurnId: string | undefined
            if (saveTurn && session && !session.endedAt) {
              const saved = services.database.addTurn(sessionId, {
                question,
                answer: text,
                speakerLabel: 'interviewer'
              })
              verbatimTurnId = saved?.id
              if (verbatimTurnId) {
                services.database.updateTurn(sessionId, verbatimTurnId, {
                  kbMatched: true,
                  shadowCorrection
                })
              }
            }
            broadcastToAll('ai:done', { requestId, text, turnId: verbatimTurnId })
            rememberAnswerForSpeaker(question, text)
            return { ok: true, text, turnId: verbatimTurnId }
          } finally {
            endAskRequest(signal)
          }
        }

        /**
         * 行为面题的内置避坑段落。
         *
         * 只在勾选了《面试避坑指南》时注入；段落由关键词选择，选不到就保持
         * 原提示词不变。资料放在 LENGTH 之后（见 buildSystemPrompt）。
         */
        const tipsPreset = findPresetByKind('interview-tips')
        const presetTip =
          questionType === 'behavioral' && tipsPreset && activeKBIds.includes(tipsPreset.id)
            ? selectInterviewTip(tipsPreset, matchQuery)
            : null
        if (presetTip) {
          writeDiagLog(`[preset_tip] title=${presetTip.title} chars=${presetTip.content.length}`)
        }

        const extraRules: string[] = []
        if (verdict.kind === 'social') {
          extraRules.push('这是寒暄或收尾，用一句不超过 20 字的话回应，不要展开。')
        }
        /**
         * 纯追问：题型已经继承上一题，这里补的是「怎么接」。
         * 不写清楚的话，模型会当成一个新问题重新开头，或者干脆只应一句「还有一点」。
         */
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
          /**
           * 整段交付型的题（自我介绍 / 项目讲述）被重复问：当成「再讲一遍」，
           * 不是「补一句」。只要求换切入顺序，避免逐字复读显得像机器人。
           */
          extraRules.push(
            `对方又让你讲一次「${repeated.question}」。这次要**完整重讲一遍**，` +
              '不是补充：换一个切入顺序（比如先讲结论再讲项目），但覆盖的信息量要和标准答案相当，' +
              '不要只说「补充一点」。'
          )
        }

        /**
         * 双轨事实的圆场/兜底。
         *
         * 只有两种情况下注入，且都贴在**用户消息末尾**（system 的静态前缀一个字节不动）：
         *   · A 上一题留了口述且与建议稿几乎不重合 → 顺着口述圆场；
         *   · B 上一题没有口述，当前又是一句模糊追问 → 用可替换主语的通用结构。
         *
         * 放在 extraRules 里而不是 system prompt：它是**这一题**的临时约束，
         * 进 system 会让同一场每题的 system 尾部都不同，白白丢掉尾部可缓存段。
         */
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
          writeDiagLog(
            `[split_brain] mode=${mode} prev=${JSON.stringify(recentTurns.at(-1)?.question ?? '')}` +
              ` spoken=${JSON.stringify((recentTurns.at(-1)?.actualSpokenAnswer ?? '').slice(0, 40))}`
          )
          extraRules.push(splitBrainGuard.trim())
        }

        /**
         * 实时语音容错铁律 —— 放在 extraRules 的**最后**。
         *
         * 前面几条都是「这一题的临时约束」，这条是全局底噪，压在最后才不会被
         * 上面那些具体指令冲淡。它治的是模型面对半句话时的本能反应：先反问确认。
         * 现场语音里半句和隐式陈述是常态（「那性能这块…」「带我过一下 Y」），
         * 反问一句「您是指…」在真实面试里的代价远高于按最可能的意思直接答错。
         */
        extraRules.push(
          '【实时语音容错铁律】若面试官的话是残缺半句（如「那性能这块…」）或隐式陈述' +
            '（如「带我过一下 Y」），直接当作完整提问切入核心作答。严禁输出' +
            '「为了确保理解正确，您是指…」这种废话反问，这会导致面试直接社死。'
        )

        /**
         * 口播格式压在**最末** —— 2026-11-30 第二轮 64 题 live 实测：
         * system 侧已经写了首句 25 字、禁 Markdown 序号、禁代码围栏，仍然 7 题写「1.」、
         * 3 题开 ``` 围栏（#58 一千七百多字）、15 题首句超 45 字。
         * user message 贴着题面、服从度最高，所以把这三条放在整个 extraRules 的末尾当最后一道闸。
         */
        extraRules.push(ORAL_FORMAT_LINE)

        const codeLanguage = detectPrimaryCodeLanguage(sessionContext)
        /**
         * 「你有看过哪一些啊？」这类 8 字追问，宾语只存在于上一题。
         *
         * 只补一句 `【承接上题：看过哪些技术源码】`，不重写题面：
         *   · 题型判定、字数预算、显式分项都用**原句**（前缀里带着上一题的
         *     「区别 / 原理」会把这些判定全部带偏）；
         *   · 前缀只贴在提示词最外层，模型看到的是「主语 + 原问法」，
         *     答出来的东西才对得上话题。
         */
        const subjectPrefix = buildSubjectPrefix(
          askedQuestion,
          continuation ? anchorQuestion : previousQuestion
        )
        if (subjectPrefix) {
          writeDiagLog(`[subject] inherit=${subjectPrefix} question=${askedQuestion}`)
        }
        /**
         * 回答语言：先按「显式请求 / 会话覆盖 / 自动跟随面试官」解析出本题语言，
         * 再把解析结果交给 prompt。设置里的 asrLanguage 可为 'auto'（跟随面试官）。
         */
        const appLanguageCode = services.settings.get('language') === 'en' ? 'en-US' : 'zh-CN'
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
          services.settings.get('asrLanguage') || 'zh-CN',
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
        /**
         * token 预算与提示词里的字数上限同向，映射表在 shared/promptTypes.ts。
         * 寒暄再压一道 120 的上限：social 里可能夹着收尾话，题型却判成 general。
         *
         * 命中知识库时按放宽后的字数反推 token：不跟着放，答案会在 token 层
         * 先被截断，提示词里的新预算等于白写。
         */
        /**
         * 追问越深预算越短：首轮 100%、二次 50%、三次及以后 30%；质疑面约 140 字。
         * 只改字数行，不动 prompt 布局（KV 收益另议）。
         */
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
          writeDiagLog(
            `[multi_part] type=${questionType} parts=${explicitPartCount} ` +
              `tech=${hasNamedTech ? 'yes' : 'no'} budget=${baseCharBudget}`
          )
        }
        const charBudget = decayedCharBudget(baseCharBudget, followupDepth, challenged)

        /**
         * 面试环节分档：HR 日常题 100 字、技术深水区 180 字。
         *
         * 只压字数、不改题型，所以 QUESTION_BUDGETS / LENGTH_INSTRUCTIONS 的
         * 既有断言和 KV 静态前缀都不受影响。与追问衰减叠加时取更小值。
         */
        const register = classifyInterviewRegister(askedQuestion, questionType)
        const registerCap =
          register === 'hr_daily'
            ? HR_DAILY_MAX_CHARS
            : register === 'tech_deep'
              ? TECH_DEEP_MAX_CHARS
              : undefined
        const effectiveCharBudget =
          registerCap !== undefined ? Math.min(charBudget, registerCap) : charBudget
        /**
         * 调用方显式给的硬上限优先于一切推导：它是「这一轮就是要这么短」，
         * 而 depth/challenged/register 都是猜的意图。
         */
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
          writeDiagLog(
            `[budget] depth=${followupDepth} challenged=${challenged} register=${register}` +
              ` base=${baseCharBudget} -> ${cappedBudget}` +
              (typeof budgetCap === 'number' ? ` cap=${budgetCap}` : '')
          )
        }
        const baseTokens = maxTokensFor(questionType)
        const maxTokens =
          verdict.kind === 'social'
            ? Math.min(120, baseTokens)
            : budgetOverride !== undefined
              ? Math.max(200, Math.min(baseTokens, Math.ceil(cappedBudget * 2.5)))
              : kbMatch
                ? Math.max(baseTokens, Math.ceil(charBudget * 2.5))
                : baseTokens

        /**
         * 会话级证据账本（状态层）。
         *
         * 从本场**所有** turn 重建，而不是维护一份内存状态：
         *   · 进程重启、切会话、导出复盘都不依赖残留内存；
         *   · 计数天然正确（同一锚点说过几次，答案里就在几次）。
         *
         * 只喂 `anchors` 的标签，不喂计数——模型需要知道「哪些说过了」，
         * 不需要知道「说过几次」，后者只会诱导它自我评价。
         */
        const evidenceLedger = createEvidenceLedger(session?.turns ?? [])
        const alreadyMentioned = evidenceLedger.anchors.map((anchor) => anchor.label)
        if (alreadyMentioned.length >= 3) {
          writeDiagLog(
            `[evidence] anchors=${evidenceLedger.size} repeated=${evidenceLedger.repeated.length} ` +
              `inject=${Math.min(alreadyMentioned.length, 12)}`
          )
        }

        /**
         * 知识库注入规划（R6 最小版）：小库整库进前缀（缓存全命中、最省），
         * 大库只送相关的 5 条并挪到动态段末尾（否则每题都从库那一段开始失配）。
         * 判定口径与「是否命中」解耦：命中结论仍由上面的 `findKbMatch` 给。
         *
         * 开关由设置项 `kbRetrievalEnabled` 决定，**默认关闭**：小库下整库进前缀的
         * KV 缓存命中率 98.4% 高于检索化的 71.7%，且不存在「选错条目」的风险。
         * 详见 `_qa/kv-cache-poc` 实测与 types.ts 里该字段的注释。
         */
        const kbPlan = planKbInjection({
          knowledgeBases: services.database.listKnowledgeBases(),
          activeIDs: activeKBIds,
          question: matchQuery,
          mustInclude: kbMatch ? { kbId: kbMatch.kbId, entryId: kbMatch.entryId } : null,
          enabled: services.settings.get('kbRetrievalEnabled')
        })
        if (kbPlan.reason === 'retrieved') {
          writeDiagLog(
            `[kb_retrieval] top=${kbPlan.selected.length}/${kbPlan.totalEntries} chars=${kbPlan.totalChars}`
          )
        }

        /**
         * 预置答案（移植原版 `PreparedAnswers.cs`）。
         *
         * 和知识库注入是**两条独立的通路**，各自解决不同的问题：
         *  - 知识库段说的是「这些是相关资料，按要点讲」；
         *  - 预置答案段说的是「这几条是你提前写好的稿子，照这个说，别改写」。
         *
         * 为什么不是把稿子塞进知识库段：知识库段整段定性为「参考资料」（可以重讲），
         * 而用户逐字打磨过的自我介绍恰恰不能重讲。两种诉求没法用一句话同时表达，
         * 所以原版单独开了一段，这里沿用。
         *
         * 只在库里有「问 + 答」结构时才出现（`entryToPrepared` 抽不出来就是空），
         * 所以对纯资料型知识库零影响。
         */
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
          writeDiagLog(
            `[prepared] candidates=${preparedCandidates.length} picked=${prepared.length} chars=${preparedBlock.length}`
          )
        }

        /**
         * 长稿要留出输出空间。
         *
         * 稿子四五百字、模型照抄时按 token 走（中文 1 字 ≈ 0.6 token 起），
         * 沿用题型预算（技术题 baseTokens 偏小）会在句子中间被截断 ——
         * 截断的稿子比「按要点重讲」更糟，用户会以为模型坏了。
         * 口径沿用原版：最长答案 × 1.4 + 150，上限 1600，不低于基础值。
         */
        const answerMaxTokens = recommendedMaxTokens(prepared, maxTokens)

        const systemPrompt = withAnswerOnlyMode(
          appendCandidateVoiceContext(
            buildSystemPrompt({
            context: sessionContext,
            knowledgeBases: kbPlan.knowledgeBases,
            activeIDs: kbPlan.activeIDs,
            kbPlacement: kbPlan.placement,
            recentTurns,
            // 显式限制知识库注入量：缺省值也在 buildSystemPrompt 内兜底，
            // 这里写明是为了让「上限是多少」在调用点一眼可见。
            kbLimits: DEFAULT_KB_LIMITS,
            onKbTruncated: notifyKbTruncated,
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
            buildCandidateVoiceContext(services.asr.getCandidateContextEntries())
          ),
          services.settings.get('answerOnlyMode')
        )

        const config = currentAPIConfig()
        const signal = beginAskRequest()

        /**
         * 全局重试预算：这条提问下所有「再问模型一次」共享同一个计数器。
         *
         * 下游有三处独立重试（clarification / continuation / completion），
         * 原先各自只限自己 1 次、互不知情，顺序执行时可以叠加成 4 次请求。
         * 按单次 8 秒算，面试官要干等半分钟以上——这比「答案略短」严重得多。
         * 详见 `shared/retryBudget.ts` 的取舍说明。
         */
        const retryBudget = createRetryBudget()
        const spendRetry = (reason: RetryReason): boolean => {
          if (!retryBudget.spend()) {
            writeDiagLog(
              `[retry_budget] skip=${reason} used=${retryBudget.used}/${MAX_TOTAL_RETRIES}`
            )
            return false
          }
          return true
        }

        const fsm = new AnswerPipelineFSM()
        const batcher = new TokenBatcher({ requestId })
        const temp = answerTemperature()
        const retryDeadlineAt = askStartedAt + 45_000
        let lastScreenText = ''
        const syncScreen = (text: string): void => {
          if (text === lastScreenText) return
          lastScreenText = text
          batcher.flush()
          broadcastToAll('ai:replace', { requestId, text })
        }
        const retryCtx = {
          config,
          systemPrompt,
          userPrompt,
          answerMaxTokens,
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
          log: writeDiagLog
        }
        try {
          fsm.beginStream()
          let answer = await streamResponse(config, systemPrompt, userPrompt, answerMaxTokens, {
            onToken: (token) => {
              fsm.recordToken(token)
              batcher.push(token)
            },
            signal,
            cacheLabel: questionType,
            temperature: temp,
            onTruncated: () => {
              fsm.markTruncated()
            }
          })
          batcher.flush()
          lastScreenText = fsm.emittedText
          fsm.beginVerify()

          answer = await runClarificationRetry(answer, retryCtx)

          if (continuation) {
            answer = await runContinuationRetry(answer, previousTurn?.answer ?? '', retryCtx)
          }

          if (signal.aborted) {
            fsm.abort()
            batcher.cancel()
            writeDiagLog(
              `[answer_aborted] type=${questionType} chars=${countAnswerChars(answer)}`
            )
            broadcastToAll('ai:done', { requestId, text: '', aborted: true })
            return { ok: false, aborted: true }
          }

          const { answer: finalAnswer, wasTrimmed } = await runAnswerPostProcess({
            answer,
            questionType,
            register,
            explicitPartCount,
            finalCharBudget,
            hasHardBudgetCap,
            skipShortcuts,
            retryCtx,
            syncScreen,
            log: writeDiagLog
          })
          answer = finalAnswer

          fsm.beginCommit()
          writeDiagLog(
            `[answer] type=${questionType} chars=${countAnswerChars(answer)}` +
              ` max=${finalCharBudget || 'none'} trimmed=${wasTrimmed ? 'yes' : 'no'}` +
              (kbMatch ? ' kb=yes' : '') +
              (fsm.stoppedByLength ? ' server_truncated=yes' : '')
          )

          writeDiagLog(
            `[timing] type=${questionType} prep=${fsm.promptReadyAt - askStartedAt}` +
              ` prompt=${systemPrompt.length + userPrompt.length}` +
              ` first=${fsm.firstTokenAt ? fsm.firstTokenAt - askStartedAt : -1}` +
              ` total=${Date.now() - askStartedAt}`
          )

          /**
           * 口头禅观测：只统计、默认不重写。
           * 超过阈值写一条诊断日志（含词、次数、题型），不额外发请求。
           * 真要自动重写时再加设置项——现在加等于给一个永不生效的开关。
           */
          const overused = findOverusedFillers(answer)
          if (overused.length > 0) {
            writeDiagLog(
              `[filler_overuse] type=${questionType} ` +
                overused.map((item) => `${item.word}=${item.count}`).join(' ')
            )
          }

          let turnId: string | undefined
          // 重新查库：流式期间可能已结束面试、删除会话或切换 dataDir
          const liveSession = services.database.listSessions().find((item) => item.id === sessionId)
          if (saveTurn && liveSession && !liveSession.endedAt) {
            const savedTurn = services.database.addTurn(sessionId, {
              question,
              answer,
              speakerLabel: 'interviewer'
            })
            turnId = savedTurn?.id
            // 复盘报告要知道这道题有没有命中资料库
            if (turnId) {
              services.database.updateTurn(sessionId, turnId, {
                kbMatched: Boolean(kbMatch),
                shadowCorrection,
                /**
                 * 只写 `true`，不写 `false`：老数据没有这个字段，
                 * 无谓地写 false 会让 `git diff` 式比对看不出「哪些轮真被截断」。
                 * 长度截断的答案仍然落库（前面几轮的字是真实产出、对复盘有用），
                 * 只是下一轮历史里不会把它当完整回答重放 —— 见 `renderHistoryTurn`。
                 */
                ...(fsm.stoppedByLength ? { isTruncated: true } : {})
              })
            }
          }
          fsm.complete()
          batcher.flush()
          broadcastToAll('ai:done', { requestId, text: answer, turnId })
          rememberAnswerForSpeaker(question, answer)
          return { ok: true, text: answer, turnId }
        } catch (error) {
          fsm.abort()
          batcher.cancel()
          const message = error instanceof Error ? error.message : 'AI 调用失败'
          const liveSessionOnErr = services.database
            .listSessions()
            .find((item) => item.id === sessionId)
          if (fsm.emittedText.trim() && saveTurn && liveSessionOnErr && !liveSessionOnErr.endedAt) {
            try {
              const truncatedTurn = services.database.addTurn(sessionId, {
                question,
                answer: fsm.emittedText.trim(),
                speakerLabel: 'interviewer'
              })
              if (truncatedTurn?.id) {
                services.database.updateTurn(sessionId, truncatedTurn.id, {
                  isTruncated: true,
                  kbMatched: Boolean(kbMatch),
                  shadowCorrection
                })
                writeDiagLog(
                  `[truncated] type=${questionType} chars=${countAnswerChars(fsm.emittedText)}` +
                    ` reason=${JSON.stringify(message.slice(0, 40))}`
                )
              }
            } catch (saveError) {
              writeDiagLog(
                `[truncated] save-failed ${saveError instanceof Error ? saveError.message : ''}`
              )
            }
          }
          broadcastToAll('ai:done', { requestId, text: '', error: message })
          return { ok: false, error: message }
        } finally {
          endAskRequest(signal)
        }
      },
      // 只有真的写入了一轮问答才通知其它窗口刷新；报错分支没有改数据，不必惊动界面
      (result) => Boolean((result as { turnId?: string } | null)?.turnId)
    )
  )

  /** 截图问答：把截图交给多模态模型分析 */
  ipcMain.handle(
    'ai:askScreenshot',
    mutatingAsync(
      DATA_CHANGED,
      async (
        _event,
        payload: {
          requestId: string
          sessionId: string
          imageDataUrl: string
          question?: string
          saveTurn?: boolean
        }
      ) => {
        const { requestId, sessionId, imageDataUrl, question, saveTurn = true } = payload
        const config = currentAPIConfig()
        const meta = PROVIDERS[config.provider]

        // 按「服务商 + 具体模型」判定，别按服务商一刀切：DeepSeek 的 flash 能看图、
        // v4-pro 不能。判定发生在发请求之前，避免把图片发给纯文本模型再吃 400。
        if (!modelSupportsVision(config.provider, config.model)) {
          const message =
            `${meta.shortLabel} 的当前模型「${config.model}」不支持图片输入。` +
            `请在「设置 → API 配置」里换成支持识图的模型（DeepSeek 请选 deepseek-flash），` +
            `或改用 OpenAI / Claude / Gemini / 火山方舟 / Ollama 的多模态模型。`
          broadcastToAll('ai:done', { requestId, text: '', error: message })
          return { ok: false, error: message }
        }

        const session = services.database.listSessions().find((item) => item.id === sessionId)

        /**
         * 截图问答同样走检索规划，否则大库用户在两条链路里会得到不一致的资料量。
         *
         * 差异只在 `mustInclude`：这条链路没有 `findKbMatch` 的命中结论
         * （question 是可选的，常常只有图），所以只按题面词做相关性排序。
         * 提示词本身仍用截图专用的 `buildStructuredTechnicalSystemPrompt`。
         */
        const shotPlan = planKbInjection({
          knowledgeBases: services.database.listKnowledgeBases(),
          activeIDs: session?.activeKBIds ?? [],
          question: question?.trim() ?? '',
          mustInclude: null,
          enabled: services.settings.get('kbRetrievalEnabled')
        })
        if (shotPlan.reason === 'retrieved') {
          writeDiagLog(
            `[kb_retrieval] source=screenshot top=${shotPlan.selected.length}/${shotPlan.totalEntries} ` +
              `chars=${shotPlan.totalChars}`
          )
        }

        const systemPrompt = buildStructuredTechnicalSystemPrompt({
          context: buildSessionContext(sessionId),
          knowledgeBases: shotPlan.knowledgeBases,
          activeIDs: shotPlan.activeIDs,
          kbLimits: DEFAULT_KB_LIMITS,
          onKbTruncated: notifyKbTruncated,
          // 仅答案模式下截图链路也走「只给答案」，否则 STRICT RULES 里的
          // 「思路/步骤/代码/复杂度」会把 answer-only 冲掉（上游 2b5765d 修的就是这个）。
          answerOnly: Boolean(services.settings.get('answerOnlyMode'))
        })

        const signal = beginAskRequest()
        const batcher = new TokenBatcher({ requestId })
        try {
          const image = splitDataUrl(imageDataUrl)
          const promptText =
            question?.trim() ||
            '请识别这张截图中的题目或内容，并给出适合面试现场讲解的答案。'

          const answer = await streamResponse(
            config,
            systemPrompt,
            promptText,
            1400,
            {
              onToken: (token) => batcher.push(token),
              signal
            },
            image
          )
          batcher.flush()

          let turnId: string | undefined
          // 重新查库：流式期间可能已结束面试、删除会话或切换 dataDir
          const liveSession = services.database.listSessions().find((item) => item.id === sessionId)
          if (saveTurn && liveSession && !liveSession.endedAt) {
            const turn = services.database.addTurn(sessionId, {
              question: question?.trim() || '［截图问答］',
              answer,
              speakerLabel: 'interviewer'
            })
            turnId = turn?.id
            // 截图异步落盘为独立文件，JSON 里只存相对路径（BUG-02）
            if (turn) {
              const rel = await services.shots.saveAsync(turn.id, imageDataUrl)
              if (rel) services.database.setTurnScreenshot(sessionId, turn.id, rel)
            }
          }
          broadcastToAll('ai:done', { requestId, text: answer, turnId })
          rememberAnswerForSpeaker(question, answer)
          return { ok: true, text: answer, turnId }
        } catch (error) {
          batcher.cancel()
          const message = error instanceof Error ? error.message : '截图问答失败'
          broadcastToAll('ai:done', { requestId, text: '', error: message })
          return { ok: false, error: message }
        } finally {
          endAskRequest(signal)
        }
      },
      (result) => Boolean((result as { turnId?: string } | null)?.turnId)
    )
  )

  /** 公司调研：抓官网 → 交给模型总结 */
  ipcMain.handle(
    'ai:researchCompany',
    async (_event, payload: { companyName?: string; url?: string }) => {
      /**
       * 一个输入框，两种走法：
       *   以 http(s) 开头 → 当作官网地址，抓那一页（老行为，不花钱、不需要搜索 Key）
       *   其它           → 当作公司名，联网检索
       *
       * 自动识别而不是让用户选，是因为用户分不清这两者的区别——
       * 他要的是「生成一份公司调研」，不是「选择抓取方式」。
       */
      const raw = String(payload?.companyName ?? payload?.url ?? '').trim()
      if (!raw) throw new Error('请填写公司名称或官网地址')

      const isUrl = /^https?:\/\//i.test(raw)
      let material: string
      let title: string

      if (isUrl) {
        const page = await fetchUrl(raw)
        material = `公司官网内容：\n\n${page.text.slice(0, 12_000)}`
        title = page.title
      } else {
        const provider = services.settings.get('searchProvider')
        /**
         * Key 的取法：先找专门给搜索配的，没有再复用当前模型服务商的。
         * 默认模型就是 DeepSeek，所以绝大多数用户什么都不用配就能用。
         */
        const apiKey =
          services.secrets.read(`search-api-key-${provider}`) ||
          (provider === 'deepseek' ? services.secrets.read('api-key-deepseek') : '')
        const hits = await searchWeb(`${raw} 公司 业务 产品 融资 新闻`, {
          provider,
          apiKey,
          count: 6
        })
        if (hits.length === 0) {
          throw new Error(
            `没有搜到「${raw}」的公开资料。可以换一个更完整的公司全名，或者直接填官网地址。`
          )
        }
        writeDiagLog(`[research] search provider=${provider} company=${raw} hits=${hits.length}`)
        material = formatSearchMaterial(raw, hits)
        title = raw
      }

      const summary = await callAIModel(
        currentAPIConfig(),
        buildCompanyResearchSystemPrompt(isUrl),
        material,
        1200
      )

      /**
       * 空壳摘要不要写进输入框。
       *
       * 2026-10-20 真实会话里，调研框被填成了「资料未提及具体公司信息，无法完成摘要。」
       * 这一句随后又被拼进「面试背景」进系统提示词——等于告诉模型「这家公司没资料」，
       * 比留空更糟。检索到东西但总结不出公司信息，说明搜到的是同名的别家，
       * 这种情况应当明确报错并给出下一步，而不是交一份看起来成功的空结果。
       */
      const useless =
        summary.trim().length < 40 ||
        /资料未提及|无法完成摘要|未(提供|给出|包含).{0,6}公司信息|没有(找到|搜到).{0,6}(相关|公司)?(资料|信息)/.test(
          summary
        )
      if (useless) {
        throw new Error(
          `没能从${isUrl ? '这个页面' : `「${raw}」的搜索结果`}里读出这家公司的信息。` +
            '可以换一个更完整的公司全名，或者直接填公司官网地址再试一次。'
        )
      }
      return { title, summary }
    }
  )

  /**
   * 一键备战：按 JD + 勾选的知识库生成热词与押题。
   * 押题写进固定名字的知识库，并标注「AI 推测，非资料原文」；
   * 同名的已有条目跳过，不覆盖用户资料。
   */
  ipcMain.handle(
    'ai:prepPlan',
    mutatingAsync(
      DATA_CHANGED,
      async (
        _event,
        payload: { role?: string; jd?: string; company?: string; kbIds?: string[] }
      ) => {
        const role = String(payload?.role ?? '').trim()
        const jd = String(payload?.jd ?? '').trim()
        const company = String(payload?.company ?? '').trim()
        if (!role && !jd) throw new Error('请先填写目标岗位或 JD')

        const kbIds = Array.isArray(payload?.kbIds)
          ? payload.kbIds.filter((id) => typeof id === 'string')
          : []
        const digest = services.database
          .listKnowledgeBases()
          .filter((kb) => kbIds.includes(kb.id))
          .map(
            (kb) =>
              `【${kb.name}】` +
              kb.entries
                .slice(0, 30)
                .map((entry) => entry.title || entry.content.slice(0, 30))
                .join('、')
          )
          .join('\n')
          .slice(0, 4000)

        const systemPrompt = [
          '你是面试准备助手。根据岗位、JD 与已有资料，输出**严格的 JSON**，不要解释、不要 Markdown 围栏。',
          '结构：{"hotwords":["中英术语"],"qa":[{"question":"高概率面试问题","answer":"可直接口述的中文答案"}]}',
          'hotwords 最多 30 条，挑 JD 里的核心技术名词、工具、指标，中英对照写成 中文=English；',
          'qa 最多 12 条，答案 150-300 字，只基于已有资料和 JD，不要编造项目或数字。'
        ].join('\n')
        const userPrompt = [
          `岗位：${role || '（未填）'}`,
          `JD：${jd.slice(0, 4000) || '（未填）'}`,
          `公司：${company || '（未填）'}`,
          digest ? `已有资料标题：\n${digest}` : '',
          '只输出 JSON。'
        ]
          .filter(Boolean)
          .join('\n\n')

        let raw = ''
        await streamResponse(currentAPIConfig(), systemPrompt, userPrompt, 1800, {
          onToken: (token) => {
            raw += token
          }
        })
        const plan = parsePrepPlan(raw)

        let kb = services.database.listKnowledgeBases().find((item) => item.name === PREP_KB_NAME)
        if (!kb) {
          kb = services.database.createKnowledgeBase(PREP_KB_NAME, '一键备战生成的押题，内容为 AI 推测，不是资料原文')
        }
        const titles = new Set(kb.entries.map((entry) => entry.title.trim()))
        let added = 0
        for (const item of plan.qa) {
          if (titles.has(item.question)) continue
          services.database.addEntry(kb.id, {
            title: item.question,
            content: `${PREP_KB_MARK}\n${item.answer}`,
            source: 'ai-prep'
          })
          titles.add(item.question)
          added += 1
        }
        return { ok: true, hotwords: plan.hotwords, added, kbId: kb.id, kbName: kb.name }
      }
    )
  )

  /**
   * 一键生成自我介绍：只读取勾选的内置方法论 + 用户填写的简历与 JD。
   *
   * 方法论放在 user message，system 前缀保持稳定；换资料不会破坏缓存前缀。
   */
  ipcMain.handle(
    'ai:generateIntro',
    async (
      _event,
      payload: { jd?: string; resume?: string; activeKBIds?: string[] }
    ) => {
      const jd = String(payload?.jd ?? '').trim()
      const resume = String(payload?.resume ?? '').trim()
      if (!jd) throw new Error('请先填写岗位 JD')
      if (!resume) throw new Error('请先填写候选人简历')

      const preset = findPresetByKind('self-intro')
      if (!preset) throw new Error('没有找到内置资料 01_self_intro.md')
      if (!preset.ready) throw new Error('内置资料《自我介绍方法论》尚未填入内容')

      const activeKBIds = Array.isArray(payload?.activeKBIds) ? payload.activeKBIds : []
      if (!activeKBIds.includes(preset.id)) {
        throw new Error('请先在准备页勾选内置资料《自我介绍方法论》')
      }

      const { system, user } = buildSelfIntroPrompt({
        methodology: preset.content,
        resume,
        jd
      })
      let text = (await callAIModel(currentAPIConfig(), system, user, 900)).trim()
      let chars = countAnswerChars(text)
      /**
       * 真实冒烟里同一提示词出现过 276 字和 335 字两版；335 字已经不像 1 分钟口播。
       * 超过 300 字才重试一次，并要求保留四段结构；重试仍超长就保留结果，不无限循环。
       */
      if (chars > 300) {
        const retryUser =
          `${user}\n\n上一版 ${chars} 字，超过 280 字上限。` +
          '请压缩到 220–280 字，保留教育背景、相关经历、岗位匹配、个人性格四个部分，不要删掉任何一段，只输出正文。'
        const retryText = (await callAIModel(currentAPIConfig(), system, retryUser, 900)).trim()
        if (retryText) {
          text = retryText
          chars = countAnswerChars(text)
        }
      }
      if (!text) throw new AIError('模型返回为空，请稍后重试。')
      writeDiagLog(`[preset_intro] chars=${chars}`)
      return { ok: true, text, chars }
    }
  )

  /**
   * 简历分析：一次性离线分析，不写库、不进答题链路。
   *
   * 与 `ai:prepPlan` 分工不同——备战按 JD 猜题并写进知识库；这里只按简历找
   * 「会被追问答不上来」的地方，结果只回给准备页展示，写不写资料由用户决定。
   * 因为不参与答题，system prompt 是独立一份，不会碰到答题链路的静态前缀缓存。
   */
  ipcMain.handle(
    'ai:analyzeResume',
    async (_event, payload: { resume?: string; jd?: string; role?: string }) => {
      const resume = String(payload?.resume ?? '').trim()
      const jd = String(payload?.jd ?? '').trim()
      const role = String(payload?.role ?? '').trim()
      if (!resume) throw new Error('请先填写候选人简历')
      if (resumeTooShort(resume)) {
        throw new Error(
          `简历太短（不足 ${RESUME_MIN_CHARS} 字），分析出来只能靠猜，请先补充项目与量化结果`
        )
      }

      const systemPrompt = [
        '你是资深技术面试官，同时替候选人看简历。任务是找出这份简历在真实面试里会被问穿的地方，不做鼓励式点评、不写套话。',
        '输出严格的 JSON，不要解释文字、不要 Markdown 围栏。结构：',
        '{"positioning":"一句话定位：经验年限 + 主攻方向 + 最强的一块，不超过 40 字",',
        ' "strengths":[{"point":"强项","evidence":"简历里支撑它的原句"}],',
        ' "gaps":[{"gap":"JD 明确要求但简历没有的东西","cover":"被问到时怎么答，1-2 句"}],',
        ' "probes":[{"anchor":"简历里最容易被追问的原句","question":"面试官可能怎么问","risk":"答不好会暴露什么"}]}',
        '硬约束：',
        `1) strengths 最多 ${ANALYSIS_STRENGTH_MAX} 条、gaps 最多 ${ANALYSIS_GAP_MAX} 条、probes 最多 ${ANALYSIS_PROBE_MAX} 条；没有就留空数组。`,
        '2) evidence 与 anchor 必须逐字摘自简历，不许改写、不许合并两句、不许编造；简历里找不到依据的强项不要写。',
        '3) probes 按「被追问概率 × 答不好代价」从高到低排，最危险的在最前面；同一个项目不要拆成两条。',
        '4) gaps 只能写 JD 里明确要求、简历里确实没有的，不要用「沟通能力」「学习能力」这类通用项凑数；没有 JD 时只写简历自身明显缺失的硬指标。',
        '5) 全部用中文；技术名词保留英文原文。'
      ].join('\n')

      const userPrompt = [
        `目标岗位：${role || '（未填）'}`,
        `岗位 JD：\n${jd.slice(0, 4000) || '（未填，只按简历本身分析）'}`,
        `候选人简历原文：\n${resume.slice(0, 6000)}`,
        '只输出 JSON。'
      ].join('\n\n')

      let raw = ''
      await streamResponse(currentAPIConfig(), systemPrompt, userPrompt, 1800, {
        onToken: (token) => {
          raw += token
        }
      })
      const analysis = parseResumeAnalysis(raw)
      writeDiagLog(
        `[resume_analysis] strengths=${analysis.strengths.length} gaps=${analysis.gaps.length} probes=${analysis.probes.length}`
      )
      return { ok: true, ...analysis }
    }
  )

  /**
   * 简历 PDF 上传：只做「字节 → 纯文本」，不碰分析。
   *
   * 为什么不让渲染进程给文件路径：Electron 从 32 起移除了 `File.path`，
   * 要用 `webUtils.getPathForFile` 才能拿到路径，而那个 API 只能在 preload 里对着
   * File 对象调用。直接把字节传过来更直接，也省得为一次上传开一个 preload 桥。
   *
   * 抽出来的文本回给渲染进程填进简历框——用户仍然可以手改，
   * 粘贴文本那条路一点都不变。
   */
  ipcMain.handle(
    'resume:extractPdf',
    async (_event, payload: { name?: string; data?: Uint8Array }) => {
      const name = String(payload?.name ?? 'resume.pdf')
      const data = payload?.data
      if (!data || !(data instanceof Uint8Array) || data.byteLength === 0) {
        throw new Error('没有收到文件内容，请重新选择文件')
      }
      const megabytes = data.byteLength / 1024 / 1024
      if (megabytes > RESUME_PDF_MAX_BYTES / 1024 / 1024) {
        throw new Error(
          `文件过大（${megabytes.toFixed(1)}MB），单份 PDF 上限 ${RESUME_PDF_MAX_BYTES / 1024 / 1024}MB`
        )
      }

      const result = await extractPdfText(data)
      const text = result.text.trim()
      /**
       * 扫描件（图片版简历）抽不到文字层，pdfjs 会返回空串。
       * 这里必须挡住：拿空文本去跑分析，模型只会把「没有内容」翻译成一份看着很专业的猜测。
       */
      if (text.length < RESUME_MIN_TEXT_CHARS) {
        throw new Error(
          text.length === 0
            ? '这份 PDF 里没有可提取的文字，可能是扫描件或图片版简历。请粘贴文本，或换一份带文字层的 PDF。'
            : `这份 PDF 只抽出 ${text.length} 个字，信息太少（可能是扫描件或排版把文字转成了图片）。请粘贴文本补充。`
        )
      }

      writeDiagLog(
        `[resume_pdf] name=${name} pages=${result.pages} chars=${text.length} truncated=${result.truncated}`
      )
      return {
        ok: true,
        text,
        chars: text.length,
        pages: result.pages,
        truncated: result.truncated,
        name
      }
    }
  )
}


