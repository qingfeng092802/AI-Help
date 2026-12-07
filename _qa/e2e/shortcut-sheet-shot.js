/* eslint-disable */
/**
 * 截图取证：把快捷键提示窗真显示出来，抓一张 PNG。
 *
 * 只用于人工确认排版（分组是否清楚、键位右对齐、卡片圆角与阴影），
 * 不做断言 —— 排版质量没法用坐标断言，得看。
 */
const path = require('path')
const fs = require('fs')
const os = require('os')
const { app, BrowserWindow } = require('electron')

const tmpRoot = path.join(os.tmpdir(), `ia-sheet-shot-${Date.now()}`)
const u = path.join(tmpRoot, 'u')
const d = path.join(tmpRoot, 'd')
fs.mkdirSync(u, { recursive: true })
fs.mkdirSync(d, { recursive: true })
fs.writeFileSync(path.join(u, 'settings.json'), JSON.stringify({ dataDir: d }), 'utf-8')
app.setPath('userData', u)
app.setPath('documents', tmpRoot)
require(path.resolve(__dirname, '../../out/main/index.js'))

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function run() {
  await app.whenReady()
  await sleep(3500)
  const { execFile } = require('child_process')
  const press = () =>
    new Promise((resolve) =>
      execFile(
        'powershell.exe',
        [
          '-NoProfile',
          '-Command',
          'Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.SendKeys]::SendWait("%+k")'
        ],
        { windowsHide: true },
        () => resolve()
      )
    )
  await press()
  await sleep(1500)

  const sheet = BrowserWindow.getAllWindows().find((w) =>
    w.webContents.getURL().includes('shortcuts.html')
  )
  if (!sheet) {
    console.log('提示窗没起来')
    app.exit(1)
    return
  }
  const image = await sheet.webContents.capturePage()
  const shotsDir = path.resolve(__dirname, 'shots')
  fs.mkdirSync(shotsDir, { recursive: true })
  const out = path.join(shotsDir, 'shortcut-sheet.png')
  fs.writeFileSync(out, image.toPNG())
  console.log('saved: ' + out)
  app.exit(0)
}

run().catch((e) => {
  console.log('异常: ' + (e && e.stack ? e.stack : String(e)))
  app.exit(1)
})
