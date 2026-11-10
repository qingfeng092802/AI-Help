import { isNoInfoResearchSummary } from './research'
import { stripPromptResidue } from './contextSanitizer'

/**
 * 把「面试准备」页填的资料拼成会话 context（对应原版传给模型的候选人背景）。
 *
 * 放 shared 而不是 renderer：正式面试和模拟面试用的是**同一份背景**，
 * 模拟面试出题时也必须知道目标岗位、JD、公司调研，否则只能出通用八股题。
 * 两处各写一份必然走偏；放 shared 还能被 Node 单测直接覆盖
 * （renderer 目录走 `@shared` 别名，esbuild 单独打包单测时解析不到）。
 *
 * 入参只声明用得到的字段，不依赖 renderer 的 `SetupDraft`。
 */
export interface InterviewContextDraft {
  role: string
  jd: string
  resume: string
  companyName: string
  companyUrl: string
  companyNotes: string
  research: string
}

export function buildInterviewContext(draft: InterviewContextDraft): string {
  const parts: string[] = []
  if (draft.role.trim()) parts.push(`目标岗位：${draft.role.trim()}`)
  /**
   * JD 与简历都要先洗一遍「出题指令」残留。
   *
   * 真实数据里 JD 末尾粘着「根据这个jd出二十到面试题」——那是用户当时
   * 让 AI 出题的指令，被一起复制进来。它进提示词后会被模型当成任务的一部分，
   * 导出的复盘文件里也会原样带着。清洗放在**构建**这一层，
   * 保证任何一条进入提示词的路径都拿到干净文本。
   */
  const jd = stripPromptResidue(draft.jd).trim()
  if (jd) parts.push(`岗位描述（JD）：\n${jd}`)
  /**
   * 简历和 JD 同级注入：`ai:ask` 只读 session.context，
   * 这里不拼的话，准备页填的简历只够「一键生成自我介绍」用，实时题一个字都拿不到。
   */
  const resume = stripPromptResidue(draft.resume).trim()
  if (resume) parts.push(`候选人简历：\n${resume}`)
  if (draft.companyName.trim()) parts.push(`公司名称：${draft.companyName.trim()}`)
  if (draft.companyUrl.trim()) parts.push(`公司官网：${draft.companyUrl.trim()}`)
  if (draft.companyNotes.trim()) parts.push(`公司备注：\n${draft.companyNotes.trim()}`)
  /**
   * 空壳调研摘要在**这里**再拦一次：`ai:researchCompany` 已经拦过新产生的，
   * 但草稿里的旧值（或用户手动粘贴的）会绕过那道。带着
   * 「资料未提及具体公司信息，无法完成摘要。」进提示词，等于明确告诉模型
   * 「这家公司没资料」——比留空更糟，模型会开始编。
   */
  const research = draft.research.trim()
  if (research && !isNoInfoResearchSummary(research)) {
    parts.push(`公司调研摘要：\n${research}`)
  }
  return parts.join('\n\n')
}
