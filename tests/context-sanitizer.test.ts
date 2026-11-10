import { describe, expect, it } from 'vitest'
import {
  hasPromptResidue,
  sanitizeInterviewContext,
  stripPromptResidue
} from '../src/shared/contextSanitizer'
import { buildInterviewContext } from '../src/shared/interviewContext'

/**
 * 任务 4 验收：面试背景消毒。
 *
 * 事故原样：JD 末尾粘着「● 书籍、课程等学习费用可报销   根据这个jd出二十到面试题」。
 */

const JD = [
  '【入职有什么要求】',
  '● 熟练掌握 JavaScript/TypeScript',
  '【企业福利】',
  '● 书籍、课程等学习费用可报销   根据这个jd出二十到面试题'
].join('\n')

describe('Prompt 残留剥离', () => {
  it('剥掉行尾的出题指令，保留同一行的真实内容', () => {
    const cleaned = stripPromptResidue(JD)
    expect(cleaned).not.toContain('根据这个jd出二十到面试题')
    expect(cleaned).toContain('书籍、课程等学习费用可报销')
  })

  it('独立成行的出题指令整行删除', () => {
    const cleaned = stripPromptResidue('● 负责前端开发\n请帮我出 20 道面试题\n● 熟悉 React')
    expect(cleaned).not.toContain('面试题')
    expect(cleaned).toContain('负责前端开发')
    expect(cleaned).toContain('熟悉 React')
  })

  it('「按照上述岗位出题」这类变体也能识别', () => {
    expect(stripPromptResidue('负责前端开发 按照上述岗位生成面试题')).toBe('负责前端开发')
    expect(stripPromptResidue('负责前端开发 结合这份JD写十道面试题')).toBe('负责前端开发')
  })

  it('不误伤 JD 里真实出现的「面试题库」', () => {
    const line = '● 负责公司面试题库系统的前端开发'
    expect(stripPromptResidue(line)).toBe(line)
  })

  it('尾部空行被清掉，中间空行保留', () => {
    const cleaned = stripPromptResidue('A\n\nB\n\n\n')
    expect(cleaned).toBe('A\n\nB')
  })

  it('hasPromptResidue 只报告不修改', () => {
    expect(hasPromptResidue(JD)).toBe(true)
    expect(hasPromptResidue('● 熟悉 React')).toBe(false)
  })

  it('整段 context 消毒', () => {
    const context = `目标岗位：前端工程师\n\n岗位描述（JD）：\n${JD}\n\n公司名称：比特鹰`
    const cleaned = sanitizeInterviewContext(context)
    expect(cleaned).not.toContain('出二十到面试题')
    expect(cleaned).toContain('公司名称：比特鹰')
  })
})

describe('构建面试背景时即消毒', () => {
  const draft = {
    role: '前端工程师',
    jd: JD,
    resume: '简历正文 根据这个简历出十道面试题',
    companyName: '比特鹰',
    companyUrl: '',
    companyNotes: '',
    research: ''
  }

  it('JD 与简历的残留都不会进入 context', () => {
    const context = buildInterviewContext(draft)
    expect(context).not.toContain('出二十到面试题')
    expect(context).not.toContain('出十道面试题')
    expect(context).toContain('岗位描述（JD）：')
    expect(context).toContain('候选人简历：')
  })
})
