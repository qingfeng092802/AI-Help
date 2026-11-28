/* eslint-disable */
/**
 * 只补 Q4 的评分：复用已保存的答案，重建临时会话后调一次 mock:evaluate。
 * 不重新生成答案，不改真实数据。
 */
const fs = require('fs')
const os = require('os')
const path = require('path')
const { _electron: electron } = require('playwright')

const PROJECT_ROOT = path.resolve(__dirname, '../..')
const MAIN_ENTRY = path.join(PROJECT_ROOT, 'out', 'main', 'index.js')
const REPORT = path.join(PROJECT_ROOT, '_qa', 'data', 'real-resume-23q.json')
const RESUME = path.join(PROJECT_ROOT, '.tmp-ui-audit', 'resume_fitz.txt')

function cleanEnv() {
  const env = {}
  for (const [key, value] of Object.entries(process.env)) {
    if (key.startsWith('WORKBUDDY_') || key.startsWith('CODEBUDDY_')) continue
    if (key === 'ELECTRON_RUN_AS_NODE' || key === 'NODE_OPTIONS') continue
    if (value === undefined) continue
    env[key] = value
  }
  return env
}

function copyIfExists(from, to) {
  if (fs.existsSync(from)) fs.copyFileSync(from, to)
}

async function waitForMainPage(app) {
  const deadline = Date.now() + 60_000
  while (Date.now() < deadline) {
    for (const page of app.windows()) {
      if (page.url().includes('index.html')) return page
    }
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
  throw new Error('主窗口未出现')
}

function recomputeSummary(items) {
  const scored = items.filter((item) => item.evaluation && typeof item.evaluation.score === 'number')
  const avg = (values) =>
    values.length === 0 ? null : Math.round((values.reduce((a, b) => a + b, 0) / values.length) * 10) / 10
  return {
    total: items.length,
    scored: scored.length,
    avgScore: avg(scored.map((item) => Number(item.evaluation.score ?? 0))),
    avgDimensions: {
      content: avg(scored.map((item) => Number(item.evaluation.dimensions?.content ?? 0))),
      structure: avg(scored.map((item) => Number(item.evaluation.dimensions?.structure ?? 0))),
      specificity: avg(scored.map((item) => Number(item.evaluation.dimensions?.specificity ?? 0))),
      fit: avg(scored.map((item) => Number(item.evaluation.dimensions?.fit ?? 0)))
    },
    avgAnswerChars:
      items.length === 0
        ? null
        : Math.round(items.reduce((sum, item) => sum + item.answerChars, 0) / items.length)
  }
}

async function main() {
  const report = JSON.parse(fs.readFileSync(REPORT, 'utf-8'))
  const item = report.items.find((entry) => entry.id === 4)
  if (!item || !item.answer) throw new Error('报告里没有 Q4 答案')

  const rawResume = fs.readFileSync(RESUME, 'utf-8')
  const phone = rawResume.match(/1[3-9]\d{9}/)?.[0] ?? ''
  const email = rawResume.match(/[\w.+-]+@[\w.-]+\.\w+/)?.[0] ?? ''
  const resume = rawResume
    .replace(/^===== PAGE \d+ =====$/gm, '')
    .replaceAll(phone || '\u0000', '[手机已脱敏]')
    .replaceAll(email || '\u0000', '[邮箱已脱敏]')
    .trim()
  const context = [`目标岗位：${report.role}`, `岗位描述：${report.jd}`, '候选人简历：', resume].join('\n\n')

  const appData = process.env.APPDATA
  const sourceProfile = path.join(appData, 'interview-assistant-win')
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ia-rescore-'))
  const userData = path.join(tempRoot, 'userData')
  const dataDir = path.join(tempRoot, 'data')
  fs.mkdirSync(userData, { recursive: true })
  fs.mkdirSync(dataDir, { recursive: true })
  const sourceSettings = JSON.parse(fs.readFileSync(path.join(sourceProfile, 'settings.json'), 'utf-8'))
  fs.writeFileSync(
    path.join(userData, 'settings.json'),
    JSON.stringify(
      {
        ...sourceSettings,
        dataDir,
        screenshotShortcut: '',
        asrShortcuts: { microphone: '', system: '', mute: '' },
        hiddenFromScreenCapture: false,
        searchProvider: 'off'
      },
      null,
      2
    ),
    'utf-8'
  )
  copyIfExists(path.join(sourceProfile, 'secrets.json'), path.join(userData, 'secrets.json'))
  copyIfExists(path.join(sourceProfile, 'Local State'), path.join(userData, 'Local State'))

  let app = null
  try {
    app = await electron.launch({
      executablePath: String(require('electron')).trim(),
      args: [MAIN_ENTRY, `--user-data-dir=${userData}`],
      cwd: PROJECT_ROOT,
      env: cleanEnv(),
      timeout: 60_000
    })
    const main = await waitForMainPage(app)
    main.setDefaultTimeout(180_000)
    await main.waitForSelector('[data-testid="nav-setup"]', { timeout: 60_000 })

    const session = await main.evaluate(
      async ({ role, contextText }) =>
        window.api.session.create({ title: 'Q4 rescore', role, context: contextText, activeKBIds: [], kind: 'formal' }),
      { role: report.role, contextText: context }
    )
    const turn = await main.evaluate(
      async ({ sessionId, question, answer }) =>
        window.api.session.addTurn(sessionId, { question, answer }),
      { sessionId: session.id, question: item.question, answer: item.answer }
    )

    let evaluation = null
    let error = ''
    for (let attempt = 1; attempt <= 2 && !evaluation; attempt += 1) {
      try {
        const result = await main.evaluate(
          async ({ sessionId, turnId, answer }) =>
            window.api.mock.evaluate({ sessionId, turnId, answer }),
          { sessionId: session.id, turnId: turn.id, answer: item.answer }
        )
        if (result?.ok && result.evaluation) {
          evaluation = {
            score: Number(result.evaluation.score ?? 0),
            dimensions: result.evaluation.dimensions,
            feedback: String(result.evaluation.feedback ?? ''),
            suggestedAnswer: String(result.evaluation.suggestedAnswer ?? '')
          }
        } else {
          error = String(result?.error ?? '评分未返回')
        }
      } catch (e) {
        error = e instanceof Error ? e.message : String(e)
      }
    }

    if (!evaluation) {
      console.log('[rescore-q4] failed:', error)
      process.exitCode = 1
      return
    }

    item.evaluation = evaluation
    item.evalError = ''
    item.turnId = turn.id
    item.rescored = true
    report.items = report.items.map((entry) => (entry.id === 4 ? item : entry))
    report.summary = recomputeSummary(report.items)
    fs.writeFileSync(REPORT, JSON.stringify(report, null, 2), 'utf-8')
    console.log(
      `[rescore-q4] score=${evaluation.score} dims=${JSON.stringify(evaluation.dimensions)}`
    )
    console.log(`[rescore-q4] summary scored=${report.summary.scored} avg=${report.summary.avgScore}`)
  } finally {
    if (app) {
      try {
        await app.close()
      } catch {
        /* ignore */
      }
    }
    try {
      fs.rmSync(tempRoot, { recursive: true, force: true })
    } catch {
      /* ignore */
    }
  }
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
