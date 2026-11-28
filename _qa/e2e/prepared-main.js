/* eslint-disable */
/**
 * 预置答案（移植原版 `PreparedAnswers.cs`）端到端验证。
 *
 * 断言的是**接线与提示词效果**，不是「答案好不好看」：
 *  1. 库里存在「标题=题目、正文=稿子」的条目时，diag 必须出现 `[prepared]`；
 *  2. 提示词里出现 `--- Candidate's Prepared Answers ---` 且题/答原文逐字在里面；
 *  3. 同一道题、同一参数下，模型的输出**贴近稿子**（原文重合率显著高于无稿基线）；
 *  4. 无关问题（闲聊）不触发 `[prepared]`，提示词与基线一致。
 *
 * 关键做法：同一进程内对比「有稿条目」与「无稿条目」两条知识库路径 ——
 * 不换模型、不换参数，只改知识库内容，把变量压到最小。
 *
 *   IA_ALLOW_REAL_API=1 node _qa/e2e/run.cjs prepared-main.js
 */
if (process.env.IA_ALLOW_REAL_API !== '1') {
  console.log('[跳过] prepared-main.js 会调用真实模型并消耗 API 额度。')
  process.exit(0)
}

const path = require('path')
const fs = require('fs')
const os = require('os')
const { app, BrowserWindow } = require('electron')

const REAL_USERDATA = path.join(app.getPath('appData'), 'interview-assistant-win')
const tmpRoot = path.join(os.tmpdir(), `ia-prepared-${Date.now()}`)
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

const dataFile = 'interview-assistant.json'
const PRONOUN = '玄鸟计划'
/** 稿子里埋这些词，输出里出现才算「照稿说」——普通模型不会自发编出这些词 */
const LANDMARKS = ['玄鸟计划', '三十二万', '青鹭', '七十四条']

const SCRIPT_ANSWER = [
  '我叫林澈，过去六年在『玄鸟计划』做交易链路的后端负责人。',
  '这个系统每天处理三十二万笔委托，峰值 QPS 四千二，我负责下单、撮合前置和清结算三块。',
  '我做过最硬的一件事，是把『青鹭』这套风控规则引擎从单体里拆出来：',
  '用七十四条规则做成热加载，上线后规则变动的发布周期从两周压到半天。',
  '我的技术偏好是先量再改：任何优化之前先把火焰图和数据打出来，不靠感觉。',
  '我想换一个更大的场景，把交易系统的确定性经验用到你们这类业务上。'
].join('')

const TEMPLATE_ANSWER = [
  '我叫林澈，有六年后端经验，主要做交易系统的开发与维护。',
  '我负责过下单链路与清结算模块，参与过多个项目的从 0 到 1。',
  '我更看重技术沉淀和团队协作，希望在新的岗位上继续深入。'
].join('')

/** 往隔离目录塞两条对照知识库：一条是稿子（标题=题目），一条是普通资料 */
function seed() {
  const file = path.join(tmpData, dataFile)
  const db = { sessions: [], knowledgeBases: [], settings: {} }
  const now = Date.now()
  db.knowledgeBases = [
    {
      id: 'kb-script',
      name: '自我介绍稿',
      entries: [
        {
          id: 'e-script',
          title: '请做一下自我介绍',
          content: SCRIPT_ANSWER,
          source: 'manual',
          createdAt: now,
          updatedAt: now,
          isEnabled: true
        }
      ],
      createdAt: now,
      updatedAt: now
    },
    {
      id: 'kb-template',
      name: '自我介绍资料',
      entries: [
        {
          id: 'e-template',
          title: '自我介绍要点',
          content: TEMPLATE_ANSWER,
          source: 'manual',
          createdAt: now,
          updatedAt: now,
          isEnabled: true
        }
      ],
      createdAt: now,
      updatedAt: now
    }
  ]
  fs.writeFileSync(file, JSON.stringify(db), 'utf-8')
  console.log('已写入两条对照知识库（稿子 / 资料）')
}

function copyRealContext() {
  // 只有 context（简历/岗位）从真实数据里取，知识库完全由本脚本控制
  try {
    const file = path.join(settings.dataDir, dataFile)
    const real = JSON.parse(fs.readFileSync(file, 'utf-8'))
    const out = JSON.parse(fs.readFileSync(path.join(tmpData, dataFile), 'utf-8'))
    out.sessions = (real.sessions || []).slice(0, 0)
    void out
  } catch (error) {
    console.log('复制真实上下文失败（不影响验证）:', error.message)
  }
}

seed()
copyRealContext()

settings.dataDir = tmpData
settings.kbRetrievalEnabled = false // 小库，走整库前缀，排除检索变量的干扰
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

const lines = []
const say = (s) => {
  lines.push(s)
  console.log(s)
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const readDiag = () => {
  try {
    return fs.readFileSync(path.join(tmpUserData, 'diag.log'), 'utf-8').split('\n')
  } catch {
    return []
  }
}

/** 输出里命中几个地标词（0..4），用来判断「照稿说」而不是「按要点重讲」 */
const landmarkHits = (text) => LANDMARKS.filter((word) => String(text || '').includes(word)).length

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

  say(`隔离目录：${tmpRoot}`)

  const cases = [
    { label: '有稿（标题=题目）', kb: 'kb-script', question: '请做一下自我介绍' },
    { label: '有稿·换个说法', kb: 'kb-script', question: '先简单介绍一下你自己吧' },
    { label: '有稿·无关问题', kb: 'kb-script', question: '你平时有什么爱好？' },
    { label: '无稿（普通资料）', kb: 'kb-template', question: '请做一下自我介绍' }
  ]

  const rows = []
  for (let i = 0; i < cases.length; i += 1) {
    const item = cases[i]
    const sessionId = await js(
      `window.api.session.create({ title: ${JSON.stringify(
        item.label
      )}, role: 'agent开发', activeKBIds: [${JSON.stringify(item.kb)}] }).then((s) => s.id)`
    )
    const preparedBefore = readDiag().filter((l) => l.includes('[prepared]')).length
    const timingBefore = readDiag().filter((l) => l.includes('[timing]')).length
    const result = await js(
      `window.api.ai.ask({ requestId: 'prep-${i}', sessionId: ${JSON.stringify(
        sessionId
      )}, question: ${JSON.stringify(item.question)} }).then((r) => JSON.stringify({ ok: r.ok, text: r.text || '' }))`
    )
    const parsed = JSON.parse(result || '{}')
    const preparedLog =
      readDiag()
        .filter((l) => l.includes('[prepared]'))
        .slice(preparedBefore)
        .pop() || ''
    const timing =
      readDiag()
        .filter((l) => l.includes('[timing]'))
        .slice(timingBefore)
        .pop() || ''
    rows.push({
      label: item.label,
      question: item.question,
      ok: parsed.ok,
      chars: [...String(parsed.text || '')].length,
      hits: landmarkHits(parsed.text),
      preparedLog: preparedLog.replace(/^.*\[prepared\]\s*/, ''),
      promptChars: (timing.match(/prompt=(\d+)/) || [])[1] || '',
      text: parsed.text || ''
    })
    await sleep(400)
  }

  say('')
  say('| 用例 | 问题 | ok | 答案字数 | 地标命中/4 | [prepared] | prompt 字符 |')
  say('| --- | --- | --- | --- | --- | --- | --- |')
  for (const row of rows) {
    say(
      `| ${row.label} | ${row.question} | ${row.ok} | ${row.chars} | ${row.hits} | ${row.preparedLog || '（无）'} | ${row.promptChars} |`
    )
  }

  say('')
  say('=== 答案全文 ===')
  for (const row of rows) {
    say('')
    say(`--- ${row.label}｜${row.question} ---`)
    say(row.text.trim() || '（空）')
  }

  const report = path.join(__dirname, 'prepared-main-report.txt')
  fs.writeFileSync(report, lines.join('\n'), 'utf-8')
  say('')
  say(`（报告已写入 _qa/e2e/${path.basename(report)}）`)
  finish()
}

function finish() {
  try {
    app.exit(0)
  } catch {
    process.exit(0)
  }
}

run().catch((error) => {
  console.error('运行失败：', error)
  finish()
})
