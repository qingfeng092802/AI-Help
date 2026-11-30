/* eslint-disable */
/**
 * A/B/C 三版 15 题对抗报告生成器（只读，不改业务代码）。
 *
 * 数据来源：
 *   _qa/interview-run/abc15-{A,B,C}/answers.json + scores.json
 *
 * 输出：
 *   _qa/interview-run/abc15-对抗报告.md（三题型分项表、四维总分表、字数耗时表、
 *   Bad Case 原文并排、逐题明细）
 */
const fs = require('fs')
const path = require('path')

const ROOT = path.resolve(__dirname, '../..')
const VER = ['A', 'B', 'C']
const LABEL = { A: 'A · v2.0.32 原版（重型规则）', B: 'B · DSH v2.0.33（平衡版）', C: 'C · Gemini 精简版' }
const SECTIONS = ['固定题', '半开放题', '开放题']

const load = (v) => {
  const dir = path.join(ROOT, '_qa', 'interview-run', 'abc15-' + v)
  const answers = JSON.parse(fs.readFileSync(path.join(dir, 'answers.json'), 'utf8')).answers
  const scores = JSON.parse(fs.readFileSync(path.join(dir, 'scores.json'), 'utf8')).items
  const byNo = new Map(scores.map((s) => [Number(s.no), s]))
  return answers.map((a) => ({ ...a, score: byNo.get(Number(a.no)) || null }))
}
const D = { A: load('A'), B: load('B'), C: load('C') }

const firstSentence = (t) => {
  const clean = String(t || '').trim()
  const m = clean.match(/^[^。！？\n]{1,200}[。！？]?/)
  return (m ? m[0] : clean).replace(/[「」*#]/g, '').trim()
}
const dims = (s) => (s ? [s.correct, s.depth, s.usable, s.delivery] : [])
const avg = (arr) => (arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0)
const f1 = (n) => n.toFixed(2)

function stats(rows) {
  const sc = rows.map((r) => r.score).filter(Boolean)
  return {
    n: sc.length,
    total: avg(sc.map((s) => s.total)),
    correct: avg(sc.map((s) => s.correct)),
    depth: avg(sc.map((s) => s.depth)),
    usable: avg(sc.map((s) => s.usable)),
    delivery: avg(sc.map((s) => s.delivery)),
    chars: avg(rows.map((r) => r.chars)),
    ms: avg(rows.map((r) => r.ms)),
    fences: rows.reduce((a, r) => a + ((r.answer.match(/```/g) || []).length), 0),
    firstAvg: avg(rows.map((r) => firstSentence(r.answer).length)),
    firstMax: Math.max(...rows.map((r) => firstSentence(r.answer).length)),
    over45: rows.filter((r) => firstSentence(r.answer).length > 45).length
  }
}

const out = []
const p = (s) => out.push(s)

p('# A / B / C 三版提示词 · 15 题对抗报告')
p('')
p('> 同一模型、同一裁判（温度 0）、同一岗位头 + JD + 简历、同一知识库、`kbRetrievalEnabled=true`；')
p('> 三版之间唯一变量是 `IA_PROMPT_VERSION=A|B|C`。三版各 15 题，全部实跑，无 mock。')
p('')
p('## 0. 三轨指纹（证明路由真的切了）')
p('')
const fp = JSON.parse(fs.readFileSync(path.join(__dirname, 'out', 'track-fingerprint.json'), 'utf8'))
p('| 字段 | A | B | C |')
p('| --- | --- | --- | --- |')
for (const k of Object.keys(fp[0])) p(`| ${k} | ${fp.map((r) => r[k]).join(' | ')} |`)
p('')
p('## 1. 三题型分项对比')
p('')
p('| 题型 | 版本 | 均分 | correct | depth | usable | delivery | 平均字数 | 平均耗时 |')
p('| --- | --- | --- | --- | --- | --- | --- | --- | --- |')
for (const sec of SECTIONS) {
  for (const v of VER) {
    const st = stats(D[v].filter((r) => r.section === sec))
    p(
      `| ${sec} | ${v} | **${f1(st.total)}** | ${f1(st.correct)} | ${f1(st.depth)} | ${f1(st.usable)} | ${f1(st.delivery)} | ${st.chars.toFixed(0)} | ${(st.ms / 1000).toFixed(1)}s |`
    )
  }
}
p('')
p('## 2. 总分与四维')
p('')
p('| 版本 | 总分 | correct | depth | usable | delivery |')
p('| --- | --- | --- | --- | --- | --- |')
for (const v of VER) {
  const st = stats(D[v])
  p(`| ${LABEL[v]} | **${f1(st.total)}** | ${f1(st.correct)} | ${f1(st.depth)} | ${f1(st.usable)} | ${f1(st.delivery)} |`)
}
p('')
p('## 3. 字数 / 耗时 / 结构')
p('')
p('| 版本 | 平均字数 | 中位耗时 | 代码围栏 | 平均首句 | 最长首句 | 超 45 字首句 |')
p('| --- | --- | --- | --- | --- | --- | --- |')
for (const v of VER) {
  const st = stats(D[v])
  const msSorted = D[v].map((r) => r.ms).sort((a, b) => a - b)
  const median = msSorted[Math.floor(msSorted.length / 2)]
  p(
    `| ${v} | ${st.chars.toFixed(0)} | ${(median / 1000).toFixed(1)}s | ${st.fences} | ${st.firstAvg.toFixed(1)} | ${st.firstMax} | ${st.over45} |`
  )
}
p('')
p('## 4. 逐题明细（三版并排）')
p('')
p('| # | 题型 | A | B | C | 最优 |')
p('| --- | --- | --- | --- | --- | --- |')
for (let no = 1; no <= 15; no++) {
  const get = (v) => D[v].find((r) => Number(r.no) === no)
  const a = get('A'), b = get('B'), c = get('C')
  const s = { A: a && a.score ? a.score.total : null, B: b && b.score ? b.score.total : null, C: c && c.score ? c.score.total : null }
  const best = Object.entries(s)
    .filter(([, v]) => v != null)
    .sort((x, y) => y[1] - x[1])[0]
  p(
    `| #${no} | ${(a || b || c || {}).section} | ${s.A ?? '-'} | ${s.B ?? '-'} | ${s.C ?? '-'} | ${best ? best[0] + ' (' + best[1] + ')' : '-'} |`
  )
}
p('')
p('## 5. Bad Case 原文并排')
p('')
function worst(section, pick) {
  const spread = VER.map((v) => {
    const rows = D[v].filter((r) => r.section === section && r.score)
    return { v, max: Math.max(...rows.map((r) => r.score.total)), min: Math.min(...rows.map((r) => r.score.total)) }
  })
  return pick(spread)
}
const pickNo = (section, chooser) => {
  let best = null
  for (const r of D.A.filter((x) => x.section === section)) {
    const no = Number(r.no)
    const vals = VER.map((v) => (D[v].find((x) => Number(x.no) === no) || {}).score)
    if (vals.some((s) => !s)) continue
    const spread = Math.max(...vals.map((s) => s.total)) - Math.min(...vals.map((s) => s.total))
    const cand = { no, spread, vals }
    if (!best || chooser(cand, best)) best = cand
  }
  return best ? best.no : null
}

const cases = [
  ['固定题', pickNo('固定题', (c, b) => c.spread > b.spread)],
  ['半开放题', pickNo('半开放题', (c, b) => c.spread > b.spread)],
  ['开放题', pickNo('开放题', (c, b) => c.spread > b.spread)]
]
for (const [sec, no] of cases) {
  if (!no) continue
  const q = (D.A.find((r) => Number(r.no) === no) || {}).question || ''
  p(`### ${sec} · #${no}`)
  p('')
  p(`**题目**：${q}`)
  p('')
  for (const v of VER) {
    const r = D[v].find((x) => Number(x.no) === no)
    const s = r && r.score
    p(`#### ${LABEL[v]}${s ? `（${s.total} 分 · ${s.verdict}）` : ''}`)
    p('')
    p('```text')
    p(String(r.answer).trim())
    p('```')
    p('')
    if (s) {
      p(`- 优点：${String(s.reason || '').replace(/\n/g, ' ')}`)
      p(`- 漏点：${String(s.missing || '—')}`)
      p(`- 修法：${String(s.fix || '—')}`)
      p('')
    }
  }
}

const md = out.join('\n')
const file = path.join(ROOT, '_qa', 'interview-run', 'abc15-对抗报告.md')
fs.writeFileSync(file, md, 'utf8')
console.log('written ' + file + ' (' + md.length + ' 字)')
console.log(md.split('\n').slice(0, 45).join('\n'))