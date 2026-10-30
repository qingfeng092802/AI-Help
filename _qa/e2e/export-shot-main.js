/* eslint-disable */
/** 截图取证：历史记录页 + 导出格式菜单。 */
const path = require('path')
const fs = require('fs')
const os = require('os')
const { app, BrowserWindow } = require('electron')

const tmpRoot = path.join(os.tmpdir(), `ia-expshot-${Date.now()}`)
const u = path.join(tmpRoot, 'u')
const d = path.join(tmpRoot, 'data')
fs.mkdirSync(u, { recursive: true })
fs.mkdirSync(d, { recursive: true })
fs.writeFileSync(path.join(u, 'settings.json'), JSON.stringify({ dataDir: d }), 'utf-8')
app.setPath('userData', u)
app.setPath('documents', tmpRoot)
require(path.resolve(__dirname, '../../out/main/index.js'))

const say = (s) => console.log(s)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function run() {
  await app.whenReady()
  await sleep(4500)
  const main = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('index.html'))
  if (!main) {
    say('主窗口未创建')
    app.exit(0)
    return
  }
  const js = (code) => main.webContents.executeJavaScript(code, true)

  const session = JSON.parse(
    await js(
      `window.api.session.create({ title: '仿真与 AI 助理工程师 · 一面', role: '仿真工程师', context: '目标岗位：仿真流程自动化与 AI 编排。' }).then((s) => JSON.stringify({ id: s.id }))`
    )
  )
  for (const [question, answer] of [
    ['你先简单自我介绍一下呗？', '我做过两个项目。一个叫 TideShift，储能调度优化，用 Gurobi 解混合整数规划；另一个叫 Trinity，LangGraph 搭的多智能体加 RAG 评测。'],
    ['你那个调度算法是怎么设计的？', '滚动时域加温度约束的 MILP，先按 15 分钟粒度排计划，再用一阶 RC 模型修正电池温升。'],
    ['专业课都学过哪些内容？', '传热学、工程热力学、自动控制。传热学帮我建电芯热模型，自控帮我理解闭环调节。']
  ]) {
    await js(
      `window.api.session.addTurn(${JSON.stringify(session.id)}, ${JSON.stringify({ question, answer })})`
    )
  }
  await js(`window.api.session.end(${JSON.stringify(session.id)})`)
  await sleep(600)

  await js(`(() => {
    const nav = [...document.querySelectorAll('.nav-item')].find((b) => b.textContent.includes('历史记录'))
    if (nav) nav.click()
    return !!nav
  })()`)
  await sleep(700)

  const opened = await js(`(() => {
    const btn = [...document.querySelectorAll('button')].find((b) => b.textContent.trim().startsWith('导出'))
    if (btn) btn.click()
    return !!btn
  })()`)
  await sleep(500)
  say('导出按钮已点击: ' + opened)

  const image = await main.webContents.capturePage()
  const outDir = path.resolve(__dirname, '../../shots')
  fs.mkdirSync(outDir, { recursive: true })
  const file = path.join(outDir, 'history-export.png')
  fs.writeFileSync(file, image.toPNG())
  say('截图已保存: ' + file)
  app.exit(0)
}

process.on('uncaughtException', (e) => say('异常: ' + (e && e.stack ? e.stack : String(e))))
run().catch((e) => {
  say('脚本异常: ' + (e && e.stack ? e.stack : String(e)))
  try {
    app.exit(0)
  } catch {
    process.exit(0)
  }
})
