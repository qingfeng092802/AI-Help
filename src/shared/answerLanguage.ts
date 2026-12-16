/**
 * 回答语言：跟随面试官 / 显式语言请求 / 会话内持久切换。
 *
 * 移植自上游 `InterviewPromptBuilder.cs`（v1.4.1 的 `035f527` + `c213eba`）。
 *
 * 三个场景：
 *   1. 面试官明确要求换语言（「用英文做个自我介绍」「Could you answer in English?」）
 *      → 本题按要求的语言作答；
 *   2. 「接下来用英文 / let's switch to English」这类**持久**请求
 *      → 本场后续一直用该语言，直到再次切换回去；
 *   3. 设置里选了「自动（跟随面试官）」→ 每题用**面试官这题所用**的语言作答，
 *      判不出时（"OK"/"Why?"）沿用上一题的语言。
 *
 * 截图文本永不改动语言状态（图片里的文字不是面试官在说话）。
 */

export type AnswerLanguageCode = 'zh-CN' | 'en-US'

/** 设置里「自动跟随面试官」的哨兵值（与具体语言值共存于 asrLanguage） */
export const AUTO_ANSWER_LANGUAGE = 'auto'

// --- 显式语言请求的正则族（逐条译自上游，注意 JS 的 lookahead 语义与 C# 一致） ---

const REQUEST_ENGLISH_ZH =
  /(用|拿|说|讲|换成|换到|切换到|切换成|切到|改用|改成|转成|转到)\s*(一下|一段)?\s*(英文|英语)(?!\S{0,4}过)|(英文|英语)\s*(的)?\s*(自我介绍|介绍|回答|作答|回复|来答|来说|来讲|描述|讲讲|说说|聊)/

const REQUEST_CHINESE_ZH =
  /(用|拿|说|讲|换成|换到|换回|切换到|切换成|切换回|切到|切回|改用|改成|改回|转成|转到|转回)\s*(一下|一段)?\s*(中文|汉语|普通话)(?!\S{0,4}过)|(中文|汉语|普通话)\s*(的)?\s*(自我介绍|介绍|回答|作答|回复|来答|来说|来讲|描述|讲讲|说说|聊)/

const REQUEST_ENGLISH_EN =
  /\b(in english|(switch|change|move|go)( back)? (over )?to english|use english|english,? please)\b/i

const REQUEST_CHINESE_EN =
  /\b(in (chinese|mandarin)|(switch|change|move|go)( back)? (over )?to (chinese|mandarin)|use (chinese|mandarin)|(chinese|mandarin),? please)\b/i

/** 出现这些词说明是「从此以后都用」，而不是只这一题 */
const PERSISTENT_SWITCH =
  /接下来|后面|之后|以后|从现在|从这里|剩下|全程|一直|都用|切换|换成|换到|换回|改用|切到|切回|from now on|for the rest|going forward|let'?s (switch|change|move|go|continue|keep)|\bswitch|\bcontinue in\b/i

const HAN_CHARACTER = /[\u3400-\u4DBF\u4E00-\u9FFF]/g
const LATIN_WORD = /[A-Za-z]+(?:'[A-Za-z]+)?/g

export interface AnswerLanguageRequest {
  languageCode: AnswerLanguageCode
  /** true = 「从此以后都用」，应写入会话状态 */
  persistent: boolean
}

/**
 * 检测题面里的显式语言请求。
 * 中英两类同时命中（或都没命中）→ null：说明题面没在要求换语言，
 * 比如「你用英文写过论文吗」这种只是在聊英文能力。
 */
export function detectRequestedAnswerLanguage(
  question: string | null | undefined
): AnswerLanguageRequest | null {
  const text = (question ?? '').trim()
  if (!text) return null
  const english = REQUEST_ENGLISH_ZH.test(text) || REQUEST_ENGLISH_EN.test(text)
  const chinese = REQUEST_CHINESE_ZH.test(text) || REQUEST_CHINESE_EN.test(text)
  if (english === chinese) return null
  return {
    languageCode: english ? 'en-US' : 'zh-CN',
    persistent: PERSISTENT_SWITCH.test(text)
  }
}

/**
 * 判断一段题面主要是什么语言。
 * 汉字 ≥2 且不少于英文词数 → 中文；英文词 ≥3 且多于汉字数 → 英文；否则 null（太短判不出）。
 */
export function detectSpokenLanguage(text: string | null | undefined): AnswerLanguageCode | null {
  const value = text ?? ''
  if (!value) return null
  const han = (value.match(HAN_CHARACTER) ?? []).length
  const words = (value.match(LATIN_WORD) ?? []).length
  if (han >= 2 && han >= words) return 'zh-CN'
  if (words >= 3 && words > han) return 'en-US'
  return null
}

/** 每个会话一份的语言状态（内存态，不落库） */
export interface AnswerLanguageState {
  /** 用户显式要求并持久生效的语言；null = 无覆盖 */
  sessionOverride: AnswerLanguageCode | null
  /** 上一题判出的面试官语言，用于短句兜底 */
  lastSpokenLanguage: AnswerLanguageCode | null
}

export function createAnswerLanguageState(): AnswerLanguageState {
  return { sessionOverride: null, lastSpokenLanguage: null }
}

export interface ResolvedAnswerLanguage {
  languageCode: AnswerLanguageCode
  /** 本题是面试官明确要求的语言 */
  explicitlyRequested: boolean
  /** 设置选了「自动跟随面试官」 */
  followsInterviewer: boolean
}

/**
 * 解析本题应当使用的回答语言。优先级：
 *   显式请求（本题）> 会话覆盖（粘住）> 基础语言（auto 时跟随面试官 / 否则取配置）。
 *
 * `updateState=false` 用于截图文本：可以按图里的语言作答，但绝不改动会话语言状态。
 */
export function resolveAnswerLanguage(
  configuredCode: string,
  question: string | null | undefined,
  state: AnswerLanguageState,
  fallbackCode: AnswerLanguageCode = 'zh-CN',
  updateState = true
): ResolvedAnswerLanguage {
  const followsInterviewer = configuredCode === AUTO_ANSWER_LANGUAGE
  let baseCode: AnswerLanguageCode = isAnswerLanguageCode(configuredCode) ? configuredCode : fallbackCode

  if (followsInterviewer) {
    const spoken = detectSpokenLanguage(question)
    baseCode = spoken ?? state.lastSpokenLanguage ?? fallbackCode
    if (spoken && updateState) state.lastSpokenLanguage = spoken
  }

  const request = detectRequestedAnswerLanguage(question)
  if (request) {
    if (request.persistent && updateState) {
      state.sessionOverride = request.languageCode === baseCode ? null : request.languageCode
    }
    return {
      languageCode: request.languageCode,
      explicitlyRequested: true,
      followsInterviewer
    }
  }

  if (state.sessionOverride) {
    return { languageCode: state.sessionOverride, explicitlyRequested: true, followsInterviewer }
  }

  return { languageCode: baseCode, explicitlyRequested: false, followsInterviewer }
}

export function isAnswerLanguageCode(value: string): value is AnswerLanguageCode {
  return value === 'zh-CN' || value === 'en-US'
}

export interface AnswerLanguageOptions {
  explicitlyRequested?: boolean
  followsInterviewer?: boolean
}

/**
 * 生成嵌进题面模板的「输出语言」指令行（各版本 prompt 共用）。
 * 未传 options 时行为与改造前完全一致（只是多了一句「例外」提示）。
 */
export function answerLanguageLine(
  answerLanguage: string,
  options?: AnswerLanguageOptions,
  fallbackZh = '必须用中文回答。',
  fallbackEn = 'Answer in English.'
): string {
  const zh = answerLanguage === 'zh-CN'
  if (options?.explicitlyRequested) {
    return zh
      ? '面试官明确要求用中文，必须用中文回答。'
      : 'The interviewer asked the candidate to answer in English. Use English for the entire answer.'
  }
  if (options?.followsInterviewer) {
    return zh
      ? '用面试官这题所用的语言回答（本题是中文），必须用中文回答。'
      : 'Answer in the language the interviewer is speaking, which is English for this question.'
  }
  return zh
    ? `${fallbackZh}若面试官明确要求用别的语言（例如「用英文做个自我介绍」），则改用该语言。`
    : `${fallbackEn} Only exception: if the interviewer explicitly asks the candidate to answer in another language (for example "用中文说一下"), answer in that language.`
}
