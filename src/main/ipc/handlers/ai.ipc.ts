import { logger } from '../../logger'
import { modelSupportsVision, PROVIDERS } from '../../../shared/providers'
import { planKbInjection } from '../../../shared/kbRetrieval'
import {
  buildScreenshotUserPrompt,
  extractQuestionSummaryFromAnswer,
  normalizeScreenshotPayload,
  type ScreenshotAskMode
} from '../../../shared/screenshotQueue'
import { storiesToVirtualKnowledgeBase } from '../../../shared/storyBank'
import { formatAiErrorMessage } from '../../../shared/errorMessage'
import type { AIProvider, APIConfig } from '../../../shared/types'
import { loadStarStories } from '../../store/v3Stores'
import { streamResponse, testConnection } from '../../ai'
import {
  buildStructuredTechnicalSystemPrompt,
  DEFAULT_KB_LIMITS,
  type KbTruncationInfo
} from '../../ai/prompts'
import { splitDataUrl } from '../../capture'
import {
  abortActiveAsk,
  beginAskRequest,
  endAskRequest,
  rememberAnswerForSpeaker,
  services,
  writeDiagLog
} from '../../container'
import {
  answerTemperature as readAnswerTemperature,
  apiConfigFor as buildApiConfigFor,
  buildSessionContext as buildSessionContextWithDb,
  currentAPIConfig as readCurrentAPIConfig,
  fallbackAPIConfigs as readFallbackAPIConfigs
} from '../../services/configBuilder'
import { runAskPipeline, type AskRequestPayload } from '../../services/answerPipeline/askService'
import {
  clearAllAnswerLanguageStates,
  clearAnswerLanguageState
} from '../../services/answerPipeline/contextStage'
import {
  analyzeResume,
  extractResumePdfText,
  generateSelfIntro,
  researchCompany,
  runPrepPlan
} from '../../services/prepService'
import { broadcastToAll } from '../../windows'
import { DATA_CHANGED, mutatingAsync } from '../guards'
import { TokenBatcher } from '../tokenBatcher'
import { handleTyped } from '../typedIpc'

export { clearAnswerLanguageState, clearAllAnswerLanguageStates }

const apiConfigFor = (provider: AIProvider): APIConfig => buildApiConfigFor(services, provider)
const currentAPIConfig = (): APIConfig => readCurrentAPIConfig(services)
const currentFallbackConfigs = (): APIConfig[] => readFallbackAPIConfigs(services)
const firstTokenTimeoutMs = (): number => Number(services.settings.get('fallbackFirstTokenTimeoutMs') ?? 4500)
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

function buildAskDeps() {
  return {
    listSessions: () => services.database.listSessions(),
    listKnowledgeBases: () => {
      const kbs = services.database.listKnowledgeBases()
      const starKb = storiesToVirtualKnowledgeBase(loadStarStories(services.database.getDataDir()))
      return starKb ? [...kbs, starKb] : kbs
    },
    addTurn: (
      sessionId: string,
      input: { question: string; answer: string; speakerLabel: 'interviewer' }
    ) => services.database.addTurn(sessionId, input),
    updateTurn: (sessionId: string, turnId: string, patch: Record<string, unknown>) =>
      services.database.updateTurn(sessionId, turnId, patch),
    buildSessionContext,
    getSettings: () => ({
      language: services.settings.get('language'),
      asrLanguage: services.settings.get('asrLanguage'),
      enableBM25: Boolean(services.settings.get('enableBM25')),
      kbRetrievalEnabled: Boolean(services.settings.get('kbRetrievalEnabled')),
      answerOnlyMode: Boolean(services.settings.get('answerOnlyMode'))
    }),
    getCandidateVoiceEntries: () => services.asr.getCandidateContextEntries(),
    getApiConfig: currentAPIConfig,
    getFallbackConfigs: currentFallbackConfigs,
    getFirstTokenTimeoutMs: firstTokenTimeoutMs,
    getTemperature: answerTemperature,
    stream: streamResponse,
    broadcast: (channel: string, payload?: unknown) => broadcastToAll(channel, payload),
    onKbTruncated: notifyKbTruncated,
    log: writeDiagLog,
    beginAskRequest,
    endAskRequest,
    rememberAnswerForSpeaker,
    createBatcher: (requestId: string) => new TokenBatcher({ requestId })
  }
}

export function registerAiHandlers(): void {
  handleTyped('ai:abort', () => {
    const aborted = abortActiveAsk()
    writeDiagLog(`[ipc] ai:abort aborted=${aborted}`)
    broadcastToAll('overlay:clear')
    return { ok: true, aborted }
  })

  handleTyped('ai:testConnection', async (_event, providerOverride?: string) =>
    testConnection(providerOverride ? apiConfigFor(providerOverride as AIProvider) : currentAPIConfig())
  )

  handleTyped(
    'ai:ask',
    mutatingAsync(
      DATA_CHANGED,
      async (_event, payload: AskRequestPayload) => runAskPipeline(payload, buildAskDeps()),
      (result) => Boolean((result as { turnId?: string } | null)?.turnId)
    )
  )

  handleTyped(
    'ai:askScreenshot',
    mutatingAsync(
      DATA_CHANGED,
      async (
        _event,
        payload: {
          requestId: string
          sessionId: string
          imageDataUrl?: string
          images?: string[]
          question?: string
          mode?: ScreenshotAskMode
          saveTurn?: boolean
        }
      ) => {
        const {
          requestId,
          sessionId,
          imageDataUrl,
          images,
          question,
          mode = 'solve',
          saveTurn = true
        } = payload
        const config = currentAPIConfig()
        const meta = PROVIDERS[config.provider]

        if (!modelSupportsVision(config.provider, config.model)) {
          const message =
            `${meta.shortLabel} 的当前模型「${config.model}」不支持图片输入。` +
            `请在「设置 → API 配置」里换成支持识图的模型（DeepSeek 请选 deepseek-flash），` +
            `或改用 OpenAI / Claude / Gemini / 火山方舟 / Ollama 的多模态模型。`
          broadcastToAll('ai:done', { requestId, text: '', error: message })
          return { ok: false, error: message }
        }

        let normalizedShots: { images: string[] }
        try {
          normalizedShots = normalizeScreenshotPayload({ imageDataUrl, images })
        } catch (error) {
          const message = error instanceof Error ? error.message : '截图校验失败'
          broadcastToAll('ai:done', { requestId, text: '', error: message })
          return { ok: false, error: message }
        }

        const session = services.database.listSessions().find((item) => item.id === sessionId)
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
          answerOnly: Boolean(services.settings.get('answerOnlyMode'))
        })

        const signal = beginAskRequest()
        const batcher = new TokenBatcher({ requestId })
        try {
          const parsedImages = normalizedShots.images.map((item) => splitDataUrl(item))
          const promptText = buildScreenshotUserPrompt(mode, normalizedShots.images.length, question)

          const answer = await streamResponse(
            config,
            systemPrompt,
            promptText,
            1600,
            {
              onToken: (token) => batcher.push(token),
              signal,
              fallbackConfigs: currentFallbackConfigs(),
              firstTokenTimeoutMs: firstTokenTimeoutMs(),
              onFallback: ({ from, to, reason }) => {
                writeDiagLog(`[fallback] source=screenshot from=${from} to=${to} reason=${JSON.stringify(reason.slice(0, 80))}`)
              }
            },
            parsedImages
          )
          batcher.flush()

          let turnId: string | undefined
          const turnLabel =
            mode === 'debug'
              ? '［截图排错］'
              : mode === 'architecture'
                ? '［架构设计］'
                : normalizedShots.images.length > 1
                  ? `［截图问答 ×${normalizedShots.images.length}］`
                  : '［截图问答］'
          // B2-1：题面回填 —— 用模型首行题干摘要替换占位符，确保口头追问不断链
          const resolvedQuestion =
            question?.trim() || extractQuestionSummaryFromAnswer(answer, turnLabel)
          const liveSession = services.database.listSessions().find((item) => item.id === sessionId)
          if (saveTurn && liveSession && !liveSession.endedAt) {
            const turn = services.database.addTurn(sessionId, {
              question: resolvedQuestion,
              answer,
              speakerLabel: 'interviewer'
            })
            turnId = turn?.id
            if (turn) {
              // 零 schema 变更：只落首张图作为代表截图
              const rel = await services.shots.saveAsync(turn.id, normalizedShots.images[0])
              if (rel) services.database.setTurnScreenshot(sessionId, turn.id, rel)
            }
          }
          broadcastToAll('ai:done', { requestId, text: answer, turnId })
          rememberAnswerForSpeaker(resolvedQuestion, answer)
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

  handleTyped('ai:researchCompany', async (_event, payload: { companyName?: string; url?: string }) =>
    researchCompany(payload)
  )

  handleTyped(
    'ai:prepPlan',
    mutatingAsync(
      DATA_CHANGED,
      async (_event, payload: { role?: string; jd?: string; company?: string; kbIds?: string[] }) =>
        runPrepPlan(payload)
    )
  )

  handleTyped(
    'ai:generateIntro',
    async (_event, payload: { jd?: string; resume?: string; activeKBIds?: string[] }) => {
      try {
        return await generateSelfIntro(payload)
      } catch (error) {
        throw new Error(formatAiErrorMessage(error, '生成自我介绍失败，请检查模型配置或网络后重试'))
      }
    }
  )

  handleTyped(
    'ai:analyzeResume',
    async (_event, payload: { resume?: string; jd?: string; role?: string }) =>
      analyzeResume(payload)
  )

  handleTyped(
    'resume:extractPdf',
    async (_event, payload: { name?: string; data?: Uint8Array }) => extractResumePdfText(payload)
  )
}
