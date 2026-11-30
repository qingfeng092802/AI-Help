import { describe, expect, it } from 'vitest'
import {
  ANALYSIS_GAP_MAX,
  ANALYSIS_PROBE_MAX,
  ANALYSIS_STRENGTH_MAX,
  PROBE_KB_TITLE_MAX,
  RESUME_MIN_CHARS,
  evidenceFoundInResume,
  parseResumeAnalysis,
  probeToKbEntry,
  resumeTooShort
} from '../src/shared/resumeAnalysis'

const RESUME = [
  '张三，2022 年毕业于某大学计算机科学与技术专业，本科。',
  '技能：TypeScript、React、Vue3、Node.js、Webpack、Vite；熟悉 Canvas 与 WebGL 基础，写过图表组件。',
  '2022.07–2024.06 在 A 公司做前端开发，负责电商后台的订单模块与权限系统，对接过 12 个后端服务。',
  '把订单列表的首屏渲染从 3.2s 优化到 1.1s，主要手段是虚拟滚动加分页缓存，并给图片加了懒加载。',
  '2024.07 至今在 B 公司做前端开发，负责监控平台，主导了图表组件库的重写。',
  '图表组件库从 ECharts 封装改为自研 Canvas 渲染，包体积从 480KB 降到 96KB，首屏加载少了一次外部请求。'
].join('\n')

function jsonOf(value: unknown): string {
  return JSON.stringify(value)
}

describe('parseResumeAnalysis', () => {
  it('正常 JSON 解析成三段结构', () => {
    const analysis = parseResumeAnalysis(
      jsonOf({
        positioning: '2 年前端，主攻性能优化',
        strengths: [{ point: '性能优化有量化结果', evidence: '把订单列表的首屏渲染从 3.2s 优化到 1.1s' }],
        gaps: [{ gap: '没有服务端经验', cover: '说明做过 BFF 接口联调' }],
        probes: [{ anchor: '虚拟滚动加分页缓存', question: '虚拟滚动怎么处理不定高列表？', risk: '说不清实现细节' }]
      })
    )
    expect(analysis.positioning).toBe('2 年前端，主攻性能优化')
    expect(analysis.strengths).toHaveLength(1)
    expect(analysis.gaps).toHaveLength(1)
    expect(analysis.probes).toHaveLength(1)
  })

  it('剥掉 ```json 围栏与前后解释文字', () => {
    const raw = `好的，下面是分析结果：\n\`\`\`json\n${jsonOf({
      positioning: '定位',
      probes: [{ question: '问题' }]
    })}\n\`\`\`\n希望有帮助。`
    const analysis = parseResumeAnalysis(raw)
    expect(analysis.positioning).toBe('定位')
    expect(analysis.probes).toHaveLength(1)
  })

  it('数组超上限时截断', () => {
    const many = (prefix: string, n: number): Array<Record<string, string>> =>
      Array.from({ length: n }, (_, index) => ({
        point: `${prefix}${index}`,
        evidence: 'e',
        gap: `${prefix}${index}`,
        cover: 'c',
        anchor: 'a',
        question: `${prefix}${index}`,
        risk: 'r'
      }))
    const analysis = parseResumeAnalysis(
      jsonOf({
        positioning: 'p',
        strengths: many('s', ANALYSIS_STRENGTH_MAX + 3),
        gaps: many('g', ANALYSIS_GAP_MAX + 3),
        probes: many('q', ANALYSIS_PROBE_MAX + 3)
      })
    )
    expect(analysis.strengths).toHaveLength(ANALYSIS_STRENGTH_MAX)
    expect(analysis.gaps).toHaveLength(ANALYSIS_GAP_MAX)
    expect(analysis.probes).toHaveLength(ANALYSIS_PROBE_MAX)
  })

  it('缺 point 的强项与缺 question 的追问被丢掉', () => {
    const analysis = parseResumeAnalysis(
      jsonOf({
        positioning: 'p',
        strengths: [{ point: '', evidence: '这句没有着落' }, { point: '有 point' }],
        probes: [{ anchor: '只有原句' }, { question: '有问题' }]
      })
    )
    expect(analysis.strengths).toHaveLength(1)
    expect(analysis.strengths[0].point).toBe('有 point')
    expect(analysis.probes).toHaveLength(1)
    expect(analysis.probes[0].question).toBe('有问题')
  })

  it('只有 positioning 也算有效结果', () => {
    expect(parseResumeAnalysis(jsonOf({ positioning: '只给了定位' })).positioning).toBe('只给了定位')
  })

  it('全空时报错而不是静默返回空结构', () => {
    expect(() => parseResumeAnalysis(jsonOf({ positioning: '', strengths: [], gaps: [], probes: [] }))).toThrow(
      '模型没有给出可用的分析结果'
    )
  })

  it('没有 JSON 时报可读错误', () => {
    expect(() => parseResumeAnalysis('抱歉，我无法分析。')).toThrow('模型没有返回可解析的 JSON')
  })

  it('JSON 语法错误时报解析失败', () => {
    expect(() => parseResumeAnalysis('{"positioning": "缺个引号}')).toThrow('模型返回的 JSON 解析失败')
  })

  it('把多余空白压成单空格，避免把换行带进列表标题', () => {
    const analysis = parseResumeAnalysis(jsonOf({ positioning: '2 年前端\n  主攻性能' }))
    expect(analysis.positioning).toBe('2 年前端 主攻性能')
  })

  it('positioning 超 80 字时截断', () => {
    const analysis = parseResumeAnalysis(jsonOf({ positioning: '定'.repeat(120) }))
    expect(analysis.positioning.length).toBe(80)
  })
})

describe('evidenceFoundInResume', () => {
  it('逐字命中', () => {
    expect(evidenceFoundInResume('把订单列表的首屏渲染从 3.2s 优化到 1.1s', RESUME)).toBe(true)
  })

  it('标点与空格差异不影响命中', () => {
    expect(evidenceFoundInResume('把订单列表的首屏渲染从3.2s优化到1.1s', RESUME)).toBe(true)
  })

  it('模型省略中间一小段仍算命中', () => {
    expect(evidenceFoundInResume('订单列表的首屏渲染 优化到 1.1s', RESUME)).toBe(true)
  })

  it('编造的句子不命中', () => {
    expect(evidenceFoundInResume('主导了百万日活系统的架构重构', RESUME)).toBe(false)
  })

  it('空证据一律判否', () => {
    expect(evidenceFoundInResume('', RESUME)).toBe(false)
    expect(evidenceFoundInResume('   ', RESUME)).toBe(false)
  })

  it('简历为空时判否', () => {
    expect(evidenceFoundInResume('任意句子', '')).toBe(false)
  })

  it('只有空格标点的碎句不算命中（前缀不足 6 字符）', () => {
    expect(evidenceFoundInResume('。，、', RESUME)).toBe(false)
  })
})

describe('resumeTooShort', () => {
  it('短简历判为过短', () => {
    expect(resumeTooShort('前端，会 Vue')).toBe(true)
  })

  it('够长的简历放行', () => {
    expect(resumeTooShort(RESUME)).toBe(false)
  })

  it('空白与标点不计入长度', () => {
    const padded = `\n\n${'。 '.repeat(RESUME_MIN_CHARS)}\n\n`
    expect(resumeTooShort(padded)).toBe(true)
  })
})

describe('probeToKbEntry', () => {
  it('标题只取追问，原句与风险进正文', () => {
    const entry = probeToKbEntry({
      anchor: '主导图表组件库重写，从 ECharts 封装改为自研 Canvas 渲染',
      question: '为什么放弃 ECharts 自研？',
      risk: '说不出数据量级和渲染策略'
    })
    expect(entry.title).toBe('为什么放弃 ECharts 自研？')
    expect(entry.content).toContain('面试官可能追问：为什么放弃 ECharts 自研？')
    expect(entry.content).toContain('简历原句：主导图表组件库重写')
    expect(entry.content).toContain('答不好会暴露：说不出数据量级和渲染策略')
  })

  it('标题超 60 字截断，但正文仍是完整问句', () => {
    const question = '这'.repeat(PROBE_KB_TITLE_MAX + 20)
    const entry = probeToKbEntry({ anchor: '', question, risk: '' })
    expect(entry.title).toHaveLength(PROBE_KB_TITLE_MAX)
    expect(entry.content).toContain(question)
  })

  it('没有原句时正文不出现空的「简历原句：」行', () => {
    const entry = probeToKbEntry({ anchor: '   ', question: '为什么选 Vite', risk: '' })
    expect(entry.content).not.toContain('简历原句')
    expect(entry.content).not.toContain('答不好会暴露')
  })

  it('问句首尾空白被去掉（否则查重会漏）', () => {
    const entry = probeToKbEntry({ anchor: '', question: '  你怎么做降采样  ', risk: '' })
    expect(entry.title).toBe('你怎么做降采样')
  })
})
