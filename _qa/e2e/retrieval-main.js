/* eslint-disable */
/**
 * R6 端到端验证：库变大后，注入是否真的从「整库」切成「5 条 + 末尾」。
 *
 * 做法：复制真实数据目录，然后往现有知识库里塞 30 条合成条目（每条 300 字），
 * 让体量越过 `RETRIEVAL_MIN_ENTRIES`；跑两问，看 diag 里的
 * `[kb_retrieval] top=5/N` 与 `[timing] prompt=` 的字数变化。
 *
 * 断言的是**接线**，不是效果：小库路径必须与改动前一模一样（这点由单测锁），
 * 大库路径必须真的只送 5 条。生成质量好不好，得靠人看答案。
 *
 *   IA_ALLOW_REAL_API=1 node _qa/e2e/run.cjs retrieval-main.js
 */
if (process.env.IA_ALLOW_REAL_API !== '1') {
  console.log('[跳过] retrieval-main.js 会调用真实模型并消耗 API 额度。')
  process.exit(0)
}

const path = require('path')
const fs = require('fs')
const os = require('os')
const { app, BrowserWindow } = require('electron')

const REAL_USERDATA = path.join(app.getPath('appData'), 'interview-assistant-win')
const tmpRoot = path.join(os.tmpdir(), `ia-retrieval-${Date.now()}`)
const tmpUserData = path.join(tmpRoot, 'userData')
const tmpData = path.join(tmpRoot, 'data')
fs.mkdirSync(tmpUserData, { recursive: true })
fs.mkdirSync(tmpData, { recursive: true })

let settings = {}
try {
  settings = JSON.parse(fs.readFileSync(path.join(REAL_USERDATA, 'settings.json'), 'utf-8'))
} catch (error) {
  console.log('读不到用户设置:', error.message)
}

const SYNTHETIC = 30
const realData = settings.dataDir
const dataFile = 'interview-assistant.json'
if (realData) {
  for (const name of fs.readdirSync(realData)) {
    if (!name.endsWith('.json')) continue
    try {
      fs.copyFileSync(path.join(realData, name), path.join(tmpData, name))
    } catch (error) {
      console.log(`复制 ${name} 失败:`, error.message)
    }
  }
}

/** 往第一个知识库里加合成条目：只为把体量推过阈值，内容与真实库同域（后端面试） */
try {
  const file = path.join(tmpData, dataFile)
  const db = JSON.parse(fs.readFileSync(file, 'utf-8'))
  const kb = (db.knowledgeBases || [])[0]
  if (kb) {
    const topics = [
      '分布式锁的三种实现',
      '消息队列削峰',
      'MySQL 索引失效场景',
      'TCP 三次握手',
      'HTTP 缓存协商',
      '线程池参数怎么定',
      'GC 分代回收',
      '幂等设计',
      '限流算法对比',
      '分库分表路由'
    ]
    for (let i = 0; i < SYNTHETIC; i += 1) {
      const topic = topics[i % topics.length]
      kb.entries.push({
        id: `syn-${i}`,
        title: `${topic}（合成 ${i}）`,
        content: `${topic}：这一条是 R6 验证用的合成条目。`.padEnd(300, `要点${i}：先讲结论再讲取舍，最后补一个线上例子。`),
        isEnabled: true,
        createdAt: Date.now(),
        updatedAt: Date.now()
      })
    }
    fs.writeFileSync(file, JSON.stringify(db), 'utf-8')
    console.log(`合成条目 ${SYNTHETIC} 条，写入 ${kb.name}`)
  } else {
    console.log('数据里没有知识库，无法验证')
  }
} catch (error) {
  console.log('注入合成条目失败:', error.message)
}

settings.dataDir = tmpData
// 由脚本外部控制检索开关，用来验证「关掉时行为与 R6 之前一致」
if (process.env.IA_KB_RETRIEVAL === '1') settings.kbRetrievalEnabled = true
else if (process.env.IA_KB_RETRIEVAL === '0') settings.kbRetrievalEnabled = false
fs.writeFileSync(path.join(tmpUserData, 'settings.json'), JSON.stringify(settings, null, 2), 'utf-8')
for (const name of ['secrets.json', 'Local State']) {
  try {
    fs.copyFileSync(path.join(REAL_USERDATA, name), path.join(tmpUserData, name))
  } catch (error) {
    console.log(`复制 ${name} 失败:`, error.message)
  }
}

app.setPath('userData', tmpUserData)
app.setPath('documents', tmpRoot)
require(path.resolve(__dirname, '../../out/main/index.js'))

const QUESTIONS = ['MySQL 索引失效有哪些场景', '分布式锁有哪几种实现方式']

const lines = []
const say = (s) => {
  lines.push(s)
  console.log(s)
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const pad = (s, n) => {
  const w = [...String(s)].reduce((a, ch) => a + (ch.charCodeAt(0) > 127 ? 2 : 1), 0)
  return String(s) + ' '.repeat(Math.max(0, n - w))
}

const readDiag = () => {
  try {
    return fs.readFileSync(path.join(tmpUserData, 'diag.log'), 'utf-8').split('\n')
  } catch {
    return []
  }
}
const field = (line, key) => (line.match(new RegExp(`${key}=([^\\s]+)`)) || [])[1] || ''

async function run() {
  await app.whenReady()
  await sleep(4000)
  const main = BrowserWindow.getAllWindows().find((w) =>
    w.webContents.getURL().includes('index.html')
  )
  if (!main) {
    say('主窗口未创建')
    return finish()
  }
  const js = (code) => main.webContents.executeJavaScript(code, true)

  // 用真实知识库 id，而不是会话里的 activeKBIds——库里那份会话指向的是早已删掉的 id
  const kbIds = await js(
    `window.api.kb.list().then((all) => JSON.stringify(all.map((kb) => kb.id)))`
  )
  const active = JSON.parse(kbIds || '[]')
  say(`已勾选知识库：${active.join(',') || '（空）'}`)
  const sessionId = await js(
    `window.api.session.create({ title: 'R6 验证', role: 'agent开发', activeKBIds: ${JSON.stringify(
      active
    )} }).then((s) => s.id)`
  )
  say(`隔离目录：${tmpRoot}`)

  say(pad('问题', 26) + pad('prep', 7) + pad('prompt', 9) + pad('first', 8) + pad('total', 8) + '检索')
  for (let i = 0; i < QUESTIONS.length; i += 1) {
    const q = QUESTIONS[i]
    const before = readDiag().filter((l) => l.includes('[timing]')).length
    const kbBefore = readDiag().filter((l) => l.includes('[kb_retrieval]')).length
    await js(
      `window.api.ai.ask({ requestId: 'r6-${i}', sessionId: ${JSON.stringify(
        sessionId
      )}, question: ${JSON.stringify(q)} }).then((r) => JSON.stringify({ ok: r.ok }))`
    )
    const timing = readDiag().filter((l) => l.includes('[timing]')).slice(before).pop() || ''
    const retrieval =
      readDiag().filter((l) => l.includes('[kb_retrieval]')).slice(kbBefore).pop() || '（未触发检索）'
    say(
      pad(q, 26) +
        pad(Number(field(timing, 'prep') || 0), 7) +
        pad(Number(field(timing, 'prompt') || 0), 9) +
        pad(Number(field(timing, 'first') || 0), 8) +
        pad(Number(field(timing, 'total') || 0), 8) +
        retrieval.replace(/^.*\[kb_retrieval\]\s*/, '')
    )
    await sleep(300)
  }

  const reportPath = path.join(__dirname, 'retrieval-main-report.txt')
  fs.writeFileSync(reportPath, lines.join('\n'), 'utf-8')
  say(`（报告已写入 _qa/e2e/${path.basename(reportPath)}）`)
  finish()
}

function finish() {
  try {
    app.quit()
    setTimeout(() => process.exit(0), 5000)
  } catch {
    process.exit(0)
  }
}

app.whenReady().then(() =>
  run().catch((error) => {
    say(`脚本异常：${error?.stack || error}`)
    finish()
  })
)