/**
 * 模拟面试与面试打分 —— 共享定义与纯逻辑。
 *
 * 为什么单独一个文件：这里几乎全是「模型返回的脏 JSON 怎么变成可信数据」的规则，
 * 而这类规则**必须能在 Node 里直接跑单测**（`_qa/unit/tests.ts`），不能挂在
 * electron / DOM 上。放 shared 下，主进程与渲染进程也共用同一套判定，
 * 避免「主进程按 25 分制夹取、界面按 100 分制显示」这种两头不一致。
 *
 * 打分为什么是四个维度而不是一个总分：
 * 一个 72 分没法告诉用户下一步练什么。拆成「内容 / 结构 / 具体 / 匹配」之后，
 * 用户能立刻看出是「答到了但太散」还是「结构清楚但全是形容词」。
 * 四个维度各 0–25，加起来正好 0–100，不需要再做加权换算。
 */

import { questionSimilarity } from './utterances'

/* ============================== 维度 ============================== */

export const MOCK_DIMENSIONS = [
  {
    key: 'content',
    label: '内容完整',
    hint: '有没有答到点上，关键信息有没有漏'
  },
  {
    key: 'structure',
    label: '结构清晰',
    hint: '结论先行、分层讲，听的人能跟上'
  },
  {
    key: 'specificity',
    label: '具体可信',
    hint: '有数据、工具名、真实细节，不是形容词堆砌'
  },
  {
    key: 'fit',
    label: '岗位匹配',
    hint: '和岗位要求的相关性，有没有答非所问'
  }
] as const

export type MockDimensionKey = (typeof MOCK_DIMENSIONS)[number]['key']

/** 每个维度的满分。四维 × 25 = 100，与总分同一量纲 */
export const DIMENSION_MAX = 25

export type MockDimensions = Record<MockDimensionKey, number>

/* ============================== 配置 ============================== */

export type MockDifficulty = 'easy' | 'normal' | 'hard'

export const MOCK_DIFFICULTY_LABELS: Record<MockDifficulty, string> = {
  easy: '简单 · 以简历和基础题为主',
  normal: '标准 · 项目深挖 + 常见技术题',
  hard: '困难 · 压力追问与场景设计'
}

/** 可选题量。8 题已经接近一场真实一面，再多用户会中途放弃 */
export const MOCK_QUESTION_COUNTS = [3, 5, 8] as const

export const DEFAULT_MOCK_COUNT = 5
export const DEFAULT_MOCK_DIFFICULTY: MockDifficulty = 'normal'

export interface MockQuestion {
  /** 中文短标签，用于报告里分类统计 */
  category: string
  question: string
}

export interface MockEvaluation {
  /** 0–100 */
  score: number
  /**
   * 分项。模型没给就**留空**，不要按总分均摊造四个假数——
   * 均摊出来的「结构 18 分」看起来像真的，实际是把一个数复制了四遍。
   */
  dimensions: MockDimensions | null
  feedback: string
  suggestedAnswer: string
}

export interface MockSummary {
  overallScore: number
  summary: string
  strengths: string[]
  improvements: string[]
}

/* ============================== 脏 JSON 解析 ============================== */

/** 剥掉 ```json … ``` 围栏；没有围栏就原样返回 */
function stripFence(raw: string): string {
  const fenced = /```(?:json|JSON)?\s*([\s\S]*?)```/.exec(raw)
  return fenced ? fenced[1] : raw
}

/**
 * 从一段夹着说明文字的文本里切出第一个完整的 JSON 对象或数组。
 *
 * 用括号配对扫描而不是正则：正则处理不了嵌套，也处理不了字符串里的 `}`。
 * 扫描时区分「是否在字符串内」，否则 `{"a":"包含}的句子"}` 会提前截断。
 */
function sliceBalanced(text: string): string | null {
  const start = text.search(/[{[]/)
  if (start < 0) return null
  const open = text[start]
  const close = open === '{' ? '}' : ']'
  let depth = 0
  let inString = false
  let escaped = false

  for (let i = start; i < text.length; i += 1) {
    const ch = text[i]
    if (inString) {
      if (escaped) escaped = false
      else if (ch === '\\') escaped = true
      else if (ch === '"') inString = false
      continue
    }
    if (ch === '"') {
      inString = true
      continue
    }
    if (ch === open) depth += 1
    else if (ch === close) {
      depth -= 1
      if (depth === 0) return text.slice(start, i + 1)
    }
  }
  return null
}

/**
 * 尽量从模型输出里读出一段 JSON。
 *
 * 真实调用里返回过这几种形态，全部要能吃下：
 *   1. 纯 JSON
 *   2. ```json 围栏
 *   3. 「好的，评分如下：{...} 希望有帮助」
 *   4. 围栏 + 前后说明文字
 *
 * 解析不出来返回 null，由调用方给出可读错误——不要抛异常，
 * 因为「模型没按格式回」是可预期的失败，不是程序缺陷。
 */
export function parseJsonLoose<T = unknown>(raw: string): T | null {
  const text = String(raw ?? '').trim()
  if (!text) return null

  const unfenced = stripFence(text).trim()
  const sliced = sliceBalanced(unfenced)

  const candidates = [text, unfenced, sliced].filter((item): item is string => !!item)
  for (const candidate of candidates) {
    try {
      return JSON.parse(candidate) as T
    } catch {
      /* 试下一个 */
    }
  }
  return null
}

/* ============================== 数值清洗 ============================== */

/** 模型可能返回 82、82.5、"82"、"82 分"、"score: 82" —— 都要能读出来 */
function toNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string') {
    const matched = /-?\d+(?:\.\d+)?/.exec(value)
    if (matched) {
      const parsed = Number(matched[0])
      if (Number.isFinite(parsed)) return parsed
    }
  }
  return null
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Math.round(value)))
}

/** 字符串原样、数组按行拼接、其它类型丢弃 */
function toText(value: unknown): string {
  if (typeof value === 'string') return value.trim()
  if (Array.isArray(value)) {
    return value
      .map((item) => (typeof item === 'string' ? item.trim() : ''))
      .filter(Boolean)
      .join('\n')
  }
  return ''
}

function pickObject(
  record: Record<string, unknown>,
  keys: string[]
): Record<string, unknown> | null {
  for (const key of keys) {
    const value = record[key]
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      return value as Record<string, unknown>
    }
  }
  return null
}

function pick(record: Record<string, unknown>, keys: string[]): unknown {
  for (const key of keys) {
    if (record[key] !== undefined && record[key] !== null) return record[key]
  }
  return undefined
}

/* ============================== 评分结果 ============================== */

function normalizeDimensions(raw: unknown): MockDimensions | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const record = raw as Record<string, unknown>

  // 中文键也收：模型有时会照抄提示词里的中文维度名
  const alias: Record<MockDimensionKey, string[]> = {
    content: ['content', 'completeness', '内容', '内容完整'],
    structure: ['structure', 'clarity', '结构', '结构清晰'],
    specificity: ['specificity', 'detail', 'concrete', '具体', '具体可信'],
    fit: ['fit', 'relevance', 'match', '岗位匹配', '匹配']
  }

  const result = {} as MockDimensions
  let found = 0
  for (const dimension of MOCK_DIMENSIONS) {
    const value = toNumber(pick(record, alias[dimension.key]))
    if (value === null) {
      result[dimension.key] = 0
      continue
    }
    result[dimension.key] = clamp(value, 0, DIMENSION_MAX)
    found += 1
  }

  // 一个维度都没读到就当没有——部分给分比全 0 更容易误导
  if (found === 0) return null
  // 只给了一部分：缺的按已有维度均值补，至少让总分与分项对得上
  if (found < MOCK_DIMENSIONS.length) {
    const sum = MOCK_DIMENSIONS.reduce((acc, item) => acc + result[item.key], 0)
    const fallback = clamp(sum / found, 0, DIMENSION_MAX)
    for (const dimension of MOCK_DIMENSIONS) {
      if (result[dimension.key] === 0) result[dimension.key] = fallback
    }
  }
  return result
}

/**
 * 把模型的评分输出洗成可信结构。读不出分数也没有点评时返回 null。
 *
 * 总分与分项对不上时不强行统一：提示词要求两者一致，但模型偶尔会写出
 * 「总分 80、四个维度加起来 60」。这里**以分项之和为准**——分项更细，
 * 而且用户看到的总分必须能对得上那四根条形，否则一眼就是假数据。
 */
export function normalizeEvaluation(raw: unknown): MockEvaluation | null {
  if (!raw || typeof raw !== 'object') return null
  const outer = raw as Record<string, unknown>
  const record = pickObject(outer, ['evaluation', 'result', 'data']) ?? outer

  const scoreValue = toNumber(pick(record, ['score', 'totalScore', 'total', 'overall', '总分']))
  const dimensions = normalizeDimensions(
    pick(record, ['dimensions', 'dimension', 'breakdown', '分项'])
  )
  const feedback = toText(pick(record, ['feedback', 'comment', 'review', '点评', '反馈']))
  const suggestedAnswer = toText(
    pick(record, [
      'suggestedAnswer',
      'suggested_answer',
      'modelAnswer',
      'referenceAnswer',
      '示范答案',
      '参考答案'
    ])
  )

  if (scoreValue === null && !feedback && !dimensions) return null

  const dimensionSum = dimensions
    ? MOCK_DIMENSIONS.reduce((acc, item) => acc + dimensions[item.key], 0)
    : null

  const score =
    dimensionSum !== null && dimensionSum > 0
      ? clamp(dimensionSum, 0, 100)
      : clamp(scoreValue ?? 0, 0, 100)

  return { score, dimensions, feedback, suggestedAnswer }
}

/* ============================== 题目 ============================== */

function extractArray(raw: unknown): unknown[] {
  if (Array.isArray(raw)) return raw
  if (!raw || typeof raw !== 'object') return []
  const record = raw as Record<string, unknown>
  for (const key of ['questions', 'items', 'list', 'data']) {
    const value = record[key]
    if (Array.isArray(value)) return value
  }
  // {"questions": {"1": "...", "2": "..."}} 这种也见过
  const nested = record.questions
  if (nested && typeof nested === 'object') return Object.values(nested as Record<string, unknown>)
  return []
}

/** 去掉「1. 」「- 」「• 」这类列表前缀 */
function stripListPrefix(text: string): string {
  return text.replace(/^\s*(?:\d+\s*[.、)）]|[-*•·])\s*/, '').trim()
}

/**
 * 两道题算「同一题」的阈值。
 *
 * 比 `utterances.ts` 里判定「面试官重复提问」的 0.75 高一点：
 * 那里宁可多判重复（重复提问只答增量，代价小），这里宁可少判重复——
 * 把两道角度不同但用词相近的题合并掉，用户就少练一题。
 * 0.85 刚好能合掉「请先做个自我介绍」/「先做个自我介绍」（实测 0.92），
 * 又不会把「讲讲你的项目」和「讲讲你的实习」（实测 0.60）误合并。
 */
const QUESTION_DEDUP_THRESHOLD = 0.85

/**
 * 把出题结果洗成题目列表：去前缀、去空、去重、截断到 count。
 *
 * 去重是必要的：模型被要求出 5 题时，经常给出「自我介绍」和
 * 「请先做个自我介绍」两条——用户连着答两遍同一题，体验极差。
 * 用整句相似度而不是「去标点后是否相等」：后者对多加一个「请」字
 * 就失效了，而那正是模型最常干的事。
 */
export function normalizeQuestions(raw: unknown, count: number): MockQuestion[] {
  const limit = Math.max(1, Math.round(count))
  const out: MockQuestion[] = []

  for (const item of extractArray(raw)) {
    let question = ''
    let category = ''

    if (typeof item === 'string') {
      question = item
    } else if (item && typeof item === 'object') {
      const record = item as Record<string, unknown>
      question = toText(pick(record, ['question', 'title', 'text', 'content', '问题']))
      category = toText(pick(record, ['category', 'type', 'tag', '分类']))
    }

    question = stripListPrefix(question)
    // 4 字以下的「问题」基本是模型没填，收进来只会让用户面对一个空框
    if (question.length < 4) continue
    if (out.some((kept) => questionSimilarity(kept.question, question) >= QUESTION_DEDUP_THRESHOLD)) {
      continue
    }

    out.push({ category: category || '面试题', question })
    if (out.length >= limit) break
  }

  return out
}

/* ============================== 总评 ============================== */

/**
 * 总评的分数与分项。没给总分就用逐题平均兜底——
 * 总评生成失败时界面仍要能显示一个数，不能整页空着。
 */
export function normalizeSummary(
  raw: unknown,
  fallbackScore = 0
): MockSummary | null {
  if (!raw || typeof raw !== 'object') return null
  const outer = raw as Record<string, unknown>
  const record = pickObject(outer, ['summary', 'result', 'data']) ?? outer

  const scoreValue = toNumber(
    pick(record, ['overallScore', 'overall_score', 'score', 'total', '总分'])
  )
  const summary = toText(pick(record, ['summary', 'comment', 'feedback', '总评', '评语']))
  const strengths = toList(pick(record, ['strengths', 'strength', 'pros', '优点', '强项']))
  const improvements = toList(
    pick(record, ['improvements', 'improvement', 'weaknesses', 'gaps', '待改进', '改进'])
  )

  if (scoreValue === null && !summary && strengths.length === 0 && improvements.length === 0) {
    return null
  }

  return {
    overallScore: clamp(scoreValue ?? fallbackScore, 0, 100),
    summary,
    strengths,
    improvements
  }
}

/** 总评里的条目：字符串 / 字符串数组 / [{point: "..."}] 都要收 */
function toList(value: unknown): string[] {
  if (typeof value === 'string') {
    return value
      .split(/\n+|(?<=[。；;])\s*/)
      .map((item) => stripListPrefix(item))
      .filter((item) => item.length >= 2)
  }
  if (!Array.isArray(value)) return []
  const out: string[] = []
  for (const item of value) {
    if (typeof item === 'string') {
      const text = stripListPrefix(item)
      if (text) out.push(text)
    } else if (item && typeof item === 'object') {
      const record = item as Record<string, unknown>
      const text = toText(pick(record, ['text', 'point', 'title', 'content', '内容']))
      if (text) out.push(text)
    }
  }
  return out
}

/* ============================== 展示与统计 ============================== */

export interface ScoreBand {
  label: string
  tone: 'success' | 'info' | 'warning' | 'danger'
}

/**
 * 分数档位。用五档而不是「好/不好」两档，是因为用户最需要知道的是
 * 「这个答案能不能直接用」——所以最高一档的标签直接写「可以直接念」。
 */
export function scoreBand(score: number): ScoreBand {
  const value = clamp(Number.isFinite(score) ? score : 0, 0, 100)
  if (value >= 90) return { label: '可以直接念', tone: 'success' }
  if (value >= 75) return { label: '内容够，表达可再紧', tone: 'info' }
  if (value >= 60) return { label: '缺关键信息', tone: 'warning' }
  if (value >= 40) return { label: '答得偏浅', tone: 'warning' }
  return { label: '基本没答到', tone: 'danger' }
}

/** 答题进度。「已作答」以答案非空为准，不看分数——分数可能还没回来 */
export function mockProgress(turns: Array<{ answer: string }>): {
  answered: number
  total: number
  done: boolean
} {
  const total = turns.length
  const answered = turns.filter((turn) => turn.answer.trim().length > 0).length
  return { answered, total, done: total > 0 && answered >= total }
}

/** 下一个待答的题号（0 基）。全部答完返回 -1 */
export function nextUnansweredIndex(turns: Array<{ answer: string }>): number {
  return turns.findIndex((turn) => !turn.answer.trim())
}

/**
 * 逐题平均分，只统计真正作答过的题。
 *
 * 不能把未作答的 0 分算进去：5 题答了 2 题、每题 80 分，
 * 按 5 题平均是 32 分，会给出一个「你很差」的错误结论。
 */
export function averageAnsweredScore(turns: Array<{ answer: string; score: number }>): number {
  const scored = turns.filter((turn) => turn.answer.trim().length > 0 && turn.score > 0)
  if (scored.length === 0) return 0
  const sum = scored.reduce((acc, turn) => acc + turn.score, 0)
  return clamp(sum / scored.length, 0, 100)
}
