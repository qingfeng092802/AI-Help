import type { AIProvider, ProviderMeta } from './types'

/**
 * 服务商元数据 —— 逐字对应原 Swift `AIService.swift` 中 `AIProvider` 的计算属性，
 * 保证 Windows 版的默认地址、默认模型、模型列表与 Mac 版完全一致。
 */
export const PROVIDERS: Record<AIProvider, ProviderMeta> = {
  ollama: {
    id: 'ollama',
    label: 'Ollama 本地',
    shortLabel: 'Ollama',
    defaultURL: 'http://localhost:11434/v1',
    defaultModel: 'qwen2.5:7b',
    models: ['qwen2.5:7b', 'llama3.1:8b', 'qwen2.5:14b'],
    help: '本地 Ollama，默认不需要 API Key。',
    requiresKey: false,
    supportsVision: true
  },
  volcano: {
    id: 'volcano',
    label: '火山方舟 (Volcano Ark)',
    shortLabel: '火山方舟',
    defaultURL: 'https://ark.cn-beijing.volces.com/api/v3',
    defaultModel: 'doubao-seed-1-8-251228',
    models: ['doubao-seed-1-8-251228', 'doubao-seed-1-6-250615'],
    help: '火山方舟 API 地址通常填写到 /api/v3，使用 OpenAI 兼容调用。',
    requiresKey: true,
    supportsVision: true
  },
  claude: {
    id: 'claude',
    label: 'Claude (Anthropic)',
    shortLabel: 'Claude',
    defaultURL: 'https://api.anthropic.com/v1/messages',
    defaultModel: 'claude-sonnet-4-5',
    models: ['claude-sonnet-4-5', 'claude-opus-4-1', 'claude-haiku-4-5'],
    help: 'Claude 使用 Anthropic Messages API。',
    requiresKey: true,
    supportsVision: true
  },
  openai: {
    id: 'openai',
    label: 'OpenAI / ChatGPT',
    shortLabel: 'OpenAI',
    defaultURL: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4.1-mini',
    models: ['gpt-4.1-mini', 'gpt-4.1', 'gpt-4o-mini', 'gpt-4o'],
    help: 'OpenAI 官方 API，填写 API Key 后使用。',
    requiresKey: true,
    supportsVision: true
  },
  deepseek: {
    id: 'deepseek',
    label: 'DeepSeek',
    shortLabel: 'DeepSeek',
    defaultURL: 'https://api.deepseek.com',
    defaultModel: 'deepseek-flash',
    models: ['deepseek-flash', 'deepseek-v4-pro'],
    help: 'DeepSeek 使用 OpenAI 兼容调用。API 地址填写 https://api.deepseek.com，并填入 DeepSeek API Key。',
    requiresKey: true,
    // DeepSeek 当前无公开多模态模型，截图问答会自动回退为提示用户
    supportsVision: false
  },
  gemini: {
    id: 'gemini',
    label: 'Gemini',
    shortLabel: 'Gemini',
    defaultURL: 'https://generativelanguage.googleapis.com/v1beta',
    defaultModel: 'gemini-2.0-flash',
    models: ['gemini-2.0-flash', 'gemini-2.5-pro'],
    help: 'Gemini 使用 Google AI API，填写 API Key 后使用。',
    requiresKey: true,
    supportsVision: true
  }
}

/**
 * 把用户填写的地址规范成可拼接 `/chat/completions` 的 base。
 * 对应 Swift `AIService.normalizeAPIBase`。
 */
export function normalizeAPIBase(url: string): string {
  let value = (url ?? '').trim()
  while (value.endsWith('/')) value = value.slice(0, -1)
  for (const suffix of ['/chat/completions', '/responses', '/messages']) {
    if (value.endsWith(suffix)) {
      value = value.slice(0, -suffix.length)
      break
    }
  }
  return value
}

