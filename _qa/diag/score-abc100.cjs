/* eslint-disable */
/**
 * 100 题 × 3 版 = 300 条答案的**盲评**打分器。
 *
 * 为什么要重写而不用 `interview-score.cjs`：
 *   1. 它会按 A/B/C 的固定顺序喂答案，裁判对「排在第三位的答案」天然更苛刻
 *      （位置偏置），而这份对比恰好只需要版本间差异 —— 位置偏置会直接污染结论；
 *   2. 它按 `no` 回收结果，同一题三份答案的 `no` 相同，无法区分版本。
 *
 * 做法：对每道题，把 A/B/C 三条答案**随机打乱顺序**，用合成 id（no*10+slot）
 * 喂给裁判；裁判原样回填 id；收到后再用 order 表把 id 还原成版本标签。
 * 打乱用固定种子（mulberry32），保证可复现、可审计。
 *
 * 用法：IA_SCNET_KEY=<key> node _qa/diag/score-abc100.cjs
 *   可选：IA_SCORE_BATCH_Q=8（每批几道题，默认 8 → 每批 24 条答案）
 */
const fs = require('fs')
const path = require('path')

const ROOT = path.resolve(__dirname, '../..')
const DIR = path.join(ROOT, '_qa', 'interview-run', 'abc100')
const KEY = process.env.IA_SCNET_KEY || ''
const BASE = process.env.IA_SCNET_BASE || 'https://api.scnet.cn/api/llm/v1'
const MODEL = process.env.IA_SCNET_MODEL || 'DeepSeek-V4.1-Flash-1017-Event'
const BATCH_Q = Number(process.env.IA_SCORE_BATCH_Q || 8)
const VERS = ['A', 'B', 'C']

const RUBRIC = `你是一位有 10 年经验的 AI 应用开发工程师终面考官，正在给候选人现场口述的作答打分。

岗位：AI 应用开发工程师（前端偏重，全栈协作；要求 HTML/CSS/浏览器机制、JS/TS、React 并发渲染与状态边界、
HTTP/鉴权/长连接、事务与幂等、SQL 调优、AI 应用工程化（流式、幻觉约束、RAG、Eval）、Prompt 工程、中后台系统）。

请贴着「真实面试现场会被怎么评价」打分，不要按论文标准，也不要因为「不够学术」扣分；
但要按「说错的、含糊带过的、明显背模板的」重扣。

每题给 4 个维度各 0–10：
- correct：技术上对不对（有事实错误直接 ≤4）
- depth：有没有到机制层，还是只停在结论名词
- usable：能不能落地（有没有给判断条件、取舍、量化或验证手段）
- delivery：口述可听性（有没有开场结论、有没有分点、有没有空话套话）

total = round(correct*0.4 + depth*0.25 + usable*0.25 + delivery*0.1)，保留一位小数。
verdict 取值：优秀（total≥8）、良好（7≤total<8）、及格（6≤total<7）、偏弱（total<6）。

reason 写 1–2 句**具体**判据（点名它对了哪句、错了哪句、含糊在哪），不要写「回答较全面」这种空话。
missing 写这题**漏掉的关键点**（最多 3 条，顿号分隔），没有写「无」。
fix 写一句**可直接照做的改法**。

**重要**：每个 item 都有唯一的 no（整数 id）。你必须**原样回填**收到的 no，不要重新编号、不要推断顺序。
只输出 JSON，不要 Markdown 围栏，不要解释。格式：
{"items":[{"no":11,"correct":8,"depth":7,"usable":7,"delivery":6,"total":7.3,"verdict":"良好","reason":"…","missing":"…","fix":"…"}]}`

/** 可复现的随机置换（mulberry32） */
function mulberry32(seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function shuffleVersionOrder(no) {
  const rnd = mulberry32(no * 7919 + 17)
  const arr = [...VERS]
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1))
    ;[arr[i], arr[j]] = [arr[j], arr[i]]
  }
  return arr
}

const clamp = (n) => Math.min(10, Math.max(0, Math.round(n * 10) / 10))
const verdictOf = (t) => (t >= 8 ? '优秀' : t >= 7 ? '良好' : t >= 6 ? '及格' : '偏弱')
function fixTotal(item) {
  const dims = ['correct', 'depth', 'usable', 'delivery']
  if (!item || dims.some((k) => typeof item[k] !== 'number')) return item
  if (typeof item.total === 'number') return item
  const total = clamp(item.correct * 0.4 + item.depth * 0.25 + item.usable * 0.25 + item.delivery * 0.1)
  return { ...item, total, verdict: verdictOf(total), derivedTotal: true }
}

async function scoreBatch(items, roundNo) {
  const payload = {
    model: MODEL,
    stream: false,
    thinking: { type: 'disabled' },
    temperature: 0,
    max_tokens: 8000,
    messages: [
      { role: 'system', content: RUBRIC },
      {
        role: 'user',
        content:
          '本批共 ' +
          items.length +
          ' 条作答，来自同一批题目的不同回答（同一道题可能出现在多份回答里，请逐条独立评分，不要横向比较、不要因为「另一份更好」而压分）：\n\n' +
          JSON.stringify(
            items.map((it) => ({ no: it.id, question: it.question, answer: it.answer, error: it.error })),
            null,
            1
          )
      }
    ]
  }

  const response = await fetch(`${BASE}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${KEY}` },
    body: JSON.stringify(payload)
  })
  const text = await response.text()
  if (!response.ok) throw new Error(`HTTP ${response.status}: ${text.slice(0, 300)}`)
  const json = JSON.parse(text)
  const content = json.choices?.[0]?.message?.content || ''
  const start = content.indexOf('{')
  const end = content.lastIndexOf('}')
  if (start < 0 || end < 0) throw new Error('模型没有返回 JSON：' + content.slice(0, 200))
  const parsed = JSON.parse(content.slice(start, end + 1))
  const arr = Array.isArray(parsed.items) ? parsed.items : Array.isArray(parsed) ? parsed : []
  console.log(`[BLIND] 第 ${roundNo} 批 ${items.length} 条 → ${arr.length} 条评分`)
  return arr.map(fixTotal)
}

;(async () => {
  if (!KEY) {
    console.error('[BLIND] 缺少 IA_SCNET_KEY')
    process.exit(1)
  }
  const dataset = JSON.parse(fs.readFileSync(path.join(DIR, 'dataset.json'), 'utf8'))
  const answers = {}
  for (const v of VERS) {
    answers[v] = JSON.parse(fs.readFileSync(path.join(DIR, `answers-${v}.json`), 'utf8')).answers
  }
  const byNo = {}
  for (const v of VERS) {
    byNo[v] = new Map(answers[v].map((a) => [Number(a.no), a]))
  }

  // 1) 造盲评批次 + 记录 order（审计用）
  const order = {}
  const batches = []
  let cur = []
  for (const q of dataset.questions) {
    const no = Number(q.no)
    const perm = shuffleVersionOrder(no)
    order[no] = perm
    const slots = perm.map((v, i) => {
      const a = byNo[v].get(no) || {}
      return {
        id: no * 10 + (i + 1),
        version: v,
        no,
        question: q.question,
        answer: a.answer || '',
        error: a.error || ''
      }
    })
    cur.push(...slots)
    if (cur.length >= BATCH_Q * 3) {
      batches.push(cur)
      cur = []
    }
  }
  if (cur.length) batches.push(cur)

  fs.writeFileSync(
    path.join(DIR, 'shuffle-order.json'),
    JSON.stringify({ seed: 'mulberry32(no*7919+17)', order }, null, 2),
    'utf8'
  )
  console.log(`[BLIND] ${dataset.questions.length} 题 → ${batches.length} 批（每批 ${BATCH_Q} 题 / ${BATCH_Q * 3} 条）`)

  // 2) 逐批打分
  const all = []
  let round = 0
  for (const batch of batches) {
    round++
    let items = []
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        items = await scoreBatch(batch, round)
        break
      } catch (error) {
        console.log(`[BLIND] 第 ${round} 批第 ${attempt} 次失败：${error.message}`)
        await new Promise((r) => setTimeout(r, 1500 * attempt))
      }
    }

    // 3) id → 版本还原。若裁判没回填 id，退化为按批次内顺序对齐并告警。
    const byId = new Map(batch.map((s) => [s.id, s]))
    const got = items.filter((it) => byId.has(Number(it.no)))
    if (got.length !== items.length) {
      console.log(`[BLIND] 第 ${round} 批有 ${items.length - got.length} 条 id 不匹配，按顺序回填`)
      items.forEach((it, i) => {
        const slot = batch[i]
        if (!slot) return
        if (!byId.has(Number(it.no))) {
          got.push({ ...it, no: slot.id })
        }
      })
    }
    for (const it of got) {
      const slot = byId.get(Number(it.no))
      if (!slot) continue
      all.push({
        no: slot.no,
        version: slot.version,
        slot: Number(it.no) - slot.no * 10,
        correct: it.correct,
        depth: it.depth,
        usable: it.usable,
        delivery: it.delivery,
        total: it.total,
        verdict: it.verdict,
        reason: it.reason,
        missing: it.missing,
        fix: it.fix
      })
    }
    fs.writeFileSync(path.join(DIR, 'scores-blind.json'), JSON.stringify({ items: all }, null, 2), 'utf8')
    await new Promise((r) => setTimeout(r, 400))
  }

  // 4) 还原成按版本分组的正式分数文件
  const out = {}
  for (const v of VERS) {
    const items = all
      .filter((x) => x.version === v)
      .sort((a, b) => a.no - b.no)
      .map(({ version, slot, ...rest }) => rest)
    fs.writeFileSync(path.join(DIR, `scores-${v}.json`), JSON.stringify({ items }, null, 2), 'utf8')
    out[v] = items
    const avg = items.length ? items.reduce((s, x) => s + Number(x.total || 0), 0) / items.length : 0
    console.log(`[BLIND] ${v}：${items.length} 条，均分 ${avg.toFixed(2)}`)
  }
  console.log('[BLIND] 完成 → scores-A/B/C.json（盲评原始记录在 scores-blind.json）')
})().catch((e) => {
  console.error('[BLIND] 失败：' + (e && e.stack ? e.stack : e))
  process.exit(1)
})