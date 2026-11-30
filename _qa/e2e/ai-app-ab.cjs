/**
 * 45 题 live A/B：任意两版答案对比（左侧基线 / 右侧本轮），版本号不写死。
 *
 * 读四个文件，不改任何东西：
 *   _qa/interview-run/ai-app/answers-v2029.json / scores-v2029.json   （基线）
 *   _qa/interview-run/ai-app/answers.json       / scores.json          （本轮）
 *
 * 口径与 ai-app-report.cjs 完全一致（同一套正则、同一个 firstSentence、同样排除
 * 「100% 靠提示词做不到」这类正确否定），否则两版之间比出来的差异全是口径差。
 *
 * 除了总分，还单列 M-1…M-7 各自要治的那一项 —— 总分涨了不代表每条规则都生效，
 * 也可能是一条大涨盖住了三条没动。判定：
 *   M-1 结构优先    →  题型为 technical/concept/design 且字数 > 400 的题数（变多=在跑满结构）
 *   M-2 绝对断言    →  ABSOLUTE 命中题数
 *   M-3 项目名预算  →  提及自家项目名的题数（2.0.32 起默认禁提；>1 次 = 越界）
 *   M-4 列举下限    →  concept 题里「列举型题面但答案少于 3 个条目」的题数
 *   M-5 首句口径    →  首句 > 45 字题数（2.0.32 回退两句式后应回到 2.0.30 的 6 题左右）
 *   M-6 元话语      →  META_TALK 命中题数
 *   M-7 数字口径    →  换算/近似命中题数（含"边界例句"不该被误判的分布描述）
 *
 * 判据同源：绝对化断言走 `_qa/e2e/absolute-claim.cjs`（与 ai-app-report.cjs 共用一份），
 * 前置否定的诚实句（「没有任何工程手段能保证百分之百」）不再被误判。
 *
 * 用法：node _qa/e2e/ai-app-ab.cjs [--left=answers-v2029.json] [--right=answers.json]
 *                                  [--left-label=v2.0.31] [--right-label=v2.0.32]
 */
const fs = require('fs')
const path = require('path')

const DIR = path.join(__dirname, '..', 'interview-run', 'ai-app')
const INPUT = JSON.parse(fs.readFileSync(path.join(__dirname, 'ai-app-input.json'), 'utf8'))

/**
 * 版本标签不再写死。
 *
 * 2026-11-30 的事故：表头写着「v2.0.29 基线 → v2.0.30」，但右列读的是 answers.json /
 * scores.json（当轮 = v2.0.31），于是三方回归报告里那张表被当成 2.0.30 的数字引用了半天，
 * 直到手工重算才发现差了一整版。表头和数据源必须由同一处决定，不能各写各的。
 *
 * 取值优先级：`--left-label` / `--right-label` CLI 参数
 *            > 数据文件自带的元信息（meta.promptVersion / promptVersion / version / label）
 *            > 缺省占位（左侧「基线」、右侧「本轮」），并显式提示「未标注版本」。
 */
function argOf(name) {
  const flag = `--${name}`
  for (let i = 0; i < process.argv.length; i++) {
    const a = process.argv[i]
    if (a === flag && process.argv[i + 1]) return process.argv[i + 1]
    if (a.startsWith(flag + '=')) return a.slice(flag.length + 1)
  }
  return ''
}
function docLabel(doc) {
  if (!doc || typeof doc !== 'object') return ''
  const m = doc.meta || {}
  return String(m.promptVersion || m.version || m.label || doc.promptVersion || doc.version || doc.label || '')
}
/** answers 文件名 → 对应 scores 文件名（answers.json → scores.json）。 */
const scoresNameOf = (f) => String(f).replace(/^answers/, 'scores')

const LEFT_FILE = argOf('left') || 'answers-v2029.json'
const RIGHT_FILE = argOf('right') || 'answers.json'

function load(f) {
  const p = path.join(DIR, f)
  if (!fs.existsSync(p)) throw new Error(`缺少 ${f}`)
  const doc = JSON.parse(fs.readFileSync(p, 'utf8'))
  return { answers: doc.answers || doc, scores: doc }
}
const OLD_A = JSON.parse(fs.readFileSync(path.join(DIR, LEFT_FILE), 'utf8'))
const NEW_A = JSON.parse(fs.readFileSync(path.join(DIR, RIGHT_FILE), 'utf8'))
const OLD_S = JSON.parse(fs.readFileSync(path.join(DIR, scoresNameOf(LEFT_FILE)), 'utf8'))
const NEW_S = JSON.parse(fs.readFileSync(path.join(DIR, scoresNameOf(RIGHT_FILE)), 'utf8'))

const LEFT_LABEL = argOf('left-label') || docLabel(OLD_A) || '基线（未标注版本）'
const RIGHT_LABEL = argOf('right-label') || docLabel(NEW_A) || '本轮（未标注版本）'

const avg = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0)
const f1 = (n) => (Math.round(n * 100) / 100).toFixed(2)
const zh = (s) => String(s || '').replace(/\s/g, '').length
const firstSentence = (s) => {
  const m = String(s || '').match(/^[\s\S]*?[。！？!?\n]/)
  return (m ? m[0] : String(s || '')).trim()
}

/* ---------- 判据（与 ai-app-report.cjs 同源：_qa/e2e/absolute-claim.cjs） ---------- */
const { isAbsoluteClaim } = require('./absolute-claim.cjs')
const BAD_OPENING =
  /^(?:这个问题|针对您提到|针对你提到|我们先来看|这块的话|首先|好的|嗯|关于您|关于你|您提到的|你提到的)/
const ROUND_STRONG = /(将近|接近|差不多|几乎|差了将近)(一倍|满值|满分|一秒|百分之)/
const ROUND_SOFT = /(八成|九成|十成|七成|六成)/g
const hasQuantContext = (t, i) => {
  const w = t.slice(Math.max(0, i - 16), i + 18)
  return /[%％]|秒|倍|条|个|分|率|万|千/.test(w)
}
const JD_FLATTER =
  /正好(对上|符合|说明).{0,6}(贵司|岗位|JD)|这也是 ?JD|我来贵司就能|这段经历正好|贵司岗位(很|特别)匹配/
const META_TALK = /(您随时打断我|打断我|我这么说您|您看这样|我讲清楚了吗)/
const INTERNAL = /(AgentDeck|SpecKit|Trinity|StackPilot)/g

/** 列举型题面：题面里问「哪些 / 分别 / 区别 / 有哪些」。 */
const ASK_LIST = /(哪些|分别|哪几|几种|需要注意什么|要考虑哪些)/
/** 答案里的条目计数：中文序号 / 阿拉伯序号 / 行首列表符，三种都认。 */
function itemCount(text) {
  const cn = (String(text).match(/(第一|第二|第三|第四|第五|其一|其二)/g) || []).length
  const yi = (String(text).match(/(一是|二是|三是|四是|五是)/g) || []).length
  const ar = (String(text).match(/^\s*\d+[.、]/gm) || []).length
  const li = (String(text).match(/^\s*[-*]\s/gm) || []).length
  return Math.max(cn, yi, ar, li)
}

const QS = new Map(INPUT.questions.map((q) => [q.no, q]))
/**
 * 「结构型题面」的识别。
 *
 * 为什么不用 questionType：answers.json / scores.json 都不带题型字段（跑测脚本只回传
 * no/section/question/answer/ms/chars），第一版用 `s.questionType` 判 M-1，结果两边
 * 都是 0 —— 不是"没有断尾"，是判据恒假。改成按题面关键词识别，宁可宽一点也别自欺。
 */
const STRUCTURAL_Q = /(设计|架构|怎么实现|如何实现|流程|步骤|有哪些|哪几|区别|差异|方案|分层|拆)/
function isStructural(q) {
  return STRUCTURAL_Q.test(String(q || ''))
}

function build(answers, scores) {
  const byNo = new Map(scores.items.map((x) => [x.no, x]))
  const rows = answers.map((a) => {
    const text = a.answer || ''
    const first = firstSentence(text)
    let soft = 0
    for (const m of text.matchAll(ROUND_SOFT)) if (hasQuantContext(text, m.index)) soft++
    return {
      ...a,
      s: byNo.get(a.no) || {},
      q: QS.get(a.no) || {},
      firstLen: zh(first),
      badOpening: BAD_OPENING.test(first),
      rounding: ROUND_STRONG.test(text) || soft > 0,
      jdFlatter: JD_FLATTER.test(text),
      metaTalk: META_TALK.test(text),
      absolute: isAbsoluteClaim(text),
      internalNames: [...new Set(text.match(INTERNAL) || [])],
      internalCount: (text.match(INTERNAL) || []).length,
      fences: (text.match(/```/g) || []).length,
      listMarks: (text.match(/^\s*(?:[-*]|\d+\.)\s/gm) || []).length,
      items: itemCount(text)
    }
  })
  const dim = {}
  for (const d of ['correct', 'depth', 'usable', 'delivery', 'total']) {
    dim[d] = avg(rows.map((r) => r.s[d] || 0))
  }
  const sections = [...new Set(answers.map((a) => a.section))]
  const sec = sections.map((s) => ({
    sec: s,
    n: rows.filter((r) => r.section === s).length,
    total: avg(rows.filter((r) => r.section === s).map((r) => r.s.total || 0))
  }))
  const verdict = {}
  for (const r of rows) verdict[r.s.verdict || '?'] = (verdict[r.s.verdict || '?'] || 0) + 1
  const nos = (fn) => rows.filter(fn).map((r) => r.no)
  return {
    rows,
    dim,
    sec,
    verdict,
    chars: Math.round(avg(rows.map((r) => r.chars))),
    charsMax: Math.max(...rows.map((r) => r.chars)),
    charsMin: Math.min(...rows.map((r) => r.chars)),
    ms: Math.round(avg(rows.map((r) => r.ms))),
    // M 系列针对性指标
    m1_long_structural: nos((r) => isStructural(r.q.question) && r.chars > 400),
    m2_absolute: nos((r) => r.absolute),
    m3_names: nos((r) => r.internalCount > 0),
    m3_over_budget: nos((r) => r.internalCount > 1),
    m4_thin_list: nos((r) => ASK_LIST.test(r.q.question || '') && r.items < 3),
    m5_first_over45: nos((r) => r.firstLen > 45),
    m6_meta: nos((r) => r.metaTalk),
    m7_rounding: nos((r) => r.rounding),
    // 其余形态指标
    bad_opening: nos((r) => r.badOpening),
    jd_flatter: nos((r) => r.jdFlatter),
    fences: nos((r) => r.fences > 0),
    list_marks: nos((r) => r.listMarks > 0),
    over400: nos((r) => r.chars > 400)
  }
}

const O = build(OLD_A.answers || OLD_A, OLD_S)
const N = build(NEW_A.answers || NEW_A, NEW_S)

/* ---------- 输出 ---------- */
const L = []
/**
 * 输出行统一在这里做一次标签替换：正文里用 `__LEFT__` / `__RIGHT__` 占位，
 * 免得每张表的列名各自抄一遍版本号 —— 抄漏一处就是一份「看串行」的报告。
 */
const p = (s = '') => {
  const line = String(s).replace(/__LEFT__/g, LEFT_LABEL).replace(/__RIGHT__/g, RIGHT_LABEL)
  L.push(line)
  console.log(line)
}
const show = (a) => (a.length ? a.join('、') : '无')
const delta = (a, b) => {
  const d = b - a
  const sign = d > 0 ? '+' : ''
  return `${f1(a)} → **${f1(b)}** (${sign}${f1(d)})`
}

p('# 45 题 live A/B · __LEFT__ → __RIGHT__')
p()
p(`> 同一份输入（${INPUT.role}｜简历 ${INPUT.resume.length} 字符｜JD 自拟 ${INPUT.jd.length} 字符｜真实知识库 19 条）`)
p('> 同一模型 `DeepSeek-V4.1-Flash-1017-Event`、同一评分器（temperature=0，8 题一批）、同一套判据。')
p('> 每题 `saveTurn:false` 独立作答，走完整链（题型判定 → 字数预算 → 知识库检索 → 前缀缓存）。')
p()
p('## 一、总分与四维')
p()
p('| 维度 | 权重 | __LEFT__ | __RIGHT__ | 变化 |')
p('|---|---|---|---|---|')
const W = { correct: '0.4', depth: '0.25', usable: '0.25', delivery: '0.1', total: '—' }
const NAME = {
  correct: '事实与准确性',
  depth: '深度',
  usable: '可念性',
  delivery: '表达形态',
  total: '**总分**'
}
for (const d of ['correct', 'depth', 'usable', 'delivery', 'total']) {
  p(`| ${NAME[d]} | ${W[d]} | ${f1(O.dim[d])} | **${f1(N.dim[d])}** | ${delta(O.dim[d], N.dim[d])} |`)
}
p()
p('## 二、评级分布')
p()
p('| 评级 | __LEFT__ | __RIGHT__ |')
p('|---|---|---|')
for (const v of ['优秀', '良好', '及格', '偏弱']) {
  p(`| ${v} | ${(O.verdict[v] || 0)} | ${(N.verdict[v] || 0)} |`)
}
p()
p('## 三、分节均分')
p()
p('| 分节 | 题数 | __LEFT__ | __RIGHT__ | 变化 |')
p('|---|---|---|---|---|')
for (const s of O.sec) {
  const n = N.sec.find((x) => x.sec === s.sec)
  p(`| ${s.sec} | ${s.n} | ${f1(s.total)} | ${f1(n ? n.total : 0)} | ${delta(s.total, n ? n.total : 0)} |`)
}
p()
p('## 四、M-1…M-7 逐条验证')
p()
p('| 编号 | 要治的 | 判据 | __LEFT__ | __RIGHT__ |')
p('|---|---|---|---|---|')
p(
  `| M-1 | 结构没讲完就断尾 | 结构型题面且 >400 字 | ${O.m1_long_structural.length} | ${N.m1_long_structural.length} |`
)
p(`| M-2 | 绝对化断言 | 「百分之百/压到零/零失败」 | ${show(O.m2_absolute.map((x) => '#' + x))} | ${show(N.m2_absolute.map((x) => '#' + x))} |`)
p(`| M-3 | 项目名顶替通用手段 | 提及自家项目名（2.0.32 起默认禁提） | ${show(O.m3_names.map((x) => '#' + x))} | ${show(N.m3_names.map((x) => '#' + x))} |`)
p(`| M-3 | 同上（只报名字、没带数字 = 空壳） | 次数 > 1 | ${show(O.m3_over_budget.map((x) => '#' + x))} | ${show(N.m3_over_budget.map((x) => '#' + x))} |`)
p(`| M-4 | 列举题只答一两个 | 列举型题面 + 条目 <3 | ${show(O.m4_thin_list.map((x) => '#' + x))} | ${show(N.m4_thin_list.map((x) => '#' + x))} |`)
p(`| M-5 | 首句过长 | 首句 >45 字 | ${show(O.m5_first_over45.map((x) => '#' + x))} | ${show(N.m5_first_over45.map((x) => '#' + x))} |`)
p(`| M-6 | 对考官说的元话语 | 「您随时打断我」等 | ${show(O.m6_meta.map((x) => '#' + x))} | ${show(N.m6_meta.map((x) => '#' + x))} |`)
p(`| M-7 | 数字换算/近似 | 「八成/接近满值」 | ${show(O.m7_rounding.map((x) => '#' + x))} | ${show(N.m7_rounding.map((x) => '#' + x))} |`)
p()
p('## 五、其余形态指标（回归看有没有被带坏）')
p()
p('| 指标 | __LEFT__ | __RIGHT__ |')
p('|---|---|---|')
p(`| 铺垫式开场 | ${show(O.bad_opening.map((x) => '#' + x))} | ${show(N.bad_opening.map((x) => '#' + x))} |`)
p(`| 贴岗位尾句 | ${show(O.jd_flatter.map((x) => '#' + x))} | ${show(N.jd_flatter.map((x) => '#' + x))} |`)
p(`| 代码围栏 | ${show(O.fences.map((x) => '#' + x))} | ${show(N.fences.map((x) => '#' + x))} |`)
p(`| Markdown 列表符号 | ${show(O.list_marks.map((x) => '#' + x))} | ${show(N.list_marks.map((x) => '#' + x))} |`)
p(`| 超 400 字 | ${show(O.over400.map((x) => '#' + x))} | ${show(N.over400.map((x) => '#' + x))} |`)
p(`| 平均字数 | ${O.chars} | ${N.chars} |`)
p(`| 最长/最短 | ${O.charsMax} / ${O.charsMin} | ${N.charsMax} / ${N.charsMin} |`)
p(`| 平均耗时 | ${O.ms} ms | ${N.ms} ms |`)
p()
p('## 六、逐题升降（|Δ| ≥ 0.5 才列）')
p()
p('| 题号 | 分节 | __LEFT__ | __RIGHT__ | Δ | 说明 |')
p('|---|---|---|---|---|---|')
const byOld = new Map(O.rows.map((r) => [r.no, r]))
for (const r of N.rows) {
  const o = byOld.get(r.no)
  if (!o) continue
  const d = (r.s.total || 0) - (o.s.total || 0)
  if (Math.abs(d) < 0.5) continue
  const reason = d > 0 ? (r.s.reason || '') : (o.s.reason || '')
  p(`| #${r.no} | ${r.section} | ${f1(o.s.total || 0)} | ${f1(r.s.total || 0)} | ${d > 0 ? '+' : ''}${f1(d)} | ${String(reason).slice(0, 70)} |`)
}
p()
const up = N.rows.filter((r) => ((r.s.total || 0) - (byOld.get(r.no)?.s.total || 0)) >= 0.5).length
const down = N.rows.filter((r) => ((r.s.total || 0) - (byOld.get(r.no)?.s.total || 0)) <= -0.5).length
p(`升 ≥0.5 的 ${up} 题，降 ≥0.5 的 ${down} 题，其余 ${N.rows.length - up - down} 题不变或小幅波动。`)
p()
p('[AB] 结束时打印上面全部内容；明细 JSON 另存 ai-app/ab.json')

fs.writeFileSync(
  path.join(DIR, 'ab.json'),
  JSON.stringify(
    {
      labels: { left: LEFT_LABEL, right: RIGHT_LABEL, leftFile: LEFT_FILE, rightFile: RIGHT_FILE },
      oldDim: O.dim,
      newDim: N.dim,
      oldVerdict: O.verdict,
      newVerdict: N.verdict,
      oldSec: O.sec,
      newSec: N.sec,
      m: {
        m1: [O.m1_long_structural.length, N.m1_long_structural.length],
        m2: [O.m2_absolute, N.m2_absolute],
        m3: [O.m3_names, N.m3_names],
        m3b: [O.m3_over_budget, N.m3_over_budget],
        m4: [O.m4_thin_list, N.m4_thin_list],
        m5: [O.m5_first_over45, N.m5_first_over45],
        m6: [O.m6_meta, N.m6_meta],
        m7: [O.m7_rounding, N.m7_rounding]
      },
      chars: [O.chars, N.chars],
      ms: [O.ms, N.ms]
    },
    null,
    2
  )
)

