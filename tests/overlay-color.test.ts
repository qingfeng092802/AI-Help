/**
 * 提示板配色守护单测。
 *
 * 目标只有一条：用户设的组合读得清就照用，读不清才替。所以两边都要钉：
 * 正常组合不许被改（否则等于无视用户选择），极差组合必须被改。
 */
import { describe, expect, it } from 'vitest'
import { contrastRatio, parseHexColor, pickReadableTextColor } from '../src/shared/overlayColor'

describe('parseHexColor', () => {
  it('解析 6 位与 3 位', () => {
    expect(parseHexColor('#FF0000')).toEqual([255, 0, 0])
    expect(parseHexColor('#0f0')).toEqual([0, 255, 0])
  })

  it('非法输入返回 null', () => {
    for (const bad of ['', 'red', '#12', '#GGGGGG', 'FFFFFF']) {
      expect(parseHexColor(bad), bad).toBeNull()
    }
  })
})

describe('contrastRatio', () => {
  it('黑白是 21:1', () => {
    expect(contrastRatio([0, 0, 0], [255, 255, 255])).toBeCloseTo(21, 1)
  })

  it('同色是 1:1', () => {
    expect(contrastRatio([18, 18, 18], [18, 18, 18])).toBeCloseTo(1, 5)
  })
})

describe('pickReadableTextColor', () => {
  it('高对比组合原样保留', () => {
    expect(pickReadableTextColor('#000000', '#FFFFFF')).toBe('#FFFFFF')
  })

  it('浅底白字换成黑字', () => {
    expect(pickReadableTextColor('#F5F5F5', '#FFFFFF')).toBe('#000000')
  })

  it('深底深灰字换成白字', () => {
    expect(pickReadableTextColor('#101010', '#1A1A1A')).toBe('#FFFFFF')
  })

  it('恰好达到阈值就保留用户选择', () => {
    // #767676 在 #FFFFFF 上约 4.54:1，远高于 3:1
    expect(pickReadableTextColor('#FFFFFF', '#767676')).toBe('#767676')
  })

  it('非法输入回退到用户选择', () => {
    expect(pickReadableTextColor('not-a-color', '#FFFFFF')).toBe('#FFFFFF')
  })
})