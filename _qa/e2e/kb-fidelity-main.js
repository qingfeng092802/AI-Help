/* eslint-disable */
/**
 * 对照实验：为什么「AI 回答」和「资料库里存的答案」不一样。
 *
 * 用同一个问题、同一份资料库，跑两次：
 *   A. 会话没勾选知识库（activeKBIds = []）—— 新用户默认就是这个状态
 *   B. 会话勾选了知识库
 *
 * 目的不是「验证模型好不好」，而是把两件事分开：
 *   1. 没勾选 → 知识库**一个字都没进 prompt**，模型只能自己编；
 *   2. 勾选了 → 进了 prompt，但受题型字数上限和「别照搬」的措辞影响，会被压成摘要。
 *
 * 两个场景，对应 2026-10-20 用户的两条反馈：
 *   S1「const 关键字的作用」—— 标题比问题长，靠正向匹配命中；
 *      资料库 272 字，AI 只答 124 字（用户第一次反馈）。
 *   S2「介绍一下你自己」—— 标题「自我介绍」比问题短，靠反向匹配命中；
 *      资料库 510 字，AI 只答 340 字（用户第二次反馈「还不是很多」）。
 *
 * 会调用真实模型并消耗额度，默认不跑：
 *   IA_ALLOW_REAL_API=1 node _qa/e2e/run.cjs kb-fidelity-main.js
 */
if (process.env.IA_ALLOW_REAL_API !== '1') {
  console.log('[跳过] kb-fidelity-main.js 会调用真实模型并消耗 API 额度。')
  console.log('       确认要跑：IA_ALLOW_REAL_API=1 node _qa/e2e/run.cjs kb-fidelity-main.js')
  process.exit(0)
}

const path = require('path')
const fs = require('fs')
const os = require('os')
const { app, BrowserWindow } = require('electron')

const REAL_USERDATA = path.join(app.getPath('appData'), 'interview-assistant-win')
const tmpRoot = path.join(os.tmpdir(), `ia-kb-${Date.now()}`)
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

const CONTEXT = '候选人：26 届本科，嵌入式方向，做过 IAP 升级与 Bootloader 相关的工作。'

/** 场景 1：用户截图里那条 const 资料（约 270 字，1)2)3) 三个分点） */
const S1_CONTENT = `1）修饰普通变量：防止意外修改
const 意味着只读，用来修饰常变量。如果一个变量（局部变量或全局变量）被 const 修饰，那么它的值就不能再被改变。

2）修饰全局变量
全局变量的作用域是整个工程，我们应该尽量避免使用全局变量，因为一旦有一个函数改变了全局变量的值，它也会影响到其他引用这个变量的函数，导致出了 bug 后很难发现。如果一定要用全局变量，我们应该尽量使用 const 进行修饰，以防止不必要的人为修改，使用的方法与局部变量是相同的。

3）增强程序的健壮性
在函数内部，我们通常不希望修改传入的指针所指向的数据。使用 const 可以起到「契约」的作用。`

/**
 * 场景 2：用户截图里那条「自我介绍」资料（约 510 字）。
 * 里面的芯片型号、竞赛名、项目名都是模型不可能自己编出来的，
 * 拿它们当「有没有真用资料库」的判据。
 */
const S2_CONTENT = `您好，我是陈延，26 届能源与动力工程专业本科，可立即到岗，能实习六个月以上。

我本科阶段主要做的是储能系统的控制与调度，具体分两块。

第一块是储能 EMS 的调度策略。我负责用 MILP 建模一个日前的充放电计划，目标函数是峰谷套利收益减去电池衰减成本，约束里写了 SOC 上下限、充放电功率上限和循环次数。真正难的地方是求解时间，一开始单次求解要四十多秒，赶不上十五分钟的滚动更新窗口。我最后把连续变量做了分段线性化，又按典型日做了场景剪枝，把求解压到六秒以内。

第二块是设备侧的数据采集。我在 STM32F407 上用 FreeRTOS 做了 Modbus RTU 的主站，四路串口轮询二十多个从站，采样周期一秒。中间踩过一个坑：串口中断里直接做协议解析，导致高优先级任务被拖住，后来改成中断只往队列里塞字节、由任务做组包，抖动从八十毫秒降到五毫秒以内。

竞赛方面，我拿过全国大学生电子设计竞赛省一等奖，做的是基于 IAP 的远程升级方案，负责 Bootloader 和校验部分。还拿过数学建模省二等奖。

我的短板是没做过大规模量产项目，对 EMC 和可靠性设计的经验还比较浅，这块我正在补。

求职方向上我想做嵌入式软件或者储能控制，能接受出差和现场调试。`

const SCENARIOS = [
  {
    key: 'S1',
    name: 'const 关键字（正向匹配）',
    title: '1. const 关键字的作用',
    content: S1_CONTENT,
    question: 'const 关键字的作用。',
    kbOnlyWords: ['全局变量', '健壮', '契约', '作用域'],
    expectType: 'technical'
  },
  {
    key: 'S2',
    name: '自我介绍（反向匹配）',
    title: '自我介绍',
    content: S2_CONTENT,
    question: '介绍一下你自己',
    kbOnlyWords: ['MILP', 'STM32F407', '电子设计竞赛', '储能', '数学建模'],
    expectType: 'intro'
  }
]

const lines = []
const say = (s) => { lines.push(s); console.log(s) }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function readDiag() {
  try {
    const log = fs.readFileSync(path.join(tmpUserData, 'diag.log'), 'utf-8')
    const rows = log.split('\n')
    const answer = rows.filter((line) => line.includes('[answer]')).pop() || ''
    const kb = rows.filter((line) => line.includes('[kb_match]')).pop() || ''
    const field = (src, key) => (src.match(new RegExp(`${key}=([^\\s]+)`)) || [])[1] || ''
    return {
      type: field(answer, 'type'),
      max: field(answer, 'max'),
      trimmed: field(answer, 'trimmed'),
      kbLine: kb.trim()
    }
  } catch {
    return { type: '', max: '', trimmed: '', kbLine: '' }
  }
}

const countChars = (t) => Array.from(String(t || '').replace(/\s/g, '')).length

async function run() {
  await app.whenReady()
  await sleep(4000)
  const main = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('index.html'))
  if (!main) { say('主窗口未创建'); finish(); return }
  const js = (code) => main.webContents.executeJavaScript(code, true)

  const provider = await js(`window.api.settings.get().then((s) => s.apiProvider)`)
  say(`当前 provider: ${provider}`)

  const summary = []

  for (const sc of SCENARIOS) {
    say(`\n\n████████████████ ${sc.key} · ${sc.name} ████████████████`)

    // 每个场景一个独立知识库，避免两个条目的标题互相干扰
    const kb = JSON.parse(
      await js(
        `window.api.kb.create(${JSON.stringify(`${sc.key} 资料库`)}, 'e2e')
           .then((k) => JSON.stringify({ id: k.id, name: k.name }))`
      )
    )
    await js(
      `window.api.kb.addEntry(${JSON.stringify(kb.id)}, { title: ${JSON.stringify(sc.title)}, content: ${JSON.stringify(sc.content)} })
         .then(() => 'ok')`
    )
    say(`已建知识库「${kb.name}」，条目「${sc.title}」${countChars(sc.content)} 字`)
    say(`问题：「${sc.question}」`)

    const cases = [
      { label: 'A. 没勾选知识库（新用户默认状态）', activeKBIds: [] },
      { label: 'B. 勾选了知识库', activeKBIds: [kb.id] }
    ]

    const results = []
    for (const c of cases) {
      const session = JSON.parse(
        await js(
          `window.api.session.create({
              title: ${JSON.stringify(`${sc.key} ${c.label}`)},
              role: '嵌入式软件工程师',
              context: ${JSON.stringify(CONTEXT)},
              activeKBIds: ${JSON.stringify(c.activeKBIds)}
            }).then((s) => JSON.stringify({ id: s.id }))`
        )
      )
      say(`\n──────────────── ${c.label} ────────────────`)
      const t0 = Date.now()
      let result
      try {
        result = JSON.parse(
          await js(
            `window.api.ai.ask({ requestId: 'kb-${Date.now()}', sessionId: ${JSON.stringify(session.id)}, question: ${JSON.stringify(sc.question)} })
               .then((r) => JSON.stringify({ ok: r.ok, text: r.text ?? '', error: r.error ?? null }))`
          )
        )
      } catch (error) {
        say(`调用异常: ${error.message.split('\n')[0]}`)
        continue
      }
      const cost = Date.now() - t0
      if (!result.ok) { say(`FAILED: ${result.error}`); continue }
      const diag = readDiag()
      const text = result.text.trim()
      const hits = sc.kbOnlyWords.filter((w) => text.includes(w))
      results.push({ label: c.label, text, len: countChars(text), diag, hits })
      say(
        `耗时 ${cost}ms ｜ ${countChars(text)} 字 ｜ 题型=${diag.type || '?'} 预算=${diag.max || '?'}` +
          `${diag.trimmed === 'yes' ? '（已截断）' : ''}`
      )
      say(`kb_match 日志：${diag.kbLine || '（无）'}`)
      say(`命中资料库独有词：${hits.length ? hits.join('、') : '（一个都没有）'}  ${hits.length}/${sc.kbOnlyWords.length}`)
      say('--- 模型原文 ---')
      say(text)
    }

    summary.push({ sc, results })
  }

  say('\n\n════════════════════ 结论 ════════════════════')
  for (const { sc, results } of summary) {
    const total = countChars(sc.content)
    say(`\n【${sc.key}】资料库原文 ${total} 字，问题「${sc.question}」，期望题型 ${sc.expectType}`)
    for (const r of results) {
      const ratio = total > 0 ? Math.round((r.len / total) * 100) : 0
      say(
        `  ${r.label}：${r.len} 字（原文的 ${ratio}%），题型 ${r.diag.type}，预算 ${r.diag.max}，` +
          `要点命中 ${r.hits.length}/${sc.kbOnlyWords.length}`
      )
    }
    if (results.length === 2) {
      const [a, b] = results
      const okType = b.diag.type === sc.expectType
      const okBudget = Number(b.diag.max) >= total
      const okHits = b.hits.length > a.hits.length
      say(`  → 题型判定 ${okType ? '对' : `错（得到 ${b.diag.type}）`}；` +
        `预算 ${okBudget ? '已放宽到覆盖原文' : `仍不足（${b.diag.max} < ${total}）`}；` +
        `要点 ${okHits ? '勾选后明显更多' : '两次接近（资料库没被真正用上）'}`)
    }
  }

  fs.writeFileSync(path.join(__dirname, 'kb-fidelity-report.txt'), lines.join('\n'), 'utf-8')
  say('\n（报告已写入 _qa/e2e/kb-fidelity-report.txt）')
  finish()
}

function finish() {
  setTimeout(() => app.quit(), 500)
}

run().catch((error) => {
  console.log('运行失败:', error && error.message)
  finish()
})
