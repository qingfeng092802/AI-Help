#!/usr/bin/env node
/* eslint-disable */
/**
 * Playwright × Electron 启动器。
 *
 * 直接 `npx playwright test` 在本机能跑，但**在 CI 和本工作台里会挂**，
 * 原因是环境变量：宿主会给子进程注入 `ELECTRON_RUN_AS_NODE=1`、`NODE_OPTIONS=--require=...`，
 * 一旦传进 Electron，它就以 Node 模式启动 —— 没有窗口、没有 GPU、进程挂在 REPL 上，
 * 表现为 `firstWindow()` 一直超时。所以这个包装器只做三件事：
 *
 *   1. 清掉那些变量再 spawn；
 *   2. 跑之前确认 `out/main/index.js` 存在（Playwright 测的是构建产物，不是源码）；
 *   3. 显式锁死 `IA_ALLOW_REAL_API=0`，杜绝误打真实 API。
 *
 * 用法：
 *   node _qa/e2e/run-playwright.cjs              # 跑全部
 *   node _qa/e2e/run-playwright.cjs overlay      # 只跑 overlay.spec.ts
 *   node _qa/e2e/run-playwright.cjs --list       # 列用例不执行
 */
const path = require('path')
const fs = require('fs')
const { spawn } = require('child_process')

const projectDir = path.resolve(__dirname, '../..')
const mainEntry = path.join(projectDir, 'out', 'main', 'index.js')

if (!fs.existsSync(mainEntry)) {
  console.error(`[e2e] 找不到构建产物：${mainEntry}`)
  console.error('[e2e] 先跑一次构建：npm run build')
  process.exit(1)
}

const args = process.argv.slice(2)
const playwrightBin = path.join(projectDir, 'node_modules', '@playwright', 'test', 'cli.js')
if (!fs.existsSync(playwrightBin)) {
  console.error('[e2e] 没装 @playwright/test，先执行：npm i -D @playwright/test playwright')
  process.exit(1)
}

/**
 * 位置参数的处理要小心：`-g "某个中文用例名"` 里的值也是位置参数，
 * 但它不是文件名。只有「纯 ASCII 单词」才当成 spec 基名去补 `.spec.ts`，
 * 其余原样透传（否则 `-g 中文` 会被拼成 `中文.spec.ts`，结果是 No tests found）。
 */
const forwarded = []
for (const arg of args) {
  if (arg.startsWith('-')) forwarded.push(arg)
  else if (arg.endsWith('.spec.ts')) forwarded.push(arg)
  else if (/^[A-Za-z0-9_-]+$/.test(arg)) forwarded.push(`${arg}.spec.ts`)
  else forwarded.push(arg)
}

const cleanEnv = {}
for (const [key, value] of Object.entries(process.env)) {
  if (key.startsWith('WORKBUDDY_') || key.startsWith('CODEBUDDY_')) continue
  if (key === 'ELECTRON_RUN_AS_NODE' || key === 'NODE_OPTIONS') continue
  if (key === 'ELECTRON_FORCE_IS_PACKAGED') continue
  if (value === undefined) continue
  cleanEnv[key] = value
}
cleanEnv.IA_ALLOW_REAL_API = '0'

console.log(`[e2e] 入口 ${path.relative(projectDir, mainEntry)}`)
console.log(`[e2e] IA_ALLOW_REAL_API=${cleanEnv.IA_ALLOW_REAL_API}（AI 全部走 127.0.0.1 本地 Stub）`)

const child = spawn(process.execPath, [playwrightBin, 'test', ...forwarded], {
  cwd: projectDir,
  env: cleanEnv,
  stdio: 'inherit'
})

child.on('exit', (code, signal) => {
  if (signal) {
    console.error(`[e2e] Playwright 被信号 ${signal} 终止`)
    process.exit(1)
  }
  process.exit(code ?? 0)
})
