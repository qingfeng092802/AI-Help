/* eslint-disable */
/**
 * 匹配基准的共用语料与问法池。
 *
 * 语料分三层：
 *   REAL   40 条真实面试资料（覆盖 C/嵌入式、网络、前端、后端、数据库、操作系统、算法）
 *   DECOY  60 条同领域干扰项（「XX 相关知识点 N」），用来制造「库里条目一多就串味」的压力
 *
 * 问法分 10 组 × 6 个，每组考察一种失败模式，便于定位是算法哪一块不够。
 */

import type { KnowledgeBase, KnowledgeEntry } from '../../src/shared/types'

export interface Seed {
  id: string
  title: string
  body: string
  /** 人工配置的别名，用于验证「别名系统」能救回多少 */
  aliases?: string[]
}

export const REAL: Seed[] = [
  { id: 'intro', title: '自我介绍', body: '您好，我是某某，26 届本科，做嵌入式方向，负责过 IAP 升级和 Bootloader，能立即到岗。' },
  { id: 'const', title: 'const 关键字的作用', body: 'const 意味着只读。修饰普通变量防止意外修改；修饰全局变量避免被别的函数改掉；修饰指针参数表示函数不会改它指向的数据，相当于给调用者一个契约。', aliases: ['const 是干嘛的'] },
  { id: 'volatile', title: 'volatile 关键字的作用', body: 'volatile 告诉编译器不要优化这个变量，每次都从内存里读。用在中断里改的变量、多线程共享的变量、硬件寄存器。' },
  { id: 'static', title: 'static 关键字的作用', body: 'static 修饰局部变量时生命周期变成整个程序；修饰全局变量和函数时作用域限制在本文件。' },
  { id: 'ptr-ref', title: '指针和引用的区别', body: '指针有自己的地址，可以为空，可以重新赋值；引用是别名，必须初始化，不能重新绑定。' },
  { id: 'heap-stack', title: '堆和栈的区别', body: '栈由系统自动分配释放，速度快，空间小；堆由程序员申请释放，容易碎片和泄漏，空间大。' },
  { id: 'proc-thread', title: '进程和线程的区别', body: '进程有独立地址空间，线程共享进程的地址空间。进程切换开销大，线程切换开销小。' },
  { id: 'deadlock', title: '死锁的四个必要条件', body: '互斥、请求与保持、不可剥夺、循环等待。破坏任意一个就能避免死锁。' },
  { id: 'vmem', title: '虚拟内存的作用', body: '让每个进程以为自己独占连续内存，隔离地址空间，还能用磁盘扩展物理内存。' },
  { id: 'irq-poll', title: '中断和轮询的区别', body: '轮询是 CPU 主动反复查询状态，浪费 CPU；中断是外设主动通知，实时性好但上下文切换有开销。' },
  { id: 'tcp-3way', title: 'TCP 三次握手', body: '客户端发 SYN，服务端回 SYN+ACK，客户端再回 ACK。三次是为了双方都确认对方的收发能力。' },
  { id: 'tcp-4way', title: 'TCP 四次挥手', body: '因为 TCP 是全双工，两个方向要分别关闭，所以需要四次。' },
  { id: 'tcp-udp', title: 'TCP 和 UDP 的区别', body: 'TCP 面向连接、可靠、有序、有流量控制；UDP 无连接、不保证可靠，但开销小、延迟低。' },
  { id: 'http-https', title: 'HTTP 和 HTTPS 的区别', body: 'HTTPS 在 HTTP 和 TCP 之间加了 TLS，做了加密、身份认证和完整性校验，默认端口 443。' },
  { id: 'url-flow', title: '浏览器输入 URL 后发生了什么', body: 'DNS 解析、建立 TCP 连接、TLS 握手、发 HTTP 请求、服务端响应、浏览器渲染、断开连接。' },
  { id: 'dns', title: 'DNS 解析过程', body: '浏览器缓存、系统缓存、hosts、本地 DNS 服务器、根域名服务器、顶级域、权威域名服务器，逐级查询。' },
  { id: 'vue-bind', title: 'Vue 双向绑定原理', body: 'Vue2 用 Object.defineProperty 劫持属性的 getter/setter，配合发布订阅模式；Vue3 改用 Proxy 代理整个对象，能监听新增属性和数组下标。', aliases: ['MVVM', '数据响应式', 'v-model 怎么实现的'] },
  { id: 'vue-diff', title: 'Vue 的 diff 算法', body: '同层比较，用 key 做复用，双端对比减少移动。' },
  { id: 'react-vdom', title: 'React 虚拟 DOM', body: '用 JS 对象描述真实 DOM，diff 后批量更新，减少真实 DOM 操作。' },
  { id: 'closure', title: '闭包是什么', body: '函数和它引用的外部变量组成的整体。内部函数持有外部函数的变量，导致这些变量不被回收。' },
  { id: 'prototype', title: '原型链', body: '每个对象有 __proto__ 指向构造函数的 prototype，查找属性时沿这条链往上找，直到 null。' },
  { id: 'this', title: 'this 指向', body: '默认指向 window/undefined，方法调用指向调用者，call/apply/bind 可显式绑定，箭头函数继承外层 this。' },
  { id: 'eventloop', title: '事件循环 Event Loop', body: '同步代码走主栈，异步回调进任务队列。每轮先清空微任务队列，再取一个宏任务。' },
  { id: 'promise', title: 'Promise 和 async await 的区别', body: 'async await 是 Promise 的语法糖，用同步写法表达异步流程，错误处理可以用 try catch。' },
  { id: 'redis-avalanche', title: 'Redis 缓存雪崩', body: '大量 key 同时过期或 Redis 挂掉，请求全打到数据库。解决办法是过期时间加随机值、多级缓存、熔断降级。', aliases: ['缓存雪崩怎么解决'] },
  { id: 'redis-penetrate', title: 'Redis 缓存穿透', body: '查一个数据库里也不存在的 key，每次都绕过缓存打数据库。解决办法是布隆过滤器、缓存空值。' },
  { id: 'redis-breakdown', title: 'Redis 缓存击穿', body: '某个热点 key 过期瞬间大量请求打数据库。解决办法是互斥锁、热点数据永不过期。' },
  { id: 'redis-persist', title: 'Redis 持久化 RDB 和 AOF', body: 'RDB 是快照，恢复快但可能丢数据；AOF 是追加日志，数据更安全但文件大、恢复慢。' },
  { id: 'mysql-index', title: 'MySQL 索引失效的场景', body: '对索引列做函数运算、隐式类型转换、前导模糊匹配 like %x、or 条件有一边没索引、不满足最左前缀。' },
  { id: 'acid', title: '事务的四大特性', body: '原子性、一致性、隔离性、持久性。' },
  { id: 'isolation', title: '数据库隔离级别', body: '读未提交、读已提交、可重复读、串行化。级别越高并发越差。' },
  { id: 'lock', title: '乐观锁和悲观锁', body: '悲观锁假设一定冲突，先加锁；乐观锁假设不冲突，提交时用版本号校验。' },
  { id: 'gc', title: '垃圾回收机制', body: '标记清除、复制、标记整理、分代收集。新生代用复制，老年代用标记整理。' },
  { id: 'jvm', title: 'JVM 内存模型', body: '堆、方法区、虚拟机栈、本地方法栈、程序计数器。堆和方法区线程共享，其余线程私有。' },
  { id: 'hashmap', title: 'HashMap 的实现原理', body: '数组加链表加红黑树。哈希冲突用链表，链表长度超过 8 且数组长度超过 64 转红黑树。' },
  { id: 'threadpool', title: '线程池的核心参数', body: '核心线程数、最大线程数、空闲存活时间、任务队列、线程工厂、拒绝策略。' },
  { id: 'quicksort', title: '快排的时间复杂度', body: '平均 O(nlogn)，最坏 O(n^2)（已排序且取首元素为基准），空间 O(logn)。' },
  { id: 'binary-search', title: '二分查找的边界条件', body: '循环条件用 left <= right，mid 用 left + (right - left) / 2 防溢出，收缩时 left = mid + 1、right = mid - 1。' },
  { id: 'dp', title: '动态规划的思路', body: '定义状态、找状态转移方程、确定初始条件和边界、按顺序递推。关键是状态定义要无后效性。' },
  { id: 'project', title: '项目介绍', body: '储能 EMS 调度项目。我负责用 MILP 建模日前充放电计划，把求解时间从四十秒压到六秒。' }
]

const DOMAINS = ['Java', 'Python', 'Go', 'Kafka', 'Nginx', 'Docker', 'K8s', 'Spring', 'MySQL', 'Redis']
const TOPICS = ['线程池参数', '内存模型', '垃圾回收器', '负载均衡策略', '容器编排', '连接池配置', '序列化协议', '限流算法', '分库分表', '主从复制']

export const DECOY: Seed[] = Array.from({ length: 60 }, (_, i) => ({
  id: `decoy-${i}`,
  title: `${DOMAINS[i % DOMAINS.length]} 相关知识点 ${i + 1}`,
  body: `这是第 ${i + 1} 条补充资料，讲的是 ${TOPICS[i % TOPICS.length]}，用来模拟真实资料库里同领域的干扰条目。`
}))

export function allSeeds(): Seed[] {
  return [...REAL, ...DECOY]
}

export function toKb(seeds: Seed[], withAliases = false): KnowledgeBase[] {
  const entries: KnowledgeEntry[] = seeds.map((s, i) => ({
    id: s.id,
    title: s.title,
    content: s.body,
    aliases: withAliases ? s.aliases : undefined,
    source: 'manual',
    createdAt: i,
    updatedAt: i,
    isEnabled: true
  })) as KnowledgeEntry[]
  return [{ id: 'kb', name: '基准库', desc: '', createdAt: 1, entries }]
}

export interface Case {
  q: string
  /** 上一轮问题，用于验证上下文合并 */
  prev?: string
  expect: string
  note: string
}

/** 10 组 × 6 个，每组考察一种失败模式 */
export const GROUPS: { name: string; desc: string; cases: Case[] }[] = [
  {
    name: 'G1 原样问',
    desc: '问法和标题几乎一致，考察基础能力',
    cases: [
      { q: 'const 关键字的作用。', expect: 'const', note: '原样' },
      { q: 'TCP 三次握手', expect: 'tcp-3way', note: '原样' },
      { q: '事务的四大特性', expect: 'acid', note: '原样' },
      { q: '垃圾回收机制', expect: 'gc', note: '原样' },
      { q: '项目介绍', expect: 'project', note: '原样' },
      { q: '自我介绍', expect: 'intro', note: '原样' }
    ]
  },
  {
    name: 'G2 啰嗦问法',
    desc: '带「你能讲讲…吗」这类框架词，考察停用词清洗',
    cases: [
      { q: '你能讲讲 const 是干嘛的吗', expect: 'const', note: '框架词' },
      { q: '请问 TCP 三次握手的流程是什么样的', expect: 'tcp-3way', note: '框架词' },
      { q: '大概说一下进程和线程', expect: 'proc-thread', note: '框架词' },
      { q: '麻烦简单介绍一下事务的四大特性', expect: 'acid', note: '框架词' },
      { q: '那个死锁的四个条件是什么', expect: 'deadlock', note: '框架词' },
      { q: '你能聊聊事件循环吗', expect: 'eventloop', note: '框架词' }
    ]
  },
  {
    name: 'G3 口语化',
    desc: 'ASR 转写出来的口语问法，考察容错',
    cases: [
      { q: 'volatile 有啥用', expect: 'volatile', note: '口语' },
      { q: '缓存雪崩怎么解决', expect: 'redis-avalanche', note: '口语' },
      { q: '缓存穿透是什么', expect: 'redis-penetrate', note: '口语' },
      { q: '说说垃圾回收', expect: 'gc', note: '口语' },
      { q: '线程池有哪些参数', expect: 'threadpool', note: '口语' },
      { q: 'HashMap 咋实现的', expect: 'hashmap', note: '口语' }
    ]
  },
  {
    name: 'G4 同义改写',
    desc: '字面完全不沾，考察语义鸿沟（别名/向量的用武之地）',
    cases: [
      { q: 'MVVM 数据响应式原理', expect: 'vue-bind', note: '语义鸿沟' },
      { q: 'v-model 怎么实现的', expect: 'vue-bind', note: '语义鸿沟' },
      { q: '栈和堆有啥不一样', expect: 'heap-stack', note: '语义鸿沟' },
      { q: 'HTTPS 比 HTTP 安全在哪', expect: 'http-https', note: '改写' },
      { q: '怎么避免死锁', expect: 'deadlock', note: '改写' },
      { q: '内存不够用的时候系统怎么办', expect: 'vmem', note: '改写' }
    ]
  },
  {
    name: 'G5 追问',
    desc: '只有几个字，必须靠上一轮问题才能理解',
    cases: [
      { q: '那它有什么缺点', prev: 'Redis 缓存雪崩怎么解决', expect: 'redis-avalanche', note: '追问' },
      { q: '如果不用这个方案呢', prev: 'Redis 缓存雪崩怎么解决', expect: 'redis-avalanche', note: '追问' },
      { q: '这个的底层实现呢', prev: 'Vue 双向绑定原理', expect: 'vue-bind', note: '追问' },
      { q: '它和指针有啥区别', prev: '引用是什么', expect: 'ptr-ref', note: '追问' },
      { q: '那它的时间复杂度呢', prev: '快排的时间复杂度', expect: 'quicksort', note: '追问' },
      { q: '这个有什么好处', prev: '虚拟内存的作用', expect: 'vmem', note: '追问' }
    ]
  },
  {
    name: 'G6 词序颠倒',
    desc: '同样几个词换个顺序，考察匹配是否依赖字面顺序',
    cases: [
      { q: '栈和堆有什么区别', expect: 'heap-stack', note: '词序' },
      { q: '线程和进程的区别', expect: 'proc-thread', note: '词序' },
      { q: 'UDP 和 TCP 有啥不一样', expect: 'tcp-udp', note: '词序' },
      { q: 'AOF 和 RDB 的区别', expect: 'redis-persist', note: '词序' },
      { q: '悲观锁和乐观锁', expect: 'lock', note: '词序' },
      { q: '引用和指针的区别', expect: 'ptr-ref', note: '词序' }
    ]
  },
  {
    name: 'G7 易混淆三连',
    desc: '库里 const/static/volatile 三条并列，考察会不会串味',
    cases: [
      { q: 'const 关键字的作用', expect: 'const', note: '三连' },
      { q: 'static 关键字的作用', expect: 'static', note: '三连' },
      { q: 'volatile 关键字的作用', expect: 'volatile', note: '三连' },
      { q: 'static 有什么用', expect: 'static', note: '三连' },
      { q: 'const 是什么意思', expect: 'const', note: '三连' },
      { q: 'volatile 用来干嘛', expect: 'volatile', note: '三连' }
    ]
  },
  {
    name: 'G8 中英混合',
    desc: '带英文术语的问法，考察 token 化是否正确',
    cases: [
      { q: 'TCP 和 UDP 的区别', expect: 'tcp-udp', note: '中英' },
      { q: 'MySQL 索引什么时候会失效', expect: 'mysql-index', note: '中英' },
      { q: 'Redis 缓存击穿是什么', expect: 'redis-breakdown', note: '中英' },
      { q: 'JVM 内存模型分成哪几块', expect: 'jvm', note: '中英' },
      { q: 'HashMap 扩容机制', expect: 'hashmap', note: '中英' },
      { q: 'Vue 的 diff 算法怎么做的', expect: 'vue-diff', note: '中英' }
    ]
  },
  {
    name: 'G9 长问句',
    desc: '一句话里塞很多信息，噪声 token 多，考察信号提取',
    cases: [
      { q: '我想了解一下在嵌入式开发里面 const 这个关键字到底起什么作用', expect: 'const', note: '长句' },
      { q: '面试官经常问 TCP 为什么需要三次握手而不是两次，这个怎么回答', expect: 'tcp-3way', note: '长句' },
      { q: '你们项目里用 Redis 做缓存的时候有没有遇到过缓存雪崩的情况', expect: 'redis-avalanche', note: '长句' },
      { q: '数据库这块我想问下事务的四大特性具体指的是什么', expect: 'acid', note: '长句' },
      { q: '前端里面 Vue 的双向绑定原理你能详细讲一下吗', expect: 'vue-bind', note: '长句' },
      { q: '操作系统里进程和线程到底有什么区别能举个例子吗', expect: 'proc-thread', note: '长句' }
    ]
  },
  {
    name: 'G10 边缘情况',
    desc: '极短问句、只有名词、带错字等边界',
    cases: [
      { q: '闭包', expect: 'closure', note: '极短' },
      { q: '原型链', expect: 'prototype', note: '极短' },
      { q: 'this', expect: 'this', note: '极短' },
      { q: '二分查找边界', expect: 'binary-search', note: '短语' },
      { q: '快排复杂度', expect: 'quicksort', note: '短语' },
      { q: 'DNS 解析', expect: 'dns', note: '短语' }
    ]
  }
]

export function allCases(): Case[] {
  return GROUPS.flatMap((g) => g.cases)
}
