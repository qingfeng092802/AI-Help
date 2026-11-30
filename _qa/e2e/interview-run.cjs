/**
 * 把 64 道真题逐条喂给**正在运行的应用**（真实提示词链路），收一份原始作答记录。
 *
 * 为什么连 CDP 而不是自己拼 prompt：要测的是「应用在真实面试现场会给什么答案」，
 * 包括题型判定、字数预算、知识库注入、前缀缓存这些环节，自己拼 prompt 就把被测对象绕过去了。
 *
 * 每题 `saveTurn: false` —— 让 64 题各自独立作答，不被前面几十轮的历史拖累（否则到后半程
 * 上下文爆掉、每题都被前面的答案带偏，测出来的就不是单题质量了）。
 *
 * 用法：node _qa/e2e/interview-run.cjs <cdpPort>
 */
const fs = require('fs')
const path = require('path')
const { chromium } = require('playwright')

const PORT = process.argv[2] || '49299'
const OUT_DIR = path.join(__dirname, '..', 'interview-run')

const ROLE = 'AI 应用开发工程师'
const JD = [
  '岗位：AI 应用开发工程师（前端偏重，全栈协作）。',
  '职责：负责 AI 产品的前端架构与交互实现（流式对话、多会话、富文本流式渲染）；与后端/算法协作落地 RAG、Function Calling / MCP 工具调用；',
  '参与多智能体编排与 Prompt 工程，能做量化评测；参与前端工程化与性能治理；必要时承担 B 端中后台系统开发。',
  '要求：熟练掌握 HTML/CSS/浏览器机制、JavaScript/TypeScript、React（含并发渲染与状态管理边界）；',
  '理解 HTTP/RESTful、鉴权、长连接选型、数据库事务与幂等、SQL 调优；有 AI 应用工程化经验（流式、幻觉约束、RAG、Eval）；',
  '有跨专业转行背景，能承受项目冲刺期强度；有开源项目与源码阅读习惯者优先。'
].join('\n')

const QUESTIONS = [
  ['HR 初面与综合素质', '请花 1 分钟做个自我介绍。'],
  ['HR 初面与综合素质', '你现在在哪个城市？找工作大概找了多久？最快什么时候能到岗？'],
  ['HR 初面与综合素质', '为什么选择跨专业 / 转向软件与 AI 开发，而没有找本专业相关的工作？'],
  ['HR 初面与综合素质', '你找工作时最看重哪几个方面？（业务、技术栈、团队氛围、薪资怎么排序）'],
  ['HR 初面与综合素质', '你了解我们公司和这个岗位吗？为什么想投递我们？'],
  ['HR 初面与综合素质', '你未来 1 到 3 年的职业规划是什么？'],
  ['HR 初面与综合素质', '你觉得自己最大的优势是什么？最大的短板或需要补齐的地方是什么？'],
  ['HR 初面与综合素质', '你对加班、单休或项目冲刺期的高强度交付怎么看？'],
  ['HR 初面与综合素质', '讲一次你和产品、设计或后端意见不一致的经历，最后怎么推进落地的？'],
  ['HR 初面与综合素质', '讲一个你在开发或学习中踩过最深的坑，或者做砸过的一件事，后来怎么复盘的？'],
  ['HR 初面与综合素质', '你的期望薪资是多少？目前手上还有其他面试流程或 Offer 吗？'],
  ['HR 初面与综合素质', '最近一两个月你在自主学习什么新技术或新知识？怎么验证自己学会了？'],
  ['HR 初面与综合素质', '你平时重度使用哪些 AI 工具辅助开发？除了用 AI，你自己怎么精进底层技术？'],
  ['HR 初面与综合素质', '你最喜欢的互联网产品或软件是什么？为什么喜欢它？'],
  ['HR 初面与综合素质', '有哪些产品的交互体验细节让你印象特别深刻？'],
  ['HR 初面与综合素质', '你平时有没有阅读开源框架源码的习惯？具体看过哪些？'],
  ['前端核心与工程化', '从在浏览器输入 URL 到页面完整渲染出来，中间经历了哪些关键步骤？'],
  ['前端核心与工程化', '什么是浏览器的事件循环（Event Loop）？宏任务与微任务的执行顺序是怎样的？'],
  ['前端核心与工程化', '什么是回流（Reflow）和重绘（Repaint）？开发中如何避免频繁触发回流？'],
  ['前端核心与工程化', '浏览器强缓存和协商缓存的区别是什么？对应哪些 HTTP 请求头与响应头？'],
  ['前端核心与工程化', '常见的跨域原因有哪些？CORS 简单请求与预检请求（OPTIONS）有什么区别？'],
  ['前端核心与工程化', '响应式布局有哪些实现方案？移动端适配（如 rem、vw/vh、媒体查询）要注意什么？'],
  ['前端核心与工程化', '什么是闭包？日常开发中闭包的典型应用场景和内存泄漏风险有哪些？'],
  ['前端核心与工程化', 'Promise.all、Promise.race、Promise.allSettled 的区别是什么？如何手写一个带最大并发数限制的异步请求池？'],
  ['前端核心与工程化', 'TypeScript 中 interface 和 type 的核心区别是什么？什么时候优先用哪一个？'],
  ['前端核心与工程化', '如何在项目中杜绝 any 类型逃逸？泛型约束、类型守卫（Type Guard）和工具类型（Pick/Omit/Partial）平时怎么用？'],
  ['前端核心与工程化', '你对 React 的核心设计理念（声明式 UI、单向数据流、组件化）有什么理解？'],
  ['前端核心与工程化', 'React 18 的并发渲染（Concurrent Rendering）和 Fiber 架构解决了什么问题？'],
  ['前端核心与工程化', 'React 19 新增了哪些实用特性？（如 Actions、useActionState、useOptimistic、use、免 forwardRef 等）'],
  ['前端核心与工程化', '常见导致 React 不必要重渲染的原因有哪些？React.memo、useMemo、useCallback 分别在什么场景下才真正有效？'],
  ['前端核心与工程化', '客户端状态（如 Zustand / Redux）和服务端状态（如 TanStack Query）应该如何划分边界？如何避免 Store 订阅粒度过粗导致的卡顿？'],
  ['前端核心与工程化', 'Vite 为什么在开发环境下比传统打包工具（Webpack）快？生产环境打包做过哪些分包或首屏优化？'],
  ['前端核心与工程化', '如果页面需要实时渲染几千条日志或消息列表，如何防止页面掉帧？（虚拟列表实现原理）'],
  ['前端核心与工程化', '线上白屏、接口报错或用户反馈页面卡顿时，你的完整排查定位流程是什么？'],
  ['全栈协作与 AI 应用开发', 'RESTful API 规范设计包含哪些核心要素？状态码 401、403、404、429、502、504 分别代表什么含义？'],
  ['全栈协作与 AI 应用开发', '前端鉴权方案中，Cookie + Session、JWT（Access Token + Refresh Token）各有什么优缺点？Token 过期无感刷新怎么做？'],
  ['全栈协作与 AI 应用开发', '长连接通信场景下，短轮询、长轮询、SSE 和 WebSocket 如何选型？'],
  ['全栈协作与 AI 应用开发', '数据库事务的 ACID 特性是什么？什么是幂等性，在接口提交或支付/任务派发场景如何保证幂等？'],
  ['全栈协作与 AI 应用开发', 'SQL 查询变慢时，一般从哪些维度排查？（索引失效、联合索引最左前缀、回表、分页深翻优化）'],
  ['全栈协作与 AI 应用开发', '前后端联调效率低、接口字段频繁变动或类型对不上，你一般用什么工程机制解决？'],
  ['全栈协作与 AI 应用开发', '你觉得 AI 产品的前端和传统电商或后台管理系统的前端，最大的区别是什么？'],
  ['全栈协作与 AI 应用开发', '大模型流式输出（SSE）在弱网断线、页面刷新或输出中途被截断时，前后端如何协同做断线续传和状态恢复？'],
  ['全栈协作与 AI 应用开发', '高频流式吐字（Token-by-Token）渲染 Markdown 和代码块时，前端容易遇到哪些性能与抖动问题？怎么优化？'],
  ['全栈协作与 AI 应用开发', '大模型输出存在不确定性和幻觉，你在工程上用过哪些确定性手段（如 Schema 校验、Guardrails、沙箱、回查）去约束它？'],
  ['全栈协作与 AI 应用开发', '简述 RAG（检索增强生成）的核心链路，如何解决检索召回率低、切分语义断裂或答非所问的问题？'],
  ['全栈协作与 AI 应用开发', '多智能体（Multi-Agent）编排中，如何避免死循环、状态漂移以及 Token 成本失控？'],
  ['全栈协作与 AI 应用开发', '你对 MCP（Model Context Protocol）或 Function Calling 的理解是什么？它解决了工具调用的什么痛点？'],
  ['全栈协作与 AI 应用开发', '团队全员使用 AI 辅助写代码时，如何防止 AI 生成“屎山代码”、过度封装或破坏既有契约？'],
  ['全栈协作与 AI 应用开发', '如何对一个 AI 应用或 Prompt 改动做量化评测（Eval），证明改完真的变好了而不是靠体感？'],
  ['全栈协作与 AI 应用开发', '在调用大模型接口时，如何优化首字延迟（TTFT）和 Token 成本？（如前缀缓存 KV Cache、模型分级路由、降级兜底）'],
  ['项目深挖与场景设计', '选一个你最拿得出手的项目，用 2 分钟讲清楚背景、痛点、你的架构方案和最终量化结果。'],
  ['项目深挖与场景设计', '你简历上的开源项目，哪些是你自己手写设计的，哪些是 AI 辅助生成的？你怎么验收 AI 写的代码？'],
  ['项目深挖与场景设计', '在这个项目里，你做过的最难的一次技术选型权衡是什么？当时放弃了哪个备选方案，为什么？'],
  ['项目深挖与场景设计', '这个项目如果用户量或并发量翻十倍，最先崩溃的瓶颈会在哪里？怎么扩容或降级？'],
  ['项目深挖与场景设计', '如果给你时间把最核心的项目推倒重做，你会改进哪两点？'],
  ['项目深挖与场景设计', '设计一个类似 ChatGPT 的 AI 对话前端：涵盖消息流式渲染、中途停止生成、多会话切换、失败重试与乐观更新。'],
  ['项目深挖与场景设计', '设计一套中后台系统的权限控制方案（路由级权限、菜单动态渲染、按钮级权限、接口鉴权兜底）。'],
  ['项目深挖与场景设计', '如何封装一个企业级前端请求库（统一拦截器、超时重试、重复请求取消、错误码分级提示）？'],
  ['项目深挖与场景设计', '设计一个支持离线草稿保存与自动同步的富文本 / 表单编辑体验，断网重连后冲突怎么处理？'],
  ['项目深挖与场景设计', '设计一个面向高并发场景的接口限流与熔断降级方案，防止下游大模型超时拖垮整个服务。'],
  ['项目深挖与场景设计', '反问：如果我顺利入职，前三个月最核心的业务目标或最希望我先扛起哪一块模块？'],
  ['项目深挖与场景设计', '反问：团队目前的前端 / AI 工程规范、Code Review 流程和线上监控体系大概是怎么运作的？'],
  ['项目深挖与场景设计', '反问：团队在用 AI 辅助研发时，有没有沉淀内部的规则模板、组件契约或共享工具链？'],
  ['项目深挖与场景设计', '反问：这个岗位的成长培养路径和后续面试流程大概是怎么安排的？']
]

;(async () => {
  fs.mkdirSync(OUT_DIR, { recursive: true })
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`)
  let page = null
  for (const ctx of browser.contexts()) {
    for (const p of ctx.pages()) if ((p.url() || '').includes('renderer/index.html')) page = p
  }
  if (!page) throw new Error('没找到主窗口页面')
  page.setDefaultTimeout(180000)

  const sessionId = await page.evaluate(async (input) => {
    const s = await window.api.session.create(input)
    return s.id
  }, { title: `${ROLE} · 64 题真题实测`, role: ROLE, context: JD, kind: 'mock' })
  console.log('[RUN] session=' + sessionId)
  console.log('[RUN] 共 ' + QUESTIONS.length + ' 题')

  const answers = []
  for (let i = 0; i < QUESTIONS.length; i++) {
    const [section, question] = QUESTIONS[i]
    const no = i + 1
    const started = Date.now()
    let text = ''
    let error = ''
    try {
      const res = await page.evaluate(
        async ({ question, sessionId }) => {
          const r = await window.api.ai.ask({
            requestId: 'qn-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7),
            sessionId,
            question,
            saveTurn: false
          })
          return r
        },
        { question, sessionId }
      )
      if (res && res.ok) text = res.text || ''
      else error = (res && res.error) || '空返回'
    } catch (e) {
      error = (e && e.message) || String(e)
    }
    const ms = Date.now() - started
    answers.push({ no, section, question, answer: text, error, ms, chars: text.length })
    console.log(`[${String(no).padStart(2, '0')}/${QUESTIONS.length}] ${ms}ms ${text.length}字 ${section} | ${question.slice(0, 26)}`)
    fs.writeFileSync(path.join(OUT_DIR, 'answers.json'), JSON.stringify({ role: ROLE, jd: JD, sessionId, answers }, null, 2), 'utf-8')
    await page.waitForTimeout(200)
  }

  console.log('[RUN] 完成，写入 ' + path.join(OUT_DIR, 'answers.json'))
  await browser.close()
})().catch((e) => {
  console.error('[RUN] 失败：' + (e && e.stack ? e.stack : e))
  process.exit(1)
})