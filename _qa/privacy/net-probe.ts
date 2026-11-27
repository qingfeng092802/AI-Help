/**
 * 出网探针（R8）——把「待机时零出站」从口头承诺变成可断言的计数。
 *
 * 为什么需要：这个应用的全部卖点是「面试时不说话、不外传」，但它同时
 * 合法地握着 ASR、AI、更新三条出网通道。一旦某次改动在模块加载时、
 * 存储构造时或纯函数里顺手发了个请求，用户不可能发现，测试也全绿。
 *
 * 做法：把 Node/Web 的全部出网入口换成**计数 + 抛错**的桩。
 *  - 计数：断言「本段代码 0 次」才有意义；
 *  - 抛错：即使断言漏了，也不会有真实流量发出去（测试永远离线）。
 *
 * 覆盖：fetch / http(s).request/get / net.Socket.connect / tls.connect /
 * dns.lookup / WebSocket。`ws` 最终落在 net.Socket，所以 ASR 那条也盖住了。
 *
 * 明确的局限：这是 **Node 侧**的探针。它证明不了 Electron 主进程完整启动
 * （需要真实 app 对象）或渲染层的 Chromium 网络栈；那部分仍要手工验收。
 * 但所有「JS 里能写出来的出网」都在这里被拦。
 */
import dns from 'node:dns'
import http from 'node:http'
import https from 'node:https'
import net from 'node:net'
import tls from 'node:tls'

export type Channel = 'fetch' | 'http' | 'https' | 'socket' | 'tls' | 'dns' | 'webSocket'

export interface NetProbe {
  /** 各通道被调用次数；`total` 为合计 */
  readonly counters: Record<Channel, number> & { total: number }
  /** 每次被拦下的目标（URL / host:port / 域名），便于定位是谁发的 */
  readonly blocked: string[]
  /** 恢复全部原始实现；可重复调用 */
  restore(): void
}

const BLOCK_CODE = 'NETWORK_BLOCKED'

function blockedError(channel: Channel, target: string): Error {
  const error = new Error(`${BLOCK_CODE}: ${channel} → ${target}`)
  error.name = BLOCK_CODE
  return error
}

export function installNetProbe(): NetProbe {
  const counters = {
    fetch: 0,
    http: 0,
    https: 0,
    socket: 0,
    tls: 0,
    dns: 0,
    webSocket: 0,
    total: 0
  }
  const blocked: string[] = []
  const restorers: Array<() => void> = []
  let restored = false

  const hit = (channel: Channel, target: string): never => {
    counters[channel] += 1
    counters.total += 1
    blocked.push(`${channel}:${target}`)
    throw blockedError(channel, target)
  }

  // ---- fetch ----
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async (input: unknown) => {
    const url =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.toString()
          : String((input as { url?: string })?.url ?? input)
    return hit('fetch', url)
  }) as typeof globalThis.fetch

  // ---- http / https ----
  for (const [channel, mod] of [
    ['http', http],
    ['https', https]
  ] as const) {
    const record = mod as unknown as Record<string, unknown>
    for (const method of ['request', 'get'] as const) {
      const original = record[method]
      record[method] = (...args: unknown[]) => {
        const first = args[0]
        const target =
          typeof first === 'string'
            ? first
            : first && typeof first === 'object' && 'hostname' in first
              ? `${(first as { hostname?: string }).hostname}:${(first as { port?: number }).port ?? ''}`
              : String(first)
        return hit(channel, target)
      }
      restorers.push(() => {
        record[method] = original
      })
    }
  }

  // ---- net.Socket#connect / tls.connect ----
  const socketProto = net.Socket.prototype as unknown as Record<string, unknown>
  const originalConnect = socketProto.connect
  socketProto.connect = function (...args: unknown[]) {
    const first = args[0]
    const target =
      typeof first === 'number'
        ? `port:${first}`
        : first && typeof first === 'object'
          ? `${(first as { host?: string }).host ?? ''}:${(first as { port?: number }).port ?? ''}`
          : String(first)
    return hit('socket', target)
  }
  restorers.push(() => {
    socketProto.connect = originalConnect
  })

  const originalTlsConnect = tls.connect as unknown as (...args: unknown[]) => unknown
  ;(tls as unknown as Record<string, unknown>).connect = (...args: unknown[]) => {
    const first = args[0]
    const target =
      first && typeof first === 'object'
        ? `${(first as { host?: string }).host ?? ''}:${(first as { port?: number }).port ?? ''}`
        : String(first)
    return hit('tls', target)
  }
  restorers.push(() => {
    ;(tls as unknown as Record<string, unknown>).connect = originalTlsConnect
  })

  // ---- dns ----
  const dnsRecord = dns as unknown as Record<string, unknown>
  for (const method of ['lookup', 'resolve'] as const) {
    const original = dnsRecord[method]
    dnsRecord[method] = (...args: unknown[]) => hit('dns', String(args[0]))
    restorers.push(() => {
      dnsRecord[method] = original
    })
  }

  // ---- WebSocket（渲染层/ws 之外的第三类入口）----
  const originalWebSocket = (globalThis as Record<string, unknown>).WebSocket
  class BlockedWebSocket {
    constructor(url: string) {
      hit('webSocket', String(url))
    }
  }
  ;(globalThis as Record<string, unknown>).WebSocket = BlockedWebSocket
  restorers.push(() => {
    ;(globalThis as Record<string, unknown>).WebSocket = originalWebSocket
  })

  return {
    counters,
    blocked,
    restore(): void {
      if (restored) return
      restored = true
      for (const undo of restorers.reverse()) undo()
      globalThis.fetch = originalFetch
    }
  }
}