import { afterEach, describe, expect, it } from 'vitest'
import { setTransport, streamResponse } from '../src/main/ai'
import {
  MAX_SCREENSHOT_QUEUE,
  normalizeScreenshotPayload
} from '../src/shared/screenshotQueue'
import type { APIConfig } from '../src/shared/types'

const IMG_A = 'data:image/png;base64,AAAA'
const IMG_B = 'data:image/png;base64,BBBB'

afterEach(() => {
  setTransport(null)
})

describe('F3: 多图截图队列与三族多模态消息体', () => {
  it('normalizeScreenshotPayload 兼容单图 imageDataUrl 与多图 images[] 并拦截超限', () => {
    expect(normalizeScreenshotPayload({ imageDataUrl: IMG_A }).images).toEqual([IMG_A])
    expect(normalizeScreenshotPayload({ imageDataUrl: IMG_A, images: [IMG_A, IMG_B] }).images).toEqual([
      IMG_A,
      IMG_B
    ])
    expect(() => normalizeScreenshotPayload({})).toThrow(/没有收到/)
    expect(() => normalizeScreenshotPayload({ images: Array(MAX_SCREENSHOT_QUEUE + 1).fill(IMG_A) })).toThrow(
      /最多提交 4 张/
    )
    const huge = `data:image/png;base64,${'A'.repeat(14 * 1024 * 1024)}`
    expect(() => normalizeScreenshotPayload({ images: [huge] })).toThrow(/体积过大/)
  })

  it('OpenAI 兼容族按顺序拼装多图并附带［图 1］［图 2］标签', async () => {
    let body: Record<string, unknown> | null = null
    setTransport(async (_url, init) => {
      body = JSON.parse(String(init.body))
      return new Response('data: {"choices":[{"delta":{"content":"ok"}}]}\n\ndata: [DONE]\n\n', {
        status: 200,
        headers: { 'content-type': 'text/event-stream' }
      })
    })
    const cfg: APIConfig = {
      provider: 'openai',
      apiURL: 'https://api.openai.com/v1',
      apiKey: 'sk',
      model: 'gpt-4o-mini'
    }
    await streamResponse(cfg, 'sys', '合并解题', 200, { onToken: () => {} }, [
      { base64: 'AAAA', mimeType: 'image/png' },
      { base64: 'BBBB', mimeType: 'image/png' }
    ])
    const msgs = body!.messages as Array<{ content: Array<{ type: string; text?: string; image_url?: { url: string } }> }>
    const blocks = msgs[1].content
    expect(blocks.map((b) => b.type)).toEqual(['text', 'text', 'image_url', 'text', 'image_url'])
    expect(blocks[1].text).toBe('［图 1］')
    expect(blocks[3].text).toBe('［图 2］')
  })

  it('Claude 与 Gemini 正确编排多图块顺序', async () => {
    const payloads: Array<{ provider: string; body: Record<string, unknown> }> = []
    setTransport(async (url, init) => {
      payloads.push({
        provider: url.includes('anthropic') ? 'claude' : 'gemini',
        body: JSON.parse(String(init.body))
      })
      const sse = url.includes('anthropic')
        ? 'data: {"type":"content_block_delta","delta":{"text":"ok"}}\n\n'
        : 'data: {"candidates":[{"content":{"parts":[{"text":"ok"}]}}]}\n\n'
      return new Response(sse, { status: 200, headers: { 'content-type': 'text/event-stream' } })
    })

    const imgs = [
      { base64: 'AAAA', mimeType: 'image/png' },
      { base64: 'BBBB', mimeType: 'image/jpeg' }
    ]
    await streamResponse(
      { provider: 'claude', apiURL: 'https://api.anthropic.com/v1/messages', apiKey: 'sk', model: 'claude-sonnet-4' },
      'sys',
      'debug',
      200,
      { onToken: () => {} },
      imgs
    )
    await streamResponse(
      { provider: 'gemini', apiURL: 'https://generativelanguage.googleapis.com/v1beta', apiKey: 'gk', model: 'gemini-2.5-flash' },
      'sys',
      'debug',
      200,
      { onToken: () => {} },
      imgs
    )

    const claudeBlocks = (payloads[0].body.messages as Array<{ content: Array<{ type: string }> }>)[0].content
    expect(claudeBlocks.map((b) => b.type)).toEqual(['text', 'image', 'text', 'image', 'text'])

    const geminiParts = (payloads[1].body.contents as Array<{ parts: Array<Record<string, unknown>> }>)[0].parts
    expect(geminiParts.filter((p) => 'inline_data' in p)).toHaveLength(2)
  })
})
