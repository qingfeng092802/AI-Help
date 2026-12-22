import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  BrowserWindow: { getAllWindows: () => [] },
  ipcMain: { handle: vi.fn(), on: vi.fn() }
}))

import * as guards from '../src/main/ipc/guards'
import { runAnswerPostProcess } from '../src/main/services/answerPipeline/postProcessStage'
import { AnswerPipelineFSM } from '../src/main/services/answerPipeline/stateMachine'
import type { RetrySharedContext } from '../src/main/services/answerPipeline/retryOrchestrator'
import * as ipcContract from '../src/shared/ipcContract'
import { countAnswerChars } from '../src/shared/promptTypes'

function makeRetryCtx(): RetrySharedContext {
  return {
    config: {
      provider: 'openai',
      apiKey: 'sk-test',
      apiURL: 'https://api.example.com/v1',
      model: 'gpt-4o-mini'
    },
    systemPrompt: 'sys',
    userPrompt: 'user',
    answerMaxTokens: 300,
    questionType: 'general',
    question: 'test',
    signal: new AbortController().signal,
    spendRetry: () => true,
    fsm: new AnswerPipelineFSM(),
    onReplace: () => {},
    log: () => {}
  }
}

describe('Phase C4: postProcessStage 预算硬裁剪与 syncScreen 去重', () => {
  it('hasHardBudgetCap=true 且 finalCharBudget=50 时不允许枚举 +180 突破，也不触发补全重试', async () => {
    const retrySpy = vi.fn(async (ans: string) => ans)
    const synced: string[] = []
    const longEnum =
      '分两点说。第一，核心是把任务拆解成小步骤逐个验证。' +
      '第二，每次修改都保留可回滚的基线测试，避免线上回归问题影响用户体验和系统稳定性。' +
      '补充细节：我们还要监控耗时指标，把慢请求定位到具体阶段。'

    const res = await runAnswerPostProcess({
      answer: longEnum,
      questionType: 'technical',
      register: 'normal',
      explicitPartCount: 2,
      finalCharBudget: 50,
      hasHardBudgetCap: true,
      skipShortcuts: false,
      retryCtx: makeRetryCtx(),
      syncScreen: (text) => synced.push(text),
      log: () => {},
      completionRetryFn: retrySpy
    })

    expect(res.wasTrimmed).toBe(true)
    expect(countAnswerChars(res.answer)).toBeLessThanOrEqual(50)
    expect(retrySpy).not.toHaveBeenCalled()
    expect(synced).toEqual([res.answer])
  })

  it('register=hr_daily 收紧预算时先裁剪再合并为单次 syncScreen，并将 finalCharBudget 传给补全重试', async () => {
    const receivedBudgets: number[] = []
    const synced: string[] = []
    const longHr =
      '我平时会先理清优先级，确保核心交付按时落地。' +
      '遇到跨部门分歧时，我会用数据对齐目标并记录决策依据，定期同步进展。' +
      '另外我也会复盘每次协作中的卡点，把可复用的流程沉淀为团队文档，减少后续沟通成本和返工概率。' +
      '同时在项目收尾阶段主动收集上下游反馈，持续跟踪上线后的关键指标波动并推动长期改进。'

    const res = await runAnswerPostProcess({
      answer: longHr,
      questionType: 'behavioral',
      register: 'hr_daily',
      explicitPartCount: 1,
      finalCharBudget: 100,
      hasHardBudgetCap: false,
      skipShortcuts: false,
      retryCtx: makeRetryCtx(),
      syncScreen: (text) => synced.push(text),
      log: () => {},
      completionRetryFn: async (ans, _parts, budget) => {
        receivedBudgets.push(budget)
        return ans
      }
    })

    expect(res.wasTrimmed).toBe(true)
    expect(countAnswerChars(res.answer)).toBeLessThanOrEqual(100)
    expect(receivedBudgets).toEqual([100])
    expect(synced.length).toBe(1)
    expect(synced[0]).toBe(res.answer)
  })

  it('skipShortcuts=true 时跳过补全重试', async () => {
    const retrySpy = vi.fn(async (ans: string) => ans)
    await runAnswerPostProcess({
      answer: '简短回答。',
      questionType: 'general',
      register: 'normal',
      explicitPartCount: 2,
      finalCharBudget: 200,
      hasHardBudgetCap: false,
      skipShortcuts: true,
      retryCtx: makeRetryCtx(),
      syncScreen: () => {},
      log: () => {},
      completionRetryFn: retrySpy
    })
    expect(retrySpy).not.toHaveBeenCalled()
  })
})

describe('Phase C3: ipcContract 单一真相源', () => {
  it('guards.ts 直接复用 src/shared/ipcContract.ts 的白名单引用', () => {
    expect(guards.TURN_WRITABLE_KEYS).toBe(ipcContract.TURN_WRITABLE_KEYS)
    expect(guards.SESSION_WRITABLE_KEYS).toBe(ipcContract.SESSION_WRITABLE_KEYS)
    expect(guards.ALLOWED_SECRET_KEYS).toBe(ipcContract.ALLOWED_SECRET_KEYS)
    expect(guards.MAX_TURN_TEXT).toBe(ipcContract.MAX_TURN_TEXT)
  })
})
