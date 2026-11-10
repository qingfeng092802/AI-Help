/**
 * 跨 provider 的 token 用量归一化。
 *
 * 背景：原来只有 `formatCacheUsage` 一个函数，它认的是 OpenAI/DeepSeek 的字段名
 * （`prompt_tokens` / `prompt_cache_hit_tokens`）。换到 Claude 或 Gemini 时
 * 那段代码静默返回 null——**不是报错，是没有任何输出**，于是「看不到 token」
 * 这件事根本不像 bug，像是这家 provider 不提供用量。
 *
 * 三家的字段形态差别不小，尤其是"输入 token 到底含不含缓存"这一条：
 *   · OpenAI / DeepSeek：`prompt_tokens` **已包含**缓存命中部分，
 *     命中量另给在 `prompt_tokens_details.cached_tokens` 或 `prompt_cache_hit_tokens`；
 *   · Anthropic：`input_tokens` **不含**缓存部分，必须把
 *     `cache_read_input_tokens`（读缓存）和 `cache_creation_input_tokens`（写缓存）
 *     加回去才是真实输入规模；
 *   · Gemini：`promptTokenCount` 已包含缓存，命中量在 `cachedContentTokenCount`。
 *
 * 所以本模块对外只暴露一个 `TokenUsage`，`input` 一律按「提示词总 token（含缓存）」
 * 归一化。谁要用它算费用或命中率，都不用再关心 provider 差异。
 */

export interface TokenUsage {
  /** 提示词总 token，**已包含**命中缓存的部分 */
  input: number
  /** 生成 token */
  output: number
  /** 输入中命中缓存的 token；provider 不支持缓存时恒为 0 */
  cached: number
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

/** 转非负整数；缺字段、NaN、负数一律当 0 */
function toCount(value: unknown): number {
  const n = Number(value)
  if (!Number.isFinite(n) || n <= 0) return 0
  return Math.floor(n)
}

/**
 * OpenAI 兼容（openai / deepseek / ollama / volcano）。
 *
 * `input <= 0` 时返回 null：这说明响应里没有可用用量（流式没开 `include_usage`、
 * 或者 provider 根本不返回），此时打一行 `in=0` 的日志只会误导人。
 */
export function parseOpenAIUsage(raw: unknown): TokenUsage | null {
  if (!isRecord(raw)) return null
  const input = toCount(raw.prompt_tokens)
  if (input <= 0) return null

  /**
   * 两个字段名取其一：DeepSeek 用 `prompt_cache_hit_tokens`，
   * OpenAI 用 `prompt_tokens_details.cached_tokens`。
   * 判空用 `!= null` 而不是 `||`——显式传 0 时应该采信 0，而不是掉到下一个字段。
   */
  const details = isRecord(raw.prompt_tokens_details) ? raw.prompt_tokens_details : null
  const hitRaw =
    raw.prompt_cache_hit_tokens !== undefined && raw.prompt_cache_hit_tokens !== null
      ? raw.prompt_cache_hit_tokens
      : details?.cached_tokens

  return {
    input,
    output: toCount(raw.completion_tokens),
    // 命中量不可能超过总输入；provider 偶尔会给出互斥的错值，这里夹一下
    cached: Math.min(toCount(hitRaw), input)
  }
}

/**
 * Anthropic Messages API。
 *
 * 关键在 `input_tokens` 的口径：它**只统计未命中缓存的部分**。
 * 如果直接拿它当输入规模，开着 prompt caching 时会严重低估——
 * 一个 6000 token 的前缀全部命中缓存时，`input_tokens` 可能只有几十。
 */
export function parseAnthropicUsage(raw: unknown): TokenUsage | null {
  if (!isRecord(raw)) return null
  const plain = toCount(raw.input_tokens)
  const cacheRead = toCount(raw.cache_read_input_tokens)
  const cacheWrite = toCount(raw.cache_creation_input_tokens)
  const input = plain + cacheRead + cacheWrite
  if (input <= 0) return null

  return {
    input,
    output: toCount(raw.output_tokens),
    cached: Math.min(cacheRead, input)
  }
}

/** Gemini generateContent：用量在 `usageMetadata` 里，每个 chunk 都可能带 */
export function parseGeminiUsage(raw: unknown): TokenUsage | null {
  if (!isRecord(raw)) return null
  const input = toCount(raw.promptTokenCount)
  if (input <= 0) return null

  return {
    input,
    output: toCount(raw.candidatesTokenCount),
    cached: Math.min(toCount(raw.cachedContentTokenCount), input)
  }
}

/**
 * 统一用量行。
 *
 * 与 `[KV-Cache]` 行是**两个视角**，不是重复：
 *   · `[KV-Cache] PrefixHit / Dynamic / Total` —— 专看 DeepSeek 前缀缓存有没有命中，
 *     用来验证提示词静态段有没有被改动（改一个字，命中率就掉）；
 *   · `[Token] in / cached / out` —— 看这一轮花掉多少，三家 provider 都有。
 * 保留旧行是因为诊断脚本按它的格式 grep；新行才做跨家统计。
 */
export function formatTokenUsageLine(usage: TokenUsage, label: string): string {
  const hitRate = usage.input > 0 ? ((usage.cached / usage.input) * 100).toFixed(1) : '0.0'
  return (
    `[Token] in=${usage.input} cached=${usage.cached} (${hitRate}%) ` +
    `out=${usage.output} label=${label}`
  )
}
