/**
 * 网页内容抓取 —— 对应原版 `Shared/URLFetcher.swift`。
 * 抓取公开网页并抽取正文文本，用于知识库导入与公司调研。
 *
 * 这里的所有请求都必须走 `fetchGuarded()`：它会校验目标地址、逐跳校验重定向。
 * 裸 `fetch()` 只允许用在「地址完全由代码写死」的地方。
 */
import dns from 'node:dns/promises'
import http from 'node:http'
import https from 'node:https'
import net from 'node:net'
import { assertPublicHttpUrl, isBlockedFetchHost } from '../../shared/url'

const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

const MAX_CONTENT_LENGTH = 40_000
/** 响应体硬上限：超过这个大小直接中止，避免把大文件读进主进程内存 */
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024
const MAX_REDIRECTS = 5

function safeCodePoint(code: number): string {
  return Number.isInteger(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ''
}

function decodeEntities(text: string): string {
  return text
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&mdash;/g, '—')
    .replace(/&ndash;/g, '–')
    .replace(/&hellip;/g, '…')
    .replace(/&#x([0-9a-fA-F]+);/g, (_match, hex) => safeCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_match, code) => safeCodePoint(Number(code)))
    .replace(/&amp;/g, '&')
}

/** 抽取 <title> */
export function extractTitle(html: string): string {
  const match = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)
  return match ? decodeEntities(match[1]).replace(/\s+/g, ' ').trim() : ''
}

/** 把 HTML 转成可读正文 */
export function htmlToText(html: string): string {
  // 优先取语义化的正文容器（移除脆弱的嵌套 <div> 懒惰正则），取不到再退回整页
  const candidates = [
    /<article[^>]*>([\s\S]*?)<\/article>/i,
    /<main[^>]*>([\s\S]*?)<\/main>/i
  ]
  let body = ''
  for (const pattern of candidates) {
    const match = html.match(pattern)
    if (match && match[1] && match[1].length > 400) {
      body = match[1]
      break
    }
  }
  if (!body) body = html

  const cleaned = body
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<nav[\s\S]*?<\/nav>/gi, '')
    .replace(/<header[\s\S]*?<\/header>/gi, '')
    .replace(/<footer[\s\S]*?<\/footer>/gi, '')
    .replace(/<aside[\s\S]*?<\/aside>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/tr|\/section)[^>]*>/gi, '\n')
    .replace(/<li[^>]*>/gi, '\n- ')
    .replace(/<[^>]+>/g, ' ')

  return decodeEntities(cleaned)
    .replace(/[ \t\u00a0]+/g, ' ')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .join('\n')
    .slice(0, MAX_CONTENT_LENGTH)
    .trim()
}

export interface FetchedPage {
  url: string
  title: string
  text: string
}

interface PinnedTarget {
  address: string
  family: 4 | 6
  bareHost: string
}

interface GuardedResponse {
  status: number
  ok: boolean
  headers: http.IncomingHttpHeaders
  req: http.ClientRequest
  res: http.IncomingMessage
  cleanupAbort: () => void
}

function headerValue(headers: http.IncomingHttpHeaders, name: string): string {
  const raw = headers[name.toLowerCase()]
  if (Array.isArray(raw)) return raw[0] ?? ''
  return typeof raw === 'string' ? raw : ''
}

/**
 * 域名解析并钉扎首个合法公网 IP（根治 DNS Rebinding TOCTOU）。
 *
 * 全部返回地址都必须通过 `isBlockedFetchHost` 校验；连接阶段通过自定义
 * `lookup` 直接复用本次校验过的 IP，避免二次 DNS 解析被切换成内网地址。
 */
async function resolveAndPinPublic(hostname: string): Promise<PinnedTarget> {
  const bareHost = hostname.replace(/^\[|\]$/g, '')
  const ipKind = net.isIP(bareHost)
  if (ipKind !== 0) {
    if (isBlockedFetchHost(bareHost)) {
      throw new Error('不允许抓取本机或内网地址')
    }
    return { address: bareHost, family: ipKind === 6 ? 6 : 4, bareHost }
  }

  let addresses: Array<{ address: string; family: number }>
  try {
    addresses = await dns.lookup(bareHost, { all: true })
  } catch {
    throw new Error('无法解析目标域名，请检查网址或网络连接')
  }
  if (addresses.length === 0) {
    throw new Error('无法解析目标域名，请检查网址或网络连接')
  }
  for (const entry of addresses) {
    if (isBlockedFetchHost(entry.address)) {
      throw new Error('不允许抓取本机或内网地址')
    }
  }
  const first = addresses[0]
  return {
    address: first.address,
    family: first.family === 6 ? 6 : 4,
    bareHost
  }
}

function requestPinned(
  target: URL,
  pinned: PinnedTarget,
  signal: AbortSignal,
  headers: Record<string, string>
): Promise<GuardedResponse> {
  if (signal.aborted) {
    return Promise.reject(new Error('请求已取消'))
  }

  const isHttps = target.protocol === 'https:'
  const client = isHttps ? https : http
  const port = target.port ? Number(target.port) : isHttps ? 443 : 80
  const reqPath = `${target.pathname}${target.search}`

  return new Promise<GuardedResponse>((resolve, reject) => {
    let settled = false
    const onAbort = (): void => {
      const err = new Error('请求已取消')
      req.destroy(err)
      if (!settled) {
        settled = true
        reject(err)
      }
    }
    const cleanupAbort = (): void => {
      signal.removeEventListener('abort', onAbort)
    }

    const requestOptions: https.RequestOptions = {
      protocol: target.protocol,
      hostname: pinned.bareHost,
      port,
      path: reqPath,
      method: 'GET',
      headers: {
        ...headers,
        Host: target.host
      },
      ...(isHttps
        ? {
            rejectUnauthorized: true,
            ...(net.isIP(pinned.bareHost) === 0 ? { servername: pinned.bareHost } : {})
          }
        : {}),
      lookup: (_host, opts, cb) => {
        if (opts && (opts as { all?: boolean }).all) {
          ;(
            cb as (
              err: NodeJS.ErrnoException | null,
              addresses: Array<{ address: string; family: number }>
            ) => void
          )(null, [{ address: pinned.address, family: pinned.family }])
        } else {
          cb(null, pinned.address, pinned.family)
        }
      }
    }

    const req = client.request(requestOptions, (res) => {
      if (settled) {
        res.destroy()
        return
      }
      settled = true
      res.pause()
      const status = res.statusCode ?? 0
      resolve({
        status,
        ok: status >= 200 && status < 300,
        headers: res.headers,
        req,
        res,
        cleanupAbort
      })
    })

    req.on('error', (err) => {
      cleanupAbort()
      if (!settled) {
        settled = true
        reject(err)
      }
    })

    signal.addEventListener('abort', onAbort, { once: true })
    req.end()
  })
}

/**
 * 带 SSRF 防护与 IP 钉扎的 GET。
 *
 * 手动跟随 3xx 重定向：每一跳都会重新校验 URL、重新 DNS 解析校验并钉扎 IP。
 */
async function fetchGuarded(
  rawUrl: string,
  signal: AbortSignal,
  headers: Record<string, string>
): Promise<GuardedResponse> {
  let current = rawUrl
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const target = assertPublicHttpUrl(current)
    const pinned = await resolveAndPinPublic(target.hostname)
    const response = await requestPinned(target, pinned, signal, headers)
    if (response.status >= 300 && response.status < 400) {
      const location = headerValue(response.headers, 'location')
      response.cleanupAbort()
      response.res.destroy()
      response.req.destroy()
      if (!location) throw new Error(`重定向缺少 Location（HTTP ${response.status}）`)
      current = new URL(location, target).toString()
      continue
    }
    return response
  }
  throw new Error('重定向次数过多')
}

/** 流式读取响应体，超过上限立即销毁请求与响应流（防 chunked 内存炸弹） */
async function readLimitedText(response: GuardedResponse): Promise<string> {
  const { res, req, cleanupAbort } = response
  const declared = Number(headerValue(response.headers, 'content-length') || '0')
  if (Number.isFinite(declared) && declared > MAX_RESPONSE_BYTES) {
    cleanupAbort()
    res.destroy()
    req.destroy()
    throw new Error('页面体积过大，已跳过')
  }

  return new Promise<string>((resolve, reject) => {
    const decoder = new TextDecoder('utf-8', { fatal: false })
    let totalBytes = 0
    let text = ''
    let settled = false

    const fail = (err: Error): void => {
      if (settled) return
      settled = true
      cleanupAbort()
      res.destroy()
      req.destroy()
      reject(err)
    }

    res.on('data', (chunk: Buffer | string) => {
      if (settled) return
      const buf = typeof chunk === 'string' ? Buffer.from(chunk) : chunk
      totalBytes += buf.byteLength
      if (totalBytes > MAX_RESPONSE_BYTES) {
        fail(new Error('页面体积过大，已跳过'))
        return
      }
      text += decoder.decode(buf, { stream: true })
    })

    res.on('end', () => {
      if (settled) return
      settled = true
      cleanupAbort()
      text += decoder.decode()
      resolve(text)
    })

    res.on('error', (err) => {
      fail(err instanceof Error ? err : new Error(String(err)))
    })

    res.on('aborted', () => {
      fail(new Error('响应中断'))
    })

    req.on('error', (err) => {
      fail(err instanceof Error ? err : new Error(String(err)))
    })

    res.resume()
  })
}

/** 抓取一个公开网页并抽取正文 */
export async function fetchWebPage(url: string): Promise<FetchedPage> {
  const normalized = /^https?:\/\//i.test(url) ? url : `https://${url}`

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 20_000)
  let response: GuardedResponse
  try {
    response = await fetchGuarded(normalized, controller.signal, {
      'User-Agent': USER_AGENT,
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8'
    })

    if (!response.ok) {
      response.cleanupAbort()
      response.res.destroy()
      response.req.destroy()
      throw new Error(`抓取失败：HTTP ${response.status}`)
    }

    const contentType = headerValue(response.headers, 'content-type')
    const raw = await readLimitedText(response)

    if (contentType.includes('application/json')) {
      return { url: normalized, title: normalized, text: raw.slice(0, MAX_CONTENT_LENGTH) }
    }

    const text = htmlToText(raw)
    if (!text) throw new Error('该页面没有可提取的正文（可能依赖浏览器端渲染）')

    return { url: normalized, title: extractTitle(raw) || normalized, text }
  } finally {
    clearTimeout(timer)
  }
}

/**
 * 针对 GitHub 仓库链接做一点特殊处理：
 * 直接抓仓库首页拿到的多是导航文字，改抓 README。
 */
export async function fetchUrl(url: string): Promise<FetchedPage> {
  // 先校验一次：非法的目标不必走到 GitHub 分支才发现
  assertPublicHttpUrl(/^https?:\/\//i.test(url) ? url : `https://${url}`)

  const githubMatch = url.match(/^https?:\/\/github\.com\/([^/?#]+)\/([^/?#]+)\/?$/i)
  const validSegment = (seg: string): boolean =>
    /^[A-Za-z0-9._-]+$/.test(seg) && seg !== '.' && seg !== '..'
  if (githubMatch && validSegment(githubMatch[1]) && validSegment(githubMatch[2])) {
    const [, owner, repo] = githubMatch
    for (const branch of ['main', 'master']) {
      /**
       * 必须带 AbortSignal。以前这里裸 fetch：`raw.githubusercontent.com` 在
       * 国内经常不可达，Windows 的 SYN 重试约 21 秒，期间界面只有按钮在转、
       * 没有任何反馈，而且不会走到 fetchWebPage 的 20 秒兜底。
       */
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), 6_000)
      try {
        const rawUrl = `https://raw.githubusercontent.com/${owner}/${repo}/${branch}/README.md`
        const response = await fetchGuarded(rawUrl, controller.signal, { 'User-Agent': USER_AGENT })
        if (response.ok) {
          const text = await readLimitedText(response)
          return {
            url,
            title: `${owner}/${repo} README`,
            text: text.slice(0, MAX_CONTENT_LENGTH)
          }
        }
        response.cleanupAbort()
        response.res.destroy()
        response.req.destroy()
      } catch {
        /* 换下一个分支名继续尝试；超时也走这里 */
      } finally {
        clearTimeout(timer)
      }
    }
  }
  return fetchWebPage(url)
}

