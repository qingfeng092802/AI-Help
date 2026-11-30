import { IS_A } from './helpers/prompt-version'
import { describe, expect, it } from 'vitest'
import { buildSystemPrompt, INTRO_KB_FLOOR } from '../src/main/ai/prompts'
import { charBudgetForParts, LENGTH_INSTRUCTIONS, QUESTION_BUDGETS } from '../src/shared/promptTypes'

/**
 * 自我介绍字数（2026-11-09 用户指定「还是太少，多一些」）。
 *
 * 改前：硬上限 350，提示词写「90 秒版 300–350」，两场真实面试都输出 339/340 字
 * ——模型是照着上限写的，不是偷懒。
 * 改后：上限 1250、目标 1100–1200（用户标准稿实测 1212 字），五段：开场与基本信息 / 项目一二三 / 匹配三点 / 短板 / 收尾。
 */

describe.skipIf(!IS_A)('预算表', () => {
  it('intro 上限 1250、目标区间写进提示词', () => {
    expect(QUESTION_BUDGETS.intro.maxChars).toBe(1250)
    expect(LENGTH_INSTRUCTIONS.intro).toContain('≤1250')
    expect(LENGTH_INSTRUCTIONS.intro).toContain('1100-1200')
  })

  it('minTokens 仍满足 maxChars × 2 的安全线', () => {
    for (const type of Object.keys(QUESTION_BUDGETS) as Array<keyof typeof QUESTION_BUDGETS>) {
      const budget = QUESTION_BUDGETS[type]
      if (budget.maxChars === 0) continue
      expect(budget.minTokens).toBeGreaterThanOrEqual(budget.maxChars * 2)
    }
  })

  it('多分项题不会把 intro 预算算回去', () => {
    expect(charBudgetForParts('intro', 2)).toBeGreaterThanOrEqual(1250)
  })
})

describe.skipIf(!IS_A)('提示词', () => {
  it('四段结构出现在 intro 题型块里', () => {
    const prompt = buildSystemPrompt({ context: '', knowledgeBases: [], activeIDs: [], questionType: 'intro' })
    expect(prompt).toContain('1100-1200')
    // 用户指定的五段：开场与基本信息 / 项目一二三 / 匹配三点 / 坦诚短板 / 收尾
    for (const part of ['开场与基本信息', '项目一', '岗位匹配三点', '坦诚短板与收尾']) {
      expect(prompt).toContain(part)
    }
    // 开头允许「面试官好」，短板必须具体
    expect(prompt).toContain('面试官好')
    expect(prompt).toContain('短板必须具体到一个能力')
    // 旧的三段版本不应再出现
    expect(prompt).not.toContain('90-second version (~300-350 characters)')
  })

  it('命中知识库时下限抬到 450，而不是条目自己的 289', () => {
    const prompt = buildSystemPrompt({
      context: '',
      knowledgeBases: [],
      activeIDs: [],
      questionType: 'intro',
      kbFocus: { entryTitle: '做一个自我介绍', entryChars: 289 }
    })
    expect(prompt).toContain(`at least ${INTRO_KB_FLOOR}`)
    expect(prompt).not.toContain('at least 289')
  })

  it('明确要简短版时回落到 250，且不被知识库保底盖掉', () => {
    const prompt = buildSystemPrompt({
      context: '',
      knowledgeBases: [],
      activeIDs: [],
      questionType: 'intro',
      kbFocus: { entryTitle: '做一个自我介绍', entryChars: 289 },
      shortVersion: true
    })
    expect(prompt).toContain('within 750 Chinese characters')
    expect(prompt).not.toContain(`at least ${INTRO_KB_FLOOR}`)
  })

  it('非 intro 题型不受短版分支影响', () => {
    const prompt = buildSystemPrompt({
      context: '',
      knowledgeBases: [],
      activeIDs: [],
      questionType: 'technical',
      shortVersion: true
    })
    // v2.0.24：technical 上限 280 → 330，短版分支不覆盖题型默认字数行
    expect(prompt).toContain('≤330')
  })
})
