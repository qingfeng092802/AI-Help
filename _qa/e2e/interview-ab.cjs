/**
 * v2.0.29 基线 vs 本轮（P1–P9 修复后）64 题 live A/B 的五项指标比对。
 *
 * 只读三个文件，不改任何东西：
 *   _qa/interview-run/answers-v2029.json  (基线)
 *   _qa/interview-run/answers.json        (本轮)
 *   _qa/interview-run/scores-v2029.json / scores.json (若存在，算 HR 分节均分)
 *
 * 五项指标与判定口径（每条都在下面函数里写明，避免"看起来变好了"的自欺）：
 *   1 事实/口径冲突  —— 换算词、项目串台、指标漂移
 *   2 贴岗位尾句     —— 技术/设计/行为题末尾的"正好对上贵司/JD"
 *   3 首句超 45 字   —— **按第一句**（截到第一个 。！？ 或换行）算，不按"第一个非空行"
 *   4 反问环节       —— Q61–Q64 是否变成"候选人向面试官提问"的口吻
 *   5 HR 分节均分    —— 从 scores.json 取
 *
 * 用法：node _qa/e2e/interview-ab.cjs
 */
const fs = require('fs')
const path = require('path')

const DIR = path.join(__dirname, '..', 'interview-run')
const read = (f) => {
  try {
    return JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8'))
  } catch {
    return null
  }
}

/** 两个 run 文件都是 {role, jd, sessionId, answers:[...]}；scores 是 {items:[...]}。 */
const unwrap = (file) => {
  const doc = read(file)
  if (!doc) return null
  return Array.isArray(doc) ? doc : doc.answers || null
}

const NEW = unwrap('answers.json')
const OLD = unwrap('answers-v2029.json')
const NEW_SCORE = read('scores.json')
const OLD_SCORE = read('scores-v2029.json')

if (!NEW || !OLD) {
  console.error('缺少 answers.json 或 answers-v2029.json')
  process.exit(1)
}

/* ---------------- 指标判定 ---------------- */

/** 数字换算 / 自造口径。点名"八成/满值/差不多一秒"这类不许出现的近似说法。 */
const ROUNDING = /(八成|九成|十成|将近一倍|接近一倍|翻了一番|翻了番|翻了个倍|接近满值|差不多满值|几乎满分|差一点满分|差不多一秒|差了将近|差不多百分之)/

/**
 * 数字换算 / 自造口径（判得比 ROUNDING 准的那一版）。
 *
 * 两类分开：
 *   · STRONG 本身就说明量化语境在漂移（「将近一倍」「差不多一秒」），直接算违规；
 *   · SOFT 的「八成 / 九成 / 十成」**必须先有量化语境才算违规** —— 第三轮实测 Q34 写了
 *     「八成问题出在那」，那是「十有八九」的口语概率，不是把 97% 说成八成。
 *     只用 ROUNDING 会误报这一题。
 */
const ROUNDING_STRONG =
  /(将近一倍|接近一倍|翻了一番|翻了番|翻了个倍|接近满值|差不多满值|几乎满分|差一点满分|差不多一秒|差了将近|差不多百分之)/
const ROUNDING_SOFT = /(八成|九成|十成)/
const QUANT_CONTEXT = /(%|％|秒|倍|条|个|分|率|万|千)/
function roundingHit(text) {
  const s = String(text || '')
  if (ROUNDING_STRONG.test(s)) return true
  const re = new RegExp(ROUNDING_SOFT.source, 'g')
  let m
  while ((m = re.exec(s))) {
    const around = s.slice(Math.max(0, m.index - 16), m.index + 16)
    if (QUANT_CONTEXT.test(around)) return true
  }
  return false
}
/**
 * 简历里的**项目名**。一条答案里出现两个以上不同项目 = 串台。
 * 刻意不收「智能体编排」「流式对话」这类通用技术词 —— 它们本来就是正常表述，
 * 收进来会把「在 StackPilot 里做多智能体编排」误判成串台（第一版就误报了 Q5/Q51）。
 */
const PROJECTS = ['StackPilot', 'Trinity', 'AgentDeck', 'VoiceStudio', 'ContextLab']
/** 末尾贴岗位的表忠心句。 */
const JD_FLATTER =
  /(正好(对上|对应|契合|符合|匹配|用上)|恰好(符合|对上|匹配)|这也(正)?是\s*JD|正是\s*JD|和\s*JD.{0,10}(对上|契合|一致|呼应)|贵司.{0,12}(正好|恰好).{0,6}(需要|用得上)|这(块|点).{0,6}(正好|恰好).{0,6}(岗|职位|贵司))/

function projects_touched(text) {
  return PROJECTS.filter((p) => text.includes(p))
}

/** 第一句：截到第一个句末标点或换行。用来判"首句是否直接给结论"。 */
function firstSentence(text) {
  const clean = String(text || '').replace(/^#+\s*/gm, '')
  const m = clean.match(/^[\s\S]*?[。！？!?\n]/)
  return (m ? m[0] : clean).trim()
}

/** 第一个非空行整行（基线报告当时用的口径，保留作对照）。 */
function firstLine(text) {
  const line = String(text || '')
    .split('\n')
    .find((l) => l.trim())
  return (line || '').trim()
}

/**
 * 铺垫式开场：首句是「复述题面 / 暖场 / 站定姿势」而不是结论。
 *
 * 为什么加这个口径：只看「首句 > 45 字」会把好东西一起判死 —— 第六轮剩下的 4 条长首句
 * 全是「Promise.all 是一票否决，race 是抢第一个结果…」这类**必须一次说完的并列定义**，
 * 压到 25 字反而丢信息。真正要治的是基线里那 26 条「针对您提到的 A、B、C」「这个问题问得挺好」。
 */
const BAD_OPENING =
  /^(?:这个问题|针对您提到|针对你提到|我们先来看|这块的话|首先|好的|嗯|关于您|关于你|这个问题问|您提到的|你提到的)/
function isBadOpening(text) {
  return BAD_OPENING.test(firstSentence(text))
}

const zhLen = (s) => String(s || '').replace(/\s/g, '').length

/** 反问题的"角色是否反转"判定：出现面试官口吻的点评/替对方回答 = 反转。 */
const ROLE_REVERSED = /(这个问题问得(挺|很|蛮)|您是想问|我猜您|您问的是|回答您的问题|这个问题其实|谢谢您愿意聊这个)/
/** 真正在提问的信号：带问号且是"我方发问"。 */
function askBackVerdict(text) {
  const q = (String(text || '').match(/？/g) || []).length
  const reverted = ROLE_REVERSED.test(text)
  const asks = /(请问|能不能|会不会|有没有|方不方便|大概多久|是怎么|是什么|做到什么程度|是否)/.test(text)
  let verdict
  if (q === 0) verdict = '无问号（未提问）'
  else if (reverted && q <= 1) verdict = '仍角色反转'
  else if (reverted) verdict = '反转+有提问（混合）'
  else if (q >= 2 && asks) verdict = '✓ 候选人提问'
  else verdict = '有问号但不像提问'
  return { q, reverted, asks, verdict }
}

function tally(list, fn) {
  const hit = []
  for (const a of list) if (fn(a)) hit.push(a.no)
  return hit
}

const report = {}

/* 1 事实/口径冲突 */
for (const [tag, list] of [
  ['old', OLD],
  ['new', NEW]
]) {
  report[`rounding_${tag}`] = tally(list, (a) => roundingHit(a.answer))
  report[`crosstalk_${tag}`] = tally(list, (a) => projects_touched(a.answer || '').length >= 2)
}
/* 2 贴岗位 */
report.jd_flatter_old = tally(OLD, (a) => JD_FLATTER.test(a.answer || ''))
report.jd_flatter_new = tally(NEW, (a) => JD_FLATTER.test(a.answer || ''))
/* 方括号/占位符：念出来是事故，单独一列 */
const PLACEHOLDER = /[〔〕\[\]]|\bXXX\b|某某/
report.placeholder_old = tally(OLD, (a) => PLACEHOLDER.test(a.answer || ''))
report.placeholder_new = tally(NEW, (a) => PLACEHOLDER.test(a.answer || ''))
/* 3 首句 */
const firstSentenceOver = (list) =>
  tally(list, (a) => zhLen(firstSentence(a.answer)) > 45)
const firstLineOver = (list) => tally(list, (a) => zhLen(firstLine(a.answer)) > 45)
report.first_sentence_over_old = firstSentenceOver(OLD)
report.first_sentence_over_new = firstSentenceOver(NEW)
report.first_line_over_old = firstLineOver(OLD)
report.first_line_over_new = firstLineOver(NEW)
const badOpen = (list) => tally(list, (a) => isBadOpening(a.answer))
report.bad_opening_old = badOpen(OLD)
report.bad_opening_new = badOpen(NEW)
/* 4 反问 */
report.askback_old = OLD.filter((a) => a.no >= 61).map((a) => ({
  no: a.no,
  ...askBackVerdict(a.answer)
}))
report.askback_new = NEW.filter((a) => a.no >= 61).map((a) => ({
  no: a.no,
  ...askBackVerdict(a.answer)
}))
/* 5 分数 */
function hrMean(score) {
  if (!score || !Array.isArray(score.items)) return null
  const hr = score.items.filter((i) => i.no <= 16 && typeof i.total === 'number')
  return hr.length ? hr.reduce((s, i) => s + i.total, 0) / hr.length : null
}
report.hr_mean_old = hrMean(OLD_SCORE)
report.hr_mean_new = hrMean(NEW_SCORE)
report.overall_old = OLD_SCORE?.items?.length
  ? OLD_SCORE.items.reduce((s, i) => s + (i.total || 0), 0) / OLD_SCORE.items.length
  : null
report.overall_new = NEW_SCORE?.items?.length
  ? NEW_SCORE.items.reduce((s, i) => s + (i.total || 0), 0) / NEW_SCORE.items.length
  : null

/* ---------------- 输出 ---------------- */

const pct = (n, t) => `${n}/${t}`
const show = (arr) => (arr.length ? arr.join('、') : '无')

console.log('=========== 五项指标 A/B ===========')
console.log('【1 事实/口径冲突】')
console.log(`  换算/近似口径  v2.0.29 ${pct(report.rounding_old.length, 64)} → 本轮 ${pct(report.rounding_new.length, 64)}`)
console.log(`     旧: ${show(report.rounding_old)}`)
console.log(`     新: ${show(report.rounding_new)}`)
console.log(`  项目串台(≥2)   v2.0.29 ${pct(report.crosstalk_old.length, 64)} → 本轮 ${pct(report.crosstalk_new.length, 64)}`)
console.log(`     旧: ${show(report.crosstalk_old)}`)
console.log(`     新: ${show(report.crosstalk_new)}`)
console.log(`  占位符        v2.0.29 ${pct(report.placeholder_old.length, 64)} → 本轮 ${pct(report.placeholder_new.length, 64)}`)
console.log(`     旧: ${show(report.placeholder_old)}`)
console.log(`     新: ${show(report.placeholder_new)}`)
console.log('')
console.log('【2 贴岗位尾句】')
console.log(`  v2.0.29 ${pct(report.jd_flatter_old.length, 64)} → 本轮 ${pct(report.jd_flatter_new.length, 64)}`)
console.log(`     旧: ${show(report.jd_flatter_old)}`)
console.log(`     新: ${show(report.jd_flatter_new)}`)
console.log('')
console.log('【3 首句超 45 字】')
console.log(`  按第一句   v2.0.29 ${pct(report.first_sentence_over_old.length, 64)} → 本轮 ${pct(report.first_sentence_over_new.length, 64)}`)
console.log(`     旧: ${show(report.first_sentence_over_old)}`)
console.log(`     新: ${show(report.first_sentence_over_new)}`)
console.log(`  按第一行   v2.0.29 ${pct(report.first_line_over_old.length, 64)} → 本轮 ${pct(report.first_line_over_new.length, 64)}`)
console.log(`     （基线报告用的是"第一行整行"口径，新答案大量「第一，…」不分行，此口径已失真）`)
console.log(`  铺垫式开场 v2.0.29 ${pct(report.bad_opening_old.length, 64)} → 本轮 ${pct(report.bad_opening_new.length, 64)}`)
console.log(`     （真正要治的：首句是「这个问题/针对您提到的/我们先来看」这类复述或暖场，而不是结论）`)
console.log(`     旧: ${show(report.bad_opening_old)}`)
console.log(`     新: ${show(report.bad_opening_new)}`)
console.log('')
console.log('【4 反问环节 Q61–Q64】')
for (const tag of ['old', 'new']) {
  console.log(`  -- ${tag === 'old' ? 'v2.0.29' : '本轮'}`)
  for (const r of report[`askback_${tag}`]) {
    console.log(`     Q${r.no} 问号${r.q} 反转${r.reverted ? '是' : '否'} → ${r.verdict}`)
  }
}
console.log('')
console.log('【5 分节均分】')
const f = (v) => (v == null ? '（无 scores.json）' : v.toFixed(2))
console.log(`  HR 分节均分  v2.0.29 ${f(report.hr_mean_old)} → 本轮 ${f(report.hr_mean_new)}`)
console.log(`  总均分       v2.0.29 ${f(report.overall_old)} → 本轮 ${f(report.overall_new)}`)

fs.writeFileSync(path.join(DIR, 'ab-2026-11-30.json'), JSON.stringify(report, null, 2))
console.log('\n[AB] 明细写入 _qa/interview-run/ab-2026-11-30.json')