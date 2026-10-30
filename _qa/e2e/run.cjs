/* eslint-disable */
/**
 * E2E 启动器：以「干净环境变量」spawn Electron，避免沙箱注入的
 * ELECTRON_RUN_AS_NODE / NODE_OPTIONS / WORKBUDDY_* 干扰 GPU 与启动模式。
 *
 * 用法：
 *   node _qa/e2e/run.cjs               # 跑默认的 main.js（19 项主验收）
 *   node _qa/e2e/run.cjs session-main.js   # 跑指定的测试入口
 */
const path = require('path')
const fs = require('fs')
const { spawn } = require('child_process')

const projectDir = path.resolve(__dirname, '../..')
const electronExe = path.join(projectDir, 'node_modules', 'electron', 'dist', 'electron.exe')

const entryName = process.argv[2] || 'main.js'
const entry = path.join(__dirname, entryName)
const reportName = entryName === 'main.js' ? 'e2e-report.txt' : entryName.replace(/\.js$/, '') + '-report.txt'

/**
 * 语法预检。
 *
 * Electron 主进程里抛 SyntaxError 不会像 Node 那样退出：它会弹一个
 * 「App threw an error during load」的错误框，然后**一直挂着**。
 * 外层看到的现象是「跑了十分钟没有任何输出」，很难联想到是自己刚改的
 * 一行把两条语句粘到了一起。在这里先解析一遍，错了立刻退出并指出行号。
 */
try {
  new (require('vm').Script)(fs.readFileSync(entry, 'utf-8'), { filename: entry })
} catch (error) {
  console.error(`[语法错误] ${entryName}\n${error.message}`)
  process.exit(1)
}

const cleanEnv = {}
for (const [k, v] of Object.entries(process.env)) {
  if (k.startsWith('WORKBUDDY_') || k.startsWith('CODEBUDDY_')) continue
  if (k === 'ELECTRON_RUN_AS_NODE' || k === 'NODE_OPTIONS' || k === 'ELECTRON_FORCE_IS_PACKAGED') continue
  cleanEnv[k] = v
}

// 沙箱/虚拟机环境 GPU 进程不可用，显式关闭 GPU，避免 GPU 进程崩溃拖垮主进程。
// IA_E2E_NO_GPU_FLAGS=1 时不加任何额外开关 —— 用于验证「应用自身的默认开关
// 是否已经足以让它在真实机器上启动」（此时只有 out/main/index.js 里的开关生效）。
const gpuFlags =
  process.env.IA_E2E_NO_GPU_FLAGS === '1'
    ? []
    : ['--disable-gpu', '--disable-gpu-compositing', '--disable-gpu-sandbox', '--no-sandbox']

const electronArgs = [...gpuFlags, entry]

const child = spawn(electronExe, electronArgs, {
  cwd: projectDir,
  env: cleanEnv,
  stdio: ['ignore', 'pipe', 'pipe']
})

let out = ''
const keep = (c) => {
  const s = c.toString()
  out += s
  // 实时把关键行透出来
  for (const line of s.split('\n')) {
    if (!/libpng|^\s*$/.test(line)) process.stdout.write(line + '\n')
  }
}
child.stdout.on('data', keep)
child.stderr.on('data', keep)

/**
 * 硬超时。默认 3 分钟够跑纯本地断言，但真实模型的多轮脚本（二十轮 = 120 次调用）
 * 远远不够，会被拦腰砍掉并留下一份半截报告。用 IA_E2E_TIMEOUT 覆盖。
 */
const hardStop = setTimeout(() => {
  console.log('\n[超时] 强制结束 Electron')
  try { child.kill() } catch {}
}, Number(process.env.IA_E2E_TIMEOUT) || 180000)

child.on('exit', (code, signal) => {
  clearTimeout(hardStop)
  console.log(`\nElectron 退出: code=${code} signal=${signal}`)
  const report = path.join(__dirname, reportName)
  if (fs.existsSync(report)) {
    console.log(`\n=========== ${reportName} ===========`)
    console.log(fs.readFileSync(report, 'utf-8'))
  } else {
    console.log(`(未生成 ${reportName})`)
  }
  process.exit(0)
})
