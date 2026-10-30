/* eslint-disable */
/**
 * 估算六轮真实测试的 token 消耗。
 *
 * 手法：用真实的 `buildSystemPrompt` / `buildQuestionPrompt` 重建请求体，
 * 再按 DeepSeek 官方口径换算（1 汉字 ≈ 0.6 token，1 英文字符 ≈ 0.3 token）。
 * 输出侧用每轮实测字数，不用估算。
 *
 * 用法：npx tsx _qa/token-estimate.ts
 */
import { buildSystemPrompt, buildQuestionPrompt } from '../src/main/ai/prompts'
import { classifyQuestionType } from '../src/shared/promptTypes'
import type { ConversationTurn } from '../src/shared/types'

const JD = `目标岗位：仿真与 AI 应用助理工程师（技术助手 / 交付工程师），北京蓝威技术有限公司。
职责：仿真流程自动化与脚本开发、AI 智能体流程编排、Linux/HPC 环境部署与交付支持、可靠性辅助分析。
候选人：陈延，26 届本科，能源与动力工程。项目：TideShift（储能 MILP 调度，一阶 RC 热模型 + SOS2 弦上逼近）、Trinity（LangGraph 多 Agent + RAG 评测）。`

const QUESTIONS = [
  '你这个调度算法是怎么设计的？',
  '怎么查找日志里的报错？',
  '你的 tech stack 有哪些？',
  '讲讲你的项目',
  '一阶 RC 模型的原理是什么？'
]

/** 第六轮实测答案（逐字），用来重建累积历史 */
const ANSWERS_R6 = [
  'TideShift 里我用的是混合整数线性规划，核心是把电池调度和热约束放在同一个模型里。一是功率和电量平衡的约束，充放电互斥用 0-1 变量加一个大 M 来约束。',
  '我在 HPC 环境上排查任务报错，一般先按日志里的特征关键字把出错的那一段筛出来。Trinity 那个项目部署在服务器上时，我用的是 grep 配合 tail 这种方式，先针对 slurm 的 out 文件做匹配，再用行号定位前后文。',
  '我的主力是 Python，仿真脚本、数据处理、调度模型都是用它写的。建模求解这块用 Gurobi 和 PuLP，TideShift 那个混合整数线性规划就是 Gurobi 跑的。AI 应用上是 LangGraph 加 RAG，向量库和评测流程都自己搭过。',
  '我讲 TideShift 这个储能调度项目吧。最后的结果是把一天 96 个时段的充放电排产，从手工试算压到分钟级出解，而且热约束不会越界。做法是把它建成一个混合整数线性规划，用 Gurobi 求解。',
  '一阶 RC 模型就是把电池简化成一个电压源串一个内阻，再并一个 RC 并联支路，用来描述极化效应。电流在电阻上产生瞬时压降，电容则把极化电压慢慢积累和释放，所以端电压等于开路电压减去这两部分。'
]

/** 每轮每题的实测输出字数（去空白），来自 diag.log 与报告 */
const OUTPUT_CHARS: Record<number, number[]> = {
  1: [82, 114, 125, 160, 259],
  2: [178, 114, 259, 170, 146],
  3: [95, 55, 82, 65, 115],
  4: [93, 59, 115, 98, 125],
  5: [104, 106, 22, 99, 117],
  6: [77, 106, 116, 93, 92]
}

/** DeepSeek 口径：1 汉字 ≈ 0.6 token，其它字符 ≈ 0.3 token */
function tokens(text: string): number {
  const cjk = (text.match(/[\u4e00-\u9fff]/g) || []).length
  const rest = text.length - cjk
  return Math.round(cjk * 0.6 + rest * 0.3)
}

const turnsFor = (upto: number): ConversationTurn[] =>
  ANSWERS_R6.slice(0, upto).map((answer, i) => ({
    id: `t${i}`,
    sessionId: 's',
    question: QUESTIONS[i],
    answer,
    speakerLabel: 'interviewer',
    createdAt: i
  })) as unknown as ConversationTurn[]

const sysTokens: number[] = []
const userTokens: number[] = []
let firstRequestChars = 0

for (let i = 0; i < QUESTIONS.length; i += 1) {
  const type = classifyQuestionType({ text: QUESTIONS[i], isDuplicate: false, hasScreenshot: false })
  const sys = buildSystemPrompt({
    context: JD,
    knowledgeBases: [],
    activeIDs: [],
    recentTurns: turnsFor(i),
    questionType: type
  })
  const user = buildQuestionPrompt(QUESTIONS[i], 'zh-CN')
  if (i === 0) firstRequestChars = sys.length
  sysTokens.push(tokens(sys))
  userTokens.push(tokens(user))
  console.log(
    `Q${i + 1}  type=${type.padEnd(10)} 历史=${i} 轮  系统提示词 ${sys.length} 字符 / ${tokens(sys)} t  ` +
      `用户提示词 ${user.length} 字符 / ${tokens(user)} t`
  )
}

console.log('\n（Q1 的 5 个问题共用同一份系统提示词，其中历史块随轮次增长）')

let totalIn = 0
let totalOut = 0
const rows: Array<[number, number, number]> = []
for (let round = 1; round <= 6; round += 1) {
  let inTok = 0
  let outTok = 0
  for (let i = 0; i < 5; i += 1) {
    inTok += sysTokens[i] + userTokens[i]
    outTok += Math.round(OUTPUT_CHARS[round][i] * 0.6)
  }
  totalIn += inTok
  totalOut += outTok
  rows.push([round, inTok, outTok])
}

console.log('\n轮次 | 输入 token | 输出 token | 小计')
for (const [r, i, o] of rows) {
  console.log(`  ${r}  |   ${String(i).padStart(5)}    |   ${String(o).padStart(4)}     | ${i + o}`)
}
console.log(`\n六轮合计：输入 ${totalIn} + 输出 ${totalOut} = ${totalIn + totalOut} tokens`)
console.log(`30 次请求，单次平均 ${Math.round((totalIn + totalOut) / 30)} tokens`)
console.log(`单次输入里系统提示词占 ${Math.round((firstRequestChars / (firstRequestChars + 200)) * 100)}% 左右`)
