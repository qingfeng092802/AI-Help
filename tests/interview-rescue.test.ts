import { IS_A } from './helpers/prompt-version'
import { describe, expect, it } from 'vitest'
import {
  isShortFollowUpOrPrompt,
  SHORT_FOLLOWUP_WINDOW_MS
} from '../src/shared/utterances'
import { normalizeInterviewQuery } from '../src/shared/queryNormalizer'
import {
  annotateTechTerms,
  buildRescueAnswer,
  matchRescueCard,
  RESCUE_CARDS
} from '../src/shared/rescueCards'
import { isHrSmallTalk } from '../src/shared/intentRouter'
import { formatAnswerOutline } from '../src/shared/answerOutline'
import {
  classifyInterviewRegister,
  HR_DAILY_MAX_CHARS,
  TECH_DEEP_MAX_CHARS
} from '../src/shared/promptTypes'
import { buildSystemPrompt } from '../src/main/ai/prompts'

/**
 * 2026-11-10 真实 HR 初面（11/10 09:55 场，27 题）回归测试。
 *
 * 五条验收线一一对应录音里的事故：
 *   1. 短追问/催促语不顶走正在展示的答案；
 *   2. HR 自报家门不命中 400 字《自我介绍》；
 *   3. 加班单休不命中《个人技术短板》；
 *   4. 「雷特19」纠成 React 19，生僻术语给中文呼叫锚点；
 *   5. 复盘清单不再出现「，模型」「针对第二点」这类残句。
 */

function route(question: string) {
  const normalized = normalizeInterviewQuery(question).normalized
  return { normalized, card: matchRescueCard(normalized) }
}

describe('任务 1 · 短追问 / 催促语防抖', () => {
  it('三个真实催促语都被识别为同题催促', () => {
    expect(isShortFollowUpOrPrompt('嗯，有吗？')).toBe(true)
    expect(isShortFollowUpOrPrompt('有吗？还是说没有呢？')).toBe(true)
    expect(isShortFollowUpOrPrompt('学的哪一些啊？')).toBe(true)
  })

  it('录音里另外两条催促语同样拦下', () => {
    expect(isShortFollowUpOrPrompt('嗯，有有吗？还是说没有呢？')).toBe(true)
    expect(isShortFollowUpOrPrompt('有看过哪一些啊？')).toBe(true)
  })

  it('真问题绝不被误杀（物理呢 / 为什么会喜欢他们呢 / 加班怎么看）', () => {
    expect(isShortFollowUpOrPrompt('物理呢？')).toBe(false)
    expect(isShortFollowUpOrPrompt('嗯，为什么会喜欢他们呢？')).toBe(false)
    expect(isShortFollowUpOrPrompt('嗯，加班怎么看？')).toBe(false)
    expect(isShortFollowUpOrPrompt('React 19 有哪些新特性？')).toBe(false)
  })

  it('超过同题时间窗就按新题处理，不覆盖上一题', () => {
    const stale = Date.now() - SHORT_FOLLOWUP_WINDOW_MS - 1_000
    expect(isShortFollowUpOrPrompt('嗯，有吗？', stale)).toBe(false)
    expect(isShortFollowUpOrPrompt('嗯，有吗？', Date.now() - 5_000)).toBe(true)
  })

  it('空串与长句都不拦', () => {
    expect(isShortFollowUpOrPrompt('')).toBe(false)
    expect(isShortFollowUpOrPrompt('那你现在找工作会比较关注的是哪一些方面呢')).toBe(false)
  })
})

describe('任务 2 · 三个知识库伪命中根治', () => {
  /**
   * 《所在城市》卡已移除（2026-11-30 第三轮 live）：所在城市是候选人的事实，
   * 卡里替候选人猜城市三次都失败（写死「天津」/ 留白「〔城市〕」被念出来 /「按贵司办公地安排」信息量为零）。
   * 现在这类题交回模型 —— 简历 context 里有真实城市，正常生成比卡片准。
   * 这条用例改成守住「不要再被速答卡劫持」这个新契约。
   */
  it('HR 自报家门 + 城市询问命中《所在城市》，且不含任何念不出来的占位符', () => {
    const { card } = route('哎，你好，我是这个比特印的 HR 嘛。然后这一面的话就我们先线上简单聊一下，你现在的话是在哪个城市呢？')
    // 第四轮 live 试过删卡交给模型 —— 模型凭空编了「杭州」（context 里只有 JD，没有城市）。
    // 所以卡回来了，但改成「写死天津 + 跨城兜底」，且**绝不出现〔〕[]** 这类会被念出来的占位符。
    expect(card?.id).toBe('hr-city')
    const text = buildRescueAnswer(card!)
    expect(text).not.toMatch(/[〔〕\[\]]/)
    expect(text).not.toContain('4 个 MIT')
    expect(text.length).toBeGreaterThan(60)
    expect(text.length).toBeLessThan(160)
    expect(isHrSmallTalk('我是这家公司的人事你在哪个城市')).toBe(true)
  })

  it('加班和单休命中《加班与单休看法》，绝不出现 Flutter 短板自爆', () => {
    const { card } = route('嗯，那再了解一下你自己对加班和单休的看法是怎么样的呢？')
    expect(card?.id).toBe('hr-overtime')
    const text = buildRescueAnswer(card!)
    expect(text).not.toContain('Flutter')
    expect(text).not.toContain('测试覆盖率')
    expect(text).not.toContain('短板')
  })

  it('跨专业转行原因命中精简词条，不是 400 字投递岗位长文', () => {
    const { card } = route('嗯。那你之前学的是这个能源跟动力工程的吗？为什么会去做技术开发呢？')
    expect(card?.id).toBe('career-switch')
    // v2.0.38 起补了时间线与验证节点（100 题盲评 5.7 分垫底），口播长度上界抬到 180，仍远低于 400 字长文
    expect(buildRescueAnswer(card!).length).toBeLessThan(180)
  })

  it('HR 闲聊护栏兜住正则没接住的问法', () => {
    expect(isHrSmallTalk('我是这家公司的人事你在哪个城市')).toBe(true)
    expect(isHrSmallTalk('加班和单休怎么看')).toBe(true)
    expect(isHrSmallTalk('为什么没有找本专业的工作')).toBe(true)
    // 薪资 / 到岗不在护栏里：用户库里存了对应短词条，命中是对的
    expect(isHrSmallTalk('你的期望薪资是多少')).toBe(false)
  })

  it('裸「能源」不劫持真正的技术项目题', () => {
    expect(route('讲讲你做的能源调度优化项目').card).toBeNull()
    expect(isHrSmallTalk('讲讲你做的能源调度优化项目')).toBe(false)
  })

  it('归一化把公司名错字纠正为比特鹰', () => {
    expect(normalizeInterviewQuery('我是这个比特印的 HR').promptText).toContain('比特鹰')
    expect(normalizeInterviewQuery('我是这个比特因的 HR').promptText).toContain('比特鹰')
  })
})

describe('任务 3 · 提词要点与 3 秒速瞄大字报', () => {
  it('六张卡片首行都是 ≤20 字、不带 Markdown 的短句', () => {
    for (const card of RESCUE_CARDS) {
      const lead = buildRescueAnswer(card).split('\n')[0]
      expect(lead.length).toBeLessThanOrEqual(20)
      expect(lead).not.toContain('**')
      expect(lead.endsWith('。')).toBe(true)
    }
  })

  it('静态提纲原样输出，不再被机器压成残句', () => {
    const card = RESCUE_CARDS.find((item) => item.id === 'favorite-product')!
    const line = formatAnswerOutline(buildRescueAnswer(card), [...card.cues])
    expect(line).toContain('结论：微信和飞书的克制交互')
    expect(line).toContain('动作：乐观更新：点发送瞬间上屏')
    expect(line).toContain('结果：断网报错保留已输入内容')
  })

  it('第 8 题不再出现逗号开头的「，模型」残句', () => {
    const answer =
      '对，日常写前端主要用 Claude Code 和 Cursor 这两个工具。' +
      '我的标准流程分三步，先用规则文件把契约写死，再生成骨架，最后跑测试。' +
      '说白了，模型再强也会飘，关键是外面有一层确定性的规范把它框住。'
    const line = formatAnswerOutline(answer)
    expect(line).not.toContain('结论：，')
    expect(line).not.toContain('结论：，模型')
    expect(line).not.toMatch(/结论：[，,。、；;：:]/)
  })

  it('第 10 / 20 题不再出现「它核心就一句」「针对第二点」这类指代残句', () => {
    const q10 =
      '看过，最近花时间最多的是 Zustand 的源码。' +
      '它核心就一句，createStore 加闭包存一份 state，setState 时把新旧状态浅比较。' +
      '性能上最直观的区别是订阅粒度，用选择器按字段订阅时无关的组件不重渲染。'
    expect(formatAnswerOutline(q10)).not.toContain('结论：它核心就一句')

    const q20 =
      '我目前最大的短板是 Flutter 的商业项目体量还不如 Web 前端多。' +
      '针对第二点，我改成先用规范驱动的方式把最小契约跑通。' +
      '针对第一点，我利用 React 18 声明式 UI 做跨端组件映射练习。'
    const line = formatAnswerOutline(q20)
    expect(line).not.toContain('结论：针对第二点')
    expect(line).not.toContain('结论：针对第一点')
    expect(line).not.toMatch(/结论：(它|这|那|针对第)/)
  })
})

describe('任务 4 · HR 面 / 技术深水区字数分档', () => {
  it('HR 日常题走 100 字档，技术突击题走 180 字档', () => {
    expect(classifyInterviewRegister('你现在在哪个城市呢？', 'general')).toBe('hr_daily')
    expect(classifyInterviewRegister('找工作大概找了多长时间啊？', 'general')).toBe('hr_daily')
    expect(classifyInterviewRegister('有了解 React 19 新增哪些东西吗', 'technical')).toBe('tech_deep')
    expect(classifyInterviewRegister('平时有没有看过一些技术的源码', 'general')).toBe('tech_deep')
    expect(HR_DAILY_MAX_CHARS).toBe(100)
    expect(TECH_DEEP_MAX_CHARS).toBe(180)
  })

  it('自我介绍 / 项目 / 设计题不参与分档，不会被压成 100 字', () => {
    expect(classifyInterviewRegister('请介绍一下你自己', 'intro')).toBe('standard')
    expect(classifyInterviewRegister('讲讲你做过的项目', 'project')).toBe('standard')
    expect(classifyInterviewRegister('怎么设计一个限流方案', 'design')).toBe('standard')
  })

  it.skipIf(!IS_A)('register 指令只进动态段，静态前缀逐字不变且全串无问号', () => {
    const params = { context: '', knowledgeBases: [], activeIDs: [] }
    const base = buildSystemPrompt({ ...params, questionType: 'general' })
    const hr = buildSystemPrompt({ ...params, questionType: 'general', register: 'hr_daily' })
    const tech = buildSystemPrompt({ ...params, questionType: 'general', register: 'tech_deep' })

    const prefix = base.slice(0, base.indexOf('QUESTION TYPE — GENERAL'))
    expect(prefix.length).toBeGreaterThan(100)
    expect(base.startsWith(prefix)).toBe(true)
    expect(hr.startsWith(prefix)).toBe(true)
    expect(tech.startsWith(prefix)).toBe(true)

    expect(hr).toContain('Answer within 100 Chinese characters')
    expect(tech).toContain('Answer within 180 Chinese characters')
    expect(tech).toContain('乐观更新 Hook（useOptimistic）')
    expect(hr).not.toMatch(/[?？]/)
    expect(tech).not.toMatch(/[?？]/)
  })
})

describe('任务 5 · 三张救命防守词条', () => {
  it('AI 依赖质疑 / 源码 / 产品交互细节各有高优先级槽位', () => {
    expect(route('那像你简历有里提到的这些开源的项目的话，都是用 AI 去写的吗？').card?.id).toBe(
      'ai-dependency'
    )
    expect(route('那你自己平时有没有去看过一些技术的源码呢？').card?.id).toBe('source-code')
    expect(route('嗯，那有哪些产品的交互体验的细节是让你比较印象深刻的吗？').card?.id).toBe(
      'favorite-product'
    )
  })

  it('防守词条给的是能直接念的大白话，不带书面编号和问号', () => {
    for (const id of ['ai-dependency', 'source-code', 'favorite-product']) {
      const card = RESCUE_CARDS.find((item) => item.id === id)!
      const text = buildRescueAnswer(card)
      expect(text).not.toContain('**')
      expect(text).not.toMatch(/[?？]/)
      expect(text.length).toBeGreaterThan(60)
      expect(text.length).toBeLessThan(200)
    }
  })

  it('三张卡都配了静态三段提纲', () => {
    for (const id of ['ai-dependency', 'source-code', 'favorite-product']) {
      const card = RESCUE_CARDS.find((item) => item.id === id)!
      expect(card.cues).toHaveLength(3)
      expect(card.cues.every((cue) => !/^[，,。、；;：:]/.test(cue))).toBe(true)
    }
  })
})

describe('ASR 热词纠错（本场新增五组）', () => {
  it('雷特19 / 来个19 / 瑞特19 都纠成 React 19', () => {
    for (const q of ['那像你有了解这个雷特19它有新增哪些东西吗？', '来个19有什么新东西', '瑞特19呢']) {
      expect(normalizeInterviewQuery(q).promptText).toContain('React 19')
    }
  })

  it('「了解这个雷特19」前面有汉字也照常纠正（混合错词边界回归）', () => {
    const result = normalizeInterviewQuery('那像你有了解这个雷特19它有新增哪些东西吗？')
    expect(result.promptText).toContain('React 19')
    expect(result.hotwordHits.some((hit) => hit.to === 'React 19')).toBe(true)
  })

  it('Vtest / deep sick / cloud code 纠正为正确写法', () => {
    expect(normalizeInterviewQuery('210 条 Vtest 测试').promptText).toContain('Vitest')
    expect(normalizeInterviewQuery('前段时间刚出的那个 deep sick').promptText).toContain('DeepSeek')
    expect(normalizeInterviewQuery('这段时间用 cloud code 比较多').promptText).toContain('Claude Code')
  })

  it('生僻前端术语首次出现时补中文呼叫锚点，不重复注释', () => {
    const text = 'useOptimistic 让乐观更新写起来短很多，forwardRef 也不再需要。useOptimistic 可以回滚。'
    const annotated = annotateTechTerms(text)
    expect(annotated).toContain('乐观更新 Hook（useOptimistic）')
    expect(annotated).toContain('转发引用（forwardRef）')
    expect(annotated.match(/乐观更新 Hook（useOptimistic）/g)).toHaveLength(1)
  })

  it('注释幂等：模型已按指令写好中文锚点时不再嵌套一层', () => {
    // TECH_DEEP_LENGTH_LINE 明确要求模型自己写这个形式，输出侧还会再跑一次注释
    const already = '乐观更新 Hook（useOptimistic）让乐观更新写起来短很多。'
    expect(annotateTechTerms(already)).toBe(already)
    expect(annotateTechTerms(already)).not.toContain('（乐观更新 Hook')

    const once = annotateTechTerms('useOptimistic 与 forwardRef 都要念对。')
    expect(annotateTechTerms(once)).toBe(once)
  })
})

describe('本轮修复的回归：分档与多分项不打架', () => {
  it('带括号维度清单的技术题让位给 MULTI-PART 规则', () => {
    expect(
      classifyInterviewRegister('React 19 有哪些新特性（Actions、Hooks、ref）', 'concept')
    ).toBe('standard')
    // 没有分项骨架的技术突击题仍然走深水区
    expect(classifyInterviewRegister('有了解 React 19 新增哪些东西吗', 'technical')).toBe('tech_deep')
  })
})
