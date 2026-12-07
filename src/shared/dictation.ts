/**
 * 语音口述拼接。
 *
 * 模拟面试的「语音作答」不是一次性转录：ASR 每定稿一句就回调一次，
 * 中文句子之间不该有空格，英文单词之间必须有 —— 直接 `+=` 会得到
 * 「我负责the backend 的接口」这种既不是中文也不是英文的东西。
 *
 * 另外两个真实问题：
 *   - 说话人重复半句（ASR 断句抖动）会把同一句追加两遍；
 *   - 一场面试说上十分钟，草稿会无限长，最后提交时撑爆输入框。
 */

/** 口述草稿的字符上限：超过就丢最早的部分，保留最近说的话 */
export const MAX_DICTATION_CHARS = 4000

/**
 * 需不需要在两个片段之间补空格。
 *
 * 中英混排的真实观感：中文之间绝不能有空格（"我 负 责"是错的），
 * 但只要**某一边是英文/数字**，就得隔开 —— 否则会出现
 * "我负责the backend 的接口" 这种既不是中文也不是英文的东西。
 *
 * 标点两侧一律不加：句号、逗号后面补个空格是最典型的机器味。
 */
function needsSpace(prevChar: string, nextChar: string): boolean {
  if (!prevChar || !nextChar) return false
  const wordChar = /[A-Za-z0-9\u4e00-\u9fff]/
  if (!wordChar.test(prevChar) || !wordChar.test(nextChar)) return false
  const asciiWord = /[A-Za-z0-9]/
  return asciiWord.test(prevChar) || asciiWord.test(nextChar)
}

/**
 * 把新定稿的一句接到草稿末尾。
 *
 * @param existing 当前草稿
 * @param incoming 刚定稿的一句
 * @returns 拼接后的草稿（永远不超过 `MAX_DICTATION_CHARS`）
 */
export function appendDictation(existing: string, incoming: string): string {
  const base = String(existing ?? '')
  const text = String(incoming ?? '').trim()
  if (!text) return base
  if (!base) return text.slice(-MAX_DICTATION_CHARS)

  // 断句抖动：这一句已经完整体现在草稿尾部，不再重复追加
  if (base.trimEnd().endsWith(text)) return base

  const tail = base.slice(-1)
  const head = text.slice(0, 1)
  // 中文标点 / 引号后不需要空格；中英混排的英文单词之间要
  const separator = needsSpace(tail, head) ? ' ' : ''
  const next = `${base}${separator}${text}`
  return next.length > MAX_DICTATION_CHARS ? next.slice(-MAX_DICTATION_CHARS) : next
}

/**
 * 草稿当前是否已经「有话可说」。
 *
 * 只用来决定麦克风按钮旁的提示，不用来判断能否提交 ——
 * 提交门槛由原来的字数逻辑管，这里再判一次会出现两套口径。
 */
export function hasDictationContent(draft: string): boolean {
  return String(draft ?? '').replace(/\s/g, '').length >= 8
}