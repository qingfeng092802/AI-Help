import http from 'node:http'
import { afterEach, describe, expect, it } from 'vitest'
import WebSocket from 'ws'
import { encodeQrSvg } from '../src/main/duo/qrSvg'
import { DuoServer, type DuoCommand } from '../src/main/duo/server'

const servers: DuoServer[] = []
afterEach(async () => {
  while (servers.length > 0) {
    await servers.pop()!.stop()
  }
})

function extractToken(url: string): string {
  const m = url.match(/#t=([a-f0-9]+)/i)
  if (!m) throw new Error(`URL missing token: ${url}`)
  return m[1]
}

function httpGet(url: string): Promise<{ status: number; body: string; csp: string }> {
  return new Promise((resolve, reject) => {
    http
      .get(url, (res) => {
        let body = ''
        res.on('data', (c) => {
          body += c
        })
        res.on('end', () => {
          resolve({
            status: res.statusCode ?? 0,
            body,
            csp: String(res.headers['content-security-policy'] ?? '')
          })
        })
      })
      .on('error', reject)
  })
}

function openWs(port: number): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`)
    ws.once('open', () => resolve(ws))
    ws.once('error', reject)
  })
}

describe('F4: Duo Mode 局域网手机副屏与零依赖 QR SVG', () => {
  it('encodeQrSvg 为局域网 URL 生成有效离线 SVG，超长返回 null', () => {
    const svg = encodeQrSvg('http://192.168.100.100:65535/#t=0123456789abcdef0123456789abcdef')
    expect(svg).not.toBeNull()
    expect(svg).toContain('<svg ')
    expect(svg).toContain('<path d="')
    expect(svg).toContain('</svg>')
    expect(encodeQrSvg('x'.repeat(200))).toBeNull()
  })

  it('HTTP 返回无敏感词离线页面；WS 鉴权、snapshot 补发、白名单转发与命令校验全正常', async () => {
    const commands: DuoCommand[] = []
    const server = new DuoServer({
      bindHost: '127.0.0.1',
      onCommand: (cmd) => commands.push(cmd)
    })
    servers.push(server)
    const status = await server.start()
    expect(status.running).toBe(true)
    expect(status.port).toBeGreaterThan(0)
    const token = extractToken(status.url!)

    const page = await httpGet(`http://127.0.0.1:${status.port}/`)
    expect(page.status).toBe(200)
    expect(page.body).toContain('<title>Notes</title>')
    expect(page.body).not.toContain('apiKey')
    expect(page.csp).toContain("default-src 'self'")

    // 预置一轮快照，验证晚接入手机能立刻补发
    server.broadcastEvent('asr:utterance', { text: '说说 React Fiber' })
    server.broadcastEvent('ai:firstToken', { requestId: 'r1' })
    server.broadcastEvent('ai:token', { requestId: 'r1', token: '可中断调度。' })

    const ws = await openWs(status.port!)
    const messages: Array<Record<string, unknown>> = []
    ws.on('message', (raw) => messages.push(JSON.parse(String(raw)) as Record<string, unknown>))
    ws.send(JSON.stringify({ type: 'auth', token }))
    await new Promise((r) => setTimeout(r, 80))

    expect(messages[0]).toEqual({ type: 'auth_ok' })
    expect(messages[1]).toEqual({
      type: 'snapshot',
      question: '说说 React Fiber',
      answer: '可中断调度。'
    })

    // 非白名单事件绝不转发
    server.broadcastEvent('settings:changed', { apiKey: 'leak' })
    server.broadcastEvent('data:changed', { secret: 1 })
    server.broadcastEvent('ai:done', { requestId: 'r1', text: '完整回答。' })
    await new Promise((r) => setTimeout(r, 60))

    expect(messages.some((m) => m.channel === 'settings:changed')).toBe(false)
    expect(messages.some((m) => m.channel === 'data:changed')).toBe(false)
    expect(messages.some((m) => m.channel === 'ai:done')).toBe(true)

    // 合法指令允许、非法指令静默丢弃
    ws.send(JSON.stringify({ type: 'cmd', action: 'settings:get' }))
    ws.send(JSON.stringify({ type: 'cmd', action: 'panic', slot: 9 }))
    ws.send(JSON.stringify({ type: 'cmd', action: 'regenerate' }))
    ws.send(JSON.stringify({ type: 'cmd', action: 'panic', slot: 2 }))
    await new Promise((r) => setTimeout(r, 60))
    expect(commands).toEqual([{ action: 'regenerate' }, { action: 'panic', slot: 2 }])

    // 刷新令牌立即踢掉旧连接
    const closed = new Promise<number>((resolve) => ws.once('close', (code) => resolve(code)))
    const nextStatus = server.refreshToken()
    expect(extractToken(nextStatus.url!)).not.toBe(token)
    expect(await closed).toBe(1008)
  })

  it('连续 5 次错误令牌触发 IP 冷却拦截', async () => {
    const server = new DuoServer({
      bindHost: '127.0.0.1',
      onCommand: () => {}
    })
    servers.push(server)
    const status = await server.start()

    for (let i = 0; i < 5; i += 1) {
      const ws = await openWs(status.port!)
      const closed = new Promise<number>((resolve) => ws.once('close', (code) => resolve(code)))
      ws.send(JSON.stringify({ type: 'auth', token: 'wrong-token' }))
      expect(await closed).toBe(1008)
    }

    const token = extractToken(status.url!)
    const blockedWs = await openWs(status.port!)
    const blockedCode = new Promise<number>((resolve) =>
      blockedWs.once('close', (code) => resolve(code))
    )
    blockedWs.send(JSON.stringify({ type: 'auth', token }))
    expect(await blockedCode).toBe(1008)

    // stop 后端口不再可连接
    const oldPort = status.port!
    await server.stop()
    servers.pop()
    await expect(httpGet(`http://127.0.0.1:${oldPort}/`)).rejects.toThrow()
  })
})
