import { IS_A } from './helpers/prompt-version'
import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import {
  buildSystemPrompt,
  FOLLOW_UP_HANDLING,
  renderHistoryTurn,
  ROLE_AND_FORMAT
} from '../src/main/ai/prompts'
import type { ConversationTurn, KnowledgeBase } from '../src/shared/types'

/**
 * v2.0.27「竞品话术融合 + 截断残稿防污染」验收。
 *
 * 这一版只做三件不碰 KV Cache 的事：
 *   1. 三个题型块（behavioral / design / technical）换内部话术；
 *   2. 动态段 extraRules 末尾加一条「实时语音容错铁律」；
 *   3. 中断留下的半截答案不再冒充「上一轮的完整回答」。
 *
 * 所以本文件的重点是**守边界**：换了三块话术之后，前 5 段静态前缀必须
 * 一个字节都没动。用 SHA-256 钉死，而不是只断言几个锚点还在 —— 锚点式断言
 * 能容忍段内被偷偷改一句，哈希不能。
 *
 * 基线来源：改动前用 `buildSystemPrompt` + 同一份 context/KB/题型跑出的
 * 前缀（长度 17114，v2.0.26 状态）。要升级前缀时同步改这两个常量，
 * 并写清「为什么这次必须动前缀」，不能为了让测试变绿就重算。
 */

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
        title: '首屏性能',
        content: '把首屏渲染从 3.2 秒压到 1.1 秒，主要是路由级代码分割和图片懒加载。',
        source: 'resume',
        createdAt: 1,
        updatedAt: 1,
        isEnabled: true
      }
    ]
  }
]

/** v2.0.26 收尾时的前 5 段静态前缀指纹（= 本版必须保持的基线） */
const PREFIX_SHA256 = '2b116492bebf124e13b730ebf9f020a91b3fae9624818cb222802d01e40bf0f8'
const PREFIX_LENGTH = 17262

function prefixOf(prompt: string): string {
  const at = prompt.lastIndexOf(FOLLOW_UP_HANDLING)
  return at > 0 ? prompt.slice(0, at + FOLLOW_UP_HANDLING.length) : ''
}

function sha256(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex')
}

describe.skipIf(!IS_A)('v2.0.27 · 前 5 段静态前缀与改动前逐字节一致', () => {
  for (const questionType of ['technical', 'behavioral', 'design', 'intro', 'general'] as const) {
    it(`${questionType}：前缀 SHA-256 不变`, () => {
      const prompt = buildSystemPrompt({
        context: FRONTEND_CONTEXT,
        knowledgeBases: KB,
        activeIDs: ['kb1'],
        questionType
      })
      const prefix = prefixOf(prompt)
      expect(prefix.length, '前缀长度变了，说明前 5 段被改动了').toBe(PREFIX_LENGTH)
      expect(sha256(prefix)).toBe(PREFIX_SHA256)
    })
  }

  it('换了三个题型块之后，前缀里不含任何新话术', () => {
    const prompt = buildSystemPrompt({
      context: FRONTEND_CONTEXT,
      knowledgeBases: KB,
      activeIDs: ['kb1'],
      questionType: 'behavioral'
    })
    const prefix = prefixOf(prompt)
    for (const marker of [
      '反流水账法则',
      '流式缓读节奏',
      '自然开场定边界',
      '收尾必带失效模式',
      '词汇降维对齐',
      '实时语音容错铁律'
    ]) {
      expect(prefix, `「${marker}」漏进了静态前缀`).not.toContain(marker)
    }
  })

  it('前缀仍以 ROLE_AND_FORMAT 开头、FOLLOW_UP_HANDLING 结尾', () => {
    const prefix = prefixOf(
      buildSystemPrompt({ context: '', knowledgeBases: [], activeIDs: [], questionType: 'general' })
    )
    expect(prefix.startsWith(ROLE_AND_FORMAT)).toBe(true)
    expect(prefix.endsWith(FOLLOW_UP_HANDLING)).toBe(true)
  })
})

describe.skipIf(!IS_A)('v2.0.27 · 三个题型块的新话术确实进了动态段', () => {
  it('behavioral 块带取舍法则与缓读节奏', () => {
    const prompt = buildSystemPrompt({
      context: FRONTEND_CONTEXT,
      knowledgeBases: [],
      activeIDs: [],
      questionType: 'behavioral'
    })
    expect(prompt).toContain('反流水账法则')
    expect(prompt).toContain('流式缓读节奏')
    // 事实红线是行为面的底线，换话术时必须留住
    expect(prompt).toContain('行为面事实红线')
    expect(prompt).toContain('The result must be quantified')
  })

  it('design 块带开场定边界与失效模式收尾', () => {
    const prompt = buildSystemPrompt({
      context: FRONTEND_CONTEXT,
      knowledgeBases: [],
      activeIDs: [],
      questionType: 'design'
    })
    expect(prompt).toContain('自然开场定边界')
    expect(prompt).toContain('收尾必带失效模式')
    // 客观优先与简历锚点这两条老规则不能被新话术挤掉
    expect(prompt).toContain('FIRST PRINCIPLE')
    expect(prompt).toContain('CLOSING ANCHOR')
  })

  it('technical 块带四段结构与词汇降维，且仍守住纯客观题不提简历', () => {
    const prompt = buildSystemPrompt({
      context: FRONTEND_CONTEXT,
      knowledgeBases: [],
      activeIDs: [],
      questionType: 'technical'
    })
    expect(prompt).toContain('词汇降维对齐')
    expect(prompt).toContain('一句大白话本质')
    expect(prompt).toContain('Answer the TECHNOLOGY ITSELF')
    expect(prompt).toContain('CROSS-OVER questions')
  })
})

describe.skipIf(!IS_A)('v2.0.27 · 截断残稿不进下一轮历史', () => {
  const base: ConversationTurn = {
    id: 't1',
    question: '那性能这块…',
    answer: '性能这块我主要做了三件事，第一是首屏把路由拆开',
    createdAt: 1
  } as ConversationTurn

  it('isTruncated 的轮次只回放题面，残稿不出现', () => {
    const rendered = renderHistoryTurn({ ...base, isTruncated: true })
    expect(rendered).toContain('那性能这块…')
    expect(rendered).toContain('【该轮建议生成中途中断，未采用】')
    expect(rendered).not.toContain('性能这块我主要做了三件事')
    expect(rendered).not.toContain('第一是首屏把路由拆开')
  })

  it('未标记的轮次照旧回放完整答案（不误伤正常历史）', () => {
    const rendered = renderHistoryTurn(base)
    expect(rendered).toContain('性能这块我主要做了三件事')
    expect(rendered).not.toContain('未采用')
  })

  it('候选人真的口述过时，即使被标记也以口述为准', () => {
    const rendered = renderHistoryTurn({
      ...base,
      isTruncated: true,
      actualSpokenAnswer: '这段是我自己讲的原话，跟 AI 建议稿不同'
    } as ConversationTurn)
    expect(rendered).toContain('【候选人实际口述】')
    expect(rendered).toContain('这段是我自己讲的原话')
    expect(rendered).not.toContain('未采用')
  })

  it('整段提示词里看不到残稿，但能看到题面', () => {
    const prompt = buildSystemPrompt({
      context: FRONTEND_CONTEXT,
      knowledgeBases: [],
      activeIDs: [],
      questionType: 'technical',
      recentTurns: [{ ...base, isTruncated: true } as ConversationTurn]
    })
    expect(prompt).toContain('那性能这块…')
    expect(prompt).toContain('【该轮建议生成中途中断，未采用】')
    expect(prompt).not.toContain('第一是首屏把路由拆开')
  })

  it('残稿仍然占位：同一题不会被当成没问过', () => {
    const rendered = renderHistoryTurn({ ...base, isTruncated: true })
    // 题面必须在，否则模型会把下一句当新题从头再答一遍
    expect(rendered.split('\n')[0]).toBe('Interviewer: 那性能这块…')
  })
})
