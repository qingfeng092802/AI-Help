import { describe, expect, it } from 'vitest'
import {
  DEFAULT_SENSITIVITY,
  ECHO_VETO,
  MIN_EMBEDDING_SECONDS,
  SPEAKER_THRESHOLD_HIGH,
  SPEAKER_THRESHOLD_LOW,
  cosineSimilarity,
  decideSpeaker,
  l2Normalize,
  rmsCloseness,
  textOverlap,
  thresholdShift
} from '../src/shared/speakerVerifier'

/**
 * 这里锁的是「说话人判定的数学」而不是「某个麦克风量出来的 dB」。
 * 阈值与权重都按原版口径写死，改动它们会直接影响外放/蓝牙下的漏判率，
 * 所以断言写得比实现更啰嗦：每个分支都要能说清"为什么是这个结论"。
 */

describe('l2Normalize / cosineSimilarity', () => {
  it('把 [3,4] 归一到 [0.6,0.8]，不改入参', () => {
    const input = [3, 4]
    expect(l2Normalize(input)).toEqual([0.6, 0.8])
    expect(input).toEqual([3, 4])
  })

  it('零向量归一化后仍是零向量，不产生 NaN', () => {
    expect(l2Normalize([0, 0, 0])).toEqual([0, 0, 0])
  })

  it('同向向量余弦为 1，正交为 0', () => {
    expect(cosineSimilarity([1, 0], [2, 0])).toBeCloseTo(1, 6)
    expect(cosineSimilarity([1, 0], [0, 1])).toBeCloseTo(0, 6)
  })

  it('维度不一致 / 含 NaN / 零向量一律返回 0，交给调用方走退化路径', () => {
    expect(cosineSimilarity([1, 0], [1, 0, 0])).toBe(0)
    expect(cosineSimilarity([1, Number.NaN], [1, 0])).toBe(0)
    expect(cosineSimilarity([0, 0], [1, 1])).toBe(0)
  })
})

describe('rmsCloseness', () => {
  it('麦克风比系统响 20dB 记满分，等于 0dB 记 0.5', () => {
    expect(rmsCloseness(-10, -30)).toBeCloseTo(1, 6)
    expect(rmsCloseness(-20, -20)).toBeCloseTo(0.5, 6)
  })

  it('系统比麦克风响到 span 以上记 0，且超出范围被夹住', () => {
    expect(rmsCloseness(-40, -20)).toBeCloseTo(0, 6)
    expect(rmsCloseness(-90, -20)).toBeCloseTo(0, 6)
    expect(rmsCloseness(0, -90)).toBeCloseTo(1, 6)
  })

  it('非法电平退回 0.5（分不清），不抛错', () => {
    expect(rmsCloseness(Number.NaN, -30)).toBe(0.5)
    expect(rmsCloseness(-30, Number.POSITIVE_INFINITY)).toBe(0.5)
  })
})

describe('textOverlap', () => {
  it('完全相同的句子记 1，标点与大小写不影响', () => {
    expect(textOverlap('Redis 缓存穿透怎么办？', 'redis缓存穿透怎么办')).toBeCloseTo(1, 6)
  })

  it('毫不相关的两句记 0，空串也记 0', () => {
    expect(textOverlap('Redis 缓存穿透', '你平时有什么爱好')).toBe(0)
    expect(textOverlap('', 'Redis 缓存穿透')).toBe(0)
  })

  it('部分重合落在 0 与 1 之间', () => {
    const partial = textOverlap('Redis 缓存穿透的解决办法', '缓存穿透可以加布隆过滤器')
    expect(partial).toBeGreaterThan(0)
    expect(partial).toBeLessThan(1)
  })
})

describe('thresholdShift', () => {
  it('默认灵敏度不平移，越敏感阈值越低', () => {
    expect(thresholdShift(DEFAULT_SENSITIVITY)).toBeCloseTo(0, 6)
    expect(thresholdShift(1)).toBeCloseTo(-0.1, 6)
    expect(thresholdShift(0)).toBeCloseTo(0.1, 6)
  })

  it('越界灵敏度被夹到 [0,1]', () => {
    expect(thresholdShift(5)).toBeCloseTo(-0.1, 6)
    expect(thresholdShift(-5)).toBeCloseTo(0.1, 6)
  })
})

describe('decideSpeaker：退化路径（本项目无声纹时的默认路径）', () => {
  it('麦克风明显压过系统 → 判候选人', () => {
    const decision = decideSpeaker({
      micDb: -10,
      systemDb: -40,
      utterance: '我平时喜欢看技术书',
      lastQuestion: '你平时有什么爱好'
    })
    expect(decision.path).toBe('degraded')
    expect(decision.signals.rms).toBeCloseTo(1, 6)
    // 0.625*(1-1) + 0.375*(1-低重叠) ≈ 0.375，低于 0.48 下限
    expect(decision.score).toBeLessThanOrEqual(SPEAKER_THRESHOLD_LOW)
    expect(decision.verdict).toBe('candidate')
  })

  it('系统回环明显压过麦克风 → 判面试官', () => {
    const decision = decideSpeaker({
      micDb: -45,
      systemDb: -15,
      utterance: '请说一下 HashMap 的扩容过程',
      lastQuestion: '我们聊聊集合'
    })
    expect(decision.signals.rms).toBeCloseTo(0, 6)
    expect(decision.score).toBeGreaterThanOrEqual(SPEAKER_THRESHOLD_HIGH)
    expect(decision.verdict).toBe('interviewer')
  })

  it('两路等响落在 unknown：分不清人时宁可漏判，也不误杀候选人', () => {
    const decision = decideSpeaker({
      micDb: -25,
      systemDb: -25,
      utterance: '这道题我一般会先讲思路',
      lastQuestion: '说说你的解题思路'
    })
    expect(decision.verdict).toBe('unknown')
    expect(decision.thresholds).toEqual({ high: SPEAKER_THRESHOLD_HIGH, low: SPEAKER_THRESHOLD_LOW })
  })

  it('与上一轮回答高度重合时，即便电平像面试官也判候选人（回声否决）', () => {
    const answer = '缓存穿透可以用布隆过滤器和空值缓存挡住，热 key 再配合本地缓存'
    const decision = decideSpeaker({
      micDb: -45,
      systemDb: -15,
      utterance: answer,
      lastAnswer: answer
    })
    expect(decision.signals.echo).toBeCloseTo(1, 6)
    expect(decision.echoVeto).toBe(true)
    expect(decision.verdict).toBe('candidate')
  })

  it('回声没到否决线时不影响判定', () => {
    const decision = decideSpeaker({
      micDb: -45,
      systemDb: -15,
      utterance: 'Redis 的持久化方式有 RDB 和 AOF 两种',
      lastAnswer: '缓存穿透可以用布隆过滤器和空值缓存挡住',
      lastQuestion: 'Redis 持久化'
    })
    expect(decision.signals.echo).toBeLessThan(ECHO_VETO)
    expect(decision.echoVeto).toBe(false)
    expect(decision.verdict).toBe('interviewer')
  })
})

describe('decideSpeaker：融合路径（有 embedding 时）与短段退化', () => {
  it('声纹高度相似 + 电平像面试官 → 面试官', () => {
    const decision = decideSpeaker({
      cosine: 0.95,
      micDb: -15,
      systemDb: -35,
      segmentSeconds: 2,
      utterance: '我们下一题聊聊网络',
      lastQuestion: '我们下一题聊聊网络'
    })
    expect(decision.path).toBe('fusion')
    expect(decision.score).toBeCloseTo(0.6 * 0.95 + 0.25 * 1 + 0.15 * 1, 6)
    expect(decision.verdict).toBe('interviewer')
  })

  it('段长不足 1.2 秒时即便有 cosine 也退回退化路径', () => {
    const decision = decideSpeaker({
      cosine: 1,
      micDb: -15,
      systemDb: -35,
      segmentSeconds: MIN_EMBEDDING_SECONDS - 0.01,
      utterance: '嗯'
    })
    expect(decision.path).toBe('degraded')
    expect(decision.signals.cosine).toBe(1)
  })

  it('灵敏度调高会把临界样本从 unknown 推到面试官', () => {
    const signals = {
      cosine: 0.9,
      micDb: -25, // rms = 0.5
      systemDb: -25,
      segmentSeconds: 2,
      utterance: '再补充一下'
    }
    // 0.54 + 0.125 = 0.665：默认阈值下落在 unknown
    expect(decideSpeaker(signals).verdict).toBe('unknown')
    expect(decideSpeaker(signals, 1).verdict).toBe('interviewer')
    expect(decideSpeaker(signals, 1).thresholds.high).toBeCloseTo(0.62, 6)
  })
})