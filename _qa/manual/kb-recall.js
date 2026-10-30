/* eslint-disable */
/**
 * 方向 4 量化：用现有 findKbMatch 跑 20 条隐晦问题。
 * 用法：node _qa/manual/kb-recall.js
 * 只读：不改核心检索代码。
 */
const path = require('path')
const fs = require('fs')
const esbuild = require(path.resolve(__dirname, '../../node_modules/esbuild'))

const bundleFile = path.join(__dirname, '.kb-match.bundle.cjs')
esbuild.buildSync({
  entryPoints: [path.resolve(__dirname, '../../src/shared/kbMatch.ts')],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  outfile: bundleFile,
  logLevel: 'error'
})
const { findKbMatch } = require(bundleFile)

const data = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../data/kb_recall.json'), 'utf-8'))
const rows = data.questions.map((item) => {
  const exact = findKbMatch(item.question, [data.kb], [data.kb.id])
  const hybrid = findKbMatch(item.question, [data.kb], [data.kb.id], { enableBM25: true })
  const pick = (hit) => ({
    hit: Boolean(hit),
    entry: hit ? hit.entryId : null,
    via: hit ? hit.via : null,
    source: hit ? hit.matchSource : null,
    score: hit ? Number(hit.score?.toFixed?.(2) ?? 0) : 0,
    correct: Boolean(hit && hit.entryId === item.expectedId)
  })
  return {
    id: item.id,
    question: item.question,
    expected: item.expectedId,
    exact: pick(exact),
    hybrid: pick(hybrid)
  }
})

const summarize = (key) => {
  const miss = rows.filter((row) => !row[key].correct)
  return {
    correct: rows.length - miss.length,
    miss: miss.length,
    missRate: Number(((miss.length / rows.length) * 100).toFixed(1)),
    bm25Hits: rows.filter((row) => row[key].source === 'bm25').length
  }
}
const exactSummary = summarize('exact')
const hybridSummary = summarize('hybrid')
const rescued = rows.filter((row) => !row.exact.correct && row.hybrid.correct)
const newWrong = rows.filter((row) => !row.exact.hit && row.hybrid.source === 'bm25' && !row.hybrid.correct)
console.log('ID | exact(命中/条目) | hybrid(命中/条目/分) | 预期')
for (const row of rows) {
  console.log(
    [
      row.id,
      row.exact.hit ? 'Y' : 'N',
      row.exact.entry || '-',
      row.hybrid.hit ? 'Y' : 'N',
      row.hybrid.entry || '-',
      row.hybrid.source === 'bm25' ? 'bm25:' + row.hybrid.score : '-',
      row.expected
    ].join(' | ')
  )
}
const negatives = (data.negatives || []).map((question) => {
  const exact = findKbMatch(question, [data.kb], [data.kb.id])
  const hybrid = findKbMatch(question, [data.kb], [data.kb.id], { enableBM25: true })
  return {
    question,
    exactHit: Boolean(exact),
    hybridHit: Boolean(hybrid),
    hybridScore: hybrid?.score ? Number(hybrid.score.toFixed(2)) : 0,
    hybridEntry: hybrid ? hybrid.entryId : null
  }
})
console.log('NEGATIVES ' + JSON.stringify(negatives))
const summary = {
  total: rows.length,
  exact: exactSummary,
  hybrid: hybridSummary,
  rescued: rescued.map((row) => row.id),
  newWrong: newWrong.map((row) => row.id),
  negativeFalseHits: negatives.filter((item) => item.hybridHit).length,
  negativeScores: negatives.map((item) => item.hybridScore)
}
console.log('SUMMARY ' + JSON.stringify(summary))
fs.writeFileSync(
  path.resolve(__dirname, '../data/kb_recall_result.json'),
  JSON.stringify({ generatedAt: new Date().toISOString(), summary, rows, negatives }, null, 2) + '\n',
  'utf-8'
)
fs.rmSync(bundleFile, { force: true })
