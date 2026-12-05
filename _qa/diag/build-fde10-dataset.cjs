/**
 * 生成 FDE 10 题温度扫描用输入文件：沿用 ai-app-input.json 的 role/jd/resume（保持不变），
 * 只把 questions 换成 FDE 高频面试 10 题。
 */
const fs = require('fs')
const path = require('path')
const base = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'e2e', 'ai-app-input.json'), 'utf8'))
const questions = [
  [1, '一 · 任务执行与上下文治理', '当面对一个复杂任务时，大模型容易在长会话中出现上下文退化、指令漂移或逻辑断裂。你在工程上怎么系统性地解决这个问题？'],
  [2, '二 · 规范驱动与工程约束', '你怎么看待「规范驱动开发（SDD）」这类方法？你会怎么用 AGENTS.md 之类的约束文件，让 AI 生成的代码符合团队规范、不把老功能改坏？'],
  [3, '三 · 技术选型与决策边界', '在技术选型或架构设计上，你怎么划分「人做决策」和「AI 辅助」的边界？如果 AI 给的方案和团队经验冲突，你怎么办？'],
  [4, '四 · 测试与质量保障', '你怎么用 TDD（测试驱动开发）和契约测试来约束 AI 生成的代码？如果 AI 写的测试永远能过、但没测到真问题，你怎么发现？'],
  [5, '五 · 存量改造与兼容', '面对一个没有测试、文档缺失的存量老系统，你怎么让 AI 安全地参与改造，而不是引入回归？'],
  [6, '六 · 代码审查', 'AI 生成的代码量很大，Code Review 成本很高。你会怎么设计审查流程，既不漏掉关键缺陷，又不被海量 diff 淹没？'],
  [7, '七 · 生产级 Agent 与安全', '把一个 AI Agent 放到生产环境，你最担心哪些风险？你会怎么设计隔离、权限与兜底？'],
  [8, '八 · 模糊需求与交付', '客户给的需求特别模糊（比如「帮我把合同审核效率提上去」），你怎么拆解成可交付的工程方案？'],
  [9, '九 · 高风险沟通与故障应急', '如果业务方坚持要一个你觉得有风险的上线方案，或者线上 AI 功能突然大面积答错，你怎么处理？'],
  [10, '十 · 资产沉淀与复用', '你怎么把一次 AI 项目里的经验沉淀成可复用的工程资产，让它在下个项目里直接受益？']
].map(([no, section, question]) => ({ no, section, question }))
const out = { role: base.role, jd: base.jd, resume: base.resume, jdSource: base.jdSource, resumeSource: base.resumeSource, questions }
const dst = path.join(__dirname, '..', 'e2e', 'ai-app-input-fde10.json')
fs.writeFileSync(dst, JSON.stringify(out, null, 2), 'utf8')
console.log('written', dst, 'questions', questions.length, 'role', out.role)

