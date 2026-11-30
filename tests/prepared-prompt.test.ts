import { IS_A } from './helpers/prompt-version'
import { describe, expect, it } from 'vitest'
import { buildSystemPrompt } from '../src/main/ai/prompts'
import { buildPreparedBlock } from '../src/shared/preparedAnswers'
import type { KnowledgeBase } from '../src/shared/types'

/**
 * 预置答案接进提示词后的**位置与隔离性**检查。
 *
 * 这类断言以前吃过亏：只测「包含某句话」查不出「被拼到了会打断缓存的位置」
 * 或「没开功能时提示词变了」。所以这里锁三件事：
 *  1. 不传 `preparedBlock` 时，提示词与传空串**逐字相同**（零影响）；
 *  2. 传了之后，段落落在**动态段**（固定前缀一字不改，DeepSeek 前缀缓存不受损）；
 *  3. 段落出现在 LENGTH 行之前 —— HOW TO USE 里那句「覆盖上面的长度要求」才能生效。
 */

const kb: KnowledgeBase = {
  id: 'kb-1',
  name: '自我介绍',
  entries: [
    {
      id: 'e1',
      title: '请做一下自我介绍',
      content: '我是张三，五年后端经验，主要做交易系统。',
      source: 'manual',
      createdAt: 0,
      updatedAt: 0,
      isEnabled: true
    }
  ],
  createdAt: 0,
  updatedAt: 0
} as KnowledgeBase

const preparedBlock = buildPreparedBlock([
  {
    question: '请做一下自我介绍',
    answer: '我是张三，五年后端经验，主要做交易系统。',
    sourceTitle: '自我介绍'
  }
])

const base = {
  context: '--- My Background ---\n张三，后端。',
  knowledgeBases: [kb],
  activeIDs: [kb.id],
  questionType: 'intro' as const
}

describe.skipIf(!IS_A)('预置答案段在提示词里的位置', () => {
  it('不传 preparedBlock 与传空串，提示词逐字相同 —— 不开功能时零影响', () => {
    const without = buildSystemPrompt(base)
    const empty = buildSystemPrompt({ ...base, preparedBlock: '' })
    expect(empty).toBe(without)
  })

  it('传了之后固定前缀一字不改（段落只在动态段）—— DeepSeek 前缀缓存不受损', () => {
    const without = buildSystemPrompt(base)
    const withPrepared = buildSystemPrompt({ ...base, preparedBlock })
    // 取到知识库段结束的位置作为前缀边界：它之后的 FOLLOW-UP 也是固定前缀的一部分
    const marker = '--- Selected Knowledge Bases ---'
    const prefixLength = without.indexOf(marker) >= 0 ? without.length : 0
    expect(prefixLength).toBeGreaterThan(0)
    // 前缀（静态段）在两次构建里必须完全相同
    const staticTail = 'These are MY prepared answers.'
    const staticEnd = without.indexOf(staticTail) + staticTail.length
    expect(withPrepared.slice(0, staticEnd)).toBe(without.slice(0, staticEnd))
  })

  it('段落排在**本轮题型的字数行**之前 —— 不然「覆盖上面的长度要求」这句就说不通', () => {
    const withPrepared = buildSystemPrompt({ ...base, preparedBlock })
    const blockAt = withPrepared.indexOf("--- Candidate's Prepared Answers ---")
    // 固定前缀里也有一句 "HARD LENGTH CAP"（Follow-ups 那条，哈希冻结动不了），
    // 所以这里要匹配的是按题型注入的那一行 `- LENGTH TARGET:`
    const lengthAt = withPrepared.lastIndexOf('LENGTH TARGET:')
    expect(blockAt).toBeGreaterThan(-1)
    expect(lengthAt).toBeGreaterThan(-1)
    expect(blockAt).toBeLessThan(lengthAt)
  })

  it('段落内容原样进入提示词（题与答都在）', () => {
    const withPrepared = buildSystemPrompt({ ...base, preparedBlock })
    expect(withPrepared).toContain('Question: 请做一下自我介绍')
    expect(withPrepared).toContain('我是张三，五年后端经验')
    expect(withPrepared).toContain('Never mention that the answer was prepared in advance')
  })
})
