/**
 * 对 64 份作答做「格式合规性」体检 —— 这些数字是 Prompt 修改意见的实证依据。
 * 用法：node _qa/e2e/interview-stats.cjs
 */
const fs = require('fs')
const path = require('path')

const DIR = path.join(__dirname, '..', 'interview-run')
const data = JSON.parse(fs.readFileSync(path.join(DIR, 'answers.json'), 'utf-8'))
const ans = data.answers || []

const hasFence = []
const hasBold = []
const hasList = []
const hasH1 = []
const longFirstSentence = []
const tooLong = []
const emptyish = []
const proxy = []

for (const a of ans) {
  const t = a.answer || ''
  if (/```/.test(t)) hasFence.push(a.no)
  if (/\*\*[^*]+\*\*/.test(t)) hasBold.push(a.no)
  if (/^\s*[-*]\s/m.test(t) || /^\s*\d+\.\s/m.test(t)) hasList.push(a.no)
  if (/^\s*#{1,3}\s/m.test(t)) hasH1.push(a.no)
  const firstLine = t.split('\n').find((l) => l.trim()) || ''
  if (firstLine.replace(/\s/g, '').length > 45) longFirstSentence.push({ no: a.no, len: firstLine.length, head: firstLine.slice(0, 40) })
  if (t.length > 450) tooLong.push({ no: a.no, chars: t.length })
  if (t.trim().length < 60) emptyish.push({ no: a.no, chars: t.length })
  if (a.ms < 400) proxy.push(a.no)
}

const avgChars = ans.reduce((s, a) => s + (a.chars || 0), 0) / ans.length
const sorted = [...ans].sort((x, y) => (y.chars || 0) - (x.chars || 0))
const verdict = (list) => (list.length ? list.join('、') : '无')

console.log('题量', ans.length)
console.log('平均字数', Math.round(avgChars), '｜最短', Math.min(...ans.map((a) => a.chars)), '｜最长', Math.max(...ans.map((a) => a.chars)))
console.log('')
console.log('速答卡命中(<400ms)：', verdict(proxy), '（', proxy.length, '题）')
console.log('含代码围栏 ```：', verdict(hasFence), '（', hasFence.length, '题）')
console.log('含 **加粗** ：', verdict(hasBold), '（', hasBold.length, '题）')
console.log('含列表符号：', verdict(hasList), '（', hasList.length, '题）')
console.log('含 # 标题：', verdict(hasH1), '（', hasH1.length, '题）')
console.log('短于 60 字：', verdict(emptyish.map((x) => `#${x.no}(${x.chars})`)), '（', emptyish.length, '题）')
console.log('超过 450 字：', verdict(tooLong.map((x) => `#${x.no}(${x.chars})`)), '（', tooLong.length, '题）')
console.log('')
console.log('首句 >45 字的题：')
for (const x of longFirstSentence) console.log(`  #${x.no} ${x.len}字  ${x.head}`)
console.log('')
console.log('最长 5 题：', sorted.slice(0, 5).map((a) => `#${a.no}=${a.chars}`).join('  '))
console.log('最短 5 题：', sorted.slice(-5).map((a) => `#${a.no}=${a.chars}`).join('  '))