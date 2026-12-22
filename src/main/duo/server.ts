import crypto from 'node:crypto'
import http from 'node:http'
import os from 'node:os'
import { WebSocket, WebSocketServer } from 'ws'
import { buildMobileDuoHtml } from './mobilePage'
import { encodeQrSvg } from './qrSvg'

export type DuoCommandAction = 'regenerate' | 'expand' | 'abort' | 'screenshot' | 'panic'

export interface DuoCommand {
  action: DuoCommandAction
  slot?: 1 | 2 | 3 | 4 | 5
}

export interface DuoStatus {
  running: boolean
  port: number | null
  host: string | null
  hosts: string[]
  url: string | null
  qrSvg: string | null
  connectedClients: number
}

/** 严格白名单：只镜像实时提词相关通道，绝不泄露设置、全库或凭证 */
export const DUO_MIRROR_CHANNELS = new Set([
  'ai:firstToken',
  'ai:token',
  'ai:replace',
  'ai:done',
  'asr:utterance',
  'asr:status',
  'asr:warning',
  'overlay:clear',
  'overlay:panic',
  'session:ended'
])

const ALLOWED_CMD_ACTIONS = new Set<DuoCommandAction>([
  'regenerate',
  'expand',
  'abort',
  'screenshot',
  'panic'
])

const MAX_CLIENTS = 4
const MAX_INBOUND_BYTES = 4096
const AUTH_TIMEOUT_MS = 3000
const MAX_AUTH_FAILURES = 5
const COOLDOWN_MS = 60_000
const VIRTUAL_IFACE_RE = /vethernet|wsl|hyper-v|docker|vmware|virtualbox|loopback|tunnel/i

export function detectLanAddresses(): string[] {
  const result: string[] = []
  const ifaces = os.networkInterfaces()
  for (const [name, list] of Object.entries(ifaces)) {
    if (!list || VIRTUAL_IFACE_RE.test(name)) continue
    for (const addr of list) {
      if (addr.family !== 'IPv4' || addr.internal) continue
      if (addr.address.startsWith('169.254.')) continue
      result.push(addr.address)
    }
  }
  result.sort((a, b) => {
    const rank = (ip: string): number => (ip.startsWith('192.168.') ? 0 : ip.startsWith('10.') ? 1 : 2)
    return rank(a) - rank(b)
  })
  return result
}

function safeTokenEqual(input: string, expected: string): boolean {
  const a = Buffer.from(input, 'utf-8')
  const b = Buffer.from(expected, 'utf-8')
  if (a.length !== b.length) return false
  return crypto.timingSafeEqual(a, b)
}

export interface DuoServerOptions {
  onCommand: (command: DuoCommand) => void
  onStatusChange?: (status: DuoStatus) => void
  /** 仅供单测绑定 127.0.0.1；默认 0.0.0.0 供局域网手机访问 */
  bindHost?: string
  port?: number
}

/**
 * 局域网手机副屏服务（默认关闭，单端口 HTTP + WS，纯内网零云端）。
 */
export class DuoServer {
  private server: http.Server | null = null
  private wss: WebSocketServer | null = null
  private token = ''
  private host: string | null = null
  private port: number | null = null
  private clients = new Set<WebSocket>()
  private authFailures = new Map<string, { count: number; until: number }>()
  private lastSnapshot = { question: '', answer: '' }
  private currentReqId: string | null = null
  private readonly options: DuoServerOptions

  constructor(options: DuoServerOptions) {
    this.options = options
  }

  getStatus(): DuoStatus {
    const hosts = detectLanAddresses()
    const running = Boolean(this.server && this.port !== null)
    const activeHost = this.host ?? hosts[0] ?? '127.0.0.1'
    const url = running ? `http://${activeHost}:${this.port}/#t=${this.token}` : null
    return {
      running,
      port: this.port,
      host: running ? activeHost : null,
      hosts,
      url,
      qrSvg: url ? encodeQrSvg(url) : null,
      connectedClients: this.clients.size
    }
  }

  private emitStatus(): void {
    this.options.onStatusChange?.(this.getStatus())
  }

  async start(preferredHost?: string): Promise<DuoStatus> {
    if (this.server) {
      if (preferredHost) this.host = preferredHost
      this.emitStatus()
      return this.getStatus()
    }

    const hosts = detectLanAddresses()
    this.host =
      preferredHost && hosts.includes(preferredHost)
        ? preferredHost
        : (hosts[0] ?? this.options.bindHost ?? '127.0.0.1')
    this.token = crypto.randomBytes(16).toString('hex')
    this.authFailures.clear()

    const html = buildMobileDuoHtml()
    const server = http.createServer((req, res) => {
      const reqUrl = (req.url ?? '/').split('?')[0]
      if (req.method !== 'GET' || (reqUrl !== '/' && reqUrl !== '/index.html')) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
        res.end('Not found')
        return
      }
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy':
          "default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self' ws: wss:"
      })
      res.end(html)
    })

    const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_INBOUND_BYTES })
    server.on('upgrade', (req, socket, head) => {
      const reqPath = (req.url ?? '').split('?')[0]
      if (reqPath !== '/ws') {
        socket.destroy()
        return
      }
      if (this.clients.size >= MAX_CLIENTS) {
        socket.write('HTTP/1.1 503 Service Unavailable\r\n\r\n')
        socket.destroy()
        return
      }
      wss.handleUpgrade(req, socket, head, (ws) => {
        this.handleConnection(ws, req.socket.remoteAddress ?? 'unknown')
      })
    })

    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(this.options.port ?? 0, this.options.bindHost ?? '0.0.0.0', () => {
        server.removeListener('error', reject)
        resolve()
      })
    })

    const addr = server.address()
    this.port = addr && typeof addr === 'object' ? addr.port : null
    this.server = server
    this.wss = wss
    this.emitStatus()
    return this.getStatus()
  }

  private handleConnection(ws: WebSocket, ip: string): void {
    const rec = this.authFailures.get(ip)
    if (rec && rec.until > Date.now()) {
      ws.close(1008, 'too many attempts')
      return
    }

    let authed = false
    const authTimer = setTimeout(() => {
      if (!authed) ws.terminate()
    }, AUTH_TIMEOUT_MS)

    ws.on('message', (raw) => {
      if (Buffer.byteLength(raw as Buffer) > MAX_INBOUND_BYTES) {
        ws.close(1009, 'payload too large')
        return
      }
      let msg: Record<string, unknown>
      try {
        msg = JSON.parse(String(raw)) as Record<string, unknown>
      } catch {
        return
      }

      if (!authed) {
        if (msg.type === 'auth' && typeof msg.token === 'string' && safeTokenEqual(msg.token, this.token)) {
          authed = true
          clearTimeout(authTimer)
          this.authFailures.delete(ip)
          this.clients.add(ws)
          ws.send(JSON.stringify({ type: 'auth_ok' }))
          ws.send(JSON.stringify({ type: 'snapshot', ...this.lastSnapshot }))
          this.emitStatus()
          return
        }
        const prev = this.authFailures.get(ip) ?? { count: 0, until: 0 }
        const count = prev.count + 1
        this.authFailures.set(ip, {
          count,
          until: count >= MAX_AUTH_FAILURES ? Date.now() + COOLDOWN_MS : 0
        })
        ws.close(1008, 'unauthorized')
        return
      }

      if (msg.type === 'cmd' && typeof msg.action === 'string') {
        const action = msg.action as DuoCommandAction
        if (!ALLOWED_CMD_ACTIONS.has(action)) return
        if (action === 'panic') {
          const slot = Number(msg.slot)
          if (!Number.isInteger(slot) || slot < 1 || slot > 5) return
          this.options.onCommand({ action, slot: slot as 1 | 2 | 3 | 4 | 5 })
          return
        }
        this.options.onCommand({ action })
      }
    })

    ws.on('close', () => {
      clearTimeout(authTimer)
      if (this.clients.delete(ws)) this.emitStatus()
    })

    ws.on('error', () => {
      clearTimeout(authTimer)
      this.clients.delete(ws)
    })
  }

  broadcastEvent(channel: string, payload?: unknown): void {
    if (!DUO_MIRROR_CHANNELS.has(channel)) return
    this.updateSnapshot(channel, payload)
    if (this.clients.size === 0) return
    const frame = JSON.stringify({ type: 'event', channel, payload })
    for (const ws of this.clients) {
      if (ws.readyState === WebSocket.OPEN) {
        try {
          ws.send(frame)
        } catch {
          /* ignore dead socket */
        }
      }
    }
  }

  private updateSnapshot(channel: string, payload: unknown): void {
    const p = (payload ?? {}) as Record<string, unknown>
    if (channel === 'asr:utterance' && typeof p.text === 'string') {
      this.lastSnapshot.question = p.text
    } else if (channel === 'ai:firstToken') {
      this.currentReqId = typeof p.requestId === 'string' ? p.requestId : null
      this.lastSnapshot.answer = ''
    } else if (channel === 'ai:token') {
      if (!this.currentReqId || !p.requestId || p.requestId === this.currentReqId) {
        this.lastSnapshot.answer += typeof p.token === 'string' ? p.token : ''
      }
    } else if (channel === 'ai:replace') {
      if (!this.currentReqId || !p.requestId || p.requestId === this.currentReqId) {
        this.lastSnapshot.answer = typeof p.text === 'string' ? p.text : ''
      }
    } else if (channel === 'ai:done' && typeof p.text === 'string' && p.text) {
      this.lastSnapshot.answer = p.text
    } else if (channel === 'overlay:clear' || channel === 'session:ended') {
      this.lastSnapshot.answer = ''
      if (channel === 'session:ended') this.lastSnapshot.question = ''
    }
  }

  refreshToken(): DuoStatus {
    this.token = crypto.randomBytes(16).toString('hex')
    this.authFailures.clear()
    for (const ws of this.clients) {
      try {
        ws.close(1008, 'token refreshed')
      } catch {
        /* ignore */
      }
    }
    this.clients.clear()
    this.emitStatus()
    return this.getStatus()
  }

  async stop(): Promise<DuoStatus> {
    for (const ws of this.clients) {
      try {
        ws.terminate()
      } catch {
        /* ignore */
      }
    }
    this.clients.clear()
    const wss = this.wss
    const server = this.server
    this.wss = null
    this.server = null
    this.port = null
    this.host = null
    if (wss) {
      await new Promise<void>((resolve) => wss.close(() => resolve()))
    }
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
    this.emitStatus()
    return this.getStatus()
  }
}
