/* eslint-disable */
/**
 * 方向 5：DeepSeek 前缀缓存 A/B（LENGTH 前 vs 后）
 * 用法：./node_modules/electron/dist/electron.exe _qa/manual/kv-cache-ab.js
 * 需要本机真实 DeepSeek Key（%APPDATA%\interview-assistant-win），会产生少量 API 费用。
 * 不要提交运行产生的密钥或数据。
 */
/* eslint-disable */
const path = require('path')
const fs = require('fs')
const os = require('os')
const { app, safeStorage } = require('electron')

const REAL = path.join(os.homedir(), 'AppData', 'Roaming', 'interview-assistant-win')
const tmpRoot = path.join(os.tmpdir(), `ia-kv-${Date.now()}`)
const u = path.join(tmpRoot, 'u')
fs.mkdirSync(u, { recursive: true })
const ls = path.join(REAL, 'Local State')
if (fs.existsSync(ls)) fs.copyFileSync(ls, path.join(u, 'Local State'))
app.setPath('userData', u)

const raw = JSON.parse(fs.readFileSync(path.join(REAL, 'secrets.json'), 'utf8'))
function readKey(name) {
  const stored = raw[name]
  if (!stored) return ''
  if (stored.startsWith('enc:')) {
    try { return safeStorage.decryptString(Buffer.from(stored.slice(4), 'base64')) } catch { return '' }
  }
  if (stored.startsWith('raw:')) return Buffer.from(stored.slice(4), 'base64').toString('utf8')
  return ''
}

const ROLE = [
  'You are a job candidate in a live interview. Respond exactly as you would speak aloud.',
  'STRICT FORMAT RULES: write in natural spoken sentences only; never use Markdown; start directly with the concrete answer; at most two paragraphs.',
  'Keep sentences short: one idea per sentence; for Chinese keep most sentences under ~25 characters.',
  'Sound confident and conversational, like a real person talking to an interviewer.',
  'FACT CONSISTENCY: never invent projects, metrics, salary details, company facts, or experience not supported by the context.',
  'If the question was already answered, do not repeat that answer; add one new sentence, or correct the misunderstanding.',
  'CONTENT PRIORITY: knowledge bases first, then my background, then job description, then recent conversation.',
  'Do not reuse the same project for every answer. Pick the most relevant one, and rotate when several fit.'
].join('\n')

const CONTEXT = [
  '--- My Background, Target Role, and Company Research ---',
  '目标岗位：后端工程师（订单与交易链路）。5 年后端经验，最近一年主导订单系统重构，团队 6 人。',
  '公司：字节跳动，电商方向，关注高并发与稳定性。',
  '项目：TideShift 储能调度（MILP + 滚动时域），Trinity 多智能体评测（LangGraph + RAG）。',
  '---'
].join('\n')

const KB = [
  '--- Knowledge Base (selected) ---',
  '条目：死锁的四个必要条件。互斥、请求与保持、不可剥夺、循环等待；破坏任一条件即可预防。'.repeat(8),
  '条目：缓存雪崩。过期时间打散、互斥回源、逻辑过期、热点永不过期；配合降级与限流。'.repeat(8),
  '条目：订单超卖控制。Redis 预扣 + 异步落库 + 本地消息表补偿 + 定时对账。'.repeat(8),
  '---'
].join('\n')

const TURNS = [
  ['请先做一个自我介绍', '我有五年后端经验，最近一年负责订单系统，把下单链路从 1.2 秒压到 400 毫秒。'],
  ['订单系统里最难的地方是什么', '最难的是库存一致性与超卖控制，我用 Redis 预扣加本地消息表补偿，再配定时对账。'],
  ['那这个呢', '您问的是预扣失败的回滚：失败时释放预扣并写补偿消息，最多重试三次。']
]

function history(upTo) {
  return (
    '--- Recent Interview Conversation ---\n' +
    TURNS.slice(0, upTo).map(([q, a]) => `Interviewer: ${q}\nMy previous answer: ${a}`).join('\n\n') +
    '\n---'
  )
}

function lengthLine(chars) {
  return `- LENGTH: this is a follow-up turn. Answer within ${chars} Chinese characters. Do not restate background already covered; give only the new detail.`
}

function build(layout, salt, turnIndex) {
  const budgets = [1000, 500, 300]
  const role = `${salt}\n${ROLE}\nQUESTION TYPE — TECHNICAL`
  const parts =
    layout === 'A'
      ? [role + '\n' + lengthLine(budgets[turnIndex]), CONTEXT, history(turnIndex), KB]
      : [role, CONTEXT, history(turnIndex), KB, lengthLine(budgets[turnIndex])]
  return parts.join('\n\n')
}

async function call(key, system, user) {
  const res = await fetch('https://api.deepseek.com/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    body: JSON.stringify({
      model: 'deepseek-chat',
      messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
      max_tokens: 24,
      stream: false
    })
  })
  const text = await res.text()
  if (!res.ok) throw new Error(`HTTP ${res.status} ${text.slice(0, 200)}`)
  const json = JSON.parse(text)
  return {
    hit: json.usage?.prompt_cache_hit_tokens ?? null,
    miss: json.usage?.prompt_cache_miss_tokens ?? null,
    prompt: json.usage?.prompt_tokens ?? null
  }
}

async function main() {
  await app.whenReady()
  const key = readKey('api-key-deepseek')
  if (!key) { console.log('NO_KEY'); app.exit(1); return }

  for (const layout of ['A', 'B']) {
    const salt = `RUN-${layout}-${Date.now()}-${Math.random().toString(36).slice(2)}`
    const rows = []
    for (let i = 0; i < 3; i += 1) {
      const system = build(layout, salt, i)
      const usage = await call(key, system, TURNS[i][0])
      rows.push({ turn: i + 1, ...usage })
      await new Promise((r) => setTimeout(r, 1500))
    }
    console.log(`LAYOUT_${layout} ` + JSON.stringify(rows))
  }
  app.exit(0)
}
main().catch((e) => { console.log('FAIL ' + (e && e.message)); app.exit(1) })
