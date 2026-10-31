/* eslint-disable */
/**
 * 真实简历 · 23 题无知识库压力测试。
 *
 * 目的：把用户真实简历注入会话 context，activeKBIds 为空，逐题走真实 ai:ask，
 * 再用软件自带 mock:evaluate 做四维评分。输出 JSON 供人工复核。
 *
 * 用法（项目根目录）：
 *   node _qa/manual/real-resume-23q.cjs --resume path/to/resume.txt
 *
 * resume.txt 用 UTF-8；可先用 pdftotext / PyMuPDF 从 PDF 抽出。临时文件不要提交。
 *
 * 隐私：
 *   - 简历只从 --resume 指定的本地文本读取，写入临时进程内存；不写进报告；
 *   - 手机号/邮箱在进入 context 和报告前替换为脱敏标记；
 *   - 报告只保留简历 SHA-256 前 12 位，便于确认同一份简历；
 *   - 使用复制的真实 profile（加密 Key）与临时 dataDir，不碰真实知识库/历史。
 *
 * 会产生真实 API 费用：23 次回答 + 23 次评分。
 */
const crypto = require('crypto')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { _electron: electron } = require('playwright')

const PROJECT_ROOT = path.resolve(__dirname, '../..')
const MAIN_ENTRY = path.join(PROJECT_ROOT, 'out', 'main', 'index.js')
const DEFAULT_OUT = path.join(PROJECT_ROOT, '_qa', 'data', 'real-resume-23q.json')

const ROLE = 'AI Agent 开发工程师'
const JD =
  '负责多 Agent 系统的架构设计、工具编排、RAG 知识库、权限隔离与稳定性；要求熟悉 LangGraph、Python、RAG、MySQL/Redis。'

/**
 * mode:
 *  - resume：按简历里的 Trinity/TideShift 事实回答
 *  - design：简历没有对应实绩，题目明确写成「如果上生产/迁移」的设计题
 *  - algorithm：通用算法题
 */
const QUESTIONS = [
  {
    id: 1,
    mode: 'resume',
    question:
      '先介绍一下你简历里的 Trinity 多 Agent 协作与 RAG 评测平台：整体架构是什么样？Planner、Executor、Reviewer 的职责怎么划分，为什么拆成三个角色而不是一个大的 Agent？'
  },
  {
    id: 2,
    mode: 'resume',
    question:
      'Trinity 里 Agent 之间怎么通信、委派任务？是同步调用还是异步任务？你当时是怎么选型的？'
  },
  {
    id: 3,
    mode: 'resume',
    question:
      'Trinity 面向的核心痛点是什么？相比直接让大模型单轮回答，多 Agent 方案解决了哪些原生问题？'
  },
  {
    id: 4,
    mode: 'resume',
    question:
      'Trinity 里怎么控制多个 Agent 的权限？比如 Executor 只能只读查数、不能改库，你是怎么做到权限隔离的？'
  },
  {
    id: 5,
    mode: 'resume',
    question:
      '你用 LangGraph 编排 Trinity 时设计了哪些节点、边？什么时候路由到 Executor、什么时候进 Reviewer，路由判断逻辑怎么实现？'
  },
  {
    id: 6,
    mode: 'resume',
    question:
      'Trinity 的多轮会话记忆怎么设计？哪些信息放短期上下文、哪些持久化到数据库？会不会出现上下文膨胀，怎么压缩？'
  },
  {
    id: 7,
    mode: 'resume',
    question:
      'Trinity 里的工具怎么注册、校验、调用？如果工具超时、返回脏数据，你的容错策略是什么？'
  },
  {
    id: 8,
    mode: 'resume',
    question:
      '如果两个 Agent 并行执行任务，同时修改同一条会话/任务状态或同一份知识库文档，会不会冲突？你怎么处理并发修改？'
  },
  {
    id: 9,
    mode: 'resume',
    question:
      'Trinity 里怎么判断一个 Agent 任务失败？失败后是重试、降级还是人工接管？重试次数和退避策略怎么设计？'
  },
  {
    id: 10,
    mode: 'resume',
    question:
      'Trinity 怎么防止 Agent 越权调用工具、编造不存在的接口？你的 Tool Schema 和只读边界具体怎么做的？'
  },
  {
    id: 11,
    mode: 'resume',
    question:
      'Trinity 的知识库入库流程是什么？文档 Chunk 和 Overlap 怎么选，为什么？有没有做过分片策略对比？'
  },
  {
    id: 12,
    mode: 'resume',
    question:
      'Trinity 的检索链路是向量召回 → Rerank → 上下文组装；在多 Agent 场景下，这和普通单 Agent RAG 有什么不一样？'
  },
  {
    id: 13,
    mode: 'design',
    question:
      '如果 Trinity 的知识库要支持员工上传新文件、删除旧文档，怎么保证向量库和 SQLite 元数据一致？会不会出现脏检索？'
  },
  {
    id: 14,
    mode: 'design',
    question:
      '如果要把 Trinity 的 SQLite 元数据表迁到 MySQL，你会保留哪些核心表（会话表、任务表、文档元数据表）？核心字段和索引怎么设计？'
  },
  {
    id: 15,
    mode: 'design',
    question:
      '如果 Trinity 上生产、引入 Redis，它适合承担哪些角色：缓存、任务状态、会话锁、限流？讲一个场景，以及过期和淘汰策略。'
  },
  {
    id: 16,
    mode: 'design',
    question:
      '如果多 Agent 任务状态存在 MySQL、Redis 做状态缓存，怎么解决缓存和 DB 不一致？双写还是延迟删？有什么风险？'
  },
  {
    id: 17,
    mode: 'design',
    question:
      '如果系统访问上涨，大量用户同时发起 Agent 任务，数据库 CPU 打满，你会从哪几个方向优化？'
  },
  {
    id: 18,
    mode: 'design',
    question:
      'Trinity 上生产后，你会怎么做限流和熔断？是针对用户粒度，还是针对 Agent 工具调用、LLM 接口粒度？'
  },
  {
    id: 19,
    mode: 'design',
    question:
      '任务表数据量大之后，你会考虑分表吗？分表依据是什么，跨分表查询 Agent 任务记录怎么处理？'
  },
  {
    id: 20,
    mode: 'resume',
    question:
      '你怎么评估 Trinity 这套多 Agent 系统的效果？有没有评测集？指标是什么（任务完成率、幻觉率、耗时、Token 消耗）？'
  },
  {
    id: 21,
    mode: 'resume',
    question: 'Trinity 目前最大的短板是什么？如果给你两周迭代，你优先优化哪个地方？'
  },
  {
    id: 22,
    mode: 'resume',
    question:
      '如果要把 MCP 接入 Trinity，你打算怎么改？MCP 会给这套系统带来什么收益？'
  },
  {
    id: 23,
    mode: 'algorithm',
    question:
      '算法题：给你一个整数数组 nums，找出一个子数组，子数组元素和最大，返回这个最大子数组和。'
  }
]

function argValue(name, fallback) {
  const index = process.argv.indexOf(name)
  if (index === -1) return fallback
  const value = process.argv[index + 1]
  return value && !value.startsWith('--') ? value : fallback
}

function cleanEnv() {
  const env = {}
  for (const [key, value] of Object.entries(process.env)) {
    if (key.startsWith('WORKBUDDY_') || key.startsWith('CODEBUDDY_')) continue
    if (key === 'ELECTRON_RUN_AS_NODE' || key === 'NODE_OPTIONS') continue
    if (value === undefined) continue
    env[key] = value
  }
  return env
}

function sanitizeText(text, phone, email) {
  let out = String(text ?? '')
  if (phone) out = out.replaceAll(phone, '[手机已脱敏]')
  if (email) out = out.replaceAll(email, '[邮箱已脱敏]')
  return out
}

async function waitForMainPage(app) {
  const deadline = Date.now() + 60_000
  while (Date.now() < deadline) {
    for (const page of app.windows()) {
      if (page.url().includes('index.html')) return page
    }
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
  throw new Error('主窗口未出现')
}

function copyIfExists(from, to) {
  if (fs.existsSync(from)) fs.copyFileSync(from, to)
}

function writeReport(outPath, report) {
  fs.writeFileSync(outPath, JSON.stringify(report, null, 2), 'utf-8')
}

function summarize(items) {
  const scored = items.filter((item) => item.evaluation && typeof item.evaluation.score === 'number')
  const average = (key) => {
    if (scored.length === 0) return null
    const sum = scored.reduce((acc, item) => acc + Number(item.evaluation[key] ?? 0), 0)
    return Math.round((sum / scored.length) * 10) / 10
  }
  const dimAverage = (key) => {
    if (scored.length === 0) return null
    const sum = scored.reduce((acc, item) => acc + Number(item.evaluation.dimensions?.[key] ?? 0), 0)
    return Math.round((sum / scored.length) * 10) / 10
  }
  return {
    total: items.length,
    scored: scored.length,
    avgScore: average('score'),
    avgDimensions: {
      content: dimAverage('content'),
      structure: dimAverage('structure'),
      specificity: dimAverage('specificity'),
      fit: dimAverage('fit')
    },
    avgAnswerChars:
      items.length === 0
        ? null
        : Math.round(items.reduce((acc, item) => acc + item.answerChars, 0) / items.length)
  }
}

async function main() {
  const resumePath = argValue('--resume', '')
  const outPath = argValue('--out', DEFAULT_OUT)
  const onlyArg = argValue('--only', '')
  const only = new Set(
    onlyArg
      .split(',')
      .map((value) => Number(value.trim()))
      .filter((value) => Number.isInteger(value) && value > 0)
  )
  const selectedQuestions = only.size > 0 ? QUESTIONS.filter((item) => only.has(item.id)) : QUESTIONS
  if (!resumePath || !fs.existsSync(resumePath)) {
    throw new Error('缺少 --resume <txt>：请先把简历 PDF 转成 UTF-8 文本')
  }
  if (selectedQuestions.length === 0) throw new Error('--only 没有匹配到题号')

  const rawResume = fs.readFileSync(resumePath, 'utf-8')
  const phone = rawResume.match(/1[3-9]\d{9}/)?.[0] ?? ''
  const email = rawResume.match(/[\w.+-]+@[\w.-]+\.\w+/)?.[0] ?? ''
  const resume = sanitizeText(
    rawResume.replace(/^===== PAGE \d+ =====$/gm, ''),
    phone,
    email
  ).trim()
  const resumeHash = crypto.createHash('sha256').update(resume).digest('hex').slice(0, 12)

  const appData = process.env.APPDATA
  if (!appData) throw new Error('找不到 APPDATA')
  const sourceProfile = path.join(appData, 'interview-assistant-win')
  if (!fs.existsSync(path.join(sourceProfile, 'secrets.json'))) {
    throw new Error('真实 profile 没有 secrets.json，无法调用真实 API')
  }

  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ia-resume-23q-'))
  const userData = path.join(tempRoot, 'userData')
  const dataDir = path.join(tempRoot, 'data')
  fs.mkdirSync(userData, { recursive: true })
  fs.mkdirSync(dataDir, { recursive: true })

  const sourceSettings = JSON.parse(
    fs.readFileSync(path.join(sourceProfile, 'settings.json'), 'utf-8')
  )
  const settings = {
    ...sourceSettings,
    dataDir,
    screenshotShortcut: '',
    asrShortcuts: { microphone: '', system: '', mute: '' },
    hiddenFromScreenCapture: false,
    searchProvider: 'off'
  }
  fs.writeFileSync(
    path.join(userData, 'settings.json'),
    JSON.stringify(settings, null, 2),
    'utf-8'
  )
  copyIfExists(path.join(sourceProfile, 'secrets.json'), path.join(userData, 'secrets.json'))
  copyIfExists(path.join(sourceProfile, 'Local State'), path.join(userData, 'Local State'))

  const context = [
    `目标岗位：${ROLE}`,
    `岗位描述：${JD}`,
    '候选人简历：',
    resume
  ].join('\n\n')

  const report = {
    generatedAt: new Date().toISOString(),
    provider: settings.apiProvider,
    role: ROLE,
    jd: JD,
    resumeHash,
    knowledgeBase: 'none',
    connection: '',
    items: []
  }
  let app = null

  try {
    app = await electron.launch({
      executablePath: String(require('electron')).trim(),
      args: [MAIN_ENTRY, `--user-data-dir=${userData}`],
      cwd: PROJECT_ROOT,
      env: cleanEnv(),
      timeout: 60_000
    })

    const main = await waitForMainPage(app)
    main.setDefaultTimeout(180_000)
    await main.waitForSelector('[data-testid="nav-setup"]', { timeout: 60_000 })

    const connection = await main.evaluate(() => window.api.ai.testConnection())
    report.connection = String(connection)
    if (!String(connection).includes('连接成功')) {
      throw new Error(`真实 API 连接失败: ${connection}`)
    }

    const session = await main.evaluate(
      async ({ role, contextText }) =>
        window.api.session.create({
          title: '真实简历 · 23 题无知识库测试',
          role,
          context: contextText,
          activeKBIds: [],
          kind: 'formal'
        }),
      { role: ROLE, contextText: context }
    )

    for (const item of selectedQuestions) {
      const startedAt = Date.now()
      let answer = ''
      let turnId = ''
      let askError = ''
      try {
        const askResult = await main.evaluate(
          async ({ sessionId, question, requestId }) =>
            window.api.ai.ask({
              requestId,
              sessionId,
              question,
              saveTurn: true
            }),
          { sessionId: session.id, question: item.question, requestId: `resume-q${item.id}` }
        )
        answer = sanitizeText(String(askResult?.text ?? ''), phone, email)
        turnId = String(askResult?.turnId ?? '')
      } catch (error) {
        askError = sanitizeText(error instanceof Error ? error.message : String(error), phone, email)
      }
      const answerMs = Date.now() - startedAt

      let evaluation = null
      let evalError = ''
      const evalStartedAt = Date.now()
      if (answer && turnId) {
        try {
          const evalResult = await main.evaluate(
            async ({ sessionId, turnId: id, answerText }) =>
              window.api.mock.evaluate({ sessionId, turnId: id, answer: answerText }),
            { sessionId: session.id, turnId, answerText: answer }
          )
          if (evalResult?.ok && evalResult.evaluation) {
            evaluation = {
              score: Number(evalResult.evaluation.score ?? 0),
              dimensions: evalResult.evaluation.dimensions,
              feedback: sanitizeText(evalResult.evaluation.feedback ?? '', phone, email),
              suggestedAnswer: sanitizeText(
                evalResult.evaluation.suggestedAnswer ?? '',
                phone,
                email
              )
            }
          } else {
            evalError = sanitizeText(
              String(evalResult?.error ?? '评分未返回'),
              phone,
              email
            )
          }
        } catch (error) {
          evalError = sanitizeText(error instanceof Error ? error.message : String(error), phone, email)
        }
      } else if (!answer) {
        evalError = '没有答案，跳过评分'
      }
      const evalMs = Date.now() - evalStartedAt

      let kbMatched = false
      try {
        const sessions = await main.evaluate(async () => window.api.session.list())
        const saved = sessions.find((entry) => entry.id === session.id)
        const turn = saved?.turns?.find((entry) => entry.id === turnId)
        kbMatched = Boolean(turn?.kbMatched)
      } catch {
        /* ignore */
      }

      report.items.push({
        id: item.id,
        mode: item.mode,
        question: item.question,
        answer,
        answerChars: answer.length,
        kbMatched,
        turnId,
        answerMs,
        evalMs,
        askError,
        evalError,
        evaluation
      })
      writeReport(outPath, { ...report, summary: summarize(report.items) })
      console.log(
        `[${item.id}/${selectedQuestions.length}] mode=${item.mode} score=${evaluation?.score ?? '-'} chars=${answer.length} ` +
          `ask=${answerMs}ms eval=${evalMs}ms${askError ? ` askError=${askError}` : ''}${evalError ? ` evalError=${evalError}` : ''}`
      )
    }

    report.summary = summarize(report.items)
    writeReport(outPath, report)
    console.log(
      `[real-resume-23q] done scored=${report.summary.scored}/${report.summary.total} ` +
        `avg=${report.summary.avgScore} chars=${report.summary.avgAnswerChars}`
    )
    console.log(`[real-resume-23q] report: ${path.relative(PROJECT_ROOT, outPath)}`)
  } catch (error) {
    report.error = sanitizeText(error instanceof Error ? error.message : String(error), phone, email)
    writeReport(outPath, report)
    console.error(`[real-resume-23q] FAILED: ${report.error}`)
    process.exitCode = 1
  } finally {
    if (app) {
      try {
        await app.close()
      } catch {
        /* ignore */
      }
    }
    try {
      fs.rmSync(tempRoot, { recursive: true, force: true })
    } catch {
      /* 临时目录被占用时留给系统清理 */
    }
  }
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
