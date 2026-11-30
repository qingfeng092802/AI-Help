import { IS_A } from './helpers/prompt-version'
import { describe, expect, it } from 'vitest'
import {
  buildQuestionPrompt,
  buildSystemPrompt,
  FOLLOW_UP_HANDLING,
  QUESTION_TYPE_BLOCKS,
  ROLE_AND_FORMAT
} from '../src/main/ai/prompts'
import {
  classifyQuestionType,
  LENGTH_INSTRUCTIONS,
  LENGTH_TARGET_RULE,
  QUESTION_BUDGETS
} from '../src/shared/promptTypes'
import type { KnowledgeBase } from '../src/shared/types'

/**
 * v2.0.23「Prompt 终极调优 + 实战防翻车补丁」验收。
 *
 * 这里钉的全是**离线判据**：真实模型每次生成都会飘，但提示词里的门禁不能飘。
 * 用户要的两条「生成内容级」结论（回答有口语过渡 / 不含 Trinity、nDCG）
 * 无法靠单测证明模型会听话，只能由真实模型实测存档复核；本文件负责证明
 * 「该注入的约束确实注入了、且没把 KV 静态前缀弄脏」。
 */

const HUMAN_QUESTION = '说说你对前端性能优化的理解'
const REDIS_QUESTION = 'Redis 持久化 RDB 和 AOF 的区别'

const FRONTEND_CONTEXT = [
  '目标岗位：前端工程师（自研 AI 产品+全栈培养路线）',
  '岗位描述（JD）：\n负责公司核心 AI 产品、业务系统的前端设计开发。熟练使用 React 或 Vue，关注交互细节和用户体验。',
  '候选人简历：\n精通 Python 3.12、LangGraph、FastAPI 异步后端与 SSE，沉淀 2774 条 pytest 用例。',
  '公司名称：比特鹰（深圳）科技有限公司'
].join('\n\n')

const KB: KnowledgeBase[] = [
  {
    id: 'kb1',
    name: '测试库',
    desc: '',
    createdAt: 1,
    updatedAt: 1,
    entries: [
      {
        id: 'e1',
        title: '启用条目',
        content: '内容A',
        source: 'manual',
        createdAt: 1,
        updatedAt: 1,
        isEnabled: true
      }
    ]
  }
]

describe.skipIf(!IS_A)('模块四 · 人味测试：说说你对前端性能优化的理解', () => {
  it('判为通用题并给到 250 字档，不再被 200 字压成提纲', () => {
    const type = classifyQuestionType({ text: HUMAN_QUESTION })
    expect(type).toBe('general')
    expect(QUESTION_BUDGETS.general.maxChars).toBe(250)
    expect(QUESTION_BUDGETS.technical.maxChars).toBe(330)
    expect(QUESTION_BUDGETS.design.maxChars).toBe(550)
    expect(LENGTH_INSTRUCTIONS.general).toContain('≤250 Chinese characters')
    expect(LENGTH_INSTRUCTIONS.technical).toContain('≤330 Chinese characters')
    // 「删除死板下限」是这次的核心：字数按问题深度自然展开，而不是先凑够一段
    expect(LENGTH_INSTRUCTIONS.general).toContain('There is no floor')
    expect(LENGTH_INSTRUCTIONS.technical).toContain('There is no floor')
    expect(LENGTH_INSTRUCTIONS.general).not.toContain('Aim for')
    expect(LENGTH_INSTRUCTIONS.technical).not.toContain('Aim for')
    // v2.0.24：上限是软参考，逻辑没讲完要自然收尾，不许切半句
    // v2.0.29：这句话从逐条字数行挪到 LENGTH_TARGET_RULE，全题型共享一份口径
    expect(LENGTH_TARGET_RULE).toContain('A LENGTH TARGET is a target, not a hard cut')
    expect(LENGTH_TARGET_RULE).toContain('结构完整优先')
    expect(LENGTH_TARGET_RULE).toContain('绝不写半句')
    expect(buildSystemPrompt({
      context: '',
      knowledgeBases: [],
      activeIDs: [],
      questionType: 'technical'
    })).toContain(LENGTH_TARGET_RULE)
  })

  it('系统提示词注入口语过渡、设问句与 15 字开场缓冲', () => {
    const prompt = buildSystemPrompt({
      context: FRONTEND_CONTEXT,
      knowledgeBases: [],
      activeIDs: [],
      questionType: 'general'
    })
    expect(prompt).toContain('spoken connectives')
    for (const phrase of ['「其实」', '「我个人觉得」', '「另外一点是」', '「第一点」']) {
      expect(prompt).toContain(phrase)
    }
    // 「禁用首先/其次」的绝对规则已降级为语气建议
    expect(ROLE_AND_FORMAT).toContain('「首先/其次」 is not banned')
    expect(ROLE_AND_FORMAT).toContain('avoid written-register words')
    // 允许答案中间的设问，但仍不允许把问题抛回给面试官
    expect(prompt).toContain('Mid-answer rhetorical questions ARE allowed')
    expect(prompt).toContain('at most 15 characters of framing')
    expect(prompt).toContain('Never END with a question to the interviewer')
    // 提示词全串不得含问号：这是 KV 静态前缀的老门禁，新设问示例用无问号写法
    expect(prompt).not.toMatch(/[?？]/)
  })

  it('首句不再强制量化指标，Few-Shot 换成口语范例', () => {
    const technicalPrompt = buildSystemPrompt({
      context: '',
      knowledgeBases: [],
      activeIDs: [],
      questionType: 'technical'
    })
    expect(technicalPrompt).toContain('FIRST SENTENCE (every question type except self-introduction)')
    expect(technicalPrompt).not.toContain('must contain one real result metric')
    expect(technicalPrompt).toContain('quantified details belong in the second or third sentence')
    expect(QUESTION_TYPE_BLOCKS.technical).toContain('这题其实挺典型的')
    // v2.0.27：范例换成虚拟 DOM，因为八股块的结构改成了
    // 「大白话本质 → 不用它会出什么事故 → 底层机制 → 项目里怎么落地」
    expect(QUESTION_TYPE_BLOCKS.technical).toContain('Diff 只比较变化节点')
    expect(QUESTION_TYPE_BLOCKS.general).toContain('我平时花时间最多的地方')
  })

  it('单题不套分点骨架（防干瘪提纲），题面原文完整进入用户消息', () => {
    const type = classifyQuestionType({ text: HUMAN_QUESTION })
    const userPrompt = buildQuestionPrompt(HUMAN_QUESTION, 'zh-CN', 'python', type)
    expect(userPrompt).toContain(HUMAN_QUESTION)
    expect(userPrompt).not.toContain('REQUIRED PARTS')
    expect(userPrompt).not.toContain('MANDATORY FORMAT')
    expect(userPrompt).not.toContain('Sentence cap per point')
  })

  it('连问分诊规则进了固定前缀，三问以上不许逐题长篇', () => {
    expect(ROLE_AND_FORMAT).toContain('RAPID-FIRE TRIAGE')
    expect(ROLE_AND_FORMAT).toContain('at most two sentences / 50 Chinese characters')
    // v2.0.24：触发靠语义，不再等标点
    expect(ROLE_AND_FORMAT).toContain('TRIGGER BY MEANING, NOT PUNCTUATION')
  })
})

describe.skipIf(!IS_A)('模块四 · 解绑测试：Redis 持久化 RDB 和 AOF 的区别', () => {
  it('判为客观知识题，并注入默认禁提项目名的禁言令', () => {
    const type = classifyQuestionType({ text: REDIS_QUESTION })
    expect(type).toBe('concept')
    const prompt = buildSystemPrompt({
      context: FRONTEND_CONTEXT,
      knowledgeBases: [],
      activeIDs: [],
      questionType: type
    })
    expect(prompt).toContain('OBJECTIVE KNOWLEDGE (DIRECT)')
    expect(prompt).toContain('BANNED ON PURE KNOWLEDGE QUESTIONS')
    expect(prompt).toContain('AgentDeck、Trinity、StackPilot')
    expect(prompt).toContain('严禁提任何自研项目名')
    expect(prompt).toContain('例子用行业案例')
    // v2.0.24：禁言令只对「纯客观八股题」生效，交叉题有明确例外
    expect(prompt).toContain('只讲行业通用机制与工程手段')
    expect(prompt).toContain('唯一例外')
    expect(prompt).toContain('语料规模、nDCG 变化与成本口径')
    // 纯客观题仍然完全忽略简历，这条底线没松
    expect(prompt).toContain('CONTENT PRIORITY')
    expect(prompt).toContain('IGNORE my resume entirely')
  })

  it('正面题型块只讲技术本身，不再引导回候选人项目', () => {
    expect(QUESTION_TYPE_BLOCKS.technical).toContain('Answer the TECHNOLOGY ITSELF')
    expect(QUESTION_TYPE_BLOCKS.technical).toContain('INDUSTRY examples')
    expect(QUESTION_TYPE_BLOCKS.technical).not.toContain('可以在结尾提一句我的项目')
    // v2.0.24：删掉「then and only then」这类绝对禁令，交叉题允许带落地经验
    expect(QUESTION_TYPE_BLOCKS.technical).not.toContain('then and only then')
    expect(QUESTION_TYPE_BLOCKS.technical).toContain('CROSS-OVER questions')
    expect(QUESTION_TYPE_BLOCKS.concept).toContain('Answer the technology itself, not my resume')
    expect(QUESTION_TYPE_BLOCKS.concept).toContain('结合你的项目')
  })

  it('禁用词只出现在禁令示例里，不混进正面指令（离线可判的部分）', () => {
    const positiveInstructions = [ROLE_AND_FORMAT, QUESTION_TYPE_BLOCKS.technical, QUESTION_TYPE_BLOCKS.concept]
      .join('\n')
      .split('\n')
      .filter((line) => !line.includes('BANNED ACTIONS'))
      .join('\n')
    expect(positiveInstructions).not.toContain('Trinity')
    expect(positiveInstructions).not.toContain('nDCG')
  })
})

describe.skipIf(!IS_A)('模块四 · KV Cache 前 5 段静态前缀未被破坏', () => {
  const prefixOf = (prompt: string): string => {
    const at = prompt.lastIndexOf(FOLLOW_UP_HANDLING)
    return at > 0 ? prompt.slice(0, at + FOLLOW_UP_HANDLING.length) : ''
  }

  const basePrompt = buildSystemPrompt({
    context: FRONTEND_CONTEXT,
    knowledgeBases: KB,
    activeIDs: ['kb1'],
    questionType: 'technical'
  })
  const prefix = prefixOf(basePrompt)

  it('五段固定内容按 角色 → 背景 → 岗位视角 → 知识库 → 追问处理 的顺序排列', () => {
    const anchors = [
      '你是一名拥有 5 年以上经验的资深 AI 全栈架构师',
      '--- My Background, Target Role, and Company Research ---',
      'ROLE LENS',
      '--- Selected Knowledge Bases ---',
      'FOLLOW-UP HANDLING'
    ]
    let cursor = -1
    for (const anchor of anchors) {
      const at = prefix.indexOf(anchor)
      expect(at, `静态前缀里缺少 ${anchor}`).toBeGreaterThan(cursor)
      cursor = at
    }
    expect(prefix.startsWith(ROLE_AND_FORMAT)).toBe(true)
    expect(prefix.endsWith(FOLLOW_UP_HANDLING)).toBe(true)
    expect(prefix.length).toBeGreaterThan(1000)
  })

  it('只改动态输入时前缀逐字一致，且不混入按轮注入的标记', () => {
    const variants = [
      buildSystemPrompt({
        context: FRONTEND_CONTEXT,
        knowledgeBases: KB,
        activeIDs: ['kb1'],
        questionType: 'behavioral',
        recentTurns: [
          {
            id: 't1',
            question: 'Q1',
            answer: 'A1',
            actualSpokenAnswer: '实际口述内容在这里，足够具体足够长',
            truthSource: 'manual_override',
            createdAt: 1
          } as never
        ]
      }),
      buildSystemPrompt({
        context: FRONTEND_CONTEXT,
        knowledgeBases: KB,
        activeIDs: ['kb1'],
        questionType: 'design',
        presetTip: { title: '被质疑没准备过', content: '先承认，再给最近一次真实交付。' } as never
      })
    ]
    for (const prompt of variants) {
      const variantPrefix = prefixOf(prompt)
      expect(variantPrefix).toBe(prefix)
      expect(variantPrefix).not.toMatch(/GROUND TRUTH OVERRIDE|AMBIGUOUS FOLLOW-UP GUARD|候选人实际口述/)
    }
  })
})
