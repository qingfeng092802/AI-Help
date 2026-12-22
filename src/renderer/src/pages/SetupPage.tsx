import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useAppStore } from '../lib/store'
import { selectActiveSession } from '@shared/sessions'
import { buildInterviewContext } from '../lib/context'
import Markdown from '../components/Markdown'
import { mergeHotwordLines } from '@shared/prepPlan'
import {
  evidenceFoundInResume,
  probeToKbEntry,
  RESUME_PDF_MAX_BYTES,
  type ResumeAnalysis,
  type ResumeProbe
} from '@shared/resumeAnalysis'
import type { PresetSummary } from '@shared/presets'

interface KnowledgeRowProps {
  testId: string
  name: string
  desc: string
  countLabel: string
  active: boolean
  onToggle: () => void
  badge?: ReactNode
}

function KnowledgeRow({
  testId,
  name,
  desc,
  countLabel,
  active,
  onToggle,
  badge
}: KnowledgeRowProps): JSX.Element {
  return (
    <button
      type="button"
      data-testid={testId}
      data-active={active}
      onClick={onToggle}
      className={`flex items-center gap-3 rounded-2xl border px-4 py-3 text-left transition-colors ${
        active
          ? 'border-accent/45 bg-accent/10'
          : 'border-app-border/10 bg-app-border/[0.03] hover:bg-app-surface-2'
      }`}
    >
      <span
        className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md border text-[11px] font-bold ${
          active ? 'border-accent bg-accent text-white' : 'border-app-border/25 text-transparent'
        }`}
      >
        ✓
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2">
          <span className="truncate text-sm font-medium">{name}</span>
          {badge}
        </span>
        <span className="block truncate text-xs text-app-muted">
          {desc || '无描述'} · {countLabel}
        </span>
      </span>
    </button>
  )
}

export default function SetupPage(): JSX.Element {
  const draft = useAppStore((state) => state.draft)
  const patchDraft = useAppStore((state) => state.patchDraft)
  const knowledgeBases = useAppStore((state) => state.knowledgeBases)
  const sessions = useAppStore((state) => state.sessions)
  const setOverlayVisible = useAppStore((state) => state.setOverlayVisible)
  const setPage = useAppStore((state) => state.setPage)
  const showToast = useAppStore((state) => state.showToast)
  const reloadSessions = useAppStore((state) => state.reloadSessions)

  /**
   * 进行中的会话直接从 sessions 派生（与提示板共用 `selectActiveSession`）。
   * 不再维护第二份内存状态，否则重启后主窗口会「忘记」自己在面试中（见 BUG-07）。
   */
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
  /**
   * 追问存进知识库的两个状态。
   *
   * `probeKbPick` 是「正在选目标知识库的那条追问的下标」——只有一个知识库时
   * 不展开选择，直接存（多一次点击纯属多余）。`savedProbes` 记下已经存过的追问
   * 下标和目标库名，存完按钮就地变成「已存进「xxx」」，不用整块重新分析。
   */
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


  /** 一键备战：按 JD + 勾选的知识库生成热词与押题 */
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
    const next = mergeHotwordLines(current, prepHotwords.split(String.fromCharCode(10)))
    const updated = await window.api.settings.patch({ hotwords: next })
    useAppStore.getState().applySettings(updated)
    showToast('热词已写入设置')
  }

  /** 一键生成自我介绍：必须勾选内置方法论；简历与 JD 都用准备页当前值 */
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
      showToast(error instanceof Error ? error.message : '生成失败', 'error')
    } finally {
      setGeneratingIntro(false)
    }
  }

  /**
   * 简历 PDF → 文本。
   *
   * 只做抽取，不顺手触发分析：用户可能想先看看抽出来的文字对不对（扫描件、
   * 多栏排版抽出来经常是乱序的），直接送去分析等于把错误喂给模型。
   * 把文本写进原来的 textarea，粘贴文本那条路和后面所有校验都完全不变。
   */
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

  /**
   * 简历分析：只读简历与 JD，结果不写库。
   *
   * 与「一键备战」刻意分开——备战是给答案，这里是找软肋。不自动写知识库，
   * 因为「分析结论」和「用户认可的资料」是两回事，混进去会污染答题引用。
   */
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

  /**
   * 把一条追问存进知识库。
   *
   * 为什么值得存：分析出的追问是「这一次」的结论，存成条目后面试中 ASR 听到
   * 相似问法就能命中——否则用户得自己背下来，进面试就忘了。
   * 标题只用追问本身（截 60 字），因为知识库靠标题/别名做匹配；原句和风险
   * 放进正文，用户点开能看到「这条是怎么来的」。
   * 存之前按标题查重：同一份简历反复分析，追问措辞会变但意思常常一样，
   * 重复条目会把一次命中拆成几条半命中，反而更难检索。
   */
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
      /**
       * 有公司名就走联网检索（覆盖新闻/产品/融资，比首页全面），
       * 只有官网地址时退回抓那一页。两条路都不需要用户自己选。
       */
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

      // 不写入任何内存态：重取 sessions 后，activeSession 会自动派生出这条新会话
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
    /**
     * 结束面试必须走 `session:end`（而不是 update({ endedAt })）：
     * 识别与音频链路的状态都在主进程 / 提示板页面里，只有这条通道会一并停掉它们。
     *
     * 这里**不自己调用 overlay.hide()** —— 提示板收到 `session:ended` 后会先停掉
     * 本地音频采集、清空会话引用，再把自己的窗口收起来。由提示板负责隐藏，
     * 才能保证「音频已停」严格早于「窗口隐藏」（隐藏窗口并不会停止页面里的采集）。
     */
    await window.api.session.end(activeSession.id)
    await reloadSessions()
    showToast('面试已结束，记录已保存到「历史记录」', 'success')
  }

  return (
    <div className="mx-auto max-w-[880px] px-10 py-10">
      <header className="mb-9">
        <h1 className="text-[24px] font-semibold tracking-tight leading-tight">面试准备</h1>
        <p className="mt-1.5 text-[13px] leading-relaxed text-app-muted">
          配置目标岗位、JD 与简历上下文，开启悬浮提词或针对性模拟练习。
        </p>
      </header>

      {/* 目标岗位与 JD / 简历并排双栏 */}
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

        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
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
                    // 选同一个文件第二次不会触发 change，清掉才能重试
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
              className={`flex flex-1 flex-col rounded-[10px] border border-dashed p-0.5 transition-colors duration-150 ${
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
            className="mt-2 text-xs leading-relaxed text-app-muted tabular-nums"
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

      {/* 简历分析结果：只展示，不写库 */}
      {resumeAnalysis && (
        <section className="mb-10" data-testid="setup-resume-analysis">
          <div className="mb-3 flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h2 className="text-[13px] font-semibold tracking-[0.01em] text-app-muted">简历分析</h2>
              {resumeAnalysis.positioning && (
                <p
                  className="mt-1 text-sm leading-relaxed text-app-text"
                  data-testid="resume-analysis-positioning"
                >
                  {resumeAnalysis.positioning}
                </p>
              )}
            </div>
            <button
              type="button"
              className="btn-secondary h-8 shrink-0 px-3 text-xs"
              onClick={() => setResumeAnalysis(null)}
            >
              关闭
            </button>
          </div>

          {resumeAnalysis.probes.length > 0 && (
            <div className="mb-4">
              <h3 className="mb-2 text-[11px] font-medium uppercase tracking-wide text-app-muted">
                会被追问的地方 · {resumeAnalysis.probes.length}
              </h3>
              <ul className="space-y-2">
                {resumeAnalysis.probes.map((probe, index) => (
                  <li
                    key={`resume-probe-${index}`}
                    className="rounded-xl border border-app-border/10 bg-app-border/[0.03] px-3.5 py-2.5"
                  >
                    {probe.anchor && (
                      <p className="mb-1 border-l-2 border-amber-400/60 pl-2 text-[11px] leading-relaxed text-app-muted">
                        简历原句：{probe.anchor}
                      </p>
                    )}
                    <p className="text-sm leading-relaxed">{probe.question}</p>
                    {probe.risk && (
                      <p className="mt-1 text-[11px] leading-relaxed text-amber-500/90">
                        答不好会暴露：{probe.risk}
                      </p>
                    )}
                    <div className="mt-1.5 flex flex-wrap items-center gap-2">
                      {savedProbes[index] ? (
                        <span
                          className="text-[11px] text-emerald-500/85"
                          data-testid={`resume-probe-saved-${index}`}
                        >
                          已存进「{savedProbes[index]}」
                        </span>
                      ) : (
                        <button
                          type="button"
                          data-testid={`resume-probe-save-${index}`}
                          onClick={() => {
                            if (knowledgeBases.length === 0) {
                              showToast('还没有知识库。先去「知识库」页建一个，面试时 AI 才能搜到。')
                              return
                            }
                            if (knowledgeBases.length === 1) {
                              void saveProbeToKb(index, probe, knowledgeBases[0].id)
                              return
                            }
                            setProbeKbPick((prev) => (prev === index ? null : index))
                          }}
                          className="rounded-lg px-2 py-0.5 text-[11px] text-app-muted transition hover:bg-app-border/15 hover:text-app-text"
                        >
                          存进知识库
                        </button>
                      )}
                      {probeKbPick === index && !savedProbes[index] && (
                        <span className="flex flex-wrap items-center gap-1.5">
                          <span className="text-[11px] text-app-muted">存到：</span>
                          {knowledgeBases.map((kb) => (
                            <button
                              key={kb.id}
                              type="button"
                              data-testid={`resume-probe-kb-${index}-${kb.id}`}
                              onClick={() => void saveProbeToKb(index, probe, kb.id)}
                              className="rounded-full border border-app-border/40 px-2 py-0.5 text-[11px] text-app-muted transition hover:border-accent/50 hover:text-app-text"
                            >
                              {kb.name}
                            </button>
                          ))}
                        </span>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {resumeAnalysis.gaps.length > 0 && (
            <div className="mb-4">
              <h3 className="mb-2 text-[11px] font-medium uppercase tracking-wide text-app-muted">
                相对 JD 的缺口 · {resumeAnalysis.gaps.length}
              </h3>
              <ul className="space-y-2">
                {resumeAnalysis.gaps.map((gap, index) => (
                  <li key={`resume-gap-${index}`} className="text-sm leading-relaxed">
                    <p className="font-medium">· {gap.gap}</p>
                    {gap.cover && (
                      <p className="mt-0.5 pl-3 text-[11px] leading-relaxed text-app-muted">
                        被问到时：{gap.cover}
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {resumeAnalysis.strengths.length > 0 && (
            <div>
              <h3 className="mb-2 text-[11px] font-medium uppercase tracking-wide text-app-muted">
                站得住的强项 · {resumeAnalysis.strengths.length}
              </h3>
              <ul className="space-y-2">
                {resumeAnalysis.strengths.map((item, index) => {
                  const verified = evidenceFoundInResume(item.evidence, draft.resume)
                  return (
                    <li key={`resume-strength-${index}`} className="text-sm leading-relaxed">
                      <p className="font-medium">· {item.point}</p>
                      {item.evidence && (
                        <p className="mt-0.5 pl-3 text-[11px] leading-relaxed text-app-muted">
                          {verified ? '简历原句：' : '⚠ 简历里没找到这句原文，别照着背：'}
                          {item.evidence}
                        </p>
                      )}
                    </li>
                  )
                })}
              </ul>
            </div>
          )}
        </section>
      )}

      {/* 自我介绍 */}
      <section className="mb-10">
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
          <p className="mt-2 text-xs text-amber-500">
            内置资料尚未填入内容，请先补充 `resources/presets/01_self_intro.md`。
          </p>
        )}
        {selfIntroPreset?.ready && !selfIntroSelected && (
          <p className="mt-2 text-xs text-amber-500">
            请先在下方「内置资料」中勾选《{selfIntroPreset.name}》。
          </p>
        )}
        {introResult && (
          <div className="mt-3">
            <div className="mb-2 flex items-center justify-between gap-3">
              <span className="text-xs text-app-muted">生成结果 · {introResult.length} 字</span>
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


      {/* 一键备战 */}
      <section className="mb-10">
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
              <span className="text-xs text-app-muted">已加入知识库 {prepAdded} 条（AI 推测）</span>
            </div>
          </div>
        )}
      </section>

      {/* 公司信息 */}
      <section className="mb-10">
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 className="text-[13px] font-semibold tracking-[0.01em] text-app-muted">公司信息</h2>
          <button
            type="button"
            className="btn-secondary h-9 px-3.5 text-xs"
            disabled={researching}
            onClick={generateResearch}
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

        {/**
         * 这一行必须写清「调研是从哪来的」，否则用户会以为 AI 凭空知道这家公司，
         * 拿错误的信息去面试。公司名走联网检索，只填官网走抓页面。
         */}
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
          <div className="mt-4 rounded-2xl border border-app-border/10 bg-app-border/[0.03] p-4">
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

      {/* 知识库选择 */}
      <section className="mb-10">
        <h2 className="mb-2 text-[13px] font-semibold tracking-[0.01em] text-app-muted">为本场面试选择资料</h2>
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
                  badge={preset.ready ? undefined : <span className="pill-warning">待补充</span>}
                />
              ))}
            </div>
          )}
          <p className="mt-2 text-xs leading-relaxed text-app-muted">
            勾选《{tipsPreset?.name ?? '面试避坑指南'}》后，行为面题会自动注入对应避坑段落；
            勾选《{selfIntroPreset?.name ?? '自我介绍方法论'}》后可用上方生成按钮。
          </p>
        </div>

        {/*
          勾选状态要显式可见。
          2026-11-09 真机：用户新建了「自我介绍三分钟」，但面试时只勾了另一个库，
          连续三场都命中旧稿。三个库同名「新资料」，界面上又只有一个勾选框，
          用户根本看不出「我新写的稿子没被勾上」。
        */}
        <div className="mb-2 flex items-center justify-between">
          <div className="text-xs font-medium uppercase tracking-wide text-app-muted">我的知识库</div>
          {knowledgeBases.length > 0 && (
            <div className="flex items-center gap-2 text-xs">
              <span
                className={
                  knowledgeBases.some((kb) => !draft.activeKBIds.includes(kb.id))
                    ? 'text-amber-400'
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

      {/* 主操作 */}
      <div className="mb-8 flex gap-3">
        {activeSession ? (
          <button
            type="button"
            data-testid="setup-end"
            className="btn-danger flex-1"
            onClick={stopInterview}
          >
            结束面试
          </button>
        ) : (
          <button
            type="button"
            data-testid="setup-start"
            className="btn-primary flex-1"
            disabled={starting}
            onClick={startInterview}
          >
            {starting ? '正在启动…' : '开始面试'}
          </button>
        )}
        <button type="button" className="btn-secondary" onClick={() => setPage('knowledge')}>
          知识库
        </button>
      </div>

      {/* 最近记录 */}
      {sessions.length > 0 && (
        <section>
          <h2 className="mb-3 px-1 text-[13px] font-semibold tracking-[0.01em] text-app-muted">
            最近记录
          </h2>
          <div className="flex flex-col gap-2">
            {[...sessions]
              .sort((a, b) => b.startedAt - a.startedAt)
              .slice(0, 3)
              .map((session) => (
                <button
                  key={session.id}
                  type="button"
                  className="card card-hover flex items-center justify-between gap-4 py-3.5 text-left"
                  onClick={() => setPage('history')}
                >
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium">{session.title}</span>
                    <span className="block text-xs text-app-muted">
                      {new Date(session.startedAt).toLocaleString('zh-CN')} ·{' '}
                      {session.turns.length} 个问题
                    </span>
                  </span>
                  <span className={session.kind === 'mock' ? 'pill-info' : 'pill-success'}>
                    {session.kind === 'mock' ? '模拟' : '正式'}
                  </span>
                </button>
              ))}
          </div>
        </section>
      )}
    </div>
  )
}
