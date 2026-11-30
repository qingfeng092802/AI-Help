/* eslint-disable */
/**
 * 跑三版指纹：把 track-fingerprint.ts 打成 CJS，然后用 IA_PROMPT_VERSION=A/B/C
 * 各起一个子进程跑一次，输出一张对照表（证明三条轨道确实不同）。
 *
 * 用法：node _qa/diag/run-track-fingerprint.cjs
 */
const path = require('path')
const fs = require('fs')
const { execFileSync } = require('child_process')

const projectDir = path.resolve(__dirname, '../..')
const outfile = path.join(__dirname, '.track-fingerprint.cjs')
const esbuild = require(path.join(projectDir, 'node_modules', 'esbuild'))

esbuild.buildSync({
  entryPoints: [path.join(__dirname, 'track-fingerprint.ts')],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node20',
  outfile,
  sourcemap: false,
  external: ['electron'],
  logLevel: 'warning'
})

const rows = []
try {
  for (const v of ['A', 'B', 'C']) {
    const raw = execFileSync(process.execPath, [outfile], {
      cwd: projectDir,
      encoding: 'utf-8',
      env: { ...process.env, IA_PROMPT_VERSION: v },
      maxBuffer: 8 * 1024 * 1024
    })
    rows.push(JSON.parse(raw))
  }
} finally {
  try {
    fs.unlinkSync(outfile)
  } catch {}
}

const keys = Object.keys(rows[0])
const width = Math.max(...keys.map((k) => k.length))
console.log('| ' + 'field'.padEnd(width) + ' | A | B | C |')
console.log('| ' + '-'.repeat(width) + ' | --- | --- | --- |')
for (const k of keys) {
  console.log('| ' + k.padEnd(width) + ' | ' + rows.map((r) => r[k]).join(' | ') + ' |')
}
fs.writeFileSync(path.join(__dirname, 'out', 'track-fingerprint.json'), JSON.stringify(rows, null, 2), 'utf8')