import { useEffect, useMemo, useRef, useState } from 'react'
import { mergeHotwordLines } from '@shared/prepPlan'
import type { PresetSummary } from '@shared/presets'
import {
  probeToKbEntry,
  RESUME_PDF_MAX_BYTES,
  type ResumeAnalysis,
  type ResumeProbe
} from '@shared/resumeAnalysis'
import { selectActiveSession } from '@shared/sessions'
import { formatAiErrorMessage } from '@shared/errorMessage'
import Markdown from '../components/Markdown'
import PreFlightCard from '../components/PreFlightCard'
import { buildInterviewContext } from '../lib/context'
import { useAppStore } from '../lib/store'
import { KnowledgeRow } from './setup/KnowledgeRow'
import { PrepChecklist } from './setup/PrepChecklist'
import { ResumeAnalysisCard } from './setup/ResumeAnalysisCard'

export default function SetupPage(): JSX.Element {
  const draft = useAppStore((state) => state.draft)
  const patchDraft = useAppStore((state) => state.patchDraft)
  const settings = useAppStore((state) => state.settings)
  const knowledgeBases = useAppStore((state) => state.knowledgeBases)
  const sessions = useAppStore((state) => state.sessions)
  const setOverlayVisible = useAppStore((state) => state.setOverlayVisible)
  const setPage = useAppStore((state) => state.setPage)
  const showToast = useAppStore((state) => state.showToast)
  const reloadSessions = useAppStore((state) => state.reloadSessions)

  const activeSession = useMemo(() => selectActiveSession(sessions), [sessions])

  const [researching, setResearching] = useState(false)
  const [starting, setStarting] = useState(false)
  const [prepping, setPrepping] = useState(false)
  const [prepHotwords, setPrepHotwords] = useState('')
  const [prepAdded, setPrepAdded] = useState(0)
  const [presets, setPresets] = useState<PresetSummary[]>([])
  const [presetsLoaded, setPresetsLoaded] = useState(false)
  const [generatingIntro, setGeneratingIntro] = useState(false)
  const [introResult, setIntroResult] = useState('')
  const [analyzingResume, setAnalyzingResume] = useState(false)
  const [resumeAnalysis, setResumeAnalysis] = useState<ResumeAnalysis | null>(null)
  const [parsingResume, setParsingResume] = useState(false)
  const [resumeDragOver, setResumeDragOver] = useState(false)
  const [resumePdfInfo, setResumePdfInfo] = useState<{
    name: string
    chars: number
    pages: number
    truncated: boolean
  } | null>(null)
  const resumeFileRef = useRef<HTMLInputElement>(null)
  const [probeKbPick, setProbeKbPick] = useState<number | null>(null)
  const [savedProbes, setSavedProbes] = useState<Record<number, string>>({})

  useEffect(() => {
    let alive = true
    void window.api.presets
      .list()
      .then((list) => {
        if (!alive) return
        setPresets(list as PresetSummary[])
        setPresetsLoaded(true)
      })
      .catch(() => {
        if (!alive) return
        setPresets([])
        setPresetsLoaded(true)
      })
    return () => {
      alive = false
    }
  }, [])

  const selfIntroPreset = presets.find((preset) => preset.kind === 'self-intro')
  const tipsPreset = presets.find((preset) => preset.kind === 'interview-tips')
  const selfIntroSelected = Boolean(
    selfIntroPreset && draft.activeKBIds.includes(selfIntroPreset.id)
  )

  const toggleKB = (id: string): void => {
    const next = draft.activeKBIds.includes(id)
      ? draft.activeKBIds.filter((item) => item !== id)
      : [...draft.activeKBIds, id]
    patchDraft({ activeKBIds: next })
  }

  const generatePrepPlan = async (): Promise<void> => {
    if (!draft.role.trim() && !draft.jd.trim()) {
      showToast('请先填写目标岗位或 JD', 'error')
      return
    }
    setPrepping(true)
    try {
      const result = await window.api.ai.prepPlan({
        role: draft.role,
        jd: draft.jd,
        company: draft.companyName,
        kbIds: draft.activeKBIds
      })
      setPrepHotwords(result.hotwords.join('\n'))
      setPrepAdded(result.added)
      await useAppStore.getState().reloadKnowledgeBases()
      showToast(`已生成 ${result.hotwords.length} 个热词、${result.added} 条押题`)
    } catch (error) {
      showToast(error instanceof Error ? error.message : '生成失败', 'error')
    } finally {
      setPrepping(false)
    }
  }

  const applyPrepHotwords = async (): Promise<void> => {
    const current = useAppStore.getState().settings?.hotwords ?? ''
    const next = mergeHotwordLines(current, prepHotwords.split('\n'))
    const updated = await window.api.settings.patch({ hotwords: next })
    useAppStore.getState().applySettings(updated)
    showToast('热词已写入设置')
  }

  const generateIntro = async (): Promise<void> => {
    if (!selfIntroPreset) {
      showToast('未找到内置资料 01_self_intro.md', 'error')
      return
    }
    if (!selfIntroPreset.ready) {
      showToast('内置资料《自我介绍方法论》尚未填入内容', 'error')
      return
    }
    if (!selfIntroSelected) {
      showToast('请先勾选内置资料《自我介绍方法论》', 'error')
      return
    }
    if (!draft.jd.trim()) {
      showToast('请先填写岗位 JD', 'error')
      return
    }
    if (!draft.resume.trim()) {
      showToast('请先填写候选人简历', 'error')
      return
    }
    setGeneratingIntro(true)
    try {
      const result = (await window.api.ai.generateIntro({
        jd: draft.jd,
        resume: draft.resume,
        activeKBIds: draft.activeKBIds
      })) as { text: string; chars?: number }
      setIntroResult(result.text)
      const chars = typeof result.chars === 'number' ? result.chars : result.text.length
      showToast(`已生成 ${chars} 字`, 'success')
    } catch (error) {
      showToast(formatAiErrorMessage(error, '生成失败，请检查模型配置或网络后重试'), 'error')
    } finally {
      setGeneratingIntro(false)
    }
  }

  const applyResumePdf = async (file: File): Promise<void> => {
    const looksPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name)
    if (!looksPdf) {
      showToast('只支持 PDF 文件；其他格式请把正文粘贴到下面的输入框', 'error')
      return
    }
    if (file.size > RESUME_PDF_MAX_BYTES) {
      showToast(
        `文件过大（${(file.size / 1024 / 1024).toFixed(1)}MB），单份 PDF 上限 ${
          RESUME_PDF_MAX_BYTES / 1024 / 1024
        }MB`,
        'error'
      )
      return
    }
    setParsingResume(true)
    try {
      const data = new Uint8Array(await file.arrayBuffer())
      const result = (await window.api.ai.extractResumePdf({
        name: file.name,
        data
      })) as { text: string; chars: number; pages: number; truncated: boolean; name: string }
      patchDraft({ resume: result.text })
      setResumePdfInfo({
        name: result.name,
        chars: result.chars,
        pages: result.pages,
        truncated: result.truncated
      })
      showToast(`已抽取 ${result.chars} 字，可直接编辑后再分析`, 'success')
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'PDF 解析失败', 'error')
    } finally {
      setParsingResume(false)
    }
  }

  const analyzeResume = async (): Promise<void> => {
    if (!draft.resume.trim()) {
      showToast('请先填写候选人简历', 'error')
      return
    }
    setAnalyzingResume(true)
    try {
      const result = (await window.api.ai.analyzeResume({
        resume: draft.resume,
        jd: draft.jd,
        role: draft.role
      })) as ResumeAnalysis
      setResumeAnalysis({
        positioning: result.positioning,
        strengths: result.strengths ?? [],
        gaps: result.gaps ?? [],
        probes: result.probes ?? []
      })
      showToast('简历分析完成，结论在下方')
    } catch (error) {
      showToast(error instanceof Error ? error.message : '简历分析失败', 'error')
    } finally {
      setAnalyzingResume(false)
    }
  }

  const saveProbeToKb = async (
    index: number,
    probe: ResumeProbe,
    kbId: string
  ): Promise<void> => {
    const kb = knowledgeBases.find((item) => item.id === kbId)
    if (!kb) {
      showToast('没找到这个知识库，请刷新后重试', 'error')
      return
    }
    const { title, content } = probeToKbEntry(probe)
    if (!title) {
      showToast('这条追问没有文字，存不了', 'error')
      return
    }
    if (kb.entries.some((entry) => entry.title.trim() === title)) {
      setProbeKbPick(null)
      setSavedProbes((prev) => ({ ...prev, [index]: kb.name }))
      showToast(`「${kb.name}」里已经有这条追问了`)
      return
    }
    try {
      await window.api.kb.addEntry(kbId, { title, content, source: '简历分析' })
      await useAppStore.getState().reloadKnowledgeBases()
      setProbeKbPick(null)
      setSavedProbes((prev) => ({ ...prev, [index]: kb.name }))
      showToast(`已存进「${kb.name}」，面试时能搜到`, 'success')
    } catch (error) {
      showToast(error instanceof Error ? error.message : '存进知识库失败', 'error')
    }
  }

  const copyIntro = async (): Promise<void> => {
    const text = introResult.trim()
    if (!text) return
    try {
      await navigator.clipboard.writeText(text)
      showToast('自我介绍已复制', 'success')
    } catch {
      showToast('复制失败，请手动选择文本', 'error')
    }
  }

  const generateResearch = async (): Promise<void> => {
    const companyName = draft.companyName.trim()
    const url = draft.companyUrl.trim()
    if (!companyName && !url) {
      showToast('请先填写公司名称或官网地址', 'error')
      return
    }
    setResearching(true)
    try {
      const result = (await window.api.ai.researchCompany(
        companyName ? { companyName } : { url }
      )) as {
        title: string
        summary: string
      }
      patchDraft({ research: result.summary })
      showToast(
        companyName ? '已联网检索并生成，请人工核对' : '已按官网内容生成，请人工核对',
        'success'
      )
    } catch (error) {
      showToast(error instanceof Error ? error.message : '公司调研失败', 'error')
    } finally {
      setResearching(false)
    }
  }

  const startInterview = async (): Promise<void> => {
    if (!draft.role.trim()) {
      showToast('请先填写目标岗位', 'error')
      return
    }
    setStarting(true)
    try {
      await window.api.session.create({
        title: `${draft.role.trim()} · ${new Date().toLocaleString('zh-CN', {
          month: '2-digit',
          day: '2-digit',
          hour: '2-digit',
          minute: '2-digit'
        })}`,
        role: draft.role.trim(),
        context: buildInterviewContext(draft),
        activeKBIds: draft.activeKBIds,
        kind: 'formal'
      })
      await reloadSessions()
      await window.api.overlay.show()
      setOverlayVisible(true)
      showToast('面试已开始，提示板已显示在屏幕顶部', 'success')
    } catch (error) {
      showToast(error instanceof Error ? error.message : '无法开始面试', 'error')
    } finally {
      setStarting(false)
    }
  }

  const stopInterview = async (): Promise<void> => {
    if (!activeSession) return
    await window.api.session.end(activeSession.id)
    await reloadSessions()
    showToast('面试已结束，记录已保存到「历史记录」', 'success')
  }

  return (
    <div className="relative flex min-h-full flex-col">
      <div className="mx-auto w-full max-w-[1140px] flex-1 px-8 pb-24 pt-8">
        <header className="mb-6">
          <h1 className="text-[24px] font-semibold leading-tight tracking-tight">面试准备</h1>
          <p className="mt-1.5 text-[13px] leading-relaxed text-app-muted">
            配置目标岗位、JD 与简历上下文，开启悬浮提词或针对性模拟练习。
          </p>
        </header>

        <div className="mb-6">
          <PreFlightCard />
        </div>

        {/* 62/38 双栏工作台 */}
        <div className="grid grid-cols-1 gap-8 lg:grid-cols-[minmax(0,1.62fr)_minmax(260px,1fr)]">
          <div className="min-w-0">
            <section className="mb-8 border-t border-app-border/[0.07] pt-6">
              <div className="mb-5">
                <label className="label">目标岗位</label>
                <input
                  className="input"
                  data-testid="setup-role"
                  placeholder="例如：高级前端工程师 / AI 应用开发"
                  value={draft.role}
                  onChange={(event) => patchDraft({ role: event.target.value })}
                />
              </div>

              <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
                <div className="flex flex-col">
                  <div className="mb-2 flex h-8 items-center">
                    <label className="label mb-0">岗位描述 (JD)</label>
                  </div>
                  <textarea
                    className="input min-h-[180px] flex-1"
                    data-testid="setup-jd"
                    placeholder="粘贴岗位职责与要求，AI 会据此调整回答侧重点"
                    value={draft.jd}
                    onChange={(event) => patchDraft({ jd: event.target.value })}
                  />
                </div>

                <div className="flex flex-col">
                  <div className="mb-2 flex h-8 items-center justify-between gap-2">
                    <label className="label mb-0">候选人简历</label>
                    <div className="flex items-center gap-1.5">
                      <input
                        ref={resumeFileRef}
                        type="file"
                        accept="application/pdf,.pdf"
                        className="hidden"
                        data-testid="setup-resume-file"
                        onChange={(event) => {
                          const file = event.target.files?.[0]
                          event.target.value = ''
                          if (file) void applyResumePdf(file)
                        }}
                      />
                      <button
                        type="button"
                        className="btn-secondary h-7 px-2.5 text-xs"
                        data-testid="setup-upload-resume-pdf"
                        disabled={parsingResume}
                        onClick={() => resumeFileRef.current?.click()}
                      >
                        {parsingResume ? '正在读取…' : '上传 PDF'}
                      </button>
                      <button
                        type="button"
                        className="btn-secondary h-7 px-2.5 text-xs"
                        data-testid="setup-analyze-resume"
                        disabled={analyzingResume}
                        onClick={() => void analyzeResume()}
                      >
                        {analyzingResume ? '正在分析…' : '分析简历'}
                      </button>
                    </div>
                  </div>
                  <div
                    data-testid="setup-resume-dropzone"
                    onDragOver={(event) => {
                      event.preventDefault()
                      if (!parsingResume) setResumeDragOver(true)
                    }}
                    onDragLeave={() => setResumeDragOver(false)}
                    onDrop={(event) => {
                      event.preventDefault()
                      setResumeDragOver(false)
                      const file = event.dataTransfer.files?.[0]
                      if (file) void applyResumePdf(file)
                    }}
                    className={`flex flex-1 flex-col rounded-xl border border-dashed p-0.5 ${
                      resumeDragOver ? 'border-accent/60 bg-accent/[0.06]' : 'border-transparent'
                    }`}
                  >
                    <textarea
                      className="input min-h-[180px] flex-1"
                      data-testid="setup-resume"
                      placeholder="粘贴简历要点，或拖入 PDF 简历自动抽取文字"
                      value={draft.resume}
                      onChange={(event) => patchDraft({ resume: event.target.value })}
                    />
                  </div>
                </div>
              </div>

              {resumePdfInfo && (
                <p
                  className="mt-2 text-xs leading-relaxed tabular-nums text-app-muted"
                  data-testid="setup-resume-pdf-info"
                >
                  已从 {resumePdfInfo.name} 抽取 {resumePdfInfo.chars} 字
                  {resumePdfInfo.pages > 1 ? `（共 ${resumePdfInfo.pages} 页）` : ''}
                  {resumePdfInfo.truncated ? '，超出页数上限只取了前 40 页' : ''}
                  ，可直接编辑。
                </p>
              )}
              <p className="mt-2 text-xs leading-relaxed text-app-muted">
                简历分析只读取当前简历与 JD，不会自动写入知识库；需要保留的追问可逐条点击「存进知识库」。
              </p>
            </section>

            {resumeAnalysis && (
              <ResumeAnalysisCard
                analysis={resumeAnalysis}
                resumeText={draft.resume}
                knowledgeBases={knowledgeBases}
                savedProbes={savedProbes}
                probeKbPick={probeKbPick}
                setProbeKbPick={setProbeKbPick}
                onSaveProbe={saveProbeToKb}
                onClose={() => setResumeAnalysis(null)}
                onNoKb={() =>
                  showToast('还没有知识库。先去「知识库」页建一个，面试时 AI 才能搜到。')
                }
              />
            )}

            <section className="mb-8 border-t border-app-border/[0.07] pt-6">
              <div className="mb-2 flex items-center justify-between gap-3">
                <h2 className="text-[13px] font-semibold tracking-[0.01em] text-app-muted">自我介绍</h2>
                <button
                  type="button"
                  className="btn-secondary h-9 px-3.5 text-xs"
                  data-testid="setup-generate-intro"
                  disabled={generatingIntro}
                  onClick={() => void generateIntro()}
                >
                  {generatingIntro ? '正在生成…' : '一键生成自我介绍'}
                </button>
              </div>
              <p className="text-xs leading-relaxed text-app-muted">
                结合简历、岗位 JD 与勾选的内置资料《自我介绍方法论》，生成约 250 字；只使用简历里的事实。
              </p>
              {!presetsLoaded ? null : !selfIntroPreset ? (
                <p className="mt-2 text-xs text-app-muted">
                  未找到内置资料 `01_self_intro.md`，请检查 `resources/presets/`。
                </p>
              ) : null}
              {selfIntroPreset && !selfIntroPreset.ready && (
                <p className="mt-2 text-xs text-status-warning">
                  内置资料尚未填入内容，请先补充 `resources/presets/01_self_intro.md`。
                </p>
              )}
              {selfIntroPreset?.ready && !selfIntroSelected && (
                <p className="mt-2 text-xs text-status-warning">
                  请先在下方「内置资料」中勾选《{selfIntroPreset.name}》。
                </p>
              )}
              {introResult && (
                <div className="mt-3">
                  <div className="mb-2 flex items-center justify-between gap-3">
                    <span className="text-xs tabular-nums text-app-muted">
                      生成结果 · {introResult.length} 字
                    </span>
                    <button
                      type="button"
                      className="btn-secondary h-8 px-3 text-xs"
                      onClick={() => void copyIntro()}
                    >
                      复制
                    </button>
                  </div>
                  <textarea
                    className="input min-h-[180px]"
                    data-testid="setup-intro-result"
                    value={introResult}
                    onChange={(event) => setIntroResult(event.target.value)}
                  />
                </div>
              )}
            </section>

            <section className="mb-8 border-t border-app-border/[0.07] pt-6">
              <div className="mb-2 flex items-center justify-between gap-3">
                <h2 className="text-[13px] font-semibold tracking-[0.01em] text-app-muted">一键备战</h2>
                <button
                  type="button"
                  className="btn-secondary h-9 px-3.5 text-xs"
                  data-testid="setup-prep-plan"
                  disabled={prepping}
                  onClick={() => void generatePrepPlan()}
                >
                  {prepping ? '正在生成…' : '一键生成本场配置'}
                </button>
              </div>
              <p className="text-xs leading-relaxed text-app-muted">
                扫描 JD 与勾选的知识库，生成约 30 个热词和一份押题。押题写入「本场押题（AI 推测）」知识库，
                内容标注为 AI 推测，不覆盖已有资料。
              </p>
              {prepHotwords && (
                <div className="mt-3">
                  <label className="label">热词（可编辑后写入设置）</label>
                  <textarea
                    className="input min-h-[120px] font-normal"
                    data-testid="setup-prep-hotwords"
                    value={prepHotwords}
                    onChange={(event) => setPrepHotwords(event.target.value)}
                  />
                  <div className="mt-2 flex items-center gap-3">
                    <button
                      type="button"
                      className="btn-primary h-9 px-3.5 text-xs"
                      data-testid="setup-prep-apply"
                      onClick={() => void applyPrepHotwords()}
                    >
                      写入热词表
                    </button>
                    <span className="text-xs text-app-muted">
                      已加入知识库 {prepAdded} 条（AI 推测）
                    </span>
                  </div>
                </div>
              )}
            </section>

            <section className="mb-8 border-t border-app-border/[0.07] pt-6">
              <div className="mb-4 flex items-center justify-between gap-3">
                <h2 className="text-[13px] font-semibold tracking-[0.01em] text-app-muted">公司信息</h2>
                <button
                  type="button"
                  className="btn-secondary h-9 px-3.5 text-xs"
                  disabled={researching}
                  onClick={() => void generateResearch()}
                >
                  {researching ? '正在调研…' : '生成公司调研'}
                </button>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="label">公司名称</label>
                  <input
                    className="input"
                    data-testid="setup-company-name"
                    placeholder="例如：字节跳动"
                    value={draft.companyName}
                    onChange={(event) => patchDraft({ companyName: event.target.value })}
                  />
                </div>
                <div>
                  <label className="label">公司官网</label>
                  <input
                    className="input"
                    data-testid="setup-company-url"
                    placeholder="https://example.com（可选）"
                    value={draft.companyUrl}
                    onChange={(event) => patchDraft({ companyUrl: event.target.value })}
                  />
                </div>
              </div>

              <p className="mt-2 text-xs text-app-muted">
                {draft.companyName.trim()
                  ? '「生成公司调研」会联网检索这家公司的公开资料（业务、产品、近期动态），约 3–5 秒。'
                  : draft.companyUrl.trim()
                    ? '「生成公司调研」会抓取你填的官网页面来总结。填了公司名称会改为联网检索，信息更全。'
                    : '填公司名称可联网检索公开资料；只填官网地址则抓取该页面。'}
              </p>

              <div className="mt-4">
                <label className="label">公司备注</label>
                <textarea
                  className="input min-h-[80px]"
                  placeholder="你了解到的公司业务、团队、技术栈等信息"
                  value={draft.companyNotes}
                  onChange={(event) => patchDraft({ companyNotes: event.target.value })}
                />
              </div>

              {draft.research && (
                <div className="mt-4 rounded-xl border border-app-border/10 bg-app-border/[0.03] p-4">
                  <div className="mb-2 text-xs font-medium uppercase tracking-wide text-app-muted">
                    调研摘要
                  </div>
                  <Markdown
                    onLinkBlocked={(url) => showToast(`已拦截非 http(s) 链接：${url}`, 'error')}
                  >
                    {draft.research}
                  </Markdown>
                </div>
              )}
            </section>

            <section className="mb-6 border-t border-app-border/[0.07] pt-6">
              <h2 className="mb-2 text-[13px] font-semibold tracking-[0.01em] text-app-muted">
                为本场面试选择资料
              </h2>
              <p className="mb-4 text-xs text-app-muted">
                我的知识库会作为上下文发送给模型；内置资料按用途单独注入（见下方说明）。
              </p>

              <div className="mb-5">
                <div className="mb-2 flex items-center gap-2">
                  <span className="text-xs font-medium uppercase tracking-wide text-app-muted">
                    内置资料
                  </span>
                  <span className="pill-info">系统预置</span>
                </div>
                {!presetsLoaded ? null : presets.length === 0 ? (
                  <p className="text-xs text-app-muted">
                    未找到内置资料，请检查 `resources/presets/`。
                  </p>
                ) : (
                  <div className="flex flex-col gap-2">
                    {presets.map((preset) => (
                      <KnowledgeRow
                        key={preset.id}
                        testId={`setup-preset-${preset.kind}`}
                        name={preset.name}
                        desc={preset.desc || '系统内置资料'}
                        countLabel={`${preset.entryCount} 个章节`}
                        active={draft.activeKBIds.includes(preset.id)}
                        onToggle={() => toggleKB(preset.id)}
                        badge={
                          preset.ready ? undefined : <span className="pill-warning">待补充</span>
                        }
                      />
                    ))}
                  </div>
                )}
                <p className="mt-2 text-xs leading-relaxed text-app-muted">
                  勾选《{tipsPreset?.name ?? '面试避坑指南'}》后，行为面题会自动注入对应避坑段落；
                  勾选《{selfIntroPreset?.name ?? '自我介绍方法论'}》后可用上方生成按钮。
                </p>
              </div>

              <div className="mb-2 flex items-center justify-between">
                <div className="text-xs font-medium uppercase tracking-wide text-app-muted">
                  我的知识库
                </div>
                {knowledgeBases.length > 0 && (
                  <div className="flex items-center gap-2 text-xs">
                    <span
                      className={
                        knowledgeBases.some((kb) => !draft.activeKBIds.includes(kb.id))
                          ? 'text-status-warning'
                          : 'text-app-muted'
                      }
                    >
                      已勾选 {knowledgeBases.filter((kb) => draft.activeKBIds.includes(kb.id)).length} /{' '}
                      {knowledgeBases.length}
                    </span>
                    {knowledgeBases.some((kb) => !draft.activeKBIds.includes(kb.id)) && (
                      <button
                        type="button"
                        className="text-accent hover:underline"
                        onClick={() =>
                          patchDraft({
                            activeKBIds: [
                              ...new Set([...draft.activeKBIds, ...knowledgeBases.map((kb) => kb.id)])
                            ]
                          })
                        }
                      >
                        全选
                      </button>
                    )}
                  </div>
                )}
              </div>
              {knowledgeBases.length === 0 ? (
                <button
                  type="button"
                  className="btn-secondary w-full"
                  onClick={() => setPage('knowledge')}
                >
                  还没有知识库，去创建
                </button>
              ) : (
                <div className="flex flex-col gap-2">
                  {knowledgeBases.map((kb) => (
                    <KnowledgeRow
                      key={kb.id}
                      testId={`setup-kb-${kb.id}`}
                      name={kb.name}
                      desc={kb.desc || '无描述'}
                      countLabel={`${kb.entries.length} 条`}
                      active={draft.activeKBIds.includes(kb.id)}
                      onToggle={() => toggleKB(kb.id)}
                    />
                  ))}
                </div>
              )}
            </section>
          </div>

          <PrepChecklist
            role={draft.role}
            jdChars={draft.jd.trim().length}
            resumeChars={draft.resume.trim().length}
            knowledgeBases={knowledgeBases}
            activeKBIds={draft.activeKBIds}
            hotwordsRaw={settings?.hotwords ?? ''}
            selfIntroReady={Boolean(selfIntroPreset?.ready)}
            selfIntroSelected={selfIntroSelected}
            hasIntroResult={Boolean(introResult.trim())}
            sessions={sessions}
            onOpenSettings={() => setPage('settings')}
            onOpenKnowledge={() => setPage('knowledge')}
            onOpenHistory={() => setPage('history')}
          />
        </div>
      </div>

      {/* 吸底主操作栏 */}
      <div className="glass-chrome sticky bottom-0 z-10 border-t border-app-border/[0.08] px-8 py-3.5">
        <div className="mx-auto flex max-w-[1140px] items-center justify-between gap-4">
          <div className="min-w-0 truncate text-xs text-app-muted">
            {activeSession
              ? `正式面试进行中：${activeSession.title}`
              : draft.role.trim()
                ? `即将开始：${draft.role.trim()} · 已选 ${
                    knowledgeBases.filter((kb) => draft.activeKBIds.includes(kb.id)).length
                  } 个知识库`
                : '填写目标岗位后即可开启正式面试'}
          </div>
          <div className="flex shrink-0 items-center gap-2.5">
            <button type="button" className="btn-secondary h-9 px-4 text-xs" onClick={() => setPage('knowledge')}>
              知识库
            </button>
            {activeSession ? (
              <button
                type="button"
                data-testid="setup-end"
                className="btn-danger h-9 min-w-[132px] px-5 text-xs"
                onClick={() => void stopInterview()}
              >
                结束面试
              </button>
            ) : (
              <button
                type="button"
                data-testid="setup-start"
                className="btn-primary h-9 min-w-[132px] px-5 text-xs"
                disabled={starting}
                onClick={() => void startInterview()}
              >
                {starting ? '正在启动…' : '开始面试'}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
