#!/usr/bin/env node
/* eslint-disable */
/**
 * 知识库治理（任务 5）。
 *
 * 处理四类问题：
 *   1. **ASR 错词固化**：词条标题/正文里写着「全单」这种转写错误；
 *   2. **元话术固化**：正文开头写着「我按前端方向理解这道题，说的是全栈」——
 *      这是模型解释字幕错别字的痕迹，真人不会这么说；
 *   3. **技术栈前后矛盾**：正文写 Ant Design 5，而简历里的前端栈是
 *      React 18 + TypeScript + Vite + Zustand + TanStack Query + ECharts；
 *   4. **跨题复制粘贴**：210 条 Vitest / 256 帧 / Last-Event-ID /
 *      精确 selector 这几个锚点在十几条资料里反复出现，导致面试中逐字复读。
 *
 * 用法：
 *   node scripts/kb-governance.js            # 只报告，不写文件（默认）
 *   node scripts/kb-governance.js --apply    # 备份后写入
 *   node scripts/kb-governance.js --data <path>
 *
 * 安全约束：
 *   - 只做「替换 / 新增」，不删除任何词条；
 *   - `--apply` 前强制备份到 `<dataDir>/backup/`，备份失败就中止；
 *   - 幂等：跑第二遍不会再改动任何字节。
 */
const fs = require('fs')
const path = require('path')

const APPLY = process.argv.includes('--apply')
const FORCE = process.argv.includes('--force')

function argValue(flag, fallback) {
  const index = process.argv.indexOf(flag)
  if (index >= 0 && process.argv[index + 1]) return process.argv[index + 1]
  return fallback
}

/** 数据目录默认从 settings.json 读，和主进程用的是同一个来源 */
function resolveDataPath() {
  const explicit = argValue('--data', '')
  if (explicit) return path.resolve(explicit)
  const settingsPath = path.join(process.env.APPDATA || '', 'interview-assistant-win', 'settings.json')
  if (fs.existsSync(settingsPath)) {
    const settings = JSON.parse(fs.readFileSync(settingsPath, 'utf-8'))
    if (settings.dataDir) return path.join(settings.dataDir, 'interview-assistant.json')
  }
  return path.join(process.env.USERPROFILE || '', 'Documents', 'InterviewAssistantData', 'interview-assistant.json')
}

/* ------------------------------ 规则表 ------------------------------ */

/** ASR 错词 → 正确词（与 src/shared/queryNormalizer.ts 的字典同源） */
const HOTWORD_FIX = [
  ['全单', '全栈'],
  ['全站', '全栈'],
  ['拳战', '全栈'],
  ['瑞艾克特', 'React'],
  ['瑞克特', 'React'],
  ['维特', 'Vite'],
  ['兰格拉夫', 'LangGraph'],
  ['发斯特API', 'FastAPI']
]

/**
 * 元话术：解释「你说的那个词其实是……」。
 *
 * 必须整段删掉，而不是改写——这句话本身没有信息量，改写成
 * 「我理解是前端这块」仍然是在向面试官解释字幕。
 */
const META_COMMENTARY = [
  /^\s*我按[^。，]{0,16}方向理解这道题[，,]?\s*(说的是)?\s*[^。]{0,10}[。，,]?\s*/,
  /^\s*(您|你)说的是[^。]{0,12}吧[，,。]?\s*/,
  /^\s*我理解(您|你)问的是[^。]{0,20}[。，,]\s*/
]

/**
 * 技术栈矛盾：Ant Design 5 在简历里不存在。
 *
 * 这里不是简单删词，而是按上下文改写成「自建 UI 原子组件」——
 * 直接删会得到「底层基于封装UI原子组件」这种病句。
 */
const STACK_FIXES = [
  /**
   * 代码串在口语答案里没法念，面试官也听不懂。
   * 「finish_reason=length」一律换成它的中文含义，顺序从具体到宽泛：
   * 先处理「被…截断」「…的 Token 上限截断」这类带上下文的写法，
   * 否则会被通用规则替换成「被 截断标记 截断」这种病句。
   */
  [/被\s*finish_reason\s*(?:[=＝]|等于)\s*length\s*截断/gi, '被截断'],
  [
    /finish_reason\s*(?:[=＝]|等于)\s*length\s*的?\s*(?:Token\s*)?上限截断/gi,
    '输出触达长度上限的截断'
  ],
  [/finish_reason\s*[=＝]\s*length/gi, '输出触达长度上限的截断'],
  [/finish_reason\s*等于\s*length/gi, '输出触达长度上限的截断'],

  /**
   * 技术栈矛盾：简历里的前端栈没有组件库，词条里却写着 Ant Design 5。
   * 按上下文改写成「自建组件层」，而不是删词——删掉会留下「底层基于封装 UI 原子组件」。
   */
  [/React 18、Vite 5、Ant Design 5，状态用 Zustand/g, 'React 18、Vite 5，状态用 Zustand'],
  [/React 18、Vite 5、Ant Design 5、Zustand/g, 'React 18、Vite 5、Zustand'],
  [/底层基于\s*Ant Design 5\s*封装\s*UI\s*原子组件/g, '底层自建 UI 原子组件'],
  [/基于\s*Ant Design 5\s*封装/g, '自建'],
  [/\s*[、，,]\s*Ant Design 5/g, ''],
  [/Ant Design 5\s*[、，,]\s*/g, ''],
  [/Ant Design 5/g, '自建组件层'],
  [/\s*和\s*Ant Design\b/g, '和自建组件层'],
  [/Ant Design(?:\s*5)?/g, '自建组件层']
]

/**
 * 跨题复读锚点。
 *
 * `owners` 是允许保留原写法的词条（这条锚点在这里最自然、最该讲），
 * 其余词条一律换成不含精确数字/专名的说法。
 *
 * 为什么是「换说法」而不是「删句子」：删掉一句会让整段答案缺一环
 * （例如「为什么面前端岗」第二段只剩半句），而换说法只去掉
 * 那个会被逐字复述的锚点，语义还在。
 */
const ANCHOR_RULES = [
  {
    name: '210 条 Vitest',
    owners: [/控制台/],
    /**
     * 顺序即优先级：越具体的写法排越前。
     *
     * 先长后短是必须的——`/210\s*条/` 放前面会把「210 条 Vitest 组件测试」
     * 拆成「一批 Vitest 组件测试」，数字没了但重复感还在。
     */
    replacements: [
      [/210\s*条\s*Vitest\s*前端测试/g, '前端测试'],
      [/210\s*条\s*Vitest\s*(组件测试|边界测试|测试)/g, '一批前端单测'],
      [/210\s*条\s*前端\s*Vitest\s*测试?/g, '一批前端单测'],
      [/Vitest\s*210\s*条/g, 'Vitest 用例'],
      [/210\s*条\s*前端测试/g, '前端测试'],
      [/210\s*条\s*前端用例/g, '前端用例'],
      [/210\s*条\s*Vitest/g, '一批前端单测'],
      [/210\s*条/g, '一批']
    ]
  },
  {
    name: '256 帧环形缓冲',
    owners: [/^SSE断线续传怎么做$/],
    replacements: [
      // 「自研 256 帧、60 秒有界环形缓冲区」→「自研有界环形缓冲区」
      [/256\s*帧[、,，]\s*60\s*秒/g, '有界'],
      // 「最多 256 帧、最后发布后保留 60 秒」整段删掉，前文已经有「有界内存历史」
      [/最多\s*256\s*帧[，,、]?\s*(最后发布后)?\s*保留\s*60\s*秒/g, ''],
      [/上限\s*256\s*帧/g, '有界帧数上限'],
      [/超过?\s*256\s*帧/g, '超过阈值'],
      [/256\s*帧/g, '有界帧缓存']
    ]
  },
  {
    name: 'Last-Event-ID',
    owners: [/^SSE断线续传怎么做$/],
    replacements: [[/Last-Event-ID/g, '事件序号']]
  },
  {
    name: '精确 selector 订阅',
    owners: [/前端性能优化/],
    replacements: [
      [/精确\s*selector\s*订阅/g, '按字段订阅'],
      [/精确\s*selector/g, '按字段订阅']
    ]
  },
  {
    name: '2774 条 pytest',
    owners: [/多智能体协同项目/],
    replacements: [
      [/2774\s*条\s*pytest\s*(通过)?用例?/g, '后端用例'],
      [/2774\s*条/g, '一批']
    ]
  },
  {
    name: '42 轮跑批 / 8% 到 100%',
    owners: [/mcp工具项目/, /^MCP使用$/i],
    replacements: [
      [/42\s*轮/g, '多轮'],
      [/8%\s*(提升)?到\s*100%/g, '从很低提升到全覆盖']
    ]
  }
]

/**
 * 新增的差异化词条。
 *
 * 四道题原先在库里没有对应资料，只能靠 BM25 兜底——而兜底命中的是
 * 「前端性能优化」「你的缺点是什么」，答案自然串味。补齐之后：
 *   前端理解 → 分层认知；React 认识 → 声明式与重渲染；
 *   AI 产品与电商 → 流式与确定性；全栈理解 → 闭环能力。
 * 四条各自只讲一个角度，互不复用锚点。
 */
const CANONICAL_ENTRIES = [
  {
    title: '你对前端的理解',
    content:
      '我对前端的理解分三层。最底层是页面还原和交互细节，这是基本功，也是产品体验的地基；中间层是状态管理和工程化，决定代码能不能长期维护；最上层是性能和体验的量化治理，决定产品从可用到好用。\n\n放到 AI 产品上，最大的变量是流式：回答一帧一帧推过来，中间还会断线和截断，界面必须把思考中、输出中、被截断、重连补帧这几种状态都讲清楚，用户才不会以为卡死了。\n\n所以我不把前端当切图，它同时是体验和安全边界的一部分。'
  },
  {
    title: '你对 React 的认识',
    content:
      '我对 React 的认识核心是声明式 UI 加单向数据流。一次渲染就是状态到视图的纯函数映射，状态变了重新算要渲染什么，再通过虚拟 DOM 的差异比对只提交最小变更，所以性能优化的本质是减少不必要的重渲染。\n\n实践上有三条：组件按数据依赖拆细，让状态下沉到真正需要它的那一层；开销大的子组件做记忆化包裹，配合按字段订阅只订阅自己用到的部分；列表用稳定且唯一的键，避免下标复用错位。\n\n生态上我分工很明确：服务端状态交给 TanStack Query 管缓存、去重和失效，只有跨组件共享的客户端状态才放 Zustand。'
  },
  {
    title: 'AI 产品前端和电商前端的区别',
    content:
      '最大的区别是 AI 产品要处理不确定的、流式的、长耗时的输出，而电商前端处理的是确定的结构化数据。电商拿到订单列表，字段固定、一次返回，渲染完就结束；AI 产品的回答是一帧一帧推过来的，中间还会断线、被截断、失败。\n\n机制上最关键的是流式状态机：每推一帧要能区分思考中、正在输出、被截断、重连补帧，每种状态都有明确的界面反馈，被截断要告诉用户内容不完整并给重试入口。\n\n第二点是防幻觉靠确定性兜底，输出不能直接信，要用物理校验拦掉截断产物，前端只渲染校验通过的合法状态。'
  },
  {
    title: '你对全栈的理解',
    content:
      '我理解的全栈不是前后端都能写，而是能独立把一条业务闭环打通，从接口契约、数据建模一直做到界面呈现和线上排查。\n\n我的底气主要来自后端和协议层：Python 和 FastAPI 异步我独立写过生产级的东西，PostgreSQL 的迁移和事务设计也是自己做，任务态和审计流收敛在单一事务源里。\n\n前端这边我独立交付过两个 React 控制台，流式断线续传、图表可视化和组件测试都是自己写的。所以我理解的链路是接口契约怎么定、状态怎么同步、异常怎么排查，这三段能自己闭环。短板是高并发流量治理和多租户权限体系，需要在团队里补。'
  }
]

/* ------------------------------ 执行 ------------------------------ */

function fixHotwords(text) {
  let out = text
  let hits = 0
  for (const [from, to] of HOTWORD_FIX) {
    if (!out.includes(from)) continue
    const before = out
    out = out.split(from).join(to)
    if (out !== before) hits += 1
  }
  return { text: out, hits }
}

function stripMeta(text) {
  let out = text
  let hits = 0
  for (const pattern of META_COMMENTARY) {
    const next = out.replace(pattern, '')
    if (next !== out) {
      hits += 1
      out = next
    }
  }
  return { text: out, hits }
}

function fixStack(text) {
  let out = text
  let hits = 0
  for (const [pattern, replacement] of STACK_FIXES) {
    const next = out.replace(pattern, replacement)
    if (next !== out) {
      hits += 1
      out = next
    }
  }
  return { text: out, hits }
}

function dedupeAnchors(title, text) {
  let out = text
  const touched = []
  for (const rule of ANCHOR_RULES) {
    if (rule.owners.some((owner) => owner.test(title))) continue
    let changed = false
    for (const [pattern, replacement] of rule.replacements) {
      const next = out.replace(pattern, replacement)
      if (next !== out) {
        changed = true
        out = next
      }
    }
    if (changed) touched.push(rule.name)
  }
  return { text: out, touched }
}

/**
 * 收尾整理。
 *
 * 只做三件事，且都是「替换后残留」的清理：
 *   1. 连写的顿号/逗号（删除一段话后常留下 `，，`）；
 *   2. 行首悬空标点；
 *   3. 3 个以上连续空行。
 *
 * 刻意**不**压缩行内空格、不 trim 整段：词条里含代码块和缩进，
 * 一次全局 `\s{2,}` 就会把 `python -m src...   # 注释` 改成单空格，
 * 也会把首行的空行吃掉，让本来不该变的词条产生无意义 diff。
 */
function tidy(text) {
  return text
    .replace(/[、，,]{2,}/g, '，')
    .replace(/^[、，,]+/, '')
}

/**
 * 应用是否正在运行。
 *
 * 这一步不是洁癖：`Database` 在启动时把整份数据读进内存，之后任何一次改动
 * （新会话、新词条、甚至一次自动落盘）都会把**内存里的旧副本**整份写回，
 * 把脚本刚改好的内容覆盖掉。2026-11-09 实测：19:46 治理完成，20:05 被运行中的
 * 应用整份覆盖，`Ant Design 5`、`256 帧` 和新加的 4 条词条全部消失。
 *
 * 所以默认拒绝执行，让人先关应用；确实要覆盖就加 --force，并自己承担
 * 「应用再保存一次就白改」的后果。
 */
function isAppRunning() {
  try {
    const { execSync } = require('child_process')
    const out = execSync('tasklist /FI "IMAGENAME eq InterviewAssistant.exe" /NH', {
      encoding: 'utf-8',
      windowsHide: true
    })
    return /InterviewAssistant\.exe/i.test(out)
  } catch {
    return false
  }
}

function main() {
  if (APPLY && isAppRunning() && !FORCE) {
    console.error('检测到 InterviewAssistant.exe 正在运行。')
    console.error('应用会把内存里的旧数据整份写回，覆盖本脚本的改动。')
    console.error('请先退出应用，再执行：node scripts/kb-governance.js --apply')
    console.error('（确实要在运行状态下写入，加 --force，但应用下次保存会覆盖）')
    process.exit(1)
  }
  const dataPath = resolveDataPath()
  if (!fs.existsSync(dataPath)) {
    console.error(`找不到数据文件：${dataPath}`)
    process.exit(1)
  }
  const raw = fs.readFileSync(dataPath, 'utf-8')
  const data = JSON.parse(raw)

  const report = { hotword: [], meta: [], stack: [], anchors: [], added: [], total: 0 }
  let changedEntries = 0

  for (const kb of data.knowledgeBases || []) {
    for (const entry of kb.entries || []) {
      const originalTitle = String(entry.title || '')
      const originalContent = String(entry.content || '')
      let title = originalTitle
      let content = originalContent

      const titleFix = fixHotwords(title)
      title = titleFix.text
      if (titleFix.hits) report.hotword.push(`[标题] ${originalTitle} → ${title}`)

      const bodyFix = fixHotwords(content)
      content = bodyFix.text
      if (bodyFix.hits) report.hotword.push(`[正文] ${title}（${bodyFix.hits} 处）`)

      const metaFix = stripMeta(content)
      content = metaFix.text
      if (metaFix.hits) report.meta.push(title)

      const stackFix = fixStack(content)
      content = stackFix.text
      if (stackFix.hits) report.stack.push(title)

      const anchorFix = dedupeAnchors(title, content)
      content = anchorFix.text
      if (anchorFix.touched.length) {
        report.anchors.push(`${title}：${anchorFix.touched.join('、')}`)
      }

      content = tidy(content)

      if (title !== originalTitle || content !== originalContent) {
        entry.title = title
        entry.content = content
        entry.updatedAt = Date.now()
        changedEntries += 1
      }
    }
  }

  // 补齐缺失的差异化词条：只在**所有库**都没有同名/同义条时新增
  const existing = new Set()
  for (const kb of data.knowledgeBases || []) {
    for (const entry of kb.entries || []) {
      existing.add(String(entry.title || '').replace(/\s/g, ''))
    }
  }
  const targetKb = (data.knowledgeBases || [])[0]
  if (targetKb) {
    for (const seed of CANONICAL_ENTRIES) {
      if (existing.has(seed.title.replace(/\s/g, ''))) continue
      targetKb.entries.push({
        id: `gov-${Buffer.from(seed.title).toString('hex').slice(0, 16)}`,
        title: seed.title,
        content: seed.content,
        aliases: [],
        source: 'manual',
        createdAt: Date.now(),
        updatedAt: Date.now(),
        isEnabled: true
      })
      report.added.push(seed.title)
      changedEntries += 1
    }
  }

  report.total = changedEntries

  console.log('=== 知识库治理报告 ===')
  console.log(`数据文件：${dataPath}`)
  console.log(`词条总数：${(data.knowledgeBases || []).reduce((sum, kb) => sum + (kb.entries || []).length, 0)}`)
  console.log(`需要改动：${changedEntries} 条\n`)
  const section = (label, items) => {
    console.log(`${label}（${items.length}）`)
    for (const item of items.slice(0, 40)) console.log(`  - ${item}`)
    if (items.length > 40) console.log(`  … 另有 ${items.length - 40} 条`)
  }
  section('ASR 错词修正', report.hotword)
  section('元话术清理', report.meta)
  section('代码串 / 技术栈统一', report.stack)
  section('跨题锚点换说法', report.anchors)
  section('新增差异化词条', report.added)

  if (!APPLY) {
    console.log('\n（只报告，未写文件。加 --apply 执行）')
    return
  }
  if (!changedEntries) {
    console.log('\n没有需要改动的内容，跳过写盘。')
    return
  }

  const backupDir = path.join(path.dirname(dataPath), 'backup')
  fs.mkdirSync(backupDir, { recursive: true })
  const stamp = new Date().toISOString().replace(/[-:]/g, '').slice(0, 15)
  const backupPath = path.join(backupDir, `interview-assistant.${stamp}.json`)
  fs.copyFileSync(dataPath, backupPath)
  if (!fs.existsSync(backupPath)) {
    console.error('备份失败，已中止写入')
    process.exit(1)
  }
  console.log(`\n已备份：${backupPath}`)

  const tmp = `${dataPath}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf-8')
  fs.renameSync(tmp, dataPath)
  console.log(`已写入：${dataPath}`)
}

main()
