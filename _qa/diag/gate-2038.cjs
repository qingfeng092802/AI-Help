// v2.0.38 封版门槛核对
// 输入：_qa/interview-run/abc100/run-v2038/{answers,scores}.json
//      对照：answers/scores-{A,B,C}.json（v2.0.32 / v2.0.33 / v2.0.37-gemini）
// 门槛（来自 100 题终极对抗报告）：总分 ≥7.75 / usable ≥7.45 / 超 45 字首句 ≤10/100

const fs = require('fs')
const path = require('path')
const root = process.cwd()
const dir = (p) => path.join(root, p)
const jread = (f) => JSON.parse(fs.readFileSync(f, 'utf8'))
const items = (f) => (jread(f).items || [])
const answersOf = (f) => new Map((jread(f).answers || []).map((a) => [a.no, a]))

const run = dir(process.env.IA_RUN_DIR || '_qa/interview-run/abc100/run-v2038')
const scores = items(path.join(run, 'scores.json'))
const answers = answersOf(path.join(run, 'answers.json'))
const dataset = jread(dir('_qa/interview-run/abc100/dataset.json'))
const qmeta = new Map(dataset.questions.map((q) => [q.no, q]))

const prev = {
  A: { s: items(dir('_qa/interview-run/abc100/scores-A.json')), a: answersOf(dir('_qa/interview-run/abc100/answers-A.json')) },
  B: { s: items(dir('_qa/interview-run/abc100/scores-B.json')), a: answersOf(dir('_qa/interview-run/abc100/answers-B.json')) },
  C: { s: items(dir('_qa/interview-run/abc100/scores-C.json')), a: answersOf(dir('_qa/interview-run/abc100/answers-C.json')) }
}

const avg = (arr, k) => arr.reduce((s, x) => s + (x[k] || 0), 0) / Math.max(1, arr.length)
const dims = ['correct', 'depth', 'usable', 'delivery', 'total']

const firstSentence = (t) => {
  const m = String(t || '').replace(/\s+/g, ' ').match(/^[^。！？!?]*[。！？!?]/)
  return (m ? m[0] : String(t || '')).replace(/[。！？!?]$/, '')
}
const hasFence = (t) => /```|^\s*[-*]\s|^\s*\d+\.\s/m.test(String(t || ''))
const NAME_RE = /(AgentDeck|Trinity|StackPilot|SpecKit)/g
const bareNames = (t) => {
  const s = String(t || '')
  let n = 0
  for (const m of s.matchAll(NAME_RE)) {
    const ctx = s.slice(Math.max(0, m.index - 40), m.index + 40)
    if (!/\d|[一二三四五六七八九十百千万两]{2,}|百分之/.test(ctx)) n++
  }
  return n
}

const me = scores.map((x) => {
  const ans = answers.get(x.no)
  const text = ans ? ans.answer || '' : ''
  return { ...x, text, fs: firstSentence(text), chars: [...text.replace(/\s/g, '')].length }
})

console.log('== 四维均值（100 题）==')
console.log('维度      A(2.0.32)  B(2.0.33)  C(gemini)  v2.0.38')
for (const k of dims) {
  console.log(
    k.padEnd(9),
    avg(prev.A.s, k).toFixed(2).padStart(9),
    avg(prev.B.s, k).toFixed(2).padStart(9),
    avg(prev.C.s, k).toFixed(2).padStart(9),
    avg(me, k).toFixed(2).padStart(9)
  )
}

console.log('\n== 门槛核对 ==')
const total = avg(me, 'total')
const usable = avg(me, 'usable')
const over45 = me.filter((x) => [...x.fs].length > 45)
console.log(`总分 ${total.toFixed(2)}  ≥7.75 → ${total >= 7.75 ? 'PASS' : 'FAIL'}`)
console.log(`usable ${usable.toFixed(2)}  ≥7.45 → ${usable >= 7.45 ? 'PASS' : 'FAIL'}`)
console.log(`超 45 字首句 ${over45.length}/100  ≤10 → ${over45.length <= 10 ? 'PASS' : 'FAIL'}`)
console.log(`围栏/列表违规 ${me.filter((x) => hasFence(x.text)).length}  空壳项目名 ${me.reduce((s, x) => s + bareNames(x.text), 0)}`)
console.log(`平均字数 ${(me.reduce((s, x) => s + x.chars, 0) / me.length).toFixed(0)}  平均首句 ${(me.reduce((s, x) => s + [...x.fs].length, 0) / me.length).toFixed(1)}`)

console.log('\n== 五域 ==')
const byDomain = new Map()
for (const x of me) {
  const d = qmeta.get(x.no)?.domain || '未分域'
  if (!byDomain.has(d)) byDomain.set(d, [])
  byDomain.get(d).push(x)
}
for (const [d, arr] of byDomain) {
  const pb = arr.map((x) => prev.B.s.find((y) => y.no === x.no)).filter(Boolean)
  console.log(d.padEnd(22), arr.length.toString().padStart(3), avg(arr, 'total').toFixed(2), ' (B', avg(pb, 'total').toFixed(2), ')')
}

console.log('\n== 首句最长的 6 题 ==')
for (const x of [...me].sort((a, b) => [...b.fs].length - [...a.fs].length).slice(0, 6)) {
  console.log(`#${x.no} ${[...x.fs].length}字  ${x.fs.slice(0, 60)}`)
}

console.log('\n== 相对 B 下滑最多 8 题 ==')
const rows = me.map((x) => {
  const b = prev.B.s.find((y) => y.no === x.no)
  return { no: x.no, me: x.total, b: b ? b.total : null, d: x.total - (b ? b.total : 0) }
})
rows.sort((p, q) => p.d - q.d)
for (const r of rows.slice(0, 8)) console.log(`#${r.no} B=${r.b} v2038=${r.me} ${r.d >= 0 ? '+' : ''}${r.d.toFixed(1)}`)

console.log('\n== 相对 B 上升最多 6 题 ==')
for (const r of rows.slice(-6).reverse()) console.log(`#${r.no} B=${r.b} v2038=${r.me} +${r.d.toFixed(1)}`)

console.log('\n== 低分题（<6）==')
const low = me.filter((x) => x.total < 6).map((x) => `#${x.no}=${x.total}`)
console.log(low.join(' ') || '无')