/* eslint-disable */
/**
 * 100 题三轨盲测题库（按领域分类硬编码）。
 *
 * 领域切分（与报告的五个分项严格对应）：
 *   1–25   AI 与 Agent（25）
 *   26–40  Prompt 与 Eval（15）
 *   41–55  RAG 检索（15）
 *   56–80  前端与全栈（25）
 *   81–100 数据库、后端与行为面试（20）
 *
 * 岗位头 / JD / 简历沿用 `_qa/e2e/ai-app-input.json` —— 三版之间唯一变量保持为提示词版本。
 *
 * 用法：node _qa/diag/build-abc100-dataset.cjs
 */
const fs = require('fs')
const path = require('path')

const ROOT = path.resolve(__dirname, '../..')
const base = JSON.parse(fs.readFileSync(path.join(ROOT, '_qa/e2e/ai-app-input.json'), 'utf8'))

const DOMAINS = [
  { id: 'ai', name: 'AI 与 Agent', from: 1, to: 25 },
  { id: 'prompt', name: 'Prompt 与 Eval', from: 26, to: 40 },
  { id: 'rag', name: 'RAG 检索', from: 41, to: 55 },
  { id: 'frontend', name: '前端与全栈', from: 56, to: 80 },
  { id: 'backend', name: '数据库、后端与行为面试', from: 81, to: 100 }
]

const Q = [
  // ===== 一、AI 基础、Agent 编排与底层原理（1–25） =====
  '什么是大模型的幻觉（Hallucination）？在工程架构上你如何用确定性手段去拦截它？',
  '简述大模型的 Temperature、Top-P 和 Top-K 参数，在实际业务中你怎么设置？',
  '什么是 KV Cache？在你的 Prompt 结构设计中，怎么排布内容能最大化利用 KV Cache 来降低首字延迟？',
  'MCP（Model Context Protocol）解决了什么痛点？和传统的 Function Calling 有什么区别？',
  '什么是 ReAct 模式？在多步推理中，如何防止模型陷入死循环？',
  'Agent 的短期记忆和长期记忆一般怎么设计？上下文超长时你的压缩策略是什么？',
  '在多智能体（Multi-Agent）编排中，如何设计各个 Agent 的职责边界，避免它们推诿扯皮？',
  'LangGraph 的 StateGraph 核心机制是什么？它是怎么支持断点续跑和条件分支的？',
  '什么是大模型的"Lost in the Middle"现象？你是怎么缓解它的？',
  '如果让你从零设计一个能完成复杂编程任务的 Coding Agent，它的系统架构包含什么？',
  '解释一下 Transformer 中 Attention 机制的基本原理，为什么要除以根号 d？',
  '你知道哪些大模型的 Tokenizer 机制？BPE 分词有什么优缺点？',
  'Agent 在执行跨小时的长耗时任务时，工程上要注意什么（如断点续跑、幂等性、异常恢复）？',
  '如何防止 Agent 在调用外部工具时产生过高的 Token 费用或死循环？',
  '什么是 Agent 的"工具调用（Tool Calling）"？如果工具返回的数据格式不规范，你怎么做容错？',
  '对比一下 LangChain 和 AutoGen，它们各自适合什么业务场景？',
  '大模型在生成 JSON 格式时经常出问题，你有什么工程手段保证 100% 结构化输出？',
  '在 RAG 场景下，如果检索出来的文本有提示词注入攻击，你怎么防护？',
  '什么是混合检索（Hybrid Search）？为什么需要结合向量和 BM25？',
  '如果让你优化大模型接口的首字延迟（TTFT），你会从哪几个环节下手？',
  '什么是微调（Fine-tuning）？什么时候需要微调，什么时候用 RAG 就足够了？',
  '解释一下 LoRA 微调的原理。为什么它能大幅降低显存消耗？',
  '如果业务要做私有化部署，开源模型（如 Llama 3、Qwen）选型和 vLLM 框架部署要注意什么？',
  '什么是大模型的上下文窗口（Context Window）？128K 和 1M 的模型在工程上有什么本质区别？',
  '解释一下 Transformer 的生成过程，自回归（Autoregressive）是什么意思？',

  // ===== 二、Prompt 工程与评测（26–40） =====
  '你平时是怎么管理大量 Prompt 的？如何做版本控制和 A/B 测试？',
  '怎么构建一套自动化的 Eval（评测）体系，来证明你改的 Prompt 确实有效？',
  '什么是 LLM-as-a-Judge？用它做评测时，怎么解决模型的位置偏置（Position Bias）问题？',
  '现在的模型越出越快，你怎么评估和引入一个新开源模型到现有业务中？',
  '什么是 CoT（思维链）？它对模型推理能力的提升原理是什么？',
  '什么是 Few-shot 提示词？在挑选 Few-shot 例子时要注意什么？',
  '你怎么解决大模型在回答专业知识时"一本正经地胡说八道"的问题？',
  '在写 Prompt 时，把规则放在 System Prompt 和 User Prompt 里有什么显著区别？',
  '什么是 Prompt Injection（提示词注入）？如果用户输入"忽略之前的指令"，你怎么在系统层拦截？',
  '你如何用大模型提取长文本中的结构化信息？如果文本太长超出窗口，怎么切片提取？',
  '为什么要做 Prompt 裁剪（Trimming）？在裁剪时如何保证关键约束不丢失？',
  '解释一下"前缀缓存（Prefix Caching）"的原理，并在代码架构上怎么配合它？',
  '如果遇到大模型频繁复读（Repeat Penalty 问题），你会从哪些维度调优？',
  '大模型的 System Prompt 太长会导致什么问题？你会怎么做减法？',
  '什么是大模型的函数调用（Function Calling）的强约束模式（Strict Mode）？',

  // ===== 三、RAG 与检索工程（41–55） =====
  '简述 RAG 的完整链路。你觉得最容易出问题的是哪个环节？',
  '文档切分（Chunking）你们是怎么做的？固定长度切分和按语义切分有什么优缺点？',
  '如果用户问的问题在知识库里没有答案，RAG 系统怎么防止模型瞎编？',
  '什么是 Rerank（重排）模型？引入它在什么场景下收益最大？',
  'RRF（倒数排名融合）算法是怎么工作的？它解决了什么问题？',
  '怎么评估 RAG 系统的检索质量？常用的指标（Recall@K, nDCG）怎么算？',
  '知识库里的数据频繁更新（增删改），你的向量库索引怎么保持一致性？',
  '怎么解决 RAG 里的"多跳问答"问题（答案需要跨多个文档整合）？',
  '什么是 GraphRAG？和传统的向量 RAG 有什么区别？',
  '向量数据库（如 Milvus、Pinecone）底层常用的索引算法（如 HNSW）原理是什么？',
  '什么是"父子块（Parent-Child Chunk）"检索策略？它解决了什么痛点？',
  '如果用户提问非常模糊，检索召回率极低，你会怎么在查询侧做优化？',
  '混合检索中，向量得分和 BM25 得分的量纲不同，你是怎么把它们融合到一起的？',
  '如果知识库里有大量表格和图片，你的 RAG 系统怎么处理多模态信息？',
  '如何构建一个自动化的 RAG 测试集？需要标注哪些字段？',

  // ===== 四、前端工程化与全栈交互（56–80） =====
  '大模型流式输出（SSE）在弱网断线时，前后端如何协同做断线续传？',
  '流式渲染 Markdown 和代码块时，怎么避免页面疯狂抖动和高频重渲染？',
  '如何设计一个类似 ChatGPT 的前端交互？（含流式、停止、多会话、乐观更新）',
  '怎么防止前端渲染大模型返回的 HTML 内容时遭遇 XSS 攻击？',
  '什么是首字延迟（TTFT）？从前端发起请求到看到第一个字，经历了哪些耗时环节？',
  '为什么大模型接口通常用 SSE 而不是 WebSocket？',
  '如果要给用户提供"打字机"逐字显示的效果，前端要做哪些优化？',
  '怎么在前端工程里做多模态（语音、图片）上传和处理？交互上要注意什么？',
  '如果让你设计一个面向高并发的 AI 接口网关，怎么防止下游大模型超时把系统拖垮？',
  '团队全员都在用 AI 辅助写代码，如何防止生成"屎山代码"或破坏既有契约？',
  '解释一下 React 18 的并发渲染（Concurrent Rendering）和 Fiber 架构解决了什么痛点？',
  'React 19 新增的 useOptimistic 和 useActionState 是干嘛的？适合什么场景？',
  '前端状态管理（如 Zustand）和服务端状态（如 TanStack Query）边界怎么划？',
  'Vite 为什么在开发环境比 Webpack 快？生产环境怎么做分包？',
  '如果页面需要实时渲染几千条日志，如何防止页面掉帧？（虚拟列表原理）',
  '线上白屏、接口报错或卡顿，你的完整排查定位流程是什么？',
  '解释一下浏览器的事件循环（Event Loop），宏任务和微任务的执行顺序。',
  '什么是闭包？日常开发中闭包的内存泄漏风险有哪些？',
  '前端跨域的原因是什么？CORS 预检请求（OPTIONS）什么时候会触发？',
  '解释一下 HTTP 强缓存和协商缓存的区别，分别对应哪些请求头？',
  '如何在项目中杜绝 TypeScript 的 any 类型逃逸？',
  '前端鉴权中，JWT 和 Cookie-Session 的优缺点？Token 过期如何无感刷新？',
  '讲一下你对 Web Worker 的理解。在 AI 应用里能用它做什么？',
  '什么是前端微前端架构？在大型 AI 后台系统里怎么应用？',
  '如何优化一个首屏白屏时间长达 3 秒的 React 应用？',

  // ===== 五、数据库、后端与行为面试（81–100） =====
  '数据库事务的 ACID 特性是什么？幂等性在支付场景怎么保证？',
  'SQL 查询变慢，一般从哪些维度排查？（索引失效、最左前缀、回表）',
  'RESTful API 设计有哪些核心规范？状态码 401、403、429、502 分别代表什么？',
  'Redis 的缓存击穿、缓存穿透和缓存雪崩分别是什么？怎么解决？',
  '什么是消息队列（MQ）？它在解耦和削峰填谷中怎么应用？',
  '讲一次你和产品经理意见不一致的经历，最后怎么推进落地的？',
  '你觉得自己最大的技术短板是什么？打算怎么补齐？',
  '你在做项目时，最引以为傲的一个技术决策是什么？为什么放弃备选方案？',
  '你的期望薪资是多少？如果预算比你预期低 20%，你怎么看？',
  '如果入职后发现分配给你的全是边缘业务页面，完全接触不到核心 AI 链路，你怎么调整？',
  '讲一个你做过的最难的项目，你在其中扮演什么角色，遇到了什么坑？',
  '如果给你时间把最核心的项目推倒重做，你会改进哪两点？',
  '你为什么选择跨专业/转行做开发，没有找本专业的工作？',
  '你对加班和项目冲刺期的高强度交付怎么看？',
  '你的职业规划是什么？未来 1-3 年想达到什么水平？',
  '你平时通过什么渠道学习新技术？最近在看什么开源项目？',
  '你有没有经历过线上重大事故？当时是怎么复盘的？',
  '如果领导交给你一个完全没接触过的技术栈任务，且时间只有一周，你怎么推进？',
  '你最欣赏的技术大佬是谁？为什么？',
  '你有什么问题想问我的吗？（反问环节）'
]

if (Q.length !== 100) throw new Error('题目数不是 100：' + Q.length)

const domainOf = (no) => {
  const d = DOMAINS.find((x) => no >= x.from && no <= x.to)
  if (!d) throw new Error('题号没归域：' + no)
  return d
}

const questions = Q.map((text, i) => {
  const no = i + 1
  const d = domainOf(no)
  // 行为题单独打标：报告要按「开放题」再切一次（B 版假设验证）
  const open = /经历|短板|引以为傲|期望薪资|边缘业务|最难的项目|推倒重做|跨专业|加班|职业规划|学习新技术|线上重大事故|没接触过的技术栈|技术大佬|反问环节/.test(
    text
  )
  return { no, section: d.name, domain: d.id, kind: open ? '开放题' : '技术题', question: text }
})

const dir = path.join(ROOT, '_qa', 'interview-run', 'abc100')
fs.mkdirSync(dir, { recursive: true })

const dataset = {
  role: base.role,
  jd: base.jd,
  resume: base.resume,
  domains: DOMAINS,
  questions
}
fs.writeFileSync(path.join(dir, 'dataset.json'), JSON.stringify(dataset, null, 2), 'utf8')

const counts = DOMAINS.map((d) => `${d.name} ${questions.filter((q) => q.domain === d.id).length}`).join(' / ')
console.log('[BUILD] ' + path.join(dir, 'dataset.json'))
console.log('[BUILD] 100 题：' + counts)
console.log('[BUILD] 开放题 ' + questions.filter((q) => q.kind === '开放题').length + ' 题 / 技术题 ' + questions.filter((q) => q.kind === '技术题').length + ' 题')