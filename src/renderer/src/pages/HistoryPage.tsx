import { useEffect, useMemo, useState } from 'react'
import { useAppStore } from '../lib/store'
import Markdown from '../components/Markdown'
import MockOverview from '../components/MockOverview'
import { DimensionBars, ScoreBadge } from '../components/ScoreViews'
import { EXPORT_FORMATS, type ExportFormat } from '@shared/export'
import type { ConversationTurn } from '@shared/types'

/**
 * 截图懒加载（BUG-02）。
 * 截图已外置为独立文件、JSON 里只存相对路径，历史页要看图时才经 IPC 把那一张
 * 读成 data: URL —— 面试现场完全不碰 base64，数据文件也不再膨胀。
 * 旧数据里是内联 base64，主进程会原样返回，行为一致。
 */
function ShotImage({
  turnId,
  onPreview
}: {
  turnId: string
  onPreview: (src: string) => void
}): JSX.Element {
  const [src, setSrc] = useState<string | null>(null)
  const [missing, setMissing] = useState(false)

  useEffect(() => {
    let alive = true
    void window.api.session.getScreenshot(turnId).then((dataUrl) => {
      if (!alive) return
      if (dataUrl) setSrc(dataUrl)
      // 拿不到数据 = 文件被删/被外部清理；降级提示，别让骨架屏一直闪
      else setMissing(true)
    })
    return () => {
      alive = false
    }
  }, [turnId])

  if (missing) {
    return (
      <div className="mb-3 flex h-[64px] items-center justify-center rounded-xl border border-dashed border-app-border/20 text-[11px] text-app-muted">
        图片已丢失（文件不在了）
      </div>
    )
  }

  if (!src) {
    return <div className="mb-3 h-[120px] rounded-xl border border-app-border/10 bg-app-border/10" />
  }

  return (
    <div className="mb-3">
      <img
        src={src}
        alt="截图"
        className="max-h-[220px] cursor-pointer rounded-xl border border-app-border/10"
        onClick={() => onPreview(src)}
      />
    </div>
  )
}

export default function HistoryPage(): JSX.Element {
  const sessions = useAppStore((state) => state.sessions)
  const reloadSessions = useAppStore((state) => state.reloadSessions)
  const showToast = useAppStore((state) => state.showToast)

  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [turnFilter, setTurnFilter] = useState<'all' | 'matched' | 'unmatched' | 'low'>('all')
  const [previewImage, setPreviewImage] = useState<string | null>(null)
  const [exportOpen, setExportOpen] = useState(false)
  const [exporting, setExporting] = useState(false)
  const knowledgeBases = useAppStore((state) => state.knowledgeBases)
  const reloadKnowledgeBases = useAppStore((state) => state.reloadKnowledgeBases)
  const [reviewOpen, setReviewOpen] = useState(false)
  const [importTurn, setImportTurn] = useState<ConversationTurn | null>(null)
  const [importKbId, setImportKbId] = useState('')
  const [importTitle, setImportTitle] = useState('')
  const [importContent, setImportContent] = useState('')
  const [importing, setImporting] = useState(false)

  const openImport = (turn: ConversationTurn): void => {
    setImportTurn(turn)
    setImportTitle((turn.question || '未命名问题').slice(0, 80))
    setImportContent(turn.answer)
    setImportKbId(
      (selected?.activeKBIds ?? [])[0] ?? knowledgeBases[0]?.id ?? ''
    )
  }

  const confirmImport = async (): Promise<void> => {
    if (!importTurn || !selected || !importKbId || importing) return
    setImporting(true)
    try {
      await window.api.kb.addEntry(importKbId, {
        title: importTitle.trim() || '未命名问题',
        content: importContent,
        source: 'review'
      })
      await window.api.session.updateTurn(selected.id, importTurn.id, { kbImported: true })
      await reloadSessions()
      await reloadKnowledgeBases()
      showToast('已写入知识库', 'success')
      setImportTurn(null)
    } catch (error) {
      showToast(error instanceof Error ? error.message : '入库失败', 'error')
    } finally {
      setImporting(false)
    }
  }

  const filtered = useMemo(() => {
    const keyword = search.trim().toLowerCase()
    const sorted = [...sessions].sort((a, b) => b.startedAt - a.startedAt)
    if (!keyword) return sorted
    return sorted.filter(
      (session) =>
        session.title.toLowerCase().includes(keyword) ||
        session.role.toLowerCase().includes(keyword) ||
        session.turns.some(
          (turn) =>
            turn.question.toLowerCase().includes(keyword) ||
            turn.answer.toLowerCase().includes(keyword)
        )
    )
  }, [sessions, search])

  const selected = useMemo(
    () => sessions.find((session) => session.id === selectedId) ?? filtered[0] ?? null,
    [sessions, selectedId, filtered]
  )

  const filteredTurns = useMemo(() => {
    if (!selected) return []
    const sorted = [...selected.turns].sort((a, b) => a.createdAt - b.createdAt)
    if (turnFilter === 'matched') return sorted.filter((turn) => Boolean(turn.kbMatched))
    if (turnFilter === 'unmatched') return sorted.filter((turn) => !turn.kbMatched)
    if (turnFilter === 'low') return sorted.filter((turn) => turn.score > 0 && turn.score < 60)
    return sorted
  }, [selected, turnFilter])

  const removeSession = async (id: string): Promise<void> => {
    if (!window.confirm('确定删除这条面试记录？')) return
    await window.api.session.remove(id)
    setSelectedId(null)
    await reloadSessions()
    showToast('记录已删除', 'success')
  }

  /**
   * 导出。路径由主进程弹保存对话框选，这里只管格式。
   * 截图会跟着复制到同名 `.assets/` 目录，所以提示里把张数也报出来——
   * 否则用户会以为图片丢了。
   */
  const exportSession = async (format: ExportFormat): Promise<void> => {
    if (!selected || exporting) return
    setExportOpen(false)
    setExporting(true)
    try {
      const result = await window.api.session.exportRecord(selected.id, format)
      if (result.canceled) return
      if (!result.ok) {
        showToast(result.error || '导出失败', 'error')
        return
      }
      const name = result.path ? result.path.split(/[\\/]/).pop() : '文件'
      showToast(
        result.shots ? `已导出「${name}」，含 ${result.shots} 张截图` : `已导出「${name}」`,
        'success'
      )
    } finally {
      setExporting(false)
    }
  }

  if (sessions.length === 0) {
    return (
      <div className="flex h-full items-center justify-center text-sm text-app-muted">
        还没有面试记录
      </div>
    )
  }

  return (
    <div className="grid h-full grid-cols-[296px_minmax(0,1fr)]">
      {/* 会话列表 */}
      <div className="flex min-h-0 flex-col border-r border-app-border/[0.07] bg-app-surface/40 p-4">
        <div className="mb-3">
          <input
            className="input h-9 min-h-0 py-1.5 text-xs"
            placeholder="搜索记录…"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </div>

        <div className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto">
          {filtered.map((session) => (
            <button
              key={session.id}
              type="button"
              onClick={() => setSelectedId(session.id)}
              className={`rounded-lg px-3 py-2.5 text-left ${
                session.id === selected?.id
                  ? 'bg-app-surface-2 text-app-text'
                  : 'text-app-muted hover:bg-app-surface-2/50 hover:text-app-text'
              }`}
            >
              <span className="flex items-center gap-2">
                <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-app-text">
                  {session.title}
                </span>
                <span className="shrink-0 text-[11px] font-medium text-app-muted">
                  {session.kind === 'mock' ? '模拟' : '正式'}
                </span>
              </span>
              <span className="mt-1 block truncate text-xs tabular-nums text-app-muted">
                {session.role || '未填写岗位'}，{session.turns.length} 题
              </span>
              <span className="mt-0.5 block text-[11px] tabular-nums text-app-muted/70">
                {new Date(session.startedAt).toLocaleString('zh-CN')}
              </span>
            </button>
          ))}
          {filtered.length === 0 && (
            <div className="px-2 py-6 text-center text-xs text-app-muted">没有匹配的记录</div>
          )}
        </div>
      </div>

      {/* 对话详情 */}
      <div className="flex min-h-0 flex-col">
        {selected ? (
          <>
            <div className="flex items-center gap-3 border-b border-app-border/[0.06] px-6 py-4">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="truncate text-base font-semibold">{selected.title}</span>
                  {selected.kind === 'mock' && selected.overallScore > 0 && (
                    <span className={selected.overallScore > 0 ? 'pill-info' : 'pill-muted'}>
                      {selected.overallScore} 分
                    </span>
                  )}
                </div>
                <div className="mt-0.5 text-xs text-app-muted">
                  {selected.role || '未填写岗位'} · {new Date(selected.startedAt).toLocaleString('zh-CN')}
                  {selected.endedAt ? ` — ${new Date(selected.endedAt).toLocaleTimeString('zh-CN')}` : ''}
                </div>
              </div>
              <div className="relative">
                <button
                  type="button"
                  className="btn-secondary h-9 px-3.5 text-xs"
                  disabled={exporting}
                  onClick={() => setExportOpen((open) => !open)}
                  title="导出这一场面试的完整问答"
                >
                  {exporting ? '导出中…' : '导出'}
                  <svg
                    width="10"
                    height="10"
                    viewBox="0 0 12 12"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                    className={`transition-transform ${exportOpen ? 'rotate-180' : ''}`}
                  >
                    <path d="m2.5 4.5 3.5 3.5 3.5-3.5" />
                  </svg>
                </button>

                {exportOpen && (
                  <>
                    {/* 点空白处收起。用一层透明遮罩比给 document 挂监听更省事，也不会漏解绑 */}
                    <div className="fixed inset-0 z-10" onClick={() => setExportOpen(false)} />
                    <div className="absolute right-0 z-20 mt-1.5 w-52 overflow-hidden rounded-xl border border-app-border/15 bg-app-surface shadow-xl">
                      {EXPORT_FORMATS.map((format) => (
                        <button
                          key={format.id}
                          type="button"
                          className="flex w-full flex-col items-start gap-0.5 px-3.5 py-2.5 text-left transition-colors hover:bg-app-surface-2"
                          onClick={() => void exportSession(format.id)}
                        >
                          <span className="flex w-full items-center gap-2 text-xs font-medium text-app-text">
                            {format.label}
                            <span className="ml-auto text-[10px] text-app-muted/70">
                              {format.ext}
                            </span>
                          </span>
                          <span className="text-[10px] leading-relaxed text-app-muted">
                            {format.hint}
                          </span>
                        </button>
                      ))}
                    </div>
                  </>
                )}
              </div>

              <button
                type="button"
                className="btn-secondary h-9 px-3.5 text-xs"
                data-testid="history-review"
                onClick={() => setReviewOpen((open) => !open)}
              >
                {reviewOpen ? '收起复盘报告' : '生成复盘报告'}
              </button>

              <button
                type="button"
                className="btn-danger h-9 px-3.5 text-xs"
                onClick={() => void removeSession(selected.id)}
              >
                删除
              </button>
            </div>

            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-6">
              {reviewOpen && (
                <div className="card p-4" data-testid="history-review-panel">
                  <div className="mb-2 flex items-center justify-between">
                    <div className="text-sm font-semibold">复盘报告</div>
                    <span className="text-xs text-app-muted">共 {selected.turns.length} 题</span>
                  </div>
                  <ul className="flex flex-col gap-3">
                    {[...selected.turns]
                      .sort((a, b) => a.createdAt - b.createdAt)
                      .map((turn, index) => (
                        <li
                          key={turn.id}
                          className="rounded-xl border border-app-border/10 p-3"
                        >
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="pill-muted">第 {index + 1} 题</span>
                            <span className={turn.kbMatched ? 'pill-success' : 'pill-warning'}>
                              {turn.kbMatched ? '已命中知识库' : '未命中知识库'}
                            </span>
                            {!turn.kbMatched &&
                              (turn.kbImported ? (
                                <span className="pill-info">已入库</span>
                              ) : (
                                <button
                                  type="button"
                                  className="ml-auto text-xs font-medium text-accent"
                                  data-testid={`review-import-${turn.id}`}
                                  onClick={() => openImport(turn)}
                                >
                                  一键入库
                                </button>
                              ))}
                          </div>
                          <div className="mt-2 text-sm font-medium leading-relaxed">
                            {turn.question}
                          </div>
                          <div className="mt-1 whitespace-pre-wrap text-sm leading-relaxed text-app-text/85">
                            {turn.answer}
                          </div>
                        </li>
                      ))}
                  </ul>
                </div>
              )}

              <MockOverview session={selected} />

              {(selected.candidateTranscripts ?? []).length > 0 && (
                <div className="card p-4" data-testid="history-candidate-transcripts">
                  <div className="mb-2 text-[11px] font-medium uppercase tracking-wide text-app-muted">
                    候选人自述（已忽略，AI 未作答）
                  </div>
                  <ul className="flex flex-col gap-1.5">
                    {(selected.candidateTranscripts ?? []).map((item, index) => (
                      <li key={index} className="text-sm leading-relaxed text-app-text/85">
                        {item.text}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {selected.turns.length === 0 ? (
                <div className="py-10 text-center text-xs text-app-muted">还没有对话内容</div>
              ) : (
                <div className="flex flex-wrap items-center gap-1.5">
                  {(
                    [
                      ['all', '全部'],
                      ['matched', '命中知识库'],
                      ['unmatched', '未命中'],
                      ['low', '低分 <60']
                    ] as const
                  ).map(([value, label]) => (
                    <button
                      key={value}
                      type="button"
                      data-testid={`history-filter-${value}`}
                      data-active={turnFilter === value}
                      onClick={() => setTurnFilter(value)}
                      className={`rounded-full border px-3 py-1 text-xs font-medium ${
                        turnFilter === value
                          ? 'border-accent/50 bg-accent/12 text-app-text'
                          : 'border-app-border/15 bg-app-surface text-app-muted hover:text-app-text'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                  <span className="ml-auto text-[11px] tabular-nums text-app-muted">
                    显示 {filteredTurns.length} / {selected.turns.length} 题
                  </span>
                </div>
              )}

              {selected.turns.length > 0 && filteredTurns.length === 0 && (
                <div className="rounded-xl border border-app-border/10 bg-app-surface p-6 text-center text-xs text-app-muted">
                  当前筛选条件下没有匹配的问题
                </div>
              )}

              {filteredTurns.map((turn, index) => (
                  <div key={turn.id} className="card p-4">
                    <div className="mb-3 flex flex-wrap items-center gap-2">
                      <span className="pill-muted">第 {index + 1} 题</span>
                      {turn.category && <span className="pill-info">{turn.category}</span>}
                      {turn.speakerLabel === 'interviewer' && !turn.category && (
                        <span className="pill-info">面试官</span>
                      )}
                      {turn.speakerLabel === 'candidate' && (
                        <span className="pill-success">候选人</span>
                      )}
                      {turn.score > 0 && <ScoreBadge score={turn.score} />}
                      {turn.shadowCorrection && (
                        <span
                          className="pill-warning"
                          data-testid="shadow-correction"
                          title={`ASR 疑似将 ${turn.shadowCorrection.original} 错认为 ${turn.shadowCorrection.corrected}`}
                        >
                          💡 ASR 疑似错词
                        </span>
                      )}
                      <span className="ml-auto text-[11px] text-app-muted">
                        {new Date(turn.createdAt).toLocaleTimeString('zh-CN')}
                      </span>
                    </div>

                    <div className="mb-3 rounded-xl border border-app-border/10 bg-app-border/[0.03] px-4 py-3">
                      <div className="mb-1 text-[11px] font-medium uppercase tracking-wide text-app-muted">
                        问题
                      </div>
                      <div className="whitespace-pre-wrap text-sm leading-relaxed">
                        {turn.question}
                      </div>
                    </div>

                    {turn.screenshotData && <ShotImage turnId={turn.id} onPreview={setPreviewImage} />}

                    <div>
                      <div className="mb-1 text-[11px] font-medium uppercase tracking-wide text-app-muted">
                        回答
                      </div>
                      {turn.answer.trim() ? (
                        <Markdown
                          onLinkBlocked={(url) => showToast(`已拦截非 http(s) 链接：${url}`, 'error')}
                        >
                          {turn.answer}
                        </Markdown>
                      ) : (
                        <div className="text-sm text-app-muted/70">（未作答）</div>
                      )}
                    </div>

                    {turn.dimensions && (
                      <div className="mt-3 border-t border-app-border/[0.06] pt-3">
                        <DimensionBars dimensions={turn.dimensions} compact />
                      </div>
                    )}

                    {turn.feedback.trim() && (
                      <div className="mt-3 border-t border-app-border/[0.06] pt-3">
                        <div className="mb-1 text-[11px] font-medium uppercase tracking-wide text-app-muted">
                          点评
                        </div>
                        <div className="whitespace-pre-wrap text-sm leading-relaxed text-app-text/90">
                          {turn.feedback}
                        </div>
                      </div>
                    )}

                    {turn.suggestedAnswer.trim() && (
                      <details className="mt-3">
                        <summary className="cursor-pointer text-xs font-medium text-accent">
                          看示范答案
                        </summary>
                        <div className="mt-2 whitespace-pre-wrap rounded-xl border border-accent/20 bg-accent/[0.06] px-4 py-3 text-sm leading-relaxed">
                          {turn.suggestedAnswer}
                        </div>
                      </details>
                    )}
                  </div>
                ))}
            </div>
          </>
        ) : (
          <div className="flex h-full items-center justify-center text-xs text-app-muted">
            从左侧选择一条记录
          </div>
        )}
      </div>

      {/* 截图大图预览 */}
      {importTurn && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-8"
          onClick={() => setImportTurn(null)}
        >
          <div className="card w-full max-w-[560px] p-5" onClick={(event) => event.stopPropagation()}>
            <div className="mb-3 text-base font-semibold">一键入库</div>
            <label className="label">目标知识库</label>
            <select
              className="input"
              data-testid="review-import-kb"
              value={importKbId}
              onChange={(event) => setImportKbId(event.target.value)}
            >
              {knowledgeBases.map((kb) => (
                <option key={kb.id} value={kb.id}>
                  {kb.name}
                </option>
              ))}
            </select>
            <label className="label mt-3">标题</label>
            <input
              className="input"
              data-testid="review-import-title"
              value={importTitle}
              onChange={(event) => setImportTitle(event.target.value)}
            />
            <label className="label mt-3">内容</label>
            <textarea
              className="input min-h-[140px] font-normal"
              data-testid="review-import-content"
              value={importContent}
              onChange={(event) => setImportContent(event.target.value)}
            />
            <div className="mt-4 flex items-center justify-end gap-2">
              <button type="button" className="btn-secondary h-9 px-3.5 text-xs" onClick={() => setImportTurn(null)}>
                取消
              </button>
              <button
                type="button"
                className="btn-primary h-9 px-3.5 text-xs"
                data-testid="review-import-save"
                disabled={importing || !importKbId}
                onClick={() => void confirmImport()}
              >
                {importing ? '正在写入…' : '保存'}
              </button>
            </div>
          </div>
        </div>
      )}

      {previewImage && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-10"
          onClick={() => setPreviewImage(null)}
        >
          <img
            src={previewImage}
            alt="截图预览"
            className="max-h-full max-w-full rounded-xl"
          />
        </div>
      )}
    </div>
  )
}
