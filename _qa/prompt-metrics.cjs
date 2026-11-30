/**
 * Prompt 体系的长度度量（审查用，不进产品代码）。
 *
 * 为什么要量而不是估：设计目标是「瘦身 25% 以上」，而提示词里 60% 的
 * 字节是给模型看的行为约束，靠肉眼数不出来。只按字符数算，因为
 * DeepSeek 的分词对中英混合文本大致是 1 汉字 ≈ 0.7 token、1 英文词 ≈ 1.3 token，
 * 字符数对比在「同一份文本改前改后」这个场景里已经足够失真可控。
 *
 * 跑法：node _qa/prompt-metrics.cjs   （先 npm run build 生成 out/）
 */
const path = require('node:path')

const OUT = path.join(__dirname, '..', 'out', 'main', 'index.js')
let mod
try {
  mod = require(path.join(__dirname, '..', '.tmp', 'prompts.cjs'))
} catch (error) {
  console.error('加载 out/main/ai/prompts.js 失败，请先 npm run build：', error.message)
  process.exit(1)
}

const CONTEXT = [
  '【简历】陈延，2026 届本科，前端方向。',
  '项目一 Trinity：多 Agent 评测系统，把单次评测耗时压降 40%，测试断言 2774 条。',
  '项目二 StackPilot：React + TypeScript 控制台，首屏从 3.2s 压到 1.1s。',
  '【JD】高级前端工程师，5 年以上，React / 可视化 / 性能优化。',
  '【公司】某 AI 教育公司，做 AI 应用工程落地。'
].join('\n')

const TURNS = [
  { question: '介绍一下你自己', answer: '我叫陈延，2026 届本科，前端方向……', createdAt: 1 },
  {
    question: '项目里最难的是什么',
    answer: '最麻烦的是评测的稳定性，模型输出抖动……',
    createdAt: 2,
    actualSpokenAnswer: '最难的是评测不稳定，我做了三轮重试加缓存。'
  }
]

const BASE = {
  context: CONTEXT,
  knowledgeBases: [],
  activeIDs: [],
  recentTurns: TURNS
}

const TYPES = [
  'greeting',
  'confirm',
  'duplicate',
  'fact',
  'technical',
  'concept',
  'design',
  'algorithm',
  'intro',
  'project',
  'company',
  'fit',
  'behavioral',
  'screenshot',
  'general'
]

function report(label, text) {
  return { label, chars: text.length }
}

const rows = []
for (const type of TYPES) {
  const prompt = mod.buildSystemPrompt({ ...BASE, questionType: type })
  rows.push({ type, chars: prompt.length })
}

// 题型块的独立长度（这是本次瘦身的主战场）
const blockRows = TYPES.map((type) => ({
  type,
  chars: (mod.QUESTION_TYPE_BLOCKS[type] ?? '').length
}))

const lengthsMod = require(path.join(__dirname, '..', '.tmp', 'promptTypes.cjs'))
const lengthRows = TYPES.map((type) => ({
  type,
  chars: (lengthsMod.LENGTH_INSTRUCTIONS[type] ?? '').length
}))

function sum(list) {
  return list.reduce((acc, item) => acc + item.chars, 0)
}

console.log('=== 系统提示词总长（按题型，含 2 轮历史）===')
for (const row of rows) console.log(`${row.type.padEnd(12)} ${String(row.chars).padStart(7)}`)
console.log(`平均 ${Math.round(sum(rows) / rows.length)}`)

console.log('\n=== QUESTION_TYPE_BLOCKS ===')
for (const row of blockRows) console.log(`${row.type.padEnd(12)} ${String(row.chars).padStart(7)}`)
console.log(`合计 ${sum(blockRows)}`)

console.log('\n=== LENGTH_INSTRUCTIONS ===')
for (const row of lengthRows) console.log(`${row.type.padEnd(12)} ${String(row.chars).padStart(7)}`)
console.log(`合计 ${sum(lengthRows)}`)

console.log('\n=== 静态前缀 ===')
const prefixSample = mod.buildSystemPrompt({ ...BASE, questionType: 'general' })
const marker = mod.FOLLOW_UP_HANDLING
const cut = prefixSample.lastIndexOf(marker) + marker.length
console.log(`前缀字符数 ${cut}（参考 prompt-v2027 的 17114 字节）`)

// 绑定段 / 首句规则段的独立长度：靠构造差集量出来
const noBinding = (type) => {
  const full = mod.buildSystemPrompt({ ...BASE, questionType: type })
  const block = mod.QUESTION_TYPE_BLOCKS[type] ?? ''
  const at = full.indexOf(block)
  if (at < 0) return { type, chars: 0 }
  // 题型块之后紧跟的就是 binding + firstSentence + LENGTH 行
  const tail = full.slice(at + block.length)
  const lengthLine = (lengthsMod.LENGTH_INSTRUCTIONS[type] ?? '').trim()
  const lengthAt = tail.indexOf(lengthLine)
  return { type, chars: lengthAt < 0 ? tail.length : lengthAt }
}
console.log('\n=== 题型块之后的追加段（binding + 首句规则 + LENGTH 行）===')
for (const type of TYPES) {
  const row = noBinding(type)
  console.log(`${type.padEnd(12)} ${String(row.chars).padStart(7)}`)
}

if (!OUT) process.exit(1)

