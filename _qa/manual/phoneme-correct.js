/* eslint-disable */
/**
 * 方向 1 最小验证：英文术语 + 上下文锚点的音素/形态纠错。
 * 只读离线评估，不接主链路。
 * 用法：node _qa/manual/phoneme-correct.js
 */
const fs = require('fs')
const path = require('path')

const SAMPLES = path.resolve(__dirname, '../data/asr_samples.json')
const OUT = path.resolve(__dirname, '../data/asr_samples_result.json')

const RULES = [
  { term: 'TideShift', errors: ['take shift', 'tide shift'], anchors: [] },
  { term: 'SOS2', errors: ['soas', 'sos 2'], anchors: [] },
  { term: 'RAG', errors: ['react', 'rat'], anchors: ['检索', '向量', '知识库', '召回', '切片', '大模型', '幻觉'] },
  { term: 'LangChain', errors: ['lane chain', 'lang chain'], anchors: [] },
  { term: 'LangGraph', errors: ['lane graph', 'lang graph'], anchors: [] },
  { term: 'HPC', errors: ['h p c'], anchors: [] },
  { term: 'Python', errors: ['拍森', '派森'], anchors: [] },
  { term: 'TypeScript', errors: ['type script'], anchors: [] },
  { term: 'Simulink', errors: ['simu link'], anchors: [] },
  { term: 'SLURM', errors: ['slum'], anchors: [] },
  { term: 'Redis', errors: ['瑞迪斯'], anchors: [] }
]

const escapeReg = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

function isLatin(value) {
  return /[A-Za-z]/.test(value)
}

function makePattern(error) {
  if (isLatin(error)) {
    return new RegExp(`(?<![A-Za-z])${escapeReg(error).replace(/\s+/g, '\\s*')}(?![A-Za-z])`, 'i')
  }
  return null
}

function correct(text) {
  let output = String(text ?? '')
  const changes = []
  for (const rule of RULES) {
    if (output.toLowerCase().includes(rule.term.toLowerCase())) continue
    if (rule.anchors.length && !rule.anchors.some((word) => output.includes(word))) continue
    for (const error of rule.errors) {
      const pattern = makePattern(error)
      const hit = pattern ? pattern.exec(output) : output.includes(error) ? { index: output.indexOf(error), 0: error } : null
      if (!hit) continue
      const start = hit.index
      const length = pattern ? hit[0].length : error.length
      output = output.slice(0, start) + rule.term + output.slice(start + length)
      changes.push({ from: hit[0], to: rule.term })
      break
    }
  }
  return { text: output, changes }
}

const samples = JSON.parse(fs.readFileSync(SAMPLES, 'utf-8')).samples
const rows = samples.map((sample) => {
  const result = correct(sample.original_text)
  const changed = result.text !== sample.original_text
  // 大小写不作为纠错成败的依据（术语大小写由词表决定）
  const corrected = result.text.toLowerCase() === sample.expected_text.toLowerCase()
  return {
    id: sample.id,
    source: sample.source,
    has_anchor: sample.has_anchor,
    changed,
    corrected,
    expectedError: sample.expected_text !== sample.original_text,
    changes: result.changes
  }
})

const errorRows = rows.filter((row) => row.expectedError)
const realRows = rows.filter((row) => row.source === 'real')
const recall = errorRows.length ? errorRows.filter((row) => row.corrected).length / errorRows.length : 0
const falseCorrections = realRows.filter((row) => row.changed)
const falseRate = realRows.length ? falseCorrections.length / realRows.length : 0

const summary = {
  total: rows.length,
  errorSamples: errorRows.length,
  recall: Number((recall * 100).toFixed(1)),
  realSamples: realRows.length,
  falseCorrections: falseCorrections.length,
  falseRate: Number((falseRate * 100).toFixed(1)),
  missed: errorRows.filter((row) => !row.corrected).map((row) => row.id),
  falseIds: falseCorrections.map((row) => row.id)
}
console.log('SUMMARY ' + JSON.stringify(summary, null, 2))
for (const row of rows.filter((item) => item.changed || item.expectedError)) {
  console.log(JSON.stringify(row))
}
fs.writeFileSync(OUT, JSON.stringify({ generatedAt: new Date().toISOString(), summary, rows }, null, 2) + '\n', 'utf-8')
