import { describe, expect, it } from 'vitest'
import { findKbMatch } from '../src/shared/kbMatch'
import { normalizeInterviewQuery } from '../src/shared/queryNormalizer'
import { routeIntent } from '../src/shared/intentRouter'
import type { KnowledgeBase, KnowledgeEntry } from '../src/shared/types'

/**
 * 任务 2 验收：检索层（意图路由 + 归一化容错 + 岗位过滤）。
 *
 * 三个真实事故各有一条断言：
 *   1. 只差一个「一」就漏判知识库；
 *   2. 「全单」这类 ASR 错词让检索整体跑偏；
 *   3. 前端岗问「你做过什么项目」命中储能优化（MILP / 热模型）。
 */

function entry(title: string, content: string, id = title): KnowledgeEntry {
  return {
    id,
    title,
    content,
    aliases: [],
    source: 'manual',
    createdAt: 1,
    updatedAt: 1,
    isEnabled: true
  }
}

const KB: KnowledgeBase = {
  id: 'kb-test',
  name: '测试资料',
  desc: '',
  createdAt: 1,
  updatedAt: 1,
  entries: [
    entry('自我介绍', '我是陈延，26 届本科，能源与动力工程专业，可以立刻到岗。', 'e-intro'),
    entry('讲讲你做的控制台', '我用 React 18 和 TypeScript 做了 AgentDeck 的工作台，重点是状态同步。', 'e-console'),
    entry('讲讲你做的储能优化项目', '基于 MILP 和 SOS2 分段线性化做峰谷套利，温升约束卡在 45 度。', 'e-storage'),
    entry('你对前端的理解', '前端分三层，页面还原、状态管理、性能治理。', 'e-fe'),
    entry('你对 React 的认识', '声明式 UI 加单向数据流，性能优化的本质是减少重渲染。', 'e-react')
  ]
}
const IDS = ['kb-test']

function match(question: string, role: 'frontend' | null = null) {
  const normalized = normalizeInterviewQuery(question)
  return findKbMatch(normalized.normalized, [KB], IDS, {
    role,
    normalizedQuery: normalized.normalized,
    enableBM25: true
  })
}

describe('L2 归一化容错：增删助词必须命中同一条', () => {
  it('「请介绍下你自己」与「请介绍一下你自己」命中同一条目', () => {
    const a = match('你好，请介绍下你自己。')
    const b = match('面试官您好，请介绍一下你自己')
    expect(a?.entryId).toBe('e-intro')
    expect(b?.entryId).toBe('e-intro')
    expect(a?.entryId).toBe(b?.entryId)
  })

  it('三条等价问法全部落到同一槽位', () => {
    const variants = [
      '你好，请介绍下你自己。',
      '面试官您好，请介绍一下你自己',
      '那个，麻烦简单介绍一下自己吧'
    ]
    const ids = variants.map((text) => match(text)?.entryId)
    expect(new Set(ids)).toEqual(new Set(['e-intro']))
  })
})

describe('L1 意图路由', () => {
  it('自我介绍 / 前端理解 / React 各自路由到不同桶', () => {
    expect(routeIntent('介绍你自己')?.id).toBe('self-intro')
    expect(routeIntent('你对前端的理解')?.id).toBe('frontend-understanding')
    expect(routeIntent('你对react的认识')?.id).toBe('react-understanding')
  })

  it('裸「流式」不触发 SSE 意图', () => {
    // 真机事故：移动端 H5 键盘挡住输入框那道题里有「流式对话界面」，被 SSE 桶接走
    expect(routeIntent('如果你发现设计师给出的流式对话界面在移动端h5上完全不能看', { role: 'frontend' })?.id).not.toBe(
      'streaming'
    )
    // 真正的 SSE 问题仍然命中
    expect(routeIntent('sse断线续传怎么设计异常码和重连', { role: 'frontend' })?.id).toBe('streaming')
  })

  it('「介绍自己的项目」不会被自我介绍桶接走', () => {
    expect(routeIntent('介绍自己的项目')?.id).not.toBe('self-intro')
  })

  it('知识类问题不会命中行为面条目', () => {
    expect(match('你对 React 有什么认识')?.entryId).toBe('e-react')
  })
})

describe('L3 岗位方向过滤', () => {
  it('前端岗的通用项目题路由到控制台，不落到储能项目', () => {
    const hit = match('你做过什么项目？', 'frontend')
    expect(hit?.entryId).toBe('e-console')
  })

  it('非前端岗不受岗位过滤影响（储能项目仍是合理答案）', () => {
    const hit = match('你做过什么项目？', null)
    expect(hit).not.toBeNull()
    expect(['e-console', 'e-storage']).toContain(hit!.entryId)
  })

  it('问题自己点名储能时仍然命中储能条目', () => {
    /**
     * 加一条「介绍项目」当竞争者：它的标题只有 4 个字，
     * 恰好整句出现在问题里，覆盖率会拿满分；如果岗位降权不设例外，
     * 面试官明确点名要听储能项目，答回来的却是通用项目。
     */
    const kbWithGeneric: KnowledgeBase = {
      ...KB,
      entries: [
        ...KB.entries,
        entry('介绍项目', '我做过三个项目，简单说说每个项目的背景和结果。'.repeat(6), 'e-generic')
      ]
    }
    const normalized = normalizeInterviewQuery('讲讲你做的储能优化项目')
    const hit = findKbMatch(normalized.promptText, [kbWithGeneric], IDS, {
      role: 'frontend',
      normalizedQuery: normalized.normalized
    })
    expect(hit?.entryId).toBe('e-storage')
  })

  it('「前端相关的项目」不会命中行为面资料', () => {
    const kbWithBehavioral: KnowledgeBase = {
      ...KB,
      entries: [...KB.entries, entry('为什么没有前端实习经历', '我把时间放在项目上了。', 'e-behavior')]
    }
    const normalized = normalizeInterviewQuery('你做过什么跟前端相关的项目')
    const hit = findKbMatch(normalized.normalized, [kbWithBehavioral], IDS, {
      role: 'frontend',
      normalizedQuery: normalized.normalized
    })
    expect(hit?.entryId).toBe('e-console')
  })
})

describe('BM25 兜底闸门', () => {
  const bmKb: KnowledgeBase = {
    id: 'kb-bm',
    name: 'BM',
    desc: '',
    createdAt: 1,
    updatedAt: 1,
    entries: [
      entry('缓存雪崩', '大量 key 同时失效会导致数据库被打穿，处理方式是过期时间打散、限流降级。', 'e-av'),
      entry('你的缺点是什么', '我有时过于追求细节。', 'e-weak')
    ]
  }

  it('同义改写仍能兜底召回', () => {
    const hit = findKbMatch('大面积的 key 一起失效，怎么避免数据库被打穿？', [bmKb], ['kb-bm'], {
      enableBM25: true
    })
    expect(hit?.entryId).toBe('e-av')
    expect(hit?.matchSource).toBe('bm25')
  })

  it('话题不沾边的长条目不再被 BM25 硬塞进来', () => {
    // 历史事故：这条问题经 BM25 命中了「你的缺点是什么」
    const hit = findKbMatch('你对 React 有什么认识？', [bmKb], ['kb-bm'], { enableBM25: true })
    expect(hit).toBeNull()
  })

  it('长问题不再被短标题的通用条目劫持', () => {
    /**
     * 真机事故（2026-11-09 十题压测）：问 Flutter 迁移计划，被 BM25
     * 命中「你对 React 的认识」，答案直接变成 React 原理——答非所问。
     * 长问题对短标题的反向覆盖率天然很高，必须整体拒绝兜底。
     */
    const kb: KnowledgeBase = {
      id: 'kb-long',
      name: 'L',
      desc: '',
      createdAt: 1,
      updatedAt: 1,
      entries: [entry('你对 React 的认识', '声明式 UI 加单向数据流，性能优化的本质是减少重渲染。', 'e-react')]
    }
    const question =
      'JD 提到了 Flutter 开发。你之前主要用的是 React，如果现在让你花两周时间去接一个 Flutter 移动端的需求，你会怎么制定这个技术跨越的计划？'
    const normalized = normalizeInterviewQuery(question)
    const hit = findKbMatch(normalized.promptText, [kb], ['kb-long'], {
      enableBM25: true,
      role: 'frontend',
      normalizedQuery: normalized.normalized
    })
    expect(hit).toBeNull()
  })

  it('无关问题不误召回', () => {
    expect(findKbMatch('你平时有什么爱好？', [bmKb], ['kb-bm'], { enableBM25: true })).toBeNull()
  })
})
