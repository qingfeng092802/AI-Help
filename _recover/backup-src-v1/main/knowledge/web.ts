/**
 * 网页内容抓取 —— 对应原版 `Shared/URLFetcher.swift`。
 * 抓取公开网页并抽取正文文本，用于知识库导入与公司调研。
 */

const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

const MAX_CONTENT_LENGTH = 40_000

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
    .replace(/&amp;/g, '&')
    .replace(/&#(\d+);/g, (_match, code) => String.fromCharCode(Number(code)))
}

/** 抽取 <title> */
export function extractTitle(html: string): string {
  const match = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)
  return match ? decodeEntities(match[1]).replace(/\s+/g, ' ').trim() : ''
}

/** 把 HTML 转成可读正文 */
export function htmlToText(html: string): string {
  // 优先取语义化的正文容器，取不到再退回整页
  const candidates = [
    /<article[^>]*>([\s\S]*?)<\/article>/i,
    /<main[^>]*>([\s\S]*?)<\/main>/i,
    /<div[^>]+(?:id|class)="[^"]*(?:content|article|post|markdown)[^"]*"[^>]*>([\s\S]*?)<\/div>/i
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

/** 抓取一个公开网页并抽取正文 */
export async function fetchWebPage(url: string): Promise<FetchedPage> {
  const normalized = /^https?:\/\//i.test(url) ? url : `https://${url}`

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 20_000)
  let response: Response
  try {
    response = await fetch(normalized, {
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8'
      },
      redirect: 'follow',
      signal: controller.signal
    })
  } finally {
    clearTimeout(timer)
  }

  if (!response.ok) {
    throw new Error(`抓取失败：HTTP ${response.status}`)
  }

  const contentType = response.headers.get('content-type') ?? ''
  const raw = await response.text()

  if (contentType.includes('application/json')) {
    return { url: normalized, title: normalized, text: raw.slice(0, MAX_CONTENT_LENGTH) }
  }

  const text = htmlToText(raw)
  if (!text) throw new Error('该页面没有可提取的正文（可能依赖浏览器端渲染）')

  return { url: normalized, title: extractTitle(raw) || normalized, text }
}

/**
 * 针对 GitHub 仓库链接做一点特殊处理：
 * 直接抓仓库首页拿到的多是导航文字，改抓 README。
 */
export async function fetchUrl(url: string): Promise<FetchedPage> {
  const githubMatch = url.match(/^https?:\/\/github\.com\/([^/]+)\/([^/?#]+)\/?$/i)
  if (githubMatch) {
    const [, owner, repo] = githubMatch
    for (const branch of ['main', 'master']) {
      try {
        const rawUrl = `https://raw.githubusercontent.com/${owner}/${repo}/${branch}/README.md`
        const response = await fetch(rawUrl, { headers: { 'User-Agent': USER_AGENT } })
        if (response.ok) {
          const text = await response.text()
          return {
            url,
            title: `${owner}/${repo} README`,
            text: text.slice(0, MAX_CONTENT_LENGTH)
          }
        }
      } catch {
        /* 换下一个分支名继续尝试 */
      }
    }
  }
  return fetchWebPage(url)
}

