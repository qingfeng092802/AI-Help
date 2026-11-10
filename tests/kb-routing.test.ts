import { describe, expect, it } from 'vitest'
import { findKbMatch } from '../src/shared/kbMatch'
import { DEFAULT_ENABLE_BM25 } from '../src/shared/kbLimits'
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

/**
 * 这里的 `enableBM25` 直接引用 `src/shared/kbLimits.ts` 的 `DEFAULT_ENABLE_BM25`，
 * 与 `src/main/store/settings.ts` 的 `defaultSettings()` 是同一个常量。
 *
 * 之前 helper 硬写 `true`，让这组路由断言跑在「BM25 开启」的配置下，
 * 而线上默认是关闭的——两边分叉，测试绿不能证明线上行为。
 * BM25 自身的闸门在下面 `BM25 兜底闸门` 组里单独显式开启，那里测的才是这个功能。
 */
function match(question: string, role: 'frontend' | null = null) {
  const normalized = normalizeInterviewQuery(question)
  return findKbMatch(normalized.normalized, [KB], IDS, {
    role,
    normalizedQuery: normalized.normalized,
    enableBM25: DEFAULT_ENABLE_BM25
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

/**
 * 生产默认配置的锁。
 *
 * 前三组测的是「功能按设计工作」，这一组测的是「线上实际跑的那个配置」。
 * 差别不是理论洁癖：2026-11-10 排查发现 helper 硬传 `enableBM25: true`，
 * 而 `defaultSettings()` 是 `false`——测试从来没跑过生产配置。
 * 改回同一事实源后 103 条依旧全绿（说明既有断言本来就走精确通道），
 * 但仍然必须补这一组，否则「默认值被悄悄翻转」这件事没有任何测试能发现。
 */
describe('生产默认配置（DEFAULT_ENABLE_BM25）', () => {
  const prodKb: KnowledgeBase = {
    id: 'kb-prod',
    name: 'PROD',
    desc: '',
    createdAt: 1,
    updatedAt: 1,
    entries: [
      entry('缓存雪崩', '大量 key 同时失效会导致数据库被打穿，处理方式是过期时间打散、限流降级。', 'e-av'),
      entry('你的缺点是什么', '我有时过于追求细节。', 'e-weak'),
      entry('你对 React 的认识', '声明式 UI 加单向数据流，性能优化的本质是减少重渲染。', 'e-react')
    ]
  }
  const PROD_IDS = ['kb-prod']

  it('开关默认值是 false，翻转必须改常量并重跑 30 题 A/B', () => {
    /**
     * 这是一道**防回归闸门**，不是形式断言。
     *
     * BM25 在 2026-11-09 十题真机压测里连出三次事故（答案开场白被条目原文替换、
     * 字数上限按错误条目算导致半句被裁、问 Flutter 迁移答成 React 原理）。
     * 谁要把它默认打开，必须先在 `kbLimits.ts` 改掉这个值——
     * 改的那一刻这条测试就会红，逼他读一遍上面那段历史再决定。
     */
    expect(DEFAULT_ENABLE_BM25).toBe(false)
  })

  it('默认配置下，三起已知事故的原题都不会落到错误条目', () => {
    /**
     * 事故 1：问 React 认识，被 BM25 塞成「你的缺点是什么」。
     *
     * 注意断言方向——**不是**要求不命中任何条目，而是要求命中对的那条。
     * 这条题有明确的意图槽（react-understanding），命中 `e-react` 是正确行为；
     * 事故的实质是「命中了话题不沾边的 e-weak」，所以真正的守卫是
     * `via === 'intent'` 且 `entryId !== 'e-weak'`。
     */
    const reactHit = findKbMatch('你对 React 有什么认识？', [prodKb], PROD_IDS, {
      enableBM25: DEFAULT_ENABLE_BM25
    })
    expect(reactHit?.entryId).toBe('e-react')
    expect(reactHit?.via).toBe('intent')

    // 事故 2：问 Flutter 迁移计划，答成 React 原理（长问题对短标题反向覆盖率高）
    // 这条没有意图槽，精确通道也不该命中——一旦命中就会复现「答成另一道题」
    const flutter =
      'JD 提到了 Flutter 开发。你之前主要用的是 React，如果现在让你花两周时间去接一个 Flutter 移动端的需求，你会怎么制定这个技术跨越的计划？'
    const n = normalizeInterviewQuery(flutter)
    expect(
      findKbMatch(n.promptText, [prodKb], PROD_IDS, {
        enableBM25: DEFAULT_ENABLE_BM25,
        role: 'frontend',
        normalizedQuery: n.normalized
      })
    ).toBeNull()

    // 事故 3：寒暄题被知识库劫持
    expect(
      findKbMatch('你平时有什么爱好？', [prodKb], PROD_IDS, { enableBM25: DEFAULT_ENABLE_BM25 })
    ).toBeNull()
  })

  it('默认配置下同义改写召不回 —— 这是关闭 BM25 的已知代价，不是缺陷', () => {
    /**
     * 「大面积的 key 一起失效」应当命中标题为「缓存雪崩」的条目，
     * 但标题一个字都不沾，只能靠 BM25 的正文反向投影。
     *
     * 关掉 BM25 之后这条必然返回 null。把它写成断言而不是留白，是为了
     * 以后有人问「为什么这条召不回」时，答案在测试里：
     * 这是**用召回换准确率的主动取舍**，不是阈值配错。
     * 想改回去，路径是打开 `DEFAULT_ENABLE_BM25` 并重跑 A/B，
     * 而不是去动精确通道的覆盖率阈值——那样会把「差一个字就漏判」的事故带回来。
     */
    expect(
      findKbMatch('大面积的 key 一起失效，怎么避免数据库被打穿？', [prodKb], PROD_IDS, {
        enableBM25: DEFAULT_ENABLE_BM25
      })
    ).toBeNull()

    // 对照：同样的知识库、显式开启 BM25，这条是能召回的（能力确实存在，只是默认不用）
    expect(
      findKbMatch('大面积的 key 一起失效，怎么避免数据库被打穿？', [prodKb], PROD_IDS, {
        enableBM25: true
      })?.entryId
    ).toBe('e-av')
  })
})
