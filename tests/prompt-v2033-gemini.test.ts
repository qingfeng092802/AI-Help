/**
 * C 版（vGemini · Gemini 精简 + 锚点版）单测。
 *
 * 为什么单独一份、且只在 IA_PROMPT_VERSION=C 下跑：
 * C 版的静态前缀是中文精简前缀（2154 字），与 A 版英文长前缀（17114 字）
 * 既不同字节也不同结构。两套前缀不可能共享同一条 SHA-256 断言，
 * 所以 A 版那条留在 `tests/prompt-v2027.test.ts`（skipIf(!IS_A)），
 * 这里给 C 版立自己的基线。
 *
 * PREFIX_LENGTH / PREFIX_SHA256 是**跑出来记下的基线**，不是手算的：
 *   IA_PROMPT_VERSION=C npx vitest run tests/prompt-v2033-gemini.test.ts
 * 基线变了只有两种可能 —— 要么你改了静态前缀（要发版说明），
 * 要么你把手按题变化的东西塞进了冻结区（KV Cache 会逐题失效，必须改回来）。
 */
import { describe, expect, it } from 'vitest'
import { createHash } from 'node:crypto'

import {
  DYNAMIC_SEPARATOR,
  FACT_LOCK_BLOCK,
  FOLLOW_UP_HANDLING,
  QUESTION_TYPE_BLOCKS,
  ROLE_AND_FORMAT,
  buildAskBackDirective,
  buildQuestionPrompt,
  buildSystemPrompt
} from '../src/main/ai/prompts/vGemini'
import { PROMPT_VERSION } from '../src/main/ai/prompts'
import type { QuestionType } from '../src/shared/promptTypes'
import { IS_C } from './helpers/prompt-version'

/* ---------------- 固定基线夹具（改它就要重算哈希） ---------------- */

const CONTEXT = [
  '目标岗位：前端工程师（自研 AI 产品 + 全栈培养路线）',
  '岗位描述（JD）：\n负责公司核心 AI 产品的前端架构与体验优化，React 19 + TypeScript，要求性能优化与组件抽象经验。',
  '候选人简历：\n- 精通 Python 3.12、LangGraph、FastAPI；前端 React 19 + TypeScript，主导首屏性能优化，LCP 从 2.4s 降到 0.9s。\n- 后端 2774 条 pytest 用例全绿。',
  '公司名称：比特鹰（深圳）科技有限公司\n调研：主打 AI 面试助手，桌面端 Electron，强调低延迟语音链路。'
].join('\n')

const KB = [
  {
    id: 'kb1',
    name: '面试八股',
    entries: [
      {
        id: 'e1',
        title: '首屏性能',
        content: '首屏性能优化分三层：资源层做体积与优先级，渲染层做关键路径，工程层做监控与回归。',
        isEnabled: true,
        createdAt: 0
      }
    ]
  }
]

/** C 版静态前缀基线（冻结区，跨题型跨轮次逐字一致） */
const PREFIX_LENGTH = 2154
const PREFIX_SHA256 = '2f92b3637478ba0a65df5e42142f7be3fac27f7036cc5e101f81b8bb7de0490b'

function sha256(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex')
}

function build(type: QuestionType = 'technical', extra: Record<string, unknown> = {}): string {
  return buildSystemPrompt({
    context: CONTEXT,
    knowledgeBases: KB as never,
    activeIDs: ['kb1'],
    questionType: type,
    ...extra
  } as never)
}

/** 静态前缀 = 从开头到分隔符（含分隔符），分隔符之后全是按题拼装的内容 */
function prefixOf(prompt: string): string {
  const at = prompt.lastIndexOf(DYNAMIC_SEPARATOR)
  expect(at).toBeGreaterThan(0)
  return prompt.slice(0, at + DYNAMIC_SEPARATOR.length)
}

const ALL_TYPES = Object.keys(QUESTION_TYPE_BLOCKS) as QuestionType[]

describe.skipIf(!IS_C)('v2.0.33 · C 版冻结区与题型锚点', () => {
  it('路由真的切到了 C 轨', () => {
    expect(PROMPT_VERSION).toBe('C')
    expect(ROLE_AND_FORMAT).toContain('正在参加真实面试的候选人')
    expect(ROLE_AND_FORMAT).toContain('口播格式红线')
  })

  it('静态前缀长度与 SHA-256 锁定（长度 2154 / 2f92b3…90b）', () => {
    const prefix = prefixOf(build())
    expect(prefix.length).toBe(PREFIX_LENGTH)
    expect(sha256(prefix)).toBe(PREFIX_SHA256)
  })

  it('十五种题型的静态前缀逐字节一致（KV Cache 冻结区不许按题变）', () => {
    expect(ALL_TYPES.length).toBe(15)
    const prefixes = ALL_TYPES.map((type) => prefixOf(build(type)))
    for (const p of prefixes) {
      expect(p).toBe(prefixes[0])
      expect(sha256(p)).toBe(PREFIX_SHA256)
    }
  })

  it('所有「按题变化」的旋钮都只动动态段，不碰前缀', () => {
    const base = prefixOf(build())
    const variants: Record<string, unknown>[] = [
      { register: 'hr_daily' },
      { register: 'tech_deep' },
      { shortVersion: true },
      { charBudgetOverride: 120 },
      { kbFocus: { entryTitle: '首屏性能', entryChars: 46 } },
      { presetTip: { title: '避坑', content: '别背定义，先给现象。' } },
      { preparedBlock: '--- PREPARED ---\n我准备过的稿子。' },
      { alreadyMentioned: ['LCP 0.9s', 'React 19', '2774 条用例'] },
      {
        recentTurns: [
          { id: 't1', role: 'interviewer', text: '先讲讲你的项目。', createdAt: 1 },
          { id: 't2', role: 'candidate', text: '我做过 AI 面试助手。', createdAt: 2 }
        ]
      }
    ]
    for (const v of variants) {
      const p = prefixOf(build('technical', v))
      expect(p, `旋钮 ${JSON.stringify(Object.keys(v))} 污染了静态前缀`).toBe(base)
    }
  })

  it('静态前缀以追问处理块收尾，紧接着才是分隔符', () => {
    const prompt = build()
    expect(prompt.startsWith(ROLE_AND_FORMAT)).toBe(true)
    const prefix = prefixOf(prompt)
    const at = prefix.lastIndexOf(FOLLOW_UP_HANDLING)
    expect(at).toBeGreaterThan(0)
    expect(prefix.slice(at + FOLLOW_UP_HANDLING.length)).toContain('<<< 动态段从这里开始')
    const after = prompt.slice(prompt.lastIndexOf(DYNAMIC_SEPARATOR) + DYNAMIC_SEPARATOR.length)
    expect(after).toContain(FACT_LOCK_BLOCK.trim())
  })

  it('静态前缀自带口播红线，且不出现阿拉伯数字列表骨架', () => {
    const prefix = prefixOf(build())
    expect(prefix).toContain('统一口播分点')
    expect(prefix).toContain('第一、第二、第三')
    expect(prefix).not.toMatch(/^\s*1\.\s/m)
    expect(prefix).not.toContain('REQUIRED PARTS')
    expect(prefix).not.toContain('**')
  })

  it('知识库进的是冻结区，并声明「第一事实源」优先级', () => {
    const prefix = prefixOf(build())
    expect(prefix).toContain('Selected Knowledge Bases')
    expect(prefix).toContain('首屏性能')
    expect(prefix).toContain('第一事实源')
    expect(prefix).toContain('以 JD 和已述事实为准')
  })

  it('事实锁每道题都注入：100% 改写 + 禁「只能/必须/一定」+ 不编私人信息', () => {
    for (const type of ['technical', 'behavioral', 'general', 'intro'] as QuestionType[]) {
      const prompt = build(type)
      expect(prompt).toContain('【事实锁 · 优先级最高】')
      expect(prompt).toContain('100% / 0%')
      expect(prompt).toContain('只能 / 必须 / 一定')
      expect(prompt).toContain('期望薪资')
    }
  })

  it('长度档位按题型各自生效（design 550/600，technical 330/450）', () => {
    const design = build('design')
    expect(design).toContain('不超过 550 个中文字符')
    expect(design).toContain('弹性上限约 600')

    const tech = build('technical')
    expect(tech).toContain('不超过 330 个中文字符')
    expect(tech).toContain('弹性上限约 450')
  })

  it('命中知识库时给「下限 + 上限」而不是把准备答案压成摘要', () => {
    const prompt = build('technical', { kbFocus: { entryTitle: '首屏性能', entryChars: 400 } })
    expect(prompt).toContain('本题的第一事实源')
    expect(prompt).toContain('下限 400 字')
    expect(prompt).toContain('不压缩成摘要')
    expect(prompt).toContain('条目末尾的问句绝不念出来')
  })

  it('追问档只答增量，字数用 budget 覆盖', () => {
    const prompt = build('technical', { charBudgetOverride: 120 })
    expect(prompt).toContain('回答控制在 120 个中文字符以内')
    expect(prompt).toContain('只给新增的部分')
    expect(prompt).not.toContain('不超过 330 个中文字符')
  })

  it('HR 档与技术深水区档各自压字数，不叠加题型默认档', () => {
    const hr = build('general', { register: 'hr_daily' })
    expect(hr).toContain('HR 或日常题')
    expect(hr).toContain('不用序号')

    const deep = build('technical', { register: 'tech_deep' })
    expect(deep).toContain('技术深水区')
    expect(deep).toContain('第一、第二、第三')
  })

  it('用户消息里没有「1. 2. 3.」骨架，多问一律走口播序号', () => {
    const multi = buildQuestionPrompt(
      'React 19 的并发渲染原理是什么？它和 useTransition 有什么关系？',
      'zh-CN',
      'python',
      'technical'
    )
    expect(multi).not.toContain('REQUIRED PARTS')
    expect(multi).not.toMatch(/^\s*1\.\s/m)
    expect(multi).toContain('口播序号')
    expect(multi).toContain('React 19 的并发渲染原理是什么')
  })

  it('唯一允许问号的场合是反问，普通题面不产出问号指令', () => {
    expect(buildAskBackDirective('你有什么想问我的吗')).toContain('反问环节')
    expect(buildAskBackDirective('你有什么想问我的吗')).toContain('问号')

    const normal = buildAskBackDirective('讲讲 Redis 持久化的区别')
    expect(normal).toBe('')
    expect(normal).not.toContain('？')
    expect(buildQuestionPrompt('讲讲 Redis 持久化的区别')).not.toContain('反问环节')
  })

  it('算法题允许代码围栏，其它题型仍然禁 Markdown', () => {
    const algo = buildQuestionPrompt('写一个两数之和的函数', 'zh-CN', 'python', 'algorithm')
    expect(algo).toContain('可用代码围栏')
    const concept = buildQuestionPrompt('什么是乐观锁', 'zh-CN', 'python', 'concept')
    expect(concept).not.toContain('代码围栏')
  })

  it('题面主语前缀（承接上题）只贴在最外层且不破坏原句', () => {
    const raw = '它和 useTransition 有什么区别'
    const prompt = buildQuestionPrompt(raw, 'zh-CN', 'python', 'concept', '【承接上题：并发渲染】')
    expect(prompt.indexOf('【承接上题：并发渲染】')).toBeLessThan(prompt.lastIndexOf(raw))
    expect(prompt.split(raw).length - 1).toBeGreaterThanOrEqual(1)
  })
})