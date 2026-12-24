import { useRef, useState } from 'react'
import type { KnowledgeBase, QaImportAction, QaImportCandidate } from '@shared/types'
import { useDialogFocus } from '../hooks/useDialogFocus'

interface QaImportModalProps {
  open: boolean
  knowledgeBases: KnowledgeBase[]
  defaultKbId?: string
  onClose: () => void
  onCommitted?: (summary: { inserted: number; overwritten: number; skipped: number }) => void
}

export default function QaImportModal({
  open,
  knowledgeBases,
  defaultKbId,
  onClose,
  onCommitted
}: QaImportModalProps): JSX.Element | null {
  const [rawText, setRawText] = useState('')
  const [targetKbId, setTargetKbId] = useState(defaultKbId || knowledgeBases[0]?.id || '')
  const [candidates, setCandidates] = useState<QaImportCandidate[]>([])
  const [actions, setActions] = useState<Record<string, QaImportAction>>({})
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const dialogRef = useRef<HTMLDivElement | null>(null)

  useDialogFocus({
    open,
    containerRef: dialogRef,
    onClose
  })

  if (!open) return null

  const effectiveKbId = targetKbId || defaultKbId || knowledgeBases[0]?.id || ''

  const runParse = async (useAiFormat: boolean): Promise<void> => {
    setLoading(true)
    setError('')
    try {
      const res = (await window.api.qaImport.parseAndCheck({
        rawText,
        targetKbId: effectiveKbId || undefined,
        useAiFormat
      })) as { candidates: QaImportCandidate[]; usedAi: boolean }
      const list = res?.candidates ?? []
      setCandidates(list)
      const nextActions: Record<string, QaImportAction> = {}
      for (const item of list) {
        nextActions[item.id] = item.duplicateMatch ? 'skip' : 'keep'
      }
      setActions(nextActions)
      if (list.length === 0 && !useAiFormat) {
        setError('本地 0 成本拆题未识别到 Q:/A: 结构，可点击「用当前模型整理为 Q:/A:」再试。')
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '解析失败')
    } finally {
      setLoading(false)
    }
  }

  const handleCommit = async (): Promise<void> => {
    if (!effectiveKbId || candidates.length === 0) return
    setLoading(true)
    setError('')
    try {
      const res = (await window.api.qaImport.commit({
        targetKbId: effectiveKbId,
        items: candidates.map((candidate) => ({
          candidate,
          action: actions[candidate.id] ?? 'keep'
        }))
      })) as { inserted: number; overwritten: number; skipped: number }
      onCommitted?.(res)
      setRawText('')
      setCandidates([])
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : '写入失败')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      data-testid="qa-import-modal"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="flex max-h-[85vh] w-full max-w-2xl flex-col rounded-xl border border-app-border/[0.16] bg-app-surface p-5 outline-none"
      >
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-sm font-semibold text-app-text">面经一键拆题入库（含相似题查重）</h3>
            <p className="mt-0.5 text-xs text-app-muted">
              粘贴面经文本，先 0 成本本地拆题并用 BM25 查重；标黄项可自由选择跳过、覆盖或保留。
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg px-2 py-1 text-xs text-app-muted hover:text-app-text"
          >
            关闭
          </button>
        </div>

        <div className="mt-3 flex items-center gap-2">
          <span className="text-xs text-app-muted">导入到知识库：</span>
          <select
            value={effectiveKbId}
            onChange={(e) => setTargetKbId(e.target.value)}
            className="rounded-lg border border-app-border/[0.14] bg-app-surface-2 px-2.5 py-1 text-xs text-app-text"
          >
            {knowledgeBases.map((kb) => (
              <option key={kb.id} value={kb.id}>
                {kb.name}
              </option>
            ))}
          </select>
        </div>

        <textarea
          rows={6}
          value={rawText}
          onChange={(e) => setRawText(e.target.value)}
          placeholder={'粘贴面经原文，例如：\nQ: Redis 缓存雪崩怎么处理？\nA: 过期时间加随机抖动 + 多级缓存 + 熔断降级...'}
          className="mt-3 w-full rounded-lg border border-app-border/[0.14] bg-app-surface-2 p-3 text-xs text-app-text focus:border-accent focus:outline-none"
        />

        <div className="mt-2.5 flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={loading || !rawText.trim()}
            onClick={() => void runParse(false)}
            className="rounded-lg bg-accent px-3 py-1.5 text-xs font-medium text-app-bg hover:opacity-90 disabled:opacity-50"
          >
            {loading ? '解析中...' : '0 成本拆题并查重'}
          </button>
          <button
            type="button"
            disabled={loading || !rawText.trim()}
            onClick={() => void runParse(true)}
            className="rounded-lg border border-app-border/[0.16] px-3 py-1.5 text-xs text-app-text hover:bg-app-surface-2 disabled:opacity-50"
          >
            用当前模型整理为 Q:/A:
          </button>
        </div>

        {error && <p className="mt-2 text-xs text-status-warning">{error}</p>}

        {candidates.length > 0 && (
          <div className="mt-3 min-h-0 flex-1 space-y-2 overflow-y-auto pr-1">
            {candidates.map((item) => {
              const dup = item.duplicateMatch
              return (
                <div
                  key={item.id}
                  className={`rounded-lg border p-3 text-xs ${
                    dup
                      ? 'border-status-warning/45 bg-status-warning/10'
                      : 'border-app-border/[0.12] bg-app-surface-2/60'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="font-medium text-app-text">Q: {item.question}</div>
                      <div className="mt-1 line-clamp-2 text-app-muted">A: {item.answer}</div>
                      {dup && (
                        <div className="mt-1.5 text-[11px] text-status-warning">
                          疑似重复（相似度 {Math.round(dup.similarity * 100)}%）：{dup.kbName} /{' '}
                          {dup.entryTitle}
                        </div>
                      )}
                    </div>
                    <select
                      value={actions[item.id] ?? 'keep'}
                      onChange={(e) =>
                        setActions((prev) => ({
                          ...prev,
                          [item.id]: e.target.value as QaImportAction
                        }))
                      }
                      className="shrink-0 rounded border border-app-border/[0.16] bg-app-surface px-2 py-1 text-xs text-app-text"
                    >
                      <option value="keep">保留新增</option>
                      {dup && <option value="overwrite">覆盖旧题</option>}
                      <option value="skip">跳过</option>
                    </select>
                  </div>
                </div>
              )
            })}
          </div>
        )}

        <div className="mt-4 flex justify-end gap-2 border-t border-app-border/[0.1] pt-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-app-border/[0.14] px-3 py-1.5 text-xs text-app-muted hover:text-app-text"
          >
            取消
          </button>
          <button
            type="button"
            disabled={loading || candidates.length === 0 || !effectiveKbId}
            onClick={() => void handleCommit()}
            className="rounded-lg bg-accent px-3.5 py-1.5 text-xs font-medium text-app-bg hover:opacity-90 disabled:opacity-50"
          >
            确认批量写入（{candidates.length} 题）
          </button>
        </div>
      </div>
    </div>
  )
}
