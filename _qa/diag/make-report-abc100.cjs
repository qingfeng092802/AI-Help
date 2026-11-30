/* eslint-disable */
/**
 * 100 题三轨对抗报告生成器（只读）。
 *
 * 输入：_qa/interview-run/abc100/{dataset.json, answers-{A,B,C}.json, scores-{A,B,C}.json, shuffle-order.json}
 * 输出：_qa/interview-run/abc100/100题三轨终极对抗报告.md
 *
 * 题型判定（报告第 4 节要用）：
 *   固定题 = 定义/原理型（「什么是 X」「解释一下」「简述」「对比一下」「为什么」开头且不含设计动词）
 *   半开放题 = 设计/优化/权衡型（「如果让你」「怎么防止」「如何设计」「你会从哪些维度」）
 *   开放题 = 行为/经历/主观题（dataset 里 kind=开放题 的 16 题）
 */
const fs = require('fs')
const path = require('path')

const DIR = path.resolve(__dirname, '..', 'interview-run', 'abc100')
const VERS = ['A', 'B', 'C']
const LABEL = {
  A: 'A · v2.0.32 原版（重型规则）',
  B: 'B · DSH v2.0.33（平衡版）',
  C: 'C · Gemini 精简版'
}

const dataset = JSON.parse(fs.readFileSync(path.join(DIR, 'dataset.json'), 'utf8'))
const answers = {}
const scores = {}
for (const v of VERS) {
  answers[v] = JSON.parse(fs.readFileSync(path.join(DIR, `answers-${v}.json`), 'utf8')).answers
  scores[v] = JSON.parse(fs.readFileSync(path.join(DIR, `scores-${v}.json`), 'utf8')).items
}
const order = JSON.parse(fs.readFileSync(path.join(DIR, 'shuffle-order.json'), 'utf8')).order

const scoreOf = (v, no) => scores[v].find((s) => Number(s.no) === Number(no)) || null
const ansOf = (v, no) => answers[v].find((a) => Number(a.no) === Number(no)) || null

const FIXED = new RegExp('^(什么是|简述|解释一下|解释|对比一下|你平时是怎么管理|你知道哪些|为什么)')
const DESIGN = /(如果让你|怎么防止|如何设计|你会从哪些维度|怎么解决|怎么优化|如何优化|怎么评估|如何拆解|如何用|如何构建|如何防止|怎么设计|你会怎么|怎么在|怎么配合)/

function kindOf(q) {
  if (q.kind === '开放题') return '开放题'
  const text = q.question
  if (DESIGN.test(text)) return '半开放题'
  if (FIXED.test(text)) return '固定题'
  return '半开放题'
}
const KIND = new Map(dataset.questions.map((q) => [Number(q.no), kindOf(q)]))

const avg = (arr) => (arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0)
const f1 = (n) => n.toFixed(2)
const firstSentence = (t) => {
  const clean = String(t || '').trim()
  const m = clean.match(/^[^。！？\n]{1,200}[。！？]?/)
  return (m ? m[0] : clean).replace(/[「」*#]/g, '').trim()
}

function stats(list) {
  // list: [{no, version}] → 统计
  const items = list
    .map(({ v, no }) => ({ score: scoreOf(v, no), ans: ansOf(v, no) }))
    .filter((x) => x.score && x.ans)
  const sc = items.map((x) => x.score)
  const texts = items.map((x) => String(x.ans.answer || ''))
  return {
    n: sc.length,
    total: avg(sc.map((s) => s.total)),
    correct: avg(sc.map((s) => s.correct)),
    depth: avg(sc.map((s) => s.depth)),
    usable: avg(sc.map((s) => s.usable)),
    delivery: avg(sc.map((s) => s.delivery)),
    chars: avg(items.map((x) => x.ans.chars)),
    ms: avg(items.map((x) => x.ans.ms)),
    fences: texts.filter((t) => t.includes('```')).length,
    firstAvg: avg(texts.map((t) => firstSentence(t).length)),
    over45: texts.filter((t) => firstSentence(t).length > 45).length,
    maxFirst: Math.max(0, ...texts.map((t) => firstSentence(t).length)),
    empty: texts.filter((t) => !t.trim()).length
  }
}

const allOf = (pred) => dataset.questions.filter(pred).map((q) => Number(q.no))

const out = []
const p = (s) => out.push(s)

const overall = {}
for (const v of VERS) overall[v] = stats(allOf(() => true).map((no) => ({ v, no })))

p('# 100 题三轨终极对抗报告（A / B / C）')
p('')
p('> 300 次真实 API 调用 · 同一模型 · 同一 JD + 简历 · 知识库开启 · 隔离 userData')
p('> **裁判盲评**：每道题的 A/B/C 三份答案先按固定种子随机打乱顺序，用合成 id 送入裁判（温度 0），')
p('> 打分后按 `shuffle-order.json` 的 order 表还原版本标签 —— 位置偏置已被摊平。')
p('')
p('## 1. 总分与四维')
p('')
p('| 版本 | 题数 | 总分 | correct | depth | usable | delivery |')
p('| --- | --- | --- | --- | --- | --- | --- |')
for (const v of VERS) {
  const s = overall[v]
  p(`| ${LABEL[v]} | ${s.n} | **${f1(s.total)}** | ${f1(s.correct)} | ${f1(s.depth)} | ${f1(s.usable)} | ${f1(s.delivery)} |`)
}
p('')
p('## 2. 五大领域分项')
p('')
p('| 领域 | 题数 | A | B | C | 最强 | 领先幅度 |')
p('| --- | --- | --- | --- | --- | --- | --- |')
const domainWins = {}
for (const d of dataset.domains) {
  const nos = dataset.questions.filter((q) => q.domain === d.id).map((q) => Number(q.no))
  const s = {}
  for (const v of VERS) s[v] = stats(nos.map((no) => ({ v, no })))
  const rank = VERS.slice().sort((a, b) => s[b].total - s[a].total)
  domainWins[d.id] = { winner: rank[0], gap: s[rank[0]].total - s[rank[1]].total, s, nos }
  p(
    `| ${d.name} | ${nos.length} | ${f1(s.A.total)} | ${f1(s.B.total)} | ${f1(s.C.total)} | **${rank[0]}** | +${f1(s[rank[0]].total - s[rank[1]].total)} |`
  )
}
p('')
p('各领域四维明细：')
p('')
p('| 领域 | 版本 | correct | depth | usable | delivery |')
p('| --- | --- | --- | --- | --- | --- |')
for (const d of dataset.domains) {
  const { s } = domainWins[d.id]
  for (const v of VERS) p(`| ${d.name} | ${v} | ${f1(s[v].correct)} | ${f1(s[v].depth)} | ${f1(s[v].usable)} | ${f1(s[v].delivery)} |`)
}
p('')

// ===== 3. 长尾 Bad Case =====
const meanOf = (no) => avg(VERS.map((v) => (scoreOf(v, no) || {}).total ?? 0))
const worst = dataset.questions
  .map((q) => ({ no: Number(q.no), question: q.question, mean: meanOf(Number(q.no)) }))
  .sort((a, b) => a.mean - b.mean)
  .slice(0, 5)

p('## 3. 长尾 Bad Case（全库得分最低的 5 题）')
p('')
p('| # | 题型 | 均分 | A | B | C |')
p('| --- | --- | --- | --- | --- | --- |')
for (const w of worst) {
  const s = VERS.map((v) => (scoreOf(v, w.no) || {}).total ?? '-')
  p(`| #${w.no} | ${KIND.get(w.no)} | ${f1(w.mean)} | ${s[0]} | ${s[1]} | ${s[2]} |`)
}
p('')
for (const w of worst) {
  p(`### #${w.no} · ${KIND.get(w.no)} · 均分 ${f1(w.mean)}`)
  p('')
  p(`**题目**：${w.question}`)
  p('')
  for (const v of VERS) {
    const a = ansOf(v, w.no)
    const s = scoreOf(v, w.no)
    p(`#### ${LABEL[v]}（${s ? s.total : '-'} 分 · ${s ? s.verdict : '-'}）`)
    p('')
    p('```text')
    p(String(a ? a.answer : '').trim())
    p('```')
    p('')
    if (s) {
      p(`- 判据：${String(s.reason || '').replace(/\n/g, ' ')}`)
      p(`- 漏点：${String(s.missing || '—')}`)
    }
    p('')
  }
  const dims = VERS.map((v) => {
    const s = scoreOf(v, w.no)
    return s ? `${v}(correct ${s.correct}/depth ${s.depth}/usable ${s.usable})` : v
  })
  p(`**四维对照**：${dims.join(' · ')}`)
  p('')
}

// ===== 4. 核心假设验证 =====
p('## 4. 核心假设验证')
p('')
const byKind = {}
for (const k of ['固定题', '半开放题', '开放题']) {
  byKind[k] = dataset.questions.filter((q) => KIND.get(Number(q.no)) === k).map((q) => Number(q.no))
}
p('| 题型 | 题数 | A | B | C | 最强 |')
p('| --- | --- | --- | --- | --- | --- |')
const kindWins = {}
for (const k of Object.keys(byKind)) {
  const s = {}
  for (const v of VERS) s[v] = stats(byKind[k].map((no) => ({ v, no })))
  const rank = VERS.slice().sort((a, b) => s[b].total - s[a].total)
  kindWins[k] = { s, rank }
  p(`| ${k} | ${byKind[k].length} | ${f1(s.A.total)} | ${f1(s.B.total)} | ${f1(s.C.total)} | **${rank[0]}** |`)
}
p('')
p('假设 1：B 版在开放题上优于 A 版 → ' +
  (kindWins['开放题'].s.B.total > kindWins['开放题'].s.A.total
    ? `**成立**（B ${f1(kindWins['开放题'].s.B.total)} vs A ${f1(kindWins['开放题'].s.A.total)}，领先 ${f1(kindWins['开放题'].s.B.total - kindWins['开放题'].s.A.total)}）`
    : `**不成立**（B ${f1(kindWins['开放题'].s.B.total)} vs A ${f1(kindWins['开放题'].s.A.total)}）`))
p('')
p('假设 2：C 版在固定题上靠极简规则打平 A → ' +
  (() => {
    const gap = kindWins['固定题'].s.A.total - kindWins['固定题'].s.C.total
    return Math.abs(gap) <= 0.1
      ? `**成立**（C ${f1(kindWins['固定题'].s.C.total)} vs A ${f1(kindWins['固定题'].s.A.total)}，差 ${f1(gap)}）`
      : `**未完全成立**（C ${f1(kindWins['固定题'].s.C.total)} vs A ${f1(kindWins['固定题'].s.A.total)}，差 ${f1(gap)}）`
  })())
p('')
p('### 300 条回答的结构指标')
p('')
p('| 版本 | 平均字数 | 平均耗时 | 平均首句 | 最长首句 | 超 45 字首句 | 代码围栏违规 | 空回答 |')
p('| --- | --- | --- | --- | --- | --- | --- | --- |')
for (const v of VERS) {
  const s = overall[v]
  p(
    `| ${v} | ${s.chars.toFixed(0)} | ${(s.ms / 1000).toFixed(1)}s | ${s.firstAvg.toFixed(1)} | ${s.maxFirst} | ${s.over45}/${s.n} | ${s.fences} | ${s.empty} |`
  )
}
p('')
p('盲评可信度：`shuffle-order.json` 记录每题的打乱顺序（种子 `mulberry32(no*7919+17)`），可逐题复核。')
const tie = dataset.questions.filter((q) => {
  const nos = Number(q.no)
  const t = VERS.map((v) => (scoreOf(v, nos) || {}).total ?? 0)
  return Math.max(...t) - Math.min(...t) <= 0.2
}).length
p(`三版差距 ≤0.2 分（统计上打平）的题数：**${tie}/100**。`)
p('')

fs.writeFileSync(path.join(DIR, '100题三轨终极对抗报告.md'), out.join('\n'), 'utf8')
console.log('written ' + path.join(DIR, '100题三轨终极对抗报告.md'))
console.log(out.slice(0, 40).join('\n'))