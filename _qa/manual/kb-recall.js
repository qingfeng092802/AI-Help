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
  const hit = findKbMatch(item.question, [data.kb], [data.kb.id])
  return {
    id: item.id,
    question: item.question,
    expected: item.expectedId,
    got: hit ? hit.entryId : null,
    via: hit ? hit.via : null,
    correct: Boolean(hit && hit.entryId === item.expectedId),
    anyHit: Boolean(hit)
  }
})

const miss = rows.filter((row) => !row.correct)
const noHit = rows.filter((row) => !row.anyHit)
console.log('ID | 命中 | via | 条目 | 预期 | 问题')
for (const row of rows) {
  console.log(
    [row.id, row.anyHit ? 'Y' : 'N', row.via || '-', row.got || '-', row.expected, row.question].join(' | ')
  )
}
const summary = {
  total: rows.length,
  correct: rows.length - miss.length,
  miss: miss.length,
  noHit: noHit.length,
  missRate: Number(((miss.length / rows.length) * 100).toFixed(1))
}
console.log('SUMMARY ' + JSON.stringify(summary))
fs.writeFileSync(
  path.resolve(__dirname, '../data/kb_recall_result.json'),
  JSON.stringify({ generatedAt: new Date().toISOString(), summary, rows }, null, 2) + '\n',
  'utf-8'
)
fs.rmSync(bundleFile, { force: true })
