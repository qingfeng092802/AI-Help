/**
 * 高频必考「速答卡」—— 归一化之后、知识库检索之前的硬短路层。
 *
 * 为什么不让知识库来做这件事（2026-11-10 真实 HR 面复盘）：
 *
 *   第 1 题  「我是比特鹰的 HR…你现在在哪个城市？」→ 命中《自我介绍》400 字通稿；
 *   第 14 题 「学的能源与动力工程，为什么做技术开发？」→ 命中《为什么投递我们公司前端岗》；
 *   第 20 题 「对加班和单休的看法？」→ 命中《个人技术短板》，在 HR 面前主动自爆 Flutter 缺口。
 *
 * 三者的共同点不是「匹配算法不够准」，而是**这类题根本不该交给覆盖率检索**：
 * 它们有唯一正确、且必须简短的答法，一旦进入字面/BM25 通道，任何一条
 * 含「你 / 有 / 什么」的长条目都可能靠虚词赢下排序。
 *
 * 所以这里用「正则锁定题槽 + 固定口语稿 + 绕开模型」：
 *   · 命中即短路，不再调 findKbMatch，伪命中从根上消失；
 *   · 绕开模型，答案一字不差、零首字延迟、不会写出 400 字技术报告；
 *   · 首行是一句 ≤20 字的速答锚点，OverlayAnswer 会把首句放大（splitFirstSentence）；
 *   · cues 写进 turn.cuePoints，复盘清单直接用静态提纲，不再机器抽残句。
 *
 * 内置在代码而不是写进用户数据目录，是有意为之：
 * 应用在运行时持有数据库内存副本，外部改写 JSON 会被整份覆盖（2026-11-09 实测）。
 * 随包发布即可生效，用户不需要手动导入。
 *
 * 纯函数、无 Electron/fs/DOM 依赖，主进程与 Vitest 都能直接调用。
 */

/**
 * Alt+X「静默中止」后留在提示板上的垫话。
 *
 * v2.0.24：原来按 Alt+X 是把整屏清成空白，念到一半被打断时等于当面告诉
 * 面试官「我卡住了」。现在掐断生成不变，但留一句能直接照念的收尾台阶，
 * 屏幕不空、话头不断。放在 shared 里是为了让渲染端和单测共用同一句，
 * 避免 UI 改了文案、验收还在断言旧句子。
 *
 * 刻意不用问号：提示板上的所有话术都以句号收尾，念出来是陈述而不是反问。
 */
export const ABORT_FILLER_LINE = '好的面试官，关于这块我先简单汇报到这里。'

export interface RescueCard {
  id: string
  /** 复盘/日志用的题槽名 */
  title: string
  /**
   * 命中规则，对**归一化后**的问句做 test()；顺序即优先级。
   *
   * 可空：只由热键触发的急救卡（见 `PANIC_ONLY_CARDS`）没有触发句式，
   * 它出现在屏幕上的唯一理由是候选人按了 Alt+1..5，不该被任何正则自动命中。
   */
  pattern?: RegExp
  /** 首行 3 秒速答锚点：≤20 字、完整短句、不带 Markdown（加粗会让首句放大失效） */
  anchor: string
  /** 口语正文：2~3 句大白话，不堆小数点指标，不出现问号 */
  answer: string
  /** 复盘清单静态提纲：结论 / 动作 / 结果 */
  cues: [string, string, string]
}

/**
 * 卡片表。越具体越靠前。
 *
 * 前三张是「槽位纠错」：把被知识库抢走的 HR 题拿回来。
 * 后三张是「救命防守」：真实录音里连续卡壳/踩雷的三道连环追问。
 */
export const RESCUE_CARDS: RescueCard[] = [
  {
    id: 'hr-city',
    title: 'HR破冰：所在城市与到岗状态',
    // 自报家门 + 城市询问。归一化会去掉标点并小写化，所以 HR 写小写并加 i。
    pattern: /我是.{0,8}(hr|人事|面试官|负责人)|在哪个城市|在什么城市|现在在哪|人在哪|目前在哪|在哪个地方/i,
    anchor: '天津求职，一周内可到岗。',
    answer:
      '目前在天津，最近半个月在集中看机会，随时可以配合线上复试，也能去深圳当面沟通，一周内可以到岗。',
    cues: ['目前在天津集中看机会', '随时配合线上复试或去深圳沟通', '一周内可以到岗']
  },
  {
    id: 'hr-overtime',
    title: 'HR面：加班与单休看法',
    pattern: /加班|单休|大小周|作息|工作强度|抗压.*(看法|怎么看|接受)/,
    anchor: '能接受，目标明确就不算内耗。',
    answer:
      '完全可以理解和接受。我自己做开源项目冲刺期也是高强度推进，只要团队目标明确、是在打磨真实产品而不是无效内耗，单休和加班节奏我都能适应。',
    cues: ['完全可以理解和接受', '开源项目冲刺期也是高强度推进', '目标明确就不是无效内耗']
  },
  {
    id: 'career-switch',
    title: '跨专业转开发原因',
    // 只收「问转行原因」，不收裸「能源」——否则「讲讲你做的能源调度项目」
    // 会被这张卡劫持成一段转行初心，答非所问。
    pattern:
      /能源与动力工程|能源跟动力工程|学的是能源|本专业|跨专业|没找本专业|为什么.{0,8}(去做技术开发|做技术|转行|转开发)/,
    anchor: '写工况脚本时发现更想做产品。',
    answer:
      '本科做能源课题要写脚本处理工况数据，那时发现自己对写代码、把产品做出来让人上手用的热情，远高于画工程图纸，所以大二起系统自学了前后端，独立交付了四个开源工程。工程建模的思维其实是相通的。',
    cues: ['写脚本处理工况数据时发现更爱做产品', '大二起系统自学前后端', '独立交付四个开源工程']
  },
  {
    id: 'ai-dependency',
    title: '开源项目是不是全靠 AI 写 / 除 AI 外怎么精进',
    pattern: /都是用\s*ai|全靠\s*ai|除了.*ai.*精进|自己去精进.*技术|精进.*(底层|技术)|是不是.*ai.*写/i,
    anchor: 'AI只写样板，架构与验收我做。',
    answer:
      'AI 只是帮我省掉重复的样板代码，核心的状态拆分、接口契约和异常降级全是我自己设计的，每次生成完我都会逐行过一遍改动对比并跑通测试才合并。除了用 AI，我平时很注重手写底层组件，比如前两周刚手写了一个固定行高的虚拟滚动列表，只渲染可视区的节点，解决两千行流式日志滚动掉帧的问题。',
    cues: ['AI只写样板代码', '架构与改动验收自己把控', '手写可视区虚拟列表防卡顿']
  },
  {
    id: 'source-code',
    title: '平时看过哪些前端技术源码',
    pattern: /看过.*源码|读过.*源码|哪些.*源码|翻过.*源码/,
    anchor: '闭包浅比较，并发调度，请求合并。',
    answer:
      '我习惯带着性能问题去翻源码，看得最多的是状态库 Zustand 和 React 调度器。Zustand 核心就是用闭包存状态，更新时做引用浅比较，所以我做流式控制台时专门改成按字段精确订阅，避免整棵组件树重渲染。另外也看过请求缓存库怎么把相同 key 的并发请求合并成一个 Promise。',
    cues: ['带着性能问题读 Zustand 与 React 调度器', '按字段精确订阅避免整树重渲染', '看请求缓存库做并发合并']
  },
  {
    id: 'favorite-product',
    title: '最喜欢的互联网产品与印象深刻的交互细节',
    pattern: /最喜欢的.*产品|互联网产品|交互.*细节|体验.*印象深刻|印象深刻.*交互|喜欢.*产品.*为什么/,
    anchor: '乐观更新，断网保住输入内容。',
    answer:
      '我最常琢磨的是微信和飞书的交互细节。印象最深的有两点，一是发消息时的乐观更新，点发送瞬间就上屏，不用等接口转圈；二是异常兜底，我做知识库控制台时借鉴了这个思路，接口报错或断网时绝不只弹一句请求失败，而是帮用户保住输入框里敲了一半的字，并按错误码给出重试引导。',
    cues: ['微信和飞书的克制交互', '乐观更新：点发送瞬间上屏', '断网报错保留已输入内容']
  }
]

/**
 * 匹配一张速答卡。
 *
 * 传入必须是 `normalizeInterviewQuery(...).normalized`：错词已纠（比特印→比特鹰、
 * 雷特19→React 19）、标点已去、已小写。这里只做整串正则，不做覆盖率打分。
 */
export function matchRescueCard(normalizedQuestion: string): RescueCard | null {
  const text = String(normalizedQuestion ?? '')
  if (!text) return null
  for (const card of RESCUE_CARDS) {
    // 没有触发句式的卡只服务热键，不参与自动命中
    if (!card.pattern) continue
    if (card.pattern.test(text)) return card
  }
  return null
}

/**
 * 拼出提示板文本：首行锚点单独成句，后面接口语正文。
 *
 * 首行不带 `**`：`splitFirstSentence` 见到 Markdown 标记会放弃首句放大，
 * 那样「3 秒速瞄大字报」就没了。锚点本身是完整短句，以句号结尾。
 */
export function buildRescueAnswer(card: RescueCard): string {
  const anchor = String(card.anchor ?? '').trim().replace(/[。！？!?]*$/, '') + '。'
  return `${anchor}\n${String(card.answer ?? '').trim()}`
}

/* ==========================================================================
 * 嘴瓢急救：底部五个常驻胶囊（Alt+1..5）
 * ========================================================================== */

/**
 * 为什么是「手动触发」而不是靠匹配（2026-11-11）：
 * 速答卡是**按题面正则**命中的，只在面试官问出那个句式时才有用。
 * 急救卡的场景正好相反——面试官刚质疑你、或者你念到一半卡住了，
 * 这时候屏幕上什么都不用变，只需要一句话能立刻接上。
 * 自动匹配做不到「现在按一下就要」，所以必须由候选人自己按。
 */
export interface PanicSlotSpec {
  slot: 1 | 2 | 3 | 4 | 5
  /** 胶囊上的短标签 */
  label: string
  /** 悬停说明：按下去会发生什么 */
  hint: string
  /** 命中哪张静态卡；null 表示走模型重述 */
  cardId: string | null
}

export const PANIC_SLOTS: PanicSlotSpec[] = [
  {
    slot: 1,
    label: '防AI质疑',
    hint: '被问「是不是全靠 AI 写的」：静态卡，零延迟',
    cardId: 'ai-dependency'
  },
  {
    slot: 2,
    label: '交互细节',
    hint: '被问「印象深刻的交互」：静态卡，零延迟',
    cardId: 'favorite-product'
  },
  {
    slot: 3,
    label: '前端架构',
    hint: '被问「你怎么组织项目 / 架构怎么设计」：静态卡，零延迟',
    cardId: 'frontend-arch'
  },
  {
    slot: 4,
    label: '极简重述',
    hint: '把屏幕上这段压成一句 ≤50 字的大白话（走模型）',
    cardId: null
  },
  {
    /**
     * 完全盲区保命：面试官问到没落地过的技术，大脑一片空白时按一下就有话可接。
     * 前四张是「说自己会什么」，这一张反过来——先诚实划边界，再给推导路径，
     * 既不装懂露馅，也不让话头断在一句「我没做过」上。
     */
    slot: 5,
    label: '坦诚换题',
    hint: '遇到完全没落地过的盲区：给一句能立刻念出口的开场',
    cardId: 'honest-switch'
  }
]

/**
 * 只给急救热键用的卡，**不进** `RESCUE_CARDS`。
 *
 * 理由：`matchRescueCard` 是「整串正则命中即短路」，把「前端架构」放进去，
 * 一句「你们前端架构是怎么演进的？」就会被一段固定稿短路掉，
 * 而那道题本该按真实经历展开。热键触发没有这个风险——用户明确要它才出现。
 */
const PANIC_ONLY_CARDS: RescueCard[] = [
  {
    id: 'frontend-arch',
    title: '前端架构：你怎么组织一个中大型前端项目',
    anchor: '按域切分，状态分层，契约先行。',
    answer:
      '我一般按业务域切目录，页面只做编排，取数和状态都收在各自的域里；状态分三层，服务端数据、跨页面共享的全局状态、组件内状态各归各的，不混着放。接口契约先写类型再写界面，并行开发和后续改动都不容易踩空。',
    cues: ['按业务域切目录，页面只做编排', '状态分三层不混放', '接口契约先行']
  },
  {
    id: 'honest-switch',
    title: '[Alt+5 坦诚换题]',
    anchor: '没深入落地过，从底层推导。',
    /**
     * v2.0.24 精简：旧稿 100 多字，念到「先给一个能验证的最小方案」时
     * 面试官已经在等下一句了，越念越像背稿。现在只留最容易顺出口的两句，
     * 收在一个省略号上，后面的推导交给屏幕下方的通用结构自己接。
     */
    answer: '这块我确实没有深入落地过。不过从底层架构推导，我的思路是……',
    cues: ['诚实承认没有深入落地过', '从底层架构推导', '推导内容交给屏幕下方的通用结构']
  }
]

/** 按热键槽位取卡（1..5）；槽位 4 是模型重述，返回 null */
export function findPanicCard(slot: number): RescueCard | null {
  const spec = PANIC_SLOTS.find((item) => item.slot === slot)
  if (!spec?.cardId) return null
  return (
    RESCUE_CARDS.find((card) => card.id === spec.cardId) ??
    PANIC_ONLY_CARDS.find((card) => card.id === spec.cardId) ??
    null
  )
}

/* ==========================================================================
 * 生僻前端术语的中文呼叫锚点
 * ========================================================================== */

/**
 * 只收「念出来容易嘴瓢」的四个词。
 *
 * 2026-11-10 录音：候选人照念 React 19 生成稿时，把 useOptimistic 念成
 * 「有时候」、forwardRef 念成「forward rap」，语速突变一眼被听出在读屏。
 * 屏幕上给中文呼叫名，候选人只念中文也能自然过关。
 *
 * 只作用在**技术深水区**的答案上，不碰 HR 日常题（那边本来就不该有英文术语）。
 */
export const TECH_TERM_GLOSSARY: ReadonlyArray<{ from: RegExp; to: string }> = [
  { from: /useOptimistic/g, to: '乐观更新 Hook（useOptimistic）' },
  { from: /useActionState/g, to: '表单状态 Hook（useActionState）' },
  { from: /forwardRef/g, to: '转发引用（forwardRef）' },
  { from: /Zustand/g, to: '状态库 Zustand' }
]

/**
 * 给答案里的裸术语补中文呼叫锚点，同一术语只注释首次出现。
 *
 * 幂等是硬要求：TECH_DEEP_LENGTH_LINE **明确要求模型自己写出**「乐观更新
 * Hook（useOptimistic）」这种形式，而本函数又会在输出侧跑一遍。旧实现直接
 * replace，把已经写好的锚点里的英文又包了一层，实测得到
 * 「乐观更新 Hook（乐观更新 Hook（useOptimistic））」——真实链路必然触发。
 *
 * 所以先把已带中文名的锚点**还原成裸术语**，再统一按首次出现注释一次。
 */
export function annotateTechTerms(text: string): string {
  let out = String(text ?? '')
  if (!out) return out

  for (const { from, to } of TECH_TERM_GLOSSARY) {
    if (out.includes(to)) out = out.split(to).join(from.source)
  }

  for (const { from, to } of TECH_TERM_GLOSSARY) {
    const pattern = new RegExp(from.source, from.flags.includes('g') ? from.flags : `${from.flags}g`)
    let seen = false
    out = out.replace(pattern, (match) => {
      if (seen) return match
      seen = true
      return to
    })
  }
  return out
}
