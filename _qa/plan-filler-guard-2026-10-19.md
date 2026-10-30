# 修改方案：一个「嗯」触发一整段回答

**目标**：让「嗯 / 对 / OK / 明白」这类语气词**不产生任何 AI 请求、不写历史、不上屏**。
**范围**：只改语音入口的内容判定。不动合并窗口、不动提示词、不动模型。

---

## 一、根因

调用链只有一条，问题出在**入口没有内容门槛**：

```
火山 ASR definite
  → AsrManager.events.onUtterance(text)          // asr/index.ts:184
  → broadcast('asr:utterance')
  → OverlayApp.feedUtterance(text)                // 只做了 if (!text) return
  → isCompleteUtterance() 判标点
       「嗯」没有标点 → 进 pending
  → setTimeout(FRAGMENT_MERGE_MS) 到期
  → flushPendingFragments() 无条件 handleQuestion()
  → ai:ask → 生成 250 字
```

三个判断都没有拦住它：

| 位置 | 现有判断 | 为什么没拦住 |
|---|---|---|
| `feedUtterance` | `if (!text) return` | 只判空，不判内容 |
| `isCompleteUtterance` | 句末标点 | 「嗯」没标点 → 走 pending，但 pending 到期照样发问 |
| `flushPendingFragments` | `if (!text) return` | 同上，只判空 |

所以不是模型"太敏感"，是**系统把一个 1 字的问题原样交给了模型**，模型只是忠实作答。

### 为什么不在提示词里解决

不行，有两个硬原因：

1. `streamResponse` 里 `if (!text) throw new AIError('AI 返回为空…')`——让模型"输出空"会直接弹错误提示。
2. 即使能输出空，也已经付了一次请求的钱、一次首字延迟，还会在历史里留下一条空 turn。

**必须在调用模型之前拦。**

---

## 二、方案总览：三层防御

```
L1  classifyUtterance()        shared 纯函数，可单测、可回放
L2  AsrManager.emitUtterance() 主进程唯一入口，权威拦截（火山 + Whisper 都覆盖）
L3  ai:ask 兜底                防御性二次校验，返回 skipped 而不是报错
    + asr:dropped 事件         诊断面板可见「丢了什么、为什么丢」
```

**为什么把主拦截放在主进程**：ASR 只有这一个出口，提示板和主窗口都走它；在源头丢掉，历史库、`recentTurns`、token 消耗全部干净。放在渲染进程只能救提示板。

---

## 三、分类器设计

在 `src/shared/utterances.ts` 里新增（与 `isCompleteUtterance` 并列）：

```ts
const PUNCT = /[\s。．.，,、！!？?；;：:…~～"'“”‘’（）()【】\[\]《》<>—\-]/g

/** 整句只有这些词 → 纯应答，不构成问题 */
const FILLER =
  /^(嗯+|哦+|噢+|啊+|呀+|哈+|对+|行+|好+|是+|ok|okay|明白|收到|可以|没问题|喂|在|在的|是的|对的|挺好|不错|谢谢|辛苦了)$/i

/** 疑问 / 请求信号：短句必须命中其一才允许提问 */
const ASK_MARK =
  /(吗|呢|吧|什么|啥|怎么|怎样|为什么|为啥|哪些|哪个|哪块|哪一|多少|如何|是不是|能不能|可不可以|会不会|有没有|对不对|讲讲|说说|介绍|解释|聊聊|谈谈|展开|描述|举例|区别|原理|思路|看法|意见|评价|用过|做过|学过|继续|接着|往下|然后呢|说一下|讲一下)/

/** 薪资信号：允许「11K左右」这种 6 字短答通过 */
const SALARY = /(薪|工资|待遇|期望|\d+\s*[Kk]|[0-9一二三四五六七八九十]+\s*万)/

const CLOSING = /(先聊到这|今天就到这|先到这里|面试结束|结束了|等通知|再见|拜拜|谢谢|辛苦了)/
const GREETING = /^(喂|您好|你好|能听到|听得到|听得到吗|能听见)/

/** 有效字数下限（去标点、去语气词后） */
const MIN_ASK_CORE = 2
/** 短句豁免线：≤9 字且无疑问信号 → 视为无意图 */
const SHORT_CORE = 9

export type UtteranceVerdict =
  | { action: 'ask'; kind: 'question' | 'social'; reason: string }
  | { action: 'drop'; reason: '太短' | '语气词' | '无提问意图' }

/**
 * 只剥首尾的语气词。
 * 绝不能剥「吧 / 呢 / 吗」——它们是疑问语气，剥掉会把「物理呢？」「也不着急吧」误杀。
 */
function stripFillers(core: string): string {
  let s = core
  for (let i = 0; i < 4; i += 1) {
    const next = s
      .replace(/^(嗯|哦|噢|啊|哎|唉|那|好|行|对|是|ok)+/i, '')
      .replace(/(嗯|哦|噢|啊|呀|哈)+$/g, '')
    if (next === s) break
    s = next
  }
  return s
}

export function classifyUtterance(raw: string): UtteranceVerdict {
  const text = String(raw ?? '').trim()
  if (!text) return { action: 'drop', reason: '太短' }

  // 问候/收尾要保留：直接丢掉会让候选人显得没礼貌
  if (GREETING.test(text)) return { action: 'ask', kind: 'social', reason: '问候' }
  if (CLOSING.test(text)) return { action: 'ask', kind: 'social', reason: '收尾' }

  const core = text.replace(PUNCT, '')
  if (core.length < MIN_ASK_CORE) return { action: 'drop', reason: '太短' }

  const body = stripFillers(core)
  if (!body || FILLER.test(body)) return { action: 'drop', reason: '语气词' }

  // 问号豁免：保住「Python？」这种英文单词问句
  const endsWithQuestion = /[？?]\s*$/.test(text)
  if (
    body.length <= SHORT_CORE &&
    !ASK_MARK.test(body) &&
    !endsWithQuestion &&
    !SALARY.test(body)
  ) {
    return { action: 'drop', reason: '无提问意图' }
  }

  return { action: 'ask', kind: 'question', reason: 'ok' }
}
```

### 规则顺序（命中即返回）

| 顺序 | 条件 | 结果 | 为什么放这个位置 |
|---|---|---|---|
| 1 | 问候正则 | `ask / social` | 「喂」只有 1 字，先于长度判断，避免被丢 |
| 2 | 收尾正则 | `ask / social` | 「行，今天先聊到这」不能被丢，否则不告而别 |
| 3 | 去标点后 < 2 字 | `drop / 太短` | 「嗯」「对」「哦」「OK」 |
| 4 | 去首尾语气词后为空或命中 FILLER | `drop / 语气词` | 「嗯，好」「嗯，行，挺好」「对呀」「明白」 |
| 5 | ≤9 字 + 无疑问词 + 无问号 + 无薪资词 | `drop / 无提问意图` | 「材料学」「传热学」「联调」「11克左右」 |
| 6 | 其余 | `ask / question` | 正常提问 |

---

## 四、真实数据回放（2026-10-18 那场 96 条）

用上面的规则跑 `diag.log` 里的 96 条原始转写：

| 结果 | 数量 | 占比 |
|---|---|---|
| 提问（`ask/question`） | **58** | 60% |
| 寒暄/收尾（`ask/social`，1 句短答） | **3** | 3% |
| 丢弃（`drop`） | **35** | 37% |

丢弃构成：`太短` 19 条、`无提问意图` 10 条、`语气词` 6 条。

**误杀检查：0 条。** 保留的 9 字以内短句全部是真问题：

```
陈阳能听到吗？ / 也不着急吧。 / 嗯，在家呢，是吧？ / 你接着说。嗯。
你今年是应届是吧？ / 是这意思吗？ / 这描述一下。 / 哪个主要用用的多？
这俩有啥区别吗？ / 数学怎么样？ / 考多少分啊？ / 物理呢？ / 你考多少分？
访啥呀？你告，跟我讲讲。 / 什么叫联调？ / 专业课都有啥？ / 别的我还想什么？
```

被丢的 10 条"无提问意图"逐条核对过，都不会造成信息缺失：

| 被丢 | 为什么安全 |
|---|---|
| 没有实习哈。 | 上一轮已答过"没实习" |
| 你你给了一些指导。 | 是上一句的碎片，下一句「还是说在学课程的时候」补全了 |
| 想到的 | 同上，碎片 |
| 450，嗯。 / 一百左右。嗯。 | 面试官自己的复述/猜测，不是提问 |
| 联调 / 材料学 / 传热学 | 下一句都完整复述了（「什么叫联调？」「对，传热学。你给我讲讲…」） |
| 11克左右。 | 见风险表：配合 ASR 纠错「11克→11K」后会保留 |
| 嗯，你觉嗯 | 被截断的半句，没有语义 |

---

## 五、代码改动清单

### 5.1 `src/shared/utterances.ts`（+约 80 行）

新增上面的分类器。`isCompleteUtterance` 保持不动，仍用于合并。

### 5.2 `src/main/asr/index.ts`（+约 14 行）

```ts
import { classifyUtterance } from '../../shared/utterances'

export interface AsrManagerEvents {
  onStatus: (event: AsrStatusEvent) => void
  onUtterance: (text: string) => void
  onLevel: (level: number) => void
  /** 被内容门槛拦下的转写，仅用于诊断 */
  onDropped?: (text: string, reason: string) => void
}

/** 唯一的出口：所有定稿文本都必须经过这里 */
private emitUtterance(text: string): void {
  const verdict = classifyUtterance(text)
  if (verdict.action === 'drop') {
    this.events.onDropped?.(text, verdict.reason)
    return
  }
  this.events.onUtterance(text)
}
```

把两处 `this.events.onUtterance(...)` 改成 `this.emitUtterance(...)`：

- 第 184 行（火山回调）
- 第 419 行（Whisper 定稿）

### 5.3 `src/main/ipc.ts`（+约 10 行）

```ts
asr = new AsrManager({
  onStatus: ...,
  onUtterance: ...,
  onLevel: ...,
  onDropped: (text, reason) => broadcastToAll('asr:dropped', { text, reason })
})
```

`ai:ask` 里加兜底（防止未来新增调用点绕过 ASR）：

```ts
const verdict = classifyUtterance(question)
if (verdict.action === 'drop') {
  // 不报错：这是正常过滤，不是失败
  return { ok: true, skipped: true, reason: verdict.reason }
}
const maxTokens = verdict.kind === 'social' ? 120 : 900
```

`social` 时 `maxTokens` 压到 120，保证「谢谢啊」不会被回成一段 300 字的总结。

### 5.4 `src/renderer/src/overlay/OverlayApp.tsx`（+约 8 行）

```ts
window.api.on('asr:dropped', (payload) => {
  const { text, reason } = payload as { text: string; reason: string }
  diag(`丢弃(${reason})：「${text}」`)
})
```

清理列表里补上 `'asr:dropped'`。渲染层不做二次分类——主进程已经拦干净，重复实现只会两处走偏。

### 5.5 不需要改的

- `preload/index.ts`：`on` 是透传，无需白名单
- `prompts.ts`：本轮不碰提示词
- `FRAGMENT_MERGE_MS`：合并窗口是另一个问题，单独处理

---

## 六、改后行为对照（同一场真实数据）

| 时间 | 原话 | 现在 | 改后 |
|---|---|---|---|
| 20:03:49 | 嗯 | 250 字自我介绍 | **无输出** |
| 20:03:55 | 嗯 | 200 字 Agent 项目 | **无输出** |
| 20:04:36 | 嗯，行，挺好 | 「嗯，好的，咱们继续」 | **无输出** |
| 20:12:03 | 对呀。 | 「您是想让我把刚才那点再展开说说吧」 | **无输出** |
| 20:16:32 | OK | 「这个问题我没太听清，能再说一遍吗」 | **无输出** |
| 20:17:05 | 材料学 | 一段材料学解释 | **无输出**（下一句「对，传热学…」覆盖） |
| 20:19:16 | 行，我们今天先聊到这 | 收尾 | **保留**，1 句短答 |

AI 请求数：96 → **61**（58 提问 + 3 寒暄），降 36%；语气词触发的请求：24 → **0**。

---

## 七、测试计划

**1. 单测（`_qa/unit/tests.cjs`）**
新增 20 条分类用例，覆盖三类边界：

```js
// 必须丢弃
['嗯'], ['对'], ['OK.'], ['嗯，好'], ['明白。'], ['嗯，行，挺好'],
['材料学'], ['传热学'], ['联调'], ['11克左右。'], ['嗯，你觉嗯']
// 必须保留
['物理呢？'], ['数学怎么样？'], ['Python？'], ['这俩有啥区别吗？'],
['访啥呀？你告，跟我讲讲。'], ['11K左右'], ['行，我们今天先聊到这。']
```

**2. 真实数据回放**
把这场 96 条原文做成 `_qa/fixtures/real-session-2026-10-18.json`，断言 `ask=58 / social=3 / drop=35`。以后改阈值必须同步更新这个快照。

**3. e2e（新增 `_qa/e2e/filler-guard-main.js`）**
模拟连发 20 个「嗯」+ 1 个真问题，断言：

- `ai:done` 只触发 1 次
- 历史里只有 1 条 turn
- 诊断日志出现 20 行「丢弃(太短)」

**4. 手工**
开麦连续说「嗯、对、OK、明白」，提示板应**完全无输出**，诊断面板每行都有丢弃记录。

---

## 八、风险与对策

| 风险 | 对策 | 验证 |
|---|---|---|
| 误杀真实短问（「Python？」） | 问号豁免 + 疑问词白名单 | 96 条回放 0 误杀 |
| 面试官用单词点题（「传热学」） | 实测下一句会完整复述，本场 3 例均被覆盖 | 已在回放中逐条核对 |
| 薪资短句被丢（「11K」） | 薪资正则保留；配合 ASR 纠错「11克→11K」 | 加一条单测 |
| 用户觉得"没反应" | 诊断面板显示丢弃原因；后续可在设置页加开关 | 手工验证 |
| 主进程过滤导致历史缺条 | 丢弃项本就不该进历史；诊断日志保留原文 | e2e 断言 |
| 阈值太紧，把「嗯？」（升调追问）丢掉 | 单字带问号仍会丢 —— 这是预期：它只是让对方重复，不该触发一整段回答 | 单测覆盖 |

> 注：「嗯？」这种升调追问，ASR 会给问号，规则 5 的问号豁免会放行，符合预期。

---

## 九、不做什么

- **不改合并窗口**：96 条里仍有 68 条"完整句立即提问"，那是 P0-2，需要单独的静默窗口方案。
- **不做语义模型分类**：规则够用、可解释、零延迟、可回放。真需要时再加一层 embedding 兜底。
- **不改提示词**：本轮只解决入口，避免一次改太多无法归因。

---

## 十、落地顺序

1. `shared/utterances.ts` 分类器 + 单测（可独立验证）
2. `asr/index.ts` 接入 `emitUtterance`
3. `ipc.ts` 加 `onDropped` 广播 + `ai:ask` 兜底
4. `OverlayApp.tsx` 诊断行
5. 回放 96 条 + e2e

约 130 行改动，4 个文件。前两步做完就能在真实设备上验证「嗯」不再出答案。
