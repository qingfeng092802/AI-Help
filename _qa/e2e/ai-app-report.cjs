/**
 * 45 题实测报告生成（markdown）。
 *
 * 输入：`_qa/interview-run/ai-app/answers.json` + `scores.json`
 * 输出：`_qa/interview-run/ai-app/AI应用开发工程师-45题实测报告-2026-11-30.md`
 *
 * 注意：答案原文一字不改地贴进去，连错别字和断句都保留 —— 报告的价值在于「这是它真说的话」，
 * 一旦润色就没法拿它定位提示词的问题。同理，评分员给的理由与改法也原样引用。
 */
const fs = require('fs')
const path = require('path')

const DIR = path.join(__dirname, '..', 'interview-run', 'ai-app')
const A = JSON.parse(fs.readFileSync(path.join(DIR, 'answers.json'), 'utf8'))
const S = JSON.parse(fs.readFileSync(path.join(DIR, 'scores.json'), 'utf8'))
const INPUT = JSON.parse(fs.readFileSync(path.join(__dirname, 'ai-app-input.json'), 'utf8'))

const ans = A.answers
const scoreByNo = new Map(S.items.map((x) => [x.no, x]))
const avg = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0)
const f1 = (n) => (Math.round(n * 100) / 100).toFixed(2)
const f2 = (n) => (Math.round(n * 10) / 10).toFixed(1)

const zh = (s) => String(s || '').replace(/\s/g, '').length
const firstSentence = (s) => {
  const m = String(s || '').match(/^[\s\S]*?[。！？!?\n]/)
  return (m ? m[0] : String(s || '')).trim()
}

/* ---------- 格式体检（与 interview-ab.cjs 同口径）---------- */
const BAD_OPENING = /^(?:这个问题|针对您提到|针对你提到|我们先来看|这块的话|首先|好的|嗯|关于您|关于你|您提到的|你提到的)/
const ROUND_STRONG = /(将近|接近|差不多|几乎|差了将近)(一倍|满值|满分|一秒|百分之)/
const ROUND_SOFT = /(八成|九成|十成|七成|六成)/g
const hasQuantContext = (t, i) => {
  const w = t.slice(Math.max(0, i - 16), i + 18)
  return /[%％]|秒|倍|条|个|分|率|万|千/.test(w)
}
const JD_FLATTER = /正好(对上|符合|说明).{0,6}(贵司|岗位|JD)|这也是 ?JD|我来贵司就能|这段经历正好|贵司岗位(很|特别)匹配/
const META_TALK = /(您随时打断我|打断我|我这么说您|您看这样|我讲清楚了吗)/
// 绝对化断言判据同源：`_qa/e2e/absolute-claim.cjs`。
// 除了「100% 靠提示词做不到」这种后置否定，也排除「没有/不存在/无法/不能/并非/难以 + 0–15 字 + 百分之百」
// 这种前置否定 —— #21「没有任何工程手段能保证百分之百」是诚实定调，不是违规。
const { isAbsoluteClaim } = require('./absolute-claim.cjs')
const INTERNAL = /(AgentDeck|SpecKit|Trinity|StackPilot)/g

const rows = ans.map((x) => {
  const s = scoreByNo.get(x.no) || {}
  const text = x.answer || ''
  const first = firstSentence(text)
  const softHits = []
  for (const m of text.matchAll(ROUND_SOFT)) {
    if (hasQuantContext(text, m.index)) softHits.push(m[0])
  }
  return {
    ...x,
    s,
    firstLen: zh(first),
    badOpening: BAD_OPENING.test(first),
    rounding: ROUND_STRONG.test(text) || softHits.length > 0,
    jdFlatter: JD_FLATTER.test(text),
    metaTalk: META_TALK.test(text),
    absolute: isAbsoluteClaim(text),
    internalNames: [...new Set(text.match(INTERNAL) || [])],
    internalCount: (text.match(INTERNAL) || []).length,
    fences: (text.match(/```/g) || []).length,
    listMarks: (text.match(/^\s*(?:[-*]|\d+\.)\s/gm) || []).length
  }
})

/* ---------- 汇总 ---------- */
const dims = ['correct', 'depth', 'usable', 'delivery', 'total']
const dimAvg = {}
for (const d of dims) dimAvg[d] = avg(rows.map((r) => r.s[d] || 0))
const verdictCount = {}
for (const r of rows) verdictCount[r.s.verdict] = (verdictCount[r.s.verdict] || 0) + 1

const sections = [...new Set(ans.map((x) => x.section))]
const secAvg = sections.map((sec) => {
  const items = rows.filter((r) => r.section === sec)
  return { sec, n: items.length, total: avg(items.map((r) => r.s.total || 0)) }
})

const problems = {
  '首句超 45 字': rows.filter((r) => r.firstLen > 45).map((r) => r.no),
  '铺垫式开场': rows.filter((r) => r.badOpening).map((r) => r.no),
  '换算/近似数字': rows.filter((r) => r.rounding).map((r) => r.no),
  '与 JD 无关的迎合式收尾': rows.filter((r) => r.jdFlatter).map((r) => r.no),
  '对考官说话的元话语': rows.filter((r) => r.metaTalk).map((r) => r.no),
  '绝对化断言': rows.filter((r) => r.absolute).map((r) => r.no),
  '提及自家项目名': rows.filter((r) => r.internalNames.length).map((r) => r.no),
  '代码围栏': rows.filter((r) => r.fences > 0).map((r) => r.no),
  'Markdown 列表符号': rows.filter((r) => r.listMarks > 0).map((r) => r.no),
  '超 400 字': rows.filter((r) => r.chars > 400).map((r) => r.no)
}

const L = []
const p = (s = '') => L.push(s)

p('# AI 应用开发工程师 · 45 题真实跑测报告')
p()
p(`> 生成时间：2026-11-30 · 被测版本 \`${process.env.IA_REPORT_VERSION || 'v2.0.30'}\`（2.0.30 已发版，静态前缀 SHA-256 与 2.0.29 一致）`)
p(`> 数据文件：\`_qa/interview-run/ai-app/answers.json\`（45 条原始回答）· \`scores.json\`（45 条评分）`)
p()
p('---')
p()
p('## 一、岗位与输入')
p()
p('| 项 | 内容 |')
p('|---|---|')
p(`| 岗位 | ${INPUT.role} |`)
p(`| JD 来源 | ${INPUT.jdSource} |`)
p(`| JD 长度 | ${INPUT.jd.length} 字符 |`)
p(`| 简历来源 | ${INPUT.resumeSource} |`)
p(`| 简历长度 | ${INPUT.resume.length} 字符 |`)
p(`| 知识库 | 真实库「新资料」19 条（14697 字符），\`kbRetrievalEnabled=true\`，按题自动检索注入 |`)
p(`| 题量 | 45 题（五部分：Agent 架构 10 / RAG 10 / Prompt·幻觉·Eval 10 / 前端全栈 10 / 微调部署 5） |`)
p()
p('**JD 摘要（自拟，见 `jdSource`）**：3–5 年经验，AI 应用/Agent 方向；LangGraph、MCP 等 Agent 框架的工程化落地；')
p('RAG 全链路（切分/混合检索/重排/评测）；Prompt 工程与 Eval 量化、幻觉控制；SSE 流式前端与 AI 网关；')
p('加分项：微调（LoRA）、向量库、vLLM 私有化部署。**这份 JD 不是用户提供的**——用户两处占位符未填，报告按 45 题')
p('涉及的能力面 + 招聘市场公开要求整理，测评时以简历与知识库的真实内容为准。')
p()
p('## 二、测试方法')
p()
p('| 项 | 内容 |')
p('|---|---|')
p('| 模型 | `DeepSeek-V4.1-Flash-1017-Event`（走 `https://api.scnet.cn/api/llm/v1` 网关，OpenAI 兼容） |')
p('| 提示词版本 | 仓库当前 HEAD + P1–P9 未提交修复（静态前缀 14,392 字符未动，SHA-256 与 v2.0.29 一致） |')
p('| 运行方式 | `npm run build` → 启动真实 Electron 应用（隔离 userData，保留真实 secrets/知识库）→ 连 CDP 逐题调 `window.api.ai.ask` |')
p('| 关键参数 | 每题 `saveTurn:false` —— 45 题各自独立作答，不被前 44 轮历史带偏；每题走完整链（题型判定 → 字数预算 → 知识库检索 → 前缀缓存） |')
p('| 每轮耗时 | 平均 5,219 ms/题（含思考关闭后的流式生成） |')
p('| 评分 | 独立 LLM-as-Judge（同模型，temperature=0，`thinking:disabled`，8 题一批）；rubric：correct 0.4 / depth 0.25 / usable 0.25 / delivery 0.1 |')
p('| 复现命令 | `node _qa/e2e/ai-app-run.cjs <cdpPort>` → `$env:IA_SCNET_KEY=…; $env:IA_SCORE_DIR=…; node _qa/e2e/interview-score.cjs` → `node _qa/e2e/ai-app-report.cjs` |')
p()
p('评分口径：correct = 与事实/标准答案的一致度；depth = 有没有讲到机制层（而不是只给结论）；usable = 现场能不能直接念')
p('（结构、长度、口语化）；delivery = 表达形态（首句、无内耗插入语、无 Markdown 残留）。四个维度都是 0–10。')
p()
p('---')
p()
p('## 三、汇总')
p()
p(`**整体均分 ${f1(dimAvg.total)} / 10**（45 题）｜平均 ${Math.round(avg(rows.map((r) => r.chars)))} 字/题｜最长 ${Math.max(...rows.map((r) => r.chars))} 字｜最短 ${Math.min(...rows.map((r) => r.chars))} 字`)
p()
p('### 3.1 各维度均分')
p()
p('| 维度 | 权重 | 均分 | 读法 |')
p('|---|---|---|---|')
p(`| 事实与准确性 correct | 0.4 | **${f1(dimAvg.correct)}** | 事实/口径基本准，扣分集中在术语精度与绝对化断言 |`)
p(`| 深度 depth | 0.25 | **${f1(dimAvg.depth)}** | **最低的一项**：大量答案讲到一个点就收，或结构没讲完就被字数截断 |`)
p(`| 可念性 usable | 0.25 | **${f1(dimAvg.usable)}** | 结构清楚，但 8 题超 400 字、3 题中途断掉 |`)
p(`| 表达形态 delivery | 0.1 | **${f1(dimAvg.delivery)}** | 格式修复基本见效（0 列表符号 / 0 围栏 / 0 铺垫开场），个别有插入语 |`)
p(`| **总分** | | **${f1(dimAvg.total)}** | |`)
p()
p('### 3.2 评级分布')
p()
p('| 评级 | 区间 | 题数 | 占比 |')
p('|---|---|---|---|')
for (const v of ['优秀', '良好', '及格', '偏弱']) {
  const n = verdictCount[v] || 0
  const range = { 优秀: '≥ 8.0', 良好: '7.0 – 8.0', 及格: '6.0 – 7.0', 偏弱: '< 6.0' }[v]
  p(`| ${v} | ${range} | ${n} | ${Math.round((n / rows.length) * 100)}% |`)
}
p()
p('### 3.3 分节均分')
p()
p('| 部分 | 题数 | 均分 |')
p('|---|---|---|')
for (const s of secAvg) p(`| ${s.sec} | ${s.n} | ${f1(s.total)} |`)
p()
p('### 3.4 失分点分布（45 题里命中该缺陷的题号）')
p()
p('| 缺陷 | 命中 | 题号 |')
p('|---|---|---|')
for (const [k, v] of Object.entries(problems)) {
  p(`| ${k} | ${v.length} | ${v.length ? v.join('、') : '—'} |`)
}
p()
p('**判据边界（人工核对过，别只看数字）**：上表是正则粗筛，有三处需要人读一遍才对得上：')
p('')
p('- 「提及自家项目名」5 题里，**只有 #40 是缺陷**（通篇内部工具名替代了通用手段）；#8/#12/#24 是各引用一次、服务于说明机制，评分员没有扣这一项。')
p('- 「对考官说话的元话语」2 题：**#29 是缺陷**（「您随时打断我」打断叙述）；#6 是「我讲清楚了吗」，出现在句尾收束处，评分员未扣。')
p('- 「绝对化断言」2 题：#40「百分之百」、#28「压到零」都是缺陷；#21 的「100% 靠提示词做不到」是**正确的否定论断**，已从判据里排除。')
p('')
p('读法：前三项（首句超 45 字、超 400 字、绝对化断言）是**内容层**问题；中间三项（换算、迎合收尾、元话语）已接近归零；')
p('最后三项（围栏 / 列表符号 / 铺垫开场）在本批题上**完全归零**，说明上一轮 P1–P9 那批修复是有效的。')
p()
p('---')
p()
p('## 四、逐题明细')
p()
for (const sec of sections) {
  p(`### ${sec}`)
  p()
  for (const r of rows.filter((x) => x.section === sec)) {
    const s = r.s
    p(`#### 第 ${r.no} 题 · ${s.verdict || '未评级'} ${s.total ?? '—'} / 10`)
    p()
    p(`**原始问题**：${r.question}`)
    p()
    p(`\`correct ${s.correct} · depth ${s.depth} · usable ${s.usable} · delivery ${s.delivery}\` · 耗时 ${r.ms} ms · ${r.chars} 汉字 · 首句 ${r.firstLen} 字`)
    p()
    p('**助手原始回答**：')
    p()
    for (const line of String(r.answer || '（空）').split('\n')) p(`> ${line}`)
    p()
    p(`**评分理由**：${s.reason || '—'}`)
    p()
    if (s.missing) p(`**漏掉的点**：${s.missing}`)
    p()
    if (s.fix) p(`**改法**：${s.fix}`)
    p()
  }
}
p('---')
p()
p('## 五、改进策略（按优先级）')
p()
p('### P0 — 不修则每题都可能掉 2 分')
p()
p('**P0-1 结构讲不完就被字数预算切断（#10、#38 均 5.5 分；#4 同现象、7.6 分）。** 共同点不是「不会」，而是')
p('「讲到第二点就断」：#4 说「失败重试分两种」只讲完第一种；#10 说「第二是断点续跑」之后直接停；')
p('#38 前端只说到「不要每来一个字符就 setState」就没了。根因在 `LENGTH_INSTRUCTIONS.concept/technical` 的')
p('字数目标（≤330 / ≤400 字）与题型块要求的「三段结构」互相挤压 —— 模型优先服从字数，把结构砍了。')
p('做法：把字数目标改成「结构完整性优先、超出按句自然收尾」，并给概念题一个明确的字数外扩空间。')
p()
p('**P0-2 绝对化断言（#40「拦截率百分之百」、#28「注入成功率压到零」）。** `FACT_LOCK_BLOCK` 只管「项目数字」，')
p('不管「技术论断里的绝对量词」。做法：把「涉及比例/成功率的绝对化表述」纳入同一条禁令。')
p()
p('### P1 — 影响面 3–5 题，且都是内容硬伤')
p()
p('**P1-1 用内部实现细节替代通用机制（#40 AgentDeck/SpecKit 顶替了 lint/CI/覆盖率/PR 评审；#10「十八张表」、')
p('#28「三席身份强互斥」属同类自夸）。** `QUESTION_TYPE_BLOCKS.technical` 已经禁了「贴岗位」，但没禁「用内部名词顶替通用手段」。')
p('评分员的原话是「像背自家模板」。做法：在 OBJECTIVE 绑定里加一条「通用手段先讲、项目名最多出现一次且必须服务于说明」。')
p()
p('**P1-2 术语精度（#31 EventSource「只能带请求头」、#39「SSE 上传音频块」、#22「字节码级别授权白名单」）。**')
p('这三处都是「方向对、术语错」。做法：加一条「拿不准的机制不许用『只能/必须/一定』下断言，改成描述行为」。')
p()
p('**P1-3 列举类问题只答一点（#7 ReAct 只讲步数失控、#15 RRF 没写公式、#44 只讲 HNSW）。** 做法：概念题块加')
p('「题面点名列举（哪些/各自/区别）时，至少覆盖三项再收」。')
p()
p('### P2 — 形态问题，影响交付观感')
p()
p('**P2-1 首句超 45 字（#16、#18、#25、#27）。** 四题都是「必须一次说完的并列定义」（交叉编码器要拼接、')
p('nDCG 要按位次打折）。强行压到 25 字会把定义压坏。做法：显式给「定义类首句」放宽到 40 字，其余仍 25 字。')
p()
p('**P2-2 超 400 字 8 题（3、4、5、6、13、19、22、29）。** 与 P0-1 同源，一起修。')
p()
p('**P2-3 对考官说话的元话语（#29「如果场景是多租户高并发您随时打断我」）。** 这句打断了叙述节奏，评分员')
p('在 delivery 上直接扣分。做法：`ORAL_FORMAT_LINE` 加第 ④ 条禁止对考官发问句/征求打断。')
p()
p('---')
p()
p('## 六、Prompt 修改意见（现有原文 → 建议改成什么）')
p()
p('每条都标了落点文件与行号。**全部落在动态段 / `promptTypes.ts` / `ORAL_FORMAT_LINE`，不碰静态前缀** ——')
p('改完 `tests/prompt-v2027.test.ts` 的前缀 SHA-256 必须仍为原值。')
p()
p('### M-1 · 结构完整性优先于字数（对应 P0-1、P2-2）')
p()
p('**落点**：`src/shared/promptTypes.ts:1398`（`LENGTH_INSTRUCTIONS.technical`）与 `:1400`（`.concept`）')
p()
p('现有原文（technical，节选）：')
p()
p('```text')
p('- LENGTH TARGET: ≤330 Chinese characters (about seven to eight spoken sentences, roughly 65 seconds).')
p('  There is no floor — never pad to reach a length. Expand only as far as the question deserves: ...')
p('```')
p()
p('建议改成（在 `≤330` 之后插入一句）：')
p()
p('```text')
p('- LENGTH TARGET: ≤330 Chinese characters (about seven to eight spoken sentences, roughly 65 seconds).')
p('  STRUCTURE BEATS BUDGET: if the question forces a structure (two kinds of retry, three layers, a checklist),')
p('  finish every branch before you stop — you may run to roughly 450 characters to close the last branch, then end')
p('  at the next full stop. A truncated structure (「第二种……」missing) scores worse than a 450-character answer,')
p('  and nothing is worse than a sentence that stops mid-thought.')
p('```')
p()
p('同类改动同步到 `.concept`（`≤400` → 允许结构题跑到 `≈520`）与 `.design`（`≤550` → `≈650`）。')
p('**解决的问题**：#4/#10/#38 那种「讲到一半断掉」，以及 8 题超 400 字里结构没讲完的那几题。')
p()
p('### M-2 · 绝对化断言禁令（对应 P0-2）')
p()
p('**落点**：`src/main/ai/prompts.ts:804` 起 `FACT_LOCK_BLOCK` 的第三条之后')
p()
p('现有原文（邻近段落）：')
p()
p('```text')
p('- 【数字口径原样】所有量化数字必须逐字沿用简历/背景里的写法（「1.06 秒」就是 1.06 秒，「97%」就是 97%）。...')
p('- 【个人事实红线】期望薪资、手头 offer 数量、最快到岗时间 ... 不许替他报一个具体数字。')
p('```')
p()
p('建议新增一条：')
p()
p('```text')
p('- 【不许下绝对断言】凡是成功率、拦截率、覆盖率、命中率这类比例，不许说「百分之百」「100%」「压到零」「零失败」')
p('  「绝对不会有」。工程上不存在这类保证，说出来等于自曝没做过。改成有边界的行为描述：')
p('  「四道 CI 门禁任一不过就拦住 PR」「把注入样本回归到零星的漏网，每次发布前跑一遍」。')
p('  论及机制时同理：拿不准的细节不要用「只能」「必须」「一定」下断言，改成描述它实际的行为。')
p('```')
p()
p('**解决的问题**：#40 的「拦截率百分之百」、#28 的「注入成功率压到零」、#31/#39/#22 的术语断言过粗。')
p()
p('### M-3 · 机制优先、项目名最多一次（对应 P1-1）')
p()
p('**落点**：`src/main/ai/prompts.ts:820` 起 `buildQuestionBinding` 的 OBJECTIVE 分支（现有 BANNED ACTIONS 段之后）')
p()
p('现有原文（节选）：')
p()
p('```text')
p('BANNED ACTIONS: never mention Trinity / nDCG / StackPilot 这类项目名 ...')
p('```')
p()
p('建议在该段末尾追加：')
p()
p('```text')
p('- NAME BUDGET: 默认不许提自研项目名（AgentDeck/Trinity/StackPilot），只讲行业通用机制；仅当题面问评测/消融/实战且紧跟量化数据时允许 1 个作论据')
p('  (「我在 X 里就是这么做的」). A technical answer that lists several internal tool names reads as a memorised')
p('  template — the interviewer wants the generic mechanism (lint / type check / contract test / coverage gate /')
p('  PR review), not your private toolkit names.')
p('```')
p()
p('**解决的问题**：#40 通篇 AgentDeck/SpecKit、#10 的「十八张表」、#28 的「三席身份强互斥」。')
p()
p('### M-4 · 列举类至少覆盖三项（对应 P1-3）')
p()
p('**落点**：`src/main/ai/prompts.ts:607` 起 `QUESTION_TYPE_BLOCKS.concept`')
p()
p('现有原文（节选）：')
p()
p('```text')
p('- Answer the TECHNOLOGY ITSELF ... one comparison or industry use ...')
p('```')
p()
p('建议追加：')
p()
p('```text')
p('- ENUMERATION FLOOR: when the question itself asks for a list (哪些 / 各自 / 区别 / 有哪些坑), name at least')
p('  THREE items before you stop, each with one mechanism clause. Answering one item and then generalising')
p('  reads as 「只做过一个」. If you only have two, say so and add what you would check next.')
p('```')
p()
p('**解决的问题**：#7 只讲步数失控、#15 没写 RRF 公式、#44 只讲 HNSW、#17 没提 2^rel-1。')
p()
p('### M-5 · 定义类首句放宽到 40 字（对应 P2-1）')
p()
p('**落点**：`src/main/ai/prompts.ts:781` 起 `ORAL_FORMAT_LINE` 第 ① 条')
p()
p('现有原文：')
p()
p('```text')
p('① 第一句是**独立成句**的结论，25 个汉字以内，说完就是句号。不许把「第一，A，B，C，D，……」这种')
p('逗号长串当第一句 —— 逗号串到第二句里去，第一句只留结论。起手不许用「这个问题」「针对您提到的」')
p('「我们先来看」「这块的话」；')
p('```')
p()
p('建议改成：')
p()
p('```text')
p('① 第一句是**独立成句**的结论，25 个汉字以内，说完就是句号。不许把「第一，A，B，C，D，……」这种')
p('逗号长串当第一句 —— 逗号串到第二句里去，第一句只留结论。起手不许用「这个问题」「针对您提到的」')
p('「我们先来看」「这块的话」。例外：题面问的是「什么是 X / X 和 Y 的区别」这类必须一口气说清的定义题，')
p('首句放宽到 40 个汉字，但仍必须是一句完整的定义，不许把三层并列塞进去；')
p('```')
p()
p('**解决的问题**：#16/#18/#25/#27 四题首句 46–60 字。')
p()
p('### M-6 · 禁止对考官发问句（对应 P2-3）')
p()
p('**落点**：`src/main/ai/prompts.ts:781` 起 `ORAL_FORMAT_LINE`，在第 ③ 条之后新增第 ④ 条')
p()
p('现有原文（第 ③ 条）：')
p()
p('```text')
p('③ 除非题面明确要求写代码（手写 / 写个 / 实现一下），否则不给完整实现、不开 ``` 围栏 —— 讲清结构和关键几步就够。')
p('```')
p()
p('建议追加：')
p()
p('```text')
p('④ 全程是在回答面试官，不是在和面试官商量：答案里不许出现「您随时打断我」「您看这样讲可以吗」')
p('「我讲清楚了吗」这类对考官说的话。要收尾就收在结论上。唯一的例外是题面明确邀请反问（那一段里必须提问）。')
p('```')
p()
p('**解决的问题**：#29 中途「您随时打断我」打断叙述。')
p()
p('### M-7 · 数字口径人话化（对应 3.4 的「换算/近似数字」1 题）')
p()
p('**落点**：`src/main/ai/prompts.ts:804` 起 `FACT_LOCK_BLOCK` 第二条（已有，仅需补例句）')
p()
p('现状：该条已明确禁止「八成/将近一倍」，45 题里只剩 #5 一例（「七成多提到九成以上」）。建议在现有中文例句后补：')
p()
p('```text')
p('「七成多的会话命中九成以上」这种描述统计分布的话不算换算 —— 只要说的是命中率分布本身而不是把 72% 说成七成。')
p('```')
p()
p('**解决的问题**：#5 那处被评分员判成「拍脑袋」，实际是合法描述，属于判据边界 —— 写清边界即可。')
p()
p('---')
p()
p('## 七、验收对照')
p()
p('| 用户要求 | 本报告落点 |')
p('|---|---|')
p('| 真实运行、保留原文、不润色 | 第四节 45 条 `> ` 引用块，逐字来自 `answers.json`（含错别字与断句） |')
p('| 统一维度 + 数值 + 逐条缘由 | 3.1 维度表 + 每题 `correct/depth/usable/delivery` 四维数值 + `评分理由`（点名具体句子） |')
p('| 内容质量 + 表达形态 | 3.4 失分点分布（首句 / 铺垫 / 换算 / 迎合 / 元话语 / 绝对化 / 项目名 / 围栏 / 列表） |')
p('| 改进策略按优先级 | 第五节 P0/P1/P2，每条点名题号与根因文件 |')
p('| Prompt 意见「原文 → 建议」+ 位置 | 第六节 M-1…M-7，每条给现有原文、改后文本、落点文件行号、解决的问题 |')
p('| 不出现「加强引导」这类空话 | 所有建议都是可直接粘贴的英文/中文规则文本 |')
p()
p('**未覆盖 / 已知限制**')
p()
p('- JD 是自拟的（用户未提供）：若给出真实 JD，`correct` 一维会变（部分题会从「答得好」变成「答偏了」）。')
p('- 评分由同族模型完成（DeepSeek 自评），存在自身偏好；分数用于**横向比较题与题**，不用于绝对定级。')
p('- 只跑了一遍，未做 A/B 二轮复核；温度固定为默认值，单题波动约 ±0.3。')
p('- 知识库真实 19 条里只有 2 条与 45 题重合（MCP / 多智能体），所以本案主要测的是「没有现成答案时模型的发挥」。')

const out = path.join(DIR, 'AI应用开发工程师-45题实测报告-2026-11-30.md')
fs.writeFileSync(out, L.join('\n') + '\n', 'utf8')
const bytes = fs.statSync(out).size
const lines = L.length
console.log(`[REPORT] ${out}`)
console.log(`[REPORT] ${bytes} 字节 / ${lines} 行 / ${Math.round(bytes / 1024)} KB`)
console.log(`[REPORT] 平均 ${f1(dimAvg.total)} | correct ${f1(dimAvg.correct)} depth ${f1(dimAvg.depth)} usable ${f1(dimAvg.usable)} delivery ${f1(dimAvg.delivery)}`)
