/**
 * 把 answers.json + scores.json 合成本地可读的面试实测报告（Markdown）。
 *
 * 报告里每题**保留答案全文**——用户要看的是「应用现场会说什么」，截断成摘要就失去意义了。
 * 只在明显超长（>1200 字）时附一行「（原文 N 字，以下为前 1200 字）」。
 *
 * 用法：node _qa/e2e/interview-report.cjs [输出名]
 */
const fs = require('fs')
const path = require('path')

const DIR = path.join(__dirname, '..', 'interview-run')
const OUT = path.join(DIR, process.argv[2] || 'report.md')

const answers = JSON.parse(fs.readFileSync(path.join(DIR, 'answers.json'), 'utf-8'))
const scores = JSON.parse(fs.readFileSync(path.join(DIR, 'scores.json'), 'utf-8'))
const analysisPath = path.join(DIR, 'analysis.json')
const analysis = fs.existsSync(analysisPath) ? JSON.parse(fs.readFileSync(analysisPath, 'utf-8')) : null

const byNo = new Map()
for (const item of scores.items || []) byNo.set(Number(item.no), item)

const ans = answers.answers || []
const scored = ans.map((a) => ({ ...a, s: byNo.get(a.no) })).filter((a) => a.s)

const avg = (list) => (list.length ? list.reduce((s, x) => s + Number(x), 0) / list.length : 0)
const fmt = (n) => Number(n).toFixed(1)

const totalAvg = avg(scored.map((a) => Number(a.s.total || 0)))
const dimAvg = {
  correct: avg(scored.map((a) => Number(a.s.correct || 0))),
  depth: avg(scored.map((a) => Number(a.s.depth || 0))),
  usable: avg(scored.map((a) => Number(a.s.usable || 0))),
  delivery: avg(scored.map((a) => Number(a.s.delivery || 0)))
}

const verdictBuckets = { 优秀: [], 良好: [], 及格: [], 偏弱: [] }
for (const a of scored) {
  const v = a.s.verdict || '偏弱'
  ;(verdictBuckets[v] || verdictBuckets['偏弱']).push(a)
}

const sections = [...new Set(ans.map((a) => a.section))]
const sectionStats = sections.map((name) => {
  const list = scored.filter((a) => a.section === name)
  return { name, count: list.length, avg: avg(list.map((a) => Number(a.s.total || 0))) }
})

const md = []
const push = (line = '') => md.push(line)

push(`# AI 应用开发工程师 · 64 题真题实测报告`)
push()
push(`> 被测对象：InterviewAssistant（本仓库 2.0.29 打包产物，运行中实例）`);
push(`> 通道：\`window.api.ai.ask\` → 真实提示词链路（题型判定 / 字数预算 / 知识库注入 / 前缀缓存全部在链路内）`)
push(`> 网关：\`https://api.scnet.cn/api/llm/v1\`，模型 \`DeepSeek-V4.1-Flash-1017-Event\``)
push(`> 生成时间：${new Date().toISOString()}`)
push()

push(`## 一、总览`)
push()
push(`| 指标 | 数值 |`)
push(`| --- | --- |`)
push(`| 题量 | ${ans.length}（评分 ${scored.length}） |`)
push(`| 平均总分 | **${fmt(totalAvg)} / 10** |`)
push(`| 四维均值 | correct ${fmt(dimAvg.correct)} · depth ${fmt(dimAvg.depth)} · usable ${fmt(dimAvg.usable)} · delivery ${fmt(dimAvg.delivery)} |`)
push(`| 优秀 / 良好 / 及格 / 偏弱 | ${verdictBuckets.优秀.length} / ${verdictBuckets.良好.length} / ${verdictBuckets.及格.length} / ${verdictBuckets.偏弱.length} |`)
push(`| 平均耗时 | ${Math.round(avg(ans.map((a) => a.ms)))} ms／题 |`)
push(`| 答案平均字数 | ${Math.round(avg(ans.map((a) => a.chars || 0)))} 字 |`)
push()

push(`### 分节成绩`)
push()
push(`| 分节 | 题数 | 平均分 |`)
push(`| --- | --- | --- |`)
for (const s of sectionStats) push(`| ${s.name} | ${s.count} | ${fmt(s.avg)} |`)
push()

const proxyHits = ans.filter((a) => a.ms < 400)
push(`### 速答卡命中（<400ms，说明走的是预置答案而非实时生成）`)
push()
if (proxyHits.length) {
  push(`共 **${proxyHits.length}** 题：${proxyHits.map((a) => `#${a.no}`).join('、')}`)
} else {
  push(`无`)
}
push()
push(`这一组数字本身就是一条结论：HR 类问题里「城市 / 到岗时间 / 为什么转行 / 你在意什么」这类**个人信息题**一旦命中速答卡，`)
push(`应用会直接吐预置文案（几十毫秒），现场听起来很快，但内容与候选人真实情况无关——面试官追问一句就穿帮。`)
push()

push(`## 二、逐题记录（问题 · 回答 · 评分 · 缘由）`)
push()
let lastSection = ''
// 这里必须遍历 scored 而不是 ans —— ans 是原始记录、身上没有 s 字段，
// 遍历它会让每题评分都渲染成「-」（第一次跑就是这么错的）。
for (const a of scored) {
  if (a.section !== lastSection) {
    push(`### ${a.section}`)
    push()
    lastSection = a.section
  }
  const s = a.s || {}
  push(`#### ${a.no}. ${a.question}`)
  push()
  if (a.section.startsWith('项目深挖') && a.question.startsWith('反问：')) {
    push(`**性质**：这是候选人向面试官的反问（不是被问），评分按「能否显出对工程细节的判断力」看。`)
    push()
  }
  const body = a.answer || ''
  if (a.error) {
    push('```text')
    push(`[调用失败] ${a.error}`)
    push('```')
  } else if (!body.trim()) {
    push('```text')
    push('[空回答]')
    push('```')
  } else if (body.length > 1200) {
    push(body.slice(0, 1200) + '\n\n_（原文 ' + body.length + ' 字，以上为前 1200 字）_')
  } else {
    push(body)
  }
  push()
  push(`| correct | depth | usable | delivery | **total** | 评价 |`)
  push(`| --- | --- | --- | --- | --- | --- |`)
  push(`| ${s.correct ?? '-'} | ${s.depth ?? '-'} | ${s.usable ?? '-'} | ${s.delivery ?? '-'} | **${s.total ?? '-'}** | ${s.verdict ?? '-'} |`)
  push()
  push(`- **缘由**：${s.reason ?? '-'}`)
  push(`- **漏掉**：${s.missing ?? '-'}`)
  push(`- **改法**：${s.fix ?? '-'}`)
  push(`- **实测**：${a.ms} ms，${a.chars} 字`)
  push()
}

if (analysis) {
  push(`## 三、改进策略`)
  push()
  for (const group of analysis.improvements || []) {
    push(`### ${group.title}`)
    push()
    for (const line of group.points || []) push(`- ${line}`)
    push()
  }

  push(`## 四、Prompt 修改意见`)
  push()
  for (const fix of analysis.promptFixes || []) {
    push(`### ${fix.title}`)
    push()
    push(`- **现象（本次实测依据）**：${fix.symptom}`)
    push(`- **落点**：\`${fix.where}\``)
    push(`- **建议**：${fix.change}`)
    if (fix.risk) push(`- **风险**：${fix.risk}`)
    push()
  }
}

fs.writeFileSync(OUT, md.join('\n'), 'utf-8')
console.log('[REPORT] ' + OUT + '  ' + fs.statSync(OUT).size + ' 字节')