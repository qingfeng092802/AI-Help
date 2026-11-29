/* eslint-disable */
/**
 * 内容保护真机 PoC：「屏幕共享时隐藏提示板」到底有没有生效？
 *
 * 为什么需要这个 PoC
 * ------------------
 * `BrowserWindow.setContentProtection(true)` 在 Windows 上落到
 * `SetWindowDisplayAffinity(hwnd, WDA_EXCLUDEFROMCAPTURE)`，而这个 API：
 *   · 返回 void —— Electron 拿不到「到底有没有生效」；
 *   · 可能被第三方安全软件 / DWM 降级 / 某些窗口形态（透明、分层窗口）拦掉，
 *     此时调用不抛异常，窗口照样会被截到。
 * 也就是说 `src/shared/contentProtection.ts` 只能证明「调用没抛」，
 * 证明不了「真的被排除了」。这里用真实抓屏证明后者。
 *
 * 跑法（注意：必须走 run.cjs，它负责拉起 electron 与超时）
 * -------------------------------------------------------
 *   node _qa/e2e/run.cjs content-protection-poc.js
 * 超时默认 3 分钟，三组对照各起一次应用，建议放宽：
 *   $env:IA_E2E_TIMEOUT=600000; node _qa/e2e/run.cjs content-protection-poc.js
 *
 * 为什么是「三组 × 三次启动」而不是一次跑完
 * ----------------------------------------
 * `hiddenFromScreenCapture` 是启动时从 settings.json 读进主进程模块变量的
 * （`src/main/ipc.ts` 的 `applyContentProtection`），进程内改设置再重建窗口
 * 拿不到新值；而「保护生效」必须和「保护关掉」对比才有意义。所以每次启动
 * 只测一种配置，用子进程隔离。
 *
 * 三组对照（缺任何一组都只能算无结论）
 * ----------------------------------
 *   A 正对照：设置开着保护 + `IA_SCREENSHOT_MODE=1`（给自动化取证留的豁免）
 *     → 必须能抓到提示板。否则说明抓屏或窗口定位本身有问题。
 *   B 保护开：设置开着保护，正常启动
 *     → 提示板区域应抓不到（Windows 给的是整块抹除，不是透明）。
 *   C 保护关：设置里关掉保护
 *     → 又必须能抓到，证明 B 的「抓不到」是保护造成的。
 *
 * 像素判据
 * --------
 * 看提示板所在矩形里的**颜色多样性**（每通道 4bit 分桶，一桶算一种颜色）：
 *   正常可见 → 背景+边框+多行文字+图标，通常上百种；
 *   被系统整块抹掉 → 死板的一片深色，个位数。
 * 为什么不用「非黑像素占比」：第一版就是这么判的，结果三组全是 100% ——
 * 屏幕上根本没几个纯黑像素，判据太粗，谁也区分不出来。
 */
const path = require('path')
const fs = require('fs')

const { app, BrowserWindow, desktopCapturer, screen } = require('electron')


/* ========================================================================== */
/* 收集端：启动应用 → 定位提示板 → 抓整屏 → 统计 → 落 json                      */
/* ========================================================================== */

function regionStats(bitmap, width, height, rect) {
  const x0 = Math.max(0, rect.x)
  const y0 = Math.max(0, rect.y)
  const x1 = Math.min(width, rect.x + rect.w)
  const y1 = Math.min(height, rect.y + rect.h)
  const buckets = new Set()
  let total = 0
  let sum = 0
  let white = 0
  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      const i = (y * width + x) * 4
      const b = bitmap[i]
      const g = bitmap[i + 1]
      const r = bitmap[i + 2]
      total += 1
      sum += r + g + b
      if (r + g + b > 750) white += 1
      buckets.add(((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4))
    }
  }
  return {
    pixels: total,
    colors: buckets.size,
    meanLuma: total === 0 ? 0 : sum / total / 3,
    whiteRatio: total === 0 ? 0 : white / total
  }
}

/** 一张图里「非纯白」像素占比：判断 capturePage 有没有抓到真内容 */
function nonUniformRatio(bitmap, width, height) {
  let total = 0
  let nonWhite = 0
  for (let y = 0; y < height; y += 2) {
    for (let x = 0; x < width; x += 2) {
      const i = (y * width + x) * 4
      total += 1
      if (bitmap[i] + bitmap[i + 1] + bitmap[i + 2] < 720) nonWhite += 1
    }
  }
  return total === 0 ? 0 : nonWhite / total
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * 立即退出的唯一正确方式。
 *
 * 踩过的坑：原生对话框 / 窗口销毁之后主进程的 setTimeout 可能永远不触发，
 * 于是「等一会儿再 app.exit()」会把进程吊死（或让父进程白等到 timeout）。
 * 这里同步写完再同步退，不给事件循环留余地。
 */
function bail(code) {
  try {
    process.stdout.write('')
    process.stderr.write('')
  } catch {}
  process.exit(code)
}

/**
 * 收集端：定下临时 userData、抓屏、落 json，然后以 0 退出（跑下一组），
 * 或写 ERROR 标记后以 1 退出。
 *
 * 两个纪律（都是踩坑换来的）：
 *   1. `app.setPath('userData', ...)` 必须在 require 应用主进程**之前**做，
 *      否则应用会先读用户真实的 settings.json，测的就不是我们准备的那份。
 *   2. 别指望主进程里的 setTimeout 一定有机会跑 —— 窗口销毁 / 原生对话框之后
 *      事件循环可能停摆，`await sleep()` 会一直挂着，父进程只能白等到 timeout。
 *      所以这里的等待全部是「有上限的轮询」，最后用 `bail()` 同步退出。
 */
async function collect() {
  const label = process.env.IA_CP_LABEL || 'case'
  const shotsDir = process.env.IA_CP_SHOTS
  const out = { label, ok: false }

  const finish = (code) => {
    try {
      fs.writeFileSync(path.join(shotsDir, `${label}.json`), JSON.stringify(out, null, 2), 'utf-8')
    } catch (error) {
      console.error('写 json 失败: ' + (error && error.message))
    }
    bail(code)
  }

  try {
    require(path.join(__dirname, '../../out/main/index.js'))

    await app.whenReady()

    const deadline = Date.now() + 15000
    let overlay = null
    while (Date.now() < deadline) {
      overlay = BrowserWindow.getAllWindows().find(
        (w) => !w.isDestroyed() && w.webContents.getURL().includes('overlay.html')
      )
      if (overlay) break
      await sleep(200)
    }
    if (!overlay) throw new Error('提示板窗口没建出来')

    // 应用启动时把提示板创建好又立刻 hide 了；不显示的话抓屏里当然没有
    if (!overlay.isVisible()) overlay.showInactive()
    if (overlay.webContents.isLoading()) {
      await new Promise((resolve) => overlay.webContents.once('did-finish-load', resolve))
    }
    await sleep(2500)

    const bounds = overlay.getBounds()
    out.bounds = bounds
    out.visible = overlay.isVisible()

    // 点开一个开关，让面板出现真实控件（纯空状态更容易被判成空白）
    try {
      await overlay.webContents.executeJavaScript(
        '(() => { const b = [...document.querySelectorAll("button")].find(e => /主窗口|设置/.test(e.textContent || "")); if (b) b.click(); return true })()'
      )
    } catch {}
    await sleep(600)

    // 提示板自己截一张：这条路径不受内容保护影响，用来确认「里面确实有东西」
    const selfShot = await overlay.webContents.capturePage()
    const selfSize = selfShot.getSize()
    fs.writeFileSync(path.join(shotsDir, `${label}-self.png`), selfShot.toPNG())
    out.selfSize = selfSize
    out.selfHasContent = nonUniformRatio(selfShot.toBitmap(), selfSize.width, selfSize.height) > 0.02

    // 整屏抓一张：和 Zoom / 腾讯会议共享屏幕走的是同一条路
    const display = screen.getPrimaryDisplay()
    const scale = display.scaleFactor || 1
    const sources = await desktopCapturer.getSources({
      types: ['screen'],
      thumbnailSize: {
        width: Math.round(display.size.width * scale),
        height: Math.round(display.size.height * scale)
      }
    })
    if (sources.length === 0) throw new Error('desktopCapturer 没拿到屏幕源')
    const shot = sources[0].thumbnail
    const screenSize = shot.getSize()
    fs.writeFileSync(path.join(shotsDir, `${label}-screen.png`), shot.toPNG())

    out.screenSize = screenSize
    out.display = { width: display.size.width, height: display.size.height }
    out.scale = scale

    // 抓屏图与窗口 bounds 之间到底是 1:1 还是乘了 scaleFactor，两说都试一遍，
    // 判读时用「正对照 A」选出那个能看见提示板的比例。
    const regions = []
    for (const divisor of [1, scale, scale * 2]) {
      const rect = {
        x: Math.round(bounds.x / divisor),
        y: Math.round(bounds.y / divisor),
        w: Math.round(bounds.width / divisor),
        h: Math.round(bounds.height / divisor)
      }
      regions.push({ divisor, rect, ...regionStats(shot.toBitmap(), screenSize.width, screenSize.height, rect) })
    }
    out.regions = regions
    out.ok = true
    finish(0)
  } catch (error) {
    out.error = error && error.stack ? error.stack : String(error)
    console.error('收集端异常: ' + out.error)
    finish(1)
  }
}

/* ========================================================================== */
/* 父进程：三次启动 → 读三份 json → 判读 → 写报告                              */
/* ========================================================================== */

function runAsParent() {
  const { spawnSync } = require('child_process')
  const os = require('os')

  const projectDir = path.resolve(__dirname, '../..')
  const electronExe = path.join(projectDir, 'node_modules', 'electron', 'dist', 'electron.exe')
  const shotsDir = path.join(__dirname, 'shots')
  const report = []
  const log = (s) => {
    console.log(s)
    report.push(s)
  }

  /** 干净环境变量：与 run.cjs 同口径，避免外层注入的变量干扰启动 */
  const cleanEnv = () => {
    const env = {}
    for (const [k, v] of Object.entries(process.env)) {
      if (k.startsWith('WORKBUDDY_') || k.startsWith('CODEBUDDY_')) continue
      if (k === 'ELECTRON_RUN_AS_NODE' || k === 'NODE_OPTIONS' || k === 'ELECTRON_FORCE_IS_PACKAGED') continue
      env[k] = v
    }
    return env
  }

  /**
   * 每次启动都用一个全新的临时 userData：里面放一份改过两个字段的 settings.json。
   * 抄用户真实设置的目的是保留他自己的模型/密钥配置（否则一启动就报没配 key），
   * `secrets.json` 是 DPAPI 加密的、作用域是本机当前用户，复制过去还能解开。
   */
  function prepareUserData(root, label, protect) {
    const tmpUserData = path.join(root, `${label}-userData`)
    const tmpData = path.join(root, `${label}-data`)
    fs.mkdirSync(tmpUserData, { recursive: true })
    fs.mkdirSync(tmpData, { recursive: true })
    const realUserData = path.join(app.getPath('appData'), 'interview-assistant-win')
    let base = {}
    try {
      base = JSON.parse(fs.readFileSync(path.join(realUserData, 'settings.json'), 'utf-8'))
    } catch {}
    const settings = { ...base, dataDir: tmpData, hiddenFromScreenCapture: protect }
    fs.writeFileSync(path.join(tmpUserData, 'settings.json'), JSON.stringify(settings, null, 2), 'utf-8')
    for (const name of ['secrets.json', 'Local State']) {
      try {
        fs.copyFileSync(path.join(realUserData, name), path.join(tmpUserData, name))
      } catch {}
    }
    return tmpUserData
  }

  function runCase({ label, protect, screenshotMode, root }) {
    const userData = prepareUserData(root, label, protect)
    const env = cleanEnv()
    env.IA_CP_ROLE = 'collect'
    env.IA_CP_LABEL = label
    env.IA_CP_SHOTS = shotsDir
    env.IA_CP_USERDATA = userData
    if (screenshotMode) env.IA_SCREENSHOT_MODE = screenshotMode
    const result = spawnSync(
      electronExe,
      ['--disable-gpu', '--disable-gpu-compositing', '--disable-gpu-sandbox', '--no-sandbox', __filename],
      { cwd: projectDir, env, encoding: 'utf-8', timeout: 120000 }
    )
    const pick = (text, bad) =>
      (text || '')
        .split('\n')
        .filter((l) => l.trim() && !bad.test(l))
        .slice(-6)
        .join('\n')
    return {
      status: result.status,
      tail: pick(result.stdout, /libpng/),
      errTail: pick(result.stderr, /libpng|DevTools listening/)
    }
  }

  const readCase = (label) => {
    const file = path.join(shotsDir, `${label}.json`)
    if (!fs.existsSync(file)) return null
    try {
      return JSON.parse(fs.readFileSync(file, 'utf-8'))
    } catch {
      return null
    }
  }

  fs.mkdirSync(shotsDir, { recursive: true })
  for (const name of fs.readdirSync(shotsDir)) {
    if (name.endsWith('.json') || name.endsWith('.png')) fs.rmSync(path.join(shotsDir, name), { force: true })
  }
  const root = path.join(os.tmpdir(), `ia-cp-${Date.now()}`)
  fs.mkdirSync(root, { recursive: true })

  log('================ 内容保护真机 PoC ================')
  log(`时间: ${new Date().toISOString()}`)
  log(`临时目录: ${root}`)
  log(`截图目录: ${shotsDir}`)
  log('')

  const cases = [
    {
      label: 'A-豁免-保护开',
      protect: true,
      screenshotMode: '1',
      desc: '设置开着保护，但 IA_SCREENSHOT_MODE=1（取证豁免）→ 必须能看见提示板'
    },
    { label: 'B-正常-保护开', protect: true, screenshotMode: null, desc: '设置开着保护，正常启动 → 提示板区域应看不见' },
    { label: 'C-正常-保护关', protect: false, screenshotMode: null, desc: '设置关掉保护，正常启动 → 又必须看得见' }
  ]

  for (const c of cases) {
    log(`[${c.label}] ${c.desc}`)
    const run = runCase({ ...c, root })
    const data = readCase(c.label)
    if (!data) {
      log(`  启动失败或无输出（exit=${run.status}）`)
      if (run.tail) log('  输出尾部:\n' + run.tail.replace(/^/gm, '    '))
      if (run.errTail) log('  错误尾部:\n' + run.errTail.replace(/^/gm, '    '))
      log('')
      continue
    }
    if (!data.ok) {
      log(`  收集端报错: ${(data.error || '').split('\n').slice(0, 3).join(' | ')}`)
      log('')
      continue
    }
    log(`  提示板 bounds=${JSON.stringify(data.bounds)} visible=${data.visible} 自身截图有内容=${data.selfHasContent}`)
    log(`  整屏尺寸=${JSON.stringify(data.screenSize)} scaleFactor=${data.scale}`)
    for (const r of data.regions) {
      log(
        `    divisor=${r.divisor} rect=${JSON.stringify(r.rect)} 颜色种类=${r.colors} 均亮度=${r.meanLuma.toFixed(1)} 纯白占比=${(r.whiteRatio * 100).toFixed(1)}%`
      )
    }
    log('')
  }

  /* ------------------------------ 判读 ------------------------------ */
  const A = readCase('A-豁免-保护开')
  const B = readCase('B-正常-保护开')
  const C = readCase('C-正常-保护关')

  const pickDivisor = (() => {
    if (!A || !A.regions || A.regions.length === 0) return null
    let best = A.regions[0]
    for (const r of A.regions) if (r.colors > best.colors) best = r
    return best.divisor
  })()

  const regionOf = (data) => {
    if (!data || !data.regions || pickDivisor === null) return null
    return data.regions.find((r) => r.divisor === pickDivisor) || null
  }

  /**
   * 判据：**纯白占比**，不是颜色种类。
   *
   * 第一版用颜色种类，被真机数据打脸：这台机器上提示板是浅色界面，
   * 开着保护时该区域变成了 96.2% 纯白（+ 被抹掉的浅色底纹，92 种颜色），
   * 关着保护时是 4.9% 纯白（263 种颜色）。颜色种类看起来「B=92 也不低」，
   * 但那 92 种全集中在浅灰，一眼就能看出是「一整块白」而不是「一块界面」。
   * 所以换成结构判据：整块几乎全白 = 被系统抹掉；有深色内容 = 看得见。
   *
   * 实测两组相差 20 倍（96.2% vs 4.9%），取 50% 作分界，两侧各留近一个数量级。
   */
  const WHITE_HIDDEN = 0.5
  const WHITE_VISIBLE = 0.5

  log('================ 判读 ================')
  log(`采用 divisor=${pickDivisor}（由正对照 A 选出：提示板颜色种类最多的那组比例）`)
  log('判据：提示板矩形内的「纯白像素占比」——被系统抹掉会变成整块纯白，正常显示则有深色内容。')
  log('')

  const a = regionOf(A)
  const b = regionOf(B)
  const c = regionOf(C)
  const fmt = (r) => (r ? `${(r.whiteRatio * 100).toFixed(1)}%（颜色 ${r.colors} 种，均亮度 ${r.meanLuma.toFixed(0)}）` : '缺失')

  log(`A 正对照（豁免）：纯白 ${fmt(a)}  → 期望 <${WHITE_VISIBLE * 100}%（看得见提示板）`)
  log(`B 保护开        ：纯白 ${fmt(b)}  → 期望 >${WHITE_HIDDEN * 100}%（被抹成整块白）`)
  log(`C 保护关        ：纯白 ${fmt(c)}  → 期望 <${WHITE_VISIBLE * 100}%（又看得见）`)
  log('')

  const aVisible = !!a && a.whiteRatio < WHITE_VISIBLE
  const bHidden = !!b && b.whiteRatio > WHITE_HIDDEN
  const cVisible = !!c && c.whiteRatio < WHITE_VISIBLE
  const selfConsistent = [A, B, C].every((d) => d && d.selfHasContent)

  let verdict
  if (!a || !b || !c) {
    verdict = '无结论：三组样本没跑齐（见上面的报错），不能据此判断保护是否生效。'
  } else if (!selfConsistent) {
    verdict = '无结论：提示板自身截图是空白（selfHasContent=false），抓到的可能不是提示板，判据失效。'
  } else if (!aVisible) {
    verdict = '无结论：正对照就看不见提示板 —— 抓屏或窗口定位有问题，后面两组不能解读。'
  } else if (bHidden && cVisible) {
    verdict = '保护确认生效：开着保护时整屏抓不到提示板，关掉后又能抓到 → 共享屏幕时提示板确实不可见。'
  } else if (!bHidden && cVisible) {
    verdict =
      '保护未生效：关掉保护能抓到、开着保护也能抓到 → SetWindowDisplayAffinity 在这台机器上没起作用（可能被安全软件拦截 / DWM 降级 / 窗口形态不支持）。'
  } else if (bHidden && !cVisible) {
    verdict = '存疑：关掉保护也看不见提示板，可能被别的窗口挡住或抓屏时机不对，需复测。'
  } else {
    verdict = '存疑：三组关系互不自洽（既没抹掉、关掉也没恢复），需复测。'
  }
  log(`结论: ${verdict}`)
  log('')

  const outFile = path.join(__dirname, 'content-protection-report.txt')
  fs.writeFileSync(outFile, report.join('\n') + '\n', 'utf-8')
  log(`报告: ${outFile}`)
  log(`截图: ${shotsDir}`)

  /**
   * 必须自己退。
   *
   * 踩过的坑：父进程虽然 `whenReady` 了但没建任何窗口，靠事件循环自己退不掉；
   * 结果 run.cjs 等到硬超时 → SIGTERM → 打印「未生成 xxx-report.txt」，
   * 明明报告已经写盘了，看起来像失败。所以写完就同步退。
   * `--no-sandbox` 下还有残留 GPU 子进程时 app.quit() 不一定干净，用 exit() 兜底。
   */
  bail(0)
}

/**
 * 入口。
 *
 * 两种跑法：
 *   1. 推荐：`node _qa/e2e/run.cjs content-protection-poc.js`
 *      —— 它已经把环境清干净了，最外层的这一进程就是「父进程」，直接开跑。
 *   2. 直接 `electron content-protection-poc.js`（调试用）：最外层是父进程，
 *      但它还得自己 spawn 三个收集端，所以行为一样。
 *
 * 收集端只由父进程 spawn，且一定带 IA_CP_ROLE=collect —— 所以这里只判 collect。
 */
if (process.env.IA_CP_ROLE === 'collect') {
  /**
   * 先把临时 userData 挂上去，**再** require 应用主进程。
   * 顺序反了的话应用会读到用户真实的 settings.json，测的就不是我们准备的那份了。
   */
  const userData = process.env.IA_CP_USERDATA
  if (!userData) {
    console.error('缺少 IA_CP_USERDATA —— 收集端只能由父进程 spawn')
    bail(2)
  } else {
    app.setPath('userData', userData)
    app.setPath('documents', userData)
    collect().catch((error) => {
      console.error('异常: ' + (error && error.stack ? error.stack : error))
      bail(1)
    })
  }
} else {
  app.whenReady().then(runAsParent)
}
