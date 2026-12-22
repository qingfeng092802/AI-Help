import { modelSupportsVision, PROVIDERS } from './providers'
import type { APIConfig } from './types'

export const DEFAULT_FIRST_TOKEN_TIMEOUT_MS = 4500
export const MAX_FALLBACK_PROVIDERS = 2

export interface FallbackFailure {
  message: string
  status?: number
  firstTokenTimeout?: boolean
}

export interface FallbackDecisionInput {
  tokensEmitted: boolean
  aborted: boolean
  failure: FallbackFailure
}

const RETRYABLE_STATUS_CODES = new Set([408, 429, 500, 502, 503, 504])
const NETWORK_ERROR_RE = /fetch failed|ECONNRESET|ETIMEDOUT|ECONNREFUSED|ENOTFOUND|network error|socket hang up/i

/** 只有「未吐字 + 非用户取消」且属于限流/网关/网络/首字超时时，才允许切换到备用模型。 */
export function shouldFallbackProvider(input: FallbackDecisionInput): boolean {
  const { tokensEmitted, aborted, failure } = input
  if (aborted || tokensEmitted) return false
  if (failure.message.includes('已取消上一次生成')) return false
  if (failure.firstTokenTimeout) return true
  if (failure.status !== undefined && RETRYABLE_STATUS_CODES.has(failure.status)) return true
  return NETWORK_ERROR_RE.test(failure.message)
}

function configKey(config: APIConfig): string {
  return `${config.provider}::${config.model.trim()}::${config.apiURL.trim().replace(/\/+$/, '')}`
}

function hasUsableKey(config: APIConfig): boolean {
  const meta = PROVIDERS[config.provider]
  if (!meta) return false
  if (!meta.requiresKey) return true
  return Boolean(config.apiKey.trim())
}

/** 构造去重后的主备节点链（最多 3 个：主 + 2 备）。带图时优先排布支持视觉的备机。 */
export function orderFallbackChain(
  primary: APIConfig,
  fallbacks: readonly APIConfig[] | undefined,
  hasImage: boolean
): APIConfig[] {
  const chain: APIConfig[] = [primary]
  const seen = new Set<string>([configKey(primary)])
  const extras: APIConfig[] = []

  for (const item of fallbacks ?? []) {
    if (!item || !hasUsableKey(item)) continue
    const key = configKey(item)
    if (seen.has(key)) continue
    seen.add(key)
    extras.push(item)
    if (extras.length >= MAX_FALLBACK_PROVIDERS) break
  }

  if (hasImage && extras.length > 1) {
    extras.sort((a, b) => {
      const aVision = modelSupportsVision(a.provider, a.model) ? 0 : 1
      const bVision = modelSupportsVision(b.provider, b.model) ? 0 : 1
      return aVision - bVision
    })
  }

  return [...chain, ...extras]
}
