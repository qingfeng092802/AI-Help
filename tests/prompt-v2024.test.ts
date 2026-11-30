import { IS_A } from './helpers/prompt-version'
import { describe, expect, it } from 'vitest'
import {
  buildSystemPrompt,
  FOLLOW_UP_HANDLING,
  QUESTION_TYPE_BLOCKS,
  ROLE_AND_FORMAT
} from '../src/main/ai/prompts'
import {
  charBudgetForParts,
  LENGTH_INSTRUCTIONS,
  LENGTH_TARGET_RULE,
  QUESTION_BUDGETS
} from '../src/shared/promptTypes'
import { ABORT_FILLER_LINE, findPanicCard } from '../src/shared/rescueCards'
import type { KnowledgeBase } from '../src/shared/types'

/**
 * v2.0.24「缓解过度工程化 / 提升抗压与容错」验收。
 *
 * 这一版的主题是**给规则松绑**，所以最容易写错的测试是「继续断言旧禁令还在」。
 * 这里钉的是松绑的**边界**：纯客观八股题仍然不许提简历，交叉题才放行；
 * ASR 容错不等于放弃分诊；字数放宽不等于允许切半句。
 *
 * 另外单独一组守 KV Cache：所有新规则都落在 ROLE_AND_FORMAT（常量）或
 * 动态段，staticParts 的结构和逐字内容不能被按轮输入污染。
 */

const FRONTEND_CONTEXT = [
  '目标岗位：前端工程师（自研 AI 产品+全栈培养路线）',
  '岗位描述（JD）：\n负责公司核心 AI 产品、业务系统的前端设计开发。熟练使用 React 或 Vue。',
  '候选人简历：\n精通 Python 3.12、LangGraph、FastAPI 异步后端与 SSE，沉淀 2774 条 pytest 用例。'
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

const build = (questionType: Parameters<typeof buildSystemPrompt>[0]['questionType'], extra = {}) =>
  buildSystemPrompt({
    context: FRONTEND_CONTEXT,
    knowledgeBases: [],
    activeIDs: [],
    questionType,
    ...extra
  })

describe.skipIf(!IS_A)('模块一 · 技术题解绑：只对纯客观八股题禁简历', () => {
  it('BANNED ON PURE KNOWLEDGE QUESTIONS 明确限定为纯客观题，并给出唯一例外', () => {
    const prompt = build('concept')
    expect(prompt).toContain('BANNED ON PURE KNOWLEDGE QUESTIONS')
    expect(prompt).toContain('CROSS-OVER EXCEPTION')
    expect(prompt).toContain('RDB 和 AOF 的区别')
    expect(prompt).toContain('像我之前在项目里')
    // 底线没松：纯客观题的禁用词清单还在
    expect(prompt).toContain('AgentDeck、Trinity、StackPilot')
  })

  it('那条「绝对不许把技术概念连回经历」的死板禁令已删除', () => {
    const all = ROLE_AND_FORMAT + Object.values(QUESTION_TYPE_BLOCKS).join('\n') + build('technical')
    expect(all).not.toContain('Do NOT try to connect a generic technology concept')
    expect(all).not.toContain('then and only then')
    expect(all).not.toContain('What is banned is 「我在 XX 项目里」')
  })

  it('CONTENT PRIORITY 按纯客观题 / 交叉题分流，两条指令不打架', () => {
    expect(ROLE_AND_FORMAT).toContain('For a PURE objective knowledge question')
    expect(ROLE_AND_FORMAT).toContain('CROSS-OVER EXCEPTION')
    expect(ROLE_AND_FORMAT).toContain('IGNORE my resume entirely')
    expect(QUESTION_TYPE_BLOCKS.technical).toContain('CROSS-OVER questions')
    expect(QUESTION_TYPE_BLOCKS.concept).toContain('结合你的项目')
    expect(LENGTH_INSTRUCTIONS.concept).toContain('on a cross-over question')
  })

  it('company 题的既有例外没有被技术题禁言令误伤', () => {
    const prompt = build('company')
    expect(prompt).toContain('Ground the answer in company research/JD first')
    expect(prompt).not.toContain('BANNED ACTIONS')
  })
})

describe.skipIf(!IS_A)('模块二 · ASR 噪声的语义容错', () => {
  it('ROLE_AND_FORMAT 明确要求按语义补标点与意图，不等问号', () => {
    expect(ROLE_AND_FORMAT).toContain('ASR NOISE TOLERANCE')
    expect(ROLE_AND_FORMAT).toContain('Reconstruct sentence boundaries and intent from MEANING')
    expect(ROLE_AND_FORMAT).toContain('Never decide that something is not a question')
    expect(ROLE_AND_FORMAT).toContain('你介绍一下自己再讲讲你的项目')
  })

  it('连问分诊改为语义触发，MULTI-PART COVERAGE 同步认语义并列', () => {
    expect(ROLE_AND_FORMAT).toContain('TRIGGER BY MEANING, NOT PUNCTUATION')
    expect(ROLE_AND_FORMAT).toContain('Never wait for punctuation')
    expect(ROLE_AND_FORMAT).toContain('SEVERAL PARALLEL REQUESTS recognisable from meaning alone')
    // 截断规则本身没被一起松掉
    expect(ROLE_AND_FORMAT).toContain('at most two sentences / 50 Chinese characters')
  })

  it('新规则没有引入字面问号，系统提示词全串仍过老门禁', () => {
    for (const type of ['technical', 'concept', 'design', 'general'] as const) {
      expect(build(type)).not.toMatch(/[?？]/)
    }
  })
})

describe.skipIf(!IS_A)('模块三 · 口头禅不复用（防念经）', () => {
  it('单次回答最多一次「其实」或「说白了」，连续两答不许同一开头', () => {
    expect(ROLE_AND_FORMAT).toContain('NEVER open two consecutive answers')
    expect(ROLE_AND_FORMAT).toContain('at most once')
    expect(ROLE_AND_FORMAT).toContain('Every answer must CHANGE its opening move')
    expect(ROLE_AND_FORMAT).toContain('give the conclusion directly, set the scene, name the problem')
  })
})

describe.skipIf(!IS_A)('模块四 · UI 防穿帮：Alt+X 垫话 / Alt+5 短话术', () => {
  it('Alt+X 留一句能直接念出口的收尾，不是空白清屏', () => {
    expect(ABORT_FILLER_LINE).toBe('好的面试官，关于这块我先简单汇报到这里。')
    expect(ABORT_FILLER_LINE).not.toMatch(/[?？]/)
  })

  it('Alt+5 砍到两句以内，停在推导起点交给屏幕下方结构', () => {
    const card = findPanicCard(5)
    expect(card?.id).toBe('honest-switch')
    expect(card?.answer).toContain('没有深入落地过')
    expect(card?.answer).toContain('从底层架构推导')
    expect(card?.answer).toContain('我的思路是……')
    expect(card!.answer.length).toBeLessThanOrEqual(40)
  })
})

describe.skipIf(!IS_A)('模块五 · 字数弹性：330 / 550 与自然收尾', () => {
  it('两档上限与 token 下限同步上调，1.2 倍缓冲落地', () => {
    expect(QUESTION_BUDGETS.technical.maxChars).toBe(330)
    expect(QUESTION_BUDGETS.design.maxChars).toBe(550)
    for (const type of ['technical', 'design'] as const) {
      expect(QUESTION_BUDGETS[type].minTokens).toBeGreaterThanOrEqual(
        QUESTION_BUDGETS[type].maxChars * 2
      )
    }
  })

  it('LENGTH 行同步，口径（目标而非硬上限）统一由 LENGTH_TARGET_RULE 承担', () => {
    expect(LENGTH_INSTRUCTIONS.technical).toContain('≤330 Chinese characters')
    expect(LENGTH_INSTRUCTIONS.design).toContain('≤550 Chinese characters')
    // 2026-11-30：TARGET 口径从逐条字数行里抽出来，只在 LENGTH_TARGET_RULE 维护一次。
    // 逐条仍然只写「目标是多少」，不再各自重复「软参考 / 不许切半句」。
    expect(LENGTH_TARGET_RULE).toContain('结构完整优先')
    expect(LENGTH_TARGET_RULE).toContain('绝不写半句')
    for (const type of ['technical', 'design'] as const) {
      expect(LENGTH_INSTRUCTIONS[type]).toContain('- LENGTH TARGET:')
      // 拼进提示词时，规则行在字数行**之前**——模型先读口径，再读数字
      const built = build(type)
      expect(built.indexOf('A LENGTH TARGET is a target')).toBeGreaterThan(-1)
      expect(built.indexOf('A LENGTH TARGET is a target')).toBeLessThan(
        built.indexOf(`- LENGTH TARGET: ≤${type === 'technical' ? 330 : 550}`)
      )
    }
    expect(ROLE_AND_FORMAT).toContain('Never cut a sentence in half')
    expect(ROLE_AND_FORMAT).toContain('Every LENGTH cap below is a SOFT REFERENCE')
    expect(build('technical')).toContain('≤330')
    expect(build('design')).toContain('≤550')
  })

  it('多分项派生预算跟着 base 抬，640 天花板仍是念得完的保护线', () => {
    expect(charBudgetForParts('design', 3)).toBe(570)
    expect(charBudgetForParts('design', 5)).toBe(610)
    expect(charBudgetForParts('technical', 5)).toBe(640)
    expect(charBudgetForParts('design', 3, true)).toBe(630)
  })
})

describe.skipIf(!IS_A)('验收 · KV Cache 静态前缀依然稳定', () => {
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

  it('五段顺序仍是 角色 → 背景 → 岗位视角 → 知识库 → 追问处理', () => {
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
  })

  it('只改动态输入（题型 / 历史 / 内置资料 / 分档）时前缀逐字一致', () => {
    const variants = [
      buildSystemPrompt({
        context: FRONTEND_CONTEXT,
        knowledgeBases: KB,
        activeIDs: ['kb1'],
        questionType: 'design',
        recentTurns: [
          {
            id: 't1',
            question: 'Q1',
            answer: 'A1',
            actualSpokenAnswer: '我实际说的是完全另一套东西',
            truthSource: 'manual_override',
            createdAt: 1
          } as never
        ]
      }),
      buildSystemPrompt({
        context: FRONTEND_CONTEXT,
        knowledgeBases: KB,
        activeIDs: ['kb1'],
        questionType: 'behavioral',
        register: 'hr_daily',
        presetTip: { title: '被质疑没准备过', content: '先承认，再给最近一次真实交付。' } as never
      })
    ]
    for (const prompt of variants) {
      expect(prefixOf(prompt)).toBe(prefix)
      expect(prefixOf(prompt)).not.toMatch(/GROUND TRUTH OVERRIDE|候选人实际口述|Answer within 100/)
    }
  })

  it('本版新增的按题型内容全在动态段，没有混进静态前缀', () => {
    // FOLLOW_UP_HANDLING 里本来就有一句 "HARD LENGTH CAP"，是静态段的老内容；
    // 要排除的是按题型注入的那一行 "- LENGTH TARGET: ≤330 / ≤550"。
    expect(prefix).not.toContain('BANNED ACTIONS')
    expect(prefix).not.toContain('QUESTION TYPE —')
    expect(prefix).not.toContain('- LENGTH TARGET:')
    expect(prefix).not.toContain('CROSS-OVER questions')
    expect(basePrompt).toContain('BANNED ON PURE KNOWLEDGE QUESTIONS')
    expect(basePrompt).toContain('- LENGTH TARGET: ≤330')
    expect(basePrompt).toContain('CROSS-OVER questions')
  })
})
