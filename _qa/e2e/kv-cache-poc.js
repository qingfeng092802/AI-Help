/* eslint-disable */
/**
 * R6 前置 PoC：知识库段挪出静态前缀后，DeepSeek 前缀缓存还剩多少。
 *
 * 用真实知识库（用户 dataDir 里那份）+ 真实 API Key（safeStorage 解密），
 * 对三种排法各跑「1 次预热 + 4 次实问」，读服务端返回的
 * usage.prompt_cache_hit_tokens / prompt_cache_miss_tokens。
 *
 *   IA_ALLOW_REAL_API=1 node _qa/e2e/run.cjs kv-cache-poc.js
 *
 * 只读用户数据，不写回；每次请求 max_tokens=32，成本可忽略。
 */
if (process.env.IA_ALLOW_REAL_API !== '1') {
  console.log('[跳过] kv-cache-poc.js 会调用真实模型。')
  process.exit(0)
}

const path = require('path')
const fs = require('fs')
const os = require('os')
const https = require('https')
const { app, safeStorage } = require('electron')

const REAL_USERDATA = path.join(app.getPath('appData'), 'interview-assistant-win')
const settings = JSON.parse(fs.readFileSync(path.join(REAL_USERDATA, 'settings.json'), 'utf-8'))
const secrets = JSON.parse(fs.readFileSync(path.join(REAL_USERDATA, 'secrets.json'), 'utf-8'))

/**
 * 必须复制 `Local State` 并把 userData 指到临时目录：
 * Chromium 的 DPAPI 主密钥落在 Local State 里，缺了它就等于换了一把新钥匙，
 * 解密出来的只会是 "Error while decrypting…"。这与 latency-main.js 的做法一致。
 */
const tmpRoot = path.join(os.tmpdir(), `ia-kvcache-${Date.now()}`)
const tmpUserData = path.join(tmpRoot, 'userData')
fs.mkdirSync(tmpUserData, { recursive: true })
for (const name of ['secrets.json', 'Local State']) {
  try {
    fs.copyFileSync(path.join(REAL_USERDATA, name), path.join(tmpUserData, name))
  } catch (error) {
    console.log(`复制 ${name} 失败:`, error.message)
  }
}
app.setPath('userData', tmpUserData)

const { buildPocPrompt } = require(path.join(__dirname, '../../_qa/kv-cache-poc-prompt.cjs'))

const QUESTIONS = [
  'Redis 缓存雪崩怎么解决？',
  'HashMap 扩容为什么是 2 倍？',
  'MySQL 索引失效的常见场景有哪些？',
  '消息队列如何保证不丢消息？',
  '什么是幂等？怎么实现？'
]

const LAYOUTS = ['prefix-all', 'prefix-top5', 'tail-top5']

function decryptKey() {
  const raw = secrets['api-key-deepseek']
  if (!raw) throw new Error('secrets.json 里没有 api-key-deepseek')
  const b64 = String(raw).replace(/^enc:/, '')
  if (!safeStorage.isEncryptionAvailable()) throw new Error('safeStorage 不可用')
  return safeStorage.decryptString(Buffer.from(b64, 'base64'))
}

function post(apiKey, system, question) {
  const body = JSON.stringify({
    model: settings.apiModels?.deepseek || 'deepseek-flash',
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: `Interview question: ${question}` }
    ],
    max_tokens: 32,
    temperature: 0,
    stream: false
  })
  return new Promise((resolve, reject) => {
    const req = https.request(
      {
        hostname: 'api.deepseek.com',
        path: '/chat/completions',
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
          'Content-Length': Buffer.byteLength(body)
        },
        timeout: 120000
      },
      (res) => {
        let text = ''
        res.on('data', (c) => (text += c))
        res.on('end', () => {
          try {
            const json = JSON.parse(text)
            const u = json.usage || {}
            resolve({
              status: res.statusCode,
              hit: u.prompt_cache_hit_tokens ?? 0,
              miss: u.prompt_cache_miss_tokens ?? 0,
              prompt: u.prompt_tokens ?? 0,
              error: json.error?.message
            })
          } catch (error) {
            reject(new Error(`解析失败: ${text.slice(0, 200)}`))
          }
        })
      }
    )
    req.on('timeout', () => req.destroy(new Error('请求超时')))
    req.on('error', reject)
    req.end(body)
  })
}

const dataFile = path.join(settings.dataDir, 'interview-assistant.json')
const db = JSON.parse(fs.readFileSync(dataFile, 'utf-8'))
const kbs = db.knowledgeBases || []
const entriesTotal = kbs.reduce((a, kb) => a + (kb.entries?.length ?? 0), 0)

function contextText() {
  const parts = []
  if (db.profile?.resume) parts.push(db.profile.resume)
  if (db.profile?.jobDescription) parts.push(db.profile.jobDescription)
  if (settings.context) parts.push(String(settings.context))
  return parts.join('\n\n') || '后端开发，5 年经验。'
}

async function run() {
  const apiKey = decryptKey()
  const activeIDs = kbs.map((kb) => kb.id)
  const context = contextText()

  console.log(`知识库：${kbs.length} 个 / ${entriesTotal} 条`)
  console.log(`模型：${settings.apiModels?.deepseek || 'deepseek-flash'}`)
  console.log('')

  const rows = []
  for (const layout of LAYOUTS) {
    let hitSum = 0
    let promptSum = 0
    let charsSum = 0
    const detail = []
    let warm = null
    for (let i = 0; i < QUESTIONS.length; i += 1) {
      // 每问换一批条数，模拟「按题检索」——固定不换等于测了个常量
      const system = buildPocPrompt({
        context,
        knowledgeBases: kbs,
        activeIDs,
        layout,
        kbOffset: i * 3
      })
      charsSum += system.length
      const r = await post(apiKey, system, QUESTIONS[i])
      if (r.error) {
        console.log(`  ${layout} 第 ${i} 次失败：${r.error}`)
        continue
      }
      if (i === 0) {
        warm = r
        continue
      }
      hitSum += r.hit
      promptSum += r.prompt
      detail.push(`${Math.round(r.hit)}/${r.prompt}`)
      await new Promise((res) => setTimeout(res, 400))
    }
    rows.push({
      layout,
      chars: Math.round(charsSum / QUESTIONS.length),
      promptTokens: Math.round(promptSum / Math.max(1, detail.length)),
      warmHit: warm ? warm.hit : 0,
      warmMiss: warm ? warm.miss : 0,
      hitRate: promptSum ? (hitSum / promptSum) * 100 : 0,
      detail: detail.join(' → ')
    })
  }

  const pad = (s, n) => String(s) + ' '.repeat(Math.max(0, n - [...String(s)].reduce((a, c) => a + (c.charCodeAt(0) > 127 ? 2 : 1), 0)))
  console.log(pad('排法', 14) + pad('提示词字', 10) + pad('输入token', 10) + pad('命中率', 9) + '逐次命中')
  for (const r of rows) {
    console.log(
      pad(r.layout, 14) +
        pad(r.chars, 10) +
        pad(r.promptTokens, 10) +
        pad(`${r.hitRate.toFixed(1)}%`, 9) +
        r.detail
    )
  }
  console.log('')
  for (const r of rows) {
    console.log(`${r.layout}: 预热 miss=${r.warmMiss} hit=${r.warmHit}`)
  }

  fs.writeFileSync(
    path.join(__dirname, 'kv-cache-poc-report.json'),
    JSON.stringify({ at: new Date().toISOString(), kbs: kbs.length, entriesTotal, rows }, null, 2),
    'utf-8'
  )
  console.log('\n（报告已写入 _qa/e2e/kv-cache-poc-report.json）')
}

app.whenReady().then(() =>
  run()
    .catch((error) => console.log(`异常：${error?.stack || error}`))
    .finally(() => {
      setTimeout(() => {
        app.quit()
        process.exit(0)
      }, 500)
    })
)