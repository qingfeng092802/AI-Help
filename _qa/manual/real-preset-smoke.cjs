/* eslint-disable */
/**
 * 真实 API 冒烟：内置面经库 → 自我介绍 / 行为面注入。
 *
 * 用法（在项目根目录）：
 *   node _qa/manual/real-preset-smoke.cjs
 *
 * 数据隔离：
 *   - 只从 %APPDATA%/interview-assistant-win 复制 settings.json / secrets.json / Local State
 *     到临时 userData，供 safeStorage 解密真实 Key；
 *   - settings.dataDir 改到临时目录，绝不读写真实知识库与历史；
 *   - 报告写到 _qa/data/real-preset-smoke.json，不记录 Key、密文或原始 profile 路径。
 *
 * 会产生少量真实 API 费用：一次自我介绍 + 一次行为面回答。
 */
const fs = require('fs')
const os = require('os')
const path = require('path')
const { _electron: electron } = require('playwright')

const PROJECT_ROOT = path.resolve(__dirname, '../..')
const MAIN_ENTRY = path.join(PROJECT_ROOT, 'out', 'main', 'index.js')
const REPORT_PATH = path.join(PROJECT_ROOT, '_qa', 'data', 'real-preset-smoke.json')

const SYNTHETIC_RESUME = `张三，2026 届能源与动力工程本科。
实习：某储能公司调度算法实习，负责 15 分钟粒度充放电计划，用 MILP 把月度电费降低 12%。
项目：校园二手市集，负责摊主招募与商品预览，到场人数从 80 提升到 160。
技能：Python、SQL、Node.js；做事细心、结果导向。`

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

function copyIfExists(from, to) {
  if (fs.existsSync(from)) fs.copyFileSync(from, to)
}

function readDiagLog(userData) {
  const file = path.join(userData, 'diag.log')
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf-8') : ''
}

function countChars(text) {
  return String(text ?? '').trim().length
}

function analyzeIntro(text) {
  const beats = {
    background: /(我叫|我是|毕业于|本科|硕士|学校|专业|届)/.test(text),
    experience: /(实习|项目|经历|负责|做过)/.test(text),
    match: /(匹配|岗位|贵公司|JD|要求)/.test(text),
    personality: /(性格|特质|细心|抗压|结果导向|沟通|耐心|自驱)/.test(text)
  }
  const chars = countChars(text)
  return {
    beats,
    fourBeats: Object.values(beats).every(Boolean),
    chars,
    charsOk: chars >= 220 && chars <= 300,
    ok: Object.values(beats).every(Boolean) && chars >= 220 && chars <= 300
  }
}

function analyzeBehavioral(text) {
  const literalBecause = /因为|之所以/.test(text)
  const hamburger = {
    stance: /(我最大的缺点|我的缺点|我觉得|我认为|我会|我的看法|我不支持|我能接受)/.test(text),
    support: /(因为|之所以|原因是|其实|所以|结果|后来)/.test(text),
    but: /(但是|但|不过|当然|如果|另一方面)/.test(text)
  }
  return {
    hamburger,
    literalBecause,
    note:
      hamburger.support && !literalBecause
        ? '支撑用具体观察表达，未出现字面“因为”'
        : '',
    ok: Object.values(hamburger).every(Boolean),
    chars: countChars(text)
  }
}

async function main() {
  const appData = process.env.APPDATA
  if (!appData) throw new Error('找不到 APPDATA')
  const sourceProfile = path.join(appData, 'interview-assistant-win')
  if (!fs.existsSync(path.join(sourceProfile, 'secrets.json'))) {
    throw new Error('真实 profile 没有 secrets.json，无法调用真实 API')
  }

  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ia-real-preset-'))
  const userData = path.join(tempRoot, 'userData')
  const dataDir = path.join(tempRoot, 'data')
  fs.mkdirSync(userData, { recursive: true })
  fs.mkdirSync(dataDir, { recursive: true })

  const sourceSettings = JSON.parse(
    fs.readFileSync(path.join(sourceProfile, 'settings.json'), 'utf-8')
  )
  const settings = {
    ...sourceSettings,
    dataDir,
    screenshotShortcut: '',
    asrShortcuts: { microphone: '', system: '', mute: '' },
    hiddenFromScreenCapture: false,
    searchProvider: 'off'
  }
  fs.writeFileSync(
    path.join(userData, 'settings.json'),
    JSON.stringify(settings, null, 2),
    'utf-8'
  )
  copyIfExists(path.join(sourceProfile, 'secrets.json'), path.join(userData, 'secrets.json'))
  copyIfExists(path.join(sourceProfile, 'Local State'), path.join(userData, 'Local State'))

  const report = {
    generatedAt: new Date().toISOString(),
    provider: settings.apiProvider,
    intro: null,
    behavioral: null,
    diag: { presetTip: [] }
  }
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
    await main.waitForSelector('[data-testid="setup-preset-self-intro"]', { timeout: 30_000 })

    const connection = await main.evaluate(() => window.api.ai.testConnection())
    report.connection = connection
    if (!String(connection).includes('连接成功')) {
      throw new Error(`真实 API 连接失败: ${connection}`)
    }

    // 1) 一键生成自我介绍
    await main.locator('[data-testid="setup-role"]').fill('后端工程师')
    await main
      .locator('[data-testid="setup-jd"]')
      .fill('负责订单与交易链路，要求熟悉 Node.js / Go / MySQL / Redis，有高并发与数据分析经验。')
    await main.locator('[data-testid="setup-resume"]').fill(SYNTHETIC_RESUME)
    const introPreset = main.locator('[data-testid="setup-preset-self-intro"]')
    if ((await introPreset.getAttribute('data-active')) !== 'true') await introPreset.click()

    await main.locator('[data-testid="setup-generate-intro"]').click()
    const introResult = main.locator('[data-testid="setup-intro-result"]')
    await introResult.waitFor({ state: 'visible', timeout: 180_000 })
    const introText = await introResult.inputValue()
    report.intro = { text: introText, ...analyzeIntro(introText) }

    // 2) 行为面：直接走主进程同一条 ai:ask 链路（不经过麦克风）
    const tips = await main.evaluate(async () =>
      (await window.api.presets.list()).find((item) => item.kind === 'interview-tips')
    )
    if (!tips) throw new Error('没有加载到面试避坑内置资料')

    const session = await main.evaluate(
      async ({ tipsId }) =>
        window.api.session.create({
          title: '内置面经冒烟',
          role: '后端工程师',
          context: '目标岗位：后端工程师\n岗位描述：负责订单系统，要求有高并发经验。',
          activeKBIds: [tipsId],
          kind: 'formal'
        }),
      { tipsId: tips.id }
    )

    const question = '你最大的缺点是什么'
    const askResult = await main.evaluate(
      async ({ sessionId, text }) =>
        window.api.ai.ask({
          requestId: 'preset-smoke-behavioral',
          sessionId,
          question: text,
          saveTurn: true
        }),
      { sessionId: session.id, text: question }
    )

    const sessions = await main.evaluate(async () => window.api.session.list())
    const saved = sessions.find((item) => item.id === session.id)
    const answer = saved?.turns?.at(-1)?.answer ?? ''
    const diag = readDiagLog(userData)
    const tipLines = diag
      .split(/\r?\n/)
      .filter((line) => line.includes('[preset_tip]'))
      .slice(-5)
    report.diag.presetTip = tipLines
    report.behavioral = {
      question,
      answer,
      askResult,
      tipHit: tipLines.some((line) => line.includes('汉堡三步法')),
      ...analyzeBehavioral(answer)
    }

    fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2), 'utf-8')
    console.log(
      `[real-preset-smoke] intro: ${report.intro.chars} chars, fourBeats=${report.intro.fourBeats}`
    )
    console.log(
      `[real-preset-smoke] behavioral: ${report.behavioral.chars} chars, tipHit=${report.behavioral.tipHit}, hamburger=${report.behavioral.ok}`
    )
    console.log(`[real-preset-smoke] report: ${path.relative(PROJECT_ROOT, REPORT_PATH)}`)
  } catch (error) {
    report.error = error instanceof Error ? error.message : String(error)
    fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2), 'utf-8')
    console.error(`[real-preset-smoke] FAILED: ${report.error}`)
    process.exitCode = 1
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
      /* 临时目录被占用时留给系统清理 */
    }
  }
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
