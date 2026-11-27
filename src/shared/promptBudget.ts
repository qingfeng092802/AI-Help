/**
 * 提示词 token 口径（R5）。
 *
 * 为什么不用 tokenizer：真正的 tokenizer 要么带 200MB 词表，要么得为三家服务商
 * 各跑一遍；而这里要回答的问题只有一个 ——「这份提示词会不会把预算吃穿」。
 * 用字符分类折算（中文 ≈0.6 token/字，其它 ≈0.3 token/字符）就足够判断量级，
 * 与 `_qa/token-estimate.ts` 里一直在用的口径保持一致，避免两套数字打架。
 *
 * 真正的字符上限仍然由 `prompts.ts` 的 `PROMPT_CHAR_BUDGET` 执行；
 * 本文件只提供「换算 + 测量 + 超限判断」，不改任何提示词内容。
 */

/** 单个 CJK 字符的 token 估算（DeepSeek / Qwen 一族实测中位） */
export const CJK_TOKENS_PER_CHAR = 0.6
/** 非 CJK 字符的 token 估算（英文按 ~3.3 字符/token） */
export const ASCII_TOKENS_PER_CHAR = 0.3

/**
 * 提示词 token 的**警戒线**。
 *
 * 实测（`_qa/prompt-budget-poc.ts`）：静态骨架约 5.9k token，
 * 20 条 ×1500 字的知识库再吃掉 18.2k，整份 ≈24.2k token。
 * 警戒线放在 16k：越过它说明知识库段已经在主导输入成本，
 * 需要在检索侧做取舍（这正是 R6 的动机），而不是继续靠字符预算兜底。
 */
export const PROMPT_TOKEN_WARN = 16_000

export interface PromptMeasure {
  chars: number
  cjkChars: number
  otherChars: number
  tokens: number
  overWarn: boolean
}

function isCjk(codePoint: number): boolean {
  return (
    (codePoint >= 0x2e80 && codePoint <= 0x9fff) || // CJK 部首 / 扩展 A / 基本区
    (codePoint >= 0x3040 && codePoint <= 0x30ff) || // 日文假名
    (codePoint >= 0xac00 && codePoint <= 0xd7af) || // 韩文
    (codePoint >= 0xf900 && codePoint <= 0xfaff) || // 兼容表意
    (codePoint >= 0xff00 && codePoint <= 0xff60) // 全角标点
  )
}

/**
 * 估算 token。用码点而不是 `length` 计数，代理对（emoji / 生僻字）
 * 不会被算成两个字符。
 */
export function estimatePromptTokens(text: string): number {
  return measurePrompt(text).tokens
}

export function measurePrompt(text: string, warn = PROMPT_TOKEN_WARN): PromptMeasure {
  let cjkChars = 0
  let chars = 0
  for (const ch of text) {
    chars += 1
    if (isCjk(ch.codePointAt(0) ?? 0)) cjkChars += 1
  }
  const otherChars = chars - cjkChars
  const tokens = Math.round(cjkChars * CJK_TOKENS_PER_CHAR + otherChars * ASCII_TOKENS_PER_CHAR)
  return { chars, cjkChars, otherChars, tokens, overWarn: tokens > warn }
}