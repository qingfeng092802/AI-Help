import { logger } from '../logger'
import { modelSupportsVision, normalizeAPIBase, PROVIDERS } from '../../shared/providers'
import {
  formatTokenUsageLine,
  parseAnthropicUsage,
  parseGeminiUsage,
  parseOpenAIUsage,
  type TokenUsage
} from '../../shared/tokenUsage'
import type { APIConfig, AIProvider } from '../../shared/types'
import { shouldRetryWithoutImage } from '../../shared/visionFallback'
import { orderFallbackChain, shouldFallbackProvider } from '../../shared/providerFallback'
import { formatAiErrorMessage } from '../../shared/errorMessage'

/**
 * AI 服务层 —— 逐条对应原 Swift `Shared/AIService.swift`。
 *
 * 调用方式分为三族：
 *  - OpenAI 兼容（ollama / volcano / openai / deepseek）：POST {base}/chat/completions
 *  - Claude：Anthropic Messages API
 *  - Gemini：Google AI generateContent
 */

const REQUEST_TIMEOUT_MS = 120_000

/**
 * 传输层接缝（R16）。
 *
 * 在此之前，AI 层直接用全局 `fetch`：请求体（`messages` 顺序、`thinking`,
 * `stream_options`、鉴权头、Gemini 的 `?key=`）**没有任何单测能断言**——
 * 只能靠人肉看抓包。改坏一个字段，测试全绿，答案悄悄变差。
 *
 * 这里只留一个可替换的传输函数：生产代码永不调用 `setTransport`，
 * 单测把假传输塞进来，就能拿到真实构造出来的 URL / headers / body。
 */
export type Transport = (url: string, init: RequestInit) => Promise<Response>

const realFetch: Transport = (url, init) => fetch(url, init)
let activeTransport: Transport = realFetch

/** 仅供单测注入假传输；传 `null` 恢复真实网络。 */
export function setTransport(next: Transport | null): void {
  activeTransport = next ?? realFetch
}

export class AIError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly firstTokenTimeout?: boolean
  ) {
    super(message)
    this.name = 'AIError'
  }
}

function validateCredentials(config: APIConfig): void {
  const meta = PROVIDERS[config.provider]
  if (!meta.requiresKey) return
  if (!config.apiKey.trim()) {
    throw new AIError(
      `未读取到 ${meta.shortLabel} API Key。请在「设置 → API 配置」中重新填写并保存。`
    )
  }
}

/** AbortError 是不是「外部主动取消」造成的 */
function isAbortError(error: unknown): boolean {
  return error instanceof Error && (error.name === 'AbortError' || /aborted/i.test(error.message))
}

/**
 * 把中止翻译成人话：区分「被新请求取代」与「超时」。
 *
 * 之前两者都会以 `AbortError: This operation was aborted` 这种英文裸信息冒到界面上，
 * 用户既看不懂也不知道该不该重试。
 */
function describeAbortError(externalSignal?: AbortSignal, timeoutMs = REQUEST_TIMEOUT_MS): AIError {
  return externalSignal?.aborted
    ? new AIError('已取消上一次生成（你发起了新的提问）')
    : new AIError(`请求超时（${timeoutMs / 1000} 秒内未完成），请检查网络或稍后重试。`)
}

/**
 * 带超时的 fetch。
 *
 * `externalSignal` 用于「发起新请求前中止上一个」，它与内部超时定时器**并行生效**：
 * 任一先触发都会中止本次请求。两者合并到同一个 controller，
 * 保证调用方拿到的仍是标准 AbortError（再由 describeAbortError 翻译）。
 */
async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  externalSignal?: AbortSignal,
  timeoutMs: number = REQUEST_TIMEOUT_MS
): Promise<Response> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  const abortFromOutside = (): void => controller.abort()

  if (externalSignal) {
    if (externalSignal.aborted) controller.abort()
    else externalSignal.addEventListener('abort', abortFromOutside)
  }

  try {
    return await activeTransport(url, { ...init, signal: controller.signal })
  } catch (error) {
    if (isAbortError(error)) throw describeAbortError(externalSignal, timeoutMs)
    throw error
  } finally {
    clearTimeout(timer)
    externalSignal?.removeEventListener('abort', abortFromOutside)
  }
}

/** 从响应体里尽量提取服务端的可读错误信息 */
async function readError(response: Response, fallback: string): Promise<string> {
  let body = ''
  try {
    body = await response.text()
  } catch {
    /* ignore */
  }
  if (!body) return `${fallback} (HTTP ${response.status})`
  try {
    const json = JSON.parse(body)
    const message = json?.error?.message ?? json?.message ?? json?.error?.code
    if (typeof message === 'string' && message) {
      return `${fallback} (HTTP ${response.status}): ${message}`
    }
  } catch {
    /* 不是 JSON，直接用原文 */
  }
  return `${fallback} (HTTP ${response.status}): ${body.slice(0, 500)}`
}

/* ==========================================================================
 * SSE 解析
 * ========================================================================== */

/** 提取 SSE `data:` 负载，兼容规范允许的无空格形式（`data:{...}`） */
export function extractSseData(line: string): string | null {
  if (!line.startsWith('data:')) return null
  return line.charCodeAt(5) === 32 ? line.slice(6) : line.slice(5)
}

/**
 * 逐行解析 `data: {...}` 形式的 SSE 流。
 *
 * Phase 1 加固：
 *  1. 游标推进（cursor）替代循环内反复 `buffer.slice`，消除单块多行时的 O(N²) 拷贝；
 *  2. 响应头到达后仍保留外部取消信号监听与单块空闲超时，防止上游 SSE 半途挂死或取消泄漏连接；
 *  3. 结束时 flush `TextDecoder` 残余字节，避免多字节 UTF-8 字符边界被吞。
 */
async function consumeSSE(
  response: Response,
  onData: (payload: string) => void,
  options?: { signal?: AbortSignal; timeoutMs?: number }
): Promise<void> {
  const reader = response.body?.getReader()
  if (!reader) throw new AIError('响应没有可读的数据流')
  const decoder = new TextDecoder()
  const signal = options?.signal
  const timeoutMs = options?.timeoutMs ?? REQUEST_TIMEOUT_MS
  let buffer = ''
  let timedOut = false
  let idleTimer: ReturnType<typeof setTimeout> | null = null

  const cancelReader = (): void => {
    void reader.cancel().catch(() => {
      /* ignore cancel race */
    })
  }
  const onAbort = (): void => {
    cancelReader()
  }
  const resetIdleTimer = (): void => {
    if (idleTimer) clearTimeout(idleTimer)
    idleTimer = setTimeout(() => {
      timedOut = true
      cancelReader()
    }, timeoutMs)
  }

  if (signal) {
    if (signal.aborted) {
      cancelReader()
      reader.releaseLock()
      throw describeAbortError(signal, timeoutMs)
    }
    signal.addEventListener('abort', onAbort, { once: true })
  }

  try {
    while (true) {
      resetIdleTimer()
      const { done, value } = await reader.read()
      if (idleTimer) {
        clearTimeout(idleTimer)
        idleTimer = null
      }
      if (timedOut) throw describeAbortError(undefined, timeoutMs)
      if (signal?.aborted) throw describeAbortError(signal, timeoutMs)
      if (done) break
      buffer += decoder.decode(value, { stream: true })

      // SSE 事件以换行分隔；游标推进，循环结束后只切一次
      let cursor = 0
      let newlineIndex: number
      while ((newlineIndex = buffer.indexOf('\n', cursor)) !== -1) {
        const end = newlineIndex > cursor && buffer.charCodeAt(newlineIndex - 1) === 13 ? newlineIndex - 1 : newlineIndex
        const line = buffer.slice(cursor, end)
        cursor = newlineIndex + 1
        const payload = extractSseData(line)
        if (payload !== null) {
          onData(payload)
        }
      }
      if (cursor > 0) buffer = buffer.slice(cursor)
    }
    buffer += decoder.decode()
    // 处理没有以换行结尾的最后一个事件
    const tail = buffer.trim()
    const tailPayload = extractSseData(tail)
    if (tailPayload !== null) onData(tailPayload)
  } catch (error) {
    if (timedOut) throw describeAbortError(undefined, timeoutMs)
    if (signal?.aborted || isAbortError(error)) throw describeAbortError(signal, timeoutMs)
    throw error
  } finally {
    if (idleTimer) clearTimeout(idleTimer)
    signal?.removeEventListener('abort', onAbort)
    reader.releaseLock()
  }
}

/* ==========================================================================
 * 消息体构造（含多模态）
 * ========================================================================== */

export interface ImageInput {
  /** base64（不含 data: 前缀） */
  base64: string
  /** image/png 等 */
  mimeType: string
}

export type ImagePayload = ImageInput | ImageInput[]

function normalizeImageList(image?: ImagePayload): ImageInput[] {
  if (!image) return []
  return Array.isArray(image) ? image : [image]
}

type ContentBlock =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string } }

function buildOpenAIMessage(question: string, image?: ImagePayload): unknown {
  const images = normalizeImageList(image)
  if (images.length === 0) return { role: 'user', content: `Interview question: ${question}` }
  const content: ContentBlock[] = [{ type: 'text', text: question }]
  for (let i = 0; i < images.length; i += 1) {
    if (images.length > 1) content.push({ type: 'text', text: `［图 ${i + 1}］` })
    const item = images[i]
    content.push({
      type: 'image_url',
      image_url: { url: `data:${item.mimeType};base64,${item.base64}` }
    })
  }
  return { role: 'user', content }
}

/**
 * 把「候选人刚才实际说出口的话」拼成候选上下文块。
 *
 * 这段话必须显式告诉模型三件事，否则它会把旁听文本当成新问题：
 *   1. 这是**你（候选人）自己**说的话，不是面试官问的；
 *   2. 只用于理解当前追问里的指代（「那个项目」「刚才说的方案」）；
 *   3. 回答主体依然只针对系统声音里的面试官问题，不要顺着自述自问自答。
 *
 * 返回 null 表示没有可用上下文，调用方据此保持 system prompt 原样 ——
 * 零内容时连一个空块都不插，避免白白破坏 KV 前缀缓存。
 */
export function buildCandidateVoiceContext(entries: readonly string[]): string | null {
  const cleaned = entries.map((entry) => entry.trim()).filter(Boolean)
  if (cleaned.length === 0) return null
  const lines = cleaned.map((entry, index) => `${index + 1}. ${entry}`).join('\n')
  return [
    '<candidate_voice_context>',
    '以下内容是你（候选人）刚才实际说出口的话，仅用于理解当前追问里的指代（例如「那个项目」「刚才说的方案」具体指什么）。',
    '你的回答主体依然只针对系统声音里的面试官问题：不要顺着这些内容自问自答，也不要复述它们。',
    lines,
    '</candidate_voice_context>'
  ].join('\n')
}

/**
 * 把上下文块挂到 system prompt 末尾。
 *
 * 必须挂在**末尾**而不是开头：系统提示词的静态前缀是 KV 缓存的主战场，
 * 动态内容插在最前面会让每一轮的缓存全部失配。
 */
export function appendCandidateVoiceContext(
  systemPrompt: string,
  block: string | null
): string {
  if (!block) return systemPrompt
  return `${systemPrompt}\n\n${block}`
}

/* ==========================================================================
 * 各服务商实现
 * ========================================================================== */

interface StreamOptions {
  config: APIConfig
  systemPrompt: string
  question: string
  maxTokens: number
  image?: ImagePayload
  onToken: (token: string) => void
  /** 外部取消信号：发起新请求时用来中止上一次未完成的生成 */
  signal?: AbortSignal
  /** 诊断日志里的题型标签，不影响请求体 */
  cacheLabel?: string
  /** 评分等需要可复现的场景传 0 */
  temperature?: number
  /** 拿到本轮 token 用量时回调；provider 不返回用量时不会被调用 */
  onUsage?: (usage: TokenUsage) => void
  /** 覆盖 120s 默认超时；**仅供单测**把超时路径跑快，生产不要传 */
  timeoutMs?: number
  /**
   * 服务端把答案砍在半句时回调（OpenAI 系 `finish_reason==='length'`、
   * Gemini `finishReason==='MAX_TOKENS'`）。
   *
   * 这类截断**不会抛异常**，请求看起来完全成功，但拿到的是残稿。
   * 交回调用方是为了让它把这一轮标记成「未说完」，别当成完整回答喂进下一轮历史。
   * 只报事实，不决定怎么处理。
   */
  onTruncated?: () => void
}

/**
 * 打一行统一用量日志，并转发给调用方。
 *
 * 三家 provider 的用量字段名都不一样（见 `shared/tokenUsage.ts`），
 * 统一在 `parseXxxUsage` 里归一化，这里只负责"有没有值"和"输出"。
 * `usage` 为 null 表示响应里确实没有用量——此时**什么都不打**，
 * 避免出现 `in=0` 这种看起来像统计坏了的噪声行。
 */
function emitUsage(
  usage: TokenUsage | null,
  label: string,
  onUsage?: (usage: TokenUsage) => void
): void {
  if (!usage) return
  logger.info(formatTokenUsageLine(usage, label))
  onUsage?.(usage)
}

/**
 * DeepSeek / OpenAI 兼容接口的缓存命中诊断。
 * 只返回字符串，方便单测；真正打印在调用点。
 */
export function formatCacheUsage(usage: unknown, label = 'unknown'): string | null {
  if (!usage || typeof usage !== 'object') return null
  const record = usage as Record<string, unknown>
  const details = record.prompt_tokens_details
  const cached =
    details && typeof details === 'object'
      ? Number((details as Record<string, unknown>).cached_tokens ?? 0)
      : 0
  const rawHit = record.prompt_cache_hit_tokens
  const hitTokens = Number(rawHit !== undefined && rawHit !== null ? rawHit : cached)
  const totalPromptTokens = Number(record.prompt_tokens ?? 0)
  if (!Number.isFinite(hitTokens) || hitTokens < 0) return null
  if (!Number.isFinite(totalPromptTokens) || totalPromptTokens <= 0) return null
  const hitRate = ((hitTokens / totalPromptTokens) * 100).toFixed(1)
  const dynamicTokens = Math.max(0, totalPromptTokens - hitTokens)
  return (
    `[KV-Cache] PrefixHit: ${hitTokens} | Dynamic: ${dynamicTokens} | ` +
    `Total: ${totalPromptTokens} (${hitRate}%) | Type: ${label}`
  )
}

/** OpenAI 兼容：ollama / volcano / openai / deepseek */
async function streamOpenAICompatible(options: StreamOptions): Promise<string> {
  const { config, systemPrompt, question, maxTokens, image, onToken, signal } = options
  const base = normalizeAPIBase(config.apiURL)
  if (!base) throw new AIError('API 地址为空或格式错误')

  const body: Record<string, unknown> = {
    model: config.model,
    stream: true,
    messages: [{ role: 'system', content: systemPrompt }, buildOpenAIMessage(question, image)],
    max_tokens: maxTokens
  }
  if (config.provider === 'deepseek') {
    // DeepSeek Flash 默认开启思考；面试回答需要立即拿到正文，
    // 否则短连接测试会把 token 预算全花在 reasoning_content 上。
    body.thinking = { type: 'disabled' }
    // 让最后一个 SSE chunk 带上 prompt cache 用量，用于验证前缀重排
    body.stream_options = { include_usage: true }
  }
  if (typeof options.temperature === 'number') body.temperature = options.temperature

  const response = await fetchWithTimeout(
    `${base}/chat/completions`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.apiKey || 'ollama'}`
      },
      body: JSON.stringify(body)
    },
    signal,
    options.timeoutMs
  )

  if (!response.ok) throw new AIError(await readError(response, 'AI API 请求失败'), response.status)

  let full = ''
  let usage: unknown = null
  let truncated = false
  await consumeSSE(
    response,
    (payload) => {
      if (payload === '[DONE]') return
      try {
        const json = JSON.parse(payload)
        if (json?.usage) usage = json.usage
        // 截断只出现一次、且通常在最后一个带内容的 chunk 上，重复置位无副作用
        if (json?.choices?.[0]?.finish_reason === 'length') truncated = true
        const token = json?.choices?.[0]?.delta?.content
        if (typeof token === 'string' && token) {
          full += token
          onToken(token)
        }
      } catch {
        /* 忽略心跳等非 JSON 行 */
      }
    },
    { signal, timeoutMs: options.timeoutMs }
  )

  const usageLabel = options.cacheLabel ?? config.provider
  const cacheLine = formatCacheUsage(usage, usageLabel)
  if (cacheLine) logger.info(cacheLine)
  emitUsage(parseOpenAIUsage(usage), usageLabel, options.onUsage)

  const text = full.trim()
  if (!text) throw new AIError('AI 返回为空，请检查模型名称、API Key 或 API 地址。')
  if (truncated && options.onTruncated) options.onTruncated()
  return text
}

/** Claude：Anthropic Messages API */
async function streamClaude(options: StreamOptions): Promise<string> {
  const { config, systemPrompt, question, maxTokens, image, onToken, signal } = options
  const url = config.apiURL.trim()
  if (!url) throw new AIError('Claude API 地址为空或格式错误')

  const images = normalizeImageList(image)
  const userContent: unknown[] = []
  for (let i = 0; i < images.length; i += 1) {
    if (images.length > 1) userContent.push({ type: 'text', text: `［图 ${i + 1}］` })
    const item = images[i]
    userContent.push({
      type: 'image',
      source: { type: 'base64', media_type: item.mimeType, data: item.base64 }
    })
  }
  userContent.push({ type: 'text', text: question })

  const response = await fetchWithTimeout(
    url,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': config.apiKey,
        'anthropic-version': '2023-06-01'
      },
      body: JSON.stringify({
        model: config.model,
        max_tokens: maxTokens,
        stream: true,
        temperature: options.temperature,
        system: systemPrompt,
        messages: [{ role: 'user', content: userContent }]
      })
    },
    signal,
    options.timeoutMs
  )

  if (!response.ok) throw new AIError(await readError(response, 'Claude API 请求失败'), response.status)

  let full = ''
  /** 服务端是否把答案砍在半句（`stop_reason === 'max_tokens'`） */
  let truncated = false
  /**
   * Anthropic 的用量分两处到达，缺一不可：
   *   · `message_start` 带输入侧（input / cache_read / cache_creation），
   *     此时 `output_tokens` 还是 0；
   *   · `message_delta` 带累计的 `output_tokens`。
   * 所以先收 start、再用 delta 合并覆盖。只取其中一个都会少一半数据。
   */
  let usageRaw: Record<string, unknown> | null = null
  const asRecord = (value: unknown): Record<string, unknown> | null =>
    typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null

  await consumeSSE(
    response,
    (payload) => {
      try {
        const json = JSON.parse(payload)
        if (json?.type === 'message_start') {
          const startUsage = asRecord(json?.message?.usage)
          if (startUsage) usageRaw = { ...startUsage }
        } else if (json?.type === 'message_delta') {
          const deltaUsage = asRecord(json?.usage)
          if (deltaUsage) usageRaw = { ...(usageRaw ?? {}), ...deltaUsage }
          // Anthropic 把停止原因放在 message_delta 的 delta 里：'max_tokens' 即被 max_tokens 砍断
          if (json?.delta?.stop_reason === 'max_tokens') truncated = true
        }
        if (json?.type === 'content_block_delta' && typeof json?.delta?.text === 'string') {
          full += json.delta.text
          onToken(json.delta.text)
        } else if (json?.type === 'message_delta' && typeof json?.delta?.text === 'string') {
          full += json.delta.text
          onToken(json.delta.text)
        }
      } catch {
        /* ignore */
      }
    },
    { signal, timeoutMs: options.timeoutMs }
  )
  emitUsage(parseAnthropicUsage(usageRaw), options.cacheLabel ?? 'claude', options.onUsage)

  const text = full.trim()
  if (!text) throw new AIError('Claude 返回为空，请检查模型名称或 API Key。')
  if (truncated && options.onTruncated) options.onTruncated()
  return text
}

/** Gemini：Google AI generateContent（走 SSE 流式） */
async function streamGemini(options: StreamOptions): Promise<string> {
  const { config, systemPrompt, question, maxTokens, image, onToken, signal } = options
  const base = config.apiURL.trim().replace(/\/+$/, '')
  if (!base) throw new AIError('Gemini API 地址为空或格式错误')

  const images = normalizeImageList(image)
  const parts: unknown[] = []
  for (let i = 0; i < images.length; i += 1) {
    if (images.length > 1) parts.push({ text: `［图 ${i + 1}］` })
    const item = images[i]
    parts.push({ inline_data: { mime_type: item.mimeType, data: item.base64 } })
  }
  parts.push({ text: question })

  // 密钥通过请求头传递，避免出现在 URL query 中泄露到日志或错误栈
  const url = `${base}/models/${config.model}:streamGenerateContent?alt=sse`
  const response = await fetchWithTimeout(
    url,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': config.apiKey
      },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents: [{ role: 'user', parts }],
        generationConfig: { maxOutputTokens: maxTokens, temperature: options.temperature }
      })
    },
    signal,
    options.timeoutMs
  )

  if (!response.ok) throw new AIError(await readError(response, 'Gemini API 请求失败'), response.status)

  let full = ''
  /** 服务端是否把答案砍在半句（`finishReason === 'MAX_TOKENS'`） */
  let truncated = false
  /** Gemini 的用量在 `usageMetadata` 里，每个 chunk 都可能带，取最后一个即为累计值 */
  let usageRaw: Record<string, unknown> | null = null
  await consumeSSE(
    response,
    (payload) => {
      try {
        const json = JSON.parse(payload)
        if (json?.usageMetadata && typeof json.usageMetadata === 'object') {
          usageRaw = json.usageMetadata as Record<string, unknown>
        }
        // MAX_TOKENS 是 Gemini 的截断信号，正常结束是 STOP
        if (json?.candidates?.[0]?.finishReason === 'MAX_TOKENS') truncated = true
        // 一个候选的文本可能被拆进多个 parts，只取 parts[0] 会**静默丢字**；
        // 这里把该候选的所有 part 文本拼起来。
        const parts = json?.candidates?.[0]?.content?.parts
        const text = Array.isArray(parts)
          ? parts
              .map((part: { text?: unknown }) =>
                typeof part?.text === 'string' ? part.text : ''
              )
              .join('')
          : ''
        if (text) {
          full += text
          onToken(text)
        }
      } catch {
        /* ignore */
      }
    },
    { signal, timeoutMs: options.timeoutMs }
  )
  emitUsage(parseGeminiUsage(usageRaw), options.cacheLabel ?? 'gemini', options.onUsage)

  const result = full.trim()
  if (!result) throw new AIError('Gemini 返回为空，请检查模型名称或 API Key。')
  if (truncated && options.onTruncated) options.onTruncated()
  return result
}

/* ==========================================================================
 * 对外接口
 * ========================================================================== */

export interface StreamCallbacks {
  onToken: (token: string) => void
  /**
   * 外部取消信号。
   *
   * 放在回调对象里而不是再加一个位置参数，是为了保持 `streamResponse` 的调用形式不变
   * （调用点很多，加尾参容易漏改、也不易读）。
   */
  signal?: AbortSignal
  /** KV cache 诊断日志里的题型标签 */
  cacheLabel?: string
  /** 评分等需要可复现的场景传 0 */
  temperature?: number
  /** 拿到本轮 token 用量时回调；provider 不返回用量时不会被调用 */
  onUsage?: (usage: TokenUsage) => void
  /** 覆盖 120s 默认超时；**仅供单测**，生产不要传 */
  timeoutMs?: number
  /** 服务端把答案砍在半句时回调；见 `StreamCallbacks.onTruncated` */
  onTruncated?: () => void
  /** 备用服务商链（按顺序尝试，仅未吐字且可重试失败/首字超时时切换） */
  fallbackConfigs?: APIConfig[]
  /** 首字超时阈值（ms）；仅当存在备用节点时生效 */
  firstTokenTimeoutMs?: number
  /** 触发备用模型切换时回调（仅记录日志，不向面试屏幕弹报错） */
  onFallback?: (info: { from: AIProvider; to: AIProvider; reason: string }) => void
}

/**
 * 流式调用 —— 对应原版 `AIService.streamResponse`。
 * 支持多服务商主备故障转移链（未吐字前遇 429/5xx/网络/首字超时自动切备机）；
 * 返回完整文本；过程中通过 onToken 增量回调。
 */
export async function streamResponse(
  config: APIConfig,
  systemPrompt: string,
  question: string,
  maxTokens: number,
  callbacks: StreamCallbacks,
  image?: ImagePayload
): Promise<string> {
  validateCredentials(config)

  const hasImage = normalizeImageList(image).length > 0
  const candidates = orderFallbackChain(config, callbacks.fallbackConfigs, hasImage)
  const hasFallbacks = candidates.length > 1
  const firstTokenTimeoutMs = hasFallbacks ? (callbacks.firstTokenTimeoutMs ?? 0) : 0

  /** 整次调用是否已经吐出过 token —— 决定「能不能切换备机 / 去图重来」 */
  let emitted = false
  let truncated = false

  const executeAttempt = async (
    targetConfig: APIConfig,
    imageInput: ImagePayload | undefined,
    enableFirstTokenTimer: boolean
  ): Promise<string> => {
    truncated = false
    const attemptController = new AbortController()
    let firstTokenTimedOut = false
    let firstTokenTimer: ReturnType<typeof setTimeout> | null = null

    const clearFirstTokenTimer = (): void => {
      if (firstTokenTimer) {
        clearTimeout(firstTokenTimer)
        firstTokenTimer = null
      }
    }
    const onExternalAbort = (): void => attemptController.abort()
    if (callbacks.signal) {
      if (callbacks.signal.aborted) attemptController.abort()
      else callbacks.signal.addEventListener('abort', onExternalAbort, { once: true })
    }
    if (enableFirstTokenTimer && firstTokenTimeoutMs > 0 && !callbacks.signal?.aborted) {
      firstTokenTimer = setTimeout(() => {
        if (!emitted) {
          firstTokenTimedOut = true
          attemptController.abort()
        }
      }, firstTokenTimeoutMs)
    }

    const runOptions: StreamOptions = {
      config: targetConfig,
      systemPrompt,
      question,
      maxTokens,
      image: imageInput,
      onToken: (token: string) => {
        if (!emitted) {
          emitted = true
          clearFirstTokenTimer()
        }
        callbacks.onToken(token)
      },
      signal: attemptController.signal,
      cacheLabel: callbacks.cacheLabel,
      temperature: callbacks.temperature,
      onUsage: callbacks.onUsage,
      timeoutMs: callbacks.timeoutMs,
      onTruncated: () => {
        truncated = true
      }
    }

    try {
      switch (targetConfig.provider) {
        case 'claude':
          return await streamClaude(runOptions)
        case 'gemini':
          return await streamGemini(runOptions)
        case 'ollama':
        case 'volcano':
        case 'openai':
        case 'deepseek':
          return await streamOpenAICompatible(runOptions)
        default: {
          const exhaustive: never = targetConfig.provider
          throw new AIError(`未知的服务商: ${String(exhaustive)}`)
        }
      }
    } catch (error) {
      if (firstTokenTimedOut && !callbacks.signal?.aborted) {
        throw new AIError(
          `首字超时（${firstTokenTimeoutMs}ms 内未返回）`,
          undefined,
          true
        )
      }
      throw error
    } finally {
      clearFirstTokenTimer()
      callbacks.signal?.removeEventListener('abort', onExternalAbort)
    }
  }

  let text = ''
  let succeeded = false
  let lastError: unknown = null
  const failureNotes: string[] = []

  for (let i = 0; i < candidates.length; i += 1) {
    const candidate = candidates[i]
    const isLast = i === candidates.length - 1
    // 带图且当前备机不支持视觉时跳过，留给后续支持视觉的备机（主节点仍允许尝试后降级）
    if (i > 0 && hasImage && !modelSupportsVision(candidate.provider, candidate.model)) {
      continue
    }
    try {
      text = await executeAttempt(candidate, image, !isLast)
      succeeded = true
      break
    } catch (error) {
      lastError = error
      const failure = error instanceof Error ? error : new Error(String(error))
      const aiErr = error as AIError
      failureNotes.push(`${candidate.provider}: ${failure.message}`)

      const canFallback =
        !isLast &&
        shouldFallbackProvider({
          tokensEmitted: emitted,
          aborted: callbacks.signal?.aborted ?? false,
          failure: {
            message: failure.message,
            status: aiErr.status,
            firstTokenTimeout: aiErr.firstTokenTimeout
          }
        })
      if (canFallback) {
        const nextCandidate = candidates.slice(i + 1).find(
          (item) => !hasImage || modelSupportsVision(item.provider, item.model)
        )
        if (nextCandidate) {
          logger.warn(
            `[fallback] ${candidate.provider} -> ${nextCandidate.provider}: ${failure.message}`
          )
          callbacks.onFallback?.({
            from: candidate.provider,
            to: nextCandidate.provider,
            reason: failure.message
          })
          continue
        }
      }
      break
    }
  }

  if (!succeeded) {
    const failure = lastError instanceof Error ? lastError : new Error(String(lastError))
    const retry = shouldRetryWithoutImage({
      hasImage,
      tokensEmitted: emitted,
      aborted: callbacks.signal?.aborted ?? false,
      failure: { message: failure.message, status: (lastError as AIError)?.status }
    })
    if (!retry) {
      if (hasFallbacks && failureNotes.length > 1) {
        throw new AIError(
          `${failure.message}（备用链已尝试：${failureNotes.join('；')}）`,
          (lastError as AIError)?.status
        )
      }
      throw lastError
    }
    logger.warn(`[视觉降级] 带图请求失败（${failure.message}），改用纯文本重试`)
    text = await executeAttempt(config, undefined, false)
  }

  if (callbacks.signal?.aborted) throw describeAbortError(callbacks.signal)
  if (truncated && callbacks.onTruncated) callbacks.onTruncated()

  return text
}

/** 非流式调用（模拟面试评分、公司调研等场景用） */
export async function callAIModel(
  config: APIConfig,
  systemPrompt: string,
  question: string,
  maxTokens = 900,
  image?: ImagePayload,
  temperature?: number
): Promise<string> {
  let text = ''
  await streamResponse(config, systemPrompt, question, maxTokens, {
    onToken: (token) => {
      text += token
    },
    temperature
  }, image)
  return text
}

/** 连接测试 —— 对应原版 APIConfigView 的「测试连接」 */
export async function testConnection(config: APIConfig): Promise<string> {
  try {
    await callAIModel(config, 'Reply with the single word OK.', 'Connection test', 64)
    return '✅ 连接成功'
  } catch (error) {
    return formatAiErrorMessage(error, '连接失败，请检查模型配置或网络后重试')
  }
}

/**
 * 兼容旧签名：不传 model 时按该服务商的默认模型判定。
 * 截图问答请直接调用 modelSupportsVision(config.provider, config.model)。
 */
export function providerSupportsVision(provider: AIProvider, model?: string): boolean {
  return modelSupportsVision(provider, model ?? PROVIDERS[provider].defaultModel)
}

