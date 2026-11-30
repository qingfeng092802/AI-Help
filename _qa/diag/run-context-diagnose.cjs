/* eslint-disable */
/**
 * 只读诊断运行器：用 esbuild 把 `context-diagnose.ts` 连同它 import 的应用真实模块
 * 打成 CJS，再用 Node 直接跑。
 *
 * 为什么不直接在 Electron 里跑：诊断只需要「同一份配置下的拼装结果」，
 * 不需要窗口、不需要模型、不需要麦克风；用 Node 跑能保证它是真正只读的
 * （不写库、不建会话、不占 GPU）。
 *
 * 用法：node _qa/diag/run-context-diagnose.cjs
 */
const path = require('path')
const fs = require('fs')
const { execFileSync } = require('child_process')

const projectDir = path.resolve(__dirname, '../..')
const entry = path.join(__dirname, 'context-diagnose.ts')
const outfile = path.join(__dirname, '.context-diagnose.cjs')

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