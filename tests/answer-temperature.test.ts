import { describe, expect, it } from 'vitest'
import fs from 'fs'
import path from 'path'
import {
  clampAnswerTemperature,
  DEFAULT_ANSWER_TEMPERATURE,
  MAX_ANSWER_TEMPERATURE,
  MIN_ANSWER_TEMPERATURE
} from '../src/shared/answerSampling'

describe('回答温度：口径与默认值', () => {
  it('出厂默认 0.7，且落在合法区间内', () => {
    expect(DEFAULT_ANSWER_TEMPERATURE).toBe(0.7)
    expect(DEFAULT_ANSWER_TEMPERATURE).toBeGreaterThanOrEqual(MIN_ANSWER_TEMPERATURE)
    expect(DEFAULT_ANSWER_TEMPERATURE).toBeLessThanOrEqual(MAX_ANSWER_TEMPERATURE)
  })

  it('设置存储的默认值引用同一个常量（唯一事实源，不重复写死 0.7）', () => {
    const src = fs.readFileSync(path.resolve(__dirname, '../src/main/store/settings.ts'), 'utf8')
    expect(src).toContain('answerTemperature: DEFAULT_ANSWER_TEMPERATURE')
    expect(src).toContain("from '../../shared/answerSampling'")
    // 不允许在设置默认值里再写死一个数字，避免两处漂移
    expect(src).not.toMatch(/answerTemperature:\s*[0-9]/)
  })

  it('区间 0–2：越界被钳制而不是报错', () => {
    expect(clampAnswerTemperature(-1)).toBe(0)
    expect(clampAnswerTemperature(0)).toBe(0)
    expect(clampAnswerTemperature(1.3)).toBe(1.3)
    expect(clampAnswerTemperature(2)).toBe(2)
    expect(clampAnswerTemperature(9.9)).toBe(2)
  })

  it('字符串输入（环境变量）能解析，脏值返回 undefined 交给服务端默认', () => {
    expect(clampAnswerTemperature('0.3')).toBe(0.3)
    expect(clampAnswerTemperature(' 1.1 ')).toBe(1.1)
    expect(clampAnswerTemperature('abc')).toBeUndefined()
    expect(clampAnswerTemperature('')).toBeUndefined()
    expect(clampAnswerTemperature(undefined)).toBeUndefined()
    expect(clampAnswerTemperature(null)).toBeUndefined()
    expect(clampAnswerTemperature(Number.NaN)).toBeUndefined()
  })
})

describe('回答温度：设置页警告', () => {
  it('设置页把「1.3 以上乱码/语无伦次」写成最高级别警告', () => {
    const src = fs.readFileSync(path.resolve(__dirname, '../src/renderer/src/pages/settings/ModelsSection.tsx'), 'utf8')
    expect(src).toContain('最高级别警告')
    expect(src).toContain('1.3 以上会导致模型乱码')
    expect(src).toContain('禁止用于正式作答')
  })
})
