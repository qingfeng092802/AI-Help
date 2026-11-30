/**
 * 三版对照（定向 10 题）：v2.0.30 vs v2.0.31 vs 本轮修复。
 *
 * 为什么不直接复用 `ai-app-ab.cjs`：那个脚本是「两份 45 题」的两列对照，而本轮
 * 只跑了被改动波及的 10 题（45 题全量 live 复测既慢又烧额度，且未改动的题不可能
 * 变化）。三列对照 + 形态指标（首句长度 / 代码围栏 / 空壳项目名 / 耗时）塞不进
 * 两列模板，所以单写一个只读的比较器。
 *
 * 判据与 `ai-app-report.cjs` 同源：firstSentence / zh 口径照抄，
 * 绝对化断言走 `absolute-claim.cjs`，项目名用同一个 INTERNAL 正则。
 *
 * 用法：
 *   node _qa/e2e/ai-app-compare3.cjs
 * 可用环境变量覆盖路径：
 *   IA_CMP_A_ANSWERS / IA_CMP_A_SCORES（v2.0.30）
 *   IA_CMP_B_ANSWERS / IA_CMP_B_SCORES（v2.0.31）
 *   IA_CMP_C_ANSWERS / IA_CMP_C_SCORES（本轮）
 *   IA_CMP_NOS（题号，默认 4,6,10,21,22,24,29,35,38,40）
 */
const fs = require('fs')
const path = require('path')

const DIR = path.join(__dirname, '..', 'interview-run', 'ai-app')
const R10 = path.join(__dirname, '..', 'interview-run', 'ai-app-r10')

const FILES = {
  A: {
    label: 'v2.0.30',
    answers: process.env.IA_CMP_A_ANSWERS || path.join(DIR, 'answers-v2030.json'),
    scores: process.env.IA_CMP_A_SCORES || path.join(DIR, 'scores-v2030.json')
  },
  B: {
    label: 'v2.0.31',
    answers: process.env.IA_CMP_B_ANSWERS || path.join(DIR, 'answers-v2031.json'),
    scores: process.env.IA_CMP_B_SCORES || path.join(DIR, 'scores-v2031.json')
  },
  C: {
    label: '本轮修复',
    answers: process.env.IA_CMP_C_ANSWERS || path.join(R10, 'answers.json'),
    scores: process.env.IA_CMP_C_SCORES || path.join(R10, 'scores.json')
  }
}

const NOS = (process.env.IA_CMP_NOS || '4,6,10,21,22,24,29,35,38,40')
  .split(',')
  .map((x) => Number(x.trim()))
  .filter((n) => Number.isFinite(n))

const { isAbsoluteClaim } = require('./absolute-claim.cjs')

const zh = (s) => String(s || '').replace(/\s/g, '').length
const firstSentence = (s) => {
  const m = String(s || '').match(/^[\s\S]*?[。！？!?\n]/)
  return (m ? m[0] : String(s || '')).trim()
}
const INTERNAL = /(AgentDeck|SpecKit|Trinity|StackPilot)/g
/**
 * 「空壳项目名」口径（比 v2.0.31 报告更严）：
 *
 * 只报名字不给数据 = 名字出现处 ±40 字内找不到任何量化证据。判定证据时阿拉伯数字
 * 与中文数量词都算（「两千七百多条」「四层」都算真数据），所以不能用「整篇有没有数字」
 * 这种粗判据 —— 本轮 #40 明明带了「两千七百多条用例」，粗判会把它误判成空壳。
 */
const NUM =
  /(\d|[一二三四五六七八九十百千万两]{2,}|百分之|[一二三四五六七八九十两]\s*(?:条|个|层|家|倍|秒|分|次|人|篇|款))/
const hasQuant = (t, i) => NUM.test(t.slice(Math.max(0, i - 40), i + 40))
const f1 = (n) => (Math.round(n * 100) / 100).toFixed(2)
const f2 = (n) => (Math.round(n * 10) / 10).toFixed(1)
const avg = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0)

function load(key) {
  const v = FILES[key]
  if (!fs.existsSync(v.answers)) return null
  const ans = JSON.parse(fs.readFileSync(v.answers, 'utf8'))
  const sc = fs.existsSync(v.scores) ? JSON.parse(fs.readFileSync(v.scores, 'utf8')) : { items: [] }
  const byNo = new Map((sc.items || []).map((s) => [s.no, s]))
  return {
    label: v.label,
    rows: new Map(
      (ans.answers || []).map((x) => {
        const text = x.answer || ''
        const s = byNo.get(x.no) || {}
        const names = [...new Set(text.match(INTERNAL) || [])]
        const nameHits = [...text.matchAll(INTERNAL)].map((m) => m.index || 0)
        return [
          x.no,
          {
            total: typeof s.total === 'number' ? s.total : null,
            chars: x.chars ?? zh(text),
            firstLen: zh(firstSentence(text)),
            ms: x.ms ?? null,
            fences: (text.match(/```/g) || []).length,
            names,
            nameCount: nameHits.length,
            // 空壳 = 报了项目名，但名字附近找不到任何量化证据（名字成了装饰）
            hollow: names.length > 0 && !nameHits.some((i) => hasQuant(text, i)),
            absolute: isAbsoluteClaim(text),
            error: x.error || ''
          }
        ]
      })
    )
  }
}

const sets = { A: load('A'), B: load('B'), C: load('C') }
const cell = (row, key) => {
  const s = sets[key]
  if (!s) return '—'
  const r = s.rows.get(key_i)
  return r ? r[field] : '—'
}
let field = 'total'
let key_i = 0

const fmt = (v, digits = 2) => (v === null || v === undefined || v === '' ? '—' : typeof v === 'number' ? v.toFixed(digits) : String(v))

console.log('## 三版逐题对照（定向 10 题）')
console.log('')
for (const k of ['A', 'B', 'C']) {
  const s = sets[k]
  console.log(`- 列 ${k} = ${s ? s.label : '**缺失**'}（${s ? s.rows.size + ' 题' : FILES[k].answers + ' 不存在'}）`)
}
console.log('')
console.log(
  '| 题号 | ' +
    ['总分', '字数', '首句', '耗时ms', '围栏', '空壳名']
      .map((h) => `${h}(30) | ${h}(31) | ${h}(本轮)`)
      .join(' | ') +
    ' |'
)
console.log('|' + '---|'.repeat(19))

const summary = []
for (const no of NOS) {
  const cells = []
  for (const k of ['A', 'B', 'C']) {
    const r = sets[k]?.rows.get(no)
    cells.push(r)
  }
  const [a, b, c] = cells
  const pick = (idx, f, digits = 2) => fmt(cells[idx] ? cells[idx][f] : null, digits)
  const flag = (idx, f) => (cells[idx] ? (cells[idx][f] ? 'yes' : 'no') : '—')
  console.log(
    `| #${no} | ` +
      `${pick(0, 'total')} | ${pick(1, 'total')} | ${pick(2, 'total')} | ` +
      `${pick(0, 'chars', 0)} | ${pick(1, 'chars', 0)} | ${pick(2, 'chars', 0)} | ` +
      `${pick(0, 'firstLen', 0)} | ${pick(1, 'firstLen', 0)} | ${pick(2, 'firstLen', 0)} | ` +
      `${pick(0, 'ms', 0)} | ${pick(1, 'ms', 0)} | ${pick(2, 'ms', 0)} | ` +
      `${pick(0, 'fences', 0)} | ${pick(1, 'fences', 0)} | ${pick(2, 'fences', 0)} | ` +
      `${flag(0, 'hollow')} | ${flag(1, 'hollow')} | ${flag(2, 'hollow')} |`
  )
  summary.push({ no, a, b, c })
}
console.log('')

const tot = (k) => {
  const s = sets[k]
  if (!s) return '—'
  const scored = NOS.map((n) => s.rows.get(n)).filter((r) => r && typeof r.total === 'number')
  return scored.length ? f1(avg(scored.map((r) => r.total))) : '—'
}
console.log('## 汇总（10 题均分）')
console.log('')
console.log(`- v2.0.30：**${tot('A')}**  ·  v2.0.31：**${tot('B')}**  ·  本轮修复：**${tot('C')}**`)
console.log('')

console.log('## 重点验收项')
console.log('')
const get = (k, no) => sets[k]?.rows.get(no)
const fence = (k) => NOS.filter((n) => (get(k, n)?.fences || 0) > 0)
const hollow = (k) => NOS.filter((n) => get(k, n)?.hollow)
const abs = (k) => NOS.filter((n) => get(k, n)?.absolute)
const longFirst = (k, t = 45) => NOS.filter((n) => (get(k, n)?.firstLen || 0) > t)
console.log(`- ① 代码围栏：#v2.0.31=${JSON.stringify(fence('B'))} → 本轮=${JSON.stringify(fence('C'))}`)
console.log(`- ② #24 总分：v2.0.30=${fmt(get('A', 24)?.total)} / v2.0.31=${fmt(get('B', 24)?.total)} / 本轮=${fmt(get('C', 24)?.total)}`)
console.log(`- ③ 空壳项目名题号：v2.0.31=${JSON.stringify(hollow('B'))} → 本轮=${JSON.stringify(hollow('C'))}`)
console.log(`- ④ 首句 >45 字题号：v2.0.30=${JSON.stringify(longFirst('A'))} / v2.0.31=${JSON.stringify(longFirst('B'))} / 本轮=${JSON.stringify(longFirst('C'))}`)
console.log(`- ⑤ ABSOLUTE 误报：v2.0.31=${JSON.stringify(abs('B'))} → 本轮=${JSON.stringify(abs('C'))}（#21 单列：${get('C', 21)?.absolute ? '仍判违规' : '已不误报'}）`)

const errs = []
for (const k of ['A', 'B', 'C']) for (const [no, r] of sets[k]?.rows || []) if (r.error) errs.push(`${k}#${no}: ${r.error}`)
if (errs.length) {
  console.log('')
  console.log('## 失败题（如实记录）')
  console.log('')
  for (const e of errs) console.log(`- ${e}`)
}