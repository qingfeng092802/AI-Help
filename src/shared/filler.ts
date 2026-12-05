/**
 * 语气词判定。
 *
 * 真实场次里「嗯」「对」「OK」这类应答声占了转写结果的相当一部分，每一条
 * 都会触发一整段回答 —— 用户看到的是提示板莫名其妙地自言自语。
 *
 * 判定放在**文本层**而不是电平层：电平在笔记本内置麦、外放、蓝牙下都会失灵，
 * 而「这句话除了语气词什么都没有」是设备无关的硬事实。
 *
 * 只认两种情况：
 *   1. 去掉空白与标点后，整串都由单字语气词构成（嗯嗯嗯、啊啊、呃…）；
 *   2. 整串正好等于一个中/英语气词（好的、行、ok、hmm…）。
 * 刻意不做「包含即命中」——「好的，那我先讲一下项目」是正常回答，不能丢。
 */

/** 单字语气词：整串只由这些字构成时视为纯语气 */
const FILLER_CHARS = new Set(['嗯', '哦', '噢', '啊', '呃', '额', '唔', '诶', '哎', '哈'])

/** 整串等于其中任意一个时视为纯语气（中英混排都覆盖） */
const FILLER_WORDS = new Set([
  '好',
  '好的',
  '对',
  '是',
  '行',
  'ok',
  'okay',
  'um',
  'uh',
  'hmm',
  'mm',
  'yeah',
  'yep',
  'en',
  'oh',
  'ah'
])

/**
 * 归一化：去掉空白、标点、符号，全角转半角，英文小写。
 *
 * `\p{P}` 覆盖中英文标点，`\p{S}` 覆盖 emoji / 数学符号 —— 用户经常在
 * 「嗯」后面跟一个句号或表情，那些不该影响判定。
 */
function normalize(text: string): string {
  return text
    .normalize('NFKC')
    .replace(/[\s\p{P}\p{S}]/gu, '')
    .toLowerCase()
}

/**
 * 这句话是不是只有语气词。
 *
 * 空串返回 false：空文本由上游的 `classifyUtterance` 负责拦，这里不抢它的活。
 */
export function isFillerOnly(text: string): boolean {
  const normalized = normalize(text)
  if (!normalized) return false

  let allSingleCharFillers = true
  for (const char of normalized) {
    if (!FILLER_CHARS.has(char)) {
      allSingleCharFillers = false
      break
    }
  }
  if (allSingleCharFillers) return true

  return FILLER_WORDS.has(normalized)
}