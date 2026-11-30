/**
 * 静态前缀的**跨轮稳定性**度量（审查用，不进产品代码）。
 *
 * 前缀缓存（DeepSeek PrefixHit）唯一的要求是「同一会话里，前 N 个 token
 * 逐字节不变」。字符数、规则条数都看不出来这件事 —— 知识库段拼在前缀里，
 * 一旦它的裁剪上限跟着「本轮动态段长度」走，同一个库就会在不同轮次裁出
 * 不同长度：换一个题型（题型块从 1794 字缩到 157 字）前缀就变了，
 * 缓存从那一轮开始每一轮都重新付钱。
 *
 * 跑法：node _qa/prompt-prefix-stability.cjs
 * 依赖：.tmp/prompts.cjs（当前源码）与 .tmp/old/ai/prompts.cjs（HEAD 版本）
 */
const path = require('node:path')
const crypto = require('node:crypto')

const root = path.join(__dirname, '..')

const CONTEXT = [
  '【简历】陈延，2026 届本科，前端方向。',
  '项目一 Trinity：多 Agent 评测系统，把单次评测耗时压降 40%，测试断言 2774 条。',
  '【JD】高级前端工程师，5 年以上，React / 可视化 / 性能优化。',
  '【公司】某 AI 教育公司，做 AI 应用工程落地。'
].join('\n')

/**
 * 45 条 × 约 940 字 ≈ 42300 字符：正好卡在「技术题会裁、寒暄题不裁」的缝里。
 * 这个尺寸不是随便挑的 —— 它是唯一能把「预算跟着动态段走」照出来的位置。
 */
const KB = {
  id: 'kb-big',
  name: '大库',
  desc: '',
  createdAt: 1,
  updatedAt: 1,
  entries: Array.from({ length: 45 }, (_, i) => ({
    id: `e${i}`,
    title: `技术点 ${i + 1}`,
    content: '分布式事务与缓存一致性'.repeat(85),
    source: 'manual',
    createdAt: 1,
    updatedAt: 1,
    isEnabled: true
  }))
}

const TURNS = [
  { question: '介绍一下你自己', answer: '我叫陈延，2026 届本科，前端方向……', createdAt: 1 }
]

const TYPES = ['greeting', 'technical', 'behavioral', 'project']

function prefixOf(mod, questionType) {
  const prompt = mod.buildSystemPrompt({
    context: CONTEXT,
    knowledgeBases: [KB],
    activeIDs: ['kb-big'],
    recentTurns: TURNS,
    questionType,
    kbLimits: { maxEntries: 45, contentLimit: 940 }
  })
  const marker = mod.FOLLOW_UP_HANDLING
  const cut = prompt.lastIndexOf(marker) + marker.length
  const prefix = prompt.slice(0, cut)
  return {
    chars: prefix.length,
    sha: crypto.createHash('sha256').update(prefix).digest('hex').slice(0, 16),
    promptChars: prompt.length
  }
}

function run(label, bundlePath) {
  let mod
  try {
    mod = require(bundlePath)
  } catch (error) {
    console.log(`${label}: 加载失败 ${error.message}`)
    return
  }
  console.log(`\n=== ${label} ===`)
  const rows = TYPES.map((type) => ({ type, ...prefixOf(mod, type) }))
  for (const row of rows) {
    console.log(
      `${row.type.padEnd(11)} | 前缀 ${String(row.chars).padStart(6)} 字 | sha ${row.sha} | 整份 ${row.promptChars}`
    )
  }
  const distinct = new Set(rows.map((row) => row.sha))
  console.log(
    distinct.size === 1
      ? '→ 换题型时前缀逐字一致：缓存可命中'
      : `→ 同一会话换题型后前缀出现 ${distinct.size} 种长度：缓存从那一轮起失效`
  )
}

run('重构后（当前源码）', path.join(root, '.tmp', 'prompts.cjs'))
run('重构前（HEAD 版本）', path.join(root, '.tmp', 'old', 'ai', 'prompts.cjs'))