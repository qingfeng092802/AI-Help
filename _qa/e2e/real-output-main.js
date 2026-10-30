/* eslint-disable */
/**
 * 真机验证：用应用自己保存的凭证，实际调用模型，看「回答是否口语化」。
 *
 * 关键点：
 *  - **不读取明文 key**。复制 userData 里的 settings.json / secrets.json 到临时目录，
 *    由应用自己通过 safeStorage(DPAPI) 解密，我们只看输出。
 *  - dataDir 改成临时目录，绝不碰用户真实数据。
 *  - 只花几个请求的 token。
 */
/* ------------------------------------------------------------------ *
 * 真实 API 闸门
 *
 * 本脚本会**用你自己的密钥调用真实模型并消耗额度**。默认不跑，
 * 必须显式放行：
 *
 *   IA_ALLOW_REAL_API=1 node _qa/e2e/run.cjs real-output-main.js
 *
 * 这样「顺手把 _qa/e2e 全跑一遍」不会悄悄烧掉额度。
 * ------------------------------------------------------------------ */
if (process.env.IA_ALLOW_REAL_API !== '1') {
  console.log('[跳过] real-output-main.js 会调用真实模型并消耗 API 额度。')
  console.log('       确认要跑：IA_ALLOW_REAL_API=1 node _qa/e2e/run.cjs real-output-main.js')
  process.exit(0)
}

const path = require('path')
const fs = require('fs')
const os = require('os')
const { app, BrowserWindow } = require('electron')

const REAL_USERDATA = path.join(app.getPath('appData'), 'interview-assistant-win')
const tmpRoot = path.join(os.tmpdir(), `ia-real-${Date.now()}`)
const tmpUserData = path.join(tmpRoot, 'userData')
const tmpData = path.join(tmpRoot, 'data')
fs.mkdirSync(tmpUserData, { recursive: true })
fs.mkdirSync(tmpData, { recursive: true })

// 复制凭证与设置（不打印内容），并把 dataDir 改到临时目录
let settings = {}
try {
  settings = JSON.parse(fs.readFileSync(path.join(REAL_USERDATA, 'settings.json'), 'utf-8'))
} catch (error) {
  console.log('读不到用户设置，改为只用默认值:', error.message)
}
settings.dataDir = tmpData
fs.writeFileSync(path.join(tmpUserData, 'settings.json'), JSON.stringify(settings, null, 2), 'utf-8')
// 必须连 Local State 一起复制：Windows 上 safeStorage 的主密钥存在那里，
// 只复制 secrets.json 会导致 decryptString 失败（OSCrypt 主密钥对不上）。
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

const QUESTIONS = [
  // 覆盖六种题型：intro / project / technical×2 / fact / general
  // 开场第一题曾被杀成 57 字空话，这条必须留着当回归
  '请介绍一下你自己。',
  // 项目介绍是唯一的长答题型（1000 字），单独占一条
  '详细讲讲你做的储能调度项目。',
  '你这个调度算法是怎么设计的？',
  '怎么查找日志里的报错？',
  '你今年是应届是吧？',
  // general 两条：2026-10-25 把 general 从 140 提到 200 之后，要有两个样本才看得出
  // 「是模型本来就写不到 140」还是「被上限压住了」。爱好题偏生活化，加班题偏态度，
  // 两类都短的话说明不是预算的问题。
  '你平时有什么爱好？',
  '你对加班怎么看？'
]

const lines = []
const say = (s) => { lines.push(s); console.log(s) }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** 判断这段输出像不像"能直接念的话" */
function analyse(text) {
  const t = text || ''
  const bullets = (t.match(/^\s*([-*•]|\d+[.、])\s+/gm) || []).length
  const mdHead = (t.match(/^\s*#{1,6}\s+/gm) || []).length
  const fence = (t.match(/```/g) || []).length
  const formal = ['首先', '其次', '综上所述', '旨在', '值得注意的是', '综上']
    .filter((w) => t.includes(w))
  const bold = (t.match(/\*\*/g) || []).length
  const longest = Math.max(0, ...t.split(/[。！？\n]/).map((s) => s.length))
  // 计字口径必须和主进程的预算一致（去空白），否则会看到「125 字却没被截断」的假象
  const len = Array.from(t.replace(/\s/g, '')).length
  return { len, bullets, mdHead, fence, formal, bold, longest }
}

/**
 * 读主进程写下的最后一行 `[answer]` 诊断。
 *
 * 题型判定和预算都在主进程里，脚本这边看不到；靠这行把 `type=` / `max=`
 * 带出来，报告才能自己判断「是否达标」，而不是靠人肉对预算表。
 */
function lastAnswerDiag() {
  try {
    const log = fs.readFileSync(path.join(tmpUserData, 'diag.log'), 'utf-8')
    const hit = log.split('\n').filter((line) => line.includes('[answer]')).pop() || ''
    const field = (key) => (hit.match(new RegExp(`${key}=([^\\s]+)`)) || [])[1] || ''
    return { type: field('type'), max: field('max'), trimmed: field('trimmed') }
  } catch {
    return { type: '', max: '', trimmed: '' }
  }
}

async function run() {
  await app.whenReady()
  await sleep(4000)
  const main = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('index.html'))
  if (!main) { say('主窗口未创建'); finish(); return }
  const js = (code) => main.webContents.executeJavaScript(code, true)

  const provider = await js(`window.api.settings.get().then((s) => s.apiProvider)`)
  say(`当前 provider: ${provider}`)
  const masked = await js(`window.api.settings.get().then((s) => JSON.stringify(s.apiKeyMasked))`)
  say(`掩码状态: ${masked}`)

  const session = JSON.parse(
    await js(
      `window.api.session.create({ title: '口语化验证', role: '仿真与 AI 应用助理工程师', context: ${JSON.stringify(JD)} })
         .then((s) => JSON.stringify({ id: s.id }))`
    )
  )
  const sessionId = session.id
  const tally = { over: 0, trimmed: 0, formatBad: 0 }

  for (let i = 0; i < QUESTIONS.length; i += 1) {
    const q = QUESTIONS[i]
    say(`\n──────────────── 问题 ${i + 1}：${q} ────────────────`)
    const t0 = Date.now()
    let result
    try {
      result = JSON.parse(
        await js(
          `window.api.ai.ask({ requestId: 'real-${i}', sessionId: ${JSON.stringify(sessionId)}, question: ${JSON.stringify(q)} })
             .then((r) => JSON.stringify({ ok: r.ok, text: r.text ?? '', error: r.error ?? null }))`
        )
      )
    } catch (error) {
      say(`调用异常: ${error.message.split('\n')[0]}`)
      continue
    }
    const cost = Date.now() - t0
    if (!result.ok) {
      say(`FAILED: ${result.error}`)
      continue
    }
    const a = analyse(result.text)
    const diag = lastAnswerDiag()
    const over = diag.max && diag.max !== 'none' && a.len > Number(diag.max)
    if (over) tally.over += 1
    if (diag.trimmed === 'yes') tally.trimmed += 1
    if (a.bullets || a.mdHead || a.fence || a.bold || a.formal.length) tally.formatBad += 1
    say(
      `耗时 ${cost}ms ｜ ${a.len} 字 ｜ 题型=${diag.type || '?'} 预算=${diag.max || '?'}` +
        ` ｜ ${over ? '超标' : '达标'}${diag.trimmed === 'yes' ? '（已按句截断）' : ''}`
    )
    say(`格式体检：分点=${a.bullets} 标题=${a.mdHead} 代码块标记=${a.fence} 加粗=${a.bold} 公文词=${a.formal.length ? a.formal.join('/') : '无'} 最长句=${a.longest}字`)
    say('--- 模型原文 ---')
    say(result.text.trim())
  }

  say(
    `\n════ 汇总：${QUESTIONS.length} 条 ｜ 字数超标 ${tally.over} ｜ 靠硬截断兜底 ${tally.trimmed} ｜ 格式不合规 ${tally.formatBad} ════`
  )

  finish()
}

function finish() {
  fs.writeFileSync(path.join(__dirname, 'real-output-report.txt'), lines.join('\n'), 'utf-8')
  say('\n（报告已写入 _qa/e2e/real-output-report.txt）')
  try { app.exit(0) } catch { process.exit(0) }
}

process.on('uncaughtException', (e) => say('主进程异常: ' + (e && e.stack ? e.stack : String(e))))
process.on('unhandledRejection', (e) => say('未处理拒绝: ' + (e && e.stack ? e.stack : String(e))))

run().catch((e) => { say('脚本异常: ' + (e && e.stack ? e.stack : String(e))); finish() })
