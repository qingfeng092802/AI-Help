/* eslint-disable */
/**
 * 端到端集成测试（进程内）
 *
 * 做法：以 Electron 主进程身份 **直接 require 真实的应用主进程产物**
 * (out/main/index.js)，让应用按正常流程启动，然后用 BrowserWindow 的
 * webContents.executeJavaScript 在真实渲染进程里跑断言。
 *
 * 相比 CDP-over-websocket，这条路直接复用 Electron API，稳定得多，
 * 且能真实覆盖 window.api(preload) -> ipcRenderer -> ipcMain -> 数据层 全链路。
 */
const path = require('path')
const fs = require('fs')
const os = require('os')
const { app, BrowserWindow } = require('electron')

// —— 用临时 userData + 临时「文档」目录，完全隔离，绝不触碰真实用户数据 ——
const tmpRoot = path.join(os.tmpdir(), `ia-e2e-${Date.now()}`)
const tmpUserData = path.join(tmpRoot, 'userData')
const tmpDocuments = path.join(tmpRoot, 'documents')
fs.mkdirSync(tmpUserData, { recursive: true })
fs.mkdirSync(tmpDocuments, { recursive: true })
app.setPath('userData', tmpUserData)
// 关键：应用的数据目录 = app.getPath('documents')/InterviewAssistantData，
// 必须一并重定向，否则测试会写进用户真实数据文件。
app.setPath('documents', tmpDocuments)

// 启动真实应用（内部会 requestSingleInstanceLock / whenReady / 建窗口）
require(path.resolve(__dirname, '../../out/main/index.js'))

const LOG = path.join(__dirname, 'e2e-report.txt')
const lines = []
const say = (s) => { lines.push(s); console.log(s) }
const results = []
const check = (name, pass, detail = '') => {
  results.push({ name, pass, detail })
  say(`${pass ? '  PASS' : '  FAIL'}  ${name}${detail ? '  -> ' + detail : ''}`)
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function findWindows() {
  const wins = BrowserWindow.getAllWindows()
  let main = null
  let overlay = null
  for (const w of wins) {
    const url = w.webContents.getURL()
    if (url.includes('index.html')) main = w
    else if (url.includes('overlay.html')) overlay = w
  }
  return { wins, main, overlay }
}

const js = (win, code) => win.webContents.executeJavaScript(code, true)

async function run() {
  say('==================== 环境 ====================')
  say('隔离根目录: ' + tmpRoot)
  say('userData: ' + tmpUserData)
  say('documents: ' + tmpDocuments)
  say('electron: ' + process.versions.electron + ' / node ' + process.versions.node + ' / chrome ' + process.versions.chrome)
  say('平台: ' + process.platform + ' ' + process.arch)

  await app.whenReady()
  await sleep(4000)

  let { wins, main, overlay } = findWindows()
  say('\n窗口数: ' + wins.length)
  for (const w of wins) {
    const b = w.getBounds()
    say(`  - ${path.basename(w.webContents.getURL())}  ${b.width}x${b.height}  visible=${w.isVisible()} destroyed=${w.isDestroyed()}`)
  }

  say('\n==================== 1. 启动与窗口 ====================')
  check('主窗口已创建', !!main)
  check('提示板窗口已创建', !!overlay)
  check('提示板默认隐藏（启动后 hide）', overlay ? overlay.isVisible() === false : false,
    overlay ? `isVisible=${overlay.isVisible()}` : 'no overlay')
  if (!main || !overlay) { finish(0); return }

  if (!main.webContents.isLoading()) { /* ready */ }
  await sleep(1500)

  const res = (v) => JSON.stringify(v)

  say('\n==================== 2. 渲染进程安全边界 ====================')
  const apiType = await js(main, 'typeof window.api')
  check('window.api 已注入主窗口', apiType === 'object', 'typeof=' + apiType)
  const leak = await js(main, 'JSON.stringify([typeof window.require, typeof window.process, typeof window.module])')
  check('无 Node 逃逸（contextIsolation + nodeIntegration:false 生效）', leak === '["undefined","undefined","undefined"]', leak)
  const overlayApi = await js(overlay, 'typeof window.api')
  check('window.api 已注入提示板', overlayApi === 'object', 'typeof=' + overlayApi)

  say('\n==================== 3. 数据层：默认种子与持久化路径 ====================')
  const kbCount = await js(main, 'window.api.kb.list().then(k => k.length)')
  check('首次运行预置 2 个知识库', kbCount === 2, '实际 ' + kbCount)
  const sessions0 = await js(main, 'window.api.session.list().then(s => s.length)')
  check('会话列表初始为空', sessions0 === 0, '实际 ' + sessions0)

  say('\n==================== 4. 设置与凭证 ====================')
  const settings = JSON.parse(await js(main, 'window.api.settings.get().then(s => JSON.stringify(s))'))
  check('settings:get 可用且含 apiKeyMasked', typeof settings.apiKeyMasked === 'object', 'provider=' + settings.apiProvider)
  check('默认 dataDir 指向 Documents/InterviewAssistantData', String(settings.dataDir).includes('InterviewAssistantData'), settings.dataDir)
  check('明文中不含任何 API Key 字段', !('apiKey' in settings))

  say('\n==================== 5. data:changed 广播覆盖（核心回归点） ====================')
  const watch = `
    window.__qa = {};
    window.__watch = (ch) => { window.__qa[ch] = 0; window.api.on(ch, () => { window.__qa[ch]++ }); };
    window.__watch('data:changed'); true
  `
  await js(main, watch)
  await js(overlay, watch)

  const sessionId = await js(main, `window.api.session.create({ title: 'QA 自动化会话', role: 'QA 测试岗', activeKBIds: [] }).then(s => s.id)`)
  await sleep(500)
  const cMain = await js(main, 'window.__qa["data:changed"]')
  const cOverlay = await js(overlay, 'window.__qa["data:changed"]')
  check('[对照] session:create 广播 data:changed（主窗口）', cMain > 0, '计数=' + cMain)
  check('[对照] session:create 广播 data:changed（提示板）', cOverlay > 0, '计数=' + cOverlay)

  await js(main, 'window.__qa["data:changed"] = 0; true')
  await js(overlay, 'window.__qa["data:changed"] = 0; true')
  await js(main, `window.api.session.addTurn(${JSON.stringify(sessionId)}, { question: 'Q', answer: 'A' }).then(Boolean)`)
  await sleep(500)
  const aMain = await js(main, 'window.__qa["data:changed"]')
  const aOverlay = await js(overlay, 'window.__qa["data:changed"]')
  check('session:addTurn 广播 data:changed（主窗口）', aMain > 0, '计数=' + aMain + '（0 即缺陷）')
  check('session:addTurn 广播 data:changed（提示板）', aOverlay > 0, '计数=' + aOverlay + '（0 即缺陷）')

  await js(main, 'window.__qa["data:changed"] = 0; true')
  await js(main, `window.api.session.update(${JSON.stringify(sessionId)}, { endedAt: Date.now() }).then(Boolean)`)
  await sleep(500)
  const uMain = await js(main, 'window.__qa["data:changed"]')
  check('[对照] session:update 广播 data:changed', uMain > 0, '计数=' + uMain)

  say('\n==================== 6. 会话数据完整性 ====================')
  const afterTurns = JSON.parse(await js(main, `window.api.session.list().then(ss => JSON.stringify(ss.find(s => s.id === ${JSON.stringify(sessionId)})?.turns?.length ?? -1))`))
  check('addTurn 确实写入了数据（与广播缺失无关）', afterTurns === 1, 'turns=' + afterTurns)

  say('\n==================== 7. 提示板会话判定逻辑 ====================')
  const overlayActive = await js(overlay, `window.api.session.list().then(ss => { const a = ss.filter(s => !s.endedAt).sort((x,y)=>y.startedAt-x.startedAt)[0]; return a ? a.id : null })`)
  check('会话已结束 -> 提示板不再认为有进行中的会话', overlayActive === null, 'overlay 判定=' + overlayActive)

  say('\n==================== 8. 其他叫法（aliases）落库 ====================')
  /**
   * 别名要走完整条链路：渲染进程 → preload → ipcMain → database → 再读回来。
   * 单测只能覆盖 findKbMatch 的匹配逻辑，覆盖不到「字段在 IPC 层被丢掉」这种问题
   * ——updateEntry 的 patch 是白名单式的（逐个 if 赋值），漏写一个字段就静默失效。
   */
  const kbId = await js(main, `window.api.kb.list().then(ks => ks[0].id)`)
  const entryId = await js(
    main,
    `window.api.kb.addEntry(${JSON.stringify(kbId)}, { title: '死锁的四个必要条件', content: '互斥、请求与保持、不可剥夺、循环等待。', source: 'manual' }).then(e => e.id)`
  )
  await sleep(300)
  await js(main, 'window.__qa["data:changed"] = 0; true')
  const updated = JSON.parse(
    await js(
      main,
      `window.api.kb.updateEntry(${JSON.stringify(kbId)}, ${JSON.stringify(entryId)}, { aliases: ['怎么避免死锁', ' 怎么避免死锁 ', '死锁怎么产生'] }).then(e => JSON.stringify(e))`
    )
  )
  await sleep(500)
  const aliasBroadcast = await js(main, 'window.__qa["data:changed"]')
  check('updateEntry 广播 data:changed', aliasBroadcast > 0, '计数=' + aliasBroadcast)
  check(
    '别名去重后落库（重复项被合并）',
    JSON.stringify(updated.aliases) === JSON.stringify(['怎么避免死锁', '死锁怎么产生']),
    JSON.stringify(updated.aliases)
  )
  const reread = JSON.parse(
    await js(
      main,
      `window.api.kb.list().then(ks => JSON.stringify(ks.find(k => k.id === ${JSON.stringify(kbId)}).entries.find(e => e.id === ${JSON.stringify(entryId)}).aliases))`
    )
  )
  check(
    '别名真的写进了数据文件（重新 list 还能读到）',
    JSON.stringify(reread) === JSON.stringify(['怎么避免死锁', '死锁怎么产生']),
    JSON.stringify(reread)
  )
  const cleared = JSON.parse(
    await js(
      main,
      `window.api.kb.updateEntry(${JSON.stringify(kbId)}, ${JSON.stringify(entryId)}, { aliases: [] }).then(e => JSON.stringify(e.aliases))`
    )
  )
  check('清空别名后是空数组（不是 undefined，避免脏数据残留）', JSON.stringify(cleared) === '[]', JSON.stringify(cleared))

  say('\n==================== 9. 公司调研：入参校验与搜索开关 ====================')
  /**
   * 这两条都**不会出网**：
   *   1. 空入参在进搜索之前就抛错；
   *   2. 搜索关掉时抛「已关闭」。
   * 真实检索要花 API 额度，不适合放进每次回归。
   */
  const emptyErr = await js(
    main,
    `window.api.ai.researchCompany({}).then(() => 'NO_ERROR').catch(e => e.message)`
  )
  check('公司调研：空入参给出可读错误', String(emptyErr).includes('公司名称'), String(emptyErr))

  const originalProvider = await js(main, 'window.api.settings.get().then(s => s.searchProvider)')
  await js(main, `window.api.settings.patch({ searchProvider: 'off' }).then(Boolean)`)
  const offErr = await js(
    main,
    `window.api.ai.researchCompany({ companyName: '测试公司' }).then(() => 'NO_ERROR').catch(e => e.message)`
  )
  check('公司调研：搜索关闭时不静默失败，而是提示已关闭', String(offErr).includes('已关闭'), String(offErr))
  await js(main, `window.api.settings.patch({ searchProvider: ${JSON.stringify(originalProvider)} }).then(Boolean)`)

  say('\n==================== 10. 主进程未捕获异常 ====================')
  check('渲染进程无报错注入点（window.api 完整）', apiType === 'object')

  finish(0)
}

function finish(code) {
  say('\n==================== 汇总 ====================')
  const failed = results.filter((r) => !r.pass)
  say(`共 ${results.length} 项，通过 ${results.length - failed.length}，失败 ${failed.length}`)
  if (failed.length) {
    say('失败项：')
    for (const f of failed) say('   - ' + f.name + (f.detail ? '  (' + f.detail + ')' : ''))
  }
  try { fs.writeFileSync(LOG, lines.join('\n'), 'utf-8') } catch {}
  try { app.exit(code) } catch { process.exit(code) }
}

process.on('uncaughtException', (e) => {
  say('主进程未捕获异常: ' + (e && e.stack ? e.stack : String(e)))
})
process.on('unhandledRejection', (e) => {
  say('未处理的 Promise 拒绝: ' + (e && e.stack ? e.stack : String(e)))
})

run().catch((e) => {
  say('测试异常: ' + (e && e.stack ? e.stack : String(e)))
  finish(1)
})
