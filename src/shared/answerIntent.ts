/**
 * 自答内容过滤：判断一条转写「更像面试官在提问」还是「更像候选人自己在答」。
 *
 * 移植自原版 `Windows platform/src/InterviewAssistant.App/Services/UtteranceIntentClassifier.cs`
 * （以及 macOS 侧同名 Swift 类型）。它解决的问题是：
 *
 * 说话人声纹/双路电平**一定会漏**——笔记本内置麦、会议室外放、蓝牙耳机下，
 * 候选人自己说的话有时会被判成 interview / unknown，于是「我正在回答」
 * 被当成「面试官提出了新问题」，系统再答一遍，把用户的思路顶走。
 * 原版的做法是：声纹之外再叠一层**纯本地的字面证据**——
 * 第一人称叙述、讲故事连接词、复述屏幕上的建议，都是「这是答案」的证据；
 * 而疑问词、请求句式、「你/您」是「这是问题」的证据。两边打分取差值。
 *
 * 移植时保留了原版的关键取舍：**单边过滤**。只有答案证据明显压过问题证据时才丢，
 * 中性片段（「你上一个项目」）一律放过——因为那可能是被 ASR 切成两半的同一个问题，
 * 丢了就再也拼不回来。宁可多答一次，不可漏答一题。
 *
 * 与 `speakerVerifier.ts` 的关系：那个文件判「谁在说」（能量 + 声纹 + 回声），
 * 本文件判「说的是什么」。两者是**并联**的独立证据，任一判成 candidate 就直接丢。
 */

/** 过滤档位。数值越大越敢丢，原版四档口径照搬。 */
export type AnswerFilterLevel = 'off' | 'relaxed' | 'standard' | 'strict'

export const ANSWER_FILTER_LEVELS: readonly AnswerFilterLevel[] = [
  'off',
  'relaxed',
  'standard',
  'strict'
]

/**
 * 生产默认档位。
 *
 * 取 `standard` 而不是原版的强制 `strict`：本项目的转写来源里，
 * 面试官提问经常不带问号（「讲讲你对微服务的理解」），strict 的 1.0 门槛更易误伤。
 * `standard` 下「我负责…」这类明确第一人称仍然稳定丢弃，
 * 而「我们这边主要是做电商的，你有相关经验吗」问题证据足够高，能保住。
 */
export const DEFAULT_ANSWER_FILTER_LEVEL: AnswerFilterLevel = 'standard'

/**
 * 丢掉一条转写所需的**最小差值**（答案分 − 问题分）。
 * off → null 表示永不丢。数值原版逐字照搬。
 */
export function dropMarginFor(level: AnswerFilterLevel): number | null {
  switch (normalizeLevel(level)) {
    case 'off':
      return null
    case 'relaxed':
      return 3.0
    case 'strict':
      return 1.0
    default:
      return 2.0
  }
}

export function normalizeLevel(value: unknown): AnswerFilterLevel {
  const lower = String(value ?? '').toLowerCase()
  return (ANSWER_FILTER_LEVELS as readonly string[]).includes(lower)
    ? (lower as AnswerFilterLevel)
    : DEFAULT_ANSWER_FILTER_LEVEL
}

/**
 * 声纹已经判成「面试官」时，内容证据要多高才敢推翻它。
 *
 * 原版 `InterviewerLabelBonus = 1.5`。含义：声纹是比字面证据更强的信号，
 * 要让内容层否掉它，得拿出更硬的答案特征（比如整句照抄了屏幕上的建议）。
 */
export const INTERVIEWER_LABEL_BONUS = 1.5

export interface AnswerIntentAssessment {
  /** 问题证据 0..~12 */
  questionScore: number
  /** 答案证据 0..~12 */
  answerScore: number
  /** answerScore − questionScore，越大越像候选人在自答 */
  margin: number
}

/** 说话人标签；与本项目 `speakerVerifier.SpeakerVerdict` 同义 */
export type SpeakerLabel = 'candidate' | 'interviewer' | 'unknown'

export interface AnswerIntentInput {
  text: string
  /** 上一轮我们给出的答案（屏幕上的建议）；用于判「候选人正在念我们的答案」 */
  currentAnswer?: string
  speaker?: SpeakerLabel
  level?: AnswerFilterLevel
}

export interface AnswerIntentDecision {
  drop: boolean
  assessment: AnswerIntentAssessment
  /** 实际使用的差值门槛（已含声纹加成）；null 表示本档不丢 */
  margin: number | null
}

/**
 * 唯一入口：这条转写是否应当作为「候选人自答」丢弃。
 *
 * 与原版一致的两条短路：
 *  - 声纹已经判成 candidate → 想丢就丢，不需要内容证据（调用方另有处置）；
 *    这里返回 false，把决定权留给声纹那一路，避免两处重复丢。
 *  - 档位为 off / 无门槛 → 永不丢。
 */
export function shouldDropAsAnswer(input: AnswerIntentInput): AnswerIntentDecision {
  const level = normalizeLevel(input.level ?? DEFAULT_ANSWER_FILTER_LEVEL)
  const assessment = assessAnswerIntent(input.text, input.currentAnswer ?? '')
  let margin = dropMarginFor(level)

  // 声纹说是面试官：内容层需要更强的证据才敢否掉它
  if (margin !== null && (input.speaker ?? 'unknown') === 'interviewer') {
    margin += INTERVIEWER_LABEL_BONUS
  }
  const usable = (input.speaker ?? 'unknown') === 'candidate' ? null : margin
  return { drop: usable !== null && assessment.margin >= usable, assessment, margin: usable }
}

/**
 * 打分本体。纯函数，无 IO，无分词依赖 —— 面试现场这条路径在 ASR 定稿回调里，
 * 每句话都过一次，必须零延迟（实测 < 0.1ms）。
 */
export function assessAnswerIntent(text: string, currentAnswer = ''): AnswerIntentAssessment {
  const clean = String(text ?? '').trim()
  if (!clean) return { questionScore: 0, answerScore: 0, margin: 0 }

  const lower = clean.toLowerCase()
  const words = splitWords(lower)
  const wordSet = new Set(words)
  const core = lower.replace(/[\s\p{P}\p{S}]/gu, '')
  const opening = stripChineseFillers(core)
  const englishOpening = skipEnglishFillers(words)

  let questionScore = 0
  if (/[?？]$/.test(clean)) questionScore += 3
  if (core.length > 0 && '吗呢么'.includes(core[core.length - 1])) questionScore += 2
  questionScore += Math.min(countAny(CHINESE_INTERROGATIVES, lower) * 1.5, 3)
  questionScore += Math.min(countAny(CHINESE_PROMPTS, lower) * 1.5, 3)
  if (lower.includes('你') || lower.includes('您')) questionScore += 1
  if (englishOpening.length > 0 && ENGLISH_QUESTION_OPENERS.has(englishOpening[0])) {
    questionScore += 2
  }
  questionScore += Math.min(countAny(ENGLISH_PROMPT_PHRASES, lower) * 1.5, 3)
  if (wordSet.has('you') || wordSet.has('your') || wordSet.has('yourself')) questionScore += 1

  let answerScore = 0
  if (opening.startsWith('我')) answerScore += 2
  if (englishOpening.length > 0 && ENGLISH_FIRST_PERSON.has(englishOpening[0])) answerScore += 2
  const firstPersonCount =
    countChar(lower, '我') + words.filter((word) => ENGLISH_FIRST_PERSON.has(word)).length
  if (firstPersonCount >= 2) answerScore += 1
  answerScore += Math.min(countAny(CHINESE_NARRATIVE, lower) * 0.75, 3)
  answerScore += Math.min(countAny(ENGLISH_NARRATIVE, ` ${words.join(' ')} `) * 0.75, 3)
  if (ANSWER_OPENERS.some((opener) => core.startsWith(opener) || opening.startsWith(opener))) {
    answerScore += 2
  }

  const overlap = answerOverlap(clean, currentAnswer)
  if (overlap >= 0.2) answerScore += overlap * 4

  /**
   * 长句且没有疑问特征 → 加一点答案分。
   * 真实面试里没人用 40 个字提一个不带问号的短问句；
   * 但这一项权重只有 1，单独不足以越过 standard 的 2.0 门槛。
   */
  const isLong = core.length > 40 || words.length > 25
  if (isLong && questionScore < 1.5) answerScore += 1

  return { questionScore, answerScore, margin: answerScore - questionScore }
}

/**
 * 一条转写的词元有多少比例出现在「参考答案」里。
 *
 * 中文按**字符二元组**、英文按整词（与原版一致）：不做分词，不引字典。
 * 分母取两边较短者 —— 候选人念答案时通常只念一部分，
 * 用长答案做分母会把分数稀释到永远够不到阈值。
 */
export function answerOverlap(transcript: string, answer: string): number {
  const left = tokens(transcript)
  const right = tokens(answer)
  if (left.size === 0 || right.size === 0) return 0
  let shared = 0
  for (const token of left) if (right.has(token)) shared += 1
  return shared / Math.min(left.size, right.size)
}

/* ------------------------------ 词表 ------------------------------ */

const CHINESE_INTERROGATIVES = [
  '什么',
  '为什么',
  '为啥',
  '怎么',
  '怎样',
  '如何',
  '哪个',
  '哪些',
  '哪里',
  '哪儿',
  '多少',
  '多久',
  '几个',
  '是否',
  '是不是',
  '有没有',
  '能不能',
  '会不会',
  '可不可以',
  '要不要',
  '请问'
]

const CHINESE_PROMPTS = [
  '介绍一下',
  '介绍下',
  '说说',
  '说一下',
  '讲讲',
  '讲一下',
  '谈谈',
  '聊聊',
  '描述一下',
  '举个例子',
  '举例',
  '解释一下',
  '分享一下',
  '展开讲',
  '具体说',
  '问一下',
  '问你'
]

const CHINESE_NARRATIVE = [
  '然后',
  '当时',
  '所以',
  '因为',
  '首先',
  '其次',
  '最后',
  '主要是',
  '负责',
  '实现了',
  '完成了',
  '带领',
  '团队',
  '上线',
  '优化了',
  '提升了',
  '降低了',
  '项目中',
  '那时候',
  '基本上',
  '其实',
  '用了',
  '做了',
  '采用',
  '我觉得',
  '我认为',
  '我的经验'
]

const ANSWER_OPENERS = [
  '这个问题',
  '这是一个好问题',
  '好问题',
  '我来回答',
  '我先说',
  '我先简单',
  '我简单介绍',
  'goodquestion',
  'thatsagoodquestion',
  'thatsagreatquestion'
]

const CHINESE_FILLERS = [
  '嗯',
  '呃',
  '额',
  '啊',
  '那个',
  '就是',
  '对',
  '好的',
  '好',
  '是的',
  'ok',
  '然后',
  '所以',
  '其实',
  '当时',
  '那'
]

const ENGLISH_QUESTION_OPENERS = new Set([
  'what',
  "what's",
  'why',
  'how',
  'when',
  'where',
  'which',
  'who',
  'whose',
  'can',
  'could',
  'would',
  'will',
  'do',
  'does',
  'did',
  'are',
  'is',
  'have',
  'has',
  'should'
])

const ENGLISH_PROMPT_PHRASES = [
  'tell me',
  'walk me through',
  'describe',
  'explain',
  'give me an example',
  'talk about',
  'share an example',
  'how would you',
  'what would you',
  'can you',
  'could you'
]

const ENGLISH_FIRST_PERSON = new Set([
  'i',
  "i'm",
  "i've",
  "i'd",
  'my',
  'we',
  "we're",
  "we've",
  'our'
])

const ENGLISH_NARRATIVE = [
  ' so ',
  ' then ',
  ' because ',
  ' basically ',
  ' actually ',
  ' i was responsible ',
  ' we built ',
  ' i built ',
  ' i led ',
  ' i implemented ',
  ' we implemented ',
  ' in my previous ',
  ' at my last ',
  ' my role ',
  ' the result ',
  ' we reduced ',
  ' we improved ',
  ' i think '
]

const ENGLISH_FILLERS = new Set([
  'um',
  'uh',
  'er',
  'well',
  'yeah',
  'yes',
  'ok',
  'okay',
  'sure',
  'right',
  'so'
])

/* ------------------------------ 工具 ------------------------------ */

function countAny(needles: readonly string[], haystack: string): number {
  let count = 0
  for (const needle of needles) if (haystack.includes(needle)) count += 1
  return count
}

function countChar(text: string, ch: string): number {
  let count = 0
  for (const c of text) if (c === ch) count += 1
  return count
}

function splitWords(text: string): string[] {
  return text.match(/[\p{L}\p{N}']+/gu) ?? []
}

/** 反复剥掉开头的语气词，直到剥不动（原版 while + 全表遍历） */
function stripChineseFillers(text: string): string {
  let result = text
  let changed = true
  while (changed) {
    changed = false
    for (const filler of CHINESE_FILLERS) {
      if (!result.startsWith(filler)) continue
      result = result.slice(filler.length)
      changed = true
    }
  }
  return result
}

function skipEnglishFillers(words: readonly string[]): string[] {
  let index = 0
  while (index < words.length && ENGLISH_FILLERS.has(words[index])) index += 1
  return words.slice(index)
}

/**
 * 词元集合：含 CJK 时用字符二元组，否则用英文整词（与原版 `Tokens` 一致）。
 * 只含一个汉字时退化成单字集合，避免空集。
 */
function tokens(text: string): Set<string> {
  const normalized = String(text ?? '').trim().toLowerCase()
  if (!normalized) return new Set()
  const hasCjk = /[\u3400-\u4dbf\u4e00-\u9fff]/.test(normalized)
  if (!hasCjk) {
    return new Set(splitWords(normalized).filter((word) => word !== "'"))
  }
  const chars = Array.from(normalized.replace(/[\s\p{P}\p{S}]/gu, ''))
  if (chars.length < 2) return new Set(chars)
  const grams = new Set<string>()
  for (let i = 0; i < chars.length - 1; i += 1) grams.add(chars[i] + chars[i + 1])
  return grams
}
