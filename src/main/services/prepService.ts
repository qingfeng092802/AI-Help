import { PREP_KB_MARK, PREP_KB_NAME, parsePrepPlan } from '../../shared/prepPlan'
import { countAnswerChars } from '../../shared/promptTypes'
import {
  ANALYSIS_GAP_MAX,
  ANALYSIS_PROBE_MAX,
  ANALYSIS_STRENGTH_MAX,
  RESUME_MIN_CHARS,
  RESUME_MIN_TEXT_CHARS,
  RESUME_PDF_MAX_BYTES,
  parseResumeAnalysis,
  resumeTooShort
} from '../../shared/resumeAnalysis'
import { AIError, callAIModel, streamResponse } from '../ai'
import { buildCompanyResearchSystemPrompt, buildSelfIntroPrompt } from '../ai/prompts'
import { services, writeDiagLog } from '../container'
import { extractPdfText } from '../knowledge/importer'
import { findPresetByKind } from '../knowledge/presets'
import { fetchUrl } from '../knowledge/web'
import { formatSearchMaterial, searchWeb } from '../search'
import { currentAPIConfig } from './configBuilder'

/** 公司调研：URL 抓取官网，否则走联网搜索再总结。 */
export async function researchCompany(payload: {
  companyName?: string
  url?: string
}): Promise<{ title: string; summary: string }> {
  const raw = String(payload?.companyName ?? payload?.url ?? '').trim()
  if (!raw) throw new Error('请填写公司名称或官网地址')

  const isUrl = /^https?:\/\//i.test(raw)
  let material: string
  let title: string

  if (isUrl) {
    const page = await fetchUrl(raw)
    material = `公司官网内容：\n\n${page.text.slice(0, 12_000)}`
    title = page.title
  } else {
    const provider = services.settings.get('searchProvider')
    const apiKey =
      services.secrets.read(`search-api-key-${provider}`) ||
      (provider === 'deepseek' ? services.secrets.read('api-key-deepseek') : '')
    const hits = await searchWeb(`${raw} 公司 业务 产品 融资 新闻`, {
      provider,
      apiKey,
      count: 6
    })
    if (hits.length === 0) {
      throw new Error(
        `没有搜到「${raw}」的公开资料。可以换一个更完整的公司全名，或者直接填官网地址。`
      )
    }
    writeDiagLog(`[research] search provider=${provider} company=${raw} hits=${hits.length}`)
    material = formatSearchMaterial(raw, hits)
    title = raw
  }

  const summary = await callAIModel(
    currentAPIConfig(services),
    buildCompanyResearchSystemPrompt(isUrl),
    material,
    1200
  )

  const useless =
    summary.trim().length < 40 ||
    /资料未提及|无法完成摘要|未(提供|给出|包含).{0,6}公司信息|没有(找到|搜到).{0,6}(相关|公司)?(资料|信息)/.test(
      summary
    )
  if (useless) {
    throw new Error(
      `没能从${isUrl ? '这个页面' : `「${raw}」的搜索结果`}里读出这家公司的信息。` +
        '可以换一个更完整的公司全名，或者直接填公司官网地址再试一次。'
    )
  }
  return { title, summary }
}

/** 一键备战：按 JD + 勾选知识库生成热词与押题，写入固定知识库且不覆盖同名条目。 */
export async function runPrepPlan(payload: {
  role?: string
  jd?: string
  company?: string
  kbIds?: string[]
}): Promise<{ ok: true; hotwords: string[]; added: number; kbId: string; kbName: string }> {
  const role = String(payload?.role ?? '').trim()
  const jd = String(payload?.jd ?? '').trim()
  const company = String(payload?.company ?? '').trim()
  if (!role && !jd) throw new Error('请先填写目标岗位或 JD')

  const kbIds = Array.isArray(payload?.kbIds)
    ? payload.kbIds.filter((id) => typeof id === 'string')
    : []
  const digest = services.database
    .listKnowledgeBases()
    .filter((kb) => kbIds.includes(kb.id))
    .map(
      (kb) =>
        `【${kb.name}】` +
        kb.entries
          .slice(0, 30)
          .map((entry) => entry.title || entry.content.slice(0, 30))
          .join('、')
    )
    .join('\n')
    .slice(0, 4000)

  const systemPrompt = [
    '你是面试准备助手。根据岗位、JD 与已有资料，输出**严格的 JSON**，不要解释、不要 Markdown 围栏。',
    '结构：{"hotwords":["中英术语"],"qa":[{"question":"高概率面试问题","answer":"可直接口述的中文答案"}]}',
    'hotwords 最多 30 条，挑 JD 里的核心技术名词、工具、指标，中英对照写成 中文=English；',
    'qa 最多 12 条，答案 150-300 字，只基于已有资料和 JD，不要编造项目或数字。'
  ].join('\n')
  const userPrompt = [
    `岗位：${role || '（未填）'}`,
    `JD：${jd.slice(0, 4000) || '（未填）'}`,
    `公司：${company || '（未填）'}`,
    digest ? `已有资料标题：\n${digest}` : '',
    '只输出 JSON。'
  ]
    .filter(Boolean)
    .join('\n\n')

  let raw = ''
  await streamResponse(currentAPIConfig(services), systemPrompt, userPrompt, 1800, {
    onToken: (token) => {
      raw += token
    }
  })
  const plan = parsePrepPlan(raw)

  let kb = services.database.listKnowledgeBases().find((item) => item.name === PREP_KB_NAME)
  if (!kb) {
    kb = services.database.createKnowledgeBase(
      PREP_KB_NAME,
      '一键备战生成的押题，内容为 AI 推测，不是资料原文'
    )
  }
  const titles = new Set(kb.entries.map((entry) => entry.title.trim()))
  let added = 0
  for (const item of plan.qa) {
    if (titles.has(item.question)) continue
    services.database.addEntry(kb.id, {
      title: item.question,
      content: `${PREP_KB_MARK}\n${item.answer}`,
      source: 'ai-prep'
    })
    titles.add(item.question)
    added += 1
  }
  return { ok: true, hotwords: plan.hotwords, added, kbId: kb.id, kbName: kb.name }
}

/** 一键生成自我介绍（方法论进 user message，保持 system 前缀稳定）。 */
export async function generateSelfIntro(payload: {
  jd?: string
  resume?: string
  activeKBIds?: string[]
}): Promise<{ ok: true; text: string; chars: number }> {
  const jd = String(payload?.jd ?? '').trim()
  const resume = String(payload?.resume ?? '').trim()
  if (!jd) throw new Error('请先填写岗位 JD')
  if (!resume) throw new Error('请先填写候选人简历')

  const preset = findPresetByKind('self-intro')
  if (!preset) throw new Error('没有找到内置资料 01_self_intro.md')
  if (!preset.ready) throw new Error('内置资料《自我介绍方法论》尚未填入内容')

  const activeKBIds = Array.isArray(payload?.activeKBIds) ? payload.activeKBIds : []
  if (!activeKBIds.includes(preset.id)) {
    throw new Error('请先在准备页勾选内置资料《自我介绍方法论》')
  }

  const { system, user } = buildSelfIntroPrompt({
    methodology: preset.content,
    resume,
    jd
  })
  let text = (await callAIModel(currentAPIConfig(services), system, user, 900)).trim()
  let chars = countAnswerChars(text)
  if (chars > 300) {
    const retryUser =
      `${user}\n\n上一版 ${chars} 字，超过 280 字上限。` +
      '请压缩到 220–280 字，保留教育背景、相关经历、岗位匹配、个人性格四个部分，不要删掉任何一段，只输出正文。'
    const retryText = (await callAIModel(currentAPIConfig(services), system, retryUser, 900)).trim()
    if (retryText) {
      text = retryText
      chars = countAnswerChars(text)
    }
  }
  if (!text) throw new AIError('模型返回为空，请稍后重试。')
  writeDiagLog(`[preset_intro] chars=${chars}`)
  return { ok: true, text, chars }
}

/** 简历分析：离线找出追问风险点，不写库。 */
export async function analyzeResume(payload: {
  resume?: string
  jd?: string
  role?: string
}) {
  const resume = String(payload?.resume ?? '').trim()
  const jd = String(payload?.jd ?? '').trim()
  const role = String(payload?.role ?? '').trim()
  if (!resume) throw new Error('请先填写候选人简历')
  if (resumeTooShort(resume)) {
    throw new Error(
      `简历太短（不足 ${RESUME_MIN_CHARS} 字），分析出来只能靠猜，请先补充项目与量化结果`
    )
  }

  const systemPrompt = [
    '你是资深技术面试官，同时替候选人看简历。任务是找出这份简历在真实面试里会被问穿的地方，不做鼓励式点评、不写套话。',
    '输出严格的 JSON，不要解释文字、不要 Markdown 围栏。结构：',
    '{"positioning":"一句话定位：经验年限 + 主攻方向 + 最强的一块，不超过 40 字",',
    ' "strengths":[{"point":"强项","evidence":"简历里支撑它的原句"}],',
    ' "gaps":[{"gap":"JD 明确要求但简历没有的东西","cover":"被问到时怎么答，1-2 句"}],',
    ' "probes":[{"anchor":"简历里最容易被追问的原句","question":"面试官可能怎么问","risk":"答不好会暴露什么"}]}',
    '硬约束：',
    `1) strengths 最多 ${ANALYSIS_STRENGTH_MAX} 条、gaps 最多 ${ANALYSIS_GAP_MAX} 条、probes 最多 ${ANALYSIS_PROBE_MAX} 条；没有就留空数组。`,
    '2) evidence 与 anchor 必须逐字摘自简历，不许改写、不许合并两句、不许编造；简历里找不到依据的强项不要写。',
    '3) probes 按「被追问概率 × 答不好代价」从高到低排，最危险的在最前面；同一个项目不要拆成两条。',
    '4) gaps 只能写 JD 里明确要求、简历里确实没有的，不要用「沟通能力」「学习能力」这类通用项凑数；没有 JD 时只写简历自身明显缺失的硬指标。',
    '5) 全部用中文；技术名词保留英文原文。'
  ].join('\n')

  const userPrompt = [
    `目标岗位：${role || '（未填）'}`,
    `岗位 JD：\n${jd.slice(0, 4000) || '（未填，只按简历本身分析）'}`,
    `候选人简历原文：\n${resume.slice(0, 6000)}`,
    '只输出 JSON。'
  ].join('\n\n')

  let raw = ''
  await streamResponse(currentAPIConfig(services), systemPrompt, userPrompt, 1800, {
    onToken: (token) => {
      raw += token
    }
  })
  const analysis = parseResumeAnalysis(raw)
  writeDiagLog(
    `[resume_analysis] strengths=${analysis.strengths.length} gaps=${analysis.gaps.length} probes=${analysis.probes.length}`
  )
  return { ok: true as const, ...analysis }
}

/** 简历 PDF 字节转纯文本（含大小与扫描件拦截）。 */
export async function extractResumePdfText(payload: { name?: string; data?: Uint8Array }) {
  const name = String(payload?.name ?? 'resume.pdf')
  const data = payload?.data
  if (!data || !(data instanceof Uint8Array) || data.byteLength === 0) {
    throw new Error('没有收到文件内容，请重新选择文件')
  }
  const megabytes = data.byteLength / 1024 / 1024
  if (megabytes > RESUME_PDF_MAX_BYTES / 1024 / 1024) {
    throw new Error(
      `文件过大（${megabytes.toFixed(1)}MB），单份 PDF 上限 ${RESUME_PDF_MAX_BYTES / 1024 / 1024}MB`
    )
  }

  const result = await extractPdfText(data)
  const text = result.text.trim()
  if (text.length < RESUME_MIN_TEXT_CHARS) {
    throw new Error(
      text.length === 0
        ? '这份 PDF 里没有可提取的文字，可能是扫描件或图片版简历。请粘贴文本，或换一份带文字层的 PDF。'
        : `这份 PDF 只抽出 ${text.length} 个字，信息太少（可能是扫描件或排版把文字转成了图片）。请粘贴文本补充。`
    )
  }

  writeDiagLog(
    `[resume_pdf] name=${name} pages=${result.pages} chars=${text.length} truncated=${result.truncated}`
  )
  return {
    ok: true as const,
    text,
    chars: text.length,
    pages: result.pages,
    truncated: result.truncated,
    name
  }
}
