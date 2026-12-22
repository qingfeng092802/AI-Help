#!/usr/bin/env node
/**
 * 离线分析 userData/diag.log 中的 [KV-Cache] 与 [timing] 行。
 * 汇总各题型的 PrefixHit%、TTFT p50/p95 与总耗时 p50/p95（零运行时开销）。
 *
 * 用法：node scripts/analyze-kv-cache.cjs [diag.log 路径]
 */
const fs = require('fs')
const os = require('os')
const path = require('path')

function defaultLogPath() {
  const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming')
  return path.join(appData, 'interview-assistant-win', 'diag.log')
}

function percentile(values, p) {
  if (values.length === 0) return -1
  const sorted = [...values].sort((a, b) => a - b)
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))
  return sorted[idx]
}

function avg(values) {
  if (values.length === 0) return -1
  return values.reduce((sum, v) => sum + v, 0) / values.length
}

function analyzeLogText(text) {
  const kvByType = new Map()
  const timingByType = new Map()
  const kvRe = /\[KV-Cache\]\s+PrefixHit:\s*(\d+)\s*\|\s*Dynamic:\s*(\d+)\s*\|\s*Total:\s*(\d+)\s*\(([\d.]+)%\)\s*\|\s*Type:\s*(\S+)/
  const timingRe = /\[timing\]\s+type=(\S+)\s+prep=(\d+)\s+prompt=(\d+)\s+first=(-?\d+)\s+total=(\d+)/

  for (const line of text.split(/\r?\n/)) {
    const kv = line.match(kvRe)
    if (kv) {
      const type = kv[5]
      if (!kvByType.has(type)) kvByType.set(type, { hits: [], hitTokens: 0, totalTokens: 0 })
      const bucket = kvByType.get(type)
      bucket.hits.push(Number(kv[4]))
      bucket.hitTokens += Number(kv[1])
      bucket.totalTokens += Number(kv[3])
    }
    const tm = line.match(timingRe)
    if (tm) {
      const type = tm[1]
      if (!timingByType.has(type)) timingByType.set(type, { prep: [], first: [], total: [] })
      const bucket = timingByType.get(type)
      bucket.prep.push(Number(tm[2]))
      const first = Number(tm[4])
      if (first >= 0) bucket.first.push(first)
      bucket.total.push(Number(tm[5]))
    }
  }

  const types = new Set([...kvByType.keys(), ...timingByType.keys()])
  const rows = []
  for (const type of [...types].sort()) {
    const kv = kvByType.get(type)
    const tm = timingByType.get(type)
    rows.push({
      type,
      kvSamples: kv ? kv.hits.length : 0,
      avgHitPct: kv ? Number(avg(kv.hits).toFixed(1)) : null,
      weightedHitPct:
        kv && kv.totalTokens > 0 ? Number(((kv.hitTokens / kv.totalTokens) * 100).toFixed(1)) : null,
      timingSamples: tm ? tm.total.length : 0,
      prepP50: tm ? percentile(tm.prep, 50) : null,
      ttftP50: tm && tm.first.length ? percentile(tm.first, 50) : null,
      ttftP95: tm && tm.first.length ? percentile(tm.first, 95) : null,
      totalP50: tm ? percentile(tm.total, 50) : null,
      totalP95: tm ? percentile(tm.total, 95) : null
    })
  }
  return rows
}

function formatReport(rows, logPath) {
  if (rows.length === 0) {
    return `未在 ${logPath} 中发现 [KV-Cache] 或 [timing] 记录。`
  }
  const lines = [
    `KV-Cache 与耗时汇总 (${logPath})`,
    'type | kvN | hitAvg% | hitWeighted% | tmN | prepP50 | ttftP50 | ttftP95 | totalP50 | totalP95',
    '---|---|---|---|---|---|---|---|---|---'
  ]
  for (const r of rows) {
    lines.push(
      [
        r.type,
        r.kvSamples,
        r.avgHitPct ?? '-',
        r.weightedHitPct ?? '-',
        r.timingSamples,
        r.prepP50 !== null ? `${r.prepP50}ms` : '-',
        r.ttftP50 !== null ? `${r.ttftP50}ms` : '-',
        r.ttftP95 !== null ? `${r.ttftP95}ms` : '-',
        r.totalP50 !== null ? `${r.totalP50}ms` : '-',
        r.totalP95 !== null ? `${r.totalP95}ms` : '-'
      ].join(' | ')
    )
  }
  const lowHit = rows.filter((r) => r.weightedHitPct !== null && r.weightedHitPct < 60)
  if (lowHit.length > 0) {
    lines.push('')
    lines.push(
      `提示：题型 ${lowHit.map((r) => r.type).join(', ')} 加权缓存命中率 < 60%，建议排查静态前缀是否被动态段污染。`
    )
  }
  return lines.join('\n')
}

if (require.main === module) {
  const target = process.argv[2] ? path.resolve(process.argv[2]) : defaultLogPath()
  if (!fs.existsSync(target)) {
    console.error(`日志不存在：${target}`)
    process.exit(1)
  }
  const text = fs.readFileSync(target, 'utf8')
  console.log(formatReport(analyzeLogText(text), target))
}

module.exports = { analyzeLogText, formatReport }
