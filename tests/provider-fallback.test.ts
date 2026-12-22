import { afterEach, describe, expect, it, vi } from 'vitest'
import { setTransport, streamResponse, type Transport } from '../src/main/ai'
import { orderFallbackChain, shouldFallbackProvider } from '../src/shared/providerFallback'
import type { APIConfig } from '../src/shared/types'

const makeConfig = (over: Partial<APIConfig> = {}): APIConfig => ({
  provider: 'deepseek',
  apiURL: 'https://api.deepseek.com/v1',
  apiKey: 'sk-primary',
  model: 'deepseek-chat',
  ...over
})

const OPENAI_OK_SSE =
  'data: {"choices":[{"delta":{"content":"备机回答"}}],"usage":{"prompt_tokens":10,"completion_tokens":4}}\n\n' +
  'data: [DONE]\n\n'

afterEach(() => {
  setTransport(null)
})

describe('F1: providerFallback 决策与主备故障转移链', () => {
  it('orderFallbackChain 去重、过滤无 Key 节点，且带图时优先排布视觉模型', () => {
    const primary = makeConfig()
    const chain = orderFallbackChain(
      primary,
      [
        makeConfig(), // 重复主节点
        makeConfig({ provider: 'openai', apiURL: 'https://api.openai.com/v1', apiKey: '', model: 'gpt-4o-mini' }), // 无 Key
        makeConfig({ provider: 'deepseek', apiURL: 'https://api.deepseek.com/v1', apiKey: 'k', model: 'deepseek-reasoner' }), // 非视觉
        makeConfig({ provider: 'gemini', apiURL: 'https://generativelanguage.googleapis.com/v1beta', apiKey: 'g', model: 'gemini-2.5-flash' }) // 视觉
      ],
      true
    )
    expect(chain).toHaveLength(3)
    expect(chain[0].provider).toBe('deepseek')
    expect(chain[1].provider).toBe('gemini')
  })

  it('主机 429 未吐字时自动切换到备机并触发 onFallback', async () => {
    const calls: string[] = []
    const fallbackEvents: Array<{ from: string; to: string }> = []
    const mock: Transport = async (url) => {
      calls.push(url)
      if (url.includes('deepseek')) {
        return new Response(JSON.stringify({ error: { message: 'rate limit' } }), { status: 429 })
      }
      return new Response(OPENAI_OK_SSE, {
        status: 200,
        headers: { 'content-type': 'text/event-stream' }
      })
    }
    setTransport(mock)

    const out = await streamResponse(makeConfig(), 'sys', 'q', 200, {
      onToken: () => {},
      fallbackConfigs: [
        makeConfig({ provider: 'openai', apiURL: 'https://api.openai.com/v1', apiKey: 'sk-2', model: 'gpt-4o-mini' })
      ],
      onFallback: ({ from, to }) => fallbackEvents.push({ from, to })
    })

    expect(out).toBe('备机回答')
    expect(calls).toHaveLength(2)
    expect(fallbackEvents).toEqual([{ from: 'deepseek', to: 'openai' }])
  })

  it('主机首字超时时中止并切换备机', async () => {
    const calls: string[] = []
    setTransport(async (url, init) => {
      calls.push(url)
      if (url.includes('deepseek')) {
        return new Promise<Response>((_resolve, reject) => {
          init.signal?.addEventListener('abort', () => {
            const err = new Error('aborted')
            err.name = 'AbortError'
            reject(err)
          })
        })
      }
      return new Response(OPENAI_OK_SSE, {
        status: 200,
        headers: { 'content-type': 'text/event-stream' }
      })
    })

    const out = await streamResponse(makeConfig(), 'sys', 'q', 200, {
      onToken: () => {},
      firstTokenTimeoutMs: 60,
      fallbackConfigs: [
        makeConfig({ provider: 'openai', apiURL: 'https://api.openai.com/v1', apiKey: 'sk-2', model: 'gpt-4o-mini' })
      ]
    })

    expect(out).toBe('备机回答')
    expect(calls).toHaveLength(2)
  })

  it('主机已吐字后断流严禁切换备机（防止双段答案拼接）', async () => {
    const calls: string[] = []
    const onFallback = vi.fn()
    let step = 0
    setTransport(async (url) => {
      calls.push(url)
      const stream = new ReadableStream<Uint8Array>({
        pull(controller) {
          if (step === 0) {
            step += 1
            controller.enqueue(
              new TextEncoder().encode('data: {"choices":[{"delta":{"content":"半截"}}]}\n\n')
            )
            return
          }
          controller.error(new Error('ECONNRESET'))
        }
      })
      return new Response(stream, {
        status: 200,
        headers: { 'content-type': 'text/event-stream' }
      })
    })

    await expect(
      streamResponse(makeConfig(), 'sys', 'q', 200, {
        onToken: () => {},
        fallbackConfigs: [
          makeConfig({ provider: 'openai', apiURL: 'https://api.openai.com/v1', apiKey: 'sk-2', model: 'gpt-4o-mini' })
        ],
        onFallback
      })
    ).rejects.toThrow()
    expect(calls).toHaveLength(1)
    expect(onFallback).not.toHaveBeenCalled()
  })

  it('外部 signal 取消时严禁切换备机', () => {
    expect(
      shouldFallbackProvider({
        tokensEmitted: false,
        aborted: true,
        failure: { message: 'rate limit', status: 429 }
      })
    ).toBe(false)
  })

  it('带图请求跳过非视觉备机并直连支持视觉的备机', async () => {
    const calls: string[] = []
    setTransport(async (url) => {
      calls.push(url)
      if (url.includes('openai.com')) {
        return new Response(JSON.stringify({ error: { message: 'busy' } }), { status: 503 })
      }
      return new Response(
        'data: {"candidates":[{"content":{"parts":[{"text":"视觉备机"}]}}]}\n\n',
        { status: 200, headers: { 'content-type': 'text/event-stream' } }
      )
    })

    const out = await streamResponse(
      makeConfig({ provider: 'openai', apiURL: 'https://api.openai.com/v1', apiKey: 'sk-1', model: 'gpt-4o-mini' }),
      'sys',
      'q',
      200,
      {
        onToken: () => {},
        fallbackConfigs: [
          makeConfig({ provider: 'deepseek', apiURL: 'https://api.deepseek.com/v1', apiKey: 'sk-2', model: 'deepseek-reasoner' }),
          makeConfig({ provider: 'gemini', apiURL: 'https://generativelanguage.googleapis.com/v1beta', apiKey: 'sk-g', model: 'gemini-2.5-flash' })
        ]
      },
      { base64: 'AA==', mimeType: 'image/png' }
    )

    expect(out).toBe('视觉备机')
    expect(calls.some((u) => u.includes('deepseek'))).toBe(false)
    expect(calls.some((u) => u.includes('generativelanguage'))).toBe(true)
  })
})
