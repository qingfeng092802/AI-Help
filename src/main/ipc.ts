import { logger } from './logger'
import { app, BrowserWindow, dialog, globalShortcut, ipcMain, shell } from 'electron'
import fs from 'fs'
import path from 'path'
import {
  applyAsrContextBudget,
  applyHotwordBudget,
  parseCorrections,
  parseHotwords
} from '../shared/hotwords'
import {
  buildExportFileName,
  EXPORT_FORMATS,
  type ExportFormat,
  type ExportSessionResult
} from '../shared/export'
import { modelSupportsVision, PROVIDERS } from '../shared/providers'
import { redactSensitive } from '../shared/redact'
import { normalizeLevel, type AnswerFilterLevel } from '../shared/answerIntent'
import { withAnswerOnlyMode } from '../shared/answerOnly'
import {
  AUTO_ANSWER_LANGUAGE,
  createAnswerLanguageState,
  isAnswerLanguageCode,
  resolveAnswerLanguage
} from '../shared/answerLanguage'
import type { AnswerLanguageState } from '../shared/answerLanguage'
import { normalizeMockFollowup } from '../shared/mockFollowup'
import { MAX_CUSTOM_MOCK_QUESTIONS } from '../shared/mockQuestions'
import { isAllowedExternalUrl, isLoopbackHost } from '../shared/url'
import { ASK_COMMAND_LABELS } from '../shared/askCommands'
import {
  ASK_COMMAND_SHORTCUTS,
  OVERLAY_TOGGLE_SHORTCUT,
  OVERRIDE_SHORTCUTS,
  SHORTCUT_SHEET_SHORTCUT,
  SILENT_ABORT_SHORTCUT,
  panicAccelerator
} from '../shared/hotkeys'
import { PANIC_SLOTS } from '../shared/rescueCards'
import {
  ANSWER_REPEAT_THRESHOLD,
  classifyUtterance,
  detectDuplicateQuestion,
  DUPLICATE_THRESHOLD,
  isShortFollowUpOrPrompt,
  questionSimilarity
} from '../shared/utterances'
import {
  charBudgetForParts,
  classifyInterviewRegister,
  CLARIFICATION_FALLBACK,
  countAnswerChars,
  countNumberedItems,
  decideClarificationAction,
  detectNamedTechs,
  detectRoleLens,
  extractExplicitParts,
  findOverusedFillers,
  HR_DAILY_MAX_CHARS,
  isContinuationQuestion,
  maxTokensFor,
  promisedEnumeration,
  QUESTION_BUDGETS,
  resolveQuestionType,
  SHORT_INTRO_CHARS,
  shouldRetryMultiPart,
  stripClosingClarifyingQuestion,
  TECH_DEEP_MAX_CHARS,
  tidyAnswerTail,
  trimToCharBudget
} from '../shared/promptTypes'
import {
  budgetWithKbMatch,
  buildMatchQuery,
  buildSubjectPrefix,
  findKbMatch,
  isVerbatimEntry,
  warmKbCache
} from '../shared/kbMatch'
import { planKbInjection } from '../shared/kbRetrieval'
import {
  buildPreparedBlock,
  entryToPrepared,
  recommendedMaxTokens,
  selectPreparedAnswers
} from '../shared/preparedAnswers'
import { normalizeInterviewQuery } from '../shared/queryNormalizer'
import { isHrSmallTalk } from '../shared/intentRouter'
import { annotateTechTerms, buildRescueAnswer, matchRescueCard } from '../shared/rescueCards'
import { createEvidenceLedger } from '../shared/evidenceLedger'
import { computeFollowupDepth, decayedCharBudget, detectChallengeSignal } from '../shared/followupBudget'
import { MAX_TOTAL_RETRIES, createRetryBudget, type RetryReason } from '../shared/retryBudget'
import { PREP_KB_MARK, PREP_KB_NAME, parsePrepPlan } from '../shared/prepPlan'
import {
  ANALYSIS_GAP_MAX,
  ANALYSIS_PROBE_MAX,
  ANALYSIS_STRENGTH_MAX,
  RESUME_MIN_CHARS,
  RESUME_MIN_TEXT_CHARS,
  RESUME_PDF_MAX_BYTES,
  parseResumeAnalysis,
  resumeTooShort
} from '../shared/resumeAnalysis'
import { selectInterviewTip } from '../shared/presets'
import { selectActiveSession } from '../shared/sessions'
import { detectShadowCorrection } from '../shared/phonemeCorrector'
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
} from '../shared/mock'
import type {
  APIConfig,
  AIProvider,
  ASRProvider,
  AppSettings,
  AudioSource,
  VolcanoASRConfig,
  WhisperASRConfig
} from '../shared/types'
import {
  AIError,
  appendCandidateVoiceContext,
  buildCandidateVoiceContext,
  callAIModel,
  streamResponse,
  testConnection
} from './ai'
import { writeSessionExport } from './export'
import { migrateDataDir } from './store/migrate'
import { ScreenshotStore } from './store/shots'
import {
  buildCompanyResearchSystemPrompt,
  buildMockFeedbackSystemPrompt,
  buildMockFollowupSystemPrompt,
  buildMockQuestionSystemPrompt,
  buildMockSummarySystemPrompt,
  buildQuestionPrompt,
  buildSelfIntroPrompt,
  buildSplitBrainGuardBlock,
  buildStructuredTechnicalSystemPrompt,
  buildSystemPrompt,
  DEFAULT_KB_LIMITS,
  detectPrimaryCodeLanguage,
  knowledgeBaseTextWithStats,
  ORAL_FORMAT_LINE,
  type KbTruncationInfo
} from './ai/prompts'
import { AsrManager, testAsrConnection } from './asr'
import { captureFullScreen, captureRegion, downscaleForModel, splitDataUrl } from './capture'
import { extractDocument, extractPdfText, SUPPORTED_EXTENSIONS } from './knowledge/importer'
import { findPresetByKind, presetSummaries, warmPresets } from './knowledge/presets'
import { fetchUrl } from './knowledge/web'
import { formatSearchMaterial, searchWeb } from './search'
import { Database } from './store/database'
import { SecretStore } from './store/secrets'
import { SettingsStore } from './store/settings'
import { clampAnswerTemperature } from '../shared/answerSampling'
import { getUpdaterController } from './updater'
import {
  broadcastToAll,
  createMainWindow,
  createRegionWindow,
  getMainWindow,
  getOverlayBoundsSize,
  getOverlayWindow,
  hideOverlay,
  isOverlayVisible,
  rebuildOverlayWindow,
  rememberOverlaySize,
  resizeOverlayTo,
  setOverlayAlwaysOnTop,
  isContentProtectionEnabled,
  isTrayReady,
  isOverlayCollapsed,
  isOverlayPinned,
  setOverlayCollapsed,
  applyContentProtection,
  setOverlayOpaque,
  setOverlayRebuildHandler,
  showOverlay,
  submitRegionSelection,
  hideShortcutSheet,
  isShortcutSheetVisible,
  toggleShortcutSheet,
  toggleOverlay
} from './windows'

/* ============================== 服务单例 ============================== */

/** 单轮问答的文本上限。渲染进程传来的一律按此截断，避免超长内容写进历史文件。 */
const MAX_TURN_TEXT = 20000

/**
 * 会话/轮次的可写字段白名单。
 *
 * 以前是 `Object.assign(session, patch)` —— id 保护了，但 `turns` / `startedAt` /
 * `kind` / `activeKBIds` 全都能被任意覆盖。一次误传（例如把 turns 传成对象）
 * 就会把会话写成不可读结构，之后 `session.turns.map` 抛异常，历史页整页白屏。
 * 项目在 `kb:create` 上踩过完全同类的坑（见该处注释），这里补上同样的防护。
 */
const SESSION_WRITABLE_KEYS = new Set([
  'title',
  'role',
  'context',
  'activeKBIds',
  'endedAt',
  'overallScore',
  'summaryFeedback',
  'strengthsText',
  'improvementsText'
])

const TURN_WRITABLE_KEYS = new Set([
  'answer',
  'score',
  'feedback',
  'suggestedAnswer',
  'dimensions',
  'speakerLabel',
  'category',
  'screenshotData',
  'supersededAnswers',
  'kbMatched',
  'kbImported',
  'shadowCorrection'
])

function pickWritable(
  patch: unknown,
  allowed: Set<string>
): Record<string, unknown> {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return {}
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(patch as Record<string, unknown>)) {
    if (allowed.has(key) && value !== undefined) out[key] = value
  }
  return out
}

/**
 * 设置写入的护栏。
 *
 * `settings:patch` 是万能写入口，以前什么都能写。两条必须挡住：
 *
 * 1. **`dataDir`**：它必须走 `settings:chooseDataDir` —— 那条路径会迁移数据文件、
 *    重建 Database / ScreenshotStore 实例。绕过它直接改设置，会让「设置指向新目录、
 *    运行期还在用旧目录」，数据和截图从此分居两处。
 * 2. **`apiURLs` 的协议**：自定义端点是正常功能（Ollama 用户必须能填
 *    `http://localhost:11434`），但 http 只允许本机。否则一次改端点就能把用户的
 *    API Key 以明文发给任意 http 地址 —— 这是「渲染进程执行权 → 密钥外泄」的兑换口。
 *
 * 还没做的一条（留待 1.0.21）：密钥绑定 host —— 换 host 时把已存 key 作废、
 * 强制用户重填。那需要给 secrets 增加 host 记录，是跨模块改动。
 */
function sanitizeSettingsPatch(patch: Partial<AppSettings>): Partial<AppSettings> {
  const next: Partial<AppSettings> = { ...patch }

  if ('dataDir' in next) {
    logger.warn('[settings] 已忽略通过 settings:patch 修改 dataDir 的请求（请走 chooseDataDir）')
    delete next.dataDir
  }

  if (next.apiURLs && typeof next.apiURLs === 'object') {
    const urls = { ...(next.apiURLs as Record<string, string>) }
    for (const [provider, raw] of Object.entries(urls)) {
      const value = String(raw ?? '').trim()
      if (!value) {
        urls[provider] = ''
        continue
      }
      let parsed: URL
      try {
        parsed = new URL(value)
      } catch {
        throw new Error(`${provider} 的接口地址格式无效`)
      }
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        throw new Error(`${provider} 的接口地址必须是 http 或 https`)
      }
      if (parsed.protocol === 'http:' && !isLoopbackHost(parsed.hostname)) {
        throw new Error(
          `${provider} 的接口地址用 http 时只允许本机（如 http://localhost:11434），其它地址请用 https`
        )
      }
      urls[provider] = value
    }
    next.apiURLs = urls
  }

  return next
}

let database: Database
let settings: SettingsStore
let shots: ScreenshotStore
let secrets: SecretStore
let asr: AsrManager

export function initServices(): void {
  settings = new SettingsStore()
  // 把上次拖动手柄得到的提示板尺寸注入窗口模块（窗口创建时要用）
  rememberOverlaySize(settings.get('overlayWidth'), settings.get('overlayHeight'))
  secrets = new SecretStore()
  database = new Database(settings.get('dataDir'))
  // 内置资料是只读文件，启动时扫描一次；缺失/损坏只记日志，不阻塞启动
  warmPresets()
  /**
   * 预热知识库缓存，但**不放在启动关键路径上**。
   * 1000×5000 的库同步预热约 167ms，会把首屏一起拖住；setImmediate 让主窗口先出来，
   * 代价是「启动后第一问如果抢在预热前面，仍要付一次冷构建」。
   */
  setImmediate(() => {
    const stats = warmKbCache(database.listKnowledgeBases())
    writeDiagLog(
      `[kb_cache] entries=${stats.entries} chars=${stats.chars} approxKB=${stats.approxKB}`
    )
  })
  shots = new ScreenshotStore(settings.get('dataDir'))

  // 收尾上次异常退出/被强杀留下的「幽灵会话」：进程都没了，不可能还在面试中。
  // 不收尾的话，「面试准备」页会一直显示「结束面试」而不显示「开始面试」，
  // 而且点一次只关掉最新那条（更旧的还在），看起来就像「开始面试按钮消失了」。
  setOverlayOpaque(settings.get('overlayOpaque'))
  // 屏幕共享时隐藏提示板：这个开关只在被点击时生效过，重启/重建窗口后就丢了（见 windows.ts 注释）
  applyContentProtection(settings.get('hiddenFromScreenCapture'))
  // 置顶状态同样必须在这里还原：窗口模块里的默认值是 true，
  // 不注入的话「取消置顶」在重启后又变回置顶（用户会觉得设置没保存）
  setOverlayAlwaysOnTop(settings.get('overlayPinned'))
  // 语音源全局热键：启动即注册；被占用的条目记日志，不打断启动
  registerOverlayToggleShortcut()
  registerAskCommandShortcuts()
  registerOverlayPanicShortcuts()
  registerShortcutSheetShortcut()

  const asrKeyConflicts = applyAsrShortcuts(settings.get('asrShortcuts'))
  if (asrKeyConflicts.length) {
    logger.warn('[hotkey] 以下语音热键未注册：' + asrKeyConflicts.join('、'))
  }

  const staleSessions = database.endStaleSessions()
  if (staleSessions > 0) {
    logger.warn(`[db] 已自动结束 ${staleSessions} 个上次未正常收尾的会话`)
  }

  asr = new AsrManager({
    onStatus: (event) => {
      /**
       * 识别报错以前只弹一个 toast，现场反馈「一直不出字」时翻不到任何记录。
       * 写一行诊断，才能分清是连不上、服务端超时，还是根本没采到音频。
       */
      if (event.state === 'error') writeDiagLog(`[asr_error] ${event.message}`)
      broadcastToAll('asr:status', event)
    },
    onUtterance: (text) => broadcastToAll('asr:utterance', { text, isFinal: true }),
    onLevel: (level) => broadcastToAll('asr:level', level),
    // 被内容门槛拦下的转写只回传诊断信息，不参与提问。
    // 提示板据此显示「丢弃(语气词)：嗯」，用户能看见过滤确实生效了。
    onDropped: (text, reason) => broadcastToAll('asr:dropped', { text, reason }),
    /**
     * 候选人自述：主路麦克风时 ASR 会识到候选人自己的话，这里静默留档（不触发模型）。
     * 主路系统音频时候选人没有 ASR 文本，这条回调自然收不到东西。
     */
    onSpeaker: (speaker, text, db) => {
      writeDiagLog(
        `[speaker] label=${speaker} micDb=${db.micDb.toFixed(1)} systemDb=${db.systemDb.toFixed(1)} text=${text.slice(0, 24)}`
      )
    },
    onCandidate: (text) => {
      const active = selectActiveSession(database.listSessions())
      if (!active) return
      database.appendCandidateTranscript(active.id, text)

      /**
       * 双轨事实的「采到的那一轨」。
       *
       * `onCandidate` 只在说话人门控判定为「候选人本人在说」时才会回调
       * （见 `AsrManager.emitUtterance`），是全场唯一可信的口述来源。
       * 把它的文本累积到最近一轮的 `actualSpokenAnswer` 上，
       * 下一次追问的 `ground_truth_override` 才有真材料可用 ——
       * 否则那道分支只能等用户按 Alt+E 手动纠偏。
       *
       * 三条约束：
       *   · **累积而不是覆盖**：候选人的一段回答会被 VAD 切成好几条；
       *   · **不碰 `manual_override`**：用户手动纠偏过的那一轮是权威，
       *     自动采到的东西不能把它改回去；
       *   · **去重**：ASR 偶尔会把同一句定稿吐两次。
       */
      const turns = [...active.turns].sort((a, b) => a.createdAt - b.createdAt)
      const lastTurn = turns.at(-1)
      if (lastTurn && lastTurn.truthSource !== 'manual_override') {
        const piece = text.trim()
        const merged = `${lastTurn.actualSpokenAnswer ?? ''}${piece}`
        if (piece && !(lastTurn.actualSpokenAnswer ?? '').includes(piece)) {
          database.updateTurn(active.id, lastTurn.id, {
            actualSpokenAnswer: merged.slice(0, MAX_TURN_TEXT),
            truthSource: 'mic_captured'
          })
          writeDiagLog(`[truth] turn=${lastTurn.id} source=mic chars=${merged.length}`)
        }
      }

      broadcastToAll('data:changed')
    },
    /**
     * 语音作答定稿：只是把用户自己说的话转成文字，广播给模拟面试页。
     *
     * 与 `onUtterance`（触发模型生成答案）**完全不同**：这里一个字都不该发问，
     * 也不进历史库 —— 用户看到文字后自己决定提交还是继续改。
     */
    onDictation: (text) => {
      broadcastToAll('asr:dictation', { text })
    }
  })
  asr.setSpeakerGating(settings.get('speakerGating'))
  asr.setAnswerFilterLevel(settings.get('answerFilterLevel'))

  /**
   * 提示板窗口被重建前（切兼容模式 / 收起成圆环）必须先停掉识别。
   *
   * 音频采集活在提示板页面里，窗口一销毁，MediaStream 就断了；而主进程的
   * `asr.running` 还停在 true，表现为「界面看着在识别、其实永远没有音频」，
   * 最后以服务端超时收场。停掉之后由提示板提示用户重新点语音源 ——
   * 有了上面 `start()` 的健康检查，重新点是真的能连上的。
   */
  setOverlayRebuildHandler(() => {
    asr?.stop()
  })
}

/**
 * 记录最近一轮问答，供说话人门控判断「这句是不是候选人在念我们给的答案」。
 *
 * 只留最近一轮：更早的答案与当前这句无关，留着反而会把「恰好撞词」放大。
 * 截到 2000 字是因为滑窗比对随长度线性增长，而回声判断用不到更长的上下文。
 */
const SPEAKER_ANSWER_CONTEXT_CHARS = 2000

function rememberAnswerForSpeaker(question: string | undefined, answer: string): void {
  if (!answer.trim()) return
  asr?.setAnswerContext({
    lastQuestion: (question ?? '').slice(0, SPEAKER_ANSWER_CONTEXT_CHARS),
    lastAnswer: answer.slice(0, SPEAKER_ANSWER_CONTEXT_CHARS)
  })
}

/**
 * 提示板尺寸落库防抖。
 *
 * 拖动右下角缩放手柄时，每个 `pointermove` 都会发一次 `overlay:resizeTo`
 * （125Hz 鼠标 ≈ 每秒上百次）。原先每次都 `settings.patch` → 同步
 * `writeFileSync` 全量重写 settings.json，再广播 `settings:changed` 让两个窗口
 * 各回读一次设置 —— 缩放会明显卡顿，对 SSD 也是无谓磨损。
 * 现在只在停手 400ms 后落库一次；退出前由 `flushDatabase()` 兜底。
 */
let overlaySizeSaveTimer: NodeJS.Timeout | null = null
let pendingOverlaySize: { width: number; height: number } | null = null

function scheduleOverlaySizePersist(width: number, height: number): void {
  pendingOverlaySize = { width: Math.round(width), height: Math.round(height) }
  if (overlaySizeSaveTimer) clearTimeout(overlaySizeSaveTimer)
  overlaySizeSaveTimer = setTimeout(flushOverlaySizePersist, 400)
}

function flushOverlaySizePersist(): void {
  if (overlaySizeSaveTimer) {
    clearTimeout(overlaySizeSaveTimer)
    overlaySizeSaveTimer = null
  }
  const size = pendingOverlaySize
  pendingOverlaySize = null
  if (!size) return
  settings.patch({ overlayWidth: size.width, overlayHeight: size.height })
  broadcastToAll('settings:changed')
}

export function flushDatabase(): void {
  database?.flush()
  flushOverlaySizePersist()
}

/**
 * 启动阶段读取设置的只读入口。
 *
 * 主进程入口（index.ts）需要在注册全局热键之前拿到用户保存的截图快捷键，
 * 但它不该自己 new 一个 SettingsStore —— 那会造出第二个实例，两边状态分叉。
 */
export function readSettings(): AppSettings | null {
  return settings ? settings.all() : null
}

/* ============================== 配置组装 ============================== */

/** 从设置 + 凭证里组装出**指定服务商**的 API 配置 */
function apiConfigFor(provider: AIProvider): APIConfig {
  const meta = PROVIDERS[provider]
  return {
    provider,
    apiURL: settings.get('apiURLs')[provider] || meta.defaultURL,
    apiKey: secrets.read(`api-key-${provider}`),
    model: settings.get('apiModels')[provider] || meta.defaultModel
  }
}

/** 当前生效的 API 配置 */
function currentAPIConfig(): APIConfig {
  return apiConfigFor(settings.get('apiProvider'))
}

/**
 * 解析设置里的术语表，并按 token 预算截断。
 *
 * 截断在主进程做一次即可，两条 ASR 链路共用结果，避免各算一遍出现不一致。
 */
function currentHotwords(): string[] {
  const words = parseHotwords(settings.get('hotwords'))
  const budget = applyHotwordBudget(words)
  if (budget.truncated) {
    logger.warn(
      `[asr] 热词超预算：估算 ${budget.tokens} tokens，上限 ${budget.limit}，` +
        `已保留前 ${budget.kept.length} 个，丢弃 ${budget.dropped} 个`
    )
  }
  return budget.kept
}

/**
 * 火山链路的上下文配置：热词 + 误听纠正（correct_words）。
 *
 * 两者共享 100 token 预算且**纠正词优先** —— 热词是发音层面的「提示」，
 * 纠正词是识别结果上的「替换」，能修发音完全跑偏的词（如英文专名被听成中文）。
 * Whisper 链路没有该机制，仍走 currentHotwords()。
 */
function currentAsrContext(): { hotwords: string[]; corrections: Array<{ from: string; to: string }> } {
  const words = parseHotwords(settings.get('hotwords'))
  const corrections = parseCorrections(settings.get('asrCorrections') ?? '')
  const budget = applyAsrContextBudget(words, corrections)
  if (budget.truncated) {
    logger.warn(
      `[asr] ASR 上下文超预算（上限 ${budget.limit}）：纠正词保留 ${budget.corrections.length} 条` +
        `（约 ${budget.correctionTokens} tokens），热词保留 ${budget.hotwords.length} 个` +
        `（约 ${budget.hotwordTokens} tokens），超出部分已按优先级丢弃`
    )
  }
  return { hotwords: budget.hotwords, corrections: budget.corrections }
}

function volcanoConfig(): VolcanoASRConfig {
  const context = currentAsrContext()
  return {
    appId: secrets.read('asr-volcano-app-key'),
    accessToken: secrets.read('asr-volcano-access-key'),
    apiKey: secrets.read('asr-volcano-api-key'),
    resourceId: settings.get('volcanoResourceId') || 'volc.seedasr.sauc.duration',
    // 原样传：'auto' 交给豆包（bigmodel_async 支持中英一起识别，此时不发送 language 字段）
    language: settings.get('asrLanguage') || 'zh-CN',
    hotwords: context.hotwords,
    corrections: context.corrections
  }
}

/**
 * 需要「确切语言」的场合（Whisper、模拟面试输出）用这个：
 * 设置选了 auto（跟随面试官）时回落 App 语言，因为没有具体题面可判。
 */
function resolvedAsrLanguage(): string {
  const value = settings.get('asrLanguage') || 'zh-CN'
  if (value === AUTO_ANSWER_LANGUAGE || !isAnswerLanguageCode(value)) {
    return settings.get('language') === 'en' ? 'en-US' : 'zh-CN'
  }
  return value
}

function whisperConfig(): WhisperASRConfig {
  return {
    apiURL: settings.get('apiURLs')['whisper'] || 'https://api.openai.com/v1',
    apiKey: secrets.read('asr-whisper-api-key'),
    model: settings.get('apiModels')['whisper'] || 'whisper-1',
    // Whisper 一次只能指定一种语言：auto（跟随面试官）时回落 App 语言
    language: resolvedAsrLanguage(),
    hotwords: currentHotwords()
  }
}

/** 把会话的背景资料拼成 context 字符串 */
function buildSessionContext(sessionId: string): string {
  const session = database.listSessions().find((item) => item.id === sessionId)
  if (!session) return ''
  return [session.role && `目标岗位：${session.role}`, session.context].filter(Boolean).join('\n\n')
}

/**
 * 答案生成温度：默认取设置项 `answerTemperature`（出厂 0.7）。
 * 环境变量 IA_ANSWER_TEMPERATURE 优先级更高，用于 A/B 与温度扫描回归，
 * 免得为了跑一次对照就去改用户设置文件。
 */
function answerTemperature(): number | undefined {
  const fromEnv = clampAnswerTemperature(process.env.IA_ANSWER_TEMPERATURE)
  if (fromEnv !== undefined) return fromEnv
  return clampAnswerTemperature(settings.get('answerTemperature'))
}

/**
 * 知识库上下文被裁剪时，通知界面如实告知用户。
 *
 * 之前这里是静默的：知识库全文无上限地拼进每次请求，请求被服务端拒绝时
 * 用户只看到一句 HTTP 400，完全不知道原因是知识库太大。
 */
function notifyKbTruncated(info: KbTruncationInfo): void {
  // 三类裁剪分别说清楚：条数超限 / 单条字数超限 / 总预算不足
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

/**
 * 当前进行中的问答生成。
 *
 * 语音识别可能在上一个回答还没生成完时又送来下一句（用户连续提问）。
 * 之前两个 `ai:ask` 会并发跑：界面只认最新的 requestId，上一个的 token 被丢弃，
 * 但它**仍在消耗 token 配额**，而且仍然会写进历史记录。所以发起新生成前，
 * 先把上一个中止掉，保证任意时刻只有一条在跑。
 */
let activeAskController: AbortController | null = null

/** 开始一次新的生成，并中止上一次未完成的生成；返回本次的取消信号 */
function beginAskRequest(): AbortSignal {
  activeAskController?.abort()
  const controller = new AbortController()
  activeAskController = controller
  return controller.signal
}

/** 生成结束（成功 / 失败 / 被取消）：只有仍是当前那一次时才清空 */
function endAskRequest(signal: AbortSignal): void {
  if (activeAskController?.signal === signal) activeAskController = null
}

/**
 * Alt+X 静默中止：掐断当前在途的 LLM 流式输出，UI 侧留一句收尾垫话。
 *
 * 只调 abort、不主动把 `activeAskController` 置空 —— `ai:ask` 的 finally 里
 * 会带自己的 signal 调 `endAskRequest()`，由它判断「还是不是当前那次」再清。
 * 提前置空会让紧接着发起的下一题被上一题的收尾误清掉。
 */
function abortActiveAsk(): boolean {
  const active = activeAskController
  if (!active) return false
  active.abort()
  return true
}

/**
 * 写一条诊断日志。
 *
 * 落盘规则与 `diag:log` 通道完全一致（`userData/diag.log`，超过 300KB 截断），
 * 主进程内部的打点也走这里，避免出现两套格式。写失败不影响主流程。
 */
function writeDiagLog(message: string): void {
  try {
    const file = path.join(app.getPath('userData'), 'diag.log')
    /**
     * 落盘前脱敏（R7）：`diag:log` 是渲染层直连的通道，内容可能包含
     * provider 回显的 key、鉴权头或带用户名的路径。日志越容易导出，
     * 这个出口就越必须挡住凭据。
     */
    const safe = redactSensitive(String(message))
    const line = `[${new Date().toISOString()}] ${safe.slice(0, 500)}\n`
    fs.appendFileSync(file, line, 'utf-8')
    const st = fs.statSync(file)
    if (st.size > 300 * 1024) {
      fs.writeFileSync(file, line, 'utf-8')
    }
  } catch {
    /* 诊断日志写失败不影响功能 */
  }
}

/*
 * 澄清兜底的判定与决策已抽到 `shared/promptTypes.ts`：
 *   isClarificationReply() / decideClarificationAction() / CLARIFICATION_FALLBACK
 *
 * 放在 shared 的原因：它需要被单测直接覆盖（「重试不超过 1 次」这条规则
 * 只能靠纯函数测，跑不了 Electron）。这里不再保留第二份正则，避免两套规则分叉。
 */

/* ============================== 语音源全局热键 ============================== */

/** 当前已注册的语音源热键，换绑前要先解绑 */
let registeredAsrKeys: string[] = []

/**
 * 隐藏提示板时统一收掉识别（BUG-28）。
 *
 * 提示板是唯一能控制识别的 UI：侧边栏把它藏起来之后，用户没有任何入口能停，
 * 麦克风就会一直开着。所以 ✕ 按钮 / 侧边栏隐藏 / 结束面试 三条路都走这里，
 * 保证「提示板不可见 ⇒ 识别已停」。asr.stop() 幂等，重复调用无害。
 */
function stopRecognitionAndNotify(): void {
  asr.stop()
  broadcastToAll('overlay:hidden')
}

/**
 * 展开/收起提示板的热键：Ctrl+Enter。
 *
 * 为什么必须是全局热键：提示板是 `focusable: false` 的窗口，收不到键盘事件。
 * 提示板被隐藏时按下它，会先把窗口显示出来，再走收起逻辑。
 *
 * 常量本身搬到了 `shared/hotkeys.ts`：提示板页与快捷键提示窗都要展示这个按键，
 * 三处各写一份字符串必然会漂（已经漂过）。
 */
function toggleOverlayCollapsedFromAnywhere(): boolean {
  const window = getOverlayWindow()
  if (!window) return false
  // 隐藏状态下先显示出来，否则按了热键"什么都没发生"
  if (!window.isVisible()) showOverlay()
  const collapsed = setOverlayCollapsed(!isOverlayCollapsed())
  broadcastToAll('overlay:collapsed-changed', collapsed)
  return collapsed
}

function registerOverlayToggleShortcut(): void {
  try {
    const ok = globalShortcut.register(OVERLAY_TOGGLE_SHORTCUT, () => {
      toggleOverlayCollapsedFromAnywhere()
    })
    if (!ok) {
      logger.warn(`[hotkey] ${OVERLAY_TOGGLE_SHORTCUT} 被其他程序占用，展开/收起热键不可用`)
    }
  } catch (error) {
    logger.warn('[hotkey] 注册展开/收起热键失败:', error)
  }
}

/**
 * 免鼠标微调：提示板不抢焦点，用户没法点按钮重答。
 * 两条热键只把指令发给提示板，真正生成仍走 `ai:ask` 那条链路（saveTurn:false）。
 *
 * `ASK_COMMAND_SHORTCUTS` 本身在 `shared/hotkeys.ts`（见上方 import）。
 */
function registerAskCommandShortcuts(): void {
  for (const [accelerator, action] of ASK_COMMAND_SHORTCUTS) {
    try {
      const ok = globalShortcut.register(accelerator, () => {
        // 物理按键没法自动断言，留一行日志：真按下去时 diag.log 里能看到
        writeDiagLog(`[hotkey] ${action} accelerator=${accelerator}`)
        const window = getOverlayWindow()
        if (!window) return
        if (!window.isVisible()) showOverlay()
        window.webContents.send('overlay:command', { action })
      })
      if (!ok) {
        logger.warn(
          `[hotkey] ${accelerator} 被其他程序占用，${ASK_COMMAND_LABELS[action]}热键不可用`
        )
      }
    } catch (error) {
      logger.warn(`[hotkey] 注册 ${accelerator} 失败:`, error)
    }
  }
}

/* ==========================================================================
 * 实战热键：嘴瓢急救（Alt+1..5）与静默中止（Alt+X）
 * ========================================================================== */

/**
 * 急救卡热键。
 *
 * 为什么必须是全局热键：提示板是 `focusable: false` 的窗口，收不到任何键盘输入
 * （同一原因见 `applyAsrShortcuts` 的注释）。候选人此时焦点在会议软件里，
 * 要求他先点一下提示板再按键，在真实面试里等于没有这个功能。
 */
const PANIC_ACCELERATORS: Array<[string, number]> = PANIC_SLOTS.map((spec) => [
  panicAccelerator(spec.slot),
  spec.slot
])

/**
 * Alt+E：极速纠偏。
 *
 * 「我刚说的不是这个」发生在一句话之内，等面试官追问完再去设置页改，
 * 这一题已经废了。热键直接弹一个单行输入，回车即重刷当前答案。
 *
 * 同时注册 `Alt+Shift+E` 作别名：Alt+E 在 Chrome / Edge 里是「打开主菜单」，
 * 全局热键会把它吞掉，个别机器上还可能注册不上（被输入法或截图工具占用）。
 * 两个都注册，任意一个能按就行 —— 纠偏这种事不能有「按了没反应」的余地。
 */
const OVERLAY_OVERRIDE_SHORTCUTS = OVERRIDE_SHORTCUTS

/**
 * Alt+X：静默中止 + 掐断生成（防「被打断社死」）。
 *
 * 真实面试里面试官会突然插话或换题，此时提示板上还挂着念到一半的长稿，
 * 模型也还在后台往下吐 token。一次按键必须同时做两件事：
 *   1. 主进程 abort 掉在途的流式请求，不再往提示板推 token；
 *   2. 广播 `overlay:clear`，让渲染端清掉题面和答案，但**留一句收尾垫话**——
 *      清成全白等于当面承认卡壳，候选人反而没词可接（v2.0.24）。
 *
 * 用 X 而不是 Esc：Esc 在会议软件里常是「退出全屏/关闭弹窗」，全局吞掉会误伤。
 */
const OVERLAY_CLEAR_SHORTCUT = SILENT_ABORT_SHORTCUT

function registerOverlayPanicShortcuts(): void {
  for (const [accelerator, slot] of PANIC_ACCELERATORS) {
    try {
      const ok = globalShortcut.register(accelerator, () => {
        writeDiagLog(`[hotkey] panic slot=${slot} accelerator=${accelerator}`)
        const window = getOverlayWindow()
        if (!window) return
        if (!window.isVisible()) showOverlay()
        window.webContents.send('overlay:panic', { slot })
      })
      if (!ok) {
        logger.warn(`[hotkey] ${accelerator} 被其他程序占用，急救卡 ${slot} 不可用`)
      }
    } catch (error) {
      logger.warn(`[hotkey] 注册 ${accelerator} 失败:`, error)
    }
  }

  for (const accelerator of OVERLAY_OVERRIDE_SHORTCUTS) {
    try {
      const ok = globalShortcut.register(accelerator, () => {
        writeDiagLog(`[hotkey] override-open accelerator=${accelerator}`)
        const window = getOverlayWindow()
        if (!window) return
        if (!window.isVisible()) showOverlay()
        window.webContents.send('overlay:override-open')
      })
      if (!ok) {
        logger.warn(`[hotkey] ${accelerator} 被其他程序占用，这个纠偏热键不可用`)
      }
    } catch (error) {
      logger.warn(`[hotkey] 注册纠偏热键 ${accelerator} 失败:`, error)
    }
  }

  try {
    const ok = globalShortcut.register(OVERLAY_CLEAR_SHORTCUT, () => {
      const aborted = abortActiveAsk()
      writeDiagLog(
        `[hotkey] silent-abort accelerator=${OVERLAY_CLEAR_SHORTCUT} aborted=${aborted}`
      )
      // 不 showOverlay()：被打断时窗口本来就在眼前，清掉长稿并留垫话即可
      broadcastToAll('overlay:clear')
    })
    if (!ok) {
      logger.warn(`[hotkey] ${OVERLAY_CLEAR_SHORTCUT} 被其他程序占用，静默中止不可用`)
    }
  } catch (error) {
    logger.warn(`[hotkey] 注册 ${OVERLAY_CLEAR_SHORTCUT} 失败:`, error)
  }
}

/* ==========================================================================
 * 快捷键提示窗（Alt+Shift+K）
 * ========================================================================== */

/**
 * 一张「所有热键都是什么」的浮窗。
 *
 * 为什么值得单独开一个窗口：这套软件的热键有十几条，全塞在提示板页里，
 * 面试前根本记不住；真到面试中卡壳想找「那个掐断的键」，翻设置页已经来不及了。
 *
 * 窗口是 `focusable: false`（`windows.ts createShortcutSheetWindow`），
 * 所以这里不可能收到 Esc —— 收起靠「再按一次热键」「点窗口里的按钮」「12 秒自动」。
 */
function registerShortcutSheetShortcut(): void {
  try {
    const ok = globalShortcut.register(SHORTCUT_SHEET_SHORTCUT, () => {
      const visible = toggleShortcutSheet()
      // 物理按键无法自动断言，留一行日志供现场排查
      writeDiagLog(`[hotkey] shortcut-sheet visible=${visible}`)
    })
    if (!ok) {
      logger.warn(
        `[hotkey] ${SHORTCUT_SHEET_SHORTCUT} 被其他程序占用，快捷键提示窗不可用`
      )
    }
  } catch (error) {
    logger.warn(`[hotkey] 注册快捷键提示窗热键失败:`, error)
  }
}

/** 语音源切换的具体动作：让提示板切到指定音频源（全局热键与诊断接口共用） */function triggerAsrSource(source: AudioSource): void {
  getOverlayWindow()?.webContents.send('overlay:setSource', { source })
}

/**
 * 注册/换绑语音源全局热键，返回**未生效**的条目（被其他程序占用或格式非法）。
 *
 * 为什么必须是全局热键：提示板是 `focusable: false` 的窗口，永远收不到键盘输入，
 * 应用内快捷键对它毫无意义。全局热键让用户在会议软件/浏览器里直接按，不用切窗口。
 */
function applyAsrShortcuts(shortcuts: AppSettings['asrShortcuts']): string[] {
  for (const acc of registeredAsrKeys) {
    try {
      globalShortcut.unregister(acc)
    } catch {
      /* ignore */
    }
  }
  registeredAsrKeys = []

  const entries: Array<[string, AudioSource, string]> = [
    [shortcuts.microphone, 'microphone', '麦克风'],
    [shortcuts.system, 'system', '系统音频'],
    [shortcuts.mute, 'mute', '静音']
  ]

  const conflicts: string[] = []
  for (const [accelerator, source, label] of entries) {
    if (!accelerator) continue // 留空 = 不注册
    try {
      const ok = globalShortcut.register(accelerator, () => triggerAsrSource(source))
      if (ok) {
        registeredAsrKeys.push(accelerator)
      } else {
        conflicts.push(`${label}（${accelerator}，被其他程序占用）`)
      }
    } catch {
      conflicts.push(`${label}（${accelerator}，格式无效）`)
    }
  }
  return conflicts
}

/* ============================== 写库必须广播 ============================== */

/**
 * 「写库必须广播」的机制化保证。
 *
 * 为什么必须机制化：提示板窗口在应用启动时就已创建，之后只做 hide/show，
 * React 组件**不会重新挂载**，它只在挂载时和收到 `data:changed` 时刷新会话状态。
 * 所以任何一个改数据的 handler 漏掉广播，就会表现为「提示板一直认为没有会话、
 * 截图按钮永久失效」这类极难排查的问题 —— 历史上真的踩过，而且后来又在
 * 5 个 handler 上重演了一次。
 *
 * 靠人肉逐个记着写 `broadcastToAll(...)` 被证明不可靠，所以把「广播」与
 * 「写库」绑成一个高阶函数：**新增或修改写数据的 handler 一律走这里**，
 * 从机制上杜绝漏写。
 *
 * @param channels 需要广播的通道
 * @param fn       真正的写库逻辑（同步）
 */
function mutating<T extends unknown[], R>(
  channels: readonly string[],
  fn: (...args: T) => R
): (...args: T) => R {
  return (...args: T): R => {
    const result = fn(...args)
    for (const channel of channels) broadcastToAll(channel)
    return result
  }
}

/**
 * 异步版包装器（写库逻辑里有 `await` 时用）。
 *
 * @param shouldBroadcast 依据返回值判断「这次是否真的改了数据」，
 *                        避免只读分支 / 失败分支也触发一次无意义的全量回读。
 */
function mutatingAsync<T extends unknown[], R>(
  channels: readonly string[],
  fn: (...args: T) => Promise<R>,
  shouldBroadcast: (result: R) => boolean = () => true
): (...args: T) => Promise<R> {
  return async (...args: T): Promise<R> => {
    const result = await fn(...args)
    if (shouldBroadcast(result)) {
      for (const channel of channels) broadcastToAll(channel)
    }
    return result
  }
}

/** 常用通道组合 */
const DATA_CHANGED = ['data:changed'] as const
const SETTINGS_CHANGED = ['settings:changed'] as const
/** 既换了数据又改了设置（如切换数据目录、清空全部数据） */
const DATA_AND_SETTINGS = ['data:changed', 'settings:changed'] as const

/* ============================== IPC 注册 ============================== */

/**
 * IPC 来源校验。
 *
 * 全部 70 个 handler 的签名都是 `(_event, ...)` —— event 被直接丢掉，
 * 「谁能调这个通道」完全靠渲染进程自律，主进程没有任何来源校验。
 *
 * 它和窗口层是同一枚硬币的两面：窗口层管「页面会不会被导航到远程地址」，
 * 这里管「万一被导航了，IPC 还有没有第二道闸」。两道都得有。
 *
 * 实现上不逐个改 handler（70 处太容易漏，且新加的 handler 不会自动继承），
 * 而是在注册前把 `ipcMain.handle` / `ipcMain.on` 包一层：只放行「当前存在
 * 的应用窗口」的 webContents。这样新加的通道自动带上校验 —— 和项目里
 * `mutating()` 对「漏写广播」的机制化防御是同一个思路。
 *
 * 为什么用 `webContents.id` 白名单而不是比对 URL：URL 前缀匹配会被
 * `http://localhost:5173.evil.com/x` 这种 host 穿透（`startsWith` 为 true），
 * 而且开发/生产两种 URL 形态还得分开处理。id 白名单两个问题都没有。
 */
let senderGuardInstalled = false

function installSenderGuard(): void {
  if (senderGuardInstalled) return
  senderGuardInstalled = true

  const isTrustedSender = (senderId: number): boolean =>
    BrowserWindow.getAllWindows().some(
      (window) => !window.isDestroyed() && window.webContents.id === senderId
    )

  const originalHandle = ipcMain.handle.bind(ipcMain)
  ipcMain.handle = ((channel: string, listener: (...args: never[]) => unknown) =>
    originalHandle(channel, (event, ...args) => {
      if (!isTrustedSender(event.sender.id)) {
        logger.warn(`[ipc] 拒绝来自非应用窗口的调用: ${channel}`)
        throw new Error('拒绝调用：来源窗口不可信')
      }
      return (listener as (e: unknown, ...a: unknown[]) => unknown)(event, ...args)
    })) as typeof ipcMain.handle

  const originalOn = ipcMain.on.bind(ipcMain)
  ipcMain.on = ((channel: string, listener: (...args: never[]) => void) =>
    originalOn(channel, (event, ...args) => {
      if (!isTrustedSender(event.sender.id)) {
        logger.warn(`[ipc] 丢弃来自非应用窗口的消息: ${channel}`)
        return
      }
      ;(listener as (e: unknown, ...a: unknown[]) => void)(event, ...args)
    })) as typeof ipcMain.on
}

export function registerIpcHandlers(): void {
  installSenderGuard()
  registerSettingsHandlers()
  registerAiHandlers()
  registerKnowledgeHandlers()
  registerSessionHandlers()
  registerMockHandlers()
  registerAsrHandlers()
  registerCaptureHandlers()
  registerWindowHandlers()
  registerAppHandlers()
  registerUpdaterHandlers()
}

/* ------------------------------ 应用更新 ------------------------------ */

/**
 * 三个动作全部是**用户主动触发**：检查、下载、重启安装。
 *
 * `updater:install` 的守卫在控制器里（只有 phase=downloaded 才放行），
 * 这里不做任何"窗口关闭时顺手装一下"的钩子——面试途中的静默重启是红线。
 */
function registerUpdaterHandlers(): void {
  ipcMain.handle('updater:check', async () => getUpdaterController().check())
  ipcMain.handle('updater:download', async () => getUpdaterController().download())
  ipcMain.handle('updater:install', () => getUpdaterController().install())
  /** 设置页晚于托盘检查打开时，用它补一次当前状态，避免界面停在 idle */
  ipcMain.handle('updater:state', () => getUpdaterController().getState())
}

/* ------------------------------ 设置 ------------------------------ */

function registerSettingsHandlers(): void {
  ipcMain.handle(
    'settings:get',
    (): AppSettings & { apiKeyMasked: Record<string, string>; searchKeyMasked: string } => {
      const all = settings.all()
      const apiKeyMasked: Record<string, string> = {}
      for (const provider of Object.keys(PROVIDERS)) {
        apiKeyMasked[provider] = secrets.masked(`api-key-${provider}`)
      }
      /**
       * 搜索 Key 单独报一份掩码。为空时界面要能显示「未单独配置，将复用 DeepSeek 的 Key」——
       * 这个「复用」关系只在主进程里成立，渲染进程看不到 secrets，必须由这里说明。
       */
      const searchKeyMasked = secrets.masked(`search-api-key-${all.searchProvider}`)
      return { ...all, apiKeyMasked, searchKeyMasked }
    }
  )

  ipcMain.handle(
    'settings:patch',
    mutating(SETTINGS_CHANGED, (_event, patch: Partial<AppSettings>) => {
      // 渲染进程监听 settings:changed（App.tsx），不广播的话提示板字号/透明度、
      // 以及切换服务商后的界面都不会跟着更新
      return settings.patch(sanitizeSettingsPatch(patch))
    })
  )

  ipcMain.handle(
    'settings:setApiKey',
    mutating(SETTINGS_CHANGED, (_event, provider: string, key: string) => {
      secrets.write(`api-key-${provider}`, key)
      return secrets.masked(`api-key-${provider}`)
    })
  )

  ipcMain.handle(
    'settings:setAsrCredential',
    mutating(SETTINGS_CHANGED, (_event, name: string, value: string) => {
      secrets.write(name, value)
      return secrets.masked(name)
    })
  )

  ipcMain.handle('settings:getAsrCredentialMasked', (_event, name: string) => secrets.masked(name))

  // 切换数据目录：既换掉了 database 实例（数据变了），又改了 dataDir 设置，
  // 因此两个通道都要广播。
  ipcMain.handle(
    'settings:chooseDataDir',
    mutatingAsync(
      DATA_AND_SETTINGS,
      async () => {
        const window = getMainWindow()
        const result = await dialog.showOpenDialog(window ?? undefined!, {
          title: '选择数据存储位置',
          properties: ['openDirectory', 'createDirectory']
        })
        if (result.canceled || result.filePaths.length === 0) return null

        const parent = result.filePaths[0]
        const target = path.join(parent, 'InterviewAssistantData')
        const previous = settings.get('dataDir')

        try {
          // 先把当前数据落盘，再整份复制到新目录
          database.flush()
          fs.mkdirSync(target, { recursive: true })

          // 迁移数据文件 + 外置截图目录（只迁 JSON 会让历史截图全部失效）
          migrateDataDir(previous, target)

          /**
           * 顺序很重要：**先建实例，成功了再落设置**。
           *
           * 以前是先 `settings.patch({dataDir})` 再 `new Database(target)`。
           * 如果后者抛错（目标盘只读、权限不足、路径被占用），设置已经指向新目录，
           * 而运行期的 database 还是旧实例 —— 本次运行里 `flush()` 写旧目录、
           * `openDataDir` 打开新目录、截图写旧目录；重启后应用去读新目录。
           * 数据和截图从此分居两处，用户完全无法理解发生了什么。
           */
          const nextDatabase = new Database(target)
          const nextShots = new ScreenshotStore(target)

          settings.patch({ dataDir: target })
          database = nextDatabase
          // 截图目录跟着数据目录走，必须一起换，否则换目录后历史截图全部丢失
          shots = nextShots
          return target
        } catch (error) {
          throw new Error(
            error instanceof Error ? `切换数据目录失败：${error.message}` : '切换数据目录失败'
          )
        }
      },
      // 用户取消时并没有动任何数据，不必惊动其它窗口
      (target) => target !== null
    )
  )

  // 清空数据后知识库被重新播种，因此数据与设置都要通知
  ipcMain.handle(
    'settings:clearAllData',
    mutating(DATA_AND_SETTINGS, () => {
      database.clearAll()
      database.removeAllShots()
      return true
    })
  )
}

/* ------------------------------ AI ------------------------------ */

function registerAiHandlers(): void {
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
   * 「回答语言」的会话内状态（仅内存，不落库）：
   * 记住每场面试里的持久语言切换（「接下来用英文」）与上一题判出的面试官语言。
   * 放在进程级 Map 里，是因为 `ai:ask` 每次都是新的 IPC 调用，没有常驻的会话对象。
   */
  const answerLanguageStates = new Map<string, AnswerLanguageState>()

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

        const session = database.listSessions().find((item) => item.id === sessionId)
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
            // 否则卡片刚出、下一句转写就把屏幕刷掉了
            broadcastToAll('ai:firstToken', { requestId })
            for (let offset = 0; offset < text.length; offset += 24) {
              if (signal.aborted) break
              broadcastToAll('ai:token', { requestId, token: text.slice(offset, offset + 24) })
              await new Promise((resolve) => setTimeout(resolve, 6))
            }
            if (signal.aborted) return { ok: true, skipped: true, reason: 'aborted' }

            let cardTurnId: string | undefined
            if (saveTurn && session && !session.endedAt) {
              const saved = database.addTurn(sessionId, {
                question,
                answer: text,
                speakerLabel: 'interviewer'
              })
              cardTurnId = saved?.id
              if (cardTurnId) {
                database.updateTurn(sessionId, cardTurnId, {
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
          : findKbMatch(matchQuery, database.listKnowledgeBases(), activeKBIds, {
              enableBM25: settings.get('enableBM25'),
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
          ? (database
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
            // 逐字稿直出同样是「答案上屏」，先让提示板进阅读锁定态
            broadcastToAll('ai:firstToken', { requestId })
            for (let offset = 0; offset < text.length; offset += 24) {
              if (signal.aborted) break
              broadcastToAll('ai:token', { requestId, token: text.slice(offset, offset + 24) })
              await new Promise((resolve) => setTimeout(resolve, 6))
            }
            if (signal.aborted) return { ok: true, skipped: true, reason: 'aborted' }

            let verbatimTurnId: string | undefined
            if (saveTurn && session && !session.endedAt) {
              const saved = database.addTurn(sessionId, {
                question,
                answer: text,
                speakerLabel: 'interviewer'
              })
              verbatimTurnId = saved?.id
              if (verbatimTurnId) {
                database.updateTurn(sessionId, verbatimTurnId, {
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
        const splitBrainGuard = buildSplitBrainGuardBlock({
          /**
           * 「上一题」= 当前这一题**之前**的那一轮。
           *
           * 直接取 `recentTurns.at(-1)` 会踩两类调用点：
           *   · Alt+E 纠偏后重刷（`saveTurn: false`）——当前题已经落库，
           *     排在最后的正是它自己，于是纠偏写到上一题的口述永远读不到；
           *   · 同一题重答（换角度 / 展开细节）——同上。
           * 题面相同的最后一条要剥掉，露出来的才是真正在它前面的那一轮。
           */
          previousTurn: (recentTurns.at(-1)?.question === askedQuestion
            ? recentTurns.slice(0, -1)
            : recentTurns
          ).at(-1) ?? null,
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
        const appLanguageCode = settings.get('language') === 'en' ? 'en-US' : 'zh-CN'
        let languageState = answerLanguageStates.get(sessionId)
        if (!languageState) {
          languageState = createAnswerLanguageState()
          answerLanguageStates.set(sessionId, languageState)
        }
        const resolvedLanguage = resolveAnswerLanguage(
          settings.get('asrLanguage') || 'zh-CN',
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
        const cappedBudget =
          typeof budgetCap === 'number' && budgetCap > 0
            ? Math.min(effectiveCharBudget, Math.floor(budgetCap))
            : effectiveCharBudget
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
          knowledgeBases: database.listKnowledgeBases(),
          activeIDs: activeKBIds,
          question: matchQuery,
          mustInclude: kbMatch ? { kbId: kbMatch.kbId, entryId: kbMatch.entryId } : null,
          enabled: settings.get('kbRetrievalEnabled')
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
            buildCandidateVoiceContext(asr.getCandidateContextEntries())
          ),
          settings.get('answerOnlyMode')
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

        /** 提示词拼好的时刻，用来把「建提示词」和「等模型」分开 */
        const promptReadyAt = Date.now()
        /** 首字时刻：`onToken` 第一次被调用时记下，用来算「多久看到第一个字」 */
        let firstTokenAt = 0
        /**
         * 已经推给提示板的全部 token。
         *
         * 中断 / 超时 / 长度截断之后 `streamResponse` 会抛异常，`answer` 这个
         * 局部变量根本没被赋值 —— 但如果此时一个字都没落库，下一轮历史里就
         * 完全没有这一题，模型会把它当新问题重问一遍。所以留一份末态文本，
         * 中断分支拿它落一条 `isTruncated` 的残稿记录（历史里只显示题面 +
         * 「未采用」，见 `renderHistoryTurn`）。
         */
        let emittedText = ''
        /**
         * 服务端把答案砍在半句（`finish_reason==='length'` / `stop_reason==='max_tokens'` /
         * Gemini `MAX_TOKENS`）。
         *
         * 这条路径**不抛异常**：请求成功、有正文、字数看起来也正常，只是最后一句断在半截。
         * 不标记的话，这半句话会被当成「我上一次完整说过的回答」喂回下一轮历史，
         * 模型下一轮就会接着这半句往下编。
         *
         * 与 `catch` 分支的区别：那里是**没拿到完整响应**（中断/超时），这里是
         * **拿到了完整响应、但内容被上游的 max_tokens 截断**。两者都标 `isTruncated`。
         */
        let stoppedByLength = false
        try {
          let answer = await streamResponse(config, systemPrompt, userPrompt, answerMaxTokens, {
            onToken: (token) => {
              /**
               * 首字单独广播一次，渲染端据此进入**阅读锁定态**。
               *
               * 为什么不让渲染端自己看着 `answer === ''` 判断：拦截层要挡住的是
               * 「答案正在被阅读时被新问题顶走」，而渲染端的 answer 在重答、替换、
               * 救命卡这几条路径上会被重置，本地判断会在这些边界上漏锁。
               * 主进程知道「这一次请求真的开始吐字了」，是最可靠的信号源。
               */
              emittedText += token
              if (!firstTokenAt) {
                firstTokenAt = Date.now()
                broadcastToAll('ai:firstToken', { requestId })
              }
              broadcastToAll('ai:token', { requestId, token })
            },
            signal,
            cacheLabel: questionType,
            temperature: answerTemperature(),
            onTruncated: () => {
              stoppedByLength = true
            }
          })

          /**
           * 输出侧兜底：提示词允许「带猜测的确认」，但模型仍可能整句反问。
           *
           * 两段式，**本处**重试上限 1 次（另受全局 `retryBudget` 约束）：
           *   1. 首次命中 → 重生成一次（不流式推 token，避免和第一遍叠在一起）
           *   2. 重试仍命中 → 不再请求第三次，整体替换为兜底话术
           *   3. 重试为空 / 失败 → 保留第一遍，至少不是空的
           *
           * 双层约束不是冗余：本处上限防同一环节反复重试，全局预算防
           * 三个环节叠加。只有本处上限时，最坏情况是 4 次请求。
           */
          if (decideClarificationAction(answer, false) === 'retry' && spendRetry('clarification')) {
            try {
              const retry = await streamResponse(
                config,
                systemPrompt,
                `${userPrompt}\n\n（不要反问。直接按最近一轮的话题作答；如果指代不清，先用一句话说明你理解的是哪个话题，然后回答。）`,
                // 重试必须用与首次相同的预算：项目介绍要 2500 tokens，
                // 这里再卡一个固定上限，重试出来的答案必然被砍在半句上。
                maxTokens,
                { onToken: () => {}, signal }
              )
              const trimmed = retry.trim()
              if (!trimmed) {
                // 重试拿到空结果：保留第一遍，不把空字符串写进历史
              } else if (decideClarificationAction(trimmed, true) === 'accept') {
                answer = trimmed
                broadcastToAll('ai:replace', { requestId, text: answer })
              } else {
                // 第二次仍在反问：降级为兜底话术，不再消耗第三次请求
                answer = CLARIFICATION_FALLBACK
                broadcastToAll('ai:replace', { requestId, text: answer })
                writeDiagLog(
                  `[clarification_fallback] type=${questionType} question=${question.slice(0, 60)}`
                )
              }
            } catch (retryError) {
              // 被新提问中止时必须继续往外抛，不能把上一轮的答案写进历史
              if (signal.aborted) throw retryError
              // 其它失败保留第一遍结果，不影响主流程
            }
          }

          /**
           * 追问重复兜底：提示词说了「别重复」，但模型仍可能把上一轮补过的内容
           * 换个说法再讲一遍（真实会话里连着两次「还有吗」，相似度 0.572）。
           *
           * 只对**追问**生效，**本处**重试上限 1 次（另受全局 `retryBudget` 约束）：
           *  - 正常重复提问（面试官复述同一题）本来就要内容相近，不能拦；
           *  - 重试后取「更像上一题的那份」之外的那份，等于保证不劣化；
           *  - 被新提问中止时照旧往外抛，不把上一轮的答案写进历史。
           */
          if (continuation) {
            const previousAnswer = recentTurns.at(-1)?.answer ?? ''
            const similarity = previousAnswer
              ? questionSimilarity(answer, previousAnswer)
              : 0
            if (similarity >= ANSWER_REPEAT_THRESHOLD && spendRetry('continuation')) {
              try {
                const retry = await streamResponse(
                  config,
                  systemPrompt,
                  `${userPrompt}\n\n（你刚才那段和上一题几乎重复了。换一个完全不同的项目或角度重答，` +
                    '不许再用上一题讲过的例子、数字和句式。）',
                  maxTokens,
                  { onToken: () => {}, signal }
                )
                const candidate = retry.trim()
                if (candidate) {
                  const next = questionSimilarity(candidate, previousAnswer)
                  writeDiagLog(
                    `[continuation_retry] type=${questionType} ` +
                      `sim=${similarity.toFixed(2)}->${next.toFixed(2)}`
                  )
                  if (next < similarity) {
                    answer = candidate
                    broadcastToAll('ai:replace', { requestId, text: answer })
                  }
                }
              } catch (retryError) {
                if (signal.aborted) throw retryError
                // 其它失败保留第一遍，至少不是空的
              }
            }
          }

          /**
           * 被下一次提问中止：不落库、不报错。
           *
           * 用户已经问了新问题，这条半截答案对他没价值；落库反而会在历史里
           * 留下一条断句（真实会话导出里就有一条停在「用 SOS2」的自我介绍）。
           * 也不弹 toast —— 中止是用户自己触发的，不是故障。
           */
          if (signal.aborted) {
            writeDiagLog(
              `[answer_aborted] type=${questionType} chars=${countAnswerChars(answer)}`
            )
            broadcastToAll('ai:done', { requestId, text: '', aborted: true })
            return { ok: false, aborted: true }
          }

          /**
           * 半句兜底：流被上游掐断时 `consumeSSE` 读到 `done` 就正常结束，
           * 拿到的是一段残文，不报错、也不超预算，`trimToCharBudget` 管不到。
           * 这里把它切回最后一个停顿点，宁可少一句，不留半句。
           */
          const tidied = tidyAnswerTail(answer)
          if (tidied.trimmed) {
            writeDiagLog(
              `[length_tail] type=${questionType} ` +
                `${countAnswerChars(answer)}->${countAnswerChars(tidied.text)}`
            )
            answer = tidied.text
            broadcastToAll('ai:replace', { requestId, text: answer })
          }

          /**
           * 字数硬兜底。
           *
           * 提示词里的字数上限在真实测试里全部被突破（60 字上限写出 114 字），
           * `max_tokens` 也兜不住（中文 tokenizer 比估计省）。所以落库前按句砍一次：
           * 保留完整句，宁可少说一句，也不留半句。
           *
           * `charBudget` 在上面的题型判定处已经算好（命中知识库时会被放宽），
           * 这里直接用，不要重新取 `QUESTION_BUDGETS`——那会把放宽结果覆盖掉。
           */
          const enumeration = promisedEnumeration(answer)
          const enumerationComplete = Boolean(
            enumeration && enumeration.delivered >= enumeration.count
          )
          if (enumerationComplete && enumeration) {
            writeDiagLog(
              `[enumeration_complete] type=${questionType} ` +
                `promised=${enumeration.count} delivered=${enumeration.delivered} budget+180`
            )
          }
          let wasTrimmed = false
          if (charBudget > 0) {
            const effectiveBudget = enumerationComplete ? charBudget + 180 : charBudget
            const limited = trimToCharBudget(answer, effectiveBudget)
            if (limited.trimmed) {
              /**
               * `fence=yes`：代码块被剥掉、只留了正文（见 `CODE_FENCE_MAX_RATIO`）。
               * 这行单独标出来，否则从 `2631->706` 看不出是裁剪生效还是丢掉了一整段代码。
               */
              const fenceDropped = answer.includes('```') && !limited.text.includes('```')
              writeDiagLog(
                `[length_trim] type=${questionType} ${countAnswerChars(answer)}->${countAnswerChars(limited.text)}` +
                  (fenceDropped ? ' fence=yes' : '')
              )
              answer = limited.text
              wasTrimmed = true
            }
          }

          const closingQuestion = stripClosingClarifyingQuestion(answer)
          if (closingQuestion.trimmed) {
            writeDiagLog(
              `[closing_question] type=${questionType} ` +
                `${countAnswerChars(answer)}->${countAnswerChars(closingQuestion.text)}`
            )
            answer = closingQuestion.text
            broadcastToAll('ai:replace', { requestId, text: answer })
          }

          /**
           * 短答重试：Q9 出现过一次 79 字、只写 3/4 个编号项就早停。
           * 最多补一次，且只有候选更长/更完整才采用。
           * 它排在全局预算的最后一位：预算被 clarification/continuation 用光时，
           * 这里会被跳过并留下 `[retry_budget] skip=completion` 日志。
           *
           * 2026-11-10：从「只对 design」扩到 fit / behavioral 的多问句。
           * Q24「有没有 offer？为什么不去？」改成 fit 后两问都答了，但 30 题
           * 全量回放里模型把首项的「1.」漏写了，只剩「2.」——内容齐、格式残。
           * 只对这两类加，是因为它们的类型块（three beats / STAR）本来就会跟
           * 编号骨架抢指令；design / technical 的骨架实测稳定，不必多花一次请求。
           */
          const needsCompletionRetry = shouldRetryMultiPart(
            questionType,
            explicitPartCount,
            answer
          )
          if (needsCompletionRetry && spendRetry('completion')) {
            writeDiagLog(
              `[completion_retry] type=${questionType} parts=${explicitPartCount} ` +
                `chars=${countAnswerChars(answer)} items=${countNumberedItems(answer)}`
            )
            try {
              const retry = await streamResponse(
                config,
                systemPrompt,
                `${userPrompt}\n\n你上一版只写了 ${countAnswerChars(answer)} 字，编号项不足 ${explicitPartCount} 个。` +
                  `请保留以下已有内容，补全到 ${explicitPartCount} 个编号项，输出完整答案，不要只输出补充部分。\n\n` +
                  `--- 已写答案 ---\n${answer}`,
                maxTokens,
                {
                  onToken: () => {},
                  signal,
                  cacheLabel: `${questionType}-retry`,
                  temperature: answerTemperature()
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
                answer = candidate
                broadcastToAll('ai:replace', { requestId, text: answer })
                writeDiagLog(
                  `[completion_retry_done] type=${questionType} ` +
                    `items=${currentItems}->${candidateItems} chars=${countAnswerChars(answer)}`
                )
              }
            } catch (retryError) {
              if (signal.aborted) throw retryError
              // 重试失败保留第一版，不阻塞落库
            }
          }

          /**
           * 每条回答留一行体检记录。
           *
           * 真实测试时，报告里的字数和预算判定用的是两套尺子（`text.length` vs
           * 去空白计字），看日志会以为「125 字却没被截断」。这行把题型、实际字数、
           * 预算、是否截断写在一起，用户反馈「回答被砍了」时也能直接看出原因。
           */
          /**
           * 技术深水区：给生僻 API 补中文呼叫锚点。
           *
           * 流式已经把原始术语逐字推给了提示板，所以必须广播一次 `ai:replace`
           * 让提示板整体替换，否则注释只存在于落库文本、屏幕上永远看不到。
           * 只作用在技术深水区，HR 日常题本来就不该出现英文术语。
           */
          if (register === 'tech_deep') {
            const annotated = annotateTechTerms(answer)
            if (annotated !== answer) {
              answer = annotated
              broadcastToAll('ai:replace', { requestId, text: answer })
            }
          }

          writeDiagLog(
            `[answer] type=${questionType} chars=${countAnswerChars(answer)}` +
              ` max=${charBudget || 'none'} trimmed=${wasTrimmed ? 'yes' : 'no'}` +
              (kbMatch ? ' kb=yes' : '') +
              (stoppedByLength ? ' server_truncated=yes' : '')
          )

          /**
           * 分段计时。四个数对应四种「慢」：
           *   prep  —— 建提示词（读库、拼上下文、拼 KB）。正常应 < 20ms。
           *   prompt—— 提示词总字数。KB 越大、历史越长，这个数越大，
           *            首字也跟着慢（上传 + 预填充都在服务端按这个量算钱和时间）。
           *   first —— 从进函数到第一个字。扣掉 prep 就是「建连 + 服务端排队 + 预填充」。
           *   total —— 整段生成完。
           */
          writeDiagLog(
            `[timing] type=${questionType} prep=${promptReadyAt - askStartedAt}` +
              ` prompt=${systemPrompt.length + userPrompt.length}` +
              ` first=${firstTokenAt ? firstTokenAt - askStartedAt : -1}` +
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
          // 会话已结束就不再写历史：提示板可能还握着一份过期引用（例如刚被结束、
          // 或渲染进程没来得及清），这里在权威层再挡一次，避免答案落进已结束的会话。
          if (saveTurn && session && !session.endedAt) {
            const savedTurn = database.addTurn(sessionId, {
              question,
              answer,
              speakerLabel: 'interviewer'
            })
            turnId = savedTurn?.id
            // 复盘报告要知道这道题有没有命中资料库
            if (turnId) {
              database.updateTurn(sessionId, turnId, {
                kbMatched: Boolean(kbMatch),
                shadowCorrection,
                /**
                 * 只写 `true`，不写 `false`：老数据没有这个字段，
                 * 无谓地写 false 会让 `git diff` 式比对看不出「哪些轮真被截断」。
                 * 长度截断的答案仍然落库（前面几轮的字是真实产出、对复盘有用），
                 * 只是下一轮历史里不会把它当完整回答重放 —— 见 `renderHistoryTurn`。
                 */
                ...(stoppedByLength ? { isTruncated: true } : {})
              })
            }
          }
          broadcastToAll('ai:done', { requestId, text: answer, turnId })
          rememberAnswerForSpeaker(question, answer)
          return { ok: true, text: answer, turnId }
        } catch (error) {
          const message = error instanceof Error ? error.message : 'AI 调用失败'
          /**
           * 中断 / 超时 / 新提问顶掉：把已经吐出来的残稿留成一条 `isTruncated`
           * 记录，而不是整轮丢弃。
           *
           * 为什么必须落库：本轮一个字都没进历史时，下一轮模型会把同一题当
           * 新问题重新答一遍，屏幕上就出现「同一个问题答两次」。而落成完整
           * 答案更糟 —— 那是半句话。所以落一条带标记的记录，`renderHistoryTurn`
           * 只回放题面和「未采用」。
           */
          if (emittedText.trim() && saveTurn && session && !session.endedAt) {
            try {
              const truncatedTurn = database.addTurn(sessionId, {
                question,
                answer: emittedText.trim(),
                speakerLabel: 'interviewer'
              })
              if (truncatedTurn?.id) {
                database.updateTurn(sessionId, truncatedTurn.id, {
                  isTruncated: true,
                  kbMatched: Boolean(kbMatch),
                  shadowCorrection
                })
                writeDiagLog(
                  `[truncated] type=${questionType} chars=${countAnswerChars(emittedText)}` +
                    ` reason=${JSON.stringify(message.slice(0, 40))}`
                )
              }
            } catch (saveError) {
              // 残稿记录失败不能盖掉真正的报错信息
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

        const session = database.listSessions().find((item) => item.id === sessionId)

        /**
         * 截图问答同样走检索规划，否则大库用户在两条链路里会得到不一致的资料量。
         *
         * 差异只在 `mustInclude`：这条链路没有 `findKbMatch` 的命中结论
         * （question 是可选的，常常只有图），所以只按题面词做相关性排序。
         * 提示词本身仍用截图专用的 `buildStructuredTechnicalSystemPrompt`。
         */
        const shotPlan = planKbInjection({
          knowledgeBases: database.listKnowledgeBases(),
          activeIDs: session?.activeKBIds ?? [],
          question: question?.trim() ?? '',
          mustInclude: null,
          enabled: settings.get('kbRetrievalEnabled')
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
          answerOnly: Boolean(settings.get('answerOnlyMode'))
        })

        const signal = beginAskRequest()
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
              onToken: (token) => broadcastToAll('ai:token', { requestId, token }),
              signal
            },
            image
          )

          let turnId: string | undefined
          // 同 ai:ask：会话已结束就不再写历史
          if (saveTurn && session && !session.endedAt) {
            const turn = database.addTurn(sessionId, {
              question: question?.trim() || '［截图问答］',
              answer,
              speakerLabel: 'interviewer'
            })
            turnId = turn?.id
            // 截图落盘为独立文件，JSON 里只存相对路径（BUG-02）：
            // 之前 base64 内联进数据文件，40 轮截图 ≈ 15.7MB 且每次落盘整体重写
            if (turn) {
              const rel = shots.save(turn.id, imageDataUrl)
              if (rel) database.setTurnScreenshot(sessionId, turn.id, rel)
            }
          }
          broadcastToAll('ai:done', { requestId, text: answer, turnId })
          rememberAnswerForSpeaker(question, answer)
          return { ok: true, text: answer, turnId }
        } catch (error) {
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
        const provider = settings.get('searchProvider')
        /**
         * Key 的取法：先找专门给搜索配的，没有再复用当前模型服务商的。
         * 默认模型就是 DeepSeek，所以绝大多数用户什么都不用配就能用。
         */
        const apiKey =
          secrets.read(`search-api-key-${provider}`) ||
          (provider === 'deepseek' ? secrets.read('api-key-deepseek') : '')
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
        const digest = database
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

        let kb = database.listKnowledgeBases().find((item) => item.name === PREP_KB_NAME)
        if (!kb) {
          kb = database.createKnowledgeBase(PREP_KB_NAME, '一键备战生成的押题，内容为 AI 推测，不是资料原文')
        }
        const titles = new Set(kb.entries.map((entry) => entry.title.trim()))
        let added = 0
        for (const item of plan.qa) {
          if (titles.has(item.question)) continue
          database.addEntry(kb.id, {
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

/* ------------------------------ 知识库 ------------------------------ */

/**
 * 知识库处理器。
 *
 * 与会话处理器同理：改数据就要广播 `data:changed`，否则其他窗口（提示板）
 * 与主窗口的知识库列表会停在旧状态。批量导入只在结束后广播一次，避免逐条刷屏。
 */
function registerKnowledgeHandlers(): void {
  /** 内置资料只读：只回报摘要，正文留在主进程，避免渲染进程把整份资料搬来搬去 */
  ipcMain.handle('presets:list', () => presetSummaries())

  ipcMain.handle('kb:list', () => {
    const list = database.listKnowledgeBases()
    // 先返回、再预热：大库同步预热会让「打开知识库」卡一下
    setImmediate(() => warmKbCache(list))
    return list
  })

  ipcMain.handle('kb:create', (_event, name: string, desc: string) => {
    /**
     * 入参来自渲染进程，必须校验类型。
     * 实测：把对象当成 name 传进来时，知识库的 name 会变成一个对象，
     * 「面试准备」页渲染 `kb.name` 会触发 React error #31（Objects are not valid
     * as a React child），整个主窗口直接变成空白页。
     * 这里提前抛出可读错误，让调用方拿到异常而不是把数据写坏。
     */
    if (typeof name !== 'string' || !name.trim()) {
      throw new Error('创建知识库失败：名称必须是非空字符串')
    }
    const kb = database.createKnowledgeBase(name.trim(), typeof desc === 'string' ? desc : '')
    broadcastToAll('data:changed')
    return kb
  })

  ipcMain.handle('kb:update', (_event, id: string, patch: { name?: string; desc?: string }) => {
    const kb = database.updateKnowledgeBase(id, patch)
    broadcastToAll('data:changed')
    return kb
  })

  ipcMain.handle('kb:delete', (_event, id: string) => {
    const result = database.deleteKnowledgeBase(id)
    broadcastToAll('data:changed')
    return result
  })

  ipcMain.handle(
    'kb:addEntry',
    (_event, kbId: string, input: { title: string; content: string; source?: string }) => {
      const entry = database.addEntry(kbId, input)
      broadcastToAll('data:changed')
      return entry
    }
  )

  ipcMain.handle(
    'kb:updateEntry',
    (
      _event,
      kbId: string,
      entryId: string,
      patch: { title?: string; content?: string; aliases?: string[]; isEnabled?: boolean }
    ) => {
      const entry = database.updateEntry(kbId, entryId, patch)
      broadcastToAll('data:changed')
      return entry
    }
  )

  ipcMain.handle('kb:deleteEntry', (_event, kbId: string, entryId: string) => {
    const result = database.deleteEntry(kbId, entryId)
    broadcastToAll('data:changed')
    return result
  })

  /** 选择并导入本地文件 */
  ipcMain.handle('kb:importFiles', async (_event, kbId: string) => {
    const window = getMainWindow()
    const result = await dialog.showOpenDialog(window ?? undefined!, {
      title: '导入知识库文件',
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: '文档', extensions: SUPPORTED_EXTENSIONS.map((ext) => ext.replace('.', '')) },
        { name: '全部文件', extensions: ['*'] }
      ]
    })
    if (result.canceled) return { imported: 0, failed: [] as string[] }

    let imported = 0
    const failed: string[] = []
    for (const filePath of result.filePaths) {
      try {
        const document = await extractDocument(filePath)
        if (!document.text.trim()) {
          failed.push(`${path.basename(filePath)}：未提取到文本`)
          continue
        }
        database.addEntry(kbId, {
          title: document.title,
          content: document.text,
          source: 'file'
        })
        imported += 1
      } catch (error) {
        failed.push(
          `${path.basename(filePath)}：${error instanceof Error ? error.message : '解析失败'}`
        )
      }
    }
    if (imported > 0) broadcastToAll('data:changed')
    return { imported, failed }
  })

  /**
   * 导入公开网页。
   *
   * 注意：这里没有 `kb:importPaths`（按任意本地路径导入）。那个通道的路径
   * 完全由调用方给，等于把「渲染进程执行权」直接兑换成「读任意本地文件」，
   * 而它在渲染进程里零调用方（拖拽导入 UI 早已下线）—— 已删除。
   * 需要导入本地文件请走 `kb:importFiles`：路径由主进程弹对话框决定。
   */
  ipcMain.handle('kb:importUrl', async (_event, kbId: string, url: string) => {
    const page = await fetchUrl(url)
    const entry = database.addEntry(kbId, {
      title: page.title,
      content: page.text,
      source: 'url'
    })
    broadcastToAll('data:changed')
    return entry
  })
}

/* ------------------------------ 会话 ------------------------------ */

/**
 * 会话处理器。
 *
 * ⚠️ 每个改动会话的处理器都必须广播 `data:changed`。
 *
 * 悬浮提示板只在**挂载时**和**收到 `data:changed` 时**刷新会话状态，而它在应用启动
 * （`app.whenReady` 里的 `showOverlay()`）时就已创建，之后只做 hide/show，
 * React 组件**不会重新挂载**。所以一旦这里漏掉广播，就会出现：
 *   - 主窗口点了「开始面试」，提示板却仍然显示「还没有进行中的面试」；
 *   - 截图按钮因为 `sessionIdRef` 一直是 null 而**永久失效**（它不像语音那样会先重查）。
 */
function registerSessionHandlers(): void {
  ipcMain.handle('session:list', () => database.listSessions())

  ipcMain.handle(
    'session:create',
    (
      _event,
      input: { title: string; role?: string; context?: string; activeKBIds?: string[]; kind?: 'formal' | 'mock' }
    ) => {
      const session = database.createSession(input)
      broadcastToAll('data:changed')
      return session
    }
  )

  ipcMain.handle('session:update', (_event, id: string, patch: Record<string, unknown>) => {
    // 白名单：只放行可写字段，其余（id / turns / startedAt / kind / …）一律丢弃
    const safe = pickWritable(patch, SESSION_WRITABLE_KEYS)
    const session = database.updateSession(id, safe)
    /**
     * 防御：只要有任何路径把 `endedAt` 写进去，就必须同时停识别。
     * 正式结束请走 `session:end`；这里兜住「未来有人用 update 结束会话」的情况，
     * 否则会重现 BUG-18（结束后麦克风还开着、内容继续往已结束会话里写）。
     */
    if (safe.endedAt) {
      asr.stop()
      activeAskController?.abort()
      broadcastToAll('session:ended', { sessionId: id })
    }
    broadcastToAll('data:changed')
    return session
  })

  /**
   * 结束一场面试 —— **由主进程统一收口**，而不是让渲染进程自己拼流程。
   *
   * 为什么必须放在主进程：语音识别（豆包 WebSocket）与音频管线的状态都在主进程，
   * 而音频采集活在提示板页面里。之前 `stopInterview` 只做了「记结束时间 + 隐藏提示板」，
   * `overlay.hide()` 只是把窗口藏起来、页面照常运行，于是**识别与麦克风占用都不会停**，
   * 而提示板记住的会话引用也没清，结束后识别出的内容还会继续写进这个已结束的会话。
   * 全项目只有提示板自己的「静音 / ✕」两个按钮会停识别，主窗口的「结束面试」压根没接这条线。
   *
   * 这里按「先停、后藏」的顺序收尾：
   *   1. 标记会话结束；
   *   2. 直接在主进程停掉 ASR（不依赖渲染进程是否还记得要停）；
   *   3. 中止在途的 AI 生成（避免结束后还在烧 token、还往历史里写）；
   *   4. 广播 `session:ended`，让提示板停掉本地音频采集、清空会话引用，并**自己收起自己**
   *      —— 由提示板负责隐藏，才能保证「音频已停」严格发生在「窗口隐藏」之前。
   */
  ipcMain.handle(
    'session:end',
    mutating(DATA_CHANGED, (_event, id: string) => {
      const session = database.updateSession(id, { endedAt: Date.now() })

      asr.stop()
      activeAskController?.abort()

      broadcastToAll('session:ended', { sessionId: id })
      return session
    })
  )

  /**
   * 按需读取截图。
   * JSON 里只存相对路径，历史页要看图时才把那一张读成 data: URL（带内存缓存）；
   * 兼容旧数据：base64 内联的直接原样返回，无需迁移。
   */
  ipcMain.handle('session:getScreenshot', (_event, turnId: string) => {
    for (const session of database.listSessions()) {
      const turn = session.turns.find((item) => item.id === turnId)
      if (!turn) continue
      const value = turn.screenshotData
      if (!value) return null

      if (value.startsWith('data:')) {
        /**
         * 旧数据懒迁移：读到内联 base64 时顺手落盘并改写为相对路径。
         * 这样老用户的历史截图会在第一次查看时被逐步搬出去，数据文件跟着变小；
         * 迁移失败（磁盘满等）就原样返回，不影响本次显示。
         * 这是一次「读操作里的幂等副作用」：可见结果不变，因此不广播 data:changed。
         */
        const rel = shots.save(turn.id, value)
        if (rel) {
          database.setTurnScreenshot(session.id, turn.id, rel)
          return shots.read(rel) ?? value
        }
        return value
      }

      return shots.read(value)
    }
    return null
  })

  /**
   * 导出面试记录。
   *
   * 渲染进程只传「哪一场 + 什么格式」，写入位置一律由主进程弹保存对话框让用户选——
   * 不让渲染进程指定任意路径，否则等于给它开了个写盘后门。
   * e2e 里通过覆盖 `dialog.showSaveDialog` 来跳过人工选择（见 `_qa/e2e/export-main.js`）。
   */
  ipcMain.handle(
    'session:export',
    async (
      _event,
      payload: { sessionId: string; format: ExportFormat }
    ): Promise<ExportSessionResult> => {
      const session = database.listSessions().find((item) => item.id === payload?.sessionId)
      if (!session) return { ok: false, error: '找不到这场面试记录' }

      const meta = EXPORT_FORMATS.find((item) => item.id === payload?.format)
      if (!meta) return { ok: false, error: '不支持的导出格式' }

      const picked = await dialog.showSaveDialog(getMainWindow() ?? undefined!, {
        title: '导出面试记录',
        defaultPath: path.join(app.getPath('downloads'), buildExportFileName(session, meta.id)),
        filters: [
          { name: meta.label, extensions: [meta.ext.replace('.', '')] },
          { name: '所有文件', extensions: ['*'] }
        ]
      })
      if (picked.canceled || !picked.filePath) return { ok: false, canceled: true }

      try {
        const written = writeSessionExport(session, meta.id, picked.filePath, {
          dataDir: settings.get('dataDir')
        })
        return { ok: true, path: written.path, shots: written.shots }
      } catch (error) {
        return {
          ok: false,
          error: `导出失败：${error instanceof Error ? error.message : String(error)}`
        }
      }
    }
  )

  ipcMain.handle('session:delete', (_event, id: string) => {
    // 截图已外置为独立文件，删会话时要把它们一并清掉
    const shotsToRemove =
      database
        .listSessions()
        .find((item) => item.id === id)
        ?.turns.map((turn) => turn.screenshotData)
        .filter((value): value is string => !!value && value.startsWith('shots/')) ?? []
    const result = database.deleteSession(id)
    if (result) shots.removeAll(shotsToRemove)
    broadcastToAll('data:changed')
    return result
  })

  /**
   * 手工写入一轮问答。
   *
   * 保留原因：3 个 e2e 脚本（main / export-main / export-shot-main）用它造夹具，
   * 而它也是 `ai:ask` 内部同一个 `database.addTurn` 原语。删掉会连带失去
   * 「写库必广播」和「导出三种格式」两块回归覆盖，代价大于收益。
   *
   * 但它必须校验入参：以前是 `{question, answer}` 原样透传，任何长度/类型都能进来。
   * 现在限制为字符串 + 长度上限，非法载荷直接拒绝而不是写进历史。
   */
  ipcMain.handle(
    'session:addTurn',
    mutating(
      DATA_CHANGED,
      (
        _event,
        sessionId: string,
        input: { question: string; answer: string; speakerLabel?: 'unknown' | 'candidate' | 'interviewer' }
      ) => {
        if (typeof sessionId !== 'string' || !sessionId) throw new Error('会话 ID 无效')
        if (!input || typeof input.question !== 'string' || typeof input.answer !== 'string') {
          throw new Error('问答内容必须是字符串')
        }
        const label =
          input.speakerLabel === 'candidate' || input.speakerLabel === 'interviewer'
            ? input.speakerLabel
            : 'unknown'
        return database.addTurn(sessionId, {
          question: input.question.slice(0, MAX_TURN_TEXT),
          answer: input.answer.slice(0, MAX_TURN_TEXT),
          speakerLabel: label
        })
      }
    )
  )

  ipcMain.handle(
    'session:updateTurn',
    mutating(DATA_CHANGED, (_event, sessionId: string, turnId: string, patch: Record<string, unknown>) =>
      // 同上：白名单，`id` / `question` / `createdAt` 等不可写
      database.updateTurn(sessionId, turnId, pickWritable(patch, TURN_WRITABLE_KEYS))
    )
  )

  /**
   * Alt+E 极速纠偏：把「我刚才实际说的是什么」写到上一轮的双轨事实里。
   *
   * 为什么单独开一条 handler 而不是用 `session:updateTurn`：
   * 那条走 `TURN_WRITABLE_KEYS` 白名单，渲染进程能改的字段必须收敛；
   * 而 `truthSource` 一旦能被随便写，双轨事实就失去可追溯性
   * （它回答的是「这条事实是采到的还是猜的」，不是「用户想让它是什么」）。
   * 这里固定写 `manual_override`，并只允许改口述原文。
   */
  ipcMain.handle(
    'ai:overrideLastSpoken',
    mutating(
      DATA_CHANGED,
      (_event, payload: { sessionId: string; text: string; turnId?: string }) => {
        const sessionId = String(payload?.sessionId ?? '')
        const text = String(payload?.text ?? '')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, MAX_TURN_TEXT)
        if (!text) return { ok: false, error: '纠偏内容不能为空' }

        const session = database.listSessions().find((item) => item.id === sessionId)
        const list = session?.turns ?? []
        /**
         * 目标轮次由渲染进程指定，不默认取最后一条。
         *
         * 要纠的是「上一题」，而屏幕上那道题在读完答案之后**已经落库**了 ——
         * 这时候 `turns.at(-1)` 是当前题，不是上一题。渲染进程手里有题面
         * 可以精确对齐，主进程只做归属校验，不猜。
         */
        const wanted = String(payload?.turnId ?? '')
        const target = wanted
          ? list.find((item) => item.id === wanted)
          : [...list].sort((a, b) => a.createdAt - b.createdAt).at(-1)
        if (!target) return { ok: false, error: '没有找到可修正的那一轮问答' }

        database.updateTurn(sessionId, target.id, {
          actualSpokenAnswer: text,
          truthSource: 'manual_override'
        })
        writeDiagLog(
          `[override] turn=${target.id} source=manual chars=${text.length} text=${JSON.stringify(text)}`
        )
        return { ok: true, turnId: target.id, question: target.question }
      }
    )
  )

  ipcMain.handle(
    'session:deleteTurn',
    mutating(DATA_CHANGED, (_event, sessionId: string, turnId: string) => {
      const session = database.listSessions().find((item) => item.id === sessionId)
      const rel = session?.turns.find((item) => item.id === turnId)?.screenshotData
      const result = database.deleteTurn(sessionId, turnId)
      if (result && rel && rel.startsWith('shots/')) shots.remove(rel)
      return result
    })
  )
}

/* ------------------------------ 模拟面试 ------------------------------ */

/**
 * 模拟面试的会话模型。
 *
 * 一场模拟面试 = 一条 `kind='mock'` 的会话，每道题是一轮 turn：
 * `question` 出题时就写好，`answer` 初始为空，评分写在 `score / feedback /
 * suggestedAnswer / dimensions` 上。整场总评写在会话的 `overallScore /
 * summaryFeedback / strengthsText / improvementsText`。
 *
 * 为什么不把题目放在渲染进程的内存里：
 * 那样切一次页面、重启一次应用，已经出的题和答过的内容就全丢了，
 * 而模拟面试恰恰是「答到一半被打断」概率最高的场景。落库之后，
 * 「答到第几题」变成 `turns` 上的一个纯函数（`shared/mock.ts` 的
 * `nextUnansweredIndex`），主窗口、历史页、重启恢复看的是同一份数据。
 */
function mockOutputLanguage(): string {
  // 模拟面试只说一种语言，没有「跟随面试官」可言 → auto 时用 App 语言
  return resolvedAsrLanguage()
}

/** 出题素材：岗位、JD、公司调研、知识库。顺序即优先级 */
function buildMockMaterial(input: {
  role: string
  context: string
  activeKBIds: string[]
}): string {
  const parts: string[] = []
  if (input.role) parts.push(`目标岗位：${input.role}`)
  if (input.context) parts.push(input.context)

  const stats = knowledgeBaseTextWithStats(
    database.listKnowledgeBases(),
    input.activeKBIds,
    DEFAULT_KB_LIMITS
  )
  if (stats.text) {
    parts.push(`候选人准备过的知识库内容（至少有一题要问到这里面）：\n${stats.text}`)
  }
  // 出题只调用一次，裁剪不影响正确性，但要留痕——否则「为什么没考我准备的内容」无从排查
  if (stats.usedEntries < stats.totalEntries || stats.cutChars > 0) {
    writeDiagLog(
      `[mock_kb_truncated] entries=${stats.usedEntries}/${stats.totalEntries} cut=${stats.cutChars}`
    )
  }
  return parts.join('\n\n')
}

/** 同一时间只允许一场进行中的模拟面试，开新的就把旧的了结 */
function endActiveMockSessions(): void {
  for (const session of database.listSessions()) {
    if (session.kind !== 'mock' || session.endedAt) continue
    database.updateSession(session.id, { endedAt: Date.now() })
  }
}

interface MockStartInput {
  role?: string
  context?: string
  activeKBIds?: string[]
  count?: number
  difficulty?: MockDifficulty
  customQuestions?: string[]
}

interface MockEvaluateInput {
  sessionId?: string
  turnId?: string
  answer?: string
}

function registerMockHandlers(): void {
  /**
   * 开始一场模拟面试：出题 → 建会话 → 把题目落成待作答的轮次。
   *
   * 顺序不能反过来。先建会话再出题的话，一次失败就会留下一条
   * 「0 道题的模拟面试」：它既没法继续（没题可答），又会占住
   * 「进行中」的位置，用户只能去历史里删掉它。
   */
  ipcMain.handle(
    'mock:start',
    mutatingAsync(DATA_CHANGED, async (_event, payload: MockStartInput) => {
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
          currentAPIConfig(),
          buildMockQuestionSystemPrompt(mockOutputLanguage(), count, difficulty),
          buildMockMaterial({ role, context, activeKBIds }),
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

      const session = database.createSession({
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
        database.addTurn(session.id, {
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
    })
  )

  /**
   * 给一道题打分。
   *
   * 关键顺序：**先把用户的答案写进库，再去调用模型评分**。
   * 评分要走一次网络请求，可能超时、限流、格式不对；如果反过来，
   * 一次失败就会把用户刚敲的几百字一起丢掉——那比「没有评分」糟得多。
   */
  ipcMain.handle(
    'mock:evaluate',
    mutatingAsync(DATA_CHANGED, async (_event, payload: MockEvaluateInput) => {
      const sessionId = String(payload?.sessionId ?? '')
      const turnId = String(payload?.turnId ?? '')
      const answer = String(payload?.answer ?? '').trim()

      const session = database.listSessions().find((item) => item.id === sessionId)
      const turn = session?.turns.find((item) => item.id === turnId)
      if (!session || !turn) throw new Error('找不到这道题，这场模拟面试可能已被删除')
      if (!answer) throw new Error('先写点内容再提交，空答案没法评分')

      // 重新作答时清掉上一次的评分，避免界面短暂显示「新答案 + 旧分数」
      database.updateTurn(sessionId, turnId, {
        answer,
        score: 0,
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
          currentAPIConfig(),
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

      const updated = database.updateTurn(sessionId, turnId, {
        score: evaluation.score,
        feedback: evaluation.feedback,
        suggestedAnswer: evaluation.suggestedAnswer,
        dimensions: evaluation.dimensions
      })

      writeDiagLog(
        `[mock_evaluate] score=${evaluation.score} chars=${countAnswerChars(answer)}` +
          ` dims=${evaluation.dimensions ? 'yes' : 'no'} ms=${Date.now() - startedAt}`
      )
      return { ok: true, evaluation, turn: updated }
    })
  )

  /**
   * 动态追问：只基于「这一题 + 这份回答」追一句。
   *
   * 与出题分开：出题看岗位与 JD，追问必须咬住候选人刚说的话，
   * 否则模型会退回通用题库，追问就退化成「再来一题」。
   * 解析失败不落库半截文本——题库里混进坏题比少一题更糟。
   */
  ipcMain.handle(
    'mock:followup',
    mutatingAsync(DATA_CHANGED, async (_event, payload: { sessionId?: string; turnId?: string }) => {
      const sessionId = String(payload?.sessionId ?? '')
      const turnId = String(payload?.turnId ?? '')
      const session = database.listSessions().find((item) => item.id === sessionId)
      const turn = session?.turns.find((item) => item.id === turnId)
      if (!session || !turn) throw new Error('找不到这道题，这场模拟面试可能已被删除')
      const answer = turn.answer.trim()
      if (!answer) throw new Error('先回答这道题，再让面试官追问')

      const material = [
        session.role && `目标岗位：${session.role}`,
        `面试官问的问题：${turn.question}`,
        `候选人的回答：\n${answer}`
      ]
        .filter(Boolean)
        .join('\n\n')

      const raw = await callAIModel(
        currentAPIConfig(),
        buildMockFollowupSystemPrompt(mockOutputLanguage()),
        material,
        400
      )
      const followup = normalizeMockFollowup(parseJsonLoose(raw))
      if (!followup) {
        writeDiagLog(`[mock_followup_failed] unparsable chars=${raw.length}`)
        throw new Error('没生成出可用的追问，请再点一次')
      }

      const created = database.addTurn(session.id, {
        question: followup.question,
        answer: '',
        speakerLabel: 'interviewer',
        category: followup.category
      })
      writeDiagLog(`[mock_followup] chars=${followup.question.length} category=${followup.category}`)
      return { ok: true, turn: created }
    })
  )

  /**
   * 整场总评，并结束这场模拟面试。
   *
   * 即使模型挂了也要把会话结束掉并写入逐题平均分——否则用户会永远卡在
   * 「题都答完了，但没有报告」的状态里，页面上没有任何出口。
   */
  ipcMain.handle(
    'mock:summary',
    mutatingAsync(DATA_CHANGED, async (_event, sessionId: string) => {
      const session = database.listSessions().find((item) => item.id === String(sessionId ?? ''))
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
          currentAPIConfig(),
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

      const updated = database.updateSession(session.id, {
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
    })
  )
}

/* ------------------------------ 语音识别 ------------------------------ */

function registerAsrHandlers(): void {
  ipcMain.handle(
    'asr:start',
    async (_event, payload: { provider: ASRProvider; audioSource: AudioSource }) => {
      writeDiagLog(`[asr_start] provider=${payload.provider} source=${payload.audioSource}`)
      asr.setWhisperConfig(whisperConfig())
      return asr.start({
        provider: payload.provider,
        audioSource: payload.audioSource,
        volcano: volcanoConfig(),
        silenceDurationSeconds: settings.get('silenceDurationSeconds')
      })
    }
  )

  ipcMain.handle('asr:stop', () => {
    asr.stop()
    return true
  })

  /**
   * 旁听通道开关（候选人麦克风）。
   *
   * 与 `asr:start` 分开：用户可能在面试中途打开设置里的开关，
   * 这时重连主路会白白打断一次识别，只需要补一条旁听会话。
   */
  ipcMain.handle('asr:setCandidateContext', async (_event, enabled: boolean) => {
    const ok = await asr.setCandidateContextEnabled(Boolean(enabled), volcanoConfig())
    writeDiagLog(`[candidate_context] enabled=${Boolean(enabled)} active=${ok}`)
    return ok
  })

  // 旁听通道音频：与主路同一套 16k/单声道/PCM16 约定
  ipcMain.on('asr:pushCandidateAudio', (_event, data: ArrayBuffer | Uint8Array) => {
    if (!(data instanceof ArrayBuffer) && !ArrayBuffer.isView(data)) return
    const buffer = Buffer.isBuffer(data) ? data : Buffer.from(data as ArrayBuffer)
    asr.pushCandidateAudio(buffer)
  })

  /**
   * 语音作答（模拟面试口述）开关。
   *
   * 独立于 `asr:start`：模拟面试页不需要听面试官，只想要一支麦克风把
   * 用户口述的回答转成文字。所以这条通道不检查主路是否在跑。
   */
  ipcMain.handle('asr:setDictation', async (_event, enabled: boolean) => {
    asr.setWhisperConfig(whisperConfig())
    const ok = await asr.setDictationEnabled(
      Boolean(enabled),
      volcanoConfig(),
      settings.get('asrProvider')
    )
    writeDiagLog(
      `[dictation] enabled=${Boolean(enabled)} active=${ok} provider=${settings.get('asrProvider')}`
    )
    return ok
  })

  // 语音作答音频：与主路同一套 16k/单声道/PCM16 约定
  ipcMain.on('asr:pushDictationAudio', (_event, data: ArrayBuffer | Uint8Array) => {
    if (!(data instanceof ArrayBuffer) && !ArrayBuffer.isView(data)) return
    const buffer = Buffer.isBuffer(data) ? data : Buffer.from(data as ArrayBuffer)
    asr.pushDictationAudio(buffer)
  })

  ipcMain.handle('asr:testConnection', (_event, provider: ASRProvider) =>
    testAsrConnection(provider, volcanoConfig(), whisperConfig())
  )

  // 渲染进程持续推送 16k/单声道/PCM16 音频
  ipcMain.on('asr:pushAudio', (_event, data: ArrayBuffer | Uint8Array) => {
    // 唯一的高频入口：先挡掉类型不对的载荷。以前直接 Buffer.from(data)，
    // 传进字符串会走 utf-8 编码路径（不报错），把垃圾数据当 PCM 送进 VAD。
    if (!(data instanceof ArrayBuffer) && !ArrayBuffer.isView(data)) return
    const buffer = Buffer.isBuffer(data) ? data : Buffer.from(data as ArrayBuffer)
    asr.pushAudio(buffer)
  })

  /**
   * 双路电平（v0）：渲染端每 250ms 推一次，只用于「谁在说」的二元判断。
   * 不做双 ASR——这里只收电平，不收音频。
   */
  ipcMain.on('asr:pushEnergy', (_event, payload: { micDb?: number; systemDb?: number }) => {
    const micDb = Number(payload?.micDb)
    const systemDb = Number(payload?.systemDb)
    if (!Number.isFinite(micDb) || !Number.isFinite(systemDb)) return
    asr.setEnergySnapshot({ micDb, systemDb })
  })
}

/* ------------------------------ 截图 ------------------------------ */

function registerCaptureHandlers(): void {
  ipcMain.handle('capture:full', async () => {
    const captured = await captureFullScreen()
    return downscaleForModel(captured)
  })

  /** 打开框选窗口，等用户拖拽出区域后返回截图 */
  ipcMain.handle('capture:region', async () => {
    hideOverlay()
    const region = await createRegionWindow()
    showOverlay()
    if (!region) return null
    const captured = await captureRegion(region)
    // 记住这次框选的区域，方便「预设区域」模式复用
    settings.patch({ screenshotRegion: region })
    return downscaleForModel(captured)
  })

  ipcMain.on('capture:submitRegion', (_event, region: { x: number; y: number; width: number; height: number } | null) => {
    submitRegionSelection(region)
  })

  /** 按预设区域截图；没有预设则退回全屏 */
  ipcMain.handle('capture:preset', async () => {
    const region = settings.get('screenshotRegion')
    const captured = region ? await captureRegion(region) : await captureFullScreen()
    return downscaleForModel(captured)
  })
}

/* ------------------------------ 窗口 ------------------------------ */

function registerWindowHandlers(): void {
  ipcMain.handle('overlay:show', () => {
    showOverlay()
    return true
  })

  ipcMain.handle('overlay:hide', () => {
    stopRecognitionAndNotify()
    hideOverlay()
    return false
  })

  ipcMain.handle('overlay:toggle', () => {
    const wasVisible = getOverlayWindow()?.isVisible() ?? false
    const visible = toggleOverlay()
    // 侧边栏隐藏提示板也要停识别，与 ✕ 按钮行为一致
    if (wasVisible && !visible) stopRecognitionAndNotify()
    return visible
  })

  ipcMain.handle('overlay:isVisible', () => isOverlayVisible())

  // 注意：没有 `overlay:resize`（旧版会把窗口重新吸附到屏幕顶部居中，
  // 拖手柄时会「猛地一跳」，实际一直用的是下面的 `overlay:resizeTo`），
  // 也没有 `overlay:move`（坐标无边界校验，且渲染进程零调用方）—— 均已删除。

  // 用户拖动手柄缩放：保持位置，并把尺寸写回设置以便下次启动恢复。
  // 尺寸落库走防抖 —— 拖动过程中每秒会来上百次，直接写盘会卡（见 scheduleOverlaySizePersist）
  ipcMain.handle('overlay:resizeTo', (_event, width: number, height: number) => {
    // 必须存主进程 clamp / 复位之后的**实际尺寸**。以前这里直接把渲染端传来的
    // width/height 写盘，窗口其实已经被 resizeOverlayTo 夹过一轮，两边对不上；
    // 拖大一次，重启后又是一块空白板（见 windows.ts clampOverlaySize 注释）。
    const applied = resizeOverlayTo(width, height)
    scheduleOverlaySizePersist(applied.width, applied.height)
    /**
     * 把真实落地尺寸推给渲染端。CSS 的 vw / % 在透明窗口 resize 后可能滞后，
     * 渲染端用这个像素值定根容器宽高，内容才不会只占左边一条（v2.0.24 修订）。
     */
    getOverlayWindow()?.webContents.send('overlay:size', applied)
    return true
  })

  // 渲染端挂载时主动拉一次真实尺寸：透明窗口的 innerWidth 可能停在旧值
  ipcMain.handle('overlay:getSize', () => getOverlayBoundsSize())

  ipcMain.handle('overlay:setContentProtection', (_event, enabled: boolean) => {
    applyContentProtection(enabled)
    settings.patch({ hiddenFromScreenCapture: enabled })
    return enabled
  })

  ipcMain.handle('overlay:setAlwaysOnTop', (_event, enabled: boolean) => {
    setOverlayAlwaysOnTop(enabled)
    // 持久化：否则「取消置顶」在重启后又变回置顶（用户会觉得这个开关没保存）
    settings.patch({ overlayPinned: enabled === true })
    return enabled
  })

  /**
   * Alt+E 纠偏期间临时让提示板可聚焦。
   *
   * 提示板常年 `focusable: false`（不抢焦点，否则面试页面会被顶下去），
   * 代价是它永远收不到键盘 —— 一个输入框放进去也打不出字。
   * 所以只在纠偏框打开的这几秒里把可聚焦打开、把焦点要过来，
   * 提交/取消/超时立刻还原，别的时候行为与旧版完全一致。
   *
   * 只允许改提示板自己：不接受窗口 id 之类的参数，渲染端没法拿它去劫持主窗口。
   */
  ipcMain.handle('overlay:setInputMode', (_event, enabled: boolean) => {
    const window = getOverlayWindow()
    if (!window) return false
    if (enabled) {
      window.setFocusable(true)
      if (!window.isVisible()) showOverlay()
      window.focus()
      writeDiagLog('[overlay] input-mode on')
      return true
    }
    window.blur()
    window.setFocusable(false)
    writeDiagLog('[overlay] input-mode off')
    return true
  })

  ipcMain.handle('window:minimize', () => getMainWindow()?.minimize())
  ipcMain.handle('window:maximize', () => {
    const window = getMainWindow()
    if (!window) return false
    if (window.isMaximized()) window.unmaximize()
    else window.maximize()
    return window.isMaximized()
  })
  ipcMain.handle('window:close', () => getMainWindow()?.close())
  ipcMain.handle('window:isMaximized', () => getMainWindow()?.isMaximized() ?? false)
}

/* ------------------------------ 应用 ------------------------------ */

function registerAppHandlers(): void {
  ipcMain.handle('app:version', () => app.getVersion())

  ipcMain.handle('app:openDataDir', async () => {
    const dir = settings.get('dataDir')
    fs.mkdirSync(dir, { recursive: true })
    await shell.openPath(dir)
    return dir
  })

  /**
   * 用系统浏览器打开外链。
   *
   * 只放行 http / https：模型输出里的 `file:` 或自定义协议会被系统按注册处理器
   * 执行，属于不安全跳转，直接拒绝并返回 false 让界面提示用户。
   */
  ipcMain.handle('app:openExternal', async (_event, url: string) => {
    if (!isAllowedExternalUrl(url)) {
      logger.warn(`[app] 已拒绝打开非 http(s) 链接: ${String(url).slice(0, 200)}`)
      return false
    }
    await shell.openExternal(url)
    return true
  })

  ipcMain.handle('app:showMainWindow', () => {
    createMainWindow()
    return true
  })

  /**
   * 完全退出当前进程并重新启动。
   *
   * 「开始/结束面试」只是同一个进程里的会话操作，不会换进程 —— 用户装了新版本后
   * 如果一直不退出旧进程，界面就永远是旧代码。这个按钮给出一条明确的
   * 「主动开新进程」的路：先落库，再 relaunch + exit。
   *
   * 注意 `app.exit()` 会跳过 window 的 closed 事件和 before-quit，
   * 所以数据库必须在退出前手动 flush。
   */
  ipcMain.handle('app:restart', () => {
    flushDatabase()
    /**
     * 带 `--ia-restarted` 标记重新拉起。
     *
     * 新实例会先等 1.2 秒再抢单实例锁（见 index.ts），避免与「正在退出的旧进程」
     * 撞车 —— 撞车的结果是新实例弹一句「程序已经在运行了」然后退出，
     * 用户侧表现就是**点完重启之后再也没打开**。
     */
    app.relaunch({ args: process.argv.slice(1).concat(['--ia-restarted']) })
    app.exit(0)
    return true
  })

  /** 设置页修改快捷键后，让主进程重新注册全局热键 */
  ipcMain.handle('overlay:isContentProtected', () => isContentProtectionEnabled())

  ipcMain.handle('overlay:setSpeakerGating', (_event, enabled: boolean) => {
    const next = Boolean(enabled)
    asr.setSpeakerGating(next)
    settings.patch({ speakerGating: next })
    return next
  })

  /**
   * 自答内容过滤档位。档位非法时 `normalizeLevel` 会退回默认，不会把坏值写进设置。
   */
  ipcMain.handle('asr:setAnswerFilterLevel', (_event, level: AnswerFilterLevel) => {
    const next = normalizeLevel(level)
    asr.setAnswerFilterLevel(next)
    settings.patch({ answerFilterLevel: next })
    return next
  })

  /** 收起 / 展开提示板（界面按钮与 Ctrl+Enter 热键共用同一条路径） */
  ipcMain.handle('overlay:setCollapsed', (_event, collapsed: boolean) => {
    const value = setOverlayCollapsed(collapsed === true)
    broadcastToAll('overlay:collapsed-changed', value)
    return value
  })

  ipcMain.handle('overlay:toggleCollapsed', () => toggleOverlayCollapsedFromAnywhere())

  ipcMain.handle('overlay:isCollapsed', () => isOverlayCollapsed())

  /** 置顶状态（窗口重建后渲染端要按它还原开关显示） */
  ipcMain.handle('overlay:isAlwaysOnTop', () => isOverlayPinned())

  /** 托盘是否已就绪（托盘创建失败时应用会保留任务栏按钮，关窗＝退出） */
  ipcMain.handle('app:isTrayReady', () => isTrayReady())

  /** 应用语音源全局热键，返回未生效的条目 */
  ipcMain.handle('app:applyAsrShortcuts', () => applyAsrShortcuts(settings.get('asrShortcuts')))

  /** 触发一次语音源切换（与全局热键同一条路径，供诊断与自动化使用） */
  ipcMain.handle('overlay:triggerAsrSource', (_event, source: AudioSource) => {
    triggerAsrSource(source)
    return true
  })

  /** 切换透明/不透明后重建提示板窗口（窗口透明度只在创建时生效） */
  ipcMain.handle('overlay:applyRenderMode', () => {
    setOverlayOpaque(settings.get('overlayOpaque'))
    // 重建会连带杀掉页面里的音频采集，rebuildOverlayWindow 内部会先停识别并通知新页面
    rebuildOverlayWindow()
    return true
  })

  /**
   * 快捷键提示窗：收起 / 查询可见性。
   *
   * 没有对应的 `show`：它只该由全局热键（Alt+Shift+K）唤起。
   * 若对外开放 show，渲染进程任何一处误调都会让这张清单凭空弹出——
   * 它写着「静默中止」「嘴瓢急救」，屏幕共享时弹出来是直接事故。
   */
  ipcMain.handle('shortcuts:hide', () => {
    hideShortcutSheet()
    return false
  })

  ipcMain.handle('shortcuts:isVisible', () => isShortcutSheetVisible())

  ipcMain.handle('app:setScreenshotShortcut', (_event, accelerator: string) => {
    if (!shortcutUpdater) return false
    return shortcutUpdater(accelerator)
  })

  /**
   * 诊断日志（提示板输入问题排查用）。
   *
   * 提示板是透明+无边框+不抢焦点的窗口，它的「点击没反应」这类问题
   * 在开发机上极难复现。把点击与处理器入口落到文件里，
   * 用户复现一次我们就能看到：鼠标事件有没有到页面、
   * 点到的是不是 drag 区域、IPC 有没有返回。
   */
  ipcMain.on('diag:log', (_event, msg: string) => {
    writeDiagLog(msg)
  })
}

/**
 * 全局热键的注册函数由主进程入口注入。
 * 用回调注入而不是 import，是为了避免 ipc.ts 与 index.ts 之间的循环依赖。
 */
let shortcutUpdater: ((accelerator: string) => boolean) | null = null

export function setShortcutUpdater(fn: (accelerator: string) => boolean): void {
  shortcutUpdater = fn
}

export { AIError }
