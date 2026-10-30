/**
 * 本地 AI Stub —— 让 Playwright 测试**一次外网请求都不发**。
 *
 * 为什么不用 `page.route` 拦截：
 *   AI 调用发生在**主进程**（`src/main/ai/index.ts` 里的 `fetch`），
 *   Playwright 的 `page.route` 只拦渲染进程的请求，对主进程完全无效。
 *   所以这里换个思路：起一个 127.0.0.1 上的真 HTTP 服务，
 *   再把应用设置里的 `apiURLs.ollama` 指过来（见 harness.ts）。
 *
 * 为什么用 ollama 这个 provider 而不是 deepseek：
 *   `PROVIDERS.ollama.requiresKey === false`，不需要走 safeStorage 解密拿 Key。
 *   测试进程里没有那个主密钥，配 Key 只会换来一句「未读取到 API Key」。
 *   协议完全一样（OpenAI 兼容 `/chat/completions`），走的是同一段生产代码。
 */
import http from 'node:http'
import type { AddressInfo } from 'node:net'

/** Stub 默认回答。必须：不含澄清措辞（否则触发重试）、不超 150 字（否则被截断） */
export const DEFAULT_ANSWER =
  '死锁要同时满足互斥、请求与保持、不可剥夺、循环等待，破坏任意一个就能避免。' +
  '工程上最常用的是给所有锁定一个全局顺序，按序加锁，循环等待就形不成环。'

export interface StubRequest {
  method: string
  path: string
  /** 解析后的 JSON body；解析失败时为原始字符串 */
  body: unknown
  authorization: string
}

export interface StubServer {
  /** 形如 http://127.0.0.1:53124/v1 */
  url: string
  port: number
  /** 收到的全部请求，测试可断言「有没有真的打过来」 */
  requests: StubRequest[]
  /** 改下一次的回答（默认 DEFAULT_ANSWER） */
  setAnswer: (text: string) => void
  close: () => Promise<void>
}

/** 把回答切成小片，模拟真实 SSE 的逐字返回 */
function chunkAnswer(text: string, size = 6): string[] {
  const chars = Array.from(text)
  const out: string[] = []
  for (let i = 0; i < chars.length; i += size) {
    out.push(chars.slice(i, i + size).join(''))
  }
  return out
}

export async function startStubAI(answer = DEFAULT_ANSWER): Promise<StubServer> {
  const requests: StubRequest[] = []
  let currentAnswer = answer

  const server = http.createServer((req, res) => {
    const url = req.url ?? '/'

    // 健康检查：run-playwright.cjs 用它确认端口真的起来了
    if (req.method === 'GET' && url === '/health') {
      res.writeHead(200, { 'Content-Type': 'text/plain' })
      res.end('ok')
      return
    }

    let raw = ''
    req.on('data', (chunk) => {
      raw += chunk
    })
    req.on('end', () => {
      let body: unknown = raw
      try {
        body = raw ? JSON.parse(raw) : null
      } catch {
        /* 保留原始字符串 */
      }
      requests.push({
        method: req.method ?? '',
        path: url,
        body,
        authorization: String(req.headers.authorization ?? '')
      })

      if (!url.endsWith('/chat/completions')) {
        res.writeHead(404, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ error: { message: `stub 未实现该路径: ${url}` } }))
        return
      }

      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive'
      })

      const pieces = chunkAnswer(currentAnswer)
      let index = 0
      /**
       * 逐片写，中间留 5ms。
       *
       * 一次性写完也能过，但那样测不出「流式渲染」这条路径——
       * 而提示板正是靠 `ai:token` 事件逐字刷新的，压成一次写入等于没测。
       */
      const timer = setInterval(() => {
        if (index >= pieces.length) {
          clearInterval(timer)
          res.write('data: [DONE]\n\n')
          res.end()
          return
        }
        const payload = {
          id: 'stub',
          object: 'chat.completion.chunk',
          model: 'stub-model',
          choices: [{ index: 0, delta: { content: pieces[index] }, finish_reason: null }]
        }
        res.write(`data: ${JSON.stringify(payload)}\n\n`)
        index += 1
      }, 5)

      // 客户端提前断开时别让定时器空转
      res.on('close', () => clearInterval(timer))
    })
  })

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => resolve())
  })

  const { port } = server.address() as AddressInfo

  return {
    url: `http://127.0.0.1:${port}/v1`,
    port,
    requests,
    setAnswer: (text: string) => {
      currentAnswer = text
    },
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections?.()
        server.close(() => resolve())
      })
  }
}
