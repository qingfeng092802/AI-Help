import { describe, expect, it } from 'vitest'
import { findKbMatch, isVerbatimEntry } from '../src/shared/kbMatch'
import { normalizeInterviewQuery } from '../src/shared/queryNormalizer'
import type { KnowledgeBase, KnowledgeEntry } from '../src/shared/types'

/**
 * 逐字作答（2026-11-09）。
 *
 * 用户问「输入到知识库的自我介绍被问到时能不能百分百一字不差」——
 * 走模型一定做不到（命中知识库的默认路径是「按要点重讲」，允许改写、
 * 还会按题型预算扩写）。唯一可靠的办法是命中标了 verbatim 的条目时
 * 直接输出正文。这个谓词就是那道闸。
 */

function entry(patch: Partial<KnowledgeEntry> = {}): KnowledgeEntry {
  return {
    id: 'e1',
    title: '自我介绍',
    content: '面试官好，我叫陈延……',
    source: 'manual',
    createdAt: 1,
    updatedAt: 1,
    isEnabled: true,
    ...patch
  }
}

describe('isVerbatimEntry', () => {
  it('默认不走逐字（老数据没有这个字段）', () => {
    expect(isVerbatimEntry(entry())).toBe(false)
    expect(isVerbatimEntry(entry({ verbatim: false }))).toBe(false)
  })

  it('开了逐字且正文非空才生效', () => {
    expect(isVerbatimEntry(entry({ verbatim: true }))).toBe(true)
  })

  it('正文为空时即使开了逐字也不生效', () => {
    // 否则会把空字符串当成答案推给提示板
    expect(isVerbatimEntry(entry({ verbatim: true, content: '   ' }))).toBe(false)
  })

  it('没有命中条目时安全返回 false', () => {
    expect(isVerbatimEntry(null)).toBe(false)
    expect(isVerbatimEntry(undefined)).toBe(false)
  })
})

/**
 * 多条自我介绍并存时选哪一条（2026-11-09 真机事故）。
 *
 * 用户存了「自我介绍三分钟」(1303 字) 和「简短自我介绍」(758 字)，库里另有
 * 一条旧的「做一个自我介绍」(289 字)。原来的槽位按「字数最少优先」选，
 * 于是 289 字那条旧稿永远赢——用户新写的两条一次都没被用过，
 * 他问「为什么跟知识库里的答案还是不一样」，答案就是这个。
 */
describe('自我介绍按版本选条目', () => {
  const introKb: KnowledgeBase = {
    id: 'kb-intro',
    name: '自我介绍',
    desc: '',
    createdAt: 1,
    updatedAt: 1,
    entries: [
      { ...entry({ title: '自我介绍三分钟', content: '长版'.repeat(650), verbatim: true }), id: 'e-long' },
      { ...entry({ title: '简短自我介绍', content: '短版'.repeat(375), verbatim: true }), id: 'e-short' },
      { ...entry({ title: '做一个自我介绍', content: '旧版'.repeat(140) }), id: 'e-old' }
    ]
  }

  const pick = (question: string) => {
    const normalized = normalizeInterviewQuery(question)
    return findKbMatch(normalized.promptText, [introKb], ['kb-intro'], {
      role: 'frontend',
      normalizedQuery: normalized.normalized
    })
  }

  it('普通问法选三分钟版，而不是最短的旧稿', () => {
    expect(pick('你好，请做一下自我介绍。')?.entryId).toBe('e-long')
  })

  it('问「简单介绍一下」选简短版', () => {
    expect(pick('你好，请简单做一下自我介绍。')?.entryId).toBe('e-short')
  })

  it('只有一条自我介绍时照常命中', () => {
    const single: KnowledgeBase = { ...introKb, entries: [introKb.entries[0]] }
    const normalized = normalizeInterviewQuery('介绍一下你自己')
    const hit = findKbMatch(normalized.promptText, [single], ['kb-intro'], {
      role: 'frontend',
      normalizedQuery: normalized.normalized
    })
    expect(hit?.entryId).toBe('e-long')
  })
})
