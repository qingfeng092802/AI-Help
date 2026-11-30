/* eslint-disable */
/**
 * 只读导出运行器：把 `dump-prompt.ts` 打成 CJS 后跑一次，产出提示词全文 Markdown。
 *
 * 用法：node _qa/diag/run-dump-prompt.cjs [输入json] [输出md]
 */
const path = require('path')
const fs = require('fs')
const { execFileSync } = require('child_process')

const projectDir = path.resolve(__dirname, '../..')
const entry = path.join(__dirname, 'dump-prompt.ts')
const outfile = path.join(__dirname, '.dump-prompt.cjs')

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
  const args = [outfile, ...process.argv.slice(2)]
  const output = execFileSync(process.execPath, args, {
    cwd: projectDir,
    encoding: 'utf-8',
    maxBuffer: 32 * 1024 * 1024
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