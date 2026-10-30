/* eslint-disable */
/**
 * 从真实历史问题构建 ASR 纠错样本集。
 * 用法：node _qa/manual/build-asr-samples.js
 *
 * 说明：
 * - real / real-corrected 来自真实转写（original_text 是原样文本）；
 * - injected 是在真实句子上按常见误听形态替换出的变体，用于测召回，行内标记来源；
 * - expected_text 是标注后的正确文本；只在能确定的真实错例上改，其余保持原文。
 */
const fs = require('fs')
const os = require('os')
const path = require('path')

const DATA = path.join(os.homedir(), 'Documents', 'InterviewAssistantData', 'interview-assistant.json')
const OUT = path.resolve(__dirname, '../data/asr_samples.json')

const ANCHORS = ['检索', '向量', '知识库', '召回', '切片', '大模型', '模型', '协议', '工具', '上下文', '状态机', '图', '节点', '多智能体', '调度', '仿真']
const hasAnchor = (text) => ANCHORS.some((word) => text.includes(word))

const sessions = JSON.parse(fs.readFileSync(DATA, 'utf-8')).sessions || []
const questions = sessions.flatMap((session) => (session.turns || []).map((turn) => turn.question))
const unique = []
const seen = new Set()
for (const raw of questions) {
  if (typeof raw !== 'string') continue
  const text = raw.replace(/\s+/g, ' ').trim()
  if (text.length < 8 || text.length > 90) continue
  if (seen.has(text)) continue
  seen.add(text)
  if (/[A-Za-z]{2,}/.test(text) || /黑话|大模型|检索|向量|状态机/.test(text)) unique.push(text)
}

function applyKnownRealFixes(text) {
  let out = text
  const rules = [
    [/\btake\s*shift\b/gi, 'TideShift'],
    [/\btide\s*shift\b/gi, 'TideShift'],
    [/\bSOAS\b/gi, 'SOS2']
  ]
  for (const [pattern, replacement] of rules) out = out.replace(pattern, replacement)
  return out
}

const real = unique.slice(0, 60).map((text, index) => {
  const expected = applyKnownRealFixes(text)
  return {
    id: `real-${index + 1}`,
    source: expected === text ? 'real' : 'real-corrected',
    original_text: text,
    expected_text: expected,
    has_anchor: hasAnchor(text)
  }
})

const confusions = {
  TideShift: ['take shift'],
  RAG: ['react', 'rat'],
  LangChain: ['lane chain'],
  LangGraph: ['lane graph'],
  Python: ['拍森'],
  Simulink: ['simu link'],
  TypeScript: ['type script'],
  HPC: ['H P C'],
  SLURM: ['slum']
}

const injected = []
for (const sample of real) {
  if (injected.length >= 40) break
  // 只用“原文即正确”的句子做注入，避免把真实错例的原文当成期望值
  if (sample.expected_text !== sample.original_text) continue
  for (const [term, variants] of Object.entries(confusions)) {
    if (!new RegExp(`\\b${term}\\b`, 'i').test(sample.expected_text)) continue
    const variant = variants[injected.length % variants.length]
    const text = sample.expected_text.replace(new RegExp(`\\b${term}\\b`, 'i'), variant)
    if (text === sample.expected_text) continue
    injected.push({
      id: `injected-${injected.length + 1}`,
      source: 'injected',
      original_text: text,
      expected_text: sample.expected_text,
      has_anchor: hasAnchor(text)
    })
    break
  }
}

const samples = [...real, ...injected]
fs.writeFileSync(OUT, JSON.stringify({ generatedAt: new Date().toISOString(), samples }, null, 2) + '\n', 'utf-8')
console.log(JSON.stringify({
  real: real.length,
  realCorrected: real.filter((item) => item.source === 'real-corrected').length,
  injected: injected.length,
  total: samples.length,
  out: OUT
}, null, 2))
