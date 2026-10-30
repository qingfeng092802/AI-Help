export type AnswerSegment = { text: string; kind: 'plain' | 'metric' | 'term' }

const METRIC =
  /^\d+(?:\.\d+)?\s*(?:%|ms|毫秒|秒|分钟|小时|天|万|亿|倍|GB|MB|KB|QPS|TPS|次|条|个|人|k|K|w|W)/
const TERM = /^[A-Za-z][A-Za-z0-9+#._/-]{1,}$/

/**
 * 把回答切成「首句 + 其余」。
 *
 * 首句单独高亮渲染，其余仍走 Markdown —— 不重解析整段，流式时不会闪烁。
 * 以代码围栏开头、或首句里出现围栏时放弃切分，避免把代码块劈开。
 */
export function splitFirstSentence(answer: string): { lead: string; rest: string } {
  const text = String(answer ?? '')
  if (!text.trim()) return { lead: '', rest: text }
  if (text.trimStart().startsWith('```')) return { lead: '', rest: text }

  const match = /[。！？!?]|\n/.exec(text)
  if (!match) return { lead: text.trim(), rest: '' }

  const end = match.index + match[0].length
  const lead = text.slice(0, end).trim()
  // 带 Markdown 标记（** / __ / 代码围栏）时不接管，整段交回 Markdown 渲染，避免露出字面量
  if (!lead || lead.includes('```') || lead.includes('**') || lead.includes('__')) {
    return { lead: '', rest: text }
  }
  return { lead, rest: text.slice(end).trimStart() }
}

/**
 * 首句内部做轻量分段：数字指标（带单位）与英文专有名词各成一段，
 * 其余字符按普通文本合并。最多高亮 maxPills 段，避免整句都是胶囊。
 */
export function segmentHighlight(text: string, maxPills = 10): AnswerSegment[] {
  const segments: AnswerSegment[] = []
  let pills = 0
  const push = (value: string, kind: AnswerSegment['kind']): void => {
    const last = segments[segments.length - 1]
    if (last && last.kind === 'plain' && kind === 'plain') last.text += value
    else segments.push({ text: value, kind })
  }

  const tokenizer = /(\d+(?:\.\d+)?\s*(?:%|ms|毫秒|秒|分钟|小时|天|万|亿|倍|GB|MB|KB|QPS|TPS|次|条|个|人|k|K|w|W)?)|([A-Za-z][A-Za-z0-9+#._/-]+)|([\s\S])/g
  let match: RegExpExecArray | null
  while ((match = tokenizer.exec(text))) {
    const [raw, numeric, latin] = match
    if (numeric && METRIC.test(numeric) && pills < maxPills) {
      push(numeric, 'metric')
      pills += 1
      continue
    }
    if (latin && TERM.test(latin) && pills < maxPills) {
      push(latin, 'term')
      pills += 1
      continue
    }
    push(raw, 'plain')
  }
  return segments
}
