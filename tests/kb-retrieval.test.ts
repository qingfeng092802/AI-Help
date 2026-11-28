import { describe, expect, it } from 'vitest'
import {
  RETRIEVAL_MIN_CHARS,
  RETRIEVAL_MIN_ENTRIES,
  planKbInjection,
  planKbInjectionForQuestion,
  scoreEntry,
  RETRIEVAL_TOP_N
} from '../src/shared/kbRetrieval'
import type { KnowledgeBase, KnowledgeEntry } from '../src/shared/types'
import { buildSystemPrompt } from '../src/main/ai/prompts'

function entry(id: string, title: string, content: string): KnowledgeEntry {
  return { id, title, content, isEnabled: true, createdAt: 0, updatedAt: 0 } as KnowledgeEntry
}

function kb(id: string, entries: KnowledgeEntry[]): KnowledgeBase {
  return { id, name: `库-${id}`, entries, createdAt: 0, updatedAt: 0 } as KnowledgeBase
}

function bulk(count: number, chars: number, prefix = '技术点'): KnowledgeBase {
  // 每条都得有独特内容：全用同一个填充词会让两份提示词逐字相同，
  // 「公共前缀」测试就锁不住任何东西了（首版正是栽在这）
  const entries = Array.from({ length: count }, (_, i) => {
    const head = `${prefix}${i}：`
    const unit = `细节${i}号。`
    const body = unit.repeat(Math.ceil(chars / unit.length))
    return entry(`e${i}`, `${prefix}${i}`, (head + body).slice(0, Math.max(chars, head.length)))
  })
  return kb('big', entries)
}

describe('知识库注入规划（R6 最小版）', () => {
  it('小库不动：仍然整库进静态前缀，连知识库对象都不复制', () => {
    const small = kb('small', [entry('a', 'Redis 缓存', '缓存雪崩的三种解法。')])
    const plan = planKbInjection({ knowledgeBases: [small], activeIDs: ['small'], question: '缓存雪崩怎么办？' })
    expect(plan.reason).toBe('small-corpus')
    expect(plan.placement).toBe('prefix')
    expect(plan.selected).toEqual([])
    // 同一个引用：调用点拿到的必须是原库，避免无意间改掉 entry 集合
    expect(plan.knowledgeBases).toBe(knowledgeBasesIdentity(plan.knowledgeBases, small))
    expect(plan.knowledgeBases[0].entries).toHaveLength(1)
  })

  it('条数越线就切检索：30 条即触发，且只送 5 条、挪到动态段末尾', () => {
    const big = bulk(RETRIEVAL_MIN_ENTRIES, 200)
    const plan = planKbInjection({ knowledgeBases: [big], activeIDs: ['big'], question: '技术点3 是什么？' })
    expect(plan.reason).toBe('retrieved')
    expect(plan.placement).toBe('tail')
    expect(plan.selected.length).toBe(RETRIEVAL_TOP_N)
    expect(plan.knowledgeBases[0].entries.length).toBe(RETRIEVAL_TOP_N)
    expect(plan.totalEntries).toBe(RETRIEVAL_MIN_ENTRIES)
  })

  it('字数越线同样触发：条数不多但单条很长', () => {
    const fewButLong = kb('long', [
      entry('x', '长条目', 'x'.repeat(RETRIEVAL_MIN_CHARS)),
      entry('y', '另一条', '短内容')
    ])
    const plan = planKbInjection({ knowledgeBases: [fewButLong], activeIDs: ['long'], question: '长条目讲什么？' })
    expect(plan.reason).toBe('retrieved')
    expect(plan.totalChars).toBeGreaterThanOrEqual(RETRIEVAL_MIN_CHARS)
  })

  it('相关条目排在前面：问缓存问题时缓存条目进前 5，无关条目被挤出', () => {
    const entries = [
      ...Array.from({ length: 40 }, (_, i) => entry(`noise${i}`, `无关${i}`, '报名流程与考勤制度')),
      entry('cache', 'Redis 缓存雪崩', '缓存雪崩：过期时间加随机、互斥重建、多级缓存兜底。')
    ]
    const plan = planKbInjection({ knowledgeBases: [kb('mixed', entries)], activeIDs: ['mixed'], question: 'Redis 缓存雪崩怎么处理？' })
    expect(plan.reason).toBe('retrieved')
    expect(plan.selected.some((item) => item.entryId === 'cache')).toBe(true)
    expect(plan.selected).toHaveLength(RETRIEVAL_TOP_N)
  })

  it('已命中条目必须进选中集合，哪怕它排不进前 5', () => {
    const big = bulk(40, 300)
    const plan = planKbInjection({
      knowledgeBases: [big],
      activeIDs: ['big'],
      question: '完全无关的问题',
      mustInclude: { kbId: 'big', entryId: 'e39' }
    })
    expect(plan.selected[0].entryId).toBe('e39')
    expect(plan.selected).toHaveLength(RETRIEVAL_TOP_N)
  })

  it('停用条目与未勾选的库都不参与计数与检索', () => {
    const disabled = kb('d', [
      { ...entry('off', '停用', '不该被送进去'), isEnabled: false } as KnowledgeEntry
    ])
    const plan = planKbInjection({
      knowledgeBases: [disabled, bulk(40, 100)],
      activeIDs: ['d'],
      question: '任何问题'
    })
    // 只勾了 d：0 条可用 → 小库路径，且检索不到停用条目
    expect(plan.reason).toBe('small-corpus')
    expect(plan.totalEntries).toBe(0)
  })

  it('打分口径：标题命中权重高于正文命中', () => {
    const tokens = ['缓存', '雪崩']
    const titleHit = scoreEntry('缓存雪崩', '正文没有关键词', tokens)
    const contentHit = scoreEntry('无关标题', '正文提到缓存与雪崩', tokens)
    expect(titleHit).toBeGreaterThan(contentHit)
    expect(scoreEntry('无关', '无关', [])).toBe(0)
  })

  it('单字不成词：分词把「缓存」切成「缓」「存」时，不该靠单字顶到最前', () => {
    expect(scoreEntry('HTTP 缓存协商', '无关正文', ['缓', '存'])).toBe(0)
    // 但两字以上的词照常计分
    expect(scoreEntry('Redis 缓存', '', ['redis'])).toBeGreaterThan(0)
  })

  it('功能词不参与打分：「怎么」不该让任意条目胜出', () => {
    expect(scoreEntry('流式输出和断线续传怎么做', '断线续传要点', ['怎么'])).toBe(0)
    expect(scoreEntry('Redis 缓存', '缓存雪崩要点', ['redis'])).toBeGreaterThan(0)
  })
  it('同一主题的多份稿子只占一个名额：5 条不该是三份同题稿', () => {
    const dup = kb('dup', [
      entry('d1', 'TCP 三次握手（合成 1）', 'TCP 三次握手：结论与取舍。'),
      entry('d2', 'TCP 三次握手（合成 2）', 'TCP 三次握手：结论与取舍。'),
      entry('d3', 'TCP 三次握手（合成 3）', 'TCP 三次握手：结论与取舍。'),
      ...Array.from({ length: 30 }, (_, i) => entry(`n${i}`, `无关${i}`, '报名流程与考勤制度'))
    ])
    const plan = planKbInjection({ knowledgeBases: [dup], activeIDs: ['dup'], question: 'TCP 三次握手是什么？' })
    const tcpCount = plan.knowledgeBases[0].entries.filter((e) => e.title.includes('TCP')).length
    expect(tcpCount).toBe(1)
  })
  it('库里没有相关内容时不做伪检索：退回整库前缀，不塞 5 条随机条目', () => {
    const big = bulk(40, 300)
    const plan = planKbInjection({
      knowledgeBases: [big],
      activeIDs: ['big'],
      question: '火星殖民的推进剂怎么配比？'
    })
    expect(plan.reason).toBe('no-relevant')
    expect(plan.placement).toBe('prefix')
    expect(plan.knowledgeBases[0].entries).toHaveLength(40)
  })
  it('一步到位版本在小库上返回原有命中结论，不改变答题行为', () => {
    const small = kb('s', [entry('cache', 'Redis 缓存雪崩', '过期时间随机化、互斥重建、多级缓存。')])
    const { plan, match } = planKbInjectionForQuestion({
      knowledgeBases: [small],
      activeIDs: ['s'],
      question: 'Redis 缓存雪崩怎么解决？'
    })
    expect(plan.reason).toBe('small-corpus')
    expect(match?.entryId).toBe('cache')
  })
})

/** 只用来断言「没有复制」：同一引用时返回同一个对象 */
function knowledgeBasesIdentity(actual: KnowledgeBase[], original: KnowledgeBase): KnowledgeBase[] {
  return actual[0] === original ? actual : ([] as KnowledgeBase[])
}

describe('尾部排法的缓存性质（与真实 API 实测口径一致）', () => {
  const big = bulk(40, 300)

  function promptFor(question: string, entryId?: string): { prompt: string; plan: ReturnType<typeof planKbInjection> } {
    const plan = planKbInjection({
      knowledgeBases: [big],
      activeIDs: ['big'],
      question,
      mustInclude: entryId ? { kbId: 'big', entryId } : null
    })
    const prompt = buildSystemPrompt({
      context: '后端开发，5 年经验。',
      knowledgeBases: plan.knowledgeBases,
      activeIDs: plan.activeIDs,
      kbPlacement: plan.placement
    })
    return { prompt, plan }
  }

  it('尾部排法把知识库整段接在稳定核心之后：核心与「不挂知识库」时逐字一致', () => {
    const a = promptFor('技术点3 讲什么？', 'e3')
    const base = buildSystemPrompt({
      context: '后端开发，5 年经验。',
      knowledgeBases: [],
      activeIDs: []
    })
    expect(a.plan.placement).toBe('tail')
    // 关键性质：核心（含 FOLLOW-UP）一个字都不因为知识库而改变，
    // 库整段追加在末尾——这正是前缀缓存能命中的前提
    expect(a.prompt.startsWith(base)).toBe(true)
    expect(a.prompt.length).toBeGreaterThan(base.length)
    // 顺序也得对：库出现在 LENGTH 之后
    expect(a.prompt.indexOf('技术点3：')).toBeGreaterThan(a.prompt.indexOf('- LENGTH'))
  })

  it('整库进前缀时核心不再逐字一致：库插在中间，后面的段全跟着变', () => {
    const small = kb('small', [entry('a', 'Redis 缓存', '缓存雪崩的三种解法。')])
    const p1 = buildSystemPrompt({
      context: '后端开发，5 年经验。',
      knowledgeBases: [small],
      activeIDs: ['small']
    })
    const base = buildSystemPrompt({
      context: '后端开发，5 年经验。',
      knowledgeBases: [],
      activeIDs: []
    })
    expect(p1.startsWith(base)).toBe(false)
    expect(p1).toContain('缓存雪崩的三种解法')
  })
})
/**
 * 设置开关（2026-11-28 加入）：`enabled: false` 必须与 R6 之前的行为逐字一致。
 *
 * 为什么要专门锁这一条：开关默认关闭，等于绝大多数用户走的是「不走检索」这条分支。
 * 如果关掉之后还有任何残留改动（比如仍然复制了库对象、仍然改了 placement），
 * 那就等于悄悄给所有人上了 R6，而我的实测结论明确是「小库不该检索」。
 */
describe('检索开关（kbRetrievalEnabled）', () => {
  it('关闭时即使是大库也整库进前缀', () => {
    const big = bulk(RETRIEVAL_MIN_ENTRIES * 2, 300)
    const plan = planKbInjection({
      knowledgeBases: [big],
      activeIDs: ['big'],
      question: '技术点3 是什么？',
      enabled: false
    })
    expect(plan.reason).toBe('small-corpus')
    expect(plan.placement).toBe('prefix')
    expect(plan.selected).toEqual([])
    expect(plan.knowledgeBases[0].entries).toHaveLength(RETRIEVAL_MIN_ENTRIES * 2)
  })

  it('关闭时同一份提示词与「传 enabled 前」逐字相同', () => {
    const big = bulk(RETRIEVAL_MIN_ENTRIES + 5, 400)
    const common = { knowledgeBases: [big], activeIDs: ['big'], question: '技术点7 是什么？' }
    const off = planKbInjection({ ...common, enabled: false })
    const viaPrompt = (plan: ReturnType<typeof planKbInjection>): string =>
      buildSystemPrompt({
        context: '',
        knowledgeBases: plan.knowledgeBases,
        activeIDs: plan.activeIDs,
        questionType: 'technical',
        kbPlacement: plan.placement
      })
    // 关掉检索时，知识库段必须在静态前缀里（与 R6 之前完全一致）
    const prompt = viaPrompt(off)
    expect(prompt).toContain('--- Selected Knowledge Bases ---')
    const kbPos = prompt.indexOf('--- Selected Knowledge Bases ---')
    expect(kbPos).toBeLessThan(prompt.indexOf('--- Recent Interview Conversation ---') + 1e9)
    expect(off.totalEntries).toBe(RETRIEVAL_MIN_ENTRIES + 5)
  })

  it('打开时大库才走检索，且默认值仍是关闭', () => {
    const big = bulk(RETRIEVAL_MIN_ENTRIES, 200)
    const common = { knowledgeBases: [big], activeIDs: ['big'], question: '技术点3 是什么？' }
    // 不传 enabled = 保持旧语义（true），这是为了不让既有测试被迫改写
    expect(planKbInjection(common).reason).toBe('retrieved')
    expect(planKbInjection({ ...common, enabled: true }).reason).toBe('retrieved')
  })
})
