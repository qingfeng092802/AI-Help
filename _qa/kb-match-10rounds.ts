/* eslint-disable */
/**
 * 10 轮 A/B 对比：1.0.5（字符级覆盖率） vs 1.0.6（token 级 + 闸门 + 内置停用词）。
 *
 * 基线不是手写复刻的，是从 git 45f4972 原样取出的旧实现（`fixtures/kb-match-legacy.ts`），
 * 只改了 import 路径和函数名，逻辑一字未动。
 *
 * 每轮跑一组问法（6 个），10 轮共 60 个问法，覆盖 10 种失败模式；
 * 知识库固定 100 条（40 条真实资料 + 60 条同领域干扰），模拟「库用久了之后」的状态。
 *
 * 跑法：
 *   npx esbuild _qa/kb-match-10rounds.ts --bundle --platform=node --format=cjs \
 *     --outfile=_qa/kb-match-10rounds.cjs --external:electron && node _qa/kb-match-10rounds.cjs
 */

import { findKbMatch } from '../src/shared/kbMatch'
import { findKbMatchLegacy } from './fixtures/kbMatch-legacy'
import { GROUPS, REAL, allSeeds, toKb } from './fixtures/kb-corpus'
import type { Case } from './fixtures/kb-corpus'

const ALL = allSeeds()
const KB_CURRENT = toKb(ALL, false)
const KB_ALIAS = toKb(ALL, true)
const ACTIVE = ['kb']

const hitOf = (m: { entryId: string } | null): string | null => (m ? m.entryId : null)

/* ------------------------------------------------------------------ */
/* 上下文合并（建议做的零成本改进，单独一列看收益）                      */
/* ------------------------------------------------------------------ */

const VAGUE =
  /^(那|这|它|他|她)?(它|这个|那个|这样|那么)?(又|还)?(有|是)?(什么|啥|怎么|如何|为什么|为啥)?(呢|吗|吧)?[?？。！!]*$/

function shouldMerge(prev: string | undefined, q: string): boolean {
  if (!prev) return false
  const bare = q.replace(/[\s。，、？！,.?!]/g, '')
  return bare.length <= 12 && (VAGUE.test(bare) || /(它|这个|那个|这样|那么|该方案|这套)/.test(bare))
}

function withContext(c: Case): string {
  return shouldMerge(c.prev, c.q) && c.prev ? `${c.prev} ${c.q}` : c.q
}

/* ------------------------------------------------------------------ */
/* 计时                                                                */
/* ------------------------------------------------------------------ */

function timeAvg(fn: () => void, iter = 300): number {
  fn()
  const t0 = process.hrtime.bigint()
  for (let i = 0; i < iter; i += 1) fn()
  return Number(process.hrtime.bigint() - t0) / 1e6 / iter
}

/* ------------------------------------------------------------------ */
/* 跑 10 轮                                                            */
/* ------------------------------------------------------------------ */

interface RoundRow {
  group: string
  desc: string
  q: string
  note: string
  expect: string
  before: string | null
  after: string | null
  afterCtx: string | null
  afterAlias: string | null
  msBefore: number
  msAfter: number
}

const rows: RoundRow[] = []
const pad = (s: string, n: number): string => {
  const w = [...s].reduce((a, ch) => a + (ch.charCodeAt(0) > 127 ? 2 : 1), 0)
  return s + ' '.repeat(Math.max(0, n - w))
}
const mark = (v: string | null, expect: string): string => (v === expect ? '✓' : v ? '✗' : '·')

console.log(`语料 ${ALL.length} 条（${REAL.length} 条真实 + ${ALL.length - REAL.length} 条干扰）`)
console.log(`问法 ${GROUPS.reduce((a, g) => a + g.cases.length, 0)} 个，分 ${GROUPS.length} 轮\n`)

GROUPS.forEach((g, idx) => {
  console.log(`──────── 第 ${idx + 1} 轮 · ${g.name} · ${g.desc} ────────`)
  console.log(pad('问法', 44) + pad('改前', 7) + pad('改后', 7) + pad('+上下文', 9) + pad('+别名', 7))
  for (const c of g.cases) {
    const before = hitOf(findKbMatchLegacy(c.q, KB_CURRENT, ACTIVE))
    const after = hitOf(findKbMatch(c.q, KB_CURRENT, ACTIVE))
    const afterCtx = hitOf(findKbMatch(withContext(c), KB_CURRENT, ACTIVE))
    const afterAlias = hitOf(findKbMatch(c.q, KB_ALIAS, ACTIVE))
    const msBefore = timeAvg(() => findKbMatchLegacy(c.q, KB_CURRENT, ACTIVE), 120)
    const msAfter = timeAvg(() => findKbMatch(c.q, KB_CURRENT, ACTIVE), 120)
    rows.push({
      group: g.name,
      desc: g.desc,
      q: c.q,
      note: c.note,
      expect: c.expect,
      before,
      after,
      afterCtx,
      afterAlias,
      msBefore,
      msAfter
    })
    console.log(
      pad(c.q, 44) +
        pad(mark(before, c.expect), 7) +
        pad(mark(after, c.expect), 7) +
        pad(mark(afterCtx, c.expect), 9) +
        pad(mark(afterAlias, c.expect), 7)
    )
  }
  console.log('')
})

/* ------------------------------------------------------------------ */
/* 汇总                                                                */
/* ------------------------------------------------------------------ */

const total = rows.length
const count = (key: 'before' | 'after' | 'afterCtx' | 'afterAlias') => {
  const ok = rows.filter((r) => r[key] === r.expect).length
  const wrong = rows.filter((r) => r[key] && r[key] !== r.expect).length
  return { ok, wrong, miss: total - ok - wrong }
}

console.log('════════════════════ 总汇总（60 个问法） ════════════════════')
const COLS = [
  { key: 'before' as const, label: '改前 1.0.5' },
  { key: 'after' as const, label: '改后 1.0.6' },
  { key: 'afterCtx' as const, label: '改后+上下文' },
  { key: 'afterAlias' as const, label: '改后+别名' }
]
console.log(pad('方案', 18) + pad('命中', 12) + pad('误命中', 12) + pad('未命中', 12) + '命中率')
for (const c of COLS) {
  const s = count(c.key)
  console.log(
    pad(c.label, 18) +
      pad(`${s.ok}/${total}`, 12) +
      pad(String(s.wrong), 12) +
      pad(String(s.miss), 12) +
      `${Math.round((s.ok / total) * 100)}%`
  )
}

console.log('\n════════════════════ 分组汇总 ════════════════════')
console.log(pad('组', 20) + pad('改前', 9) + pad('改后', 9) + pad('+上下文', 11) + pad('+别名', 9) + '提升')
for (const g of GROUPS) {
  const rs = rows.filter((r) => r.group === g.name)
  const b = rs.filter((r) => r.before === r.expect).length
  const a = rs.filter((r) => r.after === r.expect).length
  const ac = rs.filter((r) => r.afterCtx === r.expect).length
  const aa = rs.filter((r) => r.afterAlias === r.expect).length
  const delta = a - b
  console.log(
    pad(g.name, 20) +
      pad(`${b}/${rs.length}`, 9) +
      pad(`${a}/${rs.length}`, 9) +
      pad(`${ac}/${rs.length}`, 11) +
      pad(`${aa}/${rs.length}`, 9) +
      (delta > 0 ? `+${delta}` : delta === 0 ? '—' : `${delta}`)
  )
}

/* ------------------------------------------------------------------ */
/* 质量：误命中明细                                                     */
/* ------------------------------------------------------------------ */

const wrongBefore = rows.filter((r) => r.before && r.before !== r.expect)
const wrongAfter = rows.filter((r) => r.after && r.after !== r.expect)
const wrongCtx = rows.filter((r) => r.afterCtx && r.afterCtx !== r.expect)

console.log('\n════════════════════ 误命中明细（答错题，比漏判更严重） ════════════════════')
if (!wrongBefore.length && !wrongAfter.length && !wrongCtx.length) {
  console.log('三个版本都没有误命中。')
} else {
  for (const r of wrongBefore) {
    console.log(`改前   ✗ 「${r.q}」期望 ${r.expect}，实际答成 ${r.before}`)
  }
  for (const r of wrongAfter) {
    console.log(`改后   ✗ 「${r.q}」期望 ${r.expect}，实际答成 ${r.after}`)
  }
  for (const r of wrongCtx) {
    console.log(`+上下文 ✗ 「${r.q}」（上一轮：${r.q}）期望 ${r.expect}，实际答成 ${r.afterCtx}`)
  }
}

/* ------------------------------------------------------------------ */
/* 延迟                                                                */
/* ------------------------------------------------------------------ */

const avgBefore = rows.reduce((a, r) => a + r.msBefore, 0) / total
const avgAfter = rows.reduce((a, r) => a + r.msAfter, 0) / total
const maxAfter = Math.max(...rows.map((r) => r.msAfter))

console.log('\n════════════════════ 延迟（100 条语料） ════════════════════')
console.log(pad('改前 1.0.5', 18) + `${avgBefore.toFixed(3)} ms/次`)
console.log(pad('改后 1.0.6', 18) + `${avgAfter.toFixed(3)} ms/次（最慢 ${maxAfter.toFixed(3)} ms）`)
console.log(pad('增量', 18) + `${(avgAfter - avgBefore >= 0 ? '+' : '') + (avgAfter - avgBefore).toFixed(3)} ms/次`)
console.log(`\n参照：一次 LLM 回答约 1500 ms，匹配耗时占 ${((avgAfter / 1500) * 100).toFixed(2)}%`)

/* ------------------------------------------------------------------ */
/* 稳定性：同一问法重复 10 次结果是否一致（纯函数，验证无随机性）        */
/* ------------------------------------------------------------------ */

console.log('\n════════════════════ 稳定性（同一问法重复 10 次） ════════════════════')
let unstable = 0
for (const r of rows) {
  const first = hitOf(findKbMatch(r.q, KB_CURRENT, ACTIVE))
  for (let i = 0; i < 9; i += 1) {
    if (hitOf(findKbMatch(r.q, KB_CURRENT, ACTIVE)) !== first) unstable += 1
  }
}
console.log(unstable === 0 ? '60 个问法 × 10 次，结果完全一致（确定性算法，无随机波动）' : `发现 ${unstable} 处不一致`)
