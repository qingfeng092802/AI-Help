/* eslint-disable */
/**
 * 面试记录导出 e2e。
 *
 * 覆盖点：
 *  1. 三种格式都能真正写出文件（不是只在内存里拼字符串）；
 *  2. 截图被复制到与导出文件同级的 `<文件名>.assets/`，正文里的相对路径能对上；
 *  3. 保存对话框的默认文件名、扩展名过滤器正确；
 *  4. 用户点取消 → 不写文件、不报错；
 *  5. 会话不存在 / 格式非法 → 中文错误，不抛异常；
 *  6. 数据目录里没有截图文件时，不会留下空的 assets 目录。
 *
 * 手法：本文件是 Electron 主进程入口，`require('electron').dialog` 与
 * out/main/index.js 里 import 的是**同一个对象**，所以直接覆盖 showSaveDialog
 * 就能跳过人工选择，无需在生产代码里留测试后门。
 */
const path = require('path')
const fs = require('fs')
const os = require('os')
const { app, BrowserWindow, dialog } = require('electron')

const tmpRoot = path.join(os.tmpdir(), `ia-export-${Date.now()}`)
const u = path.join(tmpRoot, 'u')
const d = path.join(tmpRoot, 'data')
const out = path.join(tmpRoot, 'out')
fs.mkdirSync(u, { recursive: true })
fs.mkdirSync(d, { recursive: true })
fs.mkdirSync(out, { recursive: true })
fs.writeFileSync(path.join(u, 'settings.json'), JSON.stringify({ dataDir: d }), 'utf-8')
app.setPath('userData', u)
app.setPath('documents', tmpRoot)
require(path.resolve(__dirname, '../../out/main/index.js'))

const lines = []
const say = (s) => {
  lines.push(s)
  console.log(s)
}
const results = []
const check = (name, pass, detail = '') => {
  results.push({ name, pass, detail })
  say(`${pass ? '  PASS' : '  FAIL'}  ${name}${detail ? '  -> ' + detail : ''}`)
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** 1×1 透明 PNG，用来当截图 */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64'
)

/* ---------------------- 拦截保存对话框 ---------------------- */
let nextPath = null
let nextOptions = null
let cancelNext = false
dialog.showSaveDialog = async (_window, options) => {
  nextOptions = options
  if (cancelNext) return { canceled: true, filePath: undefined }
  return { canceled: false, filePath: nextPath }
}

async function run() {
  await app.whenReady()
  await sleep(4200)
  const main = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('index.html'))
  if (!main) {
    say('主窗口未创建')
    finish()
    return
  }
  const js = (code) => main.webContents.executeJavaScript(code, true)

  /* ---------- 造一场带 3 题、其中 1 题有截图的面试 ---------- */
  const session = JSON.parse(
    await js(
      `window.api.session.create({ title: '仿真与 AI 助理工程师/一面', role: '仿真工程师', context: '目标岗位：仿真流程自动化。' }).then((s) => JSON.stringify({ id: s.id }))`
    )
  )
  const turnIds = []
  for (const [question, answer] of [
    ['你先简单自我介绍一下呗？', '我做过两个项目，一个叫 TideShift。'],
    ['你那个调度算法是怎么设计的？', '滚动时域 + 温度约束的 MILP。'],
    ['专业课都学过哪些内容？', '传热学、工程热力学、自动控制。']
  ]) {
    const turn = JSON.parse(
      await js(
        `window.api.session.addTurn(${JSON.stringify(session.id)}, ${JSON.stringify({
          question,
          answer
        })}).then((t) => JSON.stringify({ id: t.id }))`
      )
    )
    turnIds.push(turn.id)
  }
  await js(`window.api.session.end(${JSON.stringify(session.id)})`)

  // 第 2 题挂一张真实截图文件，模拟 BUG-02 之后的外置存储
  fs.mkdirSync(path.join(d, 'shots'), { recursive: true })
  fs.writeFileSync(path.join(d, 'shots', `${turnIds[1]}.png`), PNG)
  await js(
    `window.api.session.updateTurn(${JSON.stringify(session.id)}, ${JSON.stringify(
      turnIds[1]
    )}, { screenshotData: ${JSON.stringify(`shots/${turnIds[1]}.png`)} })`
  )
  await sleep(300)

  const exportTo = (target) => {
    nextPath = target
    nextOptions = null
    cancelNext = false
  }

  /* ---------- 1. Markdown ---------- */
  const mdPath = path.join(out, '记录.md')
  exportTo(mdPath)
  const md = await js(
    `window.api.session.exportRecord(${JSON.stringify(session.id)}, 'md').then((r) => JSON.stringify(r))`
  ).then(JSON.parse)
  await sleep(200)

  check('Markdown 导出返回成功', md.ok === true && !!md.path, JSON.stringify(md))
  check('Markdown 文件真的落盘了', fs.existsSync(mdPath))
  check('回报导出了 1 张截图', md.shots === 1, `shots=${md.shots}`)
  check(
    '保存对话框默认文件名带标题与扩展名',
    typeof nextOptions?.defaultPath === 'string' &&
      nextOptions.defaultPath.endsWith('.md') &&
      nextOptions.defaultPath.includes('仿真与 AI 助理工程师'),
    nextOptions?.defaultPath
  )
  check(
    '保存对话框过滤器按格式给',
    JSON.stringify(nextOptions?.filters?.[0]) === JSON.stringify({ name: 'Markdown', extensions: ['md'] }),
    JSON.stringify(nextOptions?.filters?.[0])
  )

  const mdText = fs.existsSync(mdPath) ? fs.readFileSync(mdPath, 'utf-8') : ''
  check('Markdown 含标题', mdText.includes('# 仿真与 AI 助理工程师/一面'))
  check('Markdown 含三题', (mdText.match(/^## 第 \d+ 题/gm) ?? []).length === 3)
  check('Markdown 含答案正文', mdText.includes('滚动时域 + 温度约束的 MILP。'))
  check('Markdown 含用时', /用时 \d+ 分 \d+ 秒|用时 \d+ 秒/.test(mdText), (mdText.match(/用时 [^|]*/) ?? [''])[0])

  const assetsDir = path.join(out, '记录.assets')
  const assetFile = path.join(assetsDir, 'turn-02.png')
  check('截图复制到同名 .assets 目录', fs.existsSync(assetFile), assetFile)
  check(
    '正文里的截图相对路径能对上实际文件',
    mdText.includes('![第 2 题截图](记录.assets/turn-02.png)')
  )
  check(
    '复制出来的 PNG 内容一致',
    fs.existsSync(assetFile) && fs.readFileSync(assetFile).equals(PNG)
  )

  /* ---------- 2. 纯文本 ---------- */
  const txtPath = path.join(out, '记录.txt')
  exportTo(txtPath)
  const txt = await js(
    `window.api.session.exportRecord(${JSON.stringify(session.id)}, 'txt').then((r) => JSON.stringify(r))`
  ).then(JSON.parse)
  await sleep(200)
  const txtText = fs.existsSync(txtPath) ? fs.readFileSync(txtPath, 'utf-8') : ''
  check('纯文本导出成功', txt.ok === true && fs.existsSync(txtPath), JSON.stringify(txt))
  check('纯文本不含 Markdown 加粗', !txtText.includes('**'))
  check('纯文本含截图标注', txtText.includes('[截图：记录.assets/turn-02.png]'))
  check(
    '纯文本过滤器是 txt',
    JSON.stringify(nextOptions?.filters?.[0]) === JSON.stringify({ name: '纯文本', extensions: ['txt'] }),
    JSON.stringify(nextOptions?.filters?.[0])
  )

  /* ---------- 3. JSON ---------- */
  const jsonPath = path.join(out, '记录.json')
  exportTo(jsonPath)
  const js2 = await js(
    `window.api.session.exportRecord(${JSON.stringify(session.id)}, 'json').then((r) => JSON.stringify(r))`
  ).then(JSON.parse)
  await sleep(200)
  let parsed = null
  try {
    parsed = JSON.parse(fs.readFileSync(jsonPath, 'utf-8'))
  } catch {
    parsed = null
  }
  check('JSON 导出成功且可解析', js2.ok === true && !!parsed, JSON.stringify(js2))
  check('JSON 里是 3 题', parsed?.session?.turnCount === 3, String(parsed?.session?.turnCount))
  check(
    'JSON 截图字段是相对路径',
    parsed?.session?.turns?.[1]?.screenshot === '记录.assets/turn-02.png',
    String(parsed?.session?.turns?.[1]?.screenshot)
  )
  check(
    'JSON 里没有 base64 截图',
    !fs.readFileSync(jsonPath, 'utf-8').includes('base64')
  )
  check(
    'JSON 有结束时间与时长',
    typeof parsed?.session?.endedAt === 'number' && typeof parsed?.session?.durationMs === 'number'
  )

  /* ---------- 4. 用户取消 ---------- */
  nextPath = null
  cancelNext = true
  const canceled = await js(
    `window.api.session.exportRecord(${JSON.stringify(session.id)}, 'md').then((r) => JSON.stringify(r))`
  ).then(JSON.parse)
  check(
    '取消保存 → canceled 且不报错',
    canceled.ok === false && canceled.canceled === true && !canceled.error,
    JSON.stringify(canceled)
  )

  /* ---------- 5. 错误分支 ---------- */
  exportTo(path.join(out, 'should-not-exist.md'))
  const missing = await js(
    `window.api.session.exportRecord('not-a-session', 'md').then((r) => JSON.stringify(r))`
  ).then(JSON.parse)
  check(
    '会话不存在 → 中文错误且不写文件',
    missing.ok === false && /找不到/.test(String(missing.error)) && !fs.existsSync(path.join(out, 'should-not-exist.md')),
    JSON.stringify(missing)
  )

  const badFormat = await js(
    `window.api.session.exportRecord(${JSON.stringify(session.id)}, 'docx').then((r) => JSON.stringify(r))`
  ).then(JSON.parse)
  check(
    '非法格式 → 明确拒绝',
    badFormat.ok === false && /不支持/.test(String(badFormat.error)),
    JSON.stringify(badFormat)
  )

  /* ---------- 6. 截图文件丢失时不留空目录 ---------- */
  fs.rmSync(path.join(d, 'shots', `${turnIds[1]}.png`), { force: true })
  const orphanPath = path.join(out, '孤儿.md')
  exportTo(orphanPath)
  const orphan = await js(
    `window.api.session.exportRecord(${JSON.stringify(session.id)}, 'md').then((r) => JSON.stringify(r))`
  ).then(JSON.parse)
  await sleep(200)
  check(
    '截图文件丢失时仍能导出（文字优先）',
    orphan.ok === true && fs.existsSync(orphanPath),
    JSON.stringify(orphan)
  )
  check('没复制到图就不留空 assets 目录', !fs.existsSync(path.join(out, '孤儿.assets')))
  check(
    '正文不再引用不存在的图片',
    !fs.readFileSync(orphanPath, 'utf-8').includes('孤儿.assets')
  )

  finish()
}

function finish() {
  say('\n==================== 汇总 ====================')
  const failed = results.filter((r) => !r.pass)
  say(`共 ${results.length} 项，通过 ${results.length - failed.length}，失败 ${failed.length}`)
  if (failed.length) {
    say('失败项：')
    for (const f of failed) say('   - ' + f.name + (f.detail ? '  (' + f.detail + ')' : ''))
  }
  try {
    fs.writeFileSync(path.join(__dirname, 'export-main-report.txt'), lines.join('\n'), 'utf-8')
  } catch {}
  try {
    app.exit(0)
  } catch {
    process.exit(0)
  }
}

process.on('uncaughtException', (e) => say('主进程异常: ' + (e && e.stack ? e.stack : String(e))))
process.on('unhandledRejection', (e) => say('未处理拒绝: ' + (e && e.stack ? e.stack : String(e))))
run().catch((e) => {
  say('脚本异常: ' + (e && e.stack ? e.stack : String(e)))
  finish()
})
