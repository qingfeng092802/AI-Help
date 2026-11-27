/**
 * 选择题识别（R10 下半）。
 *
 * 面试里有两类选择题：八股单选（「下列说法正确的是：A… B…」）和算法题给
 * 若干候选思路。原实现把它们当普通问答题，模型会给一段「A 有道理，B 也行」
 * 的骑墙答案——面试官要的是**一个选项**。
 *
 * 这里特意**不新增题型**：题型是 `QuestionType` 联合类型，加一项要改
 * 所有 switch 与题型块、还有 KV 前缀的顺序约定，风险远大于收益。
 * 选择题是「问法修饰」而不是「回答结构」，按条件注入器处理，
 * 与 buildMultiPartDirective 同一层级。
 */

export interface ChoiceQuestion {
  isChoice: boolean
  /** A/B/C… 标签，按出现顺序去重 */
  labels: string[]
}

/** 选项标记：行首或空白/标点之后的 `A.` `A、` `A)` `A）` `A．` */
const OPTION_MARKER = /(?:^|[\s，,。；;：:（(？?！!])([A-H])\s*[.、．)）]/g
/** 只有出现这些问法，两个选项才算选择题（否则「A 和 B 的区别」会被误判） */
const CHOICE_HINTS = [
  '以下哪个',
  '下列哪个',
  '哪一项',
  '哪一个',
  '以下哪',
  '下列哪',
  '正确的是',
  '错误的是',
  '不属于',
  '最合适',
  '最恰当',
  '应该选'
]

export function detectChoiceQuestion(text: string): ChoiceQuestion {
  const labels: string[] = []
  for (const match of text.matchAll(OPTION_MARKER)) {
    const label = match[1]
    if (!labels.includes(label)) labels.push(label)
  }

  const hinted = CHOICE_HINTS.some((hint) => text.includes(hint))
  // 三个以上选项本身就是选择题；两个选项必须同时有明确问法，避免误伤「A 与 B 的区别」
  const isChoice = labels.length >= 3 || (labels.length === 2 && hinted)

  return { isChoice, labels: isChoice ? labels.sort() : [] }
}

/**
 * 注入到**用户消息**（动态段）的作答规则。
 *
 * 为什么放用户消息而不是 system prompt：与「多问必须分点」同一个理由——
 * 紧挨着题目的指令遵守率更高，而且不会动 KV 前缀（前缀一变，缓存全失效）。
 */
export function buildChoiceDirective(choice: ChoiceQuestion, answerLanguage = 'zh-CN'): string {
  if (!choice.isChoice) return ''
  const answerWord = answerLanguage === 'zh-CN' ? '答案' : 'Answer'
  return (
    `\n\nCHOICE QUESTION — this question gives ${choice.labels.length} options (${choice.labels.join(' / ')}).\n` +
    `- Line 1: one short sentence naming the decisive criterion — why the winning option wins. Do not restate the options.\n` +
    `- Line 2: exactly 「${answerWord}：X」 with a single label. Never answer with two labels, never write 「A 和 B 都…」, never hedge.\n` +
    `- If two options both look defensible, pick the one that matches what the interviewer actually asked, and state the trade-off in at most one short clause.\n` +
    `- Stop after the answer line plus at most one supporting sentence. Do not explain why each rejected option is wrong.`
  )
}