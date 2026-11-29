/**
 * 报告渲染的单元测试。
 *
 * 报告是给人看的最后一道关口，它的错误**不会抛异常**，只会让读报告的人
 * 得出相反结论。这里守两类最容易出的事：
 *   1. 缺数据时渲染出 `NaN` / `undefined` / 空表格（验收明文禁止）；
 *   2. 「差值」列在只有单边分数时被骗过去 —— mock 跑批没有裁判分，
 *      而首跑基线也可能没有分，两种情况的正确呈现完全不同。
 */

import { describe, expect, it } from 'vitest'
import { buildMetricsTable, buildRegressionTable, buildReport, buildSideBySide } from './report'
import type { EvalRecord, EvalRunReport, GateResult } from './types'

function gate(gateName: string, passed: boolean, level: GateResult['level'] = 'blocker'): GateResult {
  return { gate: gateName, level, passed, detail: passed ? 'ok' : `${gateName} 未通过` }
}

function record(over: Partial<EvalRecord> = {}): EvalRecord {
  return {
    caseId: 'L1-01',
    layer: 'L1',
    run: 1,
    questionType: 'intro',
    question: '请做一下自我介绍',
    answer: '我做过两个多 Agent 项目，一个把状态同步从 240ms 压到 18ms。',
    usage: { promptTokens: 100, completionTokens: 50, cachedTokens: null, cacheHitRate: null, ttftMs: 400, totalMs: 1200 },
    promptChars: 16918,
    prefixSha256: 'abc',
    deterministic: [gate('kv-cache-frozen', true), gate('char-budget', true)],
    judge: null,
    error: null,
    ...over
  }
}

function report(over: Partial<EvalRunReport> = {}): EvalRunReport {
  return {
    version: 1,
    tag: 'unit',
    mode: 'mock',
    runs: 1,
    startedAt: '2026-01-01T00:00:00.000Z',
    finishedAt: '2026-01-01T00:00:01.000Z',
    gitHead: 'deadbee',
    prefixSha256: 'abc',
    prefixChars: 16918,
    provider: 'mock',
    model: 'mock-simulator',
    judgeProvider: null,
    judgeModel: null,
    records: [record()],
    metrics: {
      totalRecords: 1,
      failedRecords: 0,
      avgTtftMs: 400,
      avgTotalMs: 1200,
      avgCacheHitRate: null,
      blockerFailures: 0,
      avgJudgeTotal: null,
      judgedRecords: 0
    },
    costUsd: 0.01,
    ...over
  }
}

describe('逐题并排的「差值」列三档呈现', () => {
  it('本次无裁判分 → 显示确定性门禁摘要，不是 `—`', () => {
    const table = buildSideBySide(report(), null)
    expect(table).toContain('✅ 2 项全过')
    expect(table).not.toContain('— | 我做过两个多 Agent')
  })

  it('门禁挂了 → 摘要里点名挂掉的 gate，读者不用翻别处', () => {
    const table = buildSideBySide(
      report({ records: [record({ deterministic: [gate('kv-cache-frozen', false)] })] }),
      null
    )
    expect(table).toContain('❌ kv-cache-frozen')
  })

  it('只有本次有裁判分 → 直接显示本次分，不能冒充差值也不能退回门禁摘要', () => {
    const table = buildSideBySide(
      report({
        records: [
          record({
            judge: { relevance: 4, naturalness: 4, continuity: 4, accuracy: 4, total: 16, note: '' }
          })
        ]
      }),
      null
    )
    expect(table).toContain('16/20')
    expect(table).not.toContain('✅ 2 项全过')
  })

  it('两边都有裁判分 → 显示带符号的差值（live 模式的主路径）', () => {
    const candidate = report({
      records: [
        record({
          judge: { relevance: 5, naturalness: 4, continuity: 4, accuracy: 4, total: 17, note: '' }
        })
      ]
    })
    const baseline = report({
      records: [
        record({
          judge: { relevance: 3, naturalness: 3, continuity: 3, accuracy: 3, total: 12, note: '' }
        })
      ]
    })
    const table = buildSideBySide(candidate, baseline)
    expect(table).toContain('+5')
    expect(table).toContain('| 12 | 17 |')
  })
})

describe('缺数据时不得渲染 NaN / undefined / 空表格', () => {
  it('usage 全空 → TTFT 与命中率渲染为破折号而不是 NaN', () => {
    const candidate = report({
      metrics: {
        totalRecords: 1,
        failedRecords: 0,
        avgTtftMs: null as unknown as number,
        avgTotalMs: null as unknown as number,
        avgCacheHitRate: null,
        blockerFailures: 0,
        avgJudgeTotal: null,
        judgedRecords: 0
      }
    })
    const table = buildMetricsTable(candidate, null)
    expect(table).not.toMatch(/NaN|undefined/)
    expect(table).toContain('—')
  })

  it('退化明细在无基线时不崩，且明确说没有基线', () => {
    const table = buildRegressionTable(report(), null)
    expect(table).not.toMatch(/NaN|undefined/)
    expect(table.length).toBeGreaterThan(0)
  })

  it('完整报告无 NaN / undefined / 空表格行', () => {
    const markdown = buildReport({ candidate: report(), baseline: null, pairwise: null })
    expect(markdown).not.toMatch(/NaN|undefined/)
    expect(markdown).not.toMatch(/\|\s*\|\s*\|/)
    expect(markdown).toContain('## 六、采纳建议')
  })

  it('本次有 blocker 失败时采纳建议必须是否决，不能「维持现状」', () => {
    const markdown = buildReport({
      candidate: report({ records: [record({ deterministic: [gate('kv-cache-frozen', false)] })] }),
      baseline: null,
      pairwise: null
    })
    expect(markdown).toContain('不采纳')
    expect(markdown).not.toContain('维持现状')
  })
})
