/* eslint-disable */
/** 一次性探针：不碰火山，直接给提示板发合成转写，看问答链路是否活着。用完即删。 */
const path = require('path')
const fs = require('fs')
const os = require('os')
const { app, BrowserWindow } = require('electron')

const REAL_USERDATA = path.join(app.getPath('appData'), 'interview-assistant-win')
const tmpRoot = path.join(os.tmpdir(), `ia-probe-${Date.now()}`)
const tmpUserData = path.join(tmpRoot, 'userData')
const tmpData = path.join(tmpRoot, 'data')
fs.mkdirSync(tmpUserData, { recursive: true })
fs.mkdirSync(tmpData, { recursive: true })
const settings = JSON.parse(fs.readFileSync(path.join(REAL_USERDATA, 'settings.json'), 'utf-8'))
settings.dataDir = tmpData
fs.writeFileSync(path.join(tmpUserData, 'settings.json'), JSON.stringify(settings, null, 2), 'utf-8')
for (const name of ['secrets.json', 'Local State']) {
  try {
    fs.copyFileSync(path.join(REAL_USERDATA, name), path.join(tmpUserData, name))
  } catch {}
}
app.setPath('userData', tmpUserData)
app.setPath('documents', tmpRoot)
require(path.resolve(__dirname, '../../out/main/index.js'))

const say = (s) => console.log(s)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function run() {
  await app.whenReady()
  await sleep(4500)
  const main = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('index.html'))
  const overlay = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('overlay.html'))
  say(`main=${!!main} overlay=${!!overlay} overlayId=${overlay && overlay.id}`)
  for (const w of BrowserWindow.getAllWindows()) {
    say(`  窗口 id=${w.id} visible=${w.isVisible()} destroyed=${w.isDestroyed()} url=${w.webContents.getURL()}`)
  }
  const js = (c) => main.webContents.executeJavaScript(c, true)
  const ojs = (c) => overlay.webContents.executeJavaScript(c, true)

  await js(`window.api.session.create({ title: '探针', role: 'QA' })`)
  await js(`window.api.overlay.show()`)
  await sleep(1200)
  say('会话: ' + (await ojs(`window.api.session.list().then((s) => JSON.stringify(s.map((x) => ({ id: x.id, t: x.title }))))`)))

  await ojs(`(() => {
    window.__tokens = 0; window.__done = []; window.__heard = []
    window.api.on('asr:utterance', (p) => window.__heard.push(p.text))
    window.api.on('ai:token', () => { window.__tokens += 1 })
    window.api.on('ai:done', (p) => window.__done.push(p.error || 'ok'))
    return true
  })()`)

  say('--- 合成事件（webContents.send）---')
  overlay.webContents.send('asr:utterance', { text: '你这个调度算法是怎么设计的？' })
  await sleep(3000)
  // 再发一个「一定会写 diag」的通道：如果这条也没日志，说明整个 effect 的监听都没了
  overlay.webContents.send('overlay:setSource', { source: 'microphone' })
  await sleep(3000)
  say(
    'heard=' +
      (await ojs(`JSON.stringify(window.__heard)`)) +
      ' tokens=' +
      (await ojs(`window.__tokens`)) +
      ' done=' +
      (await ojs(`JSON.stringify(window.__done)`))
  )
  say('bodyText=' + JSON.stringify((await ojs(`document.body.innerText`)).slice(0, 300)))

  const diagFile = path.join(tmpUserData, 'diag.log')
  say('--- diag ---')
  try {
    say(fs.readFileSync(diagFile, 'utf-8').split('\n').slice(-12).join('\n'))
  } catch {
    say('(无 diag)')
  }
  try {
    app.exit(0)
  } catch {
    process.exit(0)
  }
}

run().catch((e) => {
  say('异常: ' + (e && e.stack ? e.stack : e))
  try {
    app.exit(1)
  } catch {
    process.exit(1)
  }
})
