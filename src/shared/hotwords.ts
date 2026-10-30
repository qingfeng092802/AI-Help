/**
 * 语音识别热词与误听纠正。
 *
 * 两条 ASR 链路共用这里的解析与预算：
 *  - Whisper 没有结构化热词字段，只能把词表塞进 `initial_prompt`（`buildWhisperPrompt`）；
 *  - 火山走官方 `request.context`，热词与纠正词都要「二次序列化」成 JSON 字符串
 *    （`buildRequestContext`）——写成对象会被服务端静默忽略。
 *
 * 预算统一按 100 tokens 计，**纠正词优先**：热词只是发音层面的提示，
 * 纠正词能修发音完全跑偏的结果（如英文专名被听成中文）。
 *
 * 术语格式（设置页占位符与 README 用的就是这两行）：
 *
 *     服务间通信 | inter-service communication
 *     试驾物流=失效物理
 *
 * `|` / `｜` / `=` 都当分隔符，一行最多取两个词；`#` 开头是注释。
 */

/** 热词 + 纠正词的合计 token 预算 */
export const HOTWORD_TOKEN_LIMIT = 100

/**
 * 单个术语的字符上限。
 *
 * 定 40 是为了让 `inter-service communication`（27 字符）与
 * `retrieval-augmented generation`（30 字符）这类英文短语完整保留：
 * 早先卡在 24 会把末尾切掉，得到一个永远匹配不到真实术语的废词。
 */
export const MAX_TERM_CHARS = 40

/** 纠正词单侧的字符上限，超过直接跳过（设置页会提示格式错误） */
export const MAX_CORRECTION_CHARS = 40

/** Whisper `initial_prompt` 的字符上限，官方建议 224 tokens 以内，这里按字符收口 */
const MAX_PROMPT_CHARS = 400

/** 一行最多拆出两个词：`a=b=c` 只取 a 和 b */
const MAX_TERMS_PER_LINE = 2

/** 术语分隔符：半角竖线、全角竖线、等号 */
const TERM_SPLIT = /[=|｜]/

/** 纠正行分隔符：半角等号、全角等号 */
const CORRECTION_SPLIT = /[=＝]/

export interface TruncatedTerm {
  original: string
  kept: string
}

export interface ParsedHotwords {
  words: string[]
  /** 被截断的词，设置页据此显式提示，而不是像以前那样静默截断 */
  truncated: TruncatedTerm[]
}

export interface CorrectionPair {
  from: string
  to: string
}

export interface ParsedCorrections {
  pairs: CorrectionPair[]
  /** 格式不合法的行（没有分隔符、单侧为空、超长），原样保留供界面提示 */
  skipped: string[]
}

export interface HotwordBudget {
  /** 截断前的全量词表 —— 界面用它和 kept 求差集，把「丢了哪几个」列出来 */
  words: string[]
  kept: string[]
  dropped: number
  tokens: number
  limit: number
  truncated: boolean
}

export interface AsrContextBudget {
  hotwords: string[]
  corrections: CorrectionPair[]
  correctionTokens: number
  hotwordTokens: number
  limit: number
  truncated: boolean
}

/** 单个词的 token 估算：ASCII 约 4 字符 1 token，中文按 1 字符 1 token，再加分隔符 */
function estimateTermTokens(term: string): number {
  if (!term) return 0
  const asciiOnly = /^[\x20-\x7e]*$/.test(term)
  const body = asciiOnly ? Math.ceil(term.length / 4) : Array.from(term).length
  return body + 1
}

/** 整份词表的 token 估算 */
export function estimateHotwordTokens(words: string[]): number {
  return (words ?? []).reduce((sum, word) => sum + estimateTermTokens(word), 0)
}

export function parseHotwordsDetailed(raw: unknown): ParsedHotwords {
  const text = typeof raw === 'string' ? raw : ''
  const words: string[] = []
  const truncated: TruncatedTerm[] = []
  const seen = new Set<string>()

  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const parts = trimmed
      .split(TERM_SPLIT)
      .map((part) => part.trim())
      .filter(Boolean)
      .slice(0, MAX_TERMS_PER_LINE)

    for (const part of parts) {
      const tooLong = Array.from(part).length > MAX_TERM_CHARS
      const kept = tooLong ? Array.from(part).slice(0, MAX_TERM_CHARS).join('') : part
      if (tooLong) truncated.push({ original: part, kept })
      // 大小写去重，保留第一次出现的写法（Redis / redis / REDIS 只留 Redis）
      const key = kept.toLowerCase()
      if (seen.has(key)) continue
      seen.add(key)
      words.push(kept)
    }
  }

  return { words, truncated }
}

export function parseHotwords(raw: unknown): string[] {
  return parseHotwordsDetailed(raw).words
}

export function parseCorrectionsDetailed(raw: unknown): ParsedCorrections {
  const text = typeof raw === 'string' ? raw : ''
  const pairs: CorrectionPair[] = []
  const skipped: string[] = []
  const seen = new Set<string>()

  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue

    const at = trimmed.search(CORRECTION_SPLIT)
    if (at < 0) {
      skipped.push(trimmed)
      continue
    }
    const from = trimmed.slice(0, at).trim()
    const to = trimmed.slice(at + 1).trim()
    if (
      !from ||
      !to ||
      Array.from(from).length > MAX_CORRECTION_CHARS ||
      Array.from(to).length > MAX_CORRECTION_CHARS
    ) {
      skipped.push(trimmed)
      continue
    }
    // 同一个原词只认第一条，后面的不覆盖也不算格式错误
    const key = from.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    pairs.push({ from, to })
  }

  return { pairs, skipped }
}

export function parseCorrections(raw: unknown): CorrectionPair[] {
  return parseCorrectionsDetailed(raw).pairs
}

/**
 * 按 token 预算保留靠前的词。
 *
 * 只截不补：超预算时从尾部丢弃，保证留下的是一段连续前缀，
 * 用户在设置页看到的顺序就是实际生效的优先级。
 */
export function applyHotwordBudget(
  words: string[],
  limit: number = HOTWORD_TOKEN_LIMIT
): HotwordBudget {
  const list = words ?? []
  const kept: string[] = []
  let tokens = 0
  for (const word of list) {
    const cost = estimateTermTokens(word)
    if (tokens + cost > limit) break
    kept.push(word)
    tokens += cost
  }
  return {
    words: list,
    kept,
    dropped: list.length - kept.length,
    tokens,
    limit,
    truncated: kept.length < list.length
  }
}

/** 把原始文本按预算裁剪，注释行原样保留（它们不占预算） */
export function trimHotwordsToBudget(text: string, limit: number = HOTWORD_TOKEN_LIMIT): string {
  const out: string[] = []
  let tokens = 0
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed) continue
    if (trimmed.startsWith('#')) {
      out.push(trimmed)
      continue
    }
    const cost = estimateHotwordTokens(parseHotwords(trimmed))
    if (tokens + cost > limit) continue
    tokens += cost
    out.push(trimmed)
  }
  return out.join('\n')
}

/* ------------------------------ 预设词表 ------------------------------ */

export interface HotwordPreset {
  id: string
  label: string
  terms: string[]
}

/**
 * 一键填入的常用术语包。
 *
 * 为什么按岗位分组而不是给一份大而全的：热词共享 100 token 预算，
 * 全塞进去会互相挤掉。用户点自己那一组，命中率最高。
 * 组内越靠前的越常见，被预算裁掉时先丢后面的。
 */
export const HOTWORD_PRESETS: HotwordPreset[] = [
  {
    id: 'agent',
    label: 'Agent / LLM 应用',
    terms: [
      'RAG',
      '大语言模型=LLM',
      '向量数据库=Vector Database',
      '提示词工程=Prompt Engineering',
      '微调=Fine-tuning',
      'LangChain',
      'LangGraph',
      'Embedding'
    ]
  },
  {
    id: 'agent-extra',
    label: 'Agent 补充',
    terms: [
      'MCP',
      'chain-of-thought',
      'function calling',
      'ReAct',
      '上下文窗口=context window',
      '幻觉=hallucination',
      'rerank',
      'token'
    ]
  },
  {
    id: 'backend',
    label: '后端 / 分布式',
    terms: [
      '微服务=Microservices',
      '分布式事务=Distributed Transaction',
      '消息队列=Message Queue',
      '缓存穿透',
      '缓存雪崩',
      '限流',
      '熔断',
      '负载均衡=Load Balancing'
    ]
  },
  {
    id: 'frontend',
    label: '前端 / 工程化',
    terms: ['React', 'Vue', 'TypeScript', 'Webpack', 'Vite', '虚拟 DOM', '首屏渲染', '跨域']
  }
]

/**
 * 把识别出来的新词合并进用户原文。
 *
 * 只追加缺失词，保留用户原来的排版；重复调用结果不变（幂等），
 * 这样设置页「从文档提取术语」连点两次不会把词表撑成两遍。
 */
export function mergeHotwords(existing: string, words: string[]): string {
  const current = String(existing ?? '')
  const known = new Set(parseHotwords(current).map((word) => word.toLowerCase()))
  const added: string[] = []
  for (const raw of words ?? []) {
    const word = String(raw ?? '').trim()
    if (!word) continue
    const key = word.toLowerCase()
    if (known.has(key)) continue
    known.add(key)
    added.push(word)
  }
  if (!added.length) return current
  const base = current.replace(/\s+$/, '')
  return (base ? `${base}\n` : '') + added.join('\n')
}

/**
 * Whisper 的 `initial_prompt`。
 *
 * 空词表返回 `null`（调用方据此不传该字段）；超长时按整词截断，
 * 不切半个词——切碎的热词比没有更糟。
 */
export function buildWhisperPrompt(
  words: string[],
  maxChars: number = MAX_PROMPT_CHARS
): string | null {
  const list = (words ?? []).map((word) => String(word ?? '').trim()).filter(Boolean)
  if (!list.length) return null

  const prefix = '以下术语可能出现在录音里，请按原文转写：'
  let out = prefix
  for (const word of list) {
    const next = out === prefix ? `${prefix}${word}` : `${out}、${word}`
    if (next.length > maxChars) break
    out = next
  }
  return out === prefix ? null : out
}

/**
 * 火山链路的 `request.context`。
 *
 * 两组都为空时返回 `null`（不传该字段）；返回值是**字符串**，
 * 写成对象会被服务端静默忽略——这是「加了热词英文还是识别不准」的根因之一。
 */
export function buildRequestContext(
  hotwords: string[],
  corrections: CorrectionPair[]
): string | null {
  const words = (hotwords ?? []).map((word) => String(word ?? '').trim()).filter(Boolean)
  const pairs = corrections ?? []
  if (!words.length && !pairs.length) return null

  const payload: Record<string, unknown> = {}
  if (words.length) payload.hotwords = words.map((word) => ({ word }))
  if (pairs.length) {
    const map: Record<string, string> = {}
    for (const pair of pairs) map[pair.from] = pair.to
    payload.correct_words = map
  }
  return JSON.stringify(payload)
}

/**
 * 纠正词与热词共享同一份预算，**纠正词优先**。
 *
 * 先按预算装纠正词，剩下的额度再给热词；两边都按顺序截断，
 * 保证 `correctionTokens + hotwordTokens <= limit`。
 */
export function applyAsrContextBudget(
  words: string[],
  corrections: CorrectionPair[],
  limit: number = HOTWORD_TOKEN_LIMIT
): AsrContextBudget {
  const pairs = corrections ?? []
  const keptCorrections: CorrectionPair[] = []
  let correctionTokens = 0
  for (const pair of pairs) {
    const cost = estimateTermTokens(pair.from) + estimateTermTokens(pair.to)
    if (correctionTokens + cost > limit) break
    keptCorrections.push(pair)
    correctionTokens += cost
  }

  const remaining = Math.max(0, limit - correctionTokens)
  const hot = applyHotwordBudget(words ?? [], remaining)

  return {
    hotwords: hot.kept,
    corrections: keptCorrections,
    correctionTokens,
    hotwordTokens: hot.tokens,
    limit,
    truncated: hot.truncated || keptCorrections.length < pairs.length
  }
}
