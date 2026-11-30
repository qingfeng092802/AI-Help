/**
 * 生成「AI 应用开发工程师 · 45 题」跑测的输入（岗位 + JD + 真实简历 + 题目清单）。
 *
 * 为什么简历要从真实数据里抽而不是手写：用户要求「结合我在面试助手的简历来作答」，
 * 手写一份就等于换了个候选人，测出来的答案不是他本人的。这里从 `interview-assistant.json`
 * 里找 context 最长的那个 session（4740 字符，前端岗那份），截出「候选人简历：」之后的全部正文。
 *
 * JD 用户没给（原始需求里是占位符 `<JD 内容或 JD 文件路径>`），所以这里用**岗位通用要求**，
 * 并在报告里明确标注来源 —— 不假装用户给过。
 */
const fs = require('fs')
const path = require('path')

const DATA = path.join(process.env.USERPROFILE, 'Documents', 'InterviewAssistantData', 'interview-assistant.json')
const raw = JSON.parse(fs.readFileSync(DATA, 'utf8'))

const longest = (raw.sessions || [])
  .filter((s) => typeof s.context === 'string')
  .sort((a, b) => b.context.length - a.context.length)[0]
if (!longest) throw new Error('没找到带 context 的 session')

const at = longest.context.indexOf('候选人简历：')
if (at < 0) throw new Error('这份 context 里没有「候选人简历：」标记')
const resume = longest.context.slice(at + '候选人简历：'.length).trim()
console.log(`[INPUT] 简历来源 session：${longest.title}（${longest.context.length} 字符）`)
console.log(`[INPUT] 截出简历 ${resume.length} 字符`)

const JD = [
  '公司：一家做大模型应用落地的产品公司，团队约 50 人，产品是面向企业客户的知识库问答与智能体平台。',
  '',
  '岗位职责：',
  '1. 负责 AI Agent / 多智能体编排的设计与落地，包括状态机编排、工具调用、失败重试与可观测性；',
  '2. 负责 RAG 检索增强链路：文档解析、切分、混合检索、重排、评测与效果调优；',
  '3. 负责 Prompt 工程与幻觉控制：结构化输出、Guardrails、护栏回查、Eval 量化体系；',
  '4. 负责 AI 应用的服务端与前端工程：FastAPI / Node 服务、SSE 流式输出、Chat 交互界面；',
  '5. 参与模型选型与接入：多厂商模型网关、降级兜底、成本与延迟优化；',
  '6. 参与私有化部署与推理框架选型（vLLM 等），能评估微调与 RAG 的取舍。',
  '',
  '任职要求：',
  '- 熟练掌握 Python 或 TypeScript，能独立交付异步服务；',
  '- 熟悉至少一种 Agent 编排框架（LangGraph / AutoGen / CrewAI 等），理解状态机与工具调用；',
  '- 理解 RAG 完整链路与常见评测指标（Recall@K / MRR / nDCG），能做消融实验；',
  '- 理解 Prompt 工程与上下文工程，知道 KV Cache 的成本模型；',
  '- 理解 SSE / WebSocket 的差异与流式渲染，能做断线续传；',
  '- 有真实上线项目，能说明指标来源与失效边界。',
  '',
  '加分项：',
  '- 有 MCP / Function Calling 协议层开发经验；',
  '- 有本地化检索（无 GPU 环境）或量化/微调经验；',
  '- 有前端 React + TypeScript 交付能力。'
].join('\n')

const QUESTIONS = [
  ['一 · Agent 架构与编排', '什么是 AI Agent？它和传统的 Workflow（工作流）或者单纯的 Prompt 调用最本质的区别是什么？'],
  ['一 · Agent 架构与编排', '你在项目中用过哪些 Agent 编排框架（如 LangGraph、AutoGen、CrewAI 等）？它们各自的优劣势和适用的业务场景是什么？'],
  ['一 · Agent 架构与编排', '在多智能体（Multi-Agent）协作中，怎么设计各个 Agent 的职责边界？如何避免它们互相踢皮球或者死循环？'],
  ['一 · Agent 架构与编排', '讲讲你是如何用 LangGraph（或类似框架）的状态机（StateGraph）管理复杂任务流转的？遇到条件分支和失败重试是怎么处理的？'],
  ['一 · Agent 架构与编排', 'Agent 的短期记忆和长期记忆一般怎么设计？多轮对话导致上下文超长（爆 Context Window）时，你的压缩策略是什么？'],
  ['一 · Agent 架构与编排', '如果让你从零设计一个能完成复杂编程任务（如写代码、跑测试、修 Bug）的 Coding Agent，它的系统架构和核心工具链该包含什么？'],
  ['一 · Agent 架构与编排', '什么是 ReAct 模式？它在实际落地时会遇到哪些问题？你是怎么解决的？'],
  ['一 · Agent 架构与编排', '如何防止 Agent 在调用工具时陷入死循环，或者产生过高的 Token 费用？'],
  ['一 · Agent 架构与编排', 'MCP（Model Context Protocol）是什么？它解决了 Agent 开发中的什么痛点？它和普通的 Function Calling 有什么区别？'],
  ['一 · Agent 架构与编排', 'Agent 在执行长耗时任务（比如跨小时运行）时，工程上需要考虑哪些问题（如断点续跑、状态持久化、异常恢复）？'],

  ['二 · RAG 与知识库', '简述 RAG 的完整链路。在实际项目中，你觉得最容易出问题的环节是哪里？'],
  ['二 · RAG 与知识库', '文档切分（Chunking）你们是怎么做的？固定长度切分和按语义切分有什么优缺点？'],
  ['二 · RAG 与知识库', '如果业务反馈"检索出来的内容答非所问"，你一般从哪些维度去排查和优化 RAG 系统？'],
  ['二 · RAG 与知识库', '什么是混合检索（Hybrid Search）？为什么在 RAG 中要结合向量检索（Embedding）和关键词检索（BM25）？'],
  ['二 · RAG 与知识库', 'RRF（倒数排名融合）算法是怎么工作的？它解决了什么问题？'],
  ['二 · RAG 与知识库', '引入 Rerank（重排）模型的目的是什么？它在什么场景下收益最大，什么场景下反而会拖慢延迟？'],
  ['二 · RAG 与知识库', '怎么评估 RAG 系统的检索质量？常用的指标（如 Recall@K, MRR, nDCG）怎么算？'],
  ['二 · RAG 与知识库', '如果知识库里的数据频繁更新（增删改），你的向量库索引怎么同步保持一致性？'],
  ['二 · RAG 与知识库', '怎么解决 RAG 里的"多跳问答"问题（即答案需要跨多个文档整合才能得出）？'],
  ['二 · RAG 与知识库', '什么是 GraphRAG？它和传统的向量 RAG 有什么区别？适用于什么场景？'],

  ['三 · Prompt / 幻觉 / Eval', '在要求大模型输出 JSON 格式时，经常遇到模型胡言乱语或带 Markdown 符号，你有什么工程手段能保证 100% 结构化输出？'],
  ['三 · Prompt / 幻觉 / Eval', '大模型经常产生幻觉（Hallucination），你在工程架构上用过哪些确定性手段（如 Guardrails、回查、沙箱）去约束它？'],
  ['三 · Prompt / 幻觉 / Eval', '现在有很多长上下文模型（如 128K/200K），你觉得 RAG 还有必要做吗？为什么？'],
  ['三 · Prompt / 幻觉 / Eval', '如何构建一套自动化的 Eval（评测）体系，来证明你改动的 Prompt 或 RAG 策略是真的有效，而不是靠体感？'],
  ['三 · Prompt / 幻觉 / Eval', '什么是 LLM-as-a-Judge？用它做评测时，怎么解决模型的位置偏置（Position Bias）和自身偏好问题？'],
  ['三 · Prompt / 幻觉 / Eval', '你在项目中怎么管理大量的 Prompt？怎么处理 Prompt 的版本控制和 A/B 测试？'],
  ['三 · Prompt / 幻觉 / Eval', '什么是 KV Cache（前缀缓存）？在你的 Prompt 结构设计中，怎么排布内容能最大化利用服务端的 KV Cache 来降低首字延迟和成本？'],
  ['三 · Prompt / 幻觉 / Eval', '怎么防范提示词注入攻击（Prompt Injection）？如果用户输入里包含"忽略之前的所有指令"，你怎么在系统层拦截？'],
  ['三 · Prompt / 幻觉 / Eval', '在调用大模型时，如何设计模型的降级和兜底策略？'],
  ['三 · Prompt / 幻觉 / Eval', '现在的模型越出越快，你怎么评估和引入一个新开源模型到你们现有的业务中？'],

  ['四 · 前端与全栈工程化', '大模型流式输出（SSE）在弱网断线或页面刷新时，前后端如何协同做断线续传？'],
  ['四 · 前端与全栈工程化', '在流式输出时，前端如何处理 Markdown 和代码块的增量解析？怎么避免页面疯狂抖动和高频重渲染？'],
  ['四 · 前端与全栈工程化', '怎么防止前端在渲染大模型返回的 HTML 内容时，遭遇 XSS 攻击？'],
  ['四 · 前端与全栈工程化', '什么是首字延迟（TTFT）？从前端发起请求到用户看到第一个字，中间经历了哪些耗时环节？'],
  ['四 · 前端与全栈工程化', '如何设计一个类似 ChatGPT 的前端交互？涵盖：消息流式渲染、中途停止生成（Abort）、多会话切换、重试与乐观更新。'],
  ['四 · 前端与全栈工程化', '如果让你设计一个面向高并发的 AI 接口网关，怎么防止下游大模型超时把整个系统拖垮？'],
  ['四 · 前端与全栈工程化', '为什么大模型接口通常用 SSE 而不是 WebSocket？它们在长连接场景下各自的优缺点是什么？'],
  ['四 · 前端与全栈工程化', '如果要给用户提供"打字机"一样逐字显示的效果，后端和前端分别要做哪些工作？'],
  ['四 · 前端与全栈工程化', '怎么在前端工程里做多模态（语音、图片）上传和处理？交互上要注意什么？'],
  ['四 · 前端与全栈工程化', '团队全员都在用 AI 辅助写代码（如 Cursor、Copilot），如何防止 AI 生成"屎山代码"或破坏既有的代码契约？'],

  ['五 · 微调 / 底层 / 部署', '什么时候应该用 Prompt 工程/RAG，什么时候才需要做微调（Fine-tuning）？'],
  ['五 · 微调 / 底层 / 部署', 'LoRA 微调的原理是什么？为什么它能大幅降低微调成本？'],
  ['五 · 微调 / 底层 / 部署', '什么是温度（Temperature）和 Top-P 采样？在需要严谨逻辑和需要发散创意的场景下，你会怎么设置？'],
  ['五 · 微调 / 底层 / 部署', '你了解向量数据库（如 Milvus、Pinecone、Qdrant）的底层索引算法吗？它们和传统数据库的索引有什么区别？'],
  ['五 · 微调 / 底层 / 部署', '如果要在企业内部私有化部署一个开源大模型，你需要考虑哪些硬件资源和推理框架（如 vLLM）？']
]

const outFile = path.join(__dirname, 'ai-app-input.json')
fs.writeFileSync(
  outFile,
  JSON.stringify(
    {
      role: 'AI 应用开发工程师',
      jd: JD,
      resume,
      jdSource: '用户未提供 JD（原需求为占位符），此处为「AI 应用开发工程师」通用 JD，由 45 题涉及的能力面 + 招聘市场公开要求整理',
      resumeSource: `真实数据 ${DATA} 中 session「${longest.title}」的 context`,
      questions: QUESTIONS.map(([section, question], i) => ({ no: i + 1, section, question }))
    },
    null,
    2
  ),
  'utf8'
)
console.log(`[INPUT] 写出 ${outFile}，共 ${QUESTIONS.length} 题`)