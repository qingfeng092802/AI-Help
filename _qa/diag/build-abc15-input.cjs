/**
 * 生成 A/B/C 三版对抗用的 15 题输入（固定 5 / 半开放 5 / 开放 5）。
 *
 * 岗位头、JD、简历沿用 `_qa/e2e/ai-app-input.json` —— 只换题，保证
 * 三版之间唯一的变量就是提示词版本。
 *
 * 用法：node _qa/diag/build-abc15-input.cjs
 */
const fs = require('fs')
const path = require('path')

const base = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'e2e', 'ai-app-input.json'), 'utf8'))

const questions = [
  { no: 1, section: '固定题', question: '简述 Redis 的 RDB 和 AOF 持久化机制的区别与各自优缺点。' },
  { no: 2, section: '固定题', question: '解释一下 React 18 的并发渲染（Concurrent Rendering）原理和 Fiber 架构解决了什么痛点。' },
  { no: 3, section: '固定题', question: '什么是大模型的 Temperature 和 Top-P 参数？分别用在什么场景？' },
  { no: 4, section: '固定题', question: '什么是 MCP（Model Context Protocol）？它和传统的 Function Calling 有什么区别？' },
  {
    no: 5,
    section: '固定题',
    question: '前端向服务器发起请求，HTTP 强缓存和协商缓存分别对应哪些响应头？它们是如何协同工作的？'
  },

  {
    no: 6,
    section: '半开放题',
    question:
      '如果让你设计一个类似 ChatGPT 的前端交互界面，流式渲染、中途停止、重试和多会话切换，你会怎么设计？'
  },
  {
    no: 7,
    section: '半开放题',
    question: '在 RAG 系统中，如果用户问公司产品的退款政策，但知识库里只有技术文档，你怎么用工程手段防止模型胡编乱造？'
  },
  {
    no: 8,
    section: '半开放题',
    question: '在多智能体（Multi-Agent）编排中，如何设计各个 Agent 的职责边界，避免它们推诿扯皮或者陷入死循环？'
  },
  { no: 9, section: '半开放题', question: '你们项目里 Agent 如果陷入了死循环，你会用什么工程机制去发现并熔断它？' },
  {
    no: 10,
    section: '半开放题',
    question: '如果让你优化一个首屏白屏时间长达 3 秒的 React 应用，你会从哪些维度下手？'
  },

  { no: 11, section: '开放题', question: '讲一次你和产品经理意见不一致的经历，最后是怎么推进落地的？' },
  { no: 12, section: '开放题', question: '你觉得自己最大的技术短板是什么？你平时是怎么去补齐它的？' },
  {
    no: 13,
    section: '开放题',
    question: '你在做项目时，最引以为傲的一个技术决策是什么？当时的备选方案是什么，为什么放弃了？'
  },
  { no: 14, section: '开放题', question: '你的期望薪资是多少？如果我们的预算比你预期低 20%，你怎么看？' },
  {
    no: 15,
    section: '开放题',
    question: '如果入职后，你发现分配给你的任务只是边缘的业务页面开发，完全接触不到核心 AI 模型链路，你会怎么调整心态和行动？'
  }
]

const out = path.join(__dirname, '..', 'e2e', 'ai-app-input-abc15.json')
fs.writeFileSync(
  out,
  JSON.stringify({ role: base.role, jd: base.jd, resume: base.resume, questions }, null, 2),
  'utf8'
)
console.log(`[BUILD] ${out} 题数=${questions.length} resume=${base.resume.length}字`)