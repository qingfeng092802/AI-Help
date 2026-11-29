/**
 * 服务商配置层：模型名必须能自由填写。
 *
 * 起因是一次真实接入失败：用户要接超算互联网（SCNet）的 Token Plan，
 * 它的模型名是 `DeepSeek-V4.1-Flash-1017-Event`。而配置页的模型字段是
 * 一个纯 `<select>`，选项来自 `PROVIDERS[x].models` 固定数组 ——
 * 地址能改、模型名改不了，于是「换一个聚合平台」这件小事变成必须改代码发版。
 *
 * 这里守两件事：
 *   1. 视觉能力判定要认得带版本号与后缀的真实模型名，不能把 `V4.1-Flash-1017-Event`
 *      判成纯文本（否则截图问答会莫名报「当前模型不支持识图」）；
 *   2. 那些「看起来像但不该匹配」的名字仍要判否，别为了兼容把规则放松成万能 true。
 */

import { describe, expect, it } from 'vitest'
import { normalizeAPIBase, PROVIDERS, modelSupportsVision } from '../src/shared/providers'

describe('模型名识别：聚合平台的真实命名', () => {
  it('SCNet Token Plan 的 DeepSeek-V4.1-Flash-1017-Event 必须判为支持识图', () => {
    expect(modelSupportsVision('deepseek', 'DeepSeek-V4.1-Flash-1017-Event')).toBe(true)
  })

  it('不带 -Event 后缀的同名模型同样支持（后缀只影响计费通道，不影响能力）', () => {
    expect(modelSupportsVision('deepseek', 'DeepSeek-V4.1-Flash-1017')).toBe(true)
  })

  it('保留既有口径：deepseek-flash 支持、v4-pro 不支持', () => {
    expect(modelSupportsVision('deepseek', 'deepseek-flash')).toBe(true)
    expect(modelSupportsVision('deepseek', 'deepseek-v4-pro')).toBe(false)
  })

  it('带实验后缀的历史视觉模型名仍由 flash 承接', () => {
    expect(modelSupportsVision('deepseek', 'deepseek-v4-flash-vision-exp')).toBe(true)
  })

  it('大小写与首尾空格不影响判定', () => {
    expect(modelSupportsVision('deepseek', '  DeepSeek-Flash  ')).toBe(true)
  })

  it('不认识的自定义名一律判否 —— 宁可少开识图，也不要发出会被 400 的图片请求', () => {
    expect(modelSupportsVision('deepseek', 'some-custom-model')).toBe(false)
    expect(modelSupportsVision('deepseek', 'deepseek-chat')).toBe(false)
  })

  it('非 deepseek 服务商走 provider 级兜底，不受上面的正则影响', () => {
    expect(modelSupportsVision('openai', 'gpt-4.1-mini')).toBe(true)
    expect(modelSupportsVision('gemini', 'gemini-2.0-flash')).toBe(true)
  })
})

describe('API 地址规范化：聚合平台的常见写法都能拼出 /chat/completions', () => {
  it('保留 /v1 路径 —— SCNet 的地址就长这样', () => {
    expect(normalizeAPIBase('https://api.scnet.cn/api/llm/v1')).toBe(
      'https://api.scnet.cn/api/llm/v1'
    )
  })

  it('尾部斜杠去掉，避免拼出 //chat/completions', () => {
    expect(normalizeAPIBase('https://api.scnet.cn/api/llm/v1/')).toBe(
      'https://api.scnet.cn/api/llm/v1'
    )
  })

  it('用户直接贴了完整端点时也能退回 base', () => {
    expect(normalizeAPIBase('https://api.scnet.cn/api/llm/v1/chat/completions')).toBe(
      'https://api.scnet.cn/api/llm/v1'
    )
  })

  it('空串保持空，让调用方抛「地址为空」而不是拼出 /chat/completions', () => {
    expect(normalizeAPIBase('')).toBe('')
  })
})

describe('PROVIDERS 里的 models 只是建议值，不是唯一可选', () => {
  it('每个服务商都有非空的 models 建议列表与默认模型', () => {
    for (const meta of Object.values(PROVIDERS)) {
      expect(meta.models.length).toBeGreaterThan(0)
      expect(meta.defaultModel.trim()).not.toBe('')
    }
  })

  it('默认模型必须在建议列表里 —— 否则输入框的 placeholder 会指向一个列表里没有的名字', () => {
    for (const meta of Object.values(PROVIDERS)) {
      expect(meta.models).toContain(meta.defaultModel)
    }
  })
})