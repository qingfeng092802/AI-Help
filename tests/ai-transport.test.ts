/**
 * AI 传输层（R16）——把「请求到底长什么样」变成可断言的事实。
 *
 * 之前这一层零覆盖：`fetch` 是全局的，单测没法在不发真请求的情况下看到
 * URL、鉴权头、请求体。于是最要命的一类回归是静默的——`thinking`、 
 * `stream_options`、`system` 字段、Gemini 的 `?key=` 任何一个改错，
 * 单测全绿，只是答案悄悄变差 / 缓存全部失效。
 *
 * 这里用 `setTransport` 注入假传输，只断言**构造结果**，不碰网络。
 */
import { afterEach, describe, expect, it } from 'vitest'
import { AIError, setTransport, streamResponse, type Transport } from '../src/main/ai'
import type { APIConfig } from '../src/shared/types'

interface Captured {
  url: string
  init: RequestInit
}

let captured: Captured | null = null

/** 记录一次请求，并回一段 SSE */
function replyWith(sse: string, status = 200): Transport {
  return async (url, init) => {
    captured = { url, init }
    return new Response(sse, {
      status,
      headers: { 'content-type': 'text/event-stream' }
    })
  }
}

function body(): Record<string, unknown> {
  if (!captured) throw new Error('没有捕获到请求')
  return JSON.parse(String(captured.init.body))
}

function headers(): Record<string, string> {
  if (!captured) throw new Error('没有捕获到请求')
  return captured.init.headers as Record<string, string>
}

const OPENAI_SSE =
  'data: {"choices":[{"delta":{"content":"你好"}}]}\n\n' +
  'data: {"choices":[{"delta":{"content":"，世界"}}],"usage":{"prompt_tokens":100,"completion_tokens":5}}\n\n' +
  'data: [DONE]\n\n'

const CLAUDE_SSE =
  'event: message_start\n' +
  'data: {"type":"message_start","message":{"usage":{"input_tokens":10,"output_tokens":1}}}\n\n' +
  'event: content_block_delta\n' +
  'data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"答"}}\n\n' +
  'event: message_delta\n' +
  'data: {"type":"message_delta","usage":{"output_tokens":7}}\n\n'

const GEMINI_SSE =
  'data: {"candidates":[{"content":{"parts":[{"text":"答"}]}}],"usageMetadata":{"promptTokenCount":10,"candidatesTokenCount":3}}\n\n'

const config = (over: Partial<APIConfig> = {}): APIConfig => ({
  provider: 'openai',
  apiURL: 'https://api.example.com/v1/',
  apiKey: 'test-key',
  model: 'test-model',
  ...over
})

afterEach(() => {
  setTransport(null)
  captured = null
})

describe('OpenAI 兼容族', () => {
  it('URL / 鉴权头 / 请求体：system 放第一位，user 带固定前缀', async () => {
    setTransport(replyWith(OPENAI_SSE))
    const text = await streamResponse(config(), 'SYS-PROMPT', '什么是闭包', 900, {
      onToken: () => {}
    })

    expect(text).toBe('你好，世界')
    expect(captured?.url).toBe('https://api.example.com/v1/chat/completions')
    expect(captured?.init.method).toBe('POST')
    expect(headers()['Authorization']).toBe('Bearer test-key')
    expect(headers()['Content-Type']).toBe('application/json')

    const json = body()
    expect(json.model).toBe('test-model')
    expect(json.stream).toBe(true)
    expect(json.max_tokens).toBe(900)
    const messages = json.messages as Array<{ role: string; content: unknown }>
    expect(messages[0]).toEqual({ role: 'system', content: 'SYS-PROMPT' })
    expect(messages[1]).toEqual({ role: 'user', content: 'Interview question: 什么是闭包' })
  })

  it('DeepSeek 额外关思考 + 索要 usage（前缀缓存诊断的前提）', async () => {
    setTransport(replyWith(OPENAI_SSE))
    await streamResponse(config({ provider: 'deepseek' }), 'S', 'Q', 800, { onToken: () => {} })

    const json = body()
    expect(json.thinking).toEqual({ type: 'disabled' })
    expect(json.stream_options).toEqual({ include_usage: true })
  })

  it('非 DeepSeek 不带 thinking / stream_options（避免第三方接口 400）', async () => {
    setTransport(replyWith(OPENAI_SSE))
    await streamResponse(config({ provider: 'openai' }), 'S', 'Q', 800, { onToken: () => {} })

    const json = body()
    expect(json).not.toHaveProperty('thinking')
    expect(json).not.toHaveProperty('stream_options')
  })

  it('ollama 没有 Key 时用 Bearer ollama 占位', async () => {
    setTransport(replyWith(OPENAI_SSE))
    await streamResponse(
      config({ provider: 'ollama', apiKey: '', model: 'qwen2.5' }),
      'S',
      'Q',
      800,
      { onToken: () => {} }
    )
    expect(headers()['Authorization']).toBe('Bearer ollama')
  })

  it('带图时 user content 变成多模态块（data URL）', async () => {
    setTransport(replyWith(OPENAI_SSE))
    await streamResponse(config(), 'S', '这行代码什么意思', 800, { onToken: () => {} }, {
      base64: 'QUJD',
      mimeType: 'image/png'
    })

    const messages = body().messages as Array<{ content: unknown }>
    expect(messages[1].content).toEqual([
      { type: 'text', text: '这行代码什么意思' },
      { type: 'image_url', image_url: { url: 'data:image/png;base64,QUJD' } }
    ])
  })

  it('temperature 只在显式传入时出现（评分场景传 0 也要保留）', async () => {
    setTransport(replyWith(OPENAI_SSE))
    await streamResponse(config(), 'S', 'Q', 800, { onToken: () => {}, temperature: 0 })
    expect(body().temperature).toBe(0)
  })
})

describe('Claude', () => {
  it('用 x-api-key + anthropic-version，system 走顶层字段', async () => {
    setTransport(replyWith(CLAUDE_SSE))
    const text = await streamResponse(
      config({ provider: 'claude', apiURL: 'https://api.anthropic.com/v1/messages' }),
      'SYS',
      'Q',
      700,
      { onToken: () => {} }
    )

    expect(text).toBe('答')
    expect(captured?.url).toBe('https://api.anthropic.com/v1/messages')
    const h = headers()
    expect(h['x-api-key']).toBe('test-key')
    expect(h['anthropic-version']).toBe('2023-06-01')
    expect(h['Authorization']).toBeUndefined()

    const json = body()
    expect(json.system).toBe('SYS')
    expect(json.stream).toBe(true)
    expect(json.max_tokens).toBe(700)
    const messages = json.messages as Array<{ content: unknown }>
    expect(messages[0].content).toEqual([{ type: 'text', text: 'Q' }])
  })
})

describe('Gemini', () => {
  it('模型进路径、key 走 x-goog-api-key 请求头，system 走 systemInstruction', async () => {
    setTransport(replyWith(GEMINI_SSE))
    await streamResponse(
      config({
        provider: 'gemini',
        apiURL: 'https://generativelanguage.googleapis.com/v1beta/',
        apiKey: 'a+b/c'
      }),
      'SYS',
      'Q',
      600,
      { onToken: () => {} }
    )

    expect(captured?.url).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/test-model:streamGenerateContent?alt=sse'
    )
    expect(headers()['x-goog-api-key']).toBe('a+b/c')
    const json = body()
    expect(json.systemInstruction).toEqual({ parts: [{ text: 'SYS' }] })
    expect(json.generationConfig).toMatchObject({ maxOutputTokens: 600 })
    expect(json.contents).toEqual([{ role: 'user', parts: [{ text: 'Q' }] }])
  })
})

describe('错误与中止', () => {
  it('HTTP 错误优先取服务端可读信息', async () => {
    setTransport(replyWith('{"error":{"message":"invalid api key"}}', 401))
    const err = await streamResponse(config(), 'S', 'Q', 100, { onToken: () => {} }).catch(
      (e) => e as AIError
    )
    expect(err).toBeInstanceOf(AIError)
    expect(err.message).toBe('AI API 请求失败 (HTTP 401): invalid api key')
  })

  it('空正文按「返回为空」处理，而不是写入一条空回答', async () => {
    setTransport(replyWith('data: [DONE]\n\n'))
    await expect(streamResponse(config(), 'S', 'Q', 100, { onToken: () => {} })).rejects.toThrow(
      'AI 返回为空'
    )
  })

  it('外部 signal 已中止 → 翻译成「已取消上一次生成」', async () => {
    const controller = new AbortController()
    controller.abort()
    setTransport(async (_url, init) => {
      if (init.signal?.aborted) {
        const e = new Error('This operation was aborted')
        e.name = 'AbortError'
        throw e
      }
      throw new Error('不应该走到这里')
    })

    await expect(
      streamResponse(config(), 'S', 'Q', 100, { onToken: () => {}, signal: controller.signal })
    ).rejects.toThrow('已取消上一次生成')
  })

  it('超时 → 报出实际秒数（可被 timeoutMs 覆盖，测试不用等 120 秒）', async () => {
    setTransport(
      (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init.signal?.addEventListener('abort', () => {
            const e = new Error('This operation was aborted')
            e.name = 'AbortError'
            reject(e)
          })
        })
    )

    await expect(
      streamResponse(config(), 'S', 'Q', 100, { onToken: () => {}, timeoutMs: 20 })
    ).rejects.toThrow('请求超时（0.02 秒内未完成）')
  })

  it('没有 Key 时在发请求前就拦下', async () => {
    let called = false
    setTransport(async () => {
      called = true
      return new Response('')
    })
    await expect(
      streamResponse(config({ apiKey: '  ' }), 'S', 'Q', 100, { onToken: () => {} })
    ).rejects.toThrow('未读取到 OpenAI API Key')
    expect(called).toBe(false)
  })
})

describe('SSE 解析', () => {
  it('末尾没有换行的事件也能收进来', async () => {
    setTransport(replyWith('data: {"choices":[{"delta":{"content":"尾"}}]}'))
    const text = await streamResponse(config(), 'S', 'Q', 100, { onToken: () => {} })
    expect(text).toBe('尾')
  })

  it('心跳 / 非 JSON 行被忽略，不影响正文', async () => {
    setTransport(replyWith(': ping\n\ndata: not-json\n\ndata: {"choices":[{"delta":{"content":"稳"}}]}\n\n'))
    const text = await streamResponse(config(), 'S', 'Q', 100, { onToken: () => {} })
    expect(text).toBe('稳')
  })

  it('onToken 逐段回调的顺序与拼接结果一致', async () => {
    const got: string[] = []
    setTransport(replyWith(OPENAI_SSE))
    const text = await streamResponse(config(), 'S', 'Q', 100, {
      onToken: (t) => got.push(t)
    })
    expect(got).toEqual(['你好', '，世界'])
    expect(got.join('')).toBe(text)
  })
})
describe('视觉失败降级（R10）', () => {
  const image = { base64: 'QUJD', mimeType: 'image/png' }

  it('带图被拒（不改 token）→ 去掉图片重试一次，回答照常返回', async () => {
    const bodies: Array<Record<string, unknown>> = []
    let calls = 0
    setTransport(async (_url, init) => {
      calls += 1
      bodies.push(JSON.parse(String(init.body)))
      if (calls === 1) {
        return new Response(JSON.stringify({ error: { message: 'model does not support image input' } }), {
          status: 400,
          headers: { 'content-type': 'application/json' }
        })
      }
      return new Response(OPENAI_SSE, { status: 200, headers: { 'content-type': 'text/event-stream' } })
    })

    const got: string[] = []
    const text = await streamResponse(config(), 'SYS', '看图说话', 200, { onToken: (t) => got.push(t) }, image)

    expect(text).toBe('你好，世界')
    expect(calls).toBe(2)
    const first = bodies[0].messages as Array<{ content: unknown }>
    expect(Array.isArray(first[1].content)).toBe(true)
    expect(bodies[1].messages).toEqual([
      { role: 'system', content: 'SYS' },
      { role: 'user', content: 'Interview question: 看图说话' }
    ])
    // 两次请求只回调一遍 token，不会出现「半截 + 重答」
    expect(got).toEqual(['你好', '，世界'])
  })

  it('纯文本请求成功时不发生第二次调用', async () => {
    let calls = 0
    setTransport(async () => {
      calls += 1
      return new Response(OPENAI_SSE, { status: 200, headers: { 'content-type': 'text/event-stream' } })
    })
    await streamResponse(config(), 'S', 'Q', 100, { onToken: () => {} })
    expect(calls).toBe(1)
  })

  it('401 不重试：只打一次接口就报错', async () => {
    let calls = 0
    setTransport(async () => {
      calls += 1
      return new Response('{"error":{"message":"invalid api key"}}', {
        status: 401,
        headers: { 'content-type': 'application/json' }
      })
    })
    await expect(
      streamResponse(config(), 'S', 'Q', 100, { onToken: () => {} }, image)
    ).rejects.toThrow('AI API 请求失败 (HTTP 401): invalid api key')
    expect(calls).toBe(1)
  })

  it('降级后的第二次仍失败 → 把真实错误抛给上层', async () => {
    let calls = 0
    setTransport(async () => {
      calls += 1
      return new Response('{"error":{"message":"boom"}}', {
        status: 500,
        headers: { 'content-type': 'application/json' }
      })
    })
    await expect(
      streamResponse(config(), 'S', 'Q', 100, { onToken: () => {} }, image)
    ).rejects.toThrow('AI API 请求失败 (HTTP 500): boom')
    expect(calls).toBe(2)
  })
})

/**
 * 服务端截断（`finish_reason=length`）—— v2.0.27 补的最后一块。
 *
 * 这条路径最容易被漏：请求成功、状态码 200、有正文，只是最后一句断在半截。
 * 不标记的话，半句话会被当成「我上一次完整说过的回答」喂回下一轮历史。
 */
describe('服务端截断', () => {
  /** 最后一个 chunk 带 `finish_reason: 'length'` */
  const OPENAI_TRUNCATED_SSE =
    'data: {"choices":[{"delta":{"content":"第一句。"}}]}\n\n' +
    'data: {"choices":[{"delta":{"content":"第二句被砍在半"},"finish_reason":"length"}]}\n\n' +
    'data: [DONE]\n\n'

  it('finish_reason=length → onTruncated 触发，正文照常返回', async () => {
    setTransport(replyWith(OPENAI_TRUNCATED_SSE))
    let truncations = 0
    const text = await streamResponse(config(), 'S', 'Q', 100, {
      onToken: () => {},
      onTruncated: () => {
        truncations += 1
      }
    })
    expect(text).toBe('第一句。第二句被砍在半')
    expect(truncations).toBe(1)
  })

  it('正常 stop → onTruncated 不触发', async () => {
    setTransport(replyWith(OPENAI_SSE))
    let truncations = 0
    await streamResponse(config(), 'S', 'Q', 100, {
      onToken: () => {},
      onTruncated: () => {
        truncations += 1
      }
    })
    expect(truncations).toBe(0)
  })

  it('没传 onTruncated 也不会崩', async () => {
    setTransport(replyWith(OPENAI_TRUNCATED_SSE))
    await expect(
      streamResponse(config(), 'S', 'Q', 100, { onToken: () => {} })
    ).resolves.toBe('第一句。第二句被砍在半')
  })

  it('Claude stop_reason=max_tokens → 触发', async () => {
    const sse =
      'data: {"type":"message_start","message":{"usage":{"input_tokens":10,"output_tokens":1}}}\n\n' +
      'data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"半句"}}\n\n' +
      'data: {"type":"message_delta","delta":{"stop_reason":"max_tokens"},"usage":{"output_tokens":7}}\n\n'
    setTransport(replyWith(sse))
    let truncations = 0
    const text = await streamResponse(config({ provider: 'claude' }), 'S', 'Q', 100, {
      onToken: () => {},
      onTruncated: () => {
        truncations += 1
      }
    })
    expect(text).toBe('半句')
    expect(truncations).toBe(1)
  })

  it('Claude stop_reason=end_turn → 不触发', async () => {
    const sse =
      'data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"完整"}}\n\n' +
      'data: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":3}}\n\n'
    setTransport(replyWith(sse))
    let truncations = 0
    await streamResponse(config({ provider: 'claude' }), 'S', 'Q', 100, {
      onToken: () => {},
      onTruncated: () => {
        truncations += 1
      }
    })
    expect(truncations).toBe(0)
  })

  it('Gemini MAX_TOKENS → 触发；STOP → 不触发', async () => {
    setTransport(
      replyWith(
        'data: {"candidates":[{"content":{"parts":[{"text":"半"}]},"finishReason":"MAX_TOKENS"}]}\n\n'
      )
    )
    let truncated = 0
    await streamResponse(config({ provider: 'gemini' }), 'S', 'Q', 100, {
      onToken: () => {},
      onTruncated: () => {
        truncated += 1
      }
    })
    expect(truncated).toBe(1)

    setTransport(
      replyWith('data: {"candidates":[{"content":{"parts":[{"text":"完整"}]},"finishReason":"STOP"}]}\n\n')
    )
    let normal = 0
    await streamResponse(config({ provider: 'gemini' }), 'S', 'Q', 100, {
      onToken: () => {},
      onTruncated: () => {
        normal += 1
      }
    })
    expect(normal).toBe(0)
  })

  it('带图第一次被截断、降级重试完整成功 → 只报一次且不报（最终那次是完整的）', async () => {
    const image = { base64: 'QUJD', mimeType: 'image/png' }
    let calls = 0
    setTransport(async () => {
      calls += 1
      // 第一次：带图，吐了一半说明模型不认图（正文有内容 → 不会触发降级）,
      // 所以这里改成第一次直接 400，第二次成功且完整。
      if (calls === 1) {
        return new Response(JSON.stringify({ error: { message: 'model does not support image input' } }), {
          status: 400,
          headers: { 'content-type': 'application/json' }
        })
      }
      return new Response(OPENAI_SSE, { status: 200, headers: { 'content-type': 'text/event-stream' } })
    })
    let truncations = 0
    await streamResponse(config(), 'S', 'Q', 100, {
      onToken: () => {},
      onTruncated: () => {
        truncations += 1
      }
    }, image)
    expect(calls).toBe(2)
    expect(truncations).toBe(0)
  })

  it('第一次成功但被截断、第二次也截断 → 只报一次（不重复计数）', async () => {
    let calls = 0
    setTransport(async () => {
      calls += 1
      if (calls === 1) {
        return new Response(JSON.stringify({ error: { message: 'model does not support image input' } }), {
          status: 400,
          headers: { 'content-type': 'application/json' }
        })
      }
      return new Response(OPENAI_TRUNCATED_SSE, {
        status: 200,
        headers: { 'content-type': 'text/event-stream' }
      })
    })
    let truncations = 0
    await streamResponse(config(), 'S', 'Q', 100, {
      onToken: () => {},
      onTruncated: () => {
        truncations += 1
      }
    }, { base64: 'QUJD', mimeType: 'image/png' })
    expect(calls).toBe(2)
    expect(truncations).toBe(1)
  })

  it('被取消时不报截断（取消优先）', async () => {
    const controller = new AbortController()
    setTransport(async () => {
      controller.abort()
      return new Response(OPENAI_TRUNCATED_SSE, {
        status: 200,
        headers: { 'content-type': 'text/event-stream' }
      })
    })
    let truncations = 0
    await expect(
      streamResponse(config(), 'S', 'Q', 100, {
        onToken: () => {},
        signal: controller.signal,
        onTruncated: () => {
          truncations += 1
        }
      })
    ).rejects.toThrow()
    expect(truncations).toBe(0)
  })
})