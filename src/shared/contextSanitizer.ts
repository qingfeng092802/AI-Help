/**
 * 面试背景消毒 —— 剥掉用户复制粘贴时带进来的 Prompt 残留。
 *
 * 2026-11-09 导出记录里，JD 段最后一行是：
 *   「● 书籍、课程等学习费用可报销   根据这个jd出二十到面试题」
 *
 * 这行是用户当时让 AI「出题」的指令，被一起粘进了 JD。它有两个害处：
 *   1. 进提示词后，模型会把「出二十道面试题」当成任务的一部分，
 *      偶尔真的开始列题号；
 *   2. 导出的复盘文件里带着它，等于把自己的提问记录暴露给面试复盘对象。
 *
 * 清洗只在**读取侧**做（构建 context、导出），不回头改用户草稿：
 * 用户可能还想看到自己粘了什么，而错误数据一旦写进草稿就再也找不回来。
 */

/**
 * 残留指令的特征。
 *
 * 刻意写得窄：只认「根据/按照/结合 + JD/岗位 + …出…面试题」这一种组合。
 * 放宽到「包含『面试题』就删」会把 JD 里正常的
 * 「负责面试题库系统前端开发」也删掉——那是真实岗位描述。
 */
const INSTRUCTION_RESIDUE =
  /(?:根据|按照|结合|依据|照着)\s*(?:这个|这份|上述|上面|该|以下)?\s*(?:jd|JD|岗位描述|岗位|职位描述|简历)?\s*.{0,24}?(?:出|生成|写|拟|给)\s*.{0,16}?(?:面试题|题目|问题|考题)/

/** 独立成行的「出题」指令（没有「根据」前缀的变体） */
const BARE_INSTRUCTION =
  /^\s*(?:请)?(?:帮我)?(?:出|生成|写)\s*(?:\d+|[一二三四五六七八九十百]+|二十到|几十)\s*(?:道|个|条)?\s*(?:面试题|题目|问题)\s*[。.！!]?\s*$/

/**
 * 逐行清洗。
 *
 * 行内命中时**只砍掉命中点之后的部分**，保留前半段——
 * 真实数据就是「书籍、课程等学习费用可报销   根据这个jd出二十到面试题」，
 * 整行删掉会顺手删掉一条真实的公司福利。
 */
export function stripPromptResidue(text: string): string {
  const source = String(text ?? '')
  if (!source) return ''
  const kept: string[] = []

  for (const line of source.split(/\r?\n/)) {
    if (BARE_INSTRUCTION.test(line)) continue
    const hit = INSTRUCTION_RESIDUE.exec(line)
    if (!hit) {
      kept.push(line)
      continue
    }
    const head = line.slice(0, hit.index).replace(/[\s,，、;；:：|]+$/, '').trimEnd()
    if (head.trim()) kept.push(head)
  }

  // 去掉尾部空行，但保留中间的空行（那是 JD 的分段）
  while (kept.length && !kept[kept.length - 1].trim()) kept.pop()
  return kept.join('\n')
}

/**
 * 清洗整段面试背景。
 *
 * `session.context` 是「目标岗位 / 岗位描述（JD）/ 候选人简历 / 公司…」拼起来的，
 * 残留指令可能出现在任何一段的末尾，所以按行统一处理，不区分段。
 */
export function sanitizeInterviewContext(context: string): string {
  return stripPromptResidue(context)
}

/** 判断一段文本里是否含残留指令（UI 提示用，不修改内容） */
export function hasPromptResidue(text: string): boolean {
  const source = String(text ?? '')
  if (!source) return false
  return source.split(/\r?\n/).some(
    (line) => INSTRUCTION_RESIDUE.test(line) || BARE_INSTRUCTION.test(line)
  )
}
