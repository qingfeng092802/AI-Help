const fs = require('fs')
const P = (f) => JSON.parse(fs.readFileSync(f, 'utf8'))
const dirs = {
  v2030: '_qa/interview-run/ai-app/',
  v2031: '_qa/interview-run/ai-app/',
  v2033: '_qa/interview-run/ai-app-45-2033/',
  v2033exp: '_qa/interview-run/ai-app-45-2033c/'
}
const ans = {
  v2030: P(dirs.v2030 + 'answers-v2030.json').answers,
  v2031: P(dirs.v2031 + 'answers-v2031.json').answers,
  v2033: P(dirs.v2033 + 'answers.json').answers,
  v2033exp: P(dirs.v2033exp + 'answers.json').answers
}
const sco = {
  v2030: P(dirs.v2030 + 'scores-v2030.json').items,
  v2031: P(dirs.v2030 + 'scores-v2031.json').items,
  v2033: P(dirs.v2033 + 'scores.json').items,
  v2033exp: P(dirs.v2033exp + 'scores.json').items
}
const idx = (a, k) => new Map(a.map((x) => [x.no, x]))
const A = { v2030: idx(ans.v2030), v2031: idx(ans.v2031), v2033: idx(ans.v2033), v2033exp: idx(ans.v2033exp) }
const S = { v2030: idx(sco.v2030), v2031: idx(sco.v2031), v2033: idx(sco.v2033), v2033exp: idx(sco.v2033exp) }
const firstSentence = (t) => {
  const m = String(t).split(/[。！？!?]/)[0] || ''
  return m.trim().length
}
const fences = (t) => (String(t).match(/```/g) || []).length
const NAME = /(AgentDeck|Trinity|StackPilot|SpecKit)/g
const shellName = (t) => {
  const s = String(t)
  let hit = 0
  for (const m of s.matchAll(NAME)) {
    const window = s.slice(Math.max(0, m.index - 40), m.index + 40)
    if (!/\d|[一二三四五六七八九十百千万两]{2,}|百分之/.test(window)) hit++
  }
  return hit
}
const avg = (a, f) => a.reduce((s, x) => s + f(x), 0) / a.length
const v = ['v2030', 'v2031', 'v2033', 'v2033exp']
const out = []
out.push('# v2.0.33 减法手术 · 45 题 live 回归')
out.push('')
out.push('## 1. 总分与维度均值')
out.push('')
out.push('| 版本 | total | correct | depth | usable | delivery |')
out.push('| --- | --- | --- | --- | --- | --- |')
for (const k of v) {
  const items = sco[k]
  out.push(`| ${k} | ${avg(items, (x) => x.total).toFixed(2)} | ${avg(items, (x) => x.correct).toFixed(2)} | ${avg(items, (x) => x.depth).toFixed(2)} | ${avg(items, (x) => x.usable).toFixed(2)} | ${avg(items, (x) => x.delivery).toFixed(2)} |`)
}
out.push('')
out.push('## 2. 逐题对照（45 题）')
out.push('')
out.push('| # | 2.0.30 | 2.0.31 | 2.0.33 | 2.0.33-实验 | 字数 30/b | 首句 30/b | 围栏 30/b | 空壳名 30/b |')
out.push('| --- | --- | --- | --- | --- | --- | --- | --- | --- |')
let fence30 = 0, fenceB = 0, shell30 = 0, shellB = 0
for (let no = 1; no <= 45; no++) {
  const a0 = A.v2030.get(no), ab = A.v2033exp.get(no)
  const s0 = S.v2030.get(no), s1 = S.v2031.get(no), s3 = S.v2033.get(no), sb = S.v2033exp.get(no)
  const f0 = a0 ? fences(a0.answer) : 0, fb = ab ? fences(ab.answer) : 0
  const h0 = a0 ? shellName(a0.answer) : 0, hb = ab ? shellName(ab.answer) : 0
  fence30 += f0; fenceB += fb; shell30 += h0; shellB += hb
  out.push(`| #${no} | ${s0 ? s0.total : '-'} | ${s1 ? s1.total : '-'} | ${s3 ? s3.total : '-'} | ${sb ? sb.total : '-'} | ${a0 ? a0.chars : '-'}/${ab ? ab.chars : '-'} | ${a0 ? firstSentence(a0.answer) : '-'}/${ab ? firstSentence(ab.answer) : '-'} | ${f0}/${fb} | ${h0}/${hb} |`)
}
out.push('')
const st = (src, f) => src.map(f)
const fs33 = ans.v2033.map((x) => (x.answer.match(/```/g) || []).length)
const fs30 = ans.v2030.map((x) => (x.answer.match(/```/g) || []).length)
const sh33 = ans.v2033.map((x) => shellName(x.answer))
const sh30 = ans.v2030.map((x) => shellName(x.answer))
out.push('## 3. 结构指标汇总（2.0.30 → 2.0.33）')
out.push('')
out.push('| 指标 | 2.0.30 | 2.0.33 |')
out.push('| --- | --- | --- |')
out.push(`| 平均字数 | ${avg(ans.v2030, (x) => x.chars).toFixed(0)} | ${avg(ans.v2033, (x) => x.chars).toFixed(0)} |`)
out.push(`| 平均首句字数 | ${avg(ans.v2030, (x) => firstSentence(x.answer)).toFixed(1)} | ${avg(ans.v2033, (x) => firstSentence(x.answer)).toFixed(1)} |`)
out.push(`| 超 45 字首句题数 | ${ans.v2030.filter((x) => firstSentence(x.answer) > 45).length} | ${ans.v2033.filter((x) => firstSentence(x.answer) > 45).length} |`)
out.push(`| 最长首句 | ${Math.max(...ans.v2030.map((x) => firstSentence(x.answer)))} | ${Math.max(...ans.v2033.map((x) => firstSentence(x.answer)))} |`)
out.push(`| 代码围栏总数 | ${fs30.reduce((a, b) => a + b, 0)} | ${fs33.reduce((a, b) => a + b, 0)} |`)
out.push(`| 空壳项目名 | ${sh30.reduce((a, b) => a + b, 0)} | ${sh33.reduce((a, b) => a + b, 0)} |`)
out.push('')
out.push('## 4. 重点题')
out.push('')
out.push('| # | 题 | 2.0.30 | 2.0.31 | 2.0.33 | 2.0.33-实验 | 判定(本轮 vs 2.0.30) |')
out.push('| --- | --- | --- | --- | --- | --- | --- |')
for (const no of [4, 6, 10, 21, 22, 24, 29, 35, 38, 40]) {
  const q = (A.v2033.get(no) || {}).question || ''
  const s0 = S.v2030.get(no), s1 = S.v2031.get(no), s3 = S.v2033.get(no), sb = S.v2033exp.get(no)
  const d = s3 && s0 ? s3.total - s0.total : 0
  out.push(`| #${no} | ${q.slice(0, 26)} | ${s0 ? s0.total : '-'} | ${s1 ? s1.total : '-'} | ${s3 ? s3.total : '-'} | ${sb ? sb.total : '-'} | ${d >= 0.2 ? '↑' : d <= -0.2 ? '↓' : '持平'} |`)
}
out.push('')
out.push('## 5. 本轮 vs 2.0.30 的逐题分差排行')
out.push('')
const rows = []
for (let no = 1; no <= 45; no++) {
  const s0 = S.v2030.get(no), s3 = S.v2033.get(no)
  if (s0 && s3) rows.push({ no, s0: s0.total, s3: s3.total, d: s3.total - s0.total, missing: s3.missing })
}
rows.sort((a, b) => a.d - b.d)
out.push('| # | 2.0.30 | 2.0.33 | Δ | 漏点 |')
out.push('| --- | --- | --- | --- | --- |')
for (const r of rows) out.push(`| #${r.no} | ${r.s0} | ${r.s3} | ${r.d >= 0 ? '+' : ''}${r.d.toFixed(1)} | ${String(r.missing || '').slice(0, 46)} |`)
const md = out.join('\n')
const file = '_qa/interview-run/ai-app-45-2033/回归报告-v2.0.33-45题.md'
fs.writeFileSync(file, md, 'utf8')
console.log('written ' + file)