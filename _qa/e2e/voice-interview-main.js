/* eslint-disable */
/**
 * 语音端到端：真的「说」一遍面试，看整条链有没有断。
 *
 * 与 `real-output-main.js` 的区别：
 *   - real-output 直接把题干字符串交给 `ai.ask`，绕过了语音；
 *   - 这里把合成音频按 200ms 实时节奏推进 `asr:pushAudio`，走完
 *     火山 ASR → 服务端 VAD 断句 → 转写 → 内容门槛 → 聚合器 → ai.ask → 提示板。
 *
 * 音频来源：`_qa/tts/make_questions.py` 用 edge-tts 合成 16k/mono/PCM16。
 * 为什么不用麦克风：测试要可重复，且自动化没法「有人对着麦克风说话」。
 *
 * **两道闸门**，都会真花钱：
 *   IA_ALLOW_VOICE=1     火山 ASR 按时长计费（本次约 15 秒音频）
 *   IA_ALLOW_REAL_API=1  DeepSeek 按 token 计费（5 次请求）
 *
 *   IA_ALLOW_VOICE=1 IA_ALLOW_REAL_API=1 node _qa/e2e/run.cjs voice-interview-main.js
 */
if (process.env.IA_ALLOW_VOICE !== '1' || process.env.IA_ALLOW_REAL_API !== '1') {
  console.log('[跳过] voice-interview-main.js 会调用真实火山 ASR + 真实模型。')
  console.log(
    '       确认要跑：IA_ALLOW_VOICE=1 IA_ALLOW_REAL_API=1 node _qa/e2e/run.cjs voice-interview-main.js'
  )
  process.exit(0)
}

const path = require('path')
const fs = require('fs')
const os = require('os')
const { app, BrowserWindow } = require('electron')

const REAL_USERDATA = path.join(app.getPath('appData'), 'interview-assistant-win')
const FIXTURE_DIR = path.resolve(__dirname, '../fixtures/voice')
const tmpRoot = path.join(os.tmpdir(), `ia-voice-${Date.now()}`)
const tmpUserData = path.join(tmpRoot, 'userData')
const tmpData = path.join(tmpRoot, 'data')
fs.mkdirSync(tmpUserData, { recursive: true })
fs.mkdirSync(tmpData, { recursive: true })

let settings = {}
try {
  settings = JSON.parse(fs.readFileSync(path.join(REAL_USERDATA, 'settings.json'), 'utf-8'))
} catch (error) {
  console.log('读不到用户设置，改为只用默认值:', error.message)
}
settings.dataDir = tmpData
fs.writeFileSync(path.join(tmpUserData, 'settings.json'), JSON.stringify(settings, null, 2), 'utf-8')
// Local State 必须一起复制：Windows 上 safeStorage 主密钥在那里，
// 只复制 secrets.json 会让 decryptString 失败。
for (const name of ['secrets.json', 'Local State']) {
  try {
    fs.copyFileSync(path.join(REAL_USERDATA, name), path.join(tmpUserData, name))
    console.log(`已复制 ${name}（内容不打印）`)
  } catch (error) {
    console.log(`复制 ${name} 失败:`, error.message)
  }
}

app.setPath('userData', tmpUserData)
app.setPath('documents', tmpRoot)
require(path.resolve(__dirname, '../../out/main/index.js'))

const JD = `目标岗位：仿真与 AI 应用助理工程师（技术助手 / 交付工程师），北京蓝威技术有限公司。
职责：仿真流程自动化与脚本开发、AI 智能体流程编排、Linux/HPC 环境部署与交付支持、可靠性辅助分析。
候选人：陈延，26 届本科，能源与动力工程。项目：TideShift（储能 MILP 调度，一阶 RC 热模型 + SOS2 弦上逼近）、Trinity（LangGraph 多 Agent + RAG 评测）。`

const SAMPLE_RATE = 16000
const BYTES_PER_CHUNK = SAMPLE_RATE * 2 * 0.2 // pushAudio 内部按 200ms 切块
const TAIL_SILENCE_MS = 1500 // 服务端 VAD end_window_size=900ms，留够余量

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

/** Dice 系数，与 src/shared/utterances.ts 同一套口径，用来衡量转写准不准 */
function similarity(a, b) {
  const norm = (s) =>
    String(s || '')
      .replace(/[\s，。？！、；：“”‘’（）,.?!;:]/g, '')
      .toLowerCase()
  const x = norm(a)
  const y = norm(b)
  if (!x || !y) return 0
  if (x === y) return 1
  const grams = (s) => {
    const set = new Map()
    for (let i = 0; i < s.length - 1; i += 1) {
      const g = s.slice(i, i + 2)
      set.set(g, (set.get(g) || 0) + 1)
    }
    return set
  }
  const gx = grams(x)
  const gy = grams(y)
  let hit = 0
  let total = 0
  for (const [g, c] of gx) {
    total += c
    hit += Math.min(c, gy.get(g) || 0)
  }
  for (const c of gy.values()) total += c
  return total === 0 ? 0 : (2 * hit) / total
}

function loadManifest() {
  const file = path.join(FIXTURE_DIR, 'questions.json')
  if (!fs.existsSync(file)) {
    throw new Error(`缺少音频夹具 ${file}，先跑：python _qa/tts/make_questions.py`)
  }
  return JSON.parse(fs.readFileSync(file, 'utf-8'))
}

function readDiag(userDataDir) {
  try {
    return fs.readFileSync(path.join(userDataDir, 'diag.log'), 'utf-8')
  } catch {
    return ''
  }
}

function readDiagTail(userDataDir, count = 15) {
  const lines = readDiag(userDataDir).split('\n').filter(Boolean)
  return lines.slice(-count).map((l) => '    ' + l.replace(/^\[[^\]]*\]\s*/, '')).join('\n')
}

/** 在提示板窗口里装两个探针，直接收事件，比读 DOM 稳 */
const INSTALL_PROBES = `(() => {
  window.__heard = []
  window.__done = []
  window.__dropped = []
  window.__status = []
  window.__tokens = 0
  window.api.on('asr:utterance', (p) => window.__heard.push(p.text))
  window.api.on('asr:dropped', (p) => window.__dropped.push(p))
  window.api.on('asr:status', (p) => window.__status.push(p))
  window.api.on('ai:token', () => { window.__tokens += 1 })
  window.api.on('ai:done', (p) => window.__done.push({ text: p.text || '', error: p.error || null }))
  return true
})()`

/** 一次性把现场状态捞出来，用于失败时定位断在哪一环 */
const DUMP_STATE = `(async () => {
  const sessions = await window.api.session.list()
  return JSON.stringify({
    heard: window.__heard || null,
    tokens: window.__tokens,
    done: window.__done,
    dropped: window.__dropped,
    status: window.__status,
    sessions: sessions.map((s) => ({ id: s.id, title: s.title, turns: (s.turns || []).length, ended: !!s.endedAt })),
    bodyText: (document.body.innerText || '').slice(0, 400)
  })
})()`

/** 把整段音频按 200ms 实时节奏推进去。节奏必须真实，否则服务端 VAD 判不出断句 */
function pushScript(pcmBase64, tailMs) {
  return `(async () => {
    const raw = atob(${JSON.stringify(pcmBase64)})
    const bytes = new Uint8Array(raw.length)
    for (let i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i)
    const silence = new Uint8Array(${Math.round((SAMPLE_RATE * 2 * tailMs) / 1000)})
    const all = new Uint8Array(bytes.length + silence.length)
    all.set(bytes, 0)
    all.set(silence, bytes.length)
    const CHUNK = ${BYTES_PER_CHUNK}
    for (let off = 0; off < all.length; off += CHUNK) {
      window.api.asr.pushAudio(all.slice(off, off + CHUNK).buffer)
      await new Promise((r) => setTimeout(r, 200))
    }
    return all.length
  })()`
}

async function waitFor(getter, predicate, timeoutMs, stepMs = 200) {
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    const value = await getter()
    if (predicate(value)) return value
    await sleep(stepMs)
  }
  return getter()
}

async function run() {
  await app.whenReady()
  await sleep(4500)
  const main = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('index.html'))
  const overlay = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('overlay.html'))
  if (!main || !overlay) {
    say('窗口未创建')
    finish()
    return
  }
  const js = (code) => main.webContents.executeJavaScript(code, true)
  const ojs = (code) => overlay.webContents.executeJavaScript(code, true)

  const manifest = loadManifest()
  say(`音频夹具：${manifest.questions.length} 条，共 ${manifest.questions.reduce((a, b) => a + b.seconds, 0).toFixed(1)}s，音色 ${manifest.voice}`)

  await js(`window.api.session.create({ title: '语音面试验证', role: '仿真与 AI 应用助理工程师', context: ${JSON.stringify(JD)} })`)
  await js(`window.api.overlay.show()`)
  await js(`window.api.overlay.resize(460, 560)`)
  await sleep(1200)
  await ojs(INSTALL_PROBES)

  /* ---------- 连火山 ---------- */
  const started = await ojs(
    `window.api.asr.start({ provider: 'volcano', audioSource: 'system' })`
  )
  check('火山 ASR 连接成功', started === true, `start() 返回 ${started}`)
  if (started !== true) {
    const status = await ojs(`JSON.stringify(window.__status)`)
    say(`状态事件：${status}`)
    finish()
    return
  }
  await sleep(800)

  const expected = manifest.questions.slice(0, Number(process.env.IA_VOICE_LIMIT || 0) || undefined)
  const heardList = []
  const answerList = []
  const latencies = []

  for (let i = 0; i < expected.length; i += 1) {
    const item = expected[i]
    const pcm = fs.readFileSync(path.join(FIXTURE_DIR, item.file))
    say(`\n──────── 第 ${i + 1} 题（${item.seconds}s 音频）：${item.text} ────────`)

    const beforeHeard = await ojs(`window.__heard.length`)
    const beforeDone = await ojs(`window.__done.length`)
    const t0 = Date.now()

    // 推音频（含尾部静音，让服务端 VAD 收尾）
    await ojs(pushScript(pcm.toString('base64'), TAIL_SILENCE_MS))

    const heard = await waitFor(
      () => ojs(`window.__heard.length`),
      (n) => n > beforeHeard,
      6000
    )
    const gotIt = heard > beforeHeard
    const heardText = gotIt ? await ojs(`window.__heard[window.__heard.length - 1]`) : ''
    const score = gotIt ? similarity(heardText, item.text) : 0
    say(`转写：${gotIt ? `「${heardText}」` : '（无输出）'}  相似度 ${score.toFixed(2)}`)
    heardList.push({ expected: item.text, heard: heardText, score })

    const done = await waitFor(
      () => ojs(`window.__done.length`),
      (n) => n > beforeDone,
      20000
    )
    const answered = done > beforeDone
    const last = answered ? await ojs(`JSON.stringify(window.__done[window.__done.length - 1])`) : null
    const payload = last ? JSON.parse(last) : null
    const cost = Date.now() - t0
    if (answered) latencies.push(cost)
    answerList.push({ answered, text: payload?.text || '', error: payload?.error || null })
    say(
      answered
        ? `回答（${payload.text.replace(/\s/g, '').length} 字，端到端 ${(cost / 1000).toFixed(1)}s）：${payload.text}`
        : '回答：超时未返回'
    )
    if (payload?.error) say(`  错误：${payload.error}`)

    if (!answered) {
      // 断在第一题就没必要继续烧后面的音频：先把现场打出来
      say('现场状态：' + (await ojs(DUMP_STATE)))
      break
    }

    // 收尾留白，避免下一题的音频被算进上一句
    await sleep(600)
  }

  /* ---------- 断言 ---------- */
  say('\n──────── 断言 ────────')
  const heardCount = heardList.filter((h) => h.heard).length
  check('5 段语音全部转写成功', heardCount === expected.length, `${heardCount}/${expected.length}`)

  const avgScore = heardList.reduce((a, b) => a + b.score, 0) / heardList.length
  const worst = heardList.reduce((a, b) => (a.score <= b.score ? a : b))
  check(
    '转写与原句平均相似度 ≥ 0.75',
    avgScore >= 0.75,
    `平均 ${avgScore.toFixed(2)}，最低 ${worst.score.toFixed(2)}「${worst.heard || '无'}」`
  )
  check(
    '每一句都识别成独立提问（没有被合并成一句）',
    heardCount === expected.length,
    `收到 ${heardCount} 条转写`
  )

  const answeredCount = answerList.filter((a) => a.answered && a.text).length
  check('5 条提问都拿到了回答', answeredCount === expected.length, `${answeredCount}/${expected.length}`)
  const errors = answerList.filter((a) => a.error)
  check('没有 AI 调用报错', errors.length === 0, errors.map((e) => e.error).join(' | ') || '无')

  const dropped = JSON.parse(await ojs(`JSON.stringify(window.__dropped)`))
  check(
    '没有把正常提问误判成语气词丢掉',
    dropped.length === 0,
    dropped.length ? dropped.map((d) => `${d.reason}:${d.text}`).join(' | ') : '0 条'
  )

  // 字数是否落在预算内：读主进程的诊断日志（与 real-output 同一套口径）
  let diagText = ''
  try {
    diagText = fs.readFileSync(path.join(tmpUserData, 'diag.log'), 'utf-8')
  } catch {
    /* 没有日志就不判这条 */
  }
  const answerLines = diagText.split('\n').filter((l) => l.includes('[answer]'))
  const overBudget = answerLines.filter((line) => {
    const chars = Number((line.match(/chars=(\d+)/) || [])[1] || 0)
    const max = Number((line.match(/max=(\d+)/) || [])[1] || 0)
    return max > 0 && chars > max
  })
  check(
    '每条回答都在题型字数预算内',
    answerLines.length > 0 && overBudget.length === 0,
    answerLines.length ? `${answerLines.length} 条，超标 ${overBudget.length} 条` : '没有 [answer] 日志'
  )
  say(`诊断行：\n${answerLines.map((l) => '    ' + l.replace(/^\[[^\]]*\]\s*/, '')).join('\n')}`)

  const avgLatency = latencies.length
    ? latencies.reduce((a, b) => a + b, 0) / latencies.length / 1000
    : 0
  check(
    '端到端（说完到出答案）平均 < 8s',
    avgLatency > 0 && avgLatency < 8,
    `${avgLatency.toFixed(1)}s（含 1.5s 尾部静音等待）`
  )

  // 提示板真的渲染出来了吗
  const domText = await ojs(`document.body.innerText`)
  const rendered = expected.filter((item) => {
    const head = item.text.replace(/[，。？！]/g, '').slice(0, 6)
    return domText.includes(head)
  }).length
  check('提示板上能看到每一题的题干', rendered === expected.length, `${rendered}/${expected.length}`)

  const statusErrors = JSON.parse(await ojs(`JSON.stringify(window.__status)`)).filter(
    (s) => s.state === 'error'
  )
  check('识别过程没有报错状态', statusErrors.length === 0, statusErrors.map((s) => s.message).join(' | ') || '无')

  await ojs(`window.api.asr.stop()`)
  finish()
}

function finish() {
  const report = path.join(__dirname, 'voice-interview-main-report.txt')
  const total = results.length
  const passed = results.filter((r) => r.pass).length
  lines.push('', '==================== 汇总 ====================')
  lines.push(`共 ${total} 项，通过 ${passed}，失败 ${total - passed}`)
  fs.writeFileSync(report, lines.join('\n'), 'utf-8')
  console.log(`\n共 ${total} 项，通过 ${passed}，失败 ${total - passed}`)
  console.log(`（报告已写入 _qa/e2e/voice-interview-main-report.txt）`)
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
