/**
 * 电报体大字报：把一段连续口语切成「一眼一条」的短卡片。
 *
 * 为什么需要这一层（2026-11-11 复盘）：
 * 提示板原来是「首句放大 + 其余整段 Markdown」。真实场次里边答边瞄屏幕时，
 * 一整段 300 字的回答在 360px 宽的悬浮窗里是一堵墙 —— 眼睛找不到落点，
 * 只能低头一行行读，读第三行时面试官已经在追问了。
 *
 * 改成电报体的目标不是「好看」，而是**3 秒扫视**：
 *   · 每张卡 ≤ 25 字，一眼一条，条与条之间有留白；
 *   · 行高 1.5，汉字在深色半透明底上不粘成一片；
 *   · 卡片顺序与原文一致，念的时候按卡片顺序念就是一整段。
 *
 * 三个必须守住的稳定性约束：
 *  1. **随流式增长只增不改**：切分是「从开头贪婪累积」，新字只会让最后一张卡
 *     变长或新增卡片，已显示的卡片不会跳字；
 *  2. **代码块不切**：答案里出现 ``` 就整段交回 Markdown 渲染，否则代码会被
 *     切成一行行碎片，反而没法看；
 *  3. **纯函数、无 DOM**：主进程、Vitest、渲染进程都能直接调。
 */

/** 单张卡片的字数上限。「电报体」的硬指标，改它等于改产品形态，别随手调。 */
export const TELEGRAM_CARD_MAX_CHARS = 25

const FENCE = /```/

/** 答案里有没有代码块（有就不做电报体，交回 Markdown） */
export function hasCodeFence(text: string): boolean {
  return FENCE.test(String(text ?? ''))
}

/** 行首的列表编号 / 项目符号：`1.` `1、` `1)` `-` `*` `•` `（1）` `(1)` */
const LIST_PREFIX = /^\s*(?:\d+\s*[.、)]|[-*•·]|（\d+）|\(\d+\))\s*/

/** 句末：一张卡尽量落在一句的结尾，念的时候有停顿 */
const SENTENCE_END = /[。！？；!?;]/

/** 句内可断开处：逗号、顿号、冒号、破折号、波浪号 */
const SOFT_BREAK = /[，,、：:—～~]/

/**
 * 去掉行内 Markdown 标记。
 *
 * 电报体是「一行一句」的纯文本形态，`**加粗**` 留在卡片里只会露出星号；
 * 而卡片之间的留白本身已经提供了原来的强调作用，所以直接剥掉标记保留文字。
 */
export function stripInlineMarkup(value: string): string {
  return String(value ?? '')
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/__(.+?)__/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/^#{1,6}\s*/, '')
    .replace(LIST_PREFIX, '')
    // 剥标记后会留下「要注意 边界条件」这种夹在汉字之间的空格，中文里是纯噪音
    .replace(/([\u4e00-\u9fa5])\s+(?=[\u4e00-\u9fa5])/g, '$1')
    .trim()
}

/** 按句末标点切句，标点留在句尾 */
function splitSentences(line: string): string[] {
  const out: string[] = []
  let buffer = ''
  for (const char of line) {
    buffer += char
    if (SENTENCE_END.test(char)) {
      const sentence = buffer.trim()
      if (sentence) out.push(sentence)
      buffer = ''
    }
  }
  const tail = buffer.trim()
  if (tail) out.push(tail)
  return out
}

/** 在句内标点处切段，标点留在段尾 */
function splitSoftBreaks(text: string): string[] {
  const out: string[] = []
  let buffer = ''
  for (const char of text) {
    buffer += char
    if (SOFT_BREAK.test(char)) {
      const piece = buffer.trim()
      if (piece) out.push(piece)
      buffer = ''
    }
  }
  const tail = buffer.trim()
  if (tail) out.push(tail)
  return out
}

/**
 * 硬切时允许留下的最短尾巴。
 *
 * 「我把两千行流式日志的滚动帧率从 18fps 提到了58fps，」按 25 字硬切会得到
 * `…提到了` + `58fps，` 两张卡，后一张只有 6 个字 —— 一屏看到一堆这种碎片，
 * 比原来的一整段更难读。尾巴短于这个值就把切点挪到中间均分。
 */
const HARD_WRAP_MIN_TAIL = 10

/** 英文单词 / 数字串的组成字符：不从这中间切（18fps 不能被切成 18f + ps） */
const TOKEN_CHAR = /[A-Za-z0-9.]/

function isInsideToken(text: string, index: number): boolean {
  if (index <= 0 || index >= text.length) return false
  return TOKEN_CHAR.test(text[index - 1]) && TOKEN_CHAR.test(text[index])
}

/**
 * 把切点往前挪到最近的词边界。
 *
 * 但不能无限往前退：整段都是英文/数字（base64、压缩代码）时每个位置都在
 * 词中间，退到只剩一个字会切出一屏单字母卡片。所以设一个下限，退到那里
 * 就认了——长到没法断的串本来就得硬切。
 */
function adjustCut(text: string, cut: number): number {
  const floor = Math.max(2, Math.floor(cut * 0.6))
  let at = cut
  while (at > floor && isInsideToken(text, at)) at -= 1
  return at
}

/** 在 target 附近找最近的空格（中英混排句子的天然断点） */
function nearestSpace(text: string, target: number, lo: number, hi: number): number {
  for (let delta = 0; delta <= hi - lo; delta += 1) {
    const after = target + delta
    if (after <= hi && /\s/.test(text[after] ?? '')) return after
    const before = target - delta
    if (before >= lo && /\s/.test(text[before] ?? '')) return before
  }
  return -1
}

/**
 * 选一个硬切点。
 *
 * 三种情况按顺序判：
 *   1. 尾巴太短（`…提到了` + `58fps，` 这种 6 字孤卡）→ 均分，优先落在空格上；
 *   2. 有合适的空格 → 在那里断（`另外用 ResizeObserver` + `处理了…`）；
 *   3. 都没有 → 硬切，但不切断英文单词。
 */
function pickCut(text: string, limit: number): number {
  const floor = Math.max(1, Math.floor(limit * 0.5))
  const remaining = text.length - limit

  if (remaining > 0 && remaining < HARD_WRAP_MIN_TAIL) {
    const mid = Math.ceil(text.length / 2)
    const space = nearestSpace(text, mid, floor, text.length - 2)
    return space > 0 ? space : adjustCut(text, mid)
  }

  for (let i = Math.min(limit, text.length - 1); i >= floor; i -= 1) {
    if (!/\s/.test(text[i] ?? '')) continue
    if (text.length - i < HARD_WRAP_MIN_TAIL) continue
    return i
  }
  return adjustCut(text, limit)
}

/** 实在没有标点可断时的硬切；不把结尾标点推到下一张卡开头 */
function hardWrap(text: string, limit: number): string[] {
  const pieces: string[] = []
  let rest = text.trim()
  while (rest.length > limit) {
    let cut = pickCut(rest, limit)
    if (cut <= 0 || cut >= rest.length) cut = limit
    pieces.push(rest.slice(0, cut).trim())
    rest = rest.slice(cut).replace(/^[，,、：:。！？；!?;\s]+/, '')
  }
  if (rest.trim()) pieces.push(rest.trim())
  return pieces.filter(Boolean)
}

/** 一句 → 若干 ≤ limit 的卡片：优先在逗号处断开，其次硬切 */
function chunkSentence(sentence: string, limit: number): string[] {
  const text = sentence.trim()
  if (!text) return []
  if (text.length <= limit) return [text]

  const cards: string[] = []
  let current = ''
  for (const piece of splitSoftBreaks(text)) {
    if (!current) {
      current = piece
      continue
    }
    if ((current + piece).length <= limit) {
      current += piece
      continue
    }
    cards.push(current.trim())
    current = piece
  }
  if (current.trim()) cards.push(current.trim())

  return cards.flatMap((card) => (card.length > limit ? hardWrap(card, limit) : [card])).filter(Boolean)
}

/**
 * 主入口：把整段回答切成电报体卡片。
 *
 * 空行、纯标记行会被丢掉；返回空数组表示「这段没东西可显示」，
 * 调用方应回退到原渲染而不是渲染一片空白。
 */
export function splitTelegramCards(
  text: string,
  maxChars: number = TELEGRAM_CARD_MAX_CHARS
): string[] {
  const raw = String(text ?? '')
  if (!raw.trim()) return []
  const limit = Math.max(8, Math.floor(maxChars))

  const cards: string[] = []
  for (const line of raw.split(/\r?\n/)) {
    const cleaned = stripInlineMarkup(line)
    if (!cleaned) continue
    for (const sentence of splitSentences(cleaned)) {
      for (const chunk of chunkSentence(sentence, limit)) {
        if (chunk) cards.push(chunk)
      }
    }
  }
  return cards
}
