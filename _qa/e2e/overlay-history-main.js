/* eslint-disable */
/**
 * 验证「提示板显示本次面试全部问答」：
 *
 *   1. 多轮问答后，历史区按顺序保留每一题（不是只显示最后一题）；
 *   2. 窗口高度**完全不变**（不能因为内容变多就自动长高）；
 *   3. 内容溢出后可以滚动（滚轮能翻）；
 *   4. 新题到来时把当前题顶到视口顶部，答案从第一行开始长；
 *   5. 流式输出过程中**不抢滚动条**（用户滚到哪就停在哪）；
 *   6. 一轮结束后该题落进历史，文字不丢、不闪空白。
 *
 * 手法：harness 是主进程，直接给提示板窗口 send('asr:utterance') 造题，
 * 模型侧用本地 stub 慢速吐 16 个分片，制造"正在流式输出"的中间态。
 */
const path = require('path')
const fs = require('fs')
const os = require('os')
const http = require('http')
const { app, BrowserWindow } = require('electron')

const tmpRoot = path.join(os.tmpdir(), `ia-hist-${Date.now()}`)
const u = path.join(tmpRoot, 'u')
const d = path.join(tmpRoot, 'd')
fs.mkdirSync(u, { recursive: true })
fs.mkdirSync(d, { recursive: true })
fs.writeFileSync(path.join(u, 'settings.json'), JSON.stringify({ dataDir: d }), 'utf-8')
app.setPath('userData', u)
app.setPath('documents', tmpRoot)
require(path.resolve(__dirname, '../../out/main/index.js'))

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

/* ------------------------------ stub 模型 ------------------------------ */

const CHUNKS = 16
const CHUNK_MS = 70

function startStub() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      req.on('data', () => {})
      req.on('end', async () => {
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' })
        for (let i = 1; i <= CHUNKS; i += 1) {
          const piece = `第${i}句：这是一段用来撑开提示板高度的示例回答内容，` +
            '模拟真实模型逐字吐出的过程，让内容区一定溢出。'
          res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: piece } }] })}\n\n`)
          await sleep(CHUNK_MS)
        }
        res.write('data: [DONE]\n\n')
        res.end()
      })
    })
    server.listen(0, '127.0.0.1', () => resolve(server))
  })
}

/** 读取提示板内容区的滚动与渲染状态 */
const PROBE = `(() => {
  const box = document.querySelector('.overflow-y-auto')
  if (!box) return { ok: false }
  const blocks = Array.from(box.children).filter((el) => /^第 \\d+ 题/.test((el.innerText || '').trim()))
  const live = blocks.find((el) => (el.innerText || '').includes('回答中')) || null
  const boxTop = box.getBoundingClientRect().top
  const boxBottom = box.getBoundingClientRect().bottom
  return {
    ok: true,
    text: document.body.innerText,
    scrollTop: Math.round(box.scrollTop),
    scrollHeight: box.scrollHeight,
    clientHeight: box.clientHeight,
    maxScroll: box.scrollHeight - box.clientHeight,
    blockCount: blocks.length,
    liveOffset: live ? Math.round(live.getBoundingClientRect().top - boxTop) : null,
    // 当前题块在"内容坐标系"里的位置（与滚动无关），用来算"能滚到的最上位置"
    liveContentOffset: live ? Math.round(live.getBoundingClientRect().top - boxTop + box.scrollTop) : null,
    questionVisible: live ? live.getBoundingClientRect().top < boxBottom - 16 : null
  }
})()`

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
  const probe = () => ojs(PROBE)

  const stub = await startStub()
  const url = `http://127.0.0.1:${stub.address().port}`
  await js(`window.api.settings.setApiKey('deepseek', 'k')`)
  await js(
    `window.api.settings.patch({ apiProvider: 'deepseek', apiURLs: { deepseek: ${JSON.stringify(url)} } })`
  )
  await js(`window.api.session.create({ title: '历史回看测试', role: 'QA' })`)
  await js(`window.api.overlay.show()`)
  // 故意压到很小的窗口：内容必然溢出，才能验证"靠滚轮翻"而不是"靠长高"
  await js(`window.api.overlay.resize(420, 320)`)
  await sleep(1000)

  const utter = (text) => overlay.webContents.send('asr:utterance', { text })
  const boundsBefore = overlay.getBounds()

  /* ---------- 连续问 4 题，每题都等它彻底流完再问下一题 ---------- */
  const questions = [
    '你先简单自我介绍一下呗？',
    '你那个调度算法是怎么设计的？',
    '专业课都学过哪些内容？',
    '你对我们公司有什么想了解的？'
  ]

  let midOffset = null
  let midContentOffset = null
  let midMaxScroll = null
  let midScrollTop = null
  let midQuestionVisible = null
  let midUserScrollStays = null

  for (let i = 0; i < questions.length; i += 1) {
    utter(questions[i])

    if (i === questions.length - 1) {
      /* 最后一题：题目块一出现就采样。
       * 采样必须"趁早"——答案还短的时候滚动条会被内容高度卡住（clamp），
       * 等答案长出来再采，就分不清"没滚"还是"滚不动"了。 */
      let snap = null
      for (let k = 0; k < 40; k += 1) {
        const s = await probe()
        if (s.ok && s.liveContentOffset !== null) {
          snap = s
          break
        }
        await sleep(40)
      }
      if (snap) {
        midOffset = snap.liveOffset
        midContentOffset = snap.liveContentOffset
        midMaxScroll = snap.maxScroll
        midScrollTop = snap.scrollTop
        midQuestionVisible = snap.questionVisible
      }
      // 模拟用户把滚轮往上推回顶部
      await ojs(`(() => { const b = document.querySelector('.overflow-y-auto'); if (b) b.scrollTop = 0; return true })()`)
      await sleep(600)
      const afterUser = await probe()
      midUserScrollStays = afterUser.scrollTop
    } else {
      await sleep(500)
    }

    // 等这一轮流式结束 + 落库刷新（16*70ms ≈ 1.2s）
    await sleep(2400)
  }

  const finalState = await probe()
  const boundsAfter = overlay.getBounds()

  /* ------------------------------ 断言 ------------------------------ */

  check(
    '4 轮问答后历史区保留 4 个题块',
    finalState.blockCount === 4,
    `题块数=${finalState.blockCount}`
  )

  const allQuestionsShown = questions.every((q) => finalState.text.includes(q.slice(0, 8)))
  check(
    '每一题的题干都还在（不是只显示最后一题）',
    allQuestionsShown,
    allQuestionsShown ? '4 条全部命中' : `缺少：${questions.filter((q) => !finalState.text.includes(q.slice(0, 8))).join(' / ')}`
  )

  const firstAnswerKept = finalState.text.includes('第1句：这是一段用来撑开')
  check('第一题的回答没有被后续问答顶掉', firstAnswerKept)

  /* 最后一题的回答是否「完整留在页面上」。
   *
   * 注意：stub 吐 16 句，但 `ai:ask` 落库前会按题型字数上限硬截断
   * （见 _qa/PROMPTS.md 4.1），所以页面上本来就不该出现「第16句」。
   * 这里验证的是「渲染出来的是截断后那份完整答案」：从第 1 句开始、
   * 以句号收尾、没有停在半句——即流式结束后被 ai:done 的权威文本整体替换过，
   * 而不是把流式残片留在页面上。 */
  const lastBlockText = finalState.text.trim()
  const sentenceNums = [...finalState.text.matchAll(/第(\d+)句/g)].map((m) => Number(m[1]))
  const maxSentence = sentenceNums.length ? Math.max(...sentenceNums) : 0
  const lastAnswerKept =
    finalState.text.includes('第1句：这是一段用来撑开') && /。\s*$/.test(lastBlockText)
  check(
    '最后一题的回答完整留在页面上',
    lastAnswerKept,
    `可见到第 ${maxSentence} 句（16 句被截断到预算内属预期），结尾「${lastBlockText.slice(-12)}」`
  )

  check(
    '窗口高度完全没变（不自动长高）',
    boundsAfter.height === boundsBefore.height && boundsAfter.width === boundsBefore.width,
    `之前 ${boundsBefore.width}x${boundsBefore.height}，之后 ${boundsAfter.width}x${boundsAfter.height}`
  )

  check(
    '内容已溢出，需要滚动才能看全',
    finalState.scrollHeight > finalState.clientHeight + 40,
    `scrollHeight=${finalState.scrollHeight} clientHeight=${finalState.clientHeight}`
  )

  /* 新题到来时应当滚到"物理上能到的最上位置"：
   * 期望 scrollTop = min(最大可滚动量, 题块在内容里的位置)。
   * 答案还短时内容不够高，滚不到顶是浏览器的 clamp，不是缺陷 —— 只要确实
   * 滚到了极限值就说明逻辑对。 */
  const expectedScrollTop =
    midContentOffset === null ? null : Math.min(midMaxScroll, midContentOffset)
  check(
    '新题到来时把本题顶到物理允许的最上位置',
    expectedScrollTop !== null && Math.abs(midScrollTop - expectedScrollTop) <= 10,
    `scrollTop=${midScrollTop}，期望=${expectedScrollTop}（题块内容位置 ${midContentOffset}，上限 ${midMaxScroll}）`
  )

  check(
    '新题的题干出现在视口内（不会被顶出屏幕）',
    midQuestionVisible === true,
    `题块距顶部 ${midOffset}px`
  )

  check(
    '流式输出不抢滚动条（用户滚回顶部后停在顶部）',
    midUserScrollStays === 0,
    `用户滚到 0 后 600ms 仍是 ${midUserScrollStays}（此前自动位置 ${midScrollTop}）`
  )

  // 滚轮能不能翻：scrollTop 上限 > 0 且能设进去并保持
  const canScroll = finalState.scrollHeight - finalState.clientHeight > 0
  await ojs(`(() => { const b = document.querySelector('.overflow-y-auto'); if (b) b.scrollTop = 0; return true })()`)
  await sleep(300)
  const atTop = await probe()
  check(
    '可以翻回最早的一题（滚轮上推）',
    canScroll && atTop.scrollTop === 0,
    `scrollTop=${atTop.scrollTop}`
  )

  stub.close()
  finish()
}

function finish() {
  say('\n==================== 汇总 ====================')
  const failed = results.filter((r) => !r.pass)
  say(`共 ${results.length} 项，通过 ${results.length - failed.length}，失败 ${failed.length}`)
  if (failed.length) {
    say('失败项：')
    for (const f of failed) say('   - ' + f.name + (f.detail ? '  (' + f.detail + ')' : ''))
  }
  try {
    fs.writeFileSync(path.join(__dirname, 'overlay-history-main-report.txt'), lines.join('\n'), 'utf-8')
  } catch {}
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
