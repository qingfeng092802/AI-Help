/* eslint-disable */
/**
 * 简历分析端到端验证（真实模型，会消耗额度）。
 *
 * 断言的是**接线与可用性**，不是「分析得好不好看」：
 *  1. `window.api.ai.analyzeResume` 通道真的连着 handler，返回四段结构；
 *  2. 各段条数落在常量上限内（模型常常超发，parse 负责截断）；
 *  3. probe.anchor 与 strength.evidence 里有多少是真·简历原句（防幻觉的核心）；
 *  4. 简历太短时抛可读错误，而不是拿几行字硬分析。
 *
 * 关键：走真实 userData 的 provider / model / secrets，但数据目录隔离，
 * 不会往用户真实知识库里写任何东西（这个功能本来也不写库）。
 *
 *   IA_ALLOW_REAL_API=1 node _qa/e2e/run.cjs resume-analysis-main.js
 */
if (process.env.IA_ALLOW_REAL_API !== '1') {
  console.log('[跳过] resume-analysis-main.js 会调用真实模型并消耗 API 额度。')
  process.exit(0)
}

const path = require('path')
const fs = require('fs')
const os = require('os')
const { app, BrowserWindow } = require('electron')

const REAL_USERDATA = path.join(app.getPath('appData'), 'interview-assistant-win')
const tmpRoot = path.join(os.tmpdir(), `ia-resume-${Date.now()}`)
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

const RESUME = [
  '陈延 | 前端开发工程师',
  '教育：2019–2023 某大学 软件工程 本科。',
  '技能：TypeScript、React 18、Vue3、Vite、Webpack、Node.js（Express）、Canvas；了解 WebGL 基础。',
  '工作经历',
  '2023.07–2025.02 星野科技 前端开发（电商中台）',
  '- 负责商家后台的订单列表与批量操作模块，日活商家 1.2 万。',
  '- 把订单列表首屏从 3.4s 压到 1.2s：虚拟滚动 + 接口分页缓存 + 图片懒加载。',
  '- 参与权限系统重构，把 12 个页面的手写权限判断收敛成一个 usePermission hook。',
  '2025.03–至今 澜图数据 前端开发（监控平台）',
  '- 主导图表组件库重写，从 ECharts 封装改为自研 Canvas 渲染，包体积 480KB 降到 96KB。',
  '- 搭建前端埋点与错误上报，线上 JS 错误率从 0.8% 降到 0.2%。',
  '- 用 Vite 替换 Webpack，本地冷启动 38s 降到 4s。',
  '项目',
  '- 开源一个轻量表格虚拟滚动组件（约 300 star），支持不定高行与列冻结。',
  '- 写过一篇《Canvas 图表性能优化》内部技术分享。'
].join('\n')

const JD = [
  '岗位：高级前端工程师（数据可视化方向）',
  '职责：',
  '1. 负责监控与数据看板前端开发，保证大数据量下的渲染性能。',
  '2. 参与图表与可视化组件库设计与维护。',
  '3. 与后端协作设计接口，推动前端工程化。',
  '要求：',
  '1. 5 年以上前端经验，精通 TypeScript 与 React。',
  '2. 有大规模数据可视化经验，熟悉 Canvas/WebGL 或至少一种图表库底层。',
  '3. 熟悉性能优化与前端监控体系。',
  '4. 有 Node.js 服务端开发经验优先。'
].join('\n')

const SHORT_RESUME = '我会前端，做过 Vue。'

const LIMITS = { strengths: 5, gaps: 4, probes: 8 }

/** 与 src/shared/resumeAnalysis.ts 的 normalizeForMatch 同口径 */
const norm = (text) =>
  String(text || '')
    .replace(/[\s\p{P}\p{S}]/gu, '')
    .toLowerCase()

/** 整串命中，或（长度≥10 时）头 6 字与尾 6 字各自命中 */
function found(needleRaw, hayRaw) {
  const needle = norm(needleRaw)
  const hay = norm(hayRaw)
  if (!needle || !hay) return false
  if (hay.includes(needle)) return true
  if (needle.length < 10) return false
  return hay.includes(needle.slice(0, 6)) && hay.includes(needle.slice(-6))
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

const lines = []
const say = (s) => {
  lines.push(s)
  console.log(s)
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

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

  const call = (payload) =>
    js(
      `window.api.ai.analyzeResume(${JSON.stringify(payload)}).then(
        (r) => JSON.stringify({ ok: true, value: r }),
        (e) => JSON.stringify({ ok: false, error: String(e && e.message ? e.message : e) })
      )`
    ).then((raw) => JSON.parse(raw))

  // —— 用例 1：完整简历 + JD ——
  say('=== 用例 1：完整简历 + JD ===')
  const startedAt = Date.now()
  const first = await call({ resume: RESUME, jd: JD, role: '高级前端工程师' })
  const elapsed = Date.now() - startedAt
  if (!first.ok) {
    say(`✗ 调用失败（${elapsed}ms）：${first.error}`)
  } else {
    const a = first.value
    say(`✓ ${elapsed}ms | strengths=${a.strengths.length} gaps=${a.gaps.length} probes=${a.probes.length}`)
    say(`定位：${a.positioning || '（空）'}`)
    const over = []
    if (a.strengths.length > LIMITS.strengths) over.push(`strengths>${LIMITS.strengths}`)
    if (a.gaps.length > LIMITS.gaps) over.push(`gaps>${LIMITS.gaps}`)
    if (a.probes.length > LIMITS.probes) over.push(`probes>${LIMITS.probes}`)
    say(over.length ? `✗ 条数超上限：${over.join('、')}` : '✓ 条数都在上限内')

    const anchors = a.probes.map((p) => p.anchor).filter(Boolean)
    const anchorHit = anchors.filter((x) => found(x, RESUME))
    say(
      `anchor 命中简历原文：${anchorHit.length}/${anchors.length}` +
        (anchors.length && anchorHit.length < anchors.length
          ? `（未命中：${anchors.filter((x) => !found(x, RESUME)).join(' | ')}）`
          : '')
    )

    const evidences = a.strengths.map((s) => s.evidence).filter(Boolean)
    const evidenceHit = evidences.filter((x) => found(x, RESUME))
    say(
      `evidence 命中简历原文：${evidenceHit.length}/${evidences.length}` +
        (evidences.length && evidenceHit.length < evidences.length
          ? `（未命中：${evidences.filter((x) => !found(x, RESUME)).join(' | ')}）`
          : '')
    )

    say('')
    say('--- probes（按危险度）---')
    a.probes.forEach((p, i) => {
      say(`${i + 1}. Q: ${p.question}`)
      say(`   原句：${p.anchor || '（无）'}`)
      say(`   风险：${p.risk || '（无）'}`)
    })
    say('--- gaps ---')
    a.gaps.forEach((g, i) => say(`${i + 1}. ${g.gap} → ${g.cover || '（无应对）'}`))
    say('--- strengths ---')
    a.strengths.forEach((s, i) => say(`${i + 1}. ${s.point} ｜ 依据：${s.evidence || '（无）'}`))
  }

  // —— 用例 2：简历太短 ——
  say('')
  say('=== 用例 2：简历太短应被挡住 ===')
  const short = await call({ resume: SHORT_RESUME, jd: JD, role: '高级前端工程师' })
  if (short.ok) {
    say('✗ 短简历没有被挡住，仍返回了分析')
  } else {
    say(`✓ 已拦截：${short.error}`)
  }

  // —— 用例 3：只给简历、不给 JD ——
  say('')
  say('=== 用例 3：无 JD（只按简历分析）===')
  const noJd = await call({ resume: RESUME, jd: '', role: '' })
  if (!noJd.ok) {
    say(`✗ 调用失败：${noJd.error}`)
  } else {
    const a = noJd.value
    say(
      `✓ strengths=${a.strengths.length} gaps=${a.gaps.length} probes=${a.probes.length}` +
        ` ｜ 无 JD 时 gaps 为空是合理结果：${a.gaps.length === 0 ? '是' : '否（仍给了缺口）'}`
    )
  }

  return finish()
}

function finish() {
  const out = path.join(__dirname, 'resume-analysis-report.txt')
  fs.writeFileSync(out, lines.join('\n') + '\n', 'utf-8')
  console.log(`\n报告已写入 ${out}`)
  app.exit(0)
}

run().catch((error) => {
  console.error(error)
  say(`脚本异常：${error && error.message ? error.message : error}`)
  finish()
})