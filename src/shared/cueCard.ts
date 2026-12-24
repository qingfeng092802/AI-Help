/**
 * B2-3：提词要点卡（Cue Card）纯函数提取器（零 API 成本、实时提取）。
 * 从完整口语回答中提取：
 *  - 3 个核心关键词
 *  - 量化数字（QPS / ms / % / 倍 / 万 / 亿等）
 *  - 一句话结论（首句精炼）
 * 解决逐字念稿导致的明显眼球扫读露馅问题。
 */

export interface CueCardData {
  conclusion: string
  keywords: string[]
  metrics: string[]
}

const STOPWORDS = new Set([
  '我们',
  '这个',
  '那个',
  '其实',
  '主要',
  '通过',
  '进行',
  '可以',
  '需要',
  '问题',
  '方案',
  '系统',
  '方面',
  '比如',
  '因为',
  '所以',
  '然后',
  '同时',
  '这里',
  '就是',
  '实现',
  '使用',
  '支持'
])

const METRIC_PATTERN =
  /\d+(?:\.\d+)?(?:\s*(?:%|ms|s|秒|分钟|小时|倍|万|亿|k|K|M|GB|MB|KB|QPS|TPS|P99|P95|人|天|周|月|年|次|条|组|个))/g

export function extractCueCard(answer: string): CueCardData {
  const cleaned = String(answer ?? '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[#*`>]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

  if (!cleaned) {
    return { conclusion: '', keywords: [], metrics: [] }
  }

  // 1. 一句话结论：取首个完整句，限 42 字
  const firstSentence = cleaned.split(/[。！？!?\n]/).find((s) => s.trim().length >= 4)?.trim() || cleaned
  const conclusion = firstSentence.length > 42 ? `${firstSentence.slice(0, 41)}…` : firstSentence

  // 2. 量化数字提取（去重最多 4 个）
  const rawMetrics = cleaned.match(METRIC_PATTERN) ?? []
  const metrics = [...new Set(rawMetrics.map((m) => m.replace(/\s+/g, '')))].slice(0, 4)

  // 3. 3 个核心关键词：优先英文技术词（如 Redis/Kafka/MVCC/O(n)）与高频中文实体词
  const freq = new Map<string, number>()
  const techTerms = cleaned.match(/[A-Za-z][A-Za-z0-9_+#.-]{1,18}/g) ?? []
  for (const term of techTerms) {
    if (term.length < 2) continue
    const key = term
    freq.set(key, (freq.get(key) ?? 0) + 2.5)
  }

  const zhTerms = cleaned.match(/[\u4e00-\u9fa5]{2,5}/g) ?? []
  for (const term of zhTerms) {
    if (STOPWORDS.has(term)) continue
    freq.set(term, (freq.get(term) ?? 0) + 1)
  }

  const keywords = [...freq.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([word]) => word)
    .slice(0, 3)

  return { conclusion, keywords, metrics }
}
