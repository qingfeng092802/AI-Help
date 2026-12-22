#!/usr/bin/env node
/**
 * 打包入口（`npm run dist`）。
 *
 * 做四件事：
 *   1. 清掉 dist/win-unpacked（应用开着的话 asar 被占用，必须提前报错而不是打一半）
 *   2. 调 electron-builder 出 nsis + portable 两个包
 *   3. 把 docs/使用说明.txt 渲染版本号后写进 dist/
 *   4. 核对产物齐不齐（少一个就明确报出来）
 *
 * ── 关于 `-c.win.signAndEditExecutable=false` ──
 * 默认配置里 electron-builder 会解压 winCodeSign 去调 rcedit 写图标和版本信息。
 * 那个包里带 macOS 的 .dylib 符号链接，在没开开发者模式 / 非提权的 Windows 上
 * 解压会报 `Cannot create symbolic link`，整个打包中断。
 *
 * 所以这里改成「先试带图标，失败再降级」：
 *   · 带图标 = 任务栏、exe 属性里显示的是自己的图标（正式分发要这个）
 *   · 降级   = Electron 默认图标，功能不受影响
 * 降级会打印醒目警告，不会静默。
 *
 * 想彻底修好：用管理员权限跑一次
 *   npm run build:win
 * 让 winCodeSign 正常解压进 %LOCALAPPDATA%\electron-builder\Cache\winCodeSign-2.6.0，
 * 之后这里就一直走带图标那条路了。
 */
const { spawnSync } = require('child_process')
const fs = require('fs')
const path = require('path')

const root = path.resolve(__dirname, '..')
const pkg = require(path.join(root, 'package.json'))
const distDir = path.join(root, 'dist')

/** electron-builder 的 CLI 入口。不走 npx：这台机器上只有 unix 风格的 npx 脚本，
 *  `npx.cmd` 不存在，spawn 会 ENOENT 并静默返回 status=null（表现为「1 秒就失败」，
 *  而且一行 builder 输出都没有）。直接用当前 node 跑 CLI，跨平台且不受 PATH 影响。 */
const builderCli = require.resolve('electron-builder/cli.js')

/**
 * `--publish=always` 才会真正上传 GitHub Release。
 *
 * 默认（不带这个参数）只打本地包：配了 publish 但没带 token 时，
 * electron-builder 自己会跳过上传；显式加这一层是为了防止本机偶然设了
 * GH_TOKEN 就把 130MB 的两个安装包静默传上去。发布是用户主动执行的动作。
 */
const publishArgs = process.argv.includes('--publish=always') ? ['-p', 'always'] : []
if (publishArgs.length) {
  const token = process.env.GH_TOKEN
  if (!token) {
    console.error('[pack] --publish=always 需要环境变量 GH_TOKEN（GitHub PAT，需 repo 权限）')
    process.exit(1)
  }
  /**
   * 占位符防呆：文档里写的是 `<GitHub PAT，需 repo 权限>`，直接整行复制粘贴时
   * 变量非空，上面的空值检查拦不住，electron-builder 会拿这串中文去请求
   * GitHub API，最后报一个完全看不懂的 401。这里提前把明显不是 token 的值挡掉。
   */
  if (/[<>《》\s]/.test(token) || /[^\x20-\x7E]/.test(token) || token.length < 20) {
    console.error('[pack] GH_TOKEN 看起来还是文档占位符或格式不对。')
    console.error('[pack] 请设为真实的 GitHub PAT（ghp_… / github_pat_…），不要带尖括号、空格或中文。')
    process.exit(1)
  }
  console.log('[pack] 发布模式：本次会创建/更新 GitHub Release 并上传安装包')
}

/** @param {string[]} args @returns {number} 退出码 */
function runBuilder(args) {
  const res = spawnSync(
    process.execPath,
    [builderCli, '--win', '--config', 'electron-builder.yml', ...args],
    { cwd: root, stdio: 'inherit' }
  )
  if (res.error) {
    console.error('[pack] 起不来 electron-builder：', res.error.message)
    return 1
  }
  return res.status ?? 1
}

/* ────────────────────────── 1. 预清理 ────────────────────────── */

const unpacked = path.join(distDir, 'win-unpacked')
if (fs.existsSync(unpacked)) {
  try {
    fs.rmSync(unpacked, { recursive: true, force: true })
  } catch (error) {
    console.error('[pack] 删不掉 dist/win-unpacked，应用是不是还开着？', error.message)
    process.exit(1)
  }
}

/* ────────────────────────── 2. 出包 ────────────────────────── */

let rceditApplied = true
let code = runBuilder(publishArgs)
if (code !== 0) {
  console.warn('\n[pack] 带图标打包失败（多半是 winCodeSign 解压不了），降级重试…\n')
  rceditApplied = false
  code = runBuilder(['-c.win.signAndEditExecutable=false', ...publishArgs])
  if (code !== 0) {
    console.error(`\n[pack] 打包失败，退出码 ${code}`)
    process.exit(code)
  }
}

/* ────────────────────── 3. 渲染使用说明 ────────────────────── */

const docSrc = path.join(root, 'docs', '使用说明.txt')
if (fs.existsSync(docSrc)) {
  const now = new Date()
  const pad = (n) => String(n).padStart(2, '0')
  const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
  const rendered = fs
    .readFileSync(docSrc, 'utf8')
    .replace(/\{\{VERSION\}\}/g, pkg.version)
    .replace(/\{\{BUILD_DATE\}\}/g, stamp)
  // 带 BOM：记事本双击打开不乱码
  fs.writeFileSync(path.join(distDir, '使用说明.txt'), '\uFEFF' + rendered, 'utf8')
  console.log(`[pack] 使用说明已渲染：v${pkg.version} / ${stamp}`)
} else {
  console.warn('[pack] 找不到 docs/使用说明.txt，跳过')
}

/* ────────────────────── 4. 产物核对 ────────────────────── */

const exes = fs
  .readdirSync(distDir)
  .filter((name) => name.startsWith('InterviewAssistant-') && name.endsWith('.exe'))
  .map((name) => {
    const size = fs.statSync(path.join(distDir, name)).size
    return { name, mb: (size / 1024 / 1024).toFixed(1) }
  })

const expectedInstaller = `InterviewAssistant-${pkg.version}-win-x64.exe`
const expectedPortable = `InterviewAssistant-${pkg.version}-portable.exe`
const currentExes = exes.filter((e) => e.name === expectedInstaller || e.name === expectedPortable)

console.log(`\n[pack] ${pkg.name}@${pkg.version} 当前版本产物：`)
for (const item of currentExes) console.log(`  dist/${item.name}  (${item.mb} MB)`)

// 严格按当前 pkg.version 核对，避免历史安装包掩盖本次缺包
const hasInstaller = currentExes.some((e) => e.name === expectedInstaller)
const hasPortable = currentExes.some((e) => e.name === expectedPortable)
if (!hasInstaller || !hasPortable) {
  if (!hasInstaller) console.error(`\n[pack] ❌ 缺少当前版本安装版：dist/${expectedInstaller}`)
  if (!hasPortable) console.error(`\n[pack] ❌ 缺少当前版本免安装版：dist/${expectedPortable}`)
  process.exit(1)
}

const parseSemver = (v) => v.split('.').map((n) => Number(n) || 0)
const cmpSemver = (a, b) => {
  const pa = parseSemver(a)
  const pb = parseSemver(b)
  for (let i = 0; i < 3; i += 1) {
    if (pa[i] !== pb[i]) return pa[i] - pb[i]
  }
  return 0
}
const higherVersions = new Set()
for (const item of exes) {
  const match = /^InterviewAssistant-(\d+\.\d+\.\d+)-/.exec(item.name)
  if (match && cmpSemver(match[1], pkg.version) > 0) higherVersions.add(match[1])
}
if (higherVersions.size > 0) {
  console.warn(
    `\n[pack] ⚠️ 发现 dist/ 存在高于当前 package.json (${pkg.version}) 的历史包：${[...higherVersions].join(', ')}，请确认版本号是否符合预期。`
  )
}
const oldCount = exes.length - currentExes.length
if (oldCount > 0) {
  console.log(`[pack] 提示：dist/ 另有 ${oldCount} 个历史版本安装包，可运行 npm run clean:dist 预览清理。`)
}

if (!rceditApplied) {
  console.warn(
    '\n[pack] ⚠️ 本次是降级产物：exe 图标与版本信息仍是 Electron 默认值。' +
      '\n       正式对外分发前，用管理员权限跑 npm run build:win 重新出包。'
  )
}

/**
 * 打包后冒烟（2026-11-30 补）。
 *
 * 原来这里只 `console.log('冒烟：python _qa/smoke-packaged.py')` —— **打印了但没执行**。
 * 本机 python 不可用（退出码 9009），那句话既跑不了也不报错，等于给了一个
 * 「冒烟过了」的假信号。改成真调 PowerShell 版，并且如实报告跑没跑成。
 */
const psScript = path.join(root, '_qa', 'e2e', 'smoke-packaged.ps1')
if (!fs.existsSync(psScript)) {
  console.warn('\n[pack] ⚠️ 未执行冒烟：找不到 _qa/e2e/smoke-packaged.ps1')
} else {
  console.log('\n[pack] 冒烟：pwsh -File _qa/e2e/smoke-packaged.ps1')
  const r = spawnSync('pwsh', ['-NoProfile', '-File', psScript], {
    stdio: 'inherit',
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '' }
  })
  if (r.error) {
    console.warn(`\n[pack] ⚠️ 冒烟未执行：${r.error.message}`)
  } else if (r.status !== 0) {
    // 2 = 判定不出来（机器上有同名实例在跑），不是打包失败，不阻断但要说清
    const tag = r.status === 2 ? '跳过（有同名实例在跑，无法判定）' : `失败（退出码 ${r.status}）`
    console.warn(`\n[pack] ⚠️ 冒烟${tag}：产物已生成，但这一轮没有被验证过能不能启动`)
  }
}
