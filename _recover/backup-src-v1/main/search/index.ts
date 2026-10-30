/**
 * 联网搜索 —— 只给「公司调研」用，**不进答题链路**。
 *
 * 为什么不做「答题时知识库没命中就联网搜」：
 *   1. 真实数据（254 个去重问题，77 场）里真正需要联网的只有 1–3 个（约 1%），
 *      其中最有价值的那条「你对我们公司有什么了解吗」已经被公司调研覆盖；
 *   2. 首字延迟实测中位数 697ms（区间 367–1126ms），加一次搜索变成 1.1–2s，
 *      面试现场卡 1.5 秒比答得不全严重得多；
 *   3. 搜索结果不可核验——八股题模型本身可靠，搜错了照着念比不念更糟。
 *
 * 公司调研在**准备阶段**，加 3 秒、花 8 分钱都无所谓，所以搜索放这里。
 *
 * 当前只实现 DeepSeek Search：
 *   · 复用模型那把 Key（用户本来就有，不用再注册一家、再充一次钱）；
 *   · $0.75/千次（≈¥5.4），比博查（¥36/千次）、Tavily（≈¥57/千次）便宜一个量级；
 *   · 返回的 `summary` 字段是 600–800 字、明确写着「intended to be read by a model」，
 *     正好是 RAG 要的粒度，不用自己抓正文再切。
 * 换成别的服务商只需要在 `searchWeb` 里加一个分支。
 */

import type { SearchProvider } from '../../shared/types'

export type { SearchProvider }

export interface SearchHit {
  title: string
  url: string
  /** 给模型读的长摘要（600–800 字），缺失时退回 snippet */
  summary: string
  /** 发布时间，未知为 undefined */
  date?: string
  /** 站点权威度 0–4，-1 未知 */
  authority?: number
  /** 相关度 0–3，1.5 以上算高质量 */
  score?: number
}

export interface SearchOptions {
  provider: SearchProvider
  apiKey: string
  count?: number
  timeoutMs?: number
}

/** 低于这个相关度的结果直接丢——宁可少给模型几条，也别塞噪声 */
const MIN_SCORE = 1.2
const DEFAULT_COUNT = 5
const DEFAULT_TIMEOUT = 12_000

interface DeepSeekResult {
  title?: string
  url?: string
  snippet?: string
  summary?: string
  date?: string | null
  authority?: number
  rerank_score?: number
}

/**
 * 搜索一次。失败时**抛异常**而不是返回空数组——
 * 空数组会被上层当成「这家公司网上没信息」，而实际可能是 Key 错了或超时了，
 * 两者对用户的意义完全不同（一个该改提示词，一个该去充值）。
 */
export async function searchWeb(query: string, opts: SearchOptions): Promise<SearchHit[]> {
  const trimmed = String(query ?? '').trim()
  if (!trimmed) return []
  if (opts.provider === 'off') {
    throw new Error('联网搜索已关闭：请在设置里选择搜索服务商')
  }
  if (!opts.apiKey) {
    throw new Error('缺少搜索 API Key：请在设置里填写（可以直接复用 DeepSeek 的 Key）')
  }

  if (opts.provider === 'deepseek') {
    return searchDeepSeek(trimmed, opts)
  }
  throw new Error(`未支持的搜索服务商：${String(opts.provider)}`)
}

async function searchDeepSeek(query: string, opts: SearchOptions): Promise<SearchHit[]> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? DEFAULT_TIMEOUT)
  try {
    const response = await fetch('https://api.deepseek.com/v1/tools/search', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${opts.apiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        query: query.slice(0, 128),
        count: Math.min(50, Math.max(1, opts.count ?? DEFAULT_COUNT)),
        /**
         * 不取正文（`need_content: false`）：
         * `summary` 已经是给模型读的长摘要，正文动辄上万字，取回来还得自己切，
         * 反而更容易把无关段落喂进提示词。真需要正文时按 url 再调 Fetch。
         */
        need_content: false
      }),
      signal: controller.signal
    })

    if (!response.ok) {
      const detail = await response.text().catch(() => '')
      throw new Error(describeSearchError(response.status, detail))
    }

    const payload = (await response.json()) as { results?: DeepSeekResult[] }
    const results = Array.isArray(payload.results) ? payload.results : []
    return results
      .map((item) => ({
        title: String(item.title ?? '').trim(),
        url: String(item.url ?? '').trim(),
        summary: String(item.summary || item.snippet || '').trim(),
        date: item.date ? String(item.date) : undefined,
        authority: typeof item.authority === 'number' ? item.authority : undefined,
        score: typeof item.rerank_score === 'number' ? item.rerank_score : undefined
      }))
      .filter((hit) => hit.url && hit.summary && (hit.score ?? 0) >= MIN_SCORE)
  } finally {
    clearTimeout(timer)
  }
}

/**
 * 把 HTTP 错误翻译成用户能照着做的动作。
 *
 * 401 / 402 是最高频的两个：前者 Key 填错或过期，后者余额不足。
 * 直接把状态码抛给用户等于没说。
 */
function describeSearchError(status: number, detail: string): string {
  const tail = detail ? `（${detail.slice(0, 200)}）` : ''
  switch (status) {
    case 401:
      return '搜索失败：API Key 无效，请到设置里重新填写' + tail
    case 402:
      return '搜索失败：账户余额不足，请先充值' + tail
    case 429:
      return '搜索失败：请求太频繁，稍等几秒再试' + tail
    case 400:
      return '搜索失败：查询词不合法（1–128 个字符）' + tail
    default:
      return `搜索失败：HTTP ${status}${tail}`
  }
}

/**
 * 把搜索结果拼成给模型看的材料。
 *
 * 编号 + 来源 + 时间一起给：模型写「近期动态」时必须能说清「这是哪年的消息」，
 * 否则会把 2023 年的融资当成今年的事。`date` 缺失时写「时间未知」，
 * 让模型在输出里如实标注，而不是自己猜一个年份。
 */
export function formatSearchMaterial(company: string, hits: SearchHit[]): string {
  const blocks = hits.map((hit, index) => {
    const when = hit.date ? hit.date.slice(0, 10) : '时间未知'
    return `[${index + 1}] ${hit.title}\n来源：${hit.url}\n发布：${when}\n${hit.summary}`
  })
  return `公司名称：${company}\n\n以下是联网检索到的公开资料（共 ${hits.length} 条）：\n\n${blocks.join('\n\n')}`
}
