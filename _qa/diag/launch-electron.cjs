/**
 * 隔离 userData 下启动 Electron 主进程（开发态），并显式清掉沙箱注入的
 * ELECTRON_RUN_AS_NODE / NODE_OPTIONS / WORKBUDDY_* —— 否则 electron.exe 会以
 * Node 模式启动，秒退且不监听 CDP。
 *
 * 用法：node _qa/diag/launch-electron.cjs <port> <userDataDir>
 */
const path = require('path')
const { spawn } = require('child_process')

const projectDir = path.resolve(__dirname, '../..')
const electronExe = path.join(projectDir, 'node_modules', 'electron', 'dist', 'electron.exe')
const port = process.argv[2] || '9333'
const userData = process.argv[3]
if (!userData) {
  console.error('[LAUNCH] 缺少 userData 目录')
  process.exit(1)
}

const cleanEnv = {}
for (const [k, v] of Object.entries(process.env)) {
  if (k.startsWith('WORKBUDDY_') || k.startsWith('CODEBUDDY_')) continue
  if (k === 'ELECTRON_RUN_AS_NODE' || k === 'NODE_OPTIONS' || k === 'ELECTRON_FORCE_IS_PACKAGED') continue
  cleanEnv[k] = v
}

const args = [
  '.',
  `--user-data-dir=${userData}`,
  `--remote-debugging-port=${port}`,
  '--disable-gpu',
  '--disable-gpu-compositing',
  '--disable-gpu-sandbox',
  '--no-sandbox'
]

const child = spawn(electronExe, args, {
  cwd: projectDir,
  env: cleanEnv,
  detached: true,
  // 全部 ignore：任何管道都会让本进程的事件循环保持活着，调用方会一直等它退出。
  // 需要看主进程 stderr 时把下面的启动参数改成重定向到文件。
  stdio: 'ignore'
})
child.unref()
console.log(`[LAUNCH] pid=${child.pid} port=${port} userData=${userData}`)