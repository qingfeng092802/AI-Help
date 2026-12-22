import { logger } from '../logger'
import {
  applyAsrContextBudget,
  applyHotwordBudget,
  parseCorrections,
  parseHotwords
} from '../../shared/hotwords'
import { PROVIDERS } from '../../shared/providers'
import { AUTO_ANSWER_LANGUAGE, isAnswerLanguageCode } from '../../shared/answerLanguage'
import { clampAnswerTemperature } from '../../shared/answerSampling'
import type {
  AIProvider,
  APIConfig,
  VolcanoASRConfig,
  WhisperASRConfig
} from '../../shared/types'
import type { Database } from '../store/database'
import type { SecretStore } from '../store/secrets'
import type { SettingsStore } from '../store/settings'

export interface ConfigDeps {
  settings: SettingsStore
  secrets: SecretStore
  database?: Database
}

/** 从设置 + 凭证里组装出指定服务商的 API 配置 */
export function apiConfigFor(deps: Pick<ConfigDeps, 'settings' | 'secrets'>, provider: AIProvider): APIConfig {
  const meta = PROVIDERS[provider]
  return {
    provider,
    apiURL: deps.settings.get('apiURLs')[provider] || meta.defaultURL,
    apiKey: deps.secrets.read(`api-key-${provider}`),
    model: deps.settings.get('apiModels')[provider] || meta.defaultModel
  }
}

/** 当前生效的 API 配置 */
export function currentAPIConfig(deps: Pick<ConfigDeps, 'settings' | 'secrets'>): APIConfig {
  return apiConfigFor(deps, deps.settings.get('apiProvider'))
}

/** 已配置的备用服务商故障转移链（保留原顺序） */
export function fallbackAPIConfigs(deps: Pick<ConfigDeps, 'settings' | 'secrets'>): APIConfig[] {
  const list = deps.settings.get('fallbackProviders')
  if (!Array.isArray(list) || list.length === 0) return []
  return list
    .filter((provider): provider is AIProvider => Object.prototype.hasOwnProperty.call(PROVIDERS, provider))
    .map((provider) => apiConfigFor(deps, provider))
}

/** 解析设置里的术语表，并按 token 预算截断 */
export function currentHotwords(settings: SettingsStore): string[] {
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

/** 火山链路的上下文配置：热词 + 误听纠正（纠正词优先，共享 100 token 预算） */
export function currentAsrContext(
  settings: SettingsStore
): { hotwords: string[]; corrections: Array<{ from: string; to: string }> } {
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

export function volcanoConfig(deps: Pick<ConfigDeps, 'settings' | 'secrets'>): VolcanoASRConfig {
  const context = currentAsrContext(deps.settings)
  return {
    appId: deps.secrets.read('asr-volcano-app-key'),
    accessToken: deps.secrets.read('asr-volcano-access-key'),
    apiKey: deps.secrets.read('asr-volcano-api-key'),
    resourceId: deps.settings.get('volcanoResourceId') || 'volc.seedasr.sauc.duration',
    language: deps.settings.get('asrLanguage') || 'zh-CN',
    hotwords: context.hotwords,
    corrections: context.corrections,
    disableGzip: Boolean(deps.settings.get('volcanoDisableGzip'))
  }
}

/** 需要「确切语言」的场合（Whisper、模拟面试输出）用此函数 */
export function resolvedAsrLanguage(settings: SettingsStore): string {
  const value = settings.get('asrLanguage') || 'zh-CN'
  if (value === AUTO_ANSWER_LANGUAGE || !isAnswerLanguageCode(value)) {
    return settings.get('language') === 'en' ? 'en-US' : 'zh-CN'
  }
  return value
}

export function whisperConfig(deps: Pick<ConfigDeps, 'settings' | 'secrets'>): WhisperASRConfig {
  return {
    apiURL: deps.settings.get('apiURLs')['whisper'] || 'https://api.openai.com/v1',
    apiKey: deps.secrets.read('asr-whisper-api-key'),
    model: deps.settings.get('apiModels')['whisper'] || 'whisper-1',
    language: resolvedAsrLanguage(deps.settings),
    hotwords: currentHotwords(deps.settings)
  }
}

/** 把会话的背景资料拼成 context 字符串 */
export function buildSessionContext(database: Database, sessionId: string): string {
  const session = database.listSessions().find((item) => item.id === sessionId)
  if (!session) return ''
  return [session.role && `目标岗位：${session.role}`, session.context].filter(Boolean).join('\n\n')
}

/** 答案生成温度：环境变量 IA_ANSWER_TEMPERATURE 优先，其次设置项 */
export function answerTemperature(settings: SettingsStore): number | undefined {
  const fromEnv = clampAnswerTemperature(process.env.IA_ANSWER_TEMPERATURE)
  if (fromEnv !== undefined) return fromEnv
  return clampAnswerTemperature(settings.get('answerTemperature'))
}
