/* eslint-disable */
/**
 * 知识库匹配方案对照基准。
 *
 * 回答三个问题：当前匹配漏在哪、几种改进各能救回多少、各要花多少时间。
 *
 * 数据是 60 条真实风格的八股资料 + 20 个真实口播问法（含同义改写、啰嗦问法、
 * 追问）。每个问法标注了「应该命中哪一条」，算命中率。
 *
 * 跑法：
 *   npx esbuild _qa/kb-match-bench.ts --bundle --platform=node --format=cjs \
 *     --outfile=_qa/kb-match-bench.cjs --external:electron && node _qa/kb-match-bench.cjs
 */

import { findKbMatch } from '../src/shared/kbMatch'
import type { KnowledgeBase, KnowledgeEntry } from '../src/shared/types'

/* ------------------------------------------------------------------ */
/* 语料                                                                */
/* ------------------------------------------------------------------ */

interface Seed {
  id: string
  title: string
  body: string
  /** 人工配置的别名，用于验证「别名系统」能救回多少 */
  aliases?: string[]
}

const SEEDS: Seed[] = [
  { id: 'intro', title: '自我介绍', body: '您好，我是某某，26 届本科，做嵌入式方向，负责过 IAP 升级和 Bootloader。' },
  { id: 'const', title: 'const 关键字的作用', body: 'const 意味着只读。修饰普通变量防止意外修改；修饰全局变量避免被别的函数改掉；修饰指针参数表示函数不会改它指向的数据，相当于给调用者一个契约。', aliases: ['const 是干嘛的', 'const 有什么用'] },
  { id: 'volatile', title: 'volatile 关键字的作用', body: 'volatile 告诉编译器不要优化这个变量，每次都从内存里读。用在中断里改的变量、多线程共享的变量、硬件寄存器。' },
  { id: 'static', title: 'static 关键字的作用', body: 'static 修饰局部变量时生命周期变成整个程序；修饰全局变量和函数时作用域限制在本文件。' },
  { id: 'ptr-ref', title: '指针和引用的区别', body: '指针有自己的地址，可以为空，可以重新赋值；引用是别名，必须初始化，不能重新绑定。' },
  { id: 'heap-stack', title: '堆和栈的区别', body: '栈由系统自动分配释放，速度快，空间小；堆由程序员申请释放，容易碎片和泄漏，空间大。' },
  { id: 'proc-thread', title: '进程和线程的区别', body: '进程有独立地址空间，线程共享进程的地址空间。进程切换开销大，线程切换开销小。' },
  { id: 'tcp-3way', title: 'TCP 三次握手', body: '客户端发 SYN，服务端回 SYN+ACK，客户端再回 ACK。三次是为了双方都确认对方的收发能力。' },
  { id: 'tcp-4way', title: 'TCP 四次挥手', body: '因为 TCP 是全双工，两个方向要分别关闭，所以需要四次。' },
  { id: 'http-https', title: 'HTTP 和 HTTPS 的区别', body: 'HTTPS 在 HTTP 和 TCP 之间加了 TLS，做了加密、身份认证和完整性校验，默认端口 443。' },
  { id: 'vue-bind', title: 'Vue 双向绑定原理', body: 'Vue2 用 Object.defineProperty 劫持属性的 getter/setter，配合发布订阅模式；Vue3 改用 Proxy 代理整个对象，能监听新增属性和数组下标。', aliases: ['MVVM', '数据响应式', 'v-model 怎么实现的'] },
  { id: 'vue-diff', title: 'Vue 的 diff 算法', body: '同层比较，用 key 做复用，双端对比减少移动。' },
  { id: 'react-vdom', title: 'React 虚拟 DOM', body: '用 JS 对象描述真实 DOM，diff 后批量更新，减少真实 DOM 操作。' },
  { id: 'redis-avalanche', title: 'Redis 缓存雪崩', body: '大量 key 同时过期或 Redis 挂掉，请求全打到数据库。解决办法是过期时间加随机值、多级缓存、熔断降级。', aliases: ['缓存雪崩怎么解决'] },
  { id: 'redis-penetrate', title: 'Redis 缓存穿透', body: '查一个数据库里也不存在的 key，每次都绕过缓存打数据库。解决办法是布隆过滤器、缓存空值。' },
  { id: 'redis-breakdown', title: 'Redis 缓存击穿', body: '某个热点 key 过期瞬间大量请求打数据库。解决办法是互斥锁、热点数据永不过期。' },
  { id: 'mysql-index', title: 'MySQL 索引失效的场景', body: '对索引列做函数运算、隐式类型转换、前导模糊匹配 like %x、or 条件有一边没索引、不满足最左前缀。' },
  { id: 'acid', title: '事务的四大特性', body: '原子性、一致性、隔离性、持久性。' },
  { id: 'gc', title: '垃圾回收机制', body: '标记清除、复制、标记整理、分代收集。新生代用复制，老年代用标记整理。' },
  { id: 'deadlock', title: '死锁的四个必要条件', body: '互斥、请求与保持、不可剥夺、循环等待。破坏任意一个就能避免死锁。' }
]

/** 把种子扩到 60 条，模拟真实规模的干扰项 */
const FILLERS: Seed[] = Array.from({ length: 40 }, (_, i) => ({
  id: `fill-${i}`,
  title: `${['Java', 'Python', 'Go', 'Kafka', 'Nginx', 'Docker', 'K8s'][i % 7]} 相关知识点 ${i + 1}`,
  body: `这是第 ${i + 1} 条补充资料的正文，讲的是 ${['线程池参数', '内存模型', '垃圾回收器', '负载均衡策略', '容器编排'][i % 5]}，用来模拟真实资料库里的干扰条目。`
}))

const ALL_SEEDS = [...SEEDS, ...FILLERS]

function toKb(seeds: Seed[], withAliases: boolean): KnowledgeBase {
  const entries: KnowledgeEntry[] = seeds.map((s) => ({
    id: s.id,
    title: s.title,
    content: s.body,
    aliases: withAliases ? s.aliases : undefined,
    source: 'manual',
    createdAt: 1,
    updatedAt: 1,
    isEnabled: true
  }))
  return { id: 'kb', name: '基准库', desc: '', createdAt: 1, entries }
}

/* ------------------------------------------------------------------ */
/* 测试问法                                                            */
/* ------------------------------------------------------------------ */

interface Case {
  q: string
  /** 上一轮问题，用于验证上下文合并 */
  prev?: string
  expect: string
  note: string
}

const CASES: Case[] = [
  { q: 'const 关键字的作用。', expect: 'const', note: '原样问' },
  { q: '你能讲讲 const 是干嘛的吗', expect: 'const', note: '啰嗦问法' },
  { q: 'volatile 有啥用', expect: 'volatile', note: '口语' },
  { q: '栈和堆有啥不一样', expect: 'heap-stack', note: '口语' },
  { q: 'TCP 为啥要握三次手', expect: 'tcp-3way', note: '改写' },
  { q: 'Vue 那个双向绑定是怎么实现的', expect: 'vue-bind', note: '啰嗦' },
  { q: 'MVVM 数据响应式原理', expect: 'vue-bind', note: '同义改写（字面不沾）' },
  { q: 'v-model 怎么实现的', expect: 'vue-bind', note: '同义改写（字面不沾）' },
  { q: '缓存雪崩怎么解决', expect: 'redis-avalanche', note: '口语' },
  { q: '缓存穿透是什么', expect: 'redis-penetrate', note: '口语' },
  { q: '说说垃圾回收', expect: 'gc', note: '口语' },
  { q: 'MySQL 索引什么时候会失效', expect: 'mysql-index', note: '改写' },
  { q: '那它有什么缺点', prev: 'Redis 缓存雪崩怎么解决', expect: 'redis-avalanche', note: '追问（必须靠上下文）' },
  { q: '如果不用这个方案呢', prev: 'Redis 缓存雪崩怎么解决', expect: 'redis-avalanche', note: '追问（必须靠上下文）' },
  { q: '这个的底层实现呢', prev: 'Vue 双向绑定原理', expect: 'vue-bind', note: '追问（必须靠上下文）' },
  { q: '它和指针有啥区别', prev: '引用是什么', expect: 'ptr-ref', note: '追问' },
  { q: '大概说一下进程和线程', expect: 'proc-thread', note: '停用词' },
  { q: '那个死锁的四个条件是什么', expect: 'deadlock', note: '停用词' },
  { q: '请问事务的四大特性有哪些', expect: 'acid', note: '停用词' },
  { q: 'HTTPS 比 HTTP 安全在哪', expect: 'http-https', note: '改写' }
]

/* ------------------------------------------------------------------ */
/* 变体 1：停用词清洗                                                  */
/* ------------------------------------------------------------------ */

/**
 * 只剥「提问框架词」，不碰「区别 / 原理 / 作用 / 怎么 / 为什么」这类有信息量的词。
 * 剥多了会让问题过短，撞上 KB_MATCH_MIN_QUERY。
 */
const STOP_PHRASES = [
  '请问',
  '你能',
  '您能',
  '可以',
  '麻烦',
  '帮我',
  '大概',
  '简单',
  '简要',
  '说一下',
  '讲讲',
  '说说',
  '聊聊',
  '谈谈',
  '介绍一下',
  '那个',
  '这个',
  '一下',
  '是干嘛的',
  '有啥用',
  '是什么呢',
  '有哪些'
]

function stripStopPhrases(q: string): string {
  let out = q
  for (const p of STOP_PHRASES) out = out.split(p).join('')
  return out.replace(/\s+/g, ' ').trim()
}

/* ------------------------------------------------------------------ */
/* 变体 2：别名（把 aliases 当成额外标题跑一遍匹配）                     */
/* ------------------------------------------------------------------ */

function matchWithAliases(
  q: string,
  seeds: Seed[],
  activeIds: string[]
): { id: string | null; hits: number } {
  const base = findKbMatch(q, [toKb(seeds, true)], activeIds)
  if (base) return { id: base.entryId, hits: 1 }

  // 别名单独跑：把每个别名当成一条「临时条目」的标题
  let hits = 0
  let best: string | null = null
  for (const s of seeds) {
    if (!s.aliases?.length) continue
    const fake: KnowledgeBase[] = [
      {
        id: 'kb',
        name: '别名',
        desc: '',
        createdAt: 1,
        entries: s.aliases.map((a, i) => ({
          id: s.id,
          title: a,
          content: s.body,
          source: 'manual',
          createdAt: i,
          updatedAt: i,
          isEnabled: true
        }))
      }
    ]
    if (findKbMatch(q, fake, ['kb'])) {
      hits += 1
      best = best ?? s.id
    }
  }
  return { id: best, hits }
}

/* ------------------------------------------------------------------ */
/* 变体 3：上下文合并                                                  */
/* ------------------------------------------------------------------ */

/** 短问题 + 没有具体名词 → 拼上一轮 */
const VAGUE =
  /^(那|这|它|他|她)?(它|这个|那个|这样|那么)?(又|还)?(有|是)?(什么|啥|怎么|如何|为什么|为啥)?(呢|吗|吧)?[?？。！!]*$/

function shouldMerge(prev: string | undefined, q: string): boolean {
  if (!prev) return false
  const bare = q.replace(/[\s。，、？！,.?!]/g, '')
  return bare.length <= 12 && (VAGUE.test(bare) || /(它|这个|那个|这样|那么|该方案|这套)/.test(bare))
}

/* ------------------------------------------------------------------ */
/* 变体 4：BM25（中文按 bigram，英文按词）                              */
/* ------------------------------------------------------------------ */

function tokenize(text: string): string[] {
  const norm = String(text ?? '')
    .toLowerCase()
    .replace(/[\s。．.，,、！!？?；;：:…~～"'“”‘’（）()【】\[\]《》<>—\-_/\\|]/g, '')
  const out: string[] = []
  // 英文/数字按词
  for (const m of norm.matchAll(/[a-z0-9+#.]{2,}/g)) out.push(m[0])
  // 中文按 bigram（单字不单独成词，避免噪声）
  const cjk = norm.replace(/[a-z0-9+#.]/g, '')
  for (let i = 0; i < cjk.length - 1; i += 1) out.push(cjk.slice(i, i + 2))
  return out
}

interface Bm25Index {
  docs: { id: string; tf: Map<string, number>; len: number }[]
  idf: Map<string, number>
  avgLen: number
}

function buildBm25(seeds: Seed[]): Bm25Index {
  const docs = seeds.map((s) => {
    const tokens = tokenize(`${s.title} ${s.title} ${s.body}`) // 标题加权：重复一次
    const tf = new Map<string, number>()
    for (const t of tokens) tf.set(t, (tf.get(t) ?? 0) + 1)
    return { id: s.id, tf, len: tokens.length }
  })
  const df = new Map<string, number>()
  for (const d of docs) for (const t of d.tf.keys()) df.set(t, (df.get(t) ?? 0) + 1)
  const N = docs.length
  const idf = new Map<string, number>()
  for (const [t, n] of df) idf.set(t, Math.log(1 + (N - n + 0.5) / (n + 0.5)))
  const avgLen = docs.reduce((a, d) => a + d.len, 0) / Math.max(1, N)
  return { docs, idf, avgLen }
}

function bm25Top1(index: Bm25Index, q: string, k1 = 1.5, b = 0.75): { id: string; score: number } | null {
  const qTokens = [...new Set(tokenize(q))]
  let best: { id: string; score: number } | null = null
  for (const d of index.docs) {
    let score = 0
    for (const t of qTokens) {
      const f = d.tf.get(t)
      if (!f) continue
      const idf = index.idf.get(t) ?? 0
      score += (idf * f * (k1 + 1)) / (f + k1 * (1 - b + (b * d.len) / index.avgLen))
    }
    if (score > 0 && (!best || score > best.score)) best = { id: d.id, score }
  }
  return best
}

/* ------------------------------------------------------------------ */
/* 跑                                                                  */
/* ------------------------------------------------------------------ */

const ACTIVE = ['kb']
const baseline = [toKb(ALL_SEEDS, false)]
const withAliasKb = ALL_SEEDS

interface Row {
  q: string
  note: string
  expect: string
  base: string | null
  stop: string | null
  alias: string | null
  ctx: string | null
  bm25: string | null
  /** 级联组合：当前 → 剥停用词 → 别名 → 上下文 → BM25，取第一个非空 */
  combo: string | null
}

function hitId(m: { entryId: string } | null): string | null {
  return m ? m.entryId : null
}

const rows: Row[] = []

for (const c of CASES) {
  const base = hitId(findKbMatch(c.q, baseline, ACTIVE))

  const stopQ = stripStopPhrases(c.q)
  const stop = hitId(findKbMatch(stopQ, baseline, ACTIVE))

  const alias = matchWithAliases(c.q, withAliasKb, ACTIVE).id

  const mergedQ = shouldMerge(c.prev, c.q) ? `${c.prev} ${c.q}` : c.q
  const ctx = hitId(findKbMatch(mergedQ, baseline, ACTIVE))

  rows.push({ q: c.q, note: c.note, expect: c.expect, base, stop, alias, ctx, bm25: null, combo: null })
}

// BM25 单独跑一遍并计时
const index = buildBm25(ALL_SEEDS)
const bm25Start = process.hrtime.bigint()
for (let i = 0; i < rows.length; i += 1) {
  const top = bm25Top1(index, rows[i].q)
  // BM25 是「打分排序」，没有阈值，需要一个门槛才算命中，这里用 top1 且分数 > 阈值
  rows[i].bm25 = top && top.score >= 6 ? top.id : null
}
const bm25Ms = Number(process.hrtime.bigint() - bm25Start) / 1e6

// 级联组合：按「当前 → 剥停用词 → 别名 → 上下文 → BM25」取第一个非空。
// 这正是上线时的兜底顺序——前一档命中即止，所以前一档的误命中会挡住后面的正确结果。
for (const r of rows) {
  r.combo = r.base ?? r.stop ?? r.alias ?? r.ctx ?? r.bm25
}

/* ------------------------------------------------------------------ */
/* 报告                                                                */
/* ------------------------------------------------------------------ */

const COLS: { key: keyof Omit<Row, 'q' | 'note' | 'expect'>; label: string }[] = [
  { key: 'base', label: '当前' },
  { key: 'alias', label: '别名' },
  { key: 'ctx', label: '上下文' },
  { key: 'bm25', label: 'BM25' },
  { key: 'combo', label: '组合' }
]

const pad = (s: string, n: number): string => {
  const w = [...s].reduce((a, ch) => a + (ch.charCodeAt(0) > 127 ? 2 : 1), 0)
  return s + ' '.repeat(Math.max(0, n - w))
}

console.log(`语料：${ALL_SEEDS.length} 条（${SEEDS.length} 条真实 + ${FILLERS.length} 条干扰）`)
console.log(`问法：${CASES.length} 个\n`)

console.log(pad('问法', 34) + pad('类型', 20) + COLS.map((c) => pad(c.label, 8)).join(''))
console.log('-'.repeat(110))
for (const r of rows) {
  const cells = COLS.map((c) => {
    const v = r[c.key]
    const mark = v === r.expect ? '✓' : v ? '✗' : '·'
    return pad(mark, 8)
  }).join('')
  console.log(pad(r.q, 34) + pad(r.note, 20) + cells)
}

console.log('-'.repeat(110))
for (const c of COLS) {
  const ok = rows.filter((r) => r[c.key] === r.expect).length
  const wrong = rows.filter((r) => r[c.key] && r[c.key] !== r.expect).length
  console.log(
    pad(c.label, 10) + `命中 ${ok}/${rows.length}` + `（误命中 ${wrong}，未命中 ${rows.length - ok - wrong}）`
  )
}

/* ------------------------------------------------------------------ */
/* 延迟                                                                */
/* ------------------------------------------------------------------ */

function timeIt(label: string, fn: () => void, iter = 200): void {
  fn() // 预热
  const t0 = process.hrtime.bigint()
  for (let i = 0; i < iter; i += 1) fn()
  const ms = Number(process.hrtime.bigint() - t0) / 1e6 / iter
  console.log(pad(label, 26) + `${ms.toFixed(3)} ms/次`)
}

console.log('\n=== 单次匹配耗时（60 条语料，200 次平均） ===')
timeIt('当前 findKbMatch', () => findKbMatch('Vue 那个双向绑定是怎么实现的', baseline, ACTIVE))
timeIt('+ 停用词清洗', () => findKbMatch(stripStopPhrases('你能讲讲 const 是干嘛的吗'), baseline, ACTIVE))
timeIt('+ 别名（最坏 20 条别名）', () => matchWithAliases('MVVM 数据响应式原理', withAliasKb, ACTIVE))
timeIt('BM25 全量打分', () => bm25Top1(index, 'Vue 那个双向绑定是怎么实现的'))
console.log(pad('BM25 建索引（一次性）', 26) + `${((): string => {
  const t0 = process.hrtime.bigint()
  buildBm25(ALL_SEEDS)
  return (Number(process.hrtime.bigint() - t0) / 1e6).toFixed(2) + ' ms'
})()}`)
console.log(`\n（BM25 20 个问法合计 ${bm25Ms.toFixed(2)} ms，平均 ${(bm25Ms / rows.length).toFixed(3)} ms/次）`)
