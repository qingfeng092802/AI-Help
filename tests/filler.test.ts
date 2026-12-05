/**
 * 语气词判定单测。
 *
 * 这条判据的代价是不对称的：
 *   · 漏判 → 一次「嗯」触发一整段回答（用户当场看到提示板自言自语）；
 *   · 误判 → 一句正常回答被静默吞掉（用户以为识别坏了）。
 * 所以正例要覆盖中英混排的纯语气，反例必须钉住「带实词就不许丢」。
 */
import { describe, expect, it } from 'vitest'
import { isFillerOnly } from '../src/shared/filler'

describe('isFillerOnly', () => {
  it('整串由单字语气词构成时命中', () => {
    for (const text of ['嗯', '嗯嗯', '嗯嗯嗯', '哦', '噢', '啊', '呃', '额', '唔', '诶', '哎', '哈']) {
      expect(isFillerOnly(text), text).toBe(true)
    }
  })

  it('标点、空白、全角不干扰判定', () => {
    for (const text of ['嗯。', '嗯？', '啊！', '呃……', ' 嗯 ', '嗯\n', 'ＯＫ', 'ok.']) {
      expect(isFillerOnly(text), text).toBe(true)
    }
  })

  it('整串等于一个中/英语气词时命中', () => {
    for (const text of [
      '好',
      '好的',
      '对',
      '是',
      '行',
      'ok',
      'okay',
      'um',
      'uh',
      'hmm',
      'mm',
      'yeah',
      'yep',
      'OK',
      'Okay.'
    ]) {
      expect(isFillerOnly(text), text).toBe(true)
    }
  })

  it('带实词的句子一律放过', () => {
    for (const text of [
      '好的，那我先讲一下项目背景',
      '嗯这个项目主要是做检索',
      '对，然后我们用了 Redis',
      '是啊，当时确实没有更好的办法',
      'OK，我换个角度说',
      '行吧，那我从架构开始讲'
    ]) {
      expect(isFillerOnly(text), text).toBe(false)
    }
  })

  it('空串不归它管（交给 classifyUtterance）', () => {
    expect(isFillerOnly('')).toBe(false)
    expect(isFillerOnly('   ')).toBe(false)
    expect(isFillerOnly('。')).toBe(false)
  })

  it('中英混排的纯语气：字面拼接不算命中，避免把半句话吃掉', () => {
    expect(isFillerOnly('嗯ok')).toBe(false)
    expect(isFillerOnly('好的ok')).toBe(false)
  })
})