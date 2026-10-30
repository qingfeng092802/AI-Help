/* eslint-disable */
/**
 * 单元测试运行器：用 esbuild 把 `tests.ts` 连同它 import 的真实源码模块
 * 一起打成 CJS，再用 Node 直接跑。
 *
 * 为什么不在测试里 `require` 源码 TS：Node 不认识 TS，而 `tests.ts` 里
 * 引的是**应用真实模块**（不是 mock），所以必须先把整张依赖图转译一遍。
 *
 * 用法：
 *   node _qa/unit/run.cjs
 */
const path = require('path')
const fs = require('fs')
const { execFileSync } = require('child_process')

const projectDir = path.resolve(__dirname, '../..')
const entry = path.join(__dirname, 'tests.ts')
const outfile = path.join(__dirname, 'tests.cjs')

const esbuild = require(path.join(projectDir, 'node_modules', 'esbuild'))

esbuild.buildSync({
  entryPoints: [entry],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node20',
  outfile,
  sourcemap: false,
  // electron 只在类型层面被引用；真被打进来会去找 dist 里的二进制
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
}
