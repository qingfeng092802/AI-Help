import { describe, expect, it, vi } from 'vitest'
import {
  runAskPipeline,
  type AskServiceDeps
} from '../src/main/services/answerPipeline/askService'
import type { InterviewSession, KnowledgeBase } from '../src/shared/types'

function makeSession(overrides: Partial<InterviewSession> = {}): InterviewSession {
  return {
    id: 's1',
    title: '测试面试',
    role: '前端工程师',
    context: '候选人熟悉 React 和 TypeScript',
    activeKBIds: ['kb1'],
    kind: 'formal',
    overallScore: 0,
    summaryFeedback: '',
    strengthsText: '',
    improvementsText: '',
    turns: [],
    startedAt: 1000,
    updatedAt: 1000,
    ...overrides
  }
}

function makeHarness(opts: {
  sessions?: InterviewSession[]
  knowledgeBases?: KnowledgeBase[]
  streamImpl?: AskServiceDeps['stream']
  controller?: AbortController
}) {
  const broadcasts: Array<{ channel: string; payload: unknown }> = []
  const logs: string[] = []
  const addedTurns: Array<{ id: string; question: string; answer: string }> = []
  const patches: Array<{ turnId: string; patch: Record<string, unknown> }> = []
  const remembered: Array<{ q: string; a: string }> = []
  let sessions = opts.sessions ?? [makeSession()]
  const controller = opts.controller ?? new AbortController()
  let seq = 0

  const deps: AskServiceDeps = {
    listSessions: () => sessions,
    listKnowledgeBases: () => opts.knowledgeBases ?? [],
    addTurn: (_sid, input) => {
      seq += 1
      const id = `t${seq}`
      addedTurns.push({ id, question: input.question, answer: input.answer })
      return { id }
    },
    updateTurn: (_sid, turnId, patch) => {
      patches.push({ turnId, patch })
    },
    buildSessionContext: () => '岗位：前端工程师',
    getSettings: () => ({
      language: 'zh',
      asrLanguage: 'zh-CN',
      enableBM25: false,
      kbRetrievalEnabled: false,
      answerOnlyMode: false
    }),
    getCandidateVoiceEntries: () => [],
    getApiConfig: () => ({
      provider: 'deepseek',
      apiURL: 'https://api.deepseek.com',
      apiKey: 'sk-test',
      model: 'deepseek-chat'
    }),
    getTemperature: () => 0.3,
    stream:
      opts.streamImpl ??
      (async (_cfg, _sys, _usr, _max, hooks) => {
        hooks.onToken('第一句。')
        return '第一句。'
      }),
    broadcast: (channel, payload) => {
      broadcasts.push({ channel, payload })
    },
    onKbTruncated: () => {},
    log: (line) => {
      logs.push(line)
    },
    beginAskRequest: () => controller.signal,
    endAskRequest: () => {},
    rememberAnswerForSpeaker: (q, a) => {
      remembered.push({ q, a })
    },
    createBatcher: () => ({
      push: (token) => broadcasts.push({ channel: 'batcher:token', payload: token }),
      flush: () => {},
      cancel: () => {}
    }),
    now: () => 2000
  }

  return {
    deps,
    broadcasts,
    logs,
    addedTurns,
    patches,
    remembered,
    controller,
    setSessions: (next: InterviewSession[]) => {
      sessions = next
    }
  }
}

describe('U7: askService 全链路编排单测', () => {
  it('命中速答卡时短路：不调模型、不标 kbMatched、落 cuePoints', async () => {
    const streamSpy = vi.fn(async () => 'should not run')
    const h = makeHarness({ streamImpl: streamSpy })

    const res = await runAskPipeline(
      { requestId: 'r1', sessionId: 's1', question: '你能接受加班和大小周吗？' },
      h.deps
    )

    expect(res.ok).toBe(true)
    expect(streamSpy).not.toHaveBeenCalled()
    expect(h.broadcasts.map((b) => b.channel)).toEqual(['ai:firstToken', 'ai:token', 'ai:done'])
    expect(h.addedTurns).toHaveLength(1)
    expect(h.patches[0].patch.kbMatched).toBeUndefined()
    expect(Array.isArray(h.patches[0].patch.cuePoints)).toBe(true)
    expect(h.logs.some((l) => l.startsWith('[rescue_card]'))).toBe(true)
  })

  it('命中逐字稿时短路：原样直出并标记 kbMatched=true', async () => {
    const streamSpy = vi.fn(async () => 'should not run')
    const kb: KnowledgeBase = {
      id: 'kb1',
      name: '个人资料',
      desc: '',
      createdAt: 1,
      updatedAt: 1,
      entries: [
        {
          id: 'e1',
          title: '自我介绍',
          content: '大家好，我叫张三，有五年全栈经验。',
          source: 'manual',
          isEnabled: true,
          verbatim: true,
          createdAt: 1,
          updatedAt: 1
        }
      ]
    }
    const h = makeHarness({ knowledgeBases: [kb], streamImpl: streamSpy })

    const res = await runAskPipeline(
      { requestId: 'r2', sessionId: 's1', question: '请做一下自我介绍' },
      h.deps
    )

    expect(res.ok).toBe(true)
    if (res.ok && 'text' in res) {
      expect(res.text).toBe('大家好，我叫张三，有五年全栈经验。')
    }
    expect(streamSpy).not.toHaveBeenCalled()
    expect(h.patches[0].patch.kbMatched).toBe(true)
    expect(h.logs.some((l) => l.startsWith('[kb_verbatim]'))).toBe(true)
  })

  it('常规问答超预算时裁剪并只发一次 ai:replace', async () => {
    const longAnswer = '这是一个关于 React Fiber 调度的详细回答。'.repeat(25)
    const h = makeHarness({
      streamImpl: async (_cfg, _sys, _usr, _max, hooks) => {
        hooks.onToken(longAnswer)
        return longAnswer
      }
    })

    const res = await runAskPipeline(
      {
        requestId: 'r3',
        sessionId: 's1',
        question: 'React Fiber 调度原理是什么',
        charBudget: 80,
        skipShortcuts: true
      },
      h.deps
    )

    expect(res.ok).toBe(true)
    const replaces = h.broadcasts.filter((b) => b.channel === 'ai:replace')
    expect(replaces).toHaveLength(1)
    if (res.ok && 'text' in res) {
      expect(res.text.length).toBeLessThanOrEqual(85)
    }
    expect(h.addedTurns).toHaveLength(1)
  })

  it('流式期间被 abort 时返回 aborted 且不落库', async () => {
    const controller = new AbortController()
    const h = makeHarness({
      controller,
      streamImpl: async (_cfg, _sys, _usr, _max, hooks) => {
        hooks.onToken('半截内容')
        controller.abort()
        return '半截内容'
      }
    })

    const res = await runAskPipeline(
      { requestId: 'r4', sessionId: 's1', question: '说说 HTTP/3 优势' },
      h.deps
    )

    expect(res).toEqual({ ok: false, aborted: true })
    expect(h.addedTurns).toHaveLength(0)
    expect(h.broadcasts.some((b) => b.channel === 'ai:done' && (b.payload as { aborted?: boolean }).aborted)).toBe(true)
  })

  it('全局重试预算最多消耗 2 次，不会无限叠加重试', async () => {
    let calls = 0
    const h = makeHarness({
      streamImpl: async () => {
        calls += 1
        return '您是指哪一块？'
      }
    })

    const res = await runAskPipeline(
      { requestId: 'r5', sessionId: 's1', question: '那性能这块怎么优化' },
      h.deps
    )

    expect(res.ok).toBe(true)
    expect(calls).toBeLessThanOrEqual(2)
  })

  it('流式期间切换 dataDir（会话消失）时跳过落库但仍完成 ai:done 广播', async () => {
    const h = makeHarness({
      streamImpl: async (_cfg, _sys, _usr, _max, hooks) => {
        hooks.onToken('完整答案。')
        h.setSessions([])
        return '完整答案。'
      }
    })

    const res = await runAskPipeline(
      { requestId: 'r6', sessionId: 's1', question: '介绍一下浏览器事件循环' },
      h.deps
    )

    expect(res.ok).toBe(true)
    expect(h.addedTurns).toHaveLength(0)
    expect(h.broadcasts.some((b) => b.channel === 'ai:done')).toBe(true)
  })
})
