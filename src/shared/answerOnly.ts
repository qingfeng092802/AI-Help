/**
 * answer-only（仅答案）模式：提示词块 + 渲染层剥离。
 *
 * 为什么要有这一层：
 * - 提示板是「面试时一眼能念」的提词器，不是教学页。默认提示词要求
 *   「先解析机制」，模型会写「解析：… / 思路：…」这类给自己看的元说明，
 *   真正要念的答案反而被推到第二屏。
 * - 只改提示词不够：模型偶尔仍会带斜体解释段，渲染层再剥一次做兜底。
 *
 * 边界：题目本身要求「解释机制 / 讲原理」时，机制是答案主体，不能整段删。
 * 所以提示词只禁「元说明」与「教学式展开」，渲染层只剥星号斜体段。
 */

/** 追加到 system prompt 末尾的模式块（仅 answer-only 开启时） */
export const ANSWER_ONLY_PROMPT_BLOCK = `# 作答模式：answer-only（仅答案）

本轮处于「仅答案」模式。用户要的是**能直接念出口的答案**，不是教学稿。

- 直接给结论与可照做的做法；不要写「解析：」「思路：」「为什么：」这类元说明。
- 不要展开「首先…其次…最后…」的教学式铺陈；步骤本身就是答案时，按步骤给。
- 题目本身要求解释机制（concept / 原理题）时，机制用一句话给结论，不展开讲课。
- 不要用星号斜体写补充解释；补充信息只能进正文。`

/** 把模式块挂到 system prompt 末尾；关闭时原样返回（不破坏 KV 前缀） */
export function withAnswerOnlyMode(systemPrompt: string, enabled: boolean): string {
  if (!enabled) return systemPrompt
  return `${systemPrompt}\n\n${ANSWER_ONLY_PROMPT_BLOCK}`
}

/**
 * 截图问答（OCR 题）专用 answer-only 规则。
 *
 * 与口播用的 `ANSWER_ONLY_PROMPT_BLOCK` 分开：截图链路原来挂的是
 * `buildStructuredTechnicalSystemPrompt`，它的 STRICT RULES 强制要
 * 「思路 / 步骤 / 代码 / 复杂度」四个小标题 —— 正是把「仅答案」冲掉的原因。
 * 所以截图场景单独给一份只讲「怎么给答案」的硬规则。
 *
 * 刻意**不写** `<analysis>` 隐藏推理块：本地没有任何剥隐藏块的实现，
 * 照抄上游会让 `<analysis>…</analysis>` 直接显示在提示板上。
 */
export const ANSWER_ONLY_SHOT_RULES = `ANSWER-ONLY MODE (the user turned explanations off; this overrides every other format instruction):
- Output only the final answer. Never write "答案：", "Answer:" or any other label.
- No explanation, analysis, reasoning, steps, approach, complexity, notes or summary, and no "解析 / Explanation" section.
- Multiple choice with visible option labels: output only the exact label of the correct option, such as A. If the options carry no labels, output the option text as written. For several correct options, list every label on one line.
- Coding or algorithm problem: output only one fenced code block with complete runnable code, no text before or after it.
- Fill-in, calculation, true/false or short-answer question: output only the result in one short line, without a label.
- Spoken interview question: answer in at most two natural sentences.`

/**
 * 渲染层兜底（截图 / 口播通用）：剥掉从行首开始的「解析：/ 分析：/ Explanation:」段。
 *
 * 只在**行首**且带冒号时剥，命中位置必须大于 0（前面得已有正文）——
 * 这样「解析几何」「解析器」这类正文永远不受影响；
 * 代码围栏里的内容原样保留（代码里的 `# Reason:` 不是解释段）。
 */
export function stripAnswerOnlySection(text: string): string {
  if (!text) return ''
  if (text.includes('```')) return text
  const re =
    /(?:^|\n)[ \t>*#_-]*(?:解析|分析|理由|原因|说明|解释|explanation|reasoning|reason|rationale|why)[ \t*_]*[:：]/i
  const match = re.exec(text)
  if (!match || match.index === 0) return text
  // match.index 指向行首（含换行）——保留它前面的内容
  return text.slice(0, match.index).trim()
}

/**
 * 渲染层兜底：answer-only 下选择题只要「A」这样的标签。
 *
 * 剥掉行首的 `答案：/ Answer:` 前缀；若剩下的是 `A. 快速排序` / `A、xxx`
 * 这种「标签 + 说明」，只留大写标签。与 `stripAnswerOnlySection` 一起
 * 组成显示前的三步净化。
 */
export function stripAnswerOnlyLabel(text: string): string {
  if (!text) return ''
  let out = text.replace(/^(?:答案|答|Answer|Final answer)\s*[:：]\s*/i, '').trim()
  const labelled = /^([A-Fa-f])(?:[.)、：:]\s*[\s\S]+)$/.exec(out)
  if (labelled) out = labelled[1].toUpperCase()
  return out
}

/**
 * 渲染层兜底：剥掉星号斜体解释段（`*…*`），保留 `**加粗**` 与列表符号。
 *
 * 不用正则删「解析：」整行 —— 那会误伤「解析几何」「解析器」这类正文。
 */
export function stripAnswerOnlyExplanation(text: string): string {
  if (!text) return ''
  // 代码围栏原样保留：代码里的星号不是解释段
  const parts = text.split(/(```[\s\S]*?```)/g)
  const withoutItalic = parts
    .map((part, index) => {
      if (index % 2 === 1) return part
      return part.replace(/(^|[^*])\*([^*\n]{1,500})\*(?!\*)/g, '$1')
    })
    .join('')
  return withoutItalic
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}
