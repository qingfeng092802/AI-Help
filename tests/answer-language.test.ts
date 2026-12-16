/**
 * 回答语言：显式请求检测 / 说话语言判定 / 会话内持久切换。
 *
 * 用例逐条移植自上游 `AnswerLanguageTests.cs`（v1.4.1）。
 * 代价不对称：漏判 → 面试官明明说了「用英文」却仍用中文答；误判 → 一句
 * 正常自我介绍被强行换成英文。所以两个方向都要钉住。
 */
import { describe, expect, it } from 'vitest'
import {
  AUTO_ANSWER_LANGUAGE,
  answerLanguageLine,
  createAnswerLanguageState,
  detectRequestedAnswerLanguage,
  detectSpokenLanguage,
  resolveAnswerLanguage
} from '../src/shared/answerLanguage'

describe('detectRequestedAnswerLanguage', () => {
  it.each([
    ['请用英文做个自我介绍', 'en-US'],
    ['你能用英语介绍一下你自己吗', 'en-US'],
    ['来一段英文自我介绍吧', 'en-US'],
    ['Could you introduce yourself in English?', 'en-US'],
    ['Can you answer that in Chinese?', 'zh-CN'],
    ['好，那我们换回中文吧，说说你的项目', 'zh-CN']
  ])('%s → %s', (question, expected) => {
    expect(detectRequestedAnswerLanguage(question)?.languageCode).toBe(expected)
  })

  it.each([
    '请做个自我介绍',
    '你用英文写过论文吗',
    '你的英语水平怎么样',
    'Tell me about yourself.',
    ''
  ])('不判为语言请求：%s', (question) => {
    expect(detectRequestedAnswerLanguage(question)).toBeNull()
  })

  it('「接下来用英文」标记为持久切换', () => {
    const req = detectRequestedAnswerLanguage('好，接下来用英文聊吧')
    expect(req).toEqual({ languageCode: 'en-US', persistent: true })
  })

  it('只这一题的要求不带持久标记', () => {
    expect(detectRequestedAnswerLanguage('请用英文做个自我介绍')?.persistent).toBe(false)
  })
})

describe('detectSpokenLanguage', () => {
  it.each([
    ['讲一下你的 React 项目', 'zh-CN'],
    ['好的', 'zh-CN'],
    ['Tell me about yourself.', 'en-US'],
    ['Tell me about your time at 腾讯', 'en-US']
  ])('%s → %s', (text, expected) => {
    expect(detectSpokenLanguage(text)).toBe(expected)
  })

  it.each(['OK', 'Why?', ''])('太短判不出：%s', (text) => {
    expect(detectSpokenLanguage(text)).toBeNull()
  })
})

describe('resolveAnswerLanguage', () => {
  it('一次性请求不改后续', () => {
    const state = createAnswerLanguageState()
    expect(resolveAnswerLanguage('zh-CN', '请用英文做个自我介绍', state).languageCode).toBe('en-US')
    expect(resolveAnswerLanguage('zh-CN', '说说你的项目', state).languageCode).toBe('zh-CN')
  })

  it('「接下来用英文」粘住，直到切回', () => {
    const state = createAnswerLanguageState()
    expect(resolveAnswerLanguage('zh-CN', '接下来用英文吧', state).languageCode).toBe('en-US')
    expect(state.sessionOverride).toBe('en-US')
    expect(resolveAnswerLanguage('zh-CN', '说说你的项目', state).languageCode).toBe('en-US')
    expect(resolveAnswerLanguage('zh-CN', '好，换回中文', state).languageCode).toBe('zh-CN')
    expect(state.sessionOverride).toBeNull()
  })

  it('auto 跟随面试官语言，短句沿用上一题', () => {
    const state = createAnswerLanguageState()
    expect(resolveAnswerLanguage(AUTO_ANSWER_LANGUAGE, '讲一下你的项目', state)).toMatchObject({
      languageCode: 'zh-CN',
      followsInterviewer: true
    })
    expect(resolveAnswerLanguage(AUTO_ANSWER_LANGUAGE, 'OK', state).languageCode).toBe('zh-CN')
    expect(resolveAnswerLanguage(AUTO_ANSWER_LANGUAGE, 'Tell me about yourself.', state).languageCode).toBe('en-US')
    expect(resolveAnswerLanguage(AUTO_ANSWER_LANGUAGE, 'Why?', state).languageCode).toBe('en-US')
  })

  it('截图文本不改语言状态（updateState=false）', () => {
    const state = createAnswerLanguageState()
    state.lastSpokenLanguage = 'zh-CN'
    resolveAnswerLanguage(AUTO_ANSWER_LANGUAGE, '请用英文解释这段代码', state, 'zh-CN', false)
    expect(state.sessionOverride).toBeNull()
    expect(state.lastSpokenLanguage).toBe('zh-CN')
  })
})

describe('answerLanguageLine', () => {
  it('默认中文含「例外」提示', () => {
    const line = answerLanguageLine('zh-CN')
    expect(line).toContain('必须用中文回答')
    expect(line).toContain('用英文做个自我介绍')
  })

  it('显式请求英文时不带「例外」', () => {
    expect(answerLanguageLine('en-US', { explicitlyRequested: true })).toContain('Use English')
  })

  it('跟随面试官时说明本题语言的来源', () => {
    expect(answerLanguageLine('zh-CN', { followsInterviewer: true })).toContain('面试官')
  })
})
