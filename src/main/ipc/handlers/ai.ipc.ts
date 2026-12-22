import { logger } from '../../logger'
import { modelSupportsVision, PROVIDERS } from '../../../shared/providers'
import { planKbInjection } from '../../../shared/kbRetrieval'
import { normalizeScreenshotPayload } from '../../../shared/screenshotQueue'
import type { AIProvider, APIConfig } from '../../../shared/types'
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
    listKnowledgeBases: () => services.database.listKnowledgeBases(),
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
          mode?: 'solve' | 'debug'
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
          const defaultPrompt =
            mode === 'debug'
              ? '请根据截图中的报错与代码定位问题：先用 1 句话指出根因，再给出最小修复代码与具体修改点，最后说明复杂度是否变化。'
              : normalizedShots.images.length > 1
                ? '以上是同一道题目按顺序截取的多张图片，请合并理解完整题面与约束，给出适合面试现场讲解的答案。'
                : '请识别这张截图中的题目或内容，并给出适合面试现场讲解的答案。'
          const promptText = question?.trim() || defaultPrompt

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
          const liveSession = services.database.listSessions().find((item) => item.id === sessionId)
          if (saveTurn && liveSession && !liveSession.endedAt) {
            const turnLabel =
              mode === 'debug'
                ? '［截图排错］'
                : normalizedShots.images.length > 1
                  ? `［截图问答 ×${normalizedShots.images.length}］`
                  : '［截图问答］'
            const turn = services.database.addTurn(sessionId, {
              question: question?.trim() || turnLabel,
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
    async (_event, payload: { jd?: string; resume?: string; activeKBIds?: string[] }) =>
      generateSelfIntro(payload)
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
