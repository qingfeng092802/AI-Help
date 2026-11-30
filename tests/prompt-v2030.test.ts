import { IS_A } from './helpers/prompt-version'
import { describe, expect, it } from 'vitest'
import {
  buildAskBackDirective,
  buildQuestionPrompt,
  buildSystemPrompt,
  FACT_LOCK_BLOCK,
  FOLLOW_UP_HANDLING,
  ORAL_FORMAT_LINE,
  QUESTION_TYPE_BLOCKS,
  ROLE_AND_FORMAT
} from '../src/main/ai/prompts'
import { LENGTH_INSTRUCTIONS, type QuestionType } from '../src/shared/promptTypes'
import { buildRescueAnswer, matchRescueCard } from '../src/shared/rescueCards'

/**
 * v2.0.30「64 题实测缺陷修复」验收（P1–P9）。
 *
 * 这里钉的全是**注入类判据**：改的是提示词里该说而没说的话，
 * 没法用单测证明模型一定听话（那是 live A/B 的事），但能证明
 * 「该注入的约束确实注入了、且没把 KV 静态前缀弄脏」。
 *
 * 九项对应关系（数字即 64 题实测里的缺陷编号）：
 *   P1 自我介绍不许念方括号占位符
 *   P7 事实锁：项目一对一 / 数字原样 / 个人事实不硬编
 *   P8 技术题与设计题不许硬贴岗位尾句
 *   P4 首句 25 字内直接给结论（全题型兜底）
 *   P2 中文口播序号 + 不复述题面 + 多分项预算切分
 *   P3 手写代码题不许整段围栏
 *   P5 #14 / #15 拆成两张速答卡
 *   P9 反问环节改为「候选人向面试官提问」
 *   —— 静态前缀不变（由上一条 + prompt-v2027 的 SHA-256 正本）
 */

const CONTEXT = [
  '目标岗位：前端工程师（自研 AI 产品+全栈培养路线）',
  '候选人简历：\n精通 Python 3.12、LangGraph、FastAPI 异步后端与 SSE。'
].join('\n\n')

const build = (questionType: Parameters<typeof buildSystemPrompt>[0]['questionType']): string =>
  buildSystemPrompt({ context: CONTEXT, knowledgeBases: [], activeIDs: [], questionType })

/** 前缀终点：`FOLLOW_UP_HANDLING` 最后一段的末尾（与 prompt-v2027 的口径一致）。 */
const prefixOf = (prompt: string): string =>
  prompt.slice(0, prompt.lastIndexOf(FOLLOW_UP_HANDLING) + FOLLOW_UP_HANDLING.length)

describe.skipIf(!IS_A)('P1 · 自我介绍不许输出方括号占位符', () => {
  it('intro 题块带占位符铁律，点名 [姓名] 与 XXX', () => {
    expect(QUESTION_TYPE_BLOCKS.intro).toContain('【占位符铁律')
    expect(QUESTION_TYPE_BLOCKS.intro).toContain('[姓名]')
    expect(QUESTION_TYPE_BLOCKS.intro).toContain('XXX')
    // 保留「面试官好」开场（intro-length.test.ts 依赖）
    expect(QUESTION_TYPE_BLOCKS.intro).toContain('面试官好')
  })

  it('占位符铁律声明优先级最高，压过模板句式', () => {
    expect(QUESTION_TYPE_BLOCKS.intro).toContain('这条压过本块上面任何模板句式')
  })
})

describe.skipIf(!IS_A)('P7 · 事实锁：项目一对一 / 数字原样 / 个人事实不硬编', () => {
  it('事实锁进了动态段，且排在题型块之前（压得住结构指令）', () => {
    const prompt = build('project')
    expect(prompt).toContain(FACT_LOCK_BLOCK)
    expect(prompt).toContain('项目事实一对一锁定')
    expect(prompt).toContain('数字口径（含绝对断言）')
    expect(prompt).toContain('个人事实红线')
  })

  it('三类事实的出错方式分别写明', () => {
    // 项目 → 嫁接
    expect(FACT_LOCK_BLOCK).toContain('严禁把 A 项目的架构细节或数字嫁接到 B 项目上')
    // 数字 → 换算漂移
    expect(FACT_LOCK_BLOCK).toContain('八成')
    expect(FACT_LOCK_BLOCK).toContain('1.06 秒')
    // 个人 → 硬编
    expect(FACT_LOCK_BLOCK).toContain('期望薪资')
    expect(FACT_LOCK_BLOCK).toContain('到岗时间')
  })

  it('缺失事实时的默认动作是省略而不是编造', () => {
    expect(FACT_LOCK_BLOCK).toContain(
      'omitting it is always correct and inventing it is always wrong'
    )
  })
})

describe.skipIf(!IS_A)('P8 · 一律禁止对考官说话与贴岗位表忠心（2.0.33 收敛成口播格式一条）', () => {
  it('technical 题块不再复读贴岗位规则，规则只剩口播格式一条', () => {
    expect(QUESTION_TYPE_BLOCKS.technical).not.toContain('【不许贴岗位】')
    expect(ORAL_FORMAT_LINE).toContain('不许在结尾贴岗位表忠心')
    expect(ORAL_FORMAT_LINE).toContain('正好对上贵司要求')
  })

  it('design 的 CLOSING ANCHOR 只连项目、不连 JD', () => {
    // 保留 CLOSING ANCHOR 字面（_qa/unit/tests.ts:4247 依赖）
    expect(QUESTION_TYPE_BLOCKS.design).toContain('CLOSING ANCHOR')
    expect(QUESTION_TYPE_BLOCKS.design).not.toContain('role/JD flattery')
    expect(QUESTION_TYPE_BLOCKS.design).toContain('先崩哪一块')
  })

  it('behavioral 也不复读贴岗位规则', () => {
    expect(QUESTION_TYPE_BLOCKS.behavioral).not.toContain('【不许贴岗位】')
    expect(QUESTION_TYPE_BLOCKS.behavioral).toContain('Say what I did, not what the team did')
  })

  it('多分项设计题的 user message 里 CLOSING ANCHOR 同样去掉 JD 尾巴', () => {
    const prompt = buildQuestionPrompt(
      '自研 vs 用开源 Agent 框架，决策时看哪些因素（可控性、社区、维护、锁定风险）？',
      'zh-CN',
      'python',
      'design'
    )
    expect(prompt).toContain('CLOSING ANCHOR')
    expect(prompt).toContain('No role/JD flattery tail')
    expect(prompt).not.toContain('the target role requirement from the JD')
  })
})

describe.skipIf(!IS_A)('P4 · 首句 ≤25 字直接给结论（全题型兜底）', () => {
  it('普通档位的长度行带上首句约束', () => {
    const prompt = build('general')
    expect(prompt).toContain('首句不得超过 25 字')
    expect(prompt).toContain('禁用「这个问题」')
    expect(prompt).toContain('「针对您提到的」')
  })

  it('首句规则拼在字数行之前、题型行之前，不打断既有定位', () => {
    const prompt = build('general')
    const firstIdx = prompt.indexOf('FIRST SENTENCE (every question type except self-introduction)')
    const lengthIdx = prompt.lastIndexOf('- LENGTH TARGET:')
    expect(firstIdx).toBeGreaterThan(-1)
    expect(firstIdx).toBeLessThan(lengthIdx)
    // 末尾仍是题型行（_qa/unit/tests.ts:3578 的 endsWith 依赖）
    expect(prompt.trimEnd().endsWith(LENGTH_INSTRUCTIONS.general)).toBe(true)
  })
})

describe.skipIf(!IS_A)('P2 · 中文口播序号 + 不复述题面 + 预算切分', () => {
  const prompt = buildQuestionPrompt(
    '自研 vs 用开源 Agent 框架，决策时看哪些因素（可控性、社区、维护、锁定风险）？',
    'zh-CN',
    'python',
    'design'
  )

  it('输出改用中文口播序号，骨架保留 1. 形态供模型数项', () => {
    expect(prompt).toContain('Say the points aloud as')
    expect(prompt).toContain('never write 「1.」「- 」「* 」')
    // 骨架本身仍是 1. 2. 3. —— 模型靠它知道有几项，legacy 断言也靠它定位
    expect(prompt).toContain('1. ')
  })

  it('禁复述题面括号列举', () => {
    expect(prompt).toContain('Never read the question back')
    expect(prompt).toContain('COVERAGE checklist')
    expect(prompt).toContain('do NOT read the list back')
    // 旧口径（逐字念回维度清单）已移除
    expect(prompt).not.toContain('针对您提到的 可控性、社区、维护、锁定风险 四个维度')
  })

  it('多分项按子项均分预算', () => {
    expect(prompt).toContain('Budget split')
    expect(prompt).toContain('divide the total character budget evenly')
  })

  it('既有锁定字串全部保留（design 三层断言 + 每点句数）', () => {
    expect(prompt).toContain('strictly 1 to 2 short sentences')
    expect(prompt).toContain('分三层')
    expect(prompt).toContain('只写两层就结束视为失败答案')
  })
})

describe.skipIf(!IS_A)('P3 · 手写代码题不许整段围栏（2.0.33 收敛到口播格式一条）', () => {
  it('口播格式给出「1 句数据结构 + ≤3 行伪代码 + 1 句边界」的三段式', () => {
    expect(ORAL_FORMAT_LINE).toContain('最多 3 行伪代码')
    expect(ORAL_FORMAT_LINE).toContain('1 句数据结构')
    expect(ORAL_FORMAT_LINE).toContain('不给完整实现、不开 ``` 围栏')
    expect(LENGTH_INSTRUCTIONS.technical).not.toContain('```')
  })

  it('algorithm 题块与长度行都不再放行完整代码块', () => {
    expect(QUESTION_TYPE_BLOCKS.algorithm).not.toContain('complete, runnable code')
    expect(QUESTION_TYPE_BLOCKS.algorithm).not.toContain('FENCE DISCIPLINE')
    expect(QUESTION_TYPE_BLOCKS.algorithm).toContain('不开代码围栏')
    expect(LENGTH_INSTRUCTIONS.algorithm).toContain('最多 3 行伪代码')
  })
})

describe.skipIf(!IS_A)('P5 · #14 与 #15 拆成两张速答卡', () => {
  it('「最喜欢的产品 + 原因」命中 favorite-why', () => {
    expect(matchRescueCard('你最喜欢的互联网产品是什么')?.id).toBe('favorite-why')
  })

  it('「交互体验细节」仍命中 favorite-product', () => {
    expect(matchRescueCard('哪些产品的交互体验的细节印象最深')?.id).toBe('favorite-product')
  })

  it('两张卡正文不同，连问不会念两遍同一段', () => {
    const why = matchRescueCard('你最喜欢的互联网产品是什么')
    const detail = matchRescueCard('哪些产品的交互体验的细节印象最深')
    expect(why).toBeTruthy()
    expect(detail).toBeTruthy()
    expect(buildRescueAnswer(why!)).not.toBe(buildRescueAnswer(detail!))
  })

  it('所在城市不再走速答卡，交给模型读简历里的真实城市', () => {
    // 四次改法全试过：写死天津→换城市作废；留白「〔城市〕」→ 被念出来；「按贵司办公地安排」→ 4.3 分；
    // 删卡交给模型 → 模型凭空编「杭州」（context 只有 JD 没有城市）。最终：卡保留、城市写死 + 跨城兜底。
    const city = matchRescueCard('你目前在哪个城市')
    expect(city?.id).toBe('hr-city')
    const spoken = buildRescueAnswer(city!)
    expect(spoken).not.toMatch(/[〔〕\[\]]/)
    expect(spoken).not.toContain('XXX')
  })

  it('跨专业卡同样不许出现〔原专业〕这类占位符', () => {
    const card = matchRescueCard('你学的是能源与动力工程，为什么转做开发')
    expect(card?.id).toBe('career-switch')
    expect(buildRescueAnswer(card!)).not.toMatch(/[〔〕\[\]]/)
  })
})

describe.skipIf(!IS_A)('P9 · 反问环节：候选人向面试官提问，不角色反转', () => {
  it('识别到邀请提问时注入反问 directive', () => {
    const block = buildAskBackDirective('最后你有什么想问我的吗')
    expect(block).toContain('【反问环节】')
    expect(block).toContain('我可以张嘴就问面试官')
    expect(block).toContain('不要点评这个邀请')
  })

  it('明确这是唯一允许问号的场合（否则模型会写成陈述句）', () => {
    const block = buildAskBackDirective('你有什么问题要问')
    expect(block).toContain('唯一允许出现问号的场合')
    expect(block).toContain('不要改成陈述句')
  })

  it('技术题不触发反问 directive', () => {
    expect(buildAskBackDirective('说说你对前端性能优化的理解')).toBe('')
  })

  it('反问题真的进了 user message，且排在题面之后', () => {
    const prompt = buildQuestionPrompt('你还有什么想了解的吗', 'zh-CN', 'python', 'general')
    expect(prompt).toContain('【反问环节】')
    expect(prompt.indexOf('【反问环节】')).toBeGreaterThan(prompt.indexOf('你还有什么想了解的吗'))
  })
})

describe.skipIf(!IS_A)('静态前缀未被污染（P1–P9 全部落在动态段）', () => {
  it('新增内容一个都不在冻结前缀里', () => {
    const prompt = build('technical')
    const prefix = prefixOf(prompt)
    for (const marker of [
      'FACT LOCK',
      '【占位符铁律',
      '【不许贴岗位】',
      'FIRST SENTENCE (every question type except self-introduction)',
      'Say the points aloud as',
      'WHEN ASKED TO WRITE CODE',
      'FENCE DISCIPLINE',
      '【反问环节】'
    ]) {
      expect(prefix).not.toContain(marker)
    }
  })

  it('前缀仍以 ROLE_AND_FORMAT 开头、以 FOLLOW_UP_HANDLING 结尾', () => {
    const prefix = prefixOf(build('technical'))
    expect(prefix.startsWith(ROLE_AND_FORMAT)).toBe(true)
    expect(prefix.endsWith(FOLLOW_UP_HANDLING)).toBe(true)
  })
})
/* ==========================================================================
 * 45 题实测修复（M-1 – M-7）—— 与上面 P1–P9 同一条线，只是换了批缺陷
 * ==========================================================================
 * 这次改的六个点全部来自 45 题 live 跑测的失分统计：
 *   M-1 结构讲不完就被字数切断（#10/#38 均 5.5）→ STRUCTURE BEATS BUDGET
 *   M-2 绝对化断言（#40「百分之百」/#28「压到零」）→ 禁止绝对断言
 *   M-3 内部工具名顶替通用手段（#40）→ NAME BUDGET（2.0.32 起反转为「默认禁提 + 量化证据例外」）
 *   M-4 列举题只答一点（#7/#15/#44）→ ENUMERATION FLOOR
 *   M-5 定义类首句超 45 字（#16/#18/#25/#27）→ 首句仍 25 字，改给「X 是 Y」+「核心机制是 Z」结构
 *   M-6 对考官说话的元话语（#29）→ 口播格式第 ④ 条
 */
describe.skipIf(!IS_A)('45 题实测修复：结构优先 / 绝对断言 / 项目名预算 / 列举下限 / 首句口径 / 元话语', () => {
  const build = (questionType: QuestionType) =>
    buildSystemPrompt({
      context: '目标岗位：AI 应用开发工程师\n候选人简历：三年前端，做过 AgentDeck 编排与 Trinity 知识库。',
      knowledgeBases: [],
      activeIDs: [],
      questionType
    })

  it('M-1 technical：允许为讲完分支跑到约 450 字，再在下一个句号收尾', () => {
    const block = LENGTH_INSTRUCTIONS.technical
    expect(block).toContain('结构完整优先')
    expect(block).toContain('最多可到 450 字')
    expect(block).toContain('结构完整优先')
    // 原字数目标不能丢 —— _qa/unit/tests.ts 有 /≤(\d+) Chinese characters/ 的数值比对
    expect(block).toContain('≤330 Chinese characters')
  })

  it('M-1 concept / design：分别放宽到约 520 / 650 字，且原目标值不变', () => {
    expect(LENGTH_INSTRUCTIONS.concept).toContain('结构完整优先')
    expect(LENGTH_INSTRUCTIONS.concept).toContain('最多可到 520 字')
    expect(LENGTH_INSTRUCTIONS.concept).toContain('≤400 Chinese characters')

    expect(LENGTH_INSTRUCTIONS.design).toContain('结构完整优先')
    expect(LENGTH_INSTRUCTIONS.design).toContain('最多可到 650 字')
    expect(LENGTH_INSTRUCTIONS.design).toContain('≤550 Chinese characters')
  })

  it('M-2 事实锁：禁止绝对断言，点名四类比例与三个绝对量词', () => {
    expect(FACT_LOCK_BLOCK).toContain('严禁裸说「百分之百」「100%」「零失败」「压到零」「绝对不会有」')
    expect(FACT_LOCK_BLOCK).toContain('百分之百')
    expect(FACT_LOCK_BLOCK).toContain('压到零')
    expect(FACT_LOCK_BLOCK).toContain('绝对不会有')
    // 拿不准的机制不许下死断言
    expect(FACT_LOCK_BLOCK).toContain('「只能」「必须」「一定」')
    // 已有的两条红线不能被新规则挤掉
    expect(FACT_LOCK_BLOCK).toContain('【数字口径（含绝对断言）】')
    expect(FACT_LOCK_BLOCK).toContain('【个人事实红线】')
  })

  it('M-7 数字口径边界：分布描述不算换算', () => {
    expect(FACT_LOCK_BLOCK).toContain('描述分布本身的话不算换算')
  })

  it('M-3 OBJECTIVE 绑定：默认禁提项目名，唯一例外是紧跟量化证据', () => {
    const prompt = build('technical')
    expect(prompt).toContain('BANNED ON PURE KNOWLEDGE QUESTIONS')
    // 2.0.32 起反转：默认「严禁提任何自研项目名」，不再靠「最多一次 + 带证据」让模型自己裁量
    expect(prompt).toContain('严禁提任何自研项目名')
    expect(prompt).toContain('AgentDeck、Trinity、StackPilot')
    expect(prompt).toContain('只讲行业通用机制与工程手段')
    expect(prompt).toContain('lint、类型检查、CI 门禁')
    // 例外只剩「题面问评测/消融/个人实战 + 紧跟量化数据」，且限 1 个
    expect(prompt).toContain('题面明确在问评测、消融或个人实战落地')
    expect(prompt).toContain('真实量化数据（语料规模、nDCG 变化与成本口径）')
    expect(prompt).toContain('引用 1 个项目名作为论据')
    expect(prompt).toContain('只报名字不给数据的，一律删掉')
    // 旧口径必须被撤掉，否则「最多一次」会继续给模型放行额度
    expect(prompt).not.toContain('at most once, and every time it does')
    expect(prompt).not.toContain('Generic first, name once, number attached')
  })

  it('M-4 concept 题块：列举题至少三项，每项一句机制', () => {
    expect(QUESTION_TYPE_BLOCKS.concept).toContain('ENUMERATION FLOOR')
    expect(QUESTION_TYPE_BLOCKS.concept).toContain('at least THREE items')
  })

  it('M-5 口播首句：只留 25 字独立成句结论，两句式结构已回退', () => {
    expect(ORAL_FORMAT_LINE).toContain('首句 25 字以内')
    expect(ORAL_FORMAT_LINE).toContain('定义题先写「X 是 Y。」')
    // 2.0.31 的「X 是 Y」接「它的核心机制是 Z」两句式在 2.0.32 回退：三方 A/B 里
    // 超 45 字首句从 6 题涨到 7 题、最长 83 字，给结构等于给长度放行
    expect(ORAL_FORMAT_LINE).not.toContain('它的核心机制是 Z')
    expect(ORAL_FORMAT_LINE).not.toContain('两句结构')
    // 也不留「放宽到 40 个汉字」的老口子 —— 45 题 A/B 证明放行字数只会被用满
    expect(ORAL_FORMAT_LINE).not.toContain('放宽到 40')
  })

  it('M-6 口播格式：禁止对考官发问句，反问题除外', () => {
    expect(ORAL_FORMAT_LINE).toContain('④')
    expect(ORAL_FORMAT_LINE).toContain('您随时打断我')
    expect(ORAL_FORMAT_LINE).toContain('我讲清楚了吗')
    expect(ORAL_FORMAT_LINE).toContain('题面明确邀请反问')
  })

  it('2.0.31 信息密度已回退：动态段不再注入 INFO DENSITY，任何档位都没有', () => {
    for (const questionType of ['technical', 'concept', 'behavioral', 'general'] as const) {
      expect(build(questionType)).not.toContain('INFO DENSITY')
    }
    // 覆盖 hr_daily / tech_deep 这类不走 LENGTH_INSTRUCTIONS 的档位
    const hrDaily = buildSystemPrompt({
      context: CONTEXT,
      knowledgeBases: [],
      activeIDs: [],
      questionType: 'behavioral',
      register: 'hr_daily'
    })
    expect(hrDaily).not.toContain('INFO DENSITY')
    expect(hrDaily).not.toContain('优先给出背景里的具体数字')
  })

  it('以上全部落在动态段：静态前缀仍不含任何一个新标记', () => {
    const prefix = prefixOf(build('concept'))
    for (const marker of [
      'STRUCTURE BEATS BUDGET',
      '【禁止绝对断言】',
      'NAME BUDGET',
      'ENUMERATION FLOOR',
      '首句仍限 25 字',
      'INFO DENSITY',
      '您随时打断我'
    ]) {
      expect(prefix).not.toContain(marker)
    }
  })
})

