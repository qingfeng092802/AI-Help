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

const esbuild = require(path.resolve(__dirname, '../../node_modules/esbuild'))
const bundle = path.join(__dirname, '.phoneme.bundle.cjs')
esbuild.buildSync({
  entryPoints: [path.resolve(__dirname, '../../src/shared/phonemeCorrector.ts')],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  outfile: bundle,
  logLevel: 'error'
})
const { correctText: correct } = require(bundle)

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
fs.rmSync(bundle, { force: true })
fs.writeFileSync(OUT, JSON.stringify({ generatedAt: new Date().toISOString(), summary, rows }, null, 2) + '\n', 'utf-8')
