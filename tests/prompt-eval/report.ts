/**
 * Diff 报告生成。
 *
 * 报告的读者是「决定这份提示词改动能不能合」的人，所以只回答三个问题：
 *   1. 全局指标变了没有（TTFT / 缓存命中率 / 胜率 / 确定性失败数）；
 *   2. 哪些用例**旧版过、新版挂**（退化明细，最重要的一段）；
 *   3. 语义上到底谁赢了（裁判均分 + 逐题成对胜负）。
 *
 * 关于 `NaN` 与空表格（验收标准第 4 条明确要求检查）：
 * 所有可能为空的值都走 `fmt()` 统一格式化，`null` 输出 `—` 而不是
 * `NaN`；没有数据的表格整段输出「（无）」而不是留一个只有表头的空壳。
 */

import type { EvalRecord, EvalRunReport, GateResult, PairwiseResult } from './types'

/** 空值统一出口：null / undefined / NaN / Infinity 一律 `—`。 */
export function fmt(value: number | null | undefined, digits = 0): string {
  if (value === null || value === undefined) return '—'
  if (!Number.isFinite(value)) return '—'
  return digits > 0 ? value.toFixed(digits) : String(Math.round(value))
}

export function fmtPercent(value: number | null | undefined, digits = 1): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—'
  return `${(value * 100).toFixed(digits)}%`
}

function fmtMs(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—'
  return `${Math.round(value)} ms`
}

/** 指标对比表。candidate 与 baseline 各自一列，第三列给差值。 */
export function buildMetricsTable(
  candidate: EvalRunReport,
  baseline: EvalRunReport | null
): string {
  const rows: string[] = []
  rows.push('| 指标 | 基线 | 本次 | 差值 | 判定 |')
  rows.push('| --- | --- | --- | --- | --- |')

  const push = (label: string, base: string, now: string, delta: string, verdict: string): void => {
    rows.push(`| ${label} | ${base} | ${now} | ${delta} | ${verdict} |`)
  }

  const b = baseline
  const c = candidate

  push(
    '用例数',
    b ? String(b.metrics.totalRecords) : '—',
    String(c.metrics.totalRecords),
    b ? signed(c.metrics.totalRecords - b.metrics.totalRecords) : '—',
    '—'
  )
  push(
    '失败请求数',
    b ? String(b.metrics.failedRecords) : '—',
    String(c.metrics.failedRecords),
    b ? signed(c.metrics.failedRecords - b.metrics.failedRecords) : '—',
    c.metrics.failedRecords === 0 ? '✅' : '❌ 有请求失败'
  )
  push(
    'TTFT 均值',
    b ? fmtMs(b.metrics.avgTtftMs) : '—',
    fmtMs(c.metrics.avgTtftMs),
    b && c.metrics.avgTtftMs !== null && b.metrics.avgTtftMs !== null
      ? `${Math.round(c.metrics.avgTtftMs - b.metrics.avgTtftMs) >= 0 ? '+' : ''}${Math.round(c.metrics.avgTtftMs - b.metrics.avgTtftMs)} ms`
      : '—',
    '—'
  )
  push(
    '整段耗时均值',
    b ? fmtMs(b.metrics.avgTotalMs) : '—',
    fmtMs(c.metrics.avgTotalMs),
    '—',
    '—'
  )

  const cacheVerdict = ((): string => {
    const rate = c.metrics.avgCacheHitRate
    if (rate === null) return '（无多轮数据）'
    if (rate >= 0.9) return '✅ ≥90%'
    if (rate >= 0.8) return '⚠️ 80–90%'
    return '❌ 跌破 80%'
  })()
  push(
    'KV 命中率（第 2 轮起）',
    b ? fmtPercent(b.metrics.avgCacheHitRate) : '—',
    fmtPercent(c.metrics.avgCacheHitRate),
    '—',
    cacheVerdict
  )

  push(
    '确定性 blocker 失败',
    b ? String(b.metrics.blockerFailures) : '—',
    String(c.metrics.blockerFailures),
    b ? signed(c.metrics.blockerFailures - b.metrics.blockerFailures) : '—',
    c.metrics.blockerFailures === 0 ? '✅' : '❌'
  )
  push(
    '裁判均分（满分20）',
    b ? fmt(b.metrics.avgJudgeTotal, 2) : '—',
    fmt(c.metrics.avgJudgeTotal, 2),
    b && c.metrics.avgJudgeTotal !== null && b.metrics.avgJudgeTotal !== null
      ? signed(c.metrics.avgJudgeTotal - b.metrics.avgJudgeTotal, 2)
      : '—',
    '—'
  )
  push(
    '静态前缀字符',
    b ? String(b.prefixChars) : '—',
    String(c.prefixChars),
    b ? signed(c.prefixChars - b.prefixChars) : '—',
    b && b.prefixSha256 === c.prefixSha256 ? '✅ 未变' : b ? '❌ 变了' : '首次记录'
  )
  push(
    '成本估算（USD）',
    b ? `$${b.costUsd.toFixed(4)}` : '—',
    `$${c.costUsd.toFixed(4)}`,
    '—',
    '—'
  )

  return rows.join('\n')
}

function signed(value: number, digits = 0): string {
  const text = digits > 0 ? value.toFixed(digits) : String(Math.round(value))
  return value > 0 ? `+${text}` : text
}

/** 一条记录里的 blocker 失败（只有这些才算「挂」，warn 不算）。 */
export function blockingOf(record: EvalRecord): GateResult[] {
  return record.deterministic.filter((item) => !item.passed && item.level === 'blocker')
}

/**
 * 退化明细：旧版通过、新版挂掉的用例。
 *
 * 按 `caseId + run` 对齐，因为同一题会跑多次；只对齐 caseId 会把
 * 「第 1 次过、第 2 次挂」的抖动藏起来。
 */
export function buildRegressionTable(
  candidate: EvalRunReport,
  baseline: EvalRunReport | null
): string {
  if (!baseline) return '（无基线，首次运行不计算退化）'
  const baselineMap = new Map<string, EvalRecord>()
  for (const record of baseline.records) baselineMap.set(keyOf(record), record)

  const regressions: string[] = []
  for (const record of candidate.records) {
    const old = baselineMap.get(keyOf(record))
    if (!old) continue
    const oldFailed = blockingOf(old).map((item) => item.gate)
    const nowFailed = blockingOf(record).map((item) => item.gate)
    const newlyBroken = nowFailed.filter((gate) => !oldFailed.includes(gate))
    if (newlyBroken.length === 0) continue
    regressions.push(
      `- **${record.caseId}**（run ${record.run}，${record.questionType}）：${newlyBroken.join('、')}\n` +
        `  - 旧版：${oldFailed.length ? oldFailed.join('、') : '全部通过'}\n` +
        `  - 新版：${nowFailed.join('、')}\n` +
        `  - 新版答案片段：${clip(record.answer, 120)}`
    )
  }
  if (regressions.length === 0) return '✅ 无退化：基线里通过的用例，本次全部仍通过'
  return regressions.join('\n')
}

/** 新增修复：旧版挂、新版过的用例——这类也要列，否则只看退化会误判整体。 */
export function buildImprovementTable(
  candidate: EvalRunReport,
  baseline: EvalRunReport | null
): string {
  if (!baseline) return '（无基线，首次运行不计算修复项）'
  const baselineMap = new Map<string, EvalRecord>()
  for (const record of baseline.records) baselineMap.set(keyOf(record), record)

  const fixes: string[] = []
  for (const record of candidate.records) {
    const old = baselineMap.get(keyOf(record))
    if (!old) continue
    const oldFailed = blockingOf(old).map((item) => item.gate)
    const nowFailed = blockingOf(record).map((item) => item.gate)
    if (oldFailed.length === 0) continue
    const fixed = oldFailed.filter((gate) => !nowFailed.includes(gate))
    if (fixed.length === 0) continue
    fixes.push(`- **${record.caseId}**（run ${record.run}）：${fixed.join('、')} 已通过`)
  }
  return fixes.length === 0 ? '（本次没有新增通过的用例）' : fixes.join('\n')
}

function keyOf(record: EvalRecord): string {
  return `${record.caseId}#${record.run}`
}

function clip(text: string, max: number): string {
  const flat = String(text ?? '').replace(/\s+/g, ' ').trim()
  if (flat.length <= max) return flat || '（空）'
  return `${flat.slice(0, max)}…`
}

/** 逐题并排对比。答案长度按 90 字截断，够看出跑没跑偏又不至于刷屏。 */
export function buildSideBySide(
  candidate: EvalRunReport,
  baseline: EvalRunReport | null
): string {
  const baselineMap = new Map<string, EvalRecord>()
  for (const record of baseline?.records ?? []) baselineMap.set(keyOf(record), record)

  const rows: string[] = []
  rows.push('| 用例 | 层 | 题型 | 基线分 | 本次分 | 差值 | 答案（本次） |')
  rows.push('| --- | --- | --- | --- | --- | --- | --- |')
  for (const record of candidate.records) {
    if (record.run !== 1) continue
    const old = baselineMap.get(keyOf(record))
    const oldScore = old?.judge?.total ?? null
    const newScore = record.judge?.total ?? null
    /**
     * 「差值」列的取值顺序（三档，别合并成一档）：
     *   1. 两边都有裁判分 → 分数差。live 模式启用裁判时走这里；
     *   2. 只有本次有分（首跑基线不含裁判分）→ 直接给本次分，不冒充差值；
     *   3. 本次没分（mock 模式不启用裁判）→ 确定性门禁摘要。
     * 否则 mock 跑批表格通篇是 `—`，读者看不出这行到底过没过；
     * 而只有本次有分时若也退回门禁摘要，就把真实的 20 分制分数吞掉了。
     */
    const deltaCell =
      oldScore !== null && newScore !== null
        ? signed(newScore - oldScore)
        : newScore !== null
          ? `${newScore}/20`
          : gateSummary(record)
    rows.push(
      `| ${record.caseId} | ${record.layer} | ${record.questionType} | ${fmt(oldScore)} | ${fmt(newScore)} | ${deltaCell} | ${clip(record.answer, 90)} |`
    )
  }
  if (rows.length === 2) return '（无记录）'
  return rows.join('\n')
}

/** 单条记录的确定性门禁一句话摘要，供没有裁判分时填表。 */
function gateSummary(record: EvalRecord): string {
  const results = record.deterministic ?? []
  if (results.length === 0) return '（无门禁数据）'
  const blockers = results.filter((item) => item.level === 'blocker' && !item.passed)
  if (blockers.length > 0) {
    return `❌ ${blockers.map((item) => item.gate).join('、')}`
  }
  const warns = results.filter((item) => item.level === 'warn' && !item.passed)
  if (warns.length > 0) return `⚠️ ${warns.map((item) => item.gate).join('、')}`
  return `✅ ${results.length} 项全过`
}

/** 成对盲评汇总。传入逐题结果，输出胜/负/平与小计。 */
export function buildPairwiseTable(results: Array<{ caseId: string; result: PairwiseResult }>): string {
  if (results.length === 0) return '（未启用成对盲评）'
  const rows: string[] = []
  rows.push('| 用例 | 第一轮 | 第二轮(已折算) | 结论 | 理由 |')
  rows.push('| --- | --- | --- | --- | --- |')
  for (const item of results) {
    rows.push(
      `| ${item.caseId} | ${item.result.round1} | ${item.result.round2} | ${verdictLabel(item.result.winner)} | ${clip(item.result.note, 80)} |`
    )
  }
  const win = results.filter((item) => item.result.winner === 'candidate').length
  const lose = results.filter((item) => item.result.winner === 'baseline').length
  const tie = results.filter((item) => item.result.winner === 'tie').length
  rows.push('')
  rows.push(`小计：候选胜 **${win}** / 基线胜 **${lose}** / 平 **${tie}**（共 ${results.length} 题）`)
  return rows.join('\n')
}

function verdictLabel(winner: PairwiseResult['winner']): string {
  if (winner === 'candidate') return '✅ 候选更好'
  if (winner === 'baseline') return '❌ 基线更好'
  return '➖ 平'
}

/** 整份报告。 */
export function buildReport(input: {
  candidate: EvalRunReport
  baseline: EvalRunReport | null
  /**
   * 省略或传 null 都当「没有做盲评」。早期签名要求必传数组，
   * 结果单测里传 null 直接 `null.length` 崩掉 —— 这种崩溃出在报告渲染层，
   * 会把一次已经跑完的评测整份丢掉，所以按空数组兜底。
   */
  pairwise?: Array<{ caseId: string; result: PairwiseResult }> | null
}): string {
  const { candidate, baseline } = input
  const pairwise = input.pairwise ?? []
  const lines: string[] = []
  lines.push(`# Prompt 评测报告 · ${candidate.tag}`)
  lines.push('')
  lines.push(`- 模式：\`${candidate.mode}\`，重复 ${candidate.runs} 轮`)
  lines.push(`- 被测模型：\`${candidate.provider} / ${candidate.model}\``)
  lines.push(
    `- 裁判模型：${candidate.judgeProvider ? `\`${candidate.judgeProvider} / ${candidate.judgeModel}\`` : '未启用'}`
  )
  lines.push(`- 代码版本：\`${candidate.gitHead}\``)
  lines.push(`- 静态前缀：${candidate.prefixChars} 字符 / \`${candidate.prefixSha256.slice(0, 16)}…\``)
  lines.push(`- 时间：${candidate.startedAt} → ${candidate.finishedAt}`)
  if (baseline) {
    lines.push(`- 对比基线：\`${baseline.tag}\`（${baseline.mode}，${baseline.gitHead}）`)
  } else {
    lines.push('- 对比基线：无（本次为首版基线）')
  }
  lines.push('')

  lines.push('## 一、全局指标')
  lines.push('')
  lines.push(buildMetricsTable(candidate, baseline))
  lines.push('')

  lines.push('## 二、退化明细（旧版过 → 新版挂）')
  lines.push('')
  lines.push(buildRegressionTable(candidate, baseline))
  lines.push('')

  lines.push('## 三、修复明细（旧版挂 → 新版过）')
  lines.push('')
  lines.push(buildImprovementTable(candidate, baseline))
  lines.push('')

  lines.push('## 四、逐题并排')
  lines.push('')
  lines.push(buildSideBySide(candidate, baseline))
  lines.push('')

  lines.push('## 五、成对盲评')
  lines.push('')
  lines.push(buildPairwiseTable(pairwise))
  lines.push('')

  lines.push('## 六、采纳建议')
  lines.push('')
  lines.push(adoptionAdvice(candidate, baseline, pairwise))
  lines.push('')

  return lines.join('\n')
}

/**
 * 采纳建议。
 *
 * 规则按「先硬后软」：
 *   硬条件（不满足直接否决）：有 blocker 失败 / 有请求失败 / 前缀变了。
 *   硬条件全满足时看语义：成对盲评候选胜多于基线胜 → 建议采纳；
 *   否则建议维持现状并给出理由。
 *
 * 故意不写「裁判均分高就采纳」：均分差异小于 1 分基本在裁判噪声里，
 * 拿它做决策等于用噪声做决策。
 */
export function adoptionAdvice(
  candidate: EvalRunReport,
  baseline: EvalRunReport | null,
  pairwise: Array<{ caseId: string; result: PairwiseResult }>
): string {
  const reasons: string[] = []
  let blocked = false

  /**
   * blocker 失败数有两个来源：汇总指标与逐条记录。
   * 只看 `metrics.blockerFailures` 会漏掉「指标没算对」的情况 ——
   * 而这一句正是「维持现状 / 不采纳」的唯一分界，读漏了就是错误结论。
   * 所以这里两处取大值，任何一处发现失败都判否决。
   */
  const recordedBlockers = candidate.records.filter(
    (item) => item.deterministic?.some((result) => result.level === 'blocker' && !result.passed)
  ).length
  const blockerCount = Math.max(candidate.metrics.blockerFailures, recordedBlockers)
  if (blockerCount > 0) {
    blocked = true
    reasons.push(`❌ 确定性 blocker 失败 ${blockerCount} 条，必须先修`)
  }
  if (candidate.metrics.failedRecords > 0) {
    blocked = true
    reasons.push(`❌ 有 ${candidate.metrics.failedRecords} 条请求失败，数据不完整`)
  }
  if (baseline && baseline.prefixSha256 !== candidate.prefixSha256) {
    blocked = true
    reasons.push('❌ 静态前缀变化，KV 缓存整批失效——如果不是有意改动，这本身就是退化')
  }
  if (candidate.metrics.avgCacheHitRate !== null && candidate.metrics.avgCacheHitRate < 0.8) {
    blocked = true
    reasons.push(
      `❌ 第 2 轮起 KV 命中率 ${fmtPercent(candidate.metrics.avgCacheHitRate)} 跌破 80%`
    )
  }

  if (!blocked && pairwise.length > 0) {
    const win = pairwise.filter((item) => item.result.winner === 'candidate').length
    const lose = pairwise.filter((item) => item.result.winner === 'baseline').length
    if (win > lose) reasons.push(`✅ 成对盲评候选胜 ${win} / 基线胜 ${lose}，语义上确实更好`)
    else if (win === lose) reasons.push(`➖ 成对盲评 ${win} 胜 ${lose} 负，无显著差异`)
    else reasons.push(`❌ 成对盲评候选 ${win} 胜 ${lose} 负，新版更差`)
  }
  if (!blocked && pairwise.length === 0) {
    reasons.push('（未启用成对盲评，仅凭确定性门禁判断）')
  }

  if (!blocked) reasons.push('✅ 确定性门禁全绿')

  const verdict =
    blocked
      ? '**结论：不采纳 / 需修复。**'
      : pairwise.length > 0 && pairwise.filter((i) => i.result.winner === 'candidate').length >
          pairwise.filter((i) => i.result.winner === 'baseline').length
        ? '**结论：建议采纳。**'
        : '**结论：维持现状（新版无可测收益）。**'

  return [verdict, '', ...reasons.map((line) => `- ${line}`)].join('\n')
}
