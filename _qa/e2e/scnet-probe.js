/**
 * 一次性验证：用项目自己的 streamResponse 走超算互联网（SCNet）Token Plan。
 *
 * 为什么必须走项目自己的代码而不是 curl：
 *   provider 选 deepseek 时，streamOpenAICompatible 会额外发两个字段
 *   —— thinking:{type:'disabled'} 与 stream_options:{include_usage:true}。
 *   curl 通了不代表项目通了，这两个字段被拒（400/422）才是真实风险。
 *
 * 跑法（key 只从环境变量读，不落盘）：
 *   $env:IA_PROBE_KEY='sk-tp-...'; node _qa/e2e/scnet-probe.js
 */
const path = require('node:path')

const root = path.join(__dirname, '..', '..')
const { buildSync } = require(path.join(root, 'node_modules', 'esbuild'))
const bundle = path.join(root, '.tmp-eval', 'scnet-probe.bundle.cjs')

buildSync({
  entryPoints: [path.join(root, 'src', 'main', 'ai', 'index.ts')],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node20',
  external: ['electron'],
  outfile: bundle,
  logLevel: 'silent'
})

const ai = require(bundle)

const KEY = process.env.IA_PROBE_KEY
if (!KEY) {
  console.error('缺少 IA_PROBE_KEY')
  process.exit(2)
}

const MODELS = [
  'DeepSeek-V4.1-Flash-1017-Event',
  'DeepSeek-V4.1-Flash-1017',
  'GLM-5.3-Flash'
]

async function probe(model) {
  const config = {
    provider: 'deepseek',
    apiURL: 'https://api.scnet.cn/api/llm/v1',
    apiKey: KEY,
    model
  }
  const startedAt = Date.now()
  let firstTokenAt = 0
  let text = ''
  let usage = null
  try {
    const answer = await ai.streamResponse(
      config,
      '你是一个简洁的助手。回答控制在 30 字以内。',
      '用一句话说明什么是 HTTP 的 304 状态码。',
      200,
      {
        onToken: () => {
          if (!firstTokenAt) firstTokenAt = Date.now()
        },
        onUsage: (value) => {
          usage = value
        },
        temperature: 0
      }
    )
    text = answer
    const endAt = Date.now()
    console.log(
      `✓ ${model} | 首字 ${firstTokenAt ? firstTokenAt - startedAt : '—'}ms / 整段 ${
        endAt - startedAt
      }ms | 正文 ${Array.from(text.trim()).length} 字 | usage=${JSON.stringify(usage)}`
    )
    console.log(`  正文：${text.trim().slice(0, 80)}`)
    return true
  } catch (error) {
    console.log(`✗ ${model} | ${error && error.message ? error.message : error}`)
    return false
  }
}

;(async () => {
  let ok = 0
  for (const model of MODELS) {
    if (await probe(model)) ok++
  }
  console.log(`\n通过 ${ok}/${MODELS.length}`)
  process.exit(ok > 0 ? 0 : 1)
})()