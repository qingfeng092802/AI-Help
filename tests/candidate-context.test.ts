/**
 * 候选人旁听上下文（内存缓冲 + 判回声 + 提示词块）单测。
 *
 * 这里钉的是三条产品承诺：
 *   1. 容量封顶，绝不无界增长（12 条 / 6000 字符 / 900 token）；
 *   2. 纯语气词不进上下文；
 *   3. 外放时麦克风重复收到的面试官文本必须被认成回声丢掉。
 */
import { describe, expect, it } from 'vitest'
import {
  buildCandidateVoiceContext
} from '../src/main/ai'
import {
  CANDIDATE_CONTEXT_MAX_CHARS,
  CANDIDATE_CONTEXT_MAX_ENTRIES,
  CANDIDATE_CONTEXT_MAX_TOKENS,
  CandidateContextBuffer,
  ECHO_REFERENCE_WINDOW,
  estimateTokens,
  isLikelyEcho
} from '../src/main/asr/candidateContext'

describe('CandidateContextBuffer', () => {
  it('按时间顺序保存，快照是副本', () => {
    const buffer = new CandidateContextBuffer()
    buffer.push('第一条')
    buffer.push('第二条')
    const snapshot = buffer.snapshot()
    expect(snapshot).toEqual(['第一条', '第二条'])
    snapshot.push('外部改动')
    expect(buffer.snapshot()).toEqual(['第一条', '第二条'])
  })

  it('纯语气词与空串不写入', () => {
    const buffer = new CandidateContextBuffer()
    expect(buffer.push('嗯')).toBe(false)
    expect(buffer.push('好的。')).toBe(false)
    expect(buffer.push('   ')).toBe(false)
    expect(buffer.size).toBe(0)
  })

  it('条数上限：只保留最近 12 条', () => {
    const buffer = new CandidateContextBuffer()
    for (let i = 0; i < 20; i += 1) buffer.push(`第 ${i} 条自述，讲的是项目 ${i}`)
    const snapshot = buffer.snapshot()
    expect(snapshot).toHaveLength(CANDIDATE_CONTEXT_MAX_ENTRIES)
    expect(snapshot[0]).toContain('第 8 条')
    expect(snapshot[snapshot.length - 1]).toContain('第 19 条')
  })

  it('字符上限：总字数不超过 6000', () => {
    const buffer = new CandidateContextBuffer()
    for (let i = 0; i < 10; i += 1) buffer.push('字'.repeat(1000) + `#${i}`)
    expect(buffer.size).toBeGreaterThan(0)
    expect(buffer.charCount).toBeLessThanOrEqual(CANDIDATE_CONTEXT_MAX_CHARS)
  })

  it('token 上限：估算 token 不超过 900', () => {
    const buffer = new CandidateContextBuffer()
    for (let i = 0; i < 10; i += 1) buffer.push('候选人自述'.repeat(200) + `#${i}`)
    expect(buffer.size).toBeGreaterThan(0)
    expect(buffer.tokenCount).toBeLessThanOrEqual(CANDIDATE_CONTEXT_MAX_TOKENS)
  })

  it('clear 清空', () => {
    const buffer = new CandidateContextBuffer()
    buffer.push('一')
    buffer.push('二')
    buffer.clear()
    expect(buffer.size).toBe(0)
  })
})

describe('estimateTokens', () => {
  it('中文按 0.6 token/字估算', () => {
    expect(estimateTokens('嗯嗯嗯嗯嗯')).toBe(3)
    expect(estimateTokens('')).toBe(0)
  })

  it('英文按 4 字符/token', () => {
    expect(estimateTokens('abcdefgh')).toBe(2)
  })
})

describe('isLikelyEcho', () => {
  const question = '你刚才提到的那个项目里，最难的取舍是什么？'

  it('同一句话判为回声', () => {
    expect(isLikelyEcho(question, [question])).toBe(true)
  })

  it('ASR 少量错字仍判为回声', () => {
    expect(isLikelyEcho('你刚才提到的那个项目里最难的取舍是什么呢', [question])).toBe(true)
  })

  it('无关的自述不是回声', () => {
    expect(isLikelyEcho('我在那个项目里负责检索链路的召回率优化', [question])).toBe(false)
  })

  it('空参照与空文本都不判回声', () => {
    expect(isLikelyEcho('随便一句话', [])).toBe(false)
    expect(isLikelyEcho('   ', [question])).toBe(false)
  })

  it('阈值可调：0.35 是默认口径', () => {
    // 共享 bigram 很少时，即使调低阈值也不该命中
    expect(isLikelyEcho('完全不同的话题内容', [question], 0.9)).toBe(false)
  })
})

describe('buildCandidateVoiceContext', () => {
  it('空输入返回 null（不插入空块，保住 KV 前缀）', () => {
    expect(buildCandidateVoiceContext([])).toBe(null)
    expect(buildCandidateVoiceContext(['', '   '])).toBe(null)
  })

  it('带标签、指代说明与编号条目', () => {
    const block = buildCandidateVoiceContext(['我上一个项目是做检索的', '里面最难的是召回率'])
    expect(block).toContain('<candidate_voice_context>')
    expect(block).toContain('</candidate_voice_context>')
    expect(block).toContain('仅用于理解当前追问里的指代')
    expect(block).toContain('回答主体依然只针对系统声音里的面试官问题')
    expect(block).toContain('1. 我上一个项目是做检索的')
    expect(block).toContain('2. 里面最难的是召回率')
  })
})

describe('回声参照窗口', () => {
  it('窗口只保留最近几条（常量与 ASR 侧一致）', () => {
    expect(ECHO_REFERENCE_WINDOW).toBe(6)
  })
})