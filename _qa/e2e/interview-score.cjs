/**
 * 给 `interview-run.cjs` 收上来的 64 份真实作答打分。
 *
 * 分批送（每批 8 题）而不是一把塞 64 题：一次 5 万 token 的请求既慢又容易被中间截断，
 * 而且模型对「排在末尾的题」注意力明显更差；分批后每题的评分标准一致、位置影响也摊平。
 *
 * 用法：IA_SCNET_KEY=<key> node _qa/e2e/interview-score.cjs
 *   （不带 IA_SCNET_KEY 时从 %APPDATA%\interview-assistant-win 读不出 Key —— 那是 DPAPI 密文，
 *    所以必须由调用方给明文；命令行历史里会留痕，跑完记得清掉。）
 */
const fs = require('fs')
const path = require('path')

const KEY = process.env.IA_SCNET_KEY || ''
const BASE = process.env.IA_SCNET_BASE || 'https://api.scnet.cn/api/llm/v1'
const MODEL = process.env.IA_SCNET_MODEL || 'DeepSeek-V4.1-Flash-1017-Event'
const BATCH = Number(process.env.IA_SCORE_BATCH || 8)

const DIR = process.env.IA_SCORE_DIR || path.join(__dirname, '..', 'interview-run')

const RUBRIC = `你是一位有 10 年经验的 AI 应用开发工程师终面考官，正在给一位候选人的真实作答打分。

岗位：AI 应用开发工程师（前端偏重，全栈协作；要求 HTML/CSS/浏览器机制、JS/TS、React 并发渲染与状态边界、
HTTP/鉴权/长连接、事务与幂等、SQL 调优、AI 应用工程化（流式、幻觉约束、RAG、Eval）、Prompt 工程、中后台系统）。

这些答案是**候选人现场口述**的（会被实时转写给面试官看）。请贴着「真实面试现场会被怎么评价」来打分，
不要按论文标准，也不要因为「不够学术」而扣分；但要按「说错的、含糊带过的、明显背模板的」重扣。

每题给 4 个维度各 0–10：
- correct：技术上对不对（有事实错误直接 ≤4）
- depth：有没有到机制层，还是只停在结论名词
- usable：能不能落地（有没有给判断条件、取舍、量化或验证手段）
- delivery：口述可听性（有没有开场结论、有没有分点、有没有空话套话）

总分 total = round(correct*0.4 + depth*0.25 + usable*0.25 + delivery*0.1)，保留一位小数。
verdict 取值：优秀（total≥8）、良好（7≤total<8）、及格（6≤total<7）、偏弱（total<6）。

reason 写 1–2 句**具体**的判据（点名它对了哪句、错了哪句、含糊在哪），不要写「回答较全面」这种空话。
missing 写它这题**漏掉的关键点**（最多 3 条，用顿号分隔），没有就写「无」。
fix 写一句**可直接照做的改法**（例如「先说结论再补机制」「补上 X 的量化阈值」「删掉 Y 这类套话」）。

只输出 JSON，不要 Markdown 代码围栏，不要解释。格式：
{"items":[{"no":1,"correct":8,"depth":7,"usable":7,"delivery":6,"total":7.3,"verdict":"良好","reason":"…","missing":"…","fix":"…"}]}`

const KEYWORDS_SECTION = {}

async function scoreBatch(batch, roundNo) {
  const payload = {
    model: MODEL,
    stream: false,
    thinking: { type: 'disabled' },
    temperature: 0,
    max_tokens: 4000,
    messages: [
      { role: 'system', content: RUBRIC },
      {
        role: 'user',
        content:
          '以下是本批题目的原始记录（question 是面试官原话，answer 是候选人现场作答；answer 为空的题按 0 分并说明原因）：\n\n' +
          JSON.stringify(
            batch.map((a) => ({ no: a.no, section: a.section, question: a.question, answer: a.answer, error: a.error })),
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
  const items = Array.isArray(parsed.items) ? parsed.items : Array.isArray(parsed) ? parsed : []
  const norm = items.map(fixTotal)
  console.log(`[SCORE] 第 ${roundNo} 批 ${batch.length} 题 → ${norm.length} 条评分`)
  return norm
}

/**
 * 评分员经常给出四个维度却漏掉 `total` / `verdict`（2026-11-30 第二轮 64 题里漏了 13 条，
 * 集中在 Q20–24 / Q44 / Q50–56，都是答案偏长、围栏多的题）。
 *
 * rubric 的权重是写死的，所以这里按同一公式补算，而不是丢掉这条 —— 丢掉会让均分被
 * `undefined` 拉成 5.96，看着像"改动把分数打崩了"，其实只是入口少了一个字段。
 * **四个维度全缺时才返回 null**，那种才是真没评。
 */
function fixTotal(item) {
  if (!item || typeof item !== 'object') return item
  const dims = ['correct', 'depth', 'usable', 'delivery']
  if (dims.some((k) => typeof item[k] !== 'number')) return item
  if (typeof item.total === 'number') return item
  const total = clampScore(item.correct * 0.4 + item.depth * 0.25 + item.usable * 0.25 + item.delivery * 0.1)
  return {
    ...item,
    total,
    verdict: verdictOf(total),
    derivedTotal: true
  }
}

/** 四舍五入到一位小数，并夹在 0–10。 */
function clampScore(n) {
  return Math.min(10, Math.max(0, Math.round(n * 10) / 10))
}

/** 与 rubric 里的阈值一致：优秀 ≥8、良好 ≥7、及格 ≥6、其余偏弱。 */
function verdictOf(total) {
  if (total >= 8) return '优秀'
  if (total >= 7) return '良好'
  if (total >= 6) return '及格'
  return '偏弱'
}

;(async () => {
  if (!KEY) {
    console.error('[SCORE] 缺少 IA_SCNET_KEY')
    process.exit(1)
  }
  const data = JSON.parse(fs.readFileSync(path.join(DIR, 'answers.json'), 'utf-8'))
  const answers = data.answers || []
  console.log('[SCORE] 共 ' + answers.length + ' 题，每批 ' + BATCH)

  const all = []
  let round = 0
  for (let i = 0; i < answers.length; i += BATCH) {
    round++
    const batch = answers.slice(i, i + BATCH)
    let items = []
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        items = await scoreBatch(batch, round)
        break
      } catch (error) {
        console.log(`[SCORE] 第 ${round} 批第 ${attempt} 次失败：${error.message}`)
        await new Promise((r) => setTimeout(r, 1500 * attempt))
      }
    }
    all.push(...items)
    fs.writeFileSync(path.join(DIR, 'scores.json'), JSON.stringify({ role: data.role, jd: data.jd, items: all }, null, 2), 'utf-8')
    await new Promise((r) => setTimeout(r, 600))
  }

  const scored = all.length
  const avg = scored ? (all.reduce((s, x) => s + Number(x.total || 0), 0) / scored).toFixed(2) : '0'
  console.log(`[SCORE] 完成：${scored} 题，平均 ${avg}`)
})().catch((e) => {
  console.error('[SCORE] 失败：' + (e && e.stack ? e.stack : e))
  process.exit(1)
})