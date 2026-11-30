/* eslint-disable */
/**
 * 只读运行器：算当前静态前缀的 SHA-256 与长度，用来更新 `tests/prompt-v2027.test.ts`
 * 里的基线常量。用法：node _qa/diag/run-prefix-hash.cjs
 */
const path = require('path')
const fs = require('fs')
const { execFileSync } = require('child_process')

const projectDir = path.resolve(__dirname, '../..')
const entry = path.join(__dirname, 'prefix-hash.ts')
const outfile = path.join(__dirname, '.prefix-hash.cjs')

const esbuild = require(path.join(projectDir, 'node_modules', 'esbuild'))

esbuild.buildSync({
  entryPoints: [entry],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node20',
  outfile,
  sourcemap: false,
  external: ['electron'],
  logLevel: 'warning'
})

try {
  const output = execFileSync(process.execPath, [outfile], {
    cwd: projectDir,
    encoding: 'utf-8',
    maxBuffer: 8 * 1024 * 1024
  })
  process.stdout.write(output)
} catch (error) {
  if (error.stdout) process.stdout.write(error.stdout)
  if (error.stderr) process.stderr.write(error.stderr)
  process.exit(error.status || 1)
} finally {
  try {
    fs.unlinkSync(outfile)
  } catch {}
}