import { describe, expect, it } from 'vitest'
import { buildAnswerOutline, formatAnswerOutline } from '../src/shared/answerOutline'
import { buildExportContent } from '../src/shared/export'
import type { InterviewSession } from '../src/shared/types'

/**
 * 任务 4 验收：复盘清单的提示要点。
 *
 * 事故原样：导出的每一条都是「我是陈延，26届本科，能源与动力工程专业……」——
 * 那是回答的第一句，不是提纲，复盘时毫无提示作用。
 */

const ANSWER =
  '我对前端的理解分三层。最底层是页面还原和交互细节，中间层是状态管理，最上层是性能治理。' +
  '我按字段做精确订阅，只让真正消费这块数据的组件重渲染。' +
  '在 Trinity 里我把重渲染从每帧 40 次压到 3 次。'

describe('三段式提纲', () => {
  it('给出结论 / 动作 / 结果三段', () => {
    const outline = buildAnswerOutline(ANSWER)
    expect(outline.conclusion).toBeTruthy()
    expect(outline.action).toContain('精确订阅')
    expect(outline.result).toContain('40次')
  })

  it('提示要点不等于回答的第一句', () => {
    const line = formatAnswerOutline(ANSWER)
    const firstSentence = ANSWER.split('。')[0]
    expect(line).not.toBe(firstSentence)
    expect(line.startsWith(firstSentence)).toBe(false)
    expect(line).toContain('结论：')
  })

  it('开场白不会被当成结论', () => {
    const outline = buildAnswerOutline('我是陈延，26届本科，能源与动力工程专业，可以立刻到岗。我主要用 React 18 写控制台。')
    expect(outline.conclusion).not.toContain('我是陈延')
  })

  it('知识库自带 cuePoints 时优先使用', () => {
    const line = formatAnswerOutline(ANSWER, ['前端理解分三层', '按字段精确订阅', '重渲染降到 3 次'])
    expect(line).toBe('结论：前端理解分三层 | 动作：按字段精确订阅 | 结果：重渲染降到3次')
  })

  it('没有数字时省略「结果」段，不硬凑', () => {
    const line = formatAnswerOutline('我的理解是状态要分层。服务端状态交给 TanStack Query 管缓存。')
    expect(line).not.toContain('结果：')
    expect(line).toContain('结论：')
  })

  it('空回答给出占位而不是空串', () => {
    expect(formatAnswerOutline('')).toBe('（无回答）')
  })
})

describe('导出集成', () => {
  const session = {
    id: 's1',
    title: '前端岗 · 测试',
    role: '前端工程师',
    context: '目标岗位：前端工程师\n\n岗位描述（JD）：\n负责前端开发   根据这个jd出二十到面试题',
    activeKBIds: [],
    kind: 'formal',
    overallScore: 0,
    summaryFeedback: '',
    strengthsText: '',
    improvementsText: '',
    startedAt: 1,
    endedAt: 2,
    updatedAt: 2,
    turns: [
      {
        id: 't1',
        question: '你对前端有哪些了解？',
        answer: ANSWER,
        category: 'general',
        feedback: '',
        suggestedAnswer: '',
        score: 0,
        dimensions: null,
        speakerLabel: 'interviewer',
        kbMatched: true,
        createdAt: 1
      }
    ]
  } as InterviewSession

  it('Markdown 的提示要点带三段式标签', () => {
    const md = buildExportContent(session, 'md', { exportedAt: 1 })
    expect(md).toContain('提示要点：结论：')
    expect(md).toContain('动作：')
    expect(md).not.toContain('提示要点：我对前端的理解分三层。')
  })

  it('TXT 同样使用三段式提纲', () => {
    const txt = buildExportContent(session, 'txt', { exportedAt: 1 })
    expect(txt).toContain('要点：结论：')
  })

  it('导出的面试背景已剥掉出题指令残留', () => {
    const md = buildExportContent(session, 'md', { exportedAt: 1 })
    expect(md).not.toContain('根据这个jd出二十到面试题')
    expect(md).toContain('负责前端开发')
  })

  it('JSON 里的 context 也是干净的', () => {
    const json = JSON.parse(buildExportContent(session, 'json', { exportedAt: 1 }))
    expect(json.session.context).not.toContain('出二十到面试题')
  })
})
