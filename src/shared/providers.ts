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
    help: 'DeepSeek 使用 OpenAI 兼容调用。默认填 https://api.deepseek.com；用超算互联网等中转/套餐平台时改填它给的地址（如 https://api.scnet.cn/api/llm/v1），模型名按平台给的写全。flash 家族支持识图，v4-pro 为纯文本。',
    requiresKey: true,
    /**
     * 该服务商**存在**支持图片输入的模型（deepseek-flash，DeepSeek-V4.1-Flash-1017）。
     * 2026-08-21 官方上线视觉能力后并入 flash；v4-pro 仍不支持。
     * 截图问答必须调用 modelSupportsVision() 按具体模型判定，不要直接读这个字段。
     */
    supportsVision: true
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
/**
 * 当前「服务商 + 模型」是否真的能接收图片。
 *
 * 为什么不能只读 PROVIDERS[provider].supportsVision：同一家服务商里可能有能力相反的
 * 两个模型 —— DeepSeek 的 deepseek-flash 支持图像理解，deepseek-v4-pro 不支持（见官方
 * 《模型 & 价格》页）。若按服务商一刀切，选 v4-pro 时截图会被真的发出去、再被 API
 * 以 400 拒绝，从「明确提示」退化成「莫名失败」。
 *
 * 设置页的模型名是自由输入的 input + datalist，因此 DeepSeek 用白名单而不是黑名单：
 * 只放行官方确认可用的 flash 系（含已下线但仍由 flash 承接的旧名），未知模型一律
 * 按不支持处理，避免用户填了个新名字就静默发图。
 */
export function modelSupportsVision(provider: AIProvider, model: string): boolean {
  if (provider === 'deepseek') {
    /**
     * flash 家族支持图片，pro 系列不支持。
     *
     * 中间必须容忍版本号：聚合平台（超算互联网等）暴露出来的名字是
     * `DeepSeek-V4.1-Flash-1017-Event` 这种，把 `v4-flash` 写死会把它判成纯文本，
     * 截图问答就会莫名报「当前模型不支持识图」。`[\d.]*` 覆盖 `v4.1` / `v4.2` 等。
     * `-Event` 之类的后缀不需要单独处理——正则只锚前缀。
     */
    return /^deepseek-(flash|v4[\d.]*-flash)/i.test(String(model ?? '').trim())
  }
  return PROVIDERS[provider].supportsVision
}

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

