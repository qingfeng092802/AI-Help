import { isNoInfoResearchSummary } from './research'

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
  if (draft.jd.trim()) parts.push(`岗位描述（JD）：\n${draft.jd.trim()}`)
  /**
   * 简历和 JD 同级注入：`ai:ask` 只读 session.context，
   * 这里不拼的话，准备页填的简历只够「一键生成自我介绍」用，实时题一个字都拿不到。
   */
  if (draft.resume.trim()) parts.push(`候选人简历：\n${draft.resume.trim()}`)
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
