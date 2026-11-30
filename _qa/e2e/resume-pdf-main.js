/* eslint-disable */
/**
 * 简历 PDF 上传端到端验证（真实模型，会消耗额度）。
 *
 * 断言的是**真实 PDF 能不能一路走到分析结果**，不是 mock：
 *  1. `resume:extractPdf` 从真 PDF 抽出中文文本（printToPDF 生成，带文字层）；
 *  2. 抽出的文本直接喂给 `ai:analyzeResume`，仍出三块结构，条数在上限内；
 *  3. evidence / anchor 里有多少是真·PDF 原文（抽文字层这一步不能把句子打碎）；
 *  4. 三个边界样本（扫描件 / 损坏 / 加密）都给出明确提示，而不是拿空文本去分析。
 *
 *   IA_ALLOW_REAL_API=1 node _qa/e2e/run.cjs resume-pdf-main.js
 */
if (process.env.IA_ALLOW_REAL_API !== '1') {
  console.log('[跳过] resume-pdf-main.js 会调用真实模型并消耗 API 额度。')
  process.exit(0)
}

const path = require('path')
const fs = require('fs')
const os = require('os')
const { app, BrowserWindow } = require('electron')

const REAL_USERDATA = path.join(app.getPath('appData'), 'interview-assistant-win')
const FIXTURES = path.join(__dirname, 'fixtures')
const tmpRoot = path.join(os.tmpdir(), `ia-resume-pdf-${Date.now()}`)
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

settings.dataDir = tmpData
settings.kbRetrievalEnabled = false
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

const JD = [
  '岗位：高级前端工程师（数据可视化方向）',
  '职责：负责监控与数据看板前端开发；参与图表组件库设计与维护。',
  '要求：5 年以上前端经验，精通 TypeScript 与 React；有大规模数据可视化经验，熟悉 Canvas/WebGL；',
  '熟悉性能优化与前端监控体系；有 Node.js 服务端经验优先。'
].join('\n')

const lines = []
const say = (s) => {
  lines.push(s)
  console.log(s)
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const norm = (text) =>
  String(text || '')
    .replace(/[\s\p{P}\p{S}]/gu, '')
    .toLowerCase()

function found(needleRaw, hayRaw) {
  const needle = norm(needleRaw)
  const hay = norm(hayRaw)
  if (!needle || !hay) return false
  if (hay.includes(needle)) return true
  if (needle.length < 10) return false
  return hay.includes(needle.slice(0, 6)) && hay.includes(needle.slice(-6))
}

function base64Of(file) {
  return fs.readFileSync(path.join(FIXTURES, file)).toString('base64')
}

async function run() {
  await app.whenReady()
  await sleep(4000)
  const main = BrowserWindow.getAllWindows().find((w) =>
    w.webContents.getURL().includes('index.html')
  )
  if (!main) {
    say('主窗口未创建，无法端到端验证')
    return finish()
  }
  const js = (code) => main.webContents.executeJavaScript(code, true)

  say(`隔离目录：${tmpRoot}`)
  say(`provider=${settings.apiProvider} model=${JSON.stringify(settings.apiModels)}`)
  say('')

  /** 把 base64 塞进渲染进程 → 还原成 Uint8Array → 走真实 IPC */
  const extract = async (file) => {
    const b64 = base64Of(file)
    const raw = await js(`(async () => {
      const bin = atob(${JSON.stringify(b64)})
      const bytes = new Uint8Array(bin.length)
      for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i)
      try {
        const r = await window.api.ai.extractResumePdf({ name: ${JSON.stringify(file)}, data: bytes })
        return JSON.stringify({ ok: true, value: r })
      } catch (e) {
        return JSON.stringify({ ok: false, error: String(e && e.message ? e.message : e) })
      }
    })()`)
    return JSON.parse(raw)
  }

  // —— 用例 1：正常中文简历 PDF ——
  say('=== 用例 1：真实 PDF（带文字层）→ 抽取 → 分析 ===')
  const startedAt = Date.now()
  const extracted = await extract('resume-cn.pdf')
  if (!extracted.ok) {
    say(`✗ 抽取失败：${extracted.error}`)
    return finish()
  }
  const resume = extracted.value
  say(
    `✓ 抽取 ${Date.now() - startedAt}ms | ${resume.chars} 字 | ${resume.pages} 页` +
      ` | truncated=${resume.truncated}`
  )
  say(`前 120 字：${resume.text.slice(0, 120).replace(/\s+/g, ' ')}`)
  say(`字数是否达到分析门槛（>=150）：${resume.chars >= 150 ? '是' : '否'}`)

  const analysisStart = Date.now()
  const analyzed = await js(
    `window.api.ai.analyzeResume({
      resume: ${JSON.stringify(resume.text)},
      jd: ${JSON.stringify(JD)},
      role: '高级前端工程师'
    }).then(
      (r) => JSON.stringify({ ok: true, value: r }),
      (e) => JSON.stringify({ ok: false, error: String(e && e.message ? e.message : e) })
    )`
  )
  const analysis = JSON.parse(analyzed)
  if (!analysis.ok) {
    say(`✗ 分析失败（${Date.now() - analysisStart}ms）：${analysis.error}`)
  } else {
    const a = analysis.value
    say(
      `✓ 分析 ${Date.now() - analysisStart}ms | strengths=${a.strengths.length} gaps=${
        a.gaps.length
      } probes=${a.probes.length}`
    )
    say(`定位：${a.positioning || '（空）'}`)

    const anchors = a.probes.map((p) => p.anchor).filter(Boolean)
    const anchorHit = anchors.filter((x) => found(x, resume.text))
    say(`anchor 命中 PDF 原文：${anchorHit.length}/${anchors.length}`)
    const evidences = a.strengths.map((s) => s.evidence).filter(Boolean)
    const evidenceHit = evidences.filter((x) => found(x, resume.text))
    say(`evidence 命中 PDF 原文：${evidenceHit.length}/${evidences.length}`)

    say('')
    say('--- probes ---')
    a.probes.slice(0, 3).forEach((p, i) => {
      say(`${i + 1}. Q: ${p.question}`)
      say(`   原句：${p.anchor || '（无）'}`)
      say(`   风险：${p.risk || '（无）'}`)
    })
    say('--- gaps ---')
    a.gaps.forEach((g, i) => say(`${i + 1}. ${g.gap} → ${g.cover || '（无应对）'}`))
  }

  // —— 边界样本 ——
  say('')
  say('=== 用例 2：扫描件（无文字层）===')
  const scan = await extract('resume-scan.pdf')
  say(scan.ok ? `✗ 没有拦住，返回了 ${scan.value.chars} 字` : `✓ 已拦截：${scan.error}`)

  say('')
  say('=== 用例 3：损坏文件 ===')
  const broken = await extract('resume-broken.pdf')
  say(broken.ok ? `✗ 没有拦住，返回了 ${broken.value.chars} 字` : `✓ 已拦截：${broken.error}`)

  say('')
  say('=== 用例 4：加密 PDF ===')
  const encrypted = await extract('resume-encrypted.pdf')
  say(encrypted.ok ? `✗ 没有拦住，返回了 ${encrypted.value.chars} 字` : `✓ 已拦截：${encrypted.error}`)

  say('')
  say('=== 用例 5：非 PDF（把 txt 改名）===')
  const notPdf = await js(`(async () => {
    const bytes = new TextEncoder().encode('这是一份 Word 导出的纯文本，不是 PDF。'.repeat(20))
    try {
      const r = await window.api.ai.extractResumePdf({ name: 'fake.pdf', data: bytes })
      return JSON.stringify({ ok: true, value: r })
    } catch (e) {
      return JSON.stringify({ ok: false, error: String(e && e.message ? e.message : e) })
    }
  })()`)
  const fake = JSON.parse(notPdf)
  say(fake.ok ? `✗ 没有拦住，返回了 ${fake.value.chars} 字` : `✓ 已拦截：${fake.error}`)

  return finish()
}

function finish() {
  const out = path.join(__dirname, 'resume-pdf-report.txt')
  fs.writeFileSync(out, lines.join('\n') + '\n', 'utf-8')
  console.log(`\n报告已写入 ${out}`)
  app.exit(0)
}

run().catch((error) => {
  console.error(error)
  say(`脚本异常：${error && error.message ? error.message : error}`)
  finish()
})