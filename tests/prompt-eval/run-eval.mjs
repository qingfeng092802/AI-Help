/**
 * Prompt 评测 CLI 驱动器。
 *
 * 用法：
 *   node tests/prompt-eval/run-eval.mjs --mode=mock --runs=2 --tag=mock-smoke
 *   node tests/prompt-eval/run-eval.mjs --mode=live --runs=2
 *   node tests/prompt-eval/run-eval.mjs --mode=live --compare=baselines/mock-smoke.json
 *
 * 参数：
 *   --mode=mock|live       mock 用确定性假答案（0 成本，验链路）；live 打真实 API
 *   --runs=N               每题重复跑几轮（默认 2）。抖动大的提示词改动必须 ≥2
 *   --tag=NAME             本次标签，决定 baseline 文件名与报告标题
 *   --compare=PATH         显式指定基线；省略则自动读 baselines/<tag>.json
 *   --concurrency=N        L1/L2/L4 的并发度（默认 3）；L3 剧本永远串行
 *   --no-judge             关闭裁判（只跑确定性门禁，省钱）
 *   --judge-key=...        裁判 API key（也可用 env IA_EVAL_JUDGE_KEY）
 *
 * 为什么用 .mjs 而不是 .ts：这是驱动器，不是被测代码。Node 直接跑 .mjs
 * 不需要任何 loader；被测的 TS 模块由 esbuild 现场 bundle 成 CJS 再 require，
 * 复用 `_qa/unit/run.cjs` 里已经验证过的那条路径（同样的 buildSync 参数）。
 *
 * 关键约束（用户明确要求）：
 *   - **零业务侵入**：不 import 也不修改 src 之外的任何东西；prompts.ts 只读调用。
 *   - **L3 必须串行**：runner 内部已保证，这里不再并发包一层。
 *   - **裁判隔离**：judge 的 provider/model/baseURL 必须与被测不同，否则直接报错退出。
 */

import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const THIS_FILE = fileURLToPath(import.meta.url)
const EVAL_DIR = path.dirname(THIS_FILE)
const PROJECT_DIR = path.resolve(EVAL_DIR, '..', '..')
const BUNDLE_DIR = path.join(PROJECT_DIR, '.tmp-eval')

/* ------------------------------------------------------------------ 参数 */

function parseArgs(argv) {
  const out = {
    mode: 'mock',
    runs: 2,
    tag: '',
    compare: null,
    concurrency: 3,
    judge: true,
    judgeKey: process.env.IA_EVAL_JUDGE_KEY || '',
    judgeBaseUrl: process.env.IA_EVAL_JUDGE_BASE_URL || '',
    judgeModel: process.env.IA_EVAL_JUDGE_MODEL || '',
    targetBaseUrl: process.env.IA_EVAL_TARGET_BASE_URL || '',
    targetModel: process.env.IA_EVAL_TARGET_MODEL || '',
    targetKey: process.env.IA_EVAL_TARGET_KEY || ''
  }
  for (const raw of argv.slice(2)) {
    const [key, ...rest] = raw.split('=')
    const value = rest.join('=')
    switch (key) {
      case '--mode':
        out.mode = value === 'live' ? 'live' : 'mock'
        break
      case '--runs':
        out.runs = Math.max(1, Number(value) || 1)
        break
      case '--tag':
        out.tag = value
        break
      case '--compare':
        out.compare = value || null
        break
      case '--concurrency':
        out.concurrency = Math.max(1, Number(value) || 1)
        break
      case '--no-judge':
        out.judge = false
        break
      case '--judge-key':
        out.judgeKey = value
        break
      case '--judge-base-url':
        out.judgeBaseUrl = value
        break
      case '--judge-model':
        out.judgeModel = value
        break
      case '--target-base-url':
        out.targetBaseUrl = value
        break
      case '--target-model':
        out.targetModel = value
        break
      case '--target-key':
        out.targetKey = value
        break
      default:
        if (key.startsWith('--')) {
          console.warn(`[eval] 忽略未知参数 ${raw}`)
        }
    }
  }
  if (!out.tag) {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
    out.tag = `${out.mode}-${stamp}`
  }
  return out
}

/* -------------------------------------------------------------- TS 加载 */

/**
 * 把被测 TS 模块 bundle 成 CJS 再 require。
 *
 * 复用 `_qa/unit/run.cjs` 里跑了一段时间的那套参数（platform:node / format:cjs /
 * target:node20 / external:['electron']）——那条路已经在 CI 里验证过，
 * 没必要在这里另发明一种转译方式。
 */
function loadTs(relPath) {
  const esbuild = requireEsbuild()
  const entry = path.join(EVAL_DIR, relPath)
  const outfile = path.join(BUNDLE_DIR, `${relPath.replace(/[\\/]/g, '_')}.cjs`)
  fs.mkdirSync(BUNDLE_DIR, { recursive: true })
  esbuild.buildSync({
    entryPoints: [entry],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node20',
    outfile,
    external: ['electron', 'node:*'],
    logLevel: 'silent'
  })
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require(outfile)
}

function requireEsbuild() {
  const candidates = [
    path.join(PROJECT_DIR, 'node_modules', 'esbuild'),
    path.join(PROJECT_DIR, '_qa', 'tools', 'node_modules', 'esbuild')
  ]
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      return require(candidate)
    }
  }
  throw new Error('找不到 esbuild：请在项目根目录先 npm install')
}

/** createRequire 在这个 .mjs 里可直接用（Node 20 支持 module.createRequire） */
const require = (await import('node:module')).createRequire(import.meta.url)

/* --------------------------------------------------------------- 裁判装配 */

/**
 * 裁判调用实现。
 *
 * 隔离检查放在这里而不是 runner 里：CLI 一启动就该炸，而不是跑完 40 题
 * 花了钱才发现裁判和被测是同一个模型。
 */
function buildJudge(config) {
  if (!config.judge) return { call: null, config: null, provider: '', model: '' }
  const provider = 'openai-compatible'
  const model = config.judgeModel || process.env.IA_EVAL_JUDGE_MODEL || ''
  const baseUrl = config.judgeBaseUrl || process.env.IA_EVAL_JUDGE_BASE_URL || ''
  const key = config.judgeKey || process.env.IA_EVAL_JUDGE_KEY || ''

  if (!model || !baseUrl || !key) {
    console.warn('[eval] 裁判配置不完整（需要 baseUrl/model/key），本次关闭裁判')
    return { call: null, config: null, provider: '', model: '' }
  }
  if (config.mode === 'live' && model === (config.targetModel || '')) {
    throw new Error(
      `裁判模型与被测模型相同（${model}）。这是明确禁止的：同模型自评会系统性偏向自己的文风。` +
        '请用 --judge-model 指向另一个模型。'
    )
  }

  const call = async (system, user) => {
    const response = await fetch(`${baseUrl.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${key}`
      },
      body: JSON.stringify({
        model,
        // 评分必须可复现：temperature 0 + 限量输出
        temperature: 0,
        max_tokens: 300,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user }
        ]
      })
    })
    if (!response.ok) {
      const body = await response.text()
      throw new Error(`裁判请求失败 (HTTP ${response.status}): ${body.slice(0, 200)}`)
    }
    const json = await response.json()
    const text = json?.choices?.[0]?.message?.content
    if (typeof text !== 'string') throw new Error('裁判返回体没有 content')
    return text
  }
  /**
   * runner 需要的是「怎么连裁判」的完整配置，不是闭包 ——
   * 因为 runner 内部要通过 `src/main/ai/index.ts` 的 callAIModel 走，
   * 这样才能复用项目自己的 provider 适配（ollama / claude / gemini 都能当裁判）。
   * call 仍保留给不需要走 provider 层的场景，两者指向同一处配置。
   */
  const connection = { provider, apiURL: baseUrl, apiKey: key, model }
  return { call, config: connection, provider, model }
}

/* ------------------------------------------------------------------ 主流程 */

async function main() {
  const args = parseArgs(process.argv)

  console.log(`[eval] 模式=${args.mode} runs=${args.runs} tag=${args.tag} 并发=${args.concurrency}`)

  const runner = loadTs('runner.ts')
  const report = loadTs('report.ts')

  const judge = buildJudge(args)

  /** 被测目标的 API 配置（live 模式必须；mock 模式忽略） */
  const target = {
    provider: 'deepseek',
    apiURL: args.targetBaseUrl || process.env.IA_EVAL_TARGET_BASE_URL || 'https://api.deepseek.com',
    apiKey: args.targetKey || process.env.IA_EVAL_TARGET_KEY || '',
    model: args.targetModel || process.env.IA_EVAL_TARGET_MODEL || 'deepseek-chat'
  }
  if (args.mode === 'live' && !target.apiKey) {
    throw new Error('live 模式需要被测模型的 key：--target-key= 或 env IA_EVAL_TARGET_KEY')
  }

  const baselineDir = path.join(EVAL_DIR, 'baselines')
  const reportsDir = path.join(EVAL_DIR, 'reports')

  /** 基线解析：显式 --compare 优先，否则自动找同名 tag 的基线 */
  let baseline = null
  const explicitCompare = args.compare ? path.resolve(EVAL_DIR, args.compare) : null
  if (explicitCompare) {
    baseline = runner.loadReport(explicitCompare)
    console.log(`[eval] 对比基线：${explicitCompare}`)
  } else {
    const auto = runner.baselinePath(baselineDir, args.tag)
    if (fs.existsSync(auto)) {
      baseline = runner.loadReport(auto)
      console.log(`[eval] 自动匹配到基线：${auto}`)
    } else {
      console.log('[eval] 未找到基线，本次将生成首版基线')
    }
  }

  const startedAt = Date.now()
  const candidate = await runner.runEvaluation({
    mode: args.mode,
    runs: args.runs,
    tag: args.tag,
    concurrency: args.concurrency,
    target,
    judge: judge.config,
    judgeEnabled: Boolean(judge.call),
    // 盲评要同时拿到两边答案，必须把基线报告传下去
    compareReport: baseline,
    /**
     * 前缀期望值必须来自**基线文件**：这样「改了静态前缀」才会在
     * kv-cache-frozen 门禁里真的红，而不是被同一次跑批内部的自洽掩盖。
     */
    expectedPrefix: baseline
      ? { sha: baseline.prefixSha256, chars: baseline.prefixChars }
      : undefined,
    log: (line) => console.log(`[eval] ${line}`)
  })
  candidate.startedAt = new Date(startedAt).toISOString()
  candidate.finishedAt = new Date().toISOString()

  const markdown = report.buildReport({
    candidate,
    baseline,
    pairwise: candidate.pairwise ?? []
  })

  fs.mkdirSync(reportsDir, { recursive: true })
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
  const reportPath = path.join(reportsDir, `diff-${stamp}.md`)
  fs.writeFileSync(reportPath, markdown, 'utf8')

  /**
   * 每次跑完都覆盖同名基线：tag 是「这一版」的标识，不是「这一次跑」的标识。
   * 顺序很重要——先存基线再打印路径，否则 saveReport 抛错时报告已经写了、
   * 基线却没落地，下次跑会误以为自己没有基线。
   */
  const baselineFile = runner.baselinePath(baselineDir, args.tag)
  fs.mkdirSync(baselineDir, { recursive: true })
  runner.saveReport(candidate, baselineFile)

  console.log('')
  console.log(markdown)
  console.log('')
  console.log(`[eval] 报告已写入 ${path.relative(PROJECT_DIR, reportPath)}`)
  console.log(`[eval] 基线已写入 ${path.relative(PROJECT_DIR, baselineFile)}`)

  if (candidate.metrics.blockerFailures > 0 || candidate.metrics.failedRecords > 0) {
    console.error(
      `[eval] 存在 blocker 失败 ${candidate.metrics.blockerFailures} 条 / 请求失败 ${candidate.metrics.failedRecords} 条`
    )
    process.exitCode = 1
  }
}

main().catch((error) => {
  console.error('[eval] 评测失败：', error instanceof Error ? error.stack || error.message : error)
  process.exitCode = 2
})
