import { EventEmitter } from 'node:events'
import dns from 'node:dns/promises'
import type http from 'node:http'
import https from 'node:https'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fetchWebPage } from '../src/main/knowledge/web'

function createMockClientRequest(
  statusCode: number,
  headers: Record<string, string>,
  chunks: string[]
) {
  let reqDestroyed = false
  let resDestroyed = false
  let capturedOptions: https.RequestOptions | null = null
  let responseCallback: ((res: http.IncomingMessage) => void) | null = null

  const req = Object.assign(new EventEmitter(), {
    end() {
      process.nextTick(() => {
        const res = Object.assign(new EventEmitter(), {
          statusCode,
          headers,
          pause() {
            return this
          },
          resume() {
            setImmediate(() => {
              for (const chunk of chunks) {
                if (resDestroyed || reqDestroyed) break
                res.emit('data', Buffer.from(chunk, 'utf-8'))
              }
              if (!resDestroyed && !reqDestroyed) res.emit('end')
            })
            return this
          },
          destroy() {
            resDestroyed = true
          }
        })
        responseCallback?.(res as unknown as http.IncomingMessage)
      })
    },
    destroy() {
      reqDestroyed = true
      return this
    }
  })

  const attach = (opts: https.RequestOptions, cb: (res: http.IncomingMessage) => void) => {
    capturedOptions = opts
    responseCallback = cb
    return req as unknown as http.ClientRequest
  }

  return {
    attach,
    getOptions: () => capturedOptions,
    isDestroyed: () => reqDestroyed || resDestroyed
  }
}

describe('U6: web.ts IP 钉扎与 SSRF 防护', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('只解析一次 DNS 并通过自定义 lookup 钉扎公网 IP（保留 TLS servername 与 Host）', async () => {
    const lookupSpy = vi
      .spyOn(dns, 'lookup')
      .mockResolvedValueOnce([{ address: '93.184.216.34', family: 4 }] as never)
      .mockResolvedValue([{ address: '127.0.0.1', family: 4 }] as never)

    const mockReq = createMockClientRequest(
      200,
      { 'content-type': 'text/html' },
      ['<html><head><title>Example</title></head><body><p>Hello world</p></body></html>']
    )
    vi.spyOn(https, 'request').mockImplementationOnce(((opts: unknown, cb: unknown) =>
      mockReq.attach(
        opts as https.RequestOptions,
        cb as (res: http.IncomingMessage) => void
      )) as typeof https.request)

    const page = await fetchWebPage('https://evil.example/docs')
    expect(page.title).toBe('Example')
    expect(page.text).toContain('Hello world')
    expect(lookupSpy).toHaveBeenCalledTimes(1)

    const opts = mockReq.getOptions()!
    expect(opts.servername).toBe('evil.example')
    expect(opts.rejectUnauthorized).toBe(true)
    expect((opts.headers as Record<string, string>).Host).toBe('evil.example')

    // 即使外部再次触发 lookup，仍固定返回第一次校验通过的公网 IP
    const singleResolved = await new Promise<{ address: string; family: number }>((resolve, reject) => {
      opts.lookup!('evil.example', {}, (err, address, family) => {
        if (err) reject(err)
        else resolve({ address: String(address), family })
      })
    })
    expect(singleResolved).toEqual({ address: '93.184.216.34', family: 4 })

    const allResolved = await new Promise<Array<{ address: string; family: number }>>((resolve, reject) => {
      opts.lookup!('evil.example', { all: true }, (err, addresses) => {
        if (err) reject(err)
        else resolve(addresses as unknown as Array<{ address: string; family: number }>)
      })
    })
    expect(allResolved).toEqual([{ address: '93.184.216.34', family: 4 }])
  })

  it('DNS 返回结果包含任意内网/IPv4-mapped 回环地址时直接拒绝', async () => {
    vi.spyOn(dns, 'lookup').mockResolvedValueOnce([
      { address: '93.184.216.34', family: 4 },
      { address: '::ffff:127.0.0.1', family: 6 }
    ] as never)
    const reqSpy = vi.spyOn(https, 'request')

    await expect(fetchWebPage('https://rebind.example/secret')).rejects.toThrow(/内网地址/)
    expect(reqSpy).not.toHaveBeenCalled()
  })

  it('302 重定向到本机地址会被拦截并销毁首跳响应', async () => {
    vi.spyOn(dns, 'lookup').mockResolvedValueOnce([
      { address: '93.184.216.34', family: 4 }
    ] as never)
    const redirectReq = createMockClientRequest(
      302,
      { location: 'http://127.0.0.1/admin' },
      []
    )
    vi.spyOn(https, 'request').mockImplementationOnce(((opts: unknown, cb: unknown) =>
      redirectReq.attach(
        opts as https.RequestOptions,
        cb as (res: http.IncomingMessage) => void
      )) as typeof https.request)

    await expect(fetchWebPage('https://redirect.example/go')).rejects.toThrow(/本机|内网|禁止/)
    expect(redirectReq.isDestroyed()).toBe(true)
  })

  it('IPv6 字面量回环地址直接被拒绝', async () => {
    const reqSpy = vi.spyOn(https, 'request')
    await expect(fetchWebPage('http://[::1]/')).rejects.toThrow(/本机|内网|禁止/)
    expect(reqSpy).not.toHaveBeenCalled()
  })

  it('content-length 超出上限时拒绝并销毁响应', async () => {
    const hugeReq = createMockClientRequest(
      200,
      { 'content-type': 'text/html', 'content-length': String(3 * 1024 * 1024) },
      ['<p>small</p>']
    )
    vi.spyOn(https, 'request').mockImplementationOnce(((opts: unknown, cb: unknown) =>
      hugeReq.attach(
        opts as https.RequestOptions,
        cb as (res: http.IncomingMessage) => void
      )) as typeof https.request)

    await expect(fetchWebPage('https://93.184.216.34/big')).rejects.toThrow(/体积过大/)
    expect(hugeReq.isDestroyed()).toBe(true)
  })
})
