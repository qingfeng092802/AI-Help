/**
 * KB 匹配黄金集（R4）——把「手动跑脚本才知道有没有回归」变成 CI 硬门。
 *
 * 语料：100 条（40 条真实资料 + 60 条同领域干扰），模拟「库用久了」的状态。
 * 问法：10 组 × 6 = 60 个，每组锁定一种失败模式（原样/啰嗦/口语/同义/追问/词序/易混淆/中英/长句/边缘）。
 *
 * 数字来源：2026-11-27 实测（见 `_qa/baseline-2026-11-27.md` 与
 * `_qa/kb-alias-context-eval-2026-10-20.md`）：当前 48/60、误命中 0、别名 51/60、
 * 1.0.5 旧实现 29/60（4 处 const/volatile/this → static）。
 *
 * 三条底线（改动后必须仍然成立）：
 *  1. **误命中必须为 0** —— 答错题比漏判严重得多；
 *  2. **总量与逐组不低于当前水位** —— 允许变好，不允许悄悄变差；
 *  3. **旧实现 29/60 + 4 个固定误命中** —— 锁住 fixture，防止它被顺手改「好看」。
 *
 * 想调整水位只有一条路：改这里的常量，并在 commit 里写清为什么。
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { findKbMatch } from '../src/shared/kbMatch'
import { findKbMatchLegacy } from '../_qa/fixtures/kbMatch-legacy'
import { GROUPS, REAL, allSeeds, toKb } from '../_qa/fixtures/kb-corpus'

const ALL = allSeeds()
const KB = toKb(ALL, false)
const KB_ALIAS = toKb(ALL, true)
const ACTIVE = ['kb']

const TOTAL_CASES = GROUPS.reduce((n, g) => n + g.cases.length, 0)

/** 当前水位（2026-11-27 实测），只许升不许降 */
const FLOORS: Record<string, number> = {
  'G1 原样问': 6,
  'G2 啰嗦问法': 6,
  'G3 口语化': 6,
  'G4 同义改写': 2,
  'G5 追问': 2,
  'G6 词序颠倒': 6,
  'G7 易混淆三连': 5,
  'G8 中英混合': 5,
  'G9 长问句': 6,
  'G10 边缘情况': 4
}

const TOTAL_FLOOR = 48
const ALIAS_FLOOR = 51

/** 1.0.5 旧实现必须恰好 29/60，且误命中固定为这 4 条 */
const LEGACY_CORRECT = 29
const LEGACY_WRONG: ReadonlyArray<readonly [string, string, string]> = [
  ['const 关键字的作用。', 'static', 'const'],
  ['const 关键字的作用', 'static', 'const'],
  ['volatile 关键字的作用', 'static', 'volatile'],
  ['this', 'static', 'this']
]

const hit = (m: { entryId: string } | null): string | null => (m ? m.entryId : null)

function runAll(kb: typeof KB): Array<{ group: string; q: string; expect: string; got: string | null }> {
  return GROUPS.flatMap((g) =>
    g.cases.map((c) => ({ group: g.name, q: c.q, expect: c.expect, got: hit(findKbMatch(c.q, kb, ACTIVE)) }))
  )
}

const rows = runAll(KB)
const correct = rows.filter((r) => r.got === r.expect).length
const wrong = rows.filter((r) => r.got !== null && r.got !== r.expect)

describe('KB 黄金集：语料与问法自检', () => {
  it('语料是 40 条真实 + 60 条干扰，id 唯一', () => {
    expect(ALL.length, '语料条数变了，压力条件就变了').toBe(100)
    expect(REAL.length).toBe(40)
    expect(new Set(ALL.map((s) => s.id)).size).toBe(ALL.length)
  })

  it('问法是 10 组 × 6 = 60，期望 id 都能在真实语料里找到', () => {
    expect(TOTAL_CASES).toBe(60)
    const realIds = new Set(REAL.map((s) => s.id))
    const dangling = rows.filter((r) => !realIds.has(r.expect)).map((r) => `${r.q} → ${r.expect}`)
    expect(dangling, '期望 id 不在语料里，说明用例本身错了').toEqual([])
  })

  it('每个组都在 FLOORS 里登记了水位，防止新增组偷偷绕过门禁', () => {
    const missing = GROUPS.map((g) => g.name).filter((n) => FLOORS[n] === undefined)
    expect(missing).toEqual([])
  })
})

describe('KB 黄金集：当前算法', () => {
  it('误命中必须为 0（答错题比漏判严重）', () => {
    expect(
      wrong.map((r) => `「${r.q}」期望 ${r.expect}，答成 ${r.got}`),
      '出现误命中：宁可返回 null 也不要答错'
    ).toEqual([])
  })

  it(`总命中不低于 ${TOTAL_FLOOR}/60`, () => {
    expect(correct, `当前 ${correct}/${TOTAL_CASES}`).toBeGreaterThanOrEqual(TOTAL_FLOOR)
  })

  for (const g of GROUPS) {
    it(`${g.name}：不低于 ${FLOORS[g.name]}/${g.cases.length}`, () => {
      const got = rows.filter((r) => r.group === g.name && r.got === r.expect).length
      expect(got, `${g.name} 掉到 ${got}/${g.cases.length}（${g.desc}）`).toBeGreaterThanOrEqual(FLOORS[g.name])
    })
  }

  it(`别名配置能救回至少 ${ALIAS_FLOOR}/60（G4 靠它），且不引入误命中`, () => {
    const aliasRows = runAll(KB_ALIAS)
    const ok = aliasRows.filter((r) => r.got === r.expect).length
    const bad = aliasRows.filter((r) => r.got !== null && r.got !== r.expect)
    expect(ok).toBeGreaterThanOrEqual(ALIAS_FLOOR)
    expect(bad.map((r) => `${r.q} → ${r.got}`)).toEqual([])
  })

  it('纯函数：同一问法重复 5 次结果一致', () => {
    const unstable = rows.filter((r) => {
      for (let i = 0; i < 5; i += 1) {
        if (hit(findKbMatch(r.q, KB, ACTIVE)) !== r.got) return true
      }
      return false
    })
    expect(unstable.map((r) => r.q)).toEqual([])
  })

  it('单次匹配耗时 < 5ms（100 条语料；一次 LLM 回答约 1500ms）', () => {
    for (const r of rows) findKbMatch(r.q, KB, ACTIVE) // 预热
    const t0 = process.hrtime.bigint()
    for (let i = 0; i < 3; i += 1) for (const r of rows) findKbMatch(r.q, KB, ACTIVE)
    const ms = Number(process.hrtime.bigint() - t0) / 1e6 / (rows.length * 3)
    expect(ms, `平均 ${ms.toFixed(3)}ms/次`).toBeLessThan(5)
  })
})

describe('KB 黄金集：1.0.5 旧实现基线（锁住 fixture）', () => {
  it(`恰好 ${LEGACY_CORRECT}/60`, () => {
    const legacyRows = GROUPS.flatMap((g) =>
      g.cases.map((c) => ({ q: c.q, expect: c.expect, got: hit(findKbMatchLegacy(c.q, KB, ACTIVE)) }))
    )
    const ok = legacyRows.filter((r) => r.got === r.expect).length
    expect(ok, `旧实现命中 ${ok}/60，fixture 可能被改过`).toBe(LEGACY_CORRECT)
  })

  it('误命中恰好是 const/volatile/this → static 这 4 条', () => {
    const legacyRows = GROUPS.flatMap((g) =>
      g.cases.map((c) => ({ q: c.q, expect: c.expect, got: hit(findKbMatchLegacy(c.q, KB, ACTIVE)) }))
    )
    const bad = legacyRows
      .filter((r) => r.got !== null && r.got !== r.expect)
      .map((r) => [r.q, r.got, r.expect] as const)
      .sort((a, b) => a[0].localeCompare(b[0]))
    const want = [...LEGACY_WRONG].sort((a, b) => a[0].localeCompare(b[0]))
    expect(bad).toEqual(want)
  })
})

describe('KB 黄金集：负例（不该命中任何条目）', () => {
  const recall = JSON.parse(
    readFileSync(fileURLToPath(new URL('../_qa/data/kb_recall.json', import.meta.url)), 'utf-8')
  ) as { negatives: string[] }

  it('10 条软技能/闲聊问题全部返回 null', () => {
    expect(recall.negatives.length).toBe(10)
    const hits = recall.negatives
      .map((q) => [q, hit(findKbMatch(q, KB, ACTIVE))] as const)
      .filter(([, got]) => got !== null)
      .map(([q, got]) => `「${q}」命中 ${got}`)
    expect(hits, '闲聊问题被匹配成知识点，会污染 prompt').toEqual([])
  })
})