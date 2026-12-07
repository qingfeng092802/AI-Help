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