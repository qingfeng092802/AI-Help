/**
 * 题型判定、澄清检测、长度预算与口头禅统计。
 *
 * 全部是纯函数：不 import Electron、不碰 fs、不依赖 DOM，因此主进程与渲染进程
 * 都能用，也能被 Node 单测直接覆盖。
 *
 * 这个文件**不参与**转写过滤。`classifyUtterance()` 决定「这句话值不值得问 AI」，
 * 本文件决定「已经要问的那句话属于哪种题型」。两者是先后关系，不要合并：
 * 合并会让「问候」和「语气词」两套阈值互相污染。
 */

/* ==========================================================================
 * 题型
 * ========================================================================== */

export type QuestionType =
  | 'greeting'
  | 'confirm'
  | 'duplicate'
  | 'fact'
  | 'technical'
  | 'concept'
  | 'design'
  | 'algorithm'
  | 'intro'
  | 'project'
  | 'company'
  | 'fit'
  | 'behavioral'
  | 'screenshot'
  | 'general'

export const QUESTION_TYPE_LABELS: Record<QuestionType, string> = {
  greeting: '问候',
  confirm: '确认',
  duplicate: '重复提问',
  fact: '事实/是非',
  technical: '技术原理',
  concept: '技术概念',
  design: '系统设计',
  algorithm: '算法思路',
  intro: '自我介绍',
  project: '项目介绍',
  company: '公司了解',
  fit: '求职动机',
  behavioral: '行为面',
  screenshot: '截图',
  general: '通用'
}

export interface QuestionTypeInput {
  text: string
  isDuplicate: boolean
  hasScreenshot: boolean
}

/** 去掉标点与首尾空白，只留下用于匹配的正文 */
const PUNCT = /[\s。．.，,、！!？?；;：:…~～"'“”‘’（）()【】\[\]《》<>—\-]/g

/**
 * 问候：整句只由问候片段组成才算。
 *
 * 用「片段拼接」而不是「包含关键词」：「你好，我想问个问题」不该被判成问候，
 * 但 ASR 常把「喂，您好。」拆成「喂您好」，所以允许片段组合。
 */
const GREETING_PARTS =
  /^(喂+|你好|您好|大家好|早上好|下午好|晚上好|在吗|能听到吗|能听到|听得到吗|听得到|能听见吗|能听见|可以听到|开始了吗|准备好了吗|我们开始|那开始|开始吧)+$/

/**
 * 确认：整句只由应答片段组成才算。
 *
 * 同理，「对的，那我问下一个」不算确认——它后面还有实质内容。
 */
const CONFIRM_PARTS =
  /^(好的|好|嗯+|哦+|噢+|对|对的|是的|是|没错|可以|行|没问题|明白|收到|了解|ok|okay|继续|接着|然后呢|还有吗|还有呢|说吧|您说|你说|请讲)+$/i

/**
 * 技术题信号。
 *
 * 只收**强技术词**，刻意排除「实现」「模型」「设计」这类泛词——
 * 它们会把「你怎么实现团队协作」误判成技术题。泛词留给 behavioral 去接。
 *
 * 2026-10-19 真实测试补了一组「交付 / 运维」词：问「怎么查找日志里的报错」时
 * 全表没命中，被当成 general 只给 60 字，而这类题恰恰需要给到操作步骤。
 * 对交付工程师岗位（Linux/HPC 部署支持）这是高频题型，漏判代价比误判大。
 *
 * 2026-10-20 又补了一组 C / 嵌入式八股词：用户反馈「const 关键字的作用」被判成
 * general，140 字装不下资料库里 272 字的答案，模型只好自己另编一版。
 * 这批词专指**语言机制**，不含「栈」「堆」这类会误伤业务题的泛词。
 *
 * 2026-10-25 再补一组 AI 应用 / 大模型词：投「AI 应用开发工程师」时，
 * 「什么是大语言模型」「主流闭源开源模型有哪些」全被判成 general，
 * 模型分别写了 161 和 217 字，被 140 的预算砍到 104 / 117——正好砍在这行的专业面上。
 * 刻意**不收**「模型」这个词本身：它太泛，「你这个模型怎么评估」和「团队协作模型」
 * 都会命中，误判代价比漏判大。
 */
const TECHNICAL =
  /(算法|复杂度|时间复杂度|空间复杂度|原理|底层|源码|架构|数据库|索引|事务|并发|线程|进程|内存|垃圾回收|GC|JVM|TCP|UDP|HTTP|HTTPS|缓存|分布式|消息队列|微服务|容器|Kubernetes|k8s|Docker|协议|中间件|负载均衡|限流|熔断|分库分表|死锁|链表|二叉树|动态规划|递归|哈希|指针|操作系统|SQL|Redis|MySQL|Spring|React|Vue|Python|Java|C\+\+|机器学习|深度学习|神经网络|Transformer|仿真|有限元|数值|线性规划|MILP|求解器|LangChain|LangGraph|RAG|向量数据库|微调|提示词|多 Agent|智能体|大语言模型|大模型|LLM|GPT|自然语言处理|NLP|预训练|LoRA|SFT|RLHF|人类反馈|对齐训练|上下文窗口|token|embedding|向量化|召回|重排|幻觉|提示工程|prompt|模型量化|量化部署|蒸馏|技术栈|接口设计|日志|报错|调试|排查|部署|运维|环境变量|命令行|服务器|集群|HPC|脚本|const|volatile|static|extern|register|typedef|sizeof|关键字|作用域|生命周期|结构体|联合体|枚举|宏定义|预处理|中断|寄存器|位运算|内存对齐|字节对齐|大小端|野指针|内存泄漏|函数指针|tech\s*stack|stack|matlab|simulink|linux|docker|kubernetes|git|golang|pytorch|tensorflow|numpy|pandas|shell|bash|cmake|grep|awk|sed)/i

/**
 * 算法题信号：只收**强信号**，且必须排在 technical 之前。
 *
 * `TECHNICAL` 里有「算法」「复杂度」，如果不先判算法题，「手撕反转链表的时间复杂度」
 * 会被技术分支接走，给 150 字讲原理——面试官要的是思路和复杂度，不是原理课。
 *
 * 反过来，强信号必须足够窄：`算法` 单独出现**不算**。
 * 「你这个调度算法怎么设计的」是工程题，不该吐「思路/步骤/复杂度」三段式。
 */
const ALGORITHM =
  /(手撕|写个|写一个|代码实现|实现一下|给出代码|写出代码|时间复杂度|空间复杂度|leetcode|coding|这道题|这题|算法题|编程题|给个思路|讲讲思路)/

/**
 * 系统设计信号。
 *
 * 2026-10-31：真实简历 23 题里，架构/权限/限流/分表/缓存一致性这类问题
 * 全被归到 technical/general 的 200 字预算，答案只能停在摘要层。
 * design 独立成类后给 400 字，并允许代码块突破上限。
 *
 * 刻意不收裸「缓存」「数据库」「索引」「一致性」：它们太泛，
 * 「Redis 缓存雪崩怎么防」这类原理题应该继续走 technical。
 * 只收能明确指向方案设计的组合词。
 */
const DESIGN =
  /(系统设计|方案设计|整体架构|架构设计|架构|技术选型|选型|权限隔离|权限控制|角色权限|越权|限流|熔断|分表|分库|分片|缓存.*一致|向量库.*一致|元数据.*一致|不一致|脏检索|双写|延迟删|并发修改|并发冲突|高并发|打满|扩展性|容量|迁移|迁到|核心表|表结构|索引怎么设计|消息队列|任务状态|会话锁|会话管理|上下文管理|上下文同步|上下文膨胀|上下文压缩|上下文污染|记忆设计|记忆|长期|短期|长任务|可观测性|trace|回放|周报|演示|公开课|30分钟|检索链路|入库流程|Chunk|Overlap|评测集|评测指标|任务完成率|MCP|A2A|工具.*(注册|校验|容错|超时)|容错策略|重试|退避|失败.*(降级|接管)|路由|规划|流程|从需求到上线|联调|监控|怎么设计|怎么搭建|怎么评估|怎么检查|检查哪些|完整流程|怎么选型|怎么开发|如何开发|怎么接入|如何接入|怎么封装|如何封装|怎么部署|如何部署|怎么上线|如何上线|怎么发布|如何发布|从零搭建|开发.*(接口|插件)|插件.*(开发|测试)|怎么验证|如何验证|验证.*(效果|真实性|数字)|先验证.*(能力|哪些)|哪些能力|是否采用|方案|设计|评估|搭建)/i

/**
 * 裸动作词只在「任务口吻」下判 design。
 *
 * 2026-10-31 两份 20 题报告：Q7「开发一个工具插件，需要实现哪些接口」被
 * 200 字 technical 档腰斩；Q3「从下载到上线…完整流程」只写完下载和 vLLM。
 * 但裸「开发/上线」不能直接进 DESIGN——「你开发过哪些项目」会从 project
 * 掉到 design，1000 字变 400 字。所以要求动作词前后带任务信号。
 */
const ACTION_TASK =
  /(?:怎么|如何|从零|完整流程|流程|步骤|方案).{0,16}(?:开发|接入|封装|部署|上线|发布)|(?:开发|接入|封装|部署|上线|发布).{0,16}(?:怎么|如何|流程|步骤|方案|接口|测试)/

/**
 * 行为面信号：冲突、失败、团队、动机、自我评价。
 *
 * **项目讲述已从这里拆走**（见 `PROJECT`）。行为面要的是 STAR 故事，
 * 项目介绍要的是完整技术叙事，两者结构和篇幅差五倍，混在一起必然有一头走形。
 */
const BEHAVIORAL =
  /(冲突|失败|团队|最难|挑战|压力|缺点|优点|不足|短板|胜任|实习经历|没有.*实习|凭什么|卡点|做成|自学|离职|辞职|职业规划|加班|领导|同事|沟通|协作|承担责任|犯错|复盘|最有成就|成就|遗憾|为什么离开|换工作|抗压|跨部门|独立完成|带人|管理经验|遇到的最大困难)/

/**
 * 项目介绍：单独成类，**唯一允许长篇大论的题型**。
 *
 * 用户 2026-10-19 指定给到 1000 字（约 4–5 分钟口播）。面试里「详细讲讲这个项目」
 * 确实会聊很久，而绝大多数人答不好是因为只讲技术栈：不讲为什么这么选、
 * 不讲卡在哪、不讲结果。所以这个分支的重点不是「写长」，是**每一段都得有事实**。
 *
 * 插词余量照旧：「讲讲你最有代表性的**一个**项目」中间会插字。
 *
 * 2026-10-20 补漏：真实会话里「你都做了什么项目？」判成了 general（140 字），
 * 答案只有 100 字、讲完一个项目就没了。原因是原表只有「做过」，而用户说的是
 * 「做**了**」；「哪些项目」「什么项目」这类省略动词的问法也全漏。
 * 现在收 `做(过|了)…项目` 和 `(哪些|什么|啥|几个)项目` 两条。
 */
const PROJECT =
  /(讲讲.{0,10}项目|讲(一下|一讲).{0,6}项目|说说.{0,6}项目|说(一下|一说).{0,6}项目|聊聊.{0,6}项目|聊(一下|一聊).{0,6}项目|介绍.{0,6}项目|项目经历|做(过|了).{0,6}项目|(哪些|什么|啥|几个)项目|最有代表性的.{0,6}项目|项目介绍|详细.{0,4}项目|展开.{0,4}项目|深挖)/

/**
 * 公司了解 / 求职动机：**必须单独成类**，不能落到 general。
 *
 * 2026-10-25 真实会话第 2 题「你对我们公司有什么了解？」判成 general（140 字），
 * 模型写了 224 字被砍到 87——丢掉 61%，而且当时调研摘要是空壳，答案只好编
 * 「团队方向偏工程落地，不是只停留在模型本身」。这类题有两个独立的坑：
 *   1. 篇幅：需要「我了解到的 → 为什么在意 → 我能补什么」三段，140 字装不下；
 *   2. 事实：没资料时模型倾向于编公司简介，比答短得多更糟。
 * 所以既给独立预算，也给一条「没查到就明说，不许编」的硬规则。
 *
 * 只收**明确的公司指向**，不收「技术栈」「岗位要求」这类：
 * 「你们公司用什么技术栈」该走 technical（顺序上 technical 也排在前面）。
 */
const COMPANY =
  /(对(我们|贵|你们|咱们)(公司|团队|这边)|(了解|知道|听说|关注)(过)?(我们|贵|你们|咱们)(公司|团队)|为什么(想|要)?(来|选择|加入|投)(我们|贵公司|贵司|咱们)|(我们|贵|你们|咱们)(公司|团队)(的)?(业务|产品|方向|情况|印象))/

/**
 * 求职动机（fit）：为什么想加入 / 为什么选择我们 / 为什么投这个岗位。
 *
 * 必须单列：这是**强绑定简历**题（用户 2026-10-31 要求），
 * 不能用 company 的客观口径，也不能落进 general 被 200 字档随意糊弄。
 * 顺序放在 COMPANY 之前：`为什么想加入我们` 既有公司词也有动机。
 */
const FIT =
  /(为什么(想|要)?(加入|选择|来|投)|为什么选择(我们|贵司|贵公司|这个岗位|这个团队|这个方向)|求职动机|为什么想进|选择我们的理由|为什么对我们公司感兴趣|为什么想加入|公开课方向|(岗位|方向).{0,8}区别)/

/**
 * 客观技术概念（concept）：MCP / A2A / LangGraph / Harness / Agent Skills 等。
 *
 * 这类题问的是「是什么、解决什么问题、有什么区别」，应该直接调用模型自身
 * 技术知识，不因为简历里没写就装不懂；只有当题目带「怎么设计/怎么搭建/评估」
 * 这类设计动作时，才让位给 design。
 */
/**
 * 明确指向候选人自己做过的项目/平台：即使题目用了「是什么样/职责怎么划分」
 * 这种概念句式，也应该走 project，而不是 concept。
 */
const RESUME_OWN_PROJECT =
  /(简历里|简历中的|你(?:做|主创|负责)的|你的).{0,40}(项目|平台|系统)/

const CONCEPT_TRIGGER =
  /(你了解|了解.*吗|是什么|什么是|有什么区别|和.*区别|有些?什么区别|解决了什么问题|核心机制|原理是什么|异同|怎么理解|有何不同|有什么不同|怎么通信|怎么协作|怎么配合|怎么工作|如何防止|怎么防止|怎样防止)/
const CONCEPT_SUBJECT =
  /(MCP|A2A|LangGraph|LangChain|CrewAI|AutoGen|ADK|Harness|Agent\s*Skills|Skill|OpenClaw|DeepSeek|Qwen|Transformer|RAG|Function\s*Calling|ReAct|Agent|SSE|API|Python|GIL|asyncio|MySQL|Redis|SQLite|数据库|索引|框架|协议|模型|算法|技术|Prompt|Memory)/i
const CONCEPT_NEGATIVE = /(怎么设计|怎么搭建|方案设计|架构设计|落地|评估|设计成)/

function isConceptQuestion(core: string): boolean {
  return (
    CONCEPT_TRIGGER.test(core) &&
    CONCEPT_SUBJECT.test(core) &&
    !CONCEPT_NEGATIVE.test(core)
  )
}

/**
 * 简单事实 / 是非题：一句话能答完的，别展开成故事。
 *
 * 和 `general` 的区别是「有没有唯一答案」：
 *   「你今年多大」「是不是应届」「能实习多久」→ fact（60 字）
 *   「你平时有什么爱好」→ general（140 字，需要一点展开）
 *
 * 刻意**不收**「你熟悉 Linux 吗」这类：它含技术词，应该走 technical。
 * fact 排在 technical 之后，正好靠顺序实现这个优先级。
 */
const FACT =
  /(是不是|有没有|会不会|能不能|可不可以|对吗|对吧|是吧|是否|今年多大|几岁|哪一年|哪年毕业|什么时候毕业|什么专业|哪个学校|哪里人|籍贯|几届|毕业时间|什么时候能到岗|多久到岗|能实习多久|实习多久|什么时候能来)/

/**
 * 自我介绍：**必须单独成类**，不能落到 general。
 *
 * 2026-10-19 用户实测截图：问「请介绍一下你自己」，被判成 general、卡 60 字，
 * 答出来是「我是陈延，26 届能源与动力工程本科，可以立即到岗。我最大的优势是
 * 懂传热学这些物理机理，能写 Python 自动化脚本。」——五十七个字，全是概括，
 * 没有一个项目、没有一个数字。这是面试开场第一题，答不好后面全塌。
 *
 * 判定要点：
 *  - `(一下|下|一)?` 覆盖「介绍一下你自己 / 介绍下自己 / 介绍自己」三种说法；
 *  - 末尾负向断言排掉「介绍一下自己的**项目**」——那是 project 的活，
 *    不能让开场题的三段式套到项目讲述上（结构和篇幅都不同）；
 *  - 不收「介绍一下你的技术栈」这类，它们该由 technical 接。
 */
const INTRO =
  /(自我介绍|(介绍|说说|讲讲|聊聊|谈一谈)(一下|下|一)?(你)?自己(?!的?(项目|经历|作品|工作|公司|实习))|你是个什么样的人|自我评价|你的个人情况|介绍一下你的情况)/

/**
 * 判定题型。**顺序固定，不要调整**：
 *
 *   1. hasScreenshot  → screenshot   （截图是显式事实，优先于一切文本推断）
 *   2. isDuplicate    → duplicate    （重复提问的约束最强：只答增量）
 *   3. 问候命中        → greeting
 *   4. 确认命中        → confirm
 *   5. 算法强信号      → algorithm    （必须先于 concept/technical，见 ALGORITHM 注释）
 *   6. 求职动机        → fit          （强绑定简历，先于 company/behavioral）
 *   7. 公司了解        → company      （客观知识；你了解我们公司吗）
 *   8. 技术概念        → concept      （MCP/A2A/Harness/Agent Skills 等客观直答）
 *   9. 设计动作        → design       （怎么设计/搭建/评估/架构；400 字）
 *  10. 技术词命中      → technical    （原理机制；200 字）
 *  11. 是非 / 事实命中 → fact         （晚于 technical：带技术词的是非题归技术）
 *  12. 自我介绍命中    → intro
 *  13. 项目介绍命中    → project      （晚于 intro：「介绍自己的项目」不算自我介绍）
 *  14. 行为词命中      → behavioral
 *  15. 其余            → general
 *
 * concept 先于 design：`你了解 MCP 吗` 是客观概念题，不该被 `架构` 之类的词
 * 误判成系统设计；只有题目带「怎么设计/搭建/评估」等动作时才走 design。
 *
 * 问候必须排在确认之前：「好的」既是确认也可能是开场应答，问候的措辞更具体。
 * 技术必须排在行为之前：「团队用什么技术栈」里同时有「团队」和「技术栈」，
 * 它问的是技术，不是团队协作。
 */
export function classifyQuestionType(input: QuestionTypeInput): QuestionType {
  const text = String(input?.text ?? '').trim()
  if (input?.hasScreenshot) return 'screenshot'
  if (input?.isDuplicate) return 'duplicate'

  const core = text.replace(PUNCT, '')
  if (!core) return 'general'

  if (GREETING_PARTS.test(core)) return 'greeting'
  if (CONFIRM_PARTS.test(core)) return 'confirm'
  if (ALGORITHM.test(core)) return 'algorithm'
  if (FIT.test(core)) return 'fit'
  if (COMPANY.test(core)) return 'company'
  if (RESUME_OWN_PROJECT.test(core)) return 'project'
  if (isConceptQuestion(core)) return 'concept'
  // 用原始 text：core 会剥掉括号，Q9 的“（可控性、社区、维护、锁定风险）”就没了
  if (hasParentheticalPartList(text)) return 'design'
  if (ACTION_TASK.test(core)) return 'design'
  if (DESIGN.test(core)) return 'design'
  if (TECHNICAL.test(core)) return 'technical'
  if (FACT.test(core)) return 'fact'
  if (INTRO.test(core)) return 'intro'
  if (PROJECT.test(core)) return 'project'
  if (BEHAVIORAL.test(core)) return 'behavioral'
  return 'general'
}

/**
 * 抽取题目里的显式分项，用来在**用户消息里**强制逐项作答。
 *
 * 2026-10-31 实测：Q5「学员反馈"没听懂 / 跑不通"，你会怎么迭代？依据是什么？」
 * 已在 system prompt 里写了「多个问号必须 1. 2. 3.」，模型仍只写 137 字散文、
 * 只覆盖「跑不通」。规则离题目越远越容易被当成泛泛建议，所以在题目旁边
 * 直接列出分项。只认三类强信号，避免把描述性括号当成要求：
 *   1) 括号清单（接口、前端、联调、测试、监控）——含「的」等描述词的不算；
 *   2) 斜杠并列（没听懂 / 跑不通）——只收中文短语，避免误伤 URL；
 *   3) 多个问句（怎么做权限控制？角色权限怎么划分？）——整句作为一项。
 */
interface ExplicitPartsInfo {
  parts: string[]
  parenItems: string[]
}

function collectExplicitParts(text: string): ExplicitPartsInfo {
  const source = String(text ?? '').trim()
  if (!source) return { parts: [], parenItems: [] }

  const parts: string[] = []
  const seen = new Set<string>()
  let parenItems: string[] = []
  const push = (raw: string, maxLen = 24): void => {
    const value = raw
      .replace(/[「」“”"']/g, '')
      .replace(/^[\s、,，/／|]+|[\s、,，/／|]+$/g, '')
      .replace(/[?？]+$/g, '')
      .trim()
    if (!value || value.length > maxLen || seen.has(value)) return
    seen.add(value)
    parts.push(value)
  }

  const paren = source.match(/[（(]([^（）()]{2,100})[)）]/)
  if (paren) {
    const items = paren[1]
      .split(/[、,，/／|]/)
      .map((item) => item.trim())
      .filter(Boolean)
    const looksLikeList =
      items.length >= 3 &&
      items.every((item) => item.length <= 16 && !/[的了是]|怎么|如何|号称|面向|支持/.test(item))
    if (looksLikeList) {
      parenItems = items
      items.forEach((item) => push(item))
    }
  }

  /**
   * Q10 这类「设计流程和验收标准（音色、语速、准确性）」：括号只给了三个
   * 验收维度，真正必答的「端到端流程」在括号外。把它补成第一项，否则模型
   * 只按三个维度写，流程永远缺失。
   */
  if (
    parenItems.length > 0 &&
    !parts.some((part) => /流程/.test(part)) &&
    /(流程.*(验收|标准)|验收.*流程|设计.*流程)/.test(source)
  ) {
    const flowLabel = '端到端流程'
    if (!seen.has(flowLabel)) {
      seen.add(flowLabel)
      parts.unshift(flowLabel)
    }
  }

  if (parts.length < 2) {
    const slash = source.match(
      /([\u4e00-\u9fa5]{2,12})\s*[\/／]\s*([\u4e00-\u9fa5]{2,12})/
    )
    if (slash) {
      push(slash[1])
      push(slash[2])
    }
  }

  if (parts.length < 2) {
    // 「触发机制、任务优先级、权限边界分别怎么设计」这类“分别”清单
    const respectively = source.match(
      /([^，。？?]{2,60})分别(?:怎么|如何|要|是|做|设计|处理|承担|负责)/
    )
    if (respectively) {
      const list = respectively[1]
        .split(/[、,，]/)
        .map((item) => item.trim())
        .filter((item) => item.length >= 2 && item.length <= 16)
      if (list.length >= 2) list.forEach((item) => push(item))
    }
  }

  if (parts.length < 2) {
    // 「怎么存储、怎么保证隐私和权限隔离」这类逗号并列要求，没有括号也要拆
    const asks = source
      .split(/[，,、]/)
      .map((segment) => segment.trim())
      .filter((segment) => segment.length >= 2 && segment.length <= 40)
      .filter((segment) => /怎么|如何|哪些|什么|是否|能不能|多少|验证/.test(segment))
    if (asks.length >= 2 && asks.length <= 4) {
      asks.forEach((segment) => push(segment, 40))
    }
  }

  /** 问句常带一长串铺垫（Q7 的 Harness 设定），只取最后一个有提问词的短句 */
  const clauseLabel = (clause: string): string => {
    const segments = clause
      .split(/[，,；;]/)
      .map((segment) => segment.trim())
      .filter(Boolean)
    if (segments.length <= 1) return clause
    const asked = segments.filter((segment) =>
      /哪些|怎么|如何|什么|为什么|是否|能不能|有没有|多少/.test(segment)
    )
    return asked.length > 0 ? asked[asked.length - 1] : segments[segments.length - 1]
  }

  const clauses = source
    .split(/[?？]/)
    .map((item) => item.trim())
    .filter((item) => item.length >= 2)
  if (clauses.length >= 2) {
    if (parts.length >= 2) {
      // 分项之外还有独立问句（尤其「依据/标准」）时，单独补一项，别并进上一段
      clauses
        .filter((clause) => /依据|判断标准|标准是什么|为什么|怎么判断/.test(clause))
        .forEach((clause) => push(clauseLabel(clause), 40))
    } else {
      clauses.forEach((clause) => push(clauseLabel(clause), 40))
    }
  }

  /**
   * Q3：「对用户体验和 Agent 形态意味着什么」是一个问句里的两个影响面。
   * 拆成两个编号项，避免模型只写用户体验、漏掉 Agent 形态。
   */
  const expanded: string[] = []
  const expandedSeen = new Set<string>()
  for (const part of parts) {
    const implication = part.match(
      /^(?:这)?(?:对|在)?(.{2,16})和(.{2,16})(?:意味着什么|有什么影响|的影响)$/
    )
    if (!implication) {
      expanded.push(part)
      expandedSeen.add(part)
      continue
    }
    for (const aspect of [implication[1], implication[2]]) {
      const label = `${aspect.trim()}影响`
      if (label && !expandedSeen.has(label)) {
        expanded.push(label)
        expandedSeen.add(label)
      }
    }
  }

  return {
    parts: (expanded.length >= 2 ? expanded : parts).slice(0, 8),
    parenItems
  }
}

export function extractExplicitParts(text: string): string[] {
  return collectExplicitParts(text).parts
}

/**
 * 括号里是否有 3 个以上的明确并列项。
 *
 * Q9「（可控性、社区、维护、锁定风险）」必须直接判 design：它没有「怎么设计/
 * 评估」这类动作词，却有四个必答维度，落 general 只有 200 字，实测漏掉
 * 「锁定风险」。要求 3 项以上，避免把「（如 MCP、A2A）」这类举例当成要求。
 */
export function hasParentheticalPartList(text: string, minItems = 3): boolean {
  const info = collectExplicitParts(text)
  return info.parenItems.length >= minItems && info.parts.length >= minItems
}

/**
 * 题目里点名的具体开源项目 / 协议。
 *
 * 2026-10-31：Q3 只答了下载和 vLLM、Q7 断在「测试上分两层」，共同点是
 * 题目点名了 Qwen3.8 / DeepSeek Harness，但答案直接进方案，没有先解析它
 * 是什么。非 concept 题型也要在开头补一段机制解析。
 */
const NAMED_TECH =
  /(Youtu-Agent|Claude[- ]?plugins?|claude-plugins-official|claude-mem|context-mode|DeepSeek\s*Harness|DeepSeek[- ]?V\d[\w.-]*|Qwen[\w.-]*|LangGraph|LangChain|CrewAI|AutoGen|OpenClaw|Agent\s*Skills|openJiuwen|hyperframes|openrig|security-audit-skill|hallmark|impeccable|VoiceStudio|MCP|A2A|Harness)/gi

export function detectNamedTechs(text: string): string[] {
  const source = String(text ?? '')
  const found: string[] = []
  for (const match of source.matchAll(NAMED_TECH)) {
    const name = match[0].replace(/\s+/g, ' ').trim()
    if (name && !found.includes(name)) found.push(name)
  }
  return found
}

/**
 * 剥掉回答结尾的确认式反问。
 *
 * 2026-10-31：Q8 结尾「您问的是不是选型理由这块？」被面试官看到会显得
 * 候选人没底气。提示词里的 CLARIFYING_SAFELY 允许「猜一下再回答」，但
 * 猜完必须直接答；结尾单独留一个反问属于失败答案，落库前直接删掉。
 */
const CLOSING_CLARIFY =
  /(?:^|(?<=[\s。！？!?；;]))(?:您|你)(?:问的是不是|是不是想问|是指|的意思是不是)[^。！？!?]{0,60}[？?]\s*$/

export function stripClosingClarifyingQuestion(text: string): TrimResult {
  const source = String(text ?? '').trim()
  if (!source) return { text: source, trimmed: false }
  const next = source
    .replace(CLOSING_CLARIFY, '')
    .replace(/[；;，、,：:\s]+$/, '')
    .trim()
  if (!next || next === source) return { text: source, trimmed: false }
  return { text: next, trimmed: true }
}

const CN_DIGITS: Record<string, number> = {
  一: 1,
  二: 2,
  两: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
  十: 10
}

function parseCnNumber(value: string): number {
  if (/^\d+$/.test(value)) return Number(value)
  return CN_DIGITS[value] ?? 0
}

/**
 * 回答里「分三层 / 分两类 / 分三步」的承诺与实际交付数。
 *
 * 2026-10-31：Q7 三次都在「测试分三层」的第二层被 620 字硬截。
 * 这类回答的核心步骤不能被普通字数上限切掉：只要承诺数已写满，
 * 调用方就把硬上限放宽 180 字，优先保留完整结构。
 */
export function promisedEnumeration(text: string): { count: number; delivered: number } | null {
  const source = String(text ?? '')
  const promise = source.match(/分(?:成)?([二两三四五六七八九十\d]+)(层|类|步|点|块)/)
  if (!promise) return null
  const count = parseCnNumber(promise[1])
  if (count < 2) return null
  const unit = promise[2]
  const byUnit = source.match(new RegExp(`第[一二三四五六七八九十\\d]+${unit}`, 'g')) ?? []
  const byItems = source.match(/[一二三四五六七八九十]是/g) ?? []
  return { count, delivered: Math.max(byUnit.length, byItems.length) }
}

/**
 * 纯追问：整句只说「接着说」，本身不含任何话题。
 *
 * 2026-10-20 真实会话第 5 题：「还有吗？」被判成 `confirm`（20 字预算），
 * 回答是「还有一点。」——三个字，等于没答。
 *
 * 这类句子单独拿出来判是没意义的，它的题型必须**继承上一题**：
 * 上一题问项目就按项目题给 1000 字，上一题问技术就按技术题给 180 字。
 * 放在 `CONFIRM_PARTS` 里是历史遗留——`继续`/`然后呢` 当初被当成「应答一句」，
 * 但它们要的不是应答，是往下讲。
 *
 * 长度卡 8 个字：再长就说明句子里已经有话题了（「还有吗，那你说说项目」），
 * 该走正常判定。
 */
const CONTINUATION =
  /^(还有(吗|呢|别的(吗|呢)?|其他的?(吗|呢)?|其它(的)?(吗|呢)?|补充(吗|呢)?)?|继续(说|讲|说说|讲讲)?|接着(说|讲|说下去|讲下去)?|往下说|说下去|然后呢|展开(说说|讲讲|说一下|说)?|具体(说说|讲讲|说一下|说|一点|点)?|举个例子|详细(说说|讲讲|说一下|说|一点)?|再多说(点|一点)?|多说(点|一点)?|说说|讲讲|说一下|讲一下|聊聊|聊一下)$/

/**
 * 追问前面常挂一串应答词：「好的，继续」「嗯，那你展开说说」「OK 继续吧」。
 *
 * 不剥掉的话，整串既不匹配 `CONTINUATION`（锚定首尾），又会掉进
 * `CONFIRM_PARTS`（`好的` + `继续` 正好是它的两个片段），
 * 于是被判成 confirm —— 20 字预算，回答「好的，我们继续。」。
 */
const CONTINUATION_LEAD =
  /^(好的|好|嗯+|哦+|噢+|行|可以|没问题|ok|okay|对的|对|是的|是|那|那么|你|您|咱|我们|我)+/i

/** 追问尾巴的语气词：「继续吧」「展开说说啊」。刻意不收「呢」——「然后呢」里的呢是词的一部分 */
const CONTINUATION_TAIL = /(吧|啊|呀|哈|嘛)$/

export function isContinuationQuestion(question: string): boolean {
  let core = String(question ?? '').replace(PUNCT, '')
  if (!core) return false
  core = core.replace(CONTINUATION_LEAD, '').replace(CONTINUATION_TAIL, '')
  if (!core || core.length > 10) return false
  return CONTINUATION.test(core)
}

/**
 * 追问能继承哪些题型。
 *
 * 寒暄、确认、重复提问这三种没有「下文」可接——「你好」之后没有内容，
 * 硬继承只会让模型接着答一句客套话。截图题同理（下一句追问没有图片可看）。
 */
function inheritable(type: QuestionType): QuestionType {
  if (type === 'greeting' || type === 'confirm' || type === 'duplicate' || type === 'screenshot') {
    return 'general'
  }
  return type
}

/**
 * 判定一次提问最终走哪个题型，并回答两个附带问题：
 * 「重复提问要不要降级成只答增量」和「这是不是接着上一题的追问」。
 *
 * 单独抽出来是为了让这些规则可被单测钉住——它们埋在 ipc 的调用点里时，
 * 只能靠真机会话碰运气验证。
 *
 * 规则：
 *  - **整段交付型**的题（`intro` / `project`）被重复问，不降级。
 *    面试官重复问这两种题，通常不是要「增量」，而是没听清或想再听一遍完整版；
 *    降级成 duplicate 会得到「补充一点，……」这种一百字的残片，完全没法念。
 *  - **纯追问**（`还有吗` / `继续` / `展开说说`）继承上一题的题型。
 *    它自己不含话题，判成 confirm 只会得到「还有一点。」
 */
export function resolveQuestionType(input: {
  text: string
  isRepeat: boolean
  hasScreenshot?: boolean
  /** 上一题的问题文本；为空表示这是本场第一题 */
  previousText?: string
}): { type: QuestionType; repeatAsIncrement: boolean; continuation: boolean } {
  const previous = String(input.previousText ?? '').trim()
  const continuation = Boolean(previous) && isContinuationQuestion(input.text)
  const intent = continuation
    ? inheritable(
        classifyQuestionType({ text: previous, isDuplicate: false, hasScreenshot: false })
      )
    : classifyQuestionType({
        text: input.text,
        isDuplicate: false,
        hasScreenshot: input.hasScreenshot ?? false
      })
  const repeatAsIncrement = input.isRepeat && intent !== 'intro' && intent !== 'project'
  return {
    type: repeatAsIncrement ? 'duplicate' : intent,
    repeatAsIncrement,
    continuation
  }
}

/* ==========================================================================
 * 长度与 token 预算
 * ========================================================================== */

export interface QuestionBudget {
  /** 提示词里的汉字上限；0 表示不设上限（结构化输出） */
  maxChars: number
  /** 对应题型的 max_tokens 下限 */
  minTokens: number
}

/**
 * 字数上限与 token 预算必须同向。
 *
 * 中文 1 个字大约 1.5～2 tokens，所以 `minTokens` 至少要是 `maxChars × 2`，
 * 否则答案会在字数上限之前被 token 截断，提示词里的字数约束形同虚设。
 * 单测会遍历这张表做一致性断言。
 *
 * ── 预算怎么定（2026-10-19 第三次校准，按用户给定表）─────────────────
 *
 * 前两轮来回：先压到 general 60 治「超长」，又因为「过短」抬到 140/200/220。
 * 这一轮直接按用户给的题型-字数表落地，不再自己拍：
 *
 *   寒暄 / 确认          ≤20 字     （5 秒内）
 *   简单事实 / 是非题     30–60 字   （10–15 秒）  → 取上限 60
 *   技术原理解释        100–150 字  （30 秒左右）  → 取上限 150（已改为 200，见下）
 *   系统设计            ≤400 字     （90 秒左右）  → 2026-10-31 新增独立题型
 *   行为面（STAR）      150–200 字  （45 秒左右）  → 取上限 200
 *   算法题（含代码）    ≤800 字     （代码块豁免）  → 2026-10-31 从 250 上调
 *   简短自我介绍        200–250 字  （60 秒左右）
 *   标准自我介绍        300–350 字  （90 秒左右）  → intro 取上限 350，
 *                                                   提示词里按「简短/标准」分档
 *   项目介绍            **1000 字** （约 4–5 分钟）→ 用户单独指定，唯一长答题型
 *
 * 取区间上限而不是中位数：`maxChars` 是**硬截断线**，卡在区间中点会把本来合格的
 * 答案砍掉；真正控制「别啰嗦」的是提示词里的目标值，不是这条线。
 *
 * ── 第四次校准：technical 150 → 180（2026-10-20，按实测数据）──────────
 *
 * 二十轮真机测试（120 次调用）暴露的问题：技术题 60 次里 **24 次（40%）**
 * 被硬截断砍过，死锁题更是 13/20。统计「未截断前的自然长度」：
 *
 *   中位数 146.5 ｜ 均值 146.9 ｜ 区间 80–225
 *   上限 150 会砍 40% ｜ 170 砍 23% ｜ 180 砍 12% ｜ 190 砍 7%
 *
 * 模型基本上是**照着上限写**的（中位数 146 就贴着 150），所以调高上限会同时
 * 抬高目标值，答案确实变长变透。180 字约 35 秒口播，还在「技术题别拖」的范围内。
 * 提示词里额外写「Aim for 160–170」，把**目标**和**硬线**拉开 10–20 字，
 * 让模型的正常抖动落在硬线以内，而不是每次都撞线被砍。
 *
 * `minTokens` 仍按 2.5× 给：给少了模型在 token 层就被截断，给多了它又不守字数。
 * 真正兜底的始终是 `trimToCharBudget()`，不指望模型自觉。
 *
 * greeting/confirm 保底 120：20 个字本身只要 ~35 tokens，但短回答也要留出
 * 标点、换行和收尾的余量，卡到 50 会出现半句话。
 *
 * ── 第五次校准：technical 180 → 200、general 140 → 200（2026-10-25，用户指定）──
 *
 * 用户原话「将基础问题字数提到 200 字以上」，澄清后确认**两档都提到 200**。
 *
 * 为什么这两档要一起动：1.0.19 把 AI 应用岗的「什么是大语言模型」判成了
 * technical（164 字），而「你对加班怎么看」这类仍走 general（旧上限 140）。
 * 同一个用户感受里，这两类都是「基础问题」——一个 164、一个 140，落差来自
 * 分类而不是难度，用户会当成 bug。
 *
 * 现在 general 与 behavioral 同为 200/500，是**有意为之**：行为面的 STAR 结构
 * 本身就是「基础问题」的一种，两档同预算不会互相挤占。区别只在提示词里的
 * 结构要求（STAR vs 先答后证），不在字数。
 *
 * 一致性的老账要记着：`minTokens` 是 `maxChars × 2.5`，200 × 2 = 400 ≤ 500，
 * 仍在安全区内；单测的 `maxChars × 2 ≤ minTokens` 断言依旧成立。
 * 另外 `trimToCharBudget()` 的 0.75 阈值也跟着放宽——200 字的预算下，
 * 「答到 150 字就收尾」不再被视为「已经够了」，两问句才有机会都答上。
 */
export const QUESTION_BUDGETS: Record<QuestionType, QuestionBudget> = {
  greeting: { maxChars: 20, minTokens: 120 },
  confirm: { maxChars: 20, minTokens: 120 },
  duplicate: { maxChars: 80, minTokens: 200 },
  fact: { maxChars: 60, minTokens: 200 },
  technical: { maxChars: 200, minTokens: 500 },
  /** 客观技术概念：400 字，给「定义 → 机制 → 解决什么 → 对比」留出空间 */
  concept: { maxChars: 400, minTokens: 1000 },
  /** 系统设计：400 字，够讲清组件/取舍/失败模式，但不至于变成论文 */
  design: { maxChars: 400, minTokens: 1000 },
  /** 算法：800 字 + 1800 tokens，给完整代码块留出空间 */
  algorithm: { maxChars: 800, minTokens: 1800 },
  intro: { maxChars: 350, minTokens: 900 },
  project: { maxChars: 1000, minTokens: 2500 },
  company: { maxChars: 200, minTokens: 550 },
  /** 求职动机：和 behavioral 同档，强绑定简历 */
  fit: { maxChars: 200, minTokens: 500 },
  behavioral: { maxChars: 200, minTokens: 500 },
  general: { maxChars: 200, minTokens: 500 },
  screenshot: { maxChars: 0, minTokens: 800 }
}

/** 取某题型的 max_tokens 下限；未知题型退回 general，避免调用方传错类型时崩掉 */
export function maxTokensFor(type: QuestionType): number {
  return QUESTION_BUDGETS[type]?.minTokens ?? QUESTION_BUDGETS.general.minTokens
}

/**
 * 多分项 design 的硬上限。
 *
 * 400 字对单题够用，但 Q11 明确点了「接口/前端/联调/测试/监控」五问：
 * 2026-10-31 五题连跑时，模型写到第 4 点就到 400 字，第 5 点「监控」被
 * `trimToCharBudget` 整段切掉。分项越多，每项得到的字数越少，硬上限必须
 * 跟着分项数走，否则「逐项必答」和「≤400」互相打架。
 *
 * 只放宽 design，且最多到 600；其他题型仍用 `QUESTION_BUDGETS`。
 */
export function charBudgetForParts(
  type: QuestionType,
  partCount: number,
  hasNamedTech = false
): number {
  const base = QUESTION_BUDGETS[type]?.maxChars ?? 0
  if (type !== 'design') return base
  let budget = base
  if (partCount >= 3) budget += (partCount - 2) * 20
  /**
   * 点名开源项目时开头要多一段机制解析；两项题（Q7 接口 + 测试）还需要
   * 完整写完接口声明和测试用例，实测 440 字仍会在第二项开头被截。
   */
  if (partCount === 2 && hasNamedTech) budget += 220
  else if (partCount >= 3 && hasNamedTech) budget += 60
  return Math.min(640, budget)
}

export interface TrimResult {
  text: string
  trimmed: boolean
}

/**
 * 计字：去掉空白后按 Unicode 码点数，中英文一视同仁。
 *
 * 导出给主进程写诊断日志用，保证「预算判定」和「日志里的数字」是同一个口径。
 * 真实测试吃过这个亏：报告按 `text.length` 算 125 字、预算按去空白算 119 字，
 * 看起来「超限却没被截断」，实际是两套尺子。
 */
export function countAnswerChars(text: string): number {
  return Array.from(String(text ?? '').replace(/\s/g, '')).length
}

/** 句末标点：截断后如果没落在句号上，补一个，别让面板上停在不完整的句子 */
const SENTENCE_END = /[。！？!?]$/
/** 收尾时要抹掉的悬空停顿符：分句切在「；」「，」上时不能就这么交给用户 */
const DANGLING = /[；;，、,：:\s]+$/

/**
 * 分句边界：口语里的停顿点。真到必须切的时候，切在逗号后比切在字中间体面。
 */
const CLAUSE_SPLIT = /(?<=[，、,；：:])/

/**
 * 把一句装不进预算的长句，按分句（逗号 / 顿号 / 分号 / 冒号）填到预算为止。
 *
 * 只在「整句已经放不下、但当前内容还太单薄」时用，属于最后一道兜底。
 * 返回空串表示连第一个分句都放不下，交给调用方保持原样。
 */
function fillByClause(sentence: string, budget: number): string {
  if (budget <= 0) return ''
  const clauses = sentence.split(CLAUSE_SPLIT).filter(Boolean)
  if (clauses.length <= 1) return ''
  let out = ''
  for (const clause of clauses) {
    if (countAnswerChars(out + clause) > budget) break
    out += clause
  }
  return out
}

/**
 * 回答里只要出现代码围栏，就不做字数/收尾裁剪。
 *
 * 2026-10-31 真实简历测试：Q5 的 Python 代码停在 `from typing import TypedDict`，
 * Q23 的代码停在 `if not nums`，都是 trim 在代码块中间切的。代码被切一半
 * 比答案超字数更糟：面试官无法判断候选人到底会不会写。token 上限已经在
 * algorithm/design 两档上调，这里直接放行整段。
 */
function containsCodeFence(text: string): boolean {
  return String(text ?? '').includes('```')
}

/**
 * 编号项位置：`1.` / `2.` / `3.`，允许出现在行首、句号后或空白后。
 * 用来保护「第 N 项」不被整句裁剪切掉。
 */
function numberedItemMarkers(text: string): Array<{ index: number; number: number }> {
  const source = String(text ?? '')
  const markers: Array<{ index: number; number: number }> = []
  const pattern = /(?:^|[\s。；;！？!?])[\t ]*([1-9]\d*)\.\s+/g
  for (const match of source.matchAll(pattern)) {
    const raw = match[1]
    const index = (match.index ?? 0) + match[0].indexOf(raw)
    markers.push({ index, number: Number(raw) })
  }
  return markers
}

/** 回答里实际出现了几个编号项（数字编号或「第一/一是」）。 */
export function countNumberedItems(text: string): number {
  const source = String(text ?? '')
  const numeric = new Set(numberedItemMarkers(source).map((item) => item.number)).size
  const chinese = (
    source.match(/第[一二三四五六七八九十]+[、，:：]|[一二三四五六七八九十]是/g) ?? []
  ).length
  return Math.max(numeric, chinese)
}

/**
 * 短答重试：design 多分项答案不足 120 字或编号项少于题目要求时，
 * 主进程用它决定是否补一次生成。Q9 出现过 79 字/52 分的单跑早停，
 * 只对异常短答重试，正常答案零额外成本。
 */
export function shouldRetryCompletion(text: string, expectedParts: number): boolean {
  if (expectedParts < 2) return false
  return countAnswerChars(text) < 120 || countNumberedItems(text) < expectedParts
}

/**
 * 裁剪保护锁：如果裁剪会把最后一个编号项（含它的第一句）切掉，整段放行。
 *
 * 2026-10-31 实测：Q7 的三条判断标准常被 400 字上限从句号处砍掉第 3 条，
 * 评分器直接按「漏答一个必答项」扣到 60-74 档，导致同题 82 与 58 的巨幅波动。
 * 宁可让答案多几十字，也不允许把编号项整个砍没。
 */
function trimWouldDropLastNumberedItem(source: string, out: string): boolean {
  const markers = numberedItemMarkers(source)
  if (markers.length < 2) return false
  const outMarkers = numberedItemMarkers(out)
  if (outMarkers.length < markers.length) return true
  const last = markers[markers.length - 1]
  const tail = source.slice(last.index)
  const sentenceEnd = tail.search(/[。！？!?；;\n]/)
  const firstSentenceEnd =
    sentenceEnd >= 0 ? last.index + sentenceEnd + 1 : source.length
  return countAnswerChars(out) < countAnswerChars(source.slice(0, firstSentenceEnd))
}

/**
 * 按句截断到字数上限。
 *
 * 为什么需要硬截断：真实测试（2026-10-19，DeepSeek）里，提示词写了
 * 「≤60 字」的回答实际是 82 / 114 / 125 / 160 / 259 字——软约束在这个
 * 模型上基本无效。`max_tokens` 也兜不住：150 tokens 能写出 114 个汉字，
 * 中文 tokenizer 比「1 字 2 token」的估计省得多。
 *
 * 规则：
 *  - 只要出现代码围栏，整段放行（见 `containsCodeFence`）；
 *  - 按 `。！？；!?;\n` 切句，优先保留完整句；
 *  - 剩下的位置连一整句都放不下、而当前内容又不足预算六成时，按分句补满
 *    （见 `fillByClause`），末尾补句号；
 *  - 一个分句都放不下时不截断，交给提示词——宁可超长，也不要留半句。
 *
 * 为什么要有「不足七成半才补」这一条：2026-10-19 第五次真实测试里，一道技术题
 * 的原文是「我的技术栈主要围绕仿真交付和 AI 应用两条线。」+ 一个 180 字长句。
 * 只保留完整句的结果是 222 字砍成 22 字——答案是「两条线」这句空话，
 * 具体技术栈一个都没说。宁可在逗号处断开，也不能让答案只剩开头。
 *
 * 阈值从六成提到七成半（2026-10-25）：真实会话里问「闭源和开源模型分别举例」，
 * 模型先写闭源（113 字）再写开源（约 90 字），113/180 = 63% 刚好越过六成，
 * 于是开源那半整段被丢掉——题目问了两边，答案只答一边。提到 0.75 后，
 * 剩余 67 字预算会按分句把「开源这边…」补进来，两边都在。
 * 补的是**完整分句**，末尾补句号，所以不会出现半句。
 */
export function trimToCharBudget(text: string, maxChars: number): TrimResult {
  const source = String(text ?? '').trim()
  if (!source || maxChars <= 0) return { text: source, trimmed: false }
  if (countAnswerChars(source) <= maxChars) return { text: source, trimmed: false }
  /** 代码块优先于字数：只要出现围栏就整段放行 */
  if (containsCodeFence(source)) return { text: source, trimmed: false }

  const sentences = source
    .split(/(?<=[。！？；!?;\n])/)
    .map((sentence) => sentence.trim())
    .filter(Boolean)

  let out = ''
  for (const sentence of sentences) {
    const next = out + sentence
    if (countAnswerChars(next) > maxChars) {
      // 这一句整句放不下。当前内容太单薄就按分句补，否则直接收尾。
      if (countAnswerChars(out) < maxChars * 0.75) {
        out += fillByClause(sentence, maxChars - countAnswerChars(out))
      }
      break
    }
    out = next
  }
  if (!out) return { text: source, trimmed: false }
  if (trimWouldDropLastNumberedItem(source, out)) {
    return { text: source, trimmed: false }
  }
  // 切在「；」「，」上会留下悬空停顿，抹掉再补句号，读起来才像一句话
  out = out.replace(DANGLING, '')
  if (!SENTENCE_END.test(out)) out += '。'
  return { text: out, trimmed: out !== source }
}

/**
 * 收尾整理：把「停在半句」的回答切回最后一个停顿点，并补句号。
 *
 * 为什么需要：2026-10-20 真实会话导出里，第一题「请做一下自我介绍」的答案
 * 停在「……我自己搭了电池的一阶 RC 热模型，用 SOS2」——半句话直接落库、直接
 * 显示在提示板上。`trimToCharBudget` 管不到这种情况：它只在**超预算**时才动刀，
 * 而这条答案 189 字 < intro 的 350 字预算，原样放行。
 *
 * 半句的来源有两个，都不受字数控制：
 *   1. 流被掐断（网络抖动、上游提前关连接），`consumeSSE` 正常结束，
 *      拿到的就是残缺文本，不报错；
 *   2. 用户中途问了下一题，主进程 abort 上一次请求。
 *
 * 处理原则和 `trimToCharBudget` 一致：宁可少说一句，不留半句。
 * 优先切在逗号上而不是句号上——切到上一个句号往往会把刚讲的具体细节全丢掉。
 */
export function tidyAnswerTail(text: string): TrimResult {
  const source = String(text ?? '').trim()
  if (!source) return { text: source, trimmed: false }
  /**
   * 代码块收尾可能是 ```，不是标点；继续按「最后一个停顿点」切会把
   * 代码和结束围栏一起切掉。只要出现围栏就整段放行。
   */
  if (containsCodeFence(source)) return { text: source, trimmed: false }
  /** 正常收尾：句末标点，允许再跟一个收尾引号/括号 */
  if (/[。！？!?…；;]["'”’』」）)]?$/.test(source)) {
    return { text: source, trimmed: false }
  }

  const cut = Math.max(
    source.lastIndexOf('。'),
    source.lastIndexOf('！'),
    source.lastIndexOf('？'),
    source.lastIndexOf('!'),
    source.lastIndexOf('?'),
    source.lastIndexOf('…'),
    source.lastIndexOf('；'),
    source.lastIndexOf(';'),
    source.lastIndexOf('，'),
    source.lastIndexOf('、'),
    source.lastIndexOf('：')
  )
  // 一个停顿点都没有：整段是半句话，切了等于清空，保持原样交给用户
  if (cut < 0) return { text: source, trimmed: false }

  const out = source.slice(0, cut + 1).replace(DANGLING, '')
  // 切完只剩几个字（例如「好的，」）说明整条都是残片，不如原样保留
  if (!out || countAnswerChars(out) < 8) return { text: source, trimmed: false }
  return { text: SENTENCE_END.test(out) ? out : `${out}。`, trimmed: true }
}

/**
 * 注入系统提示词的字数行。
 *
 * 与 `QUESTION_BUDGETS` 手工保持同步——单测会比对两处的 `maxChars`。
 * 写成常量表而不是在提示词里写死一句话，是为了「改一处、两处都变」。
 *
 * 两个刻意的设计：
 *  1. 给「句数」和「秒数」双重换算，因为模型数不准汉字，但数得准句子；
 *  2. 明确「超了就删最后一句，不许停在半句」——否则 token 截断会留下断句。
 *
 * 字数行同时承担**质量下限**：只写上限，模型会用「我学习能力强」这种空话
 * 把预算填满。所以每行都补一句「每个论断背后要有一个具体事实」。
 */
export const LENGTH_INSTRUCTIONS: Record<QuestionType, string> = {
  greeting:
    '- HARD LENGTH CAP: ≤20 Chinese characters (one short sentence). A greeting is not an introduction: say you are here, then stop.',
  confirm:
    '- HARD LENGTH CAP: ≤20 Chinese characters (one short sentence). Acknowledge and stop; do not start a new topic.',
  duplicate:
    '- HARD LENGTH CAP: ≤80 Chinese characters (two short sentences). The interviewer already asked this: add ONE new point with a concrete detail, never restate.',
  fact:
    '- HARD LENGTH CAP: ≤60 Chinese characters (one sentence, two at most). Lead with the answer itself — 「是」/「不是」/「能实习六个月」— then one clause of qualification only if it changes the answer. A yes/no question is not an invitation to tell a story.',
  technical:
    '- HARD LENGTH CAP: ≤200 Chinese characters (about five to six spoken sentences, roughly 40 seconds). Aim for 180-190, never past 200. Mechanism, then one trade-off, then a checkable detail — a tool, a parameter, or a number. Stop when the mechanism is clear; do not pad the extra room with restatement.',
  concept:
    '- HARD LENGTH CAP: ≤400 Chinese characters (about 90 seconds) for an objective technical concept. Cover: definition / positioning → core mechanism → problem it solves → one comparison or industry use. Answer directly from technical knowledge, not from my resume. A complete fenced code block may exceed the cap and must not be trimmed. If the concept is genuinely unknown, use the three-step community-aware fallback (community awareness → class-level inference → evaluation path); never open with a familiarity disclaimer, and never invent exact features or numbers.',
  design:
    '- HARD LENGTH CAP: ≤400 Chinese characters (about 90 seconds) when the answer is prose. Structure: goal and constraints → components / data flow → key trade-offs → one failure mode and mitigation. FLOOR: when the question lists two or more required dimensions, under 250 Chinese characters almost always means at least one dimension was skipped — go back and answer it rather than stopping early. A complete fenced code block may exceed the cap and must not be trimmed. Every specific number, parameter, threshold or system configuration that is not in my resume must be marked as an assumption («假设采用…» / «通常我会设置为…»); never present it as an existing fact.',
  algorithm:
    '- HARD LENGTH CAP: ≤800 Chinese characters (roughly 2–3 minutes of speech). Structure: 思路 → 关键步骤 → 复杂度. If the question asks for an implementation or you include code, put complete runnable code in a fenced block; a complete fenced code block is exempt from the character cap and must not be trimmed. State time and space complexity.',
  intro:
    '- HARD LENGTH CAP: ≤350 Chinese characters (about nine to ten spoken sentences, roughly 90 seconds). If the interviewer asks for a 简短 / 简单 version, stop at 250 characters (about 60 seconds). Three beats, each getting a full sentence or two: what I am now → ONE hardest piece of evidence with a number or a tool name → why it fits this role. FLOOR: under 200 characters means a beat was skipped, usually the evidence one — do not stop there. Do not open a list you cannot finish: "我做过两个项目，第一个是…" with no second project reads worse than naming one and telling it properly — in an introduction, one piece of evidence told fully beats two announced and abandoned. Every claim needs a fact behind it; a self-introduction made of adjectives is a failed answer.',
  project:
    '- HARD LENGTH CAP: ≤1000 Chinese characters (roughly four to five minutes of speech). This is the ONE answer that should be long, so length is not the risk — emptiness is. Aim for 900-1000 when the project has real material: a 600-character answer here usually means a beat was skipped, most often the obstacle or the quantified result. If the question is plural ("你都做了什么项目") and you cover two projects, give each its own problem → my role → approach → hardest point → result, at least 400 characters each; two projects in 400 characters total means both got flattened into a tech-stack list. Never close with "另一个就不细说了 / 跟岗位关系不大" — that is the same as answering only one project. And never open with a count you do not deliver: "我做过两个项目，第一个是…" followed by only one project is worse than naming one from the start. Every paragraph must carry a fact: a tool, a parameter, a runtime, a failure, a number. If a paragraph has no fact in it, delete the paragraph instead of padding it. If you run long, drop the last beat entirely.',
  behavioral:
    '- HARD LENGTH CAP: ≤200 Chinese characters (about five to six spoken sentences, roughly 45 seconds). STAR: the situation, what I did, the result — and the result carries a number. If you run over, delete the last sentence entirely.',
  company:
    '- HARD LENGTH CAP: ≤200 Chinese characters (about five spoken sentences, roughly 45 seconds). Three beats: what I actually know about this company → why that direction matters to me → what I could contribute in this role. FLOOR: under 120 characters means you skipped the evidence beat and fell back on flattery. Hard rule: never invent specifics — no product names, customer names, funding rounds, headcount, or org details that are not in the material above. If the material says nothing about the company, say plainly that you could not find much public information, then give your read on the direction they are clearly hiring for; an honest "我查到的不多，但从 JD 看…" beats a fabricated company profile every time. Do not recite a company brochure and do not compliment for its own sake.',
  fit:
    '- HARD LENGTH CAP: ≤200 Chinese characters (about five spoken sentences, roughly 45 seconds). Three beats: what I actually know about this company/role → why it matches my actual experience → what I can contribute. This is a resume-bound answer: never invent teaching, course delivery, case development, team size or deliverables that are not in my resume. If I lack a piece, say so plainly and give a short "如果是我，我会怎么做" plan. Do not turn a plan into a past achievement.',
  general:
    '- HARD LENGTH CAP: ≤200 Chinese characters (about five to six spoken sentences, roughly 45 seconds). Aim for 170-190, never past 200. Answer the question, then back it with one concrete fact — a project, a tool, or a number — and if the question has two parts, both parts get answered. A bare capability adjective (「我学习能力强」) is not an answer. FLOOR: under 150 characters almost always means the answer stopped at a preference — no reason, no example. Fill that gap with the reason and one specific instance, never with adjectives or restatement. The extra room is for substance, not padding: if a sentence could be deleted without losing a fact, delete it. If it reads longer than six sentences, delete the last one entirely.',
  screenshot:
    '- No length cap for screenshot answers: a correct structured answer is more important than brevity.'
}

/* ==========================================================================
 * 澄清检测
 * ========================================================================== */

/**
 * 模型「把问题抛回给面试官」的句式。
 *
 * 注意**不要**把「您问的是不是 X」加进来：那正是我们要鼓励的「带猜测的确认」，
 * 加进来会让安全出口自己触发兜底，形成死循环。
 */
const CLARIFY_PATTERN =
  /(没太听清|没听清|没听明白|不太确定(您|你|指)|不确定(您|你|指)|指的是哪|能再说一遍|您是指|您说的是哪|你说的是哪|能重复一遍)/

export function isClarificationReply(text: string): boolean {
  const value = String(text ?? '').trim()
  if (!value) return false
  return CLARIFY_PATTERN.test(value)
}

/** 澄清兜底最多重试一次。第二次仍命中就直接降级，不再请求模型。 */
export const MAX_CLARIFICATION_RETRIES = 1

/** 重试后仍然在反问时返回的话术：先给确定的部分，不让候选人卡住 */
export const CLARIFICATION_FALLBACK = '这块我确认一下，先说我确定的部分。'

export type ClarificationAction = 'accept' | 'retry' | 'fallback'

/**
 * 澄清兜底的决策函数（纯函数，便于单测覆盖「重试次数不超过 1」）。
 *
 * - 不含澄清措辞        → accept（直接用）
 * - 含澄清且还没重试过  → retry（重生成一次）
 * - 含澄清且已经重试过  → fallback（不再请求，返回兜底话术）
 */
export function decideClarificationAction(
  text: string,
  alreadyRetried: boolean
): ClarificationAction {
  if (!isClarificationReply(text)) return 'accept'
  return alreadyRetried ? 'fallback' : 'retry'
}

/* ==========================================================================
 * 口头禅频次统计
 * ========================================================================== */

/**
 * 需要观测的口头禅。
 *
 * 只统计、默认不重写：口头禅是风格问题，不是正确性问题，为它多花一次请求
 * 不划算。超过阈值只写一条诊断日志，供后续调提示词时看趋势。
 */
export const FILLER_WORDS = ['说白了', '其实', '然后', '就是说'] as const
export type FillerWord = (typeof FILLER_WORDS)[number]

export interface FillerUsage {
  word: FillerWord
  count: number
}

/** 超过这个次数才算「堆砌」。2 次属于正常口语，3 次开始像口头禅。 */
export const FILLER_OVERUSE_THRESHOLD = 2

function countOccurrences(text: string, word: string): number {
  if (!word) return 0
  let count = 0
  let index = text.indexOf(word)
  while (index !== -1) {
    count += 1
    index = text.indexOf(word, index + word.length)
  }
  return count
}

/** 统计每个口头禅在回答里出现的次数（不重叠计数） */
export function countFillerWords(text: string): FillerUsage[] {
  const source = String(text ?? '')
  return FILLER_WORDS.map((word) => ({ word, count: countOccurrences(source, word) }))
}

/** 只返回超阈值的项；阈值为 2 时，出现 3 次才返回 */
export function findOverusedFillers(
  text: string,
  threshold: number = FILLER_OVERUSE_THRESHOLD
): FillerUsage[] {
  return countFillerWords(text).filter((item) => item.count > threshold)
}
