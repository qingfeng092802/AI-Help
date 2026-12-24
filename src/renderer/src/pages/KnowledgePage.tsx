import { useEffect, useMemo, useState } from 'react'
import HrHardFactsForm from '../components/HrHardFactsForm'
import QaImportModal from '../components/QaImportModal'
import StoryBankPanel from '../components/StoryBankPanel'
import { useAppStore } from '../lib/store'
import { useDraftValue } from '../lib/useDraftValue'
import { KB_ALIAS_MAX, KB_ENTRY_CHAR_LIMIT } from '@shared/kbLimits'
import { normalizeAliases } from '@shared/kbMatch'
import { countAnswerChars } from '@shared/promptTypes'
import type { KnowledgeBase, KnowledgeEntry } from '@shared/types'

export default function KnowledgePage(): JSX.Element {
  const knowledgeBases = useAppStore((state) => state.knowledgeBases)
  const reloadKnowledgeBases = useAppStore((state) => state.reloadKnowledgeBases)
  const applyKnowledgeBase = useAppStore((state) => state.applyKnowledgeBase)
  const applyEntry = useAppStore((state) => state.applyEntry)
  const showToast = useAppStore((state) => state.showToast)

  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [selectedEntryId, setSelectedEntryId] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [urlInput, setUrlInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [subTab, setSubTab] = useState<'kb' | 'hr' | 'stories'>('kb')
  const [qaImportOpen, setQaImportOpen] = useState(false)

  /* 自动选中第一个知识库 */
  useEffect(() => {
    if (!selectedId && knowledgeBases.length > 0) {
      setSelectedId(knowledgeBases[0].id)
    }
    if (selectedId && !knowledgeBases.some((kb) => kb.id === selectedId)) {
      setSelectedId(knowledgeBases[0]?.id ?? null)
    }
  }, [knowledgeBases, selectedId])

  const selected = useMemo(
    () => knowledgeBases.find((kb) => kb.id === selectedId) ?? null,
    [knowledgeBases, selectedId]
  )

  /**
   * 重名知识库计数。
   *
   * 列表副标题本来就有「条目数 · 更新日期」，两个同名库通常还能靠这两项分开。
   * 分不开的只剩「同名 + 条目数相同 + 同一天更新」这一种——那时两行长得一模一样，
   * 选中哪个纯靠猜。而选错库不是显示问题：面试时检索会拿另一套资料去答，
   * 属于**静默错误**（答案本身通顺，只是用了错的知识）。
   *
   * 所以重名时额外加一个标记，并把副标题的日期换成创建时间（精确到分钟）——
   * 用 `updatedAt` 不行，两个库如果同时被编辑过，它反而会一起变。
   */
  const duplicateNames = useMemo(() => {
    const counts = new Map<string, number>()
    for (const kb of knowledgeBases) {
      const key = kb.name.trim()
      counts.set(key, (counts.get(key) ?? 0) + 1)
    }
    const dup = new Set<string>()
    for (const [name, count] of counts) {
      if (count > 1) dup.add(name)
    }
    return dup
  }, [knowledgeBases])

  const selectedEntry = useMemo(
    () => selected?.entries.find((entry) => entry.id === selectedEntryId) ?? null,
    [selected, selectedEntryId]
  )

  const filteredEntries = useMemo(() => {
    if (!selected) return []
    const keyword = search.trim().toLowerCase()
    const entries = [...selected.entries].sort((a, b) => b.updatedAt - a.updatedAt)
    if (!keyword) return entries
    return entries.filter(
      (entry) =>
        entry.title.toLowerCase().includes(keyword) ||
        entry.content.toLowerCase().includes(keyword) ||
        // 别名也要能搜到：用户记得的是「他当时是怎么问的」，不是标题
        (entry.aliases ?? []).some((alias) => alias.toLowerCase().includes(keyword))
    )
  }, [selected, search])

  /* ------------------------------ 操作 ------------------------------ */

  const createKnowledgeBase = async (): Promise<void> => {
    const kb = (await window.api.kb.create('新资料', '')) as KnowledgeBase
    await reloadKnowledgeBases()
    setSelectedId(kb.id)
    setSelectedEntryId(null)
  }

  /**
   * 提交知识库名称 / 描述。
   *
   * 用 IPC 返回值**就地更新**，不再 `reloadKnowledgeBases()` 全量回读：
   * 回读会把远端旧值写回 store，而受控输入又绑在 store 上，于是刚输入的字符被覆盖。
   */
  const updateKnowledgeBase = async (patch: { name?: string; desc?: string }): Promise<void> => {
    if (!selected) return
    const kb = (await window.api.kb.update(selected.id, patch)) as KnowledgeBase | null
    if (kb) applyKnowledgeBase(kb)
  }

  const deleteKnowledgeBase = async (): Promise<void> => {
    if (!selected) return
    if (!window.confirm(`确定删除知识库「${selected.name}」？其中的所有条目也会一并删除。`)) return
    await window.api.kb.remove(selected.id)
    setSelectedId(null)
    setSelectedEntryId(null)
    await reloadKnowledgeBases()
    showToast('知识库已删除', 'success')
  }

  const addEntry = async (): Promise<void> => {
    if (!selected) return
    const entry = (await window.api.kb.addEntry(selected.id, {
      title: '新条目',
      content: '',
      source: 'manual'
    })) as KnowledgeEntry
    await reloadKnowledgeBases()
    setSelectedEntryId(entry.id)
  }

  const updateEntry = async (
    patch: {
      title?: string
      content?: string
      aliases?: string[]
      isEnabled?: boolean
      verbatim?: boolean
    }
  ): Promise<void> => {
    if (!selected || !selectedEntry) return
    const entry = (await window.api.kb.updateEntry(
      selected.id,
      selectedEntry.id,
      patch
    )) as KnowledgeEntry | null
    if (entry) applyEntry(selected.id, entry)
  }

  const deleteEntry = async (): Promise<void> => {
    if (!selected || !selectedEntry) return
    if (!window.confirm(`确定删除条目「${selectedEntry.title}」？`)) return
    await window.api.kb.deleteEntry(selected.id, selectedEntry.id)
    setSelectedEntryId(null)
    await reloadKnowledgeBases()
  }

  const importFiles = async (): Promise<void> => {
    if (!selected) return
    setBusy(true)
    try {
      const result = (await window.api.kb.importFiles(selected.id)) as {
        imported: number
        failed: string[]
      }
      await reloadKnowledgeBases()
      if (result.imported > 0) {
        showToast(`已导入 ${result.imported} 个文件`, 'success')
      }
      if (result.failed.length > 0) {
        showToast(`部分文件导入失败：${result.failed.join('；')}`, 'error')
      }
      if (result.imported === 0 && result.failed.length === 0) {
        showToast('未选择任何文件', 'info')
      }
    } catch (error) {
      showToast(error instanceof Error ? error.message : '导入失败', 'error')
    } finally {
      setBusy(false)
    }
  }

  const importUrl = async (): Promise<void> => {
    if (!selected) return
    const url = urlInput.trim()
    if (!url) return
    setBusy(true)
    try {
      await window.api.kb.importUrl(selected.id, url)
      setUrlInput('')
      await reloadKnowledgeBases()
      showToast('网页内容已导入', 'success')
    } catch (error) {
      showToast(error instanceof Error ? error.message : '网页导入失败', 'error')
    } finally {
      setBusy(false)
    }
  }

  /* --------------------- 受控输入的本地草稿 + 防抖 --------------------- */

  /**
   * 四个文本输入（库名 / 库描述 / 条目标题 / 条目正文）统一走本地草稿：
   * 输入时立即回显，400ms 防抖后才落库。之前是「每次按键一次 IPC + 全量回读」，
   * 异步回包会覆盖用户刚输入的字符（丢字、光标跳动）。
   */
  const kbNameDraft = useDraftValue(
    `kb-name:${selected?.id ?? ''}`,
    selected?.name ?? '',
    (name) => void updateKnowledgeBase({ name })
  )
  const kbDescDraft = useDraftValue(
    `kb-desc:${selected?.id ?? ''}`,
    selected?.desc ?? '',
    (desc) => void updateKnowledgeBase({ desc })
  )
  const entryTitleDraft = useDraftValue(
    `entry-title:${selectedEntry?.id ?? ''}`,
    selectedEntry?.title ?? '',
    (title) => void updateEntry({ title })
  )
  const entryContentDraft = useDraftValue(
    `entry-content:${selectedEntry?.id ?? ''}`,
    selectedEntry?.content ?? '',
    (content) => void updateEntry({ content })
  )
  /**
   * 其他叫法。存的是数组，编辑的是「逗号分隔的一行」——
   * 中间这一层转换必须做，否则每次 onChange 都要 split，光标会跳。
   */
  const entryAliasDraft = useDraftValue(
    `entry-alias:${selectedEntry?.id ?? ''}`,
    (selectedEntry?.aliases ?? []).join('，'),
    (text) => void updateEntry({ aliases: normalizeAliases(text) })
  )

  /* ------------------------------ 渲染 ------------------------------ */

  const renderTopTabs = (): JSX.Element => (
    <div className="flex items-center justify-between border-b border-app-border/[0.08] bg-app-surface/60 px-5 py-2.5">
      <div className="flex items-center gap-1.5">
        {([
          { id: 'kb', label: '知识库' },
          { id: 'hr', label: 'HR 事实卡' },
          { id: 'stories', label: 'STAR 故事库' }
        ] as const).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setSubTab(tab.id)}
            className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
              subTab === tab.id
                ? 'bg-accent/15 text-accent'
                : 'text-app-muted hover:bg-app-surface-2 hover:text-app-text'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>
      {subTab === 'kb' && knowledgeBases.length > 0 && (
        <button
          type="button"
          onClick={() => setQaImportOpen(true)}
          className="rounded-md border border-app-border/15 bg-app-surface-2 px-3 py-1.5 text-xs font-medium text-app-text hover:border-accent/40"
        >
          批量导入 Q&A
        </button>
      )}
    </div>
  )

  if (subTab === 'hr') {
    return (
      <div className="flex h-full flex-col">
        {renderTopTabs()}
        <div className="min-h-0 flex-1 overflow-y-auto p-6">
          <div className="mx-auto max-w-3xl">
            <HrHardFactsForm
              onSaved={(res) => {
                void reloadKnowledgeBases()
                showToast(`HR 事实卡已保存，同步了 ${res.qaCount} 条高频 Q&A`, 'success')
              }}
            />
          </div>
        </div>
      </div>
    )
  }

  if (subTab === 'stories') {
    return (
      <div className="flex h-full flex-col">
        {renderTopTabs()}
        <div className="min-h-0 flex-1 overflow-y-auto p-6">
          <div className="mx-auto max-w-4xl">
            <StoryBankPanel />
          </div>
        </div>
      </div>
    )
  }

  if (knowledgeBases.length === 0) {
    return (
      <div className="flex h-full flex-col">
        {renderTopTabs()}
        <div className="flex flex-1 flex-col items-center justify-center gap-4 text-center">
          <div className="text-sm text-app-muted">还没有知识库</div>
          <button type="button" className="btn-primary" onClick={createKnowledgeBase}>
            新建资料
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className="flex h-full flex-col">
      {renderTopTabs()}
      <div className="grid min-h-0 flex-1 grid-cols-[248px_minmax(0,1fr)_minmax(0,440px)]">
      {/* 知识库列表 */}
      <div className="flex min-h-0 flex-col border-r border-app-border/[0.07] bg-app-surface/40 p-4">
        <div className="mb-3 flex items-center justify-between px-1">
          <span className="text-[13px] font-semibold text-app-text">知识库</span>
          <button
            type="button"
            className="rounded-md px-2 py-1 text-xs font-medium text-app-muted hover:bg-app-surface-2 hover:text-app-text"
            onClick={createKnowledgeBase}
          >
            + 新建
          </button>
        </div>
        <div className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto">
          {knowledgeBases.map((kb) => (
            <button
              key={kb.id}
              type="button"
              onClick={() => {
                setSelectedId(kb.id)
                setSelectedEntryId(null)
              }}
              className={`rounded-lg px-3 py-2.5 text-left ${
                kb.id === selectedId
                  ? 'bg-app-surface-2 text-app-text'
                  : 'text-app-muted hover:bg-app-surface-2/50 hover:text-app-text'
              }`}
            >
              <span className="flex items-center gap-1.5">
                <span className="block min-w-0 truncate text-[13px] font-medium">{kb.name}</span>
                {duplicateNames.has(kb.name.trim()) && (
                  <span
                    className="shrink-0 rounded bg-status-warning/15 px-1.5 py-0.5 text-[10px] leading-none text-status-warning"
                    title="存在同名知识库。副标题显示创建时间（精确到分钟）以便区分——选错库会让答题检索到另一套资料。"
                  >
                    同名
                  </span>
                )}
              </span>
              <span className="mt-0.5 block truncate text-[11px] tabular-nums text-app-muted/80">
                {kb.entries.length} 条，
                {duplicateNames.has(kb.name.trim())
                  ? new Date(kb.createdAt).toLocaleString('zh-CN', {
                      month: '2-digit',
                      day: '2-digit',
                      hour: '2-digit',
                      minute: '2-digit'
                    })
                  : new Date(kb.updatedAt).toLocaleDateString('zh-CN')}
              </span>
            </button>
          ))}
        </div>
      </div>

      {/* 条目列表 */}
      <div className="flex min-h-0 flex-col border-r border-app-border/[0.06] p-5">
        {selected && (
          <>
            <div className="mb-3 space-y-2 px-1">
              <input
                className="w-full border-none bg-transparent text-base font-semibold outline-none"
                value={kbNameDraft.value}
                onChange={(event) => kbNameDraft.setValue(event.target.value)}
                onBlur={kbNameDraft.flush}
              />
              <input
                className="input h-9 min-h-0 py-1.5 text-xs"
                placeholder="描述（可选）"
                value={kbDescDraft.value}
                onChange={(event) => kbDescDraft.setValue(event.target.value)}
                onBlur={kbDescDraft.flush}
              />
            </div>

            <div className="mb-3 flex flex-wrap gap-2 px-1">
              <button
                type="button"
                className="btn-secondary h-8 px-3 text-xs"
                onClick={addEntry}
              >
                + 条目
              </button>
              <button
                type="button"
                className="btn-secondary h-8 px-3 text-xs"
                disabled={busy}
                onClick={importFiles}
              >
                导入文件
              </button>
              <button
                type="button"
                className="btn-danger h-8 px-3 text-xs"
                onClick={deleteKnowledgeBase}
              >
                删除库
              </button>
            </div>

            <div className="mb-3 px-1">
              <input
                className="input h-9 min-h-0 py-1.5 text-xs"
                placeholder="搜索条目…"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
            </div>

            <div className="mb-3 flex gap-2 px-1">
              <input
                className="input h-9 min-h-0 py-1.5 text-xs"
                placeholder="粘贴网页或 GitHub 链接…"
                value={urlInput}
                onChange={(event) => setUrlInput(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') void importUrl()
                }}
              />
              <button
                type="button"
                className="btn-secondary h-9 shrink-0 px-3 text-xs"
                disabled={busy || !urlInput.trim()}
                onClick={importUrl}
              >
                导入
              </button>
            </div>

            <div className="flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto">
              {filteredEntries.length === 0 && (
                <div className="px-2 py-6 text-center text-xs text-app-muted">
                  {search ? '没有匹配的条目' : '还没有条目，点击「+ 条目」或导入文件'}
                </div>
              )}
              {filteredEntries.map((entry) => (
                <button
                  key={entry.id}
                  type="button"
                  onClick={() => setSelectedEntryId(entry.id)}
                  className={`rounded-xl border px-3.5 py-2.5 text-left ${
                    entry.id === selectedEntryId
                      ? 'border-accent/45 bg-accent/10'
                      : 'border-transparent bg-app-border/[0.03] hover:bg-app-surface-2'
                  }`}
                >
                  <span className="flex items-center gap-2">
                    <span className="min-w-0 flex-1 truncate text-sm font-medium">
                      {entry.title || '（未命名）'}
                    </span>
                    {(entry.aliases?.length ?? 0) > 0 && (
                      <span className="pill-muted shrink-0">+{entry.aliases?.length} 叫法</span>
                    )}
                    {!entry.isEnabled && <span className="pill-muted shrink-0">停用</span>}
                    <span
                      className={`shrink-0 text-[11px] tabular-nums ${
                        countAnswerChars(entry.content) > KB_ENTRY_CHAR_LIMIT
                          ? 'text-status-warning'
                          : 'text-app-muted'
                      }`}
                      title={
                        countAnswerChars(entry.content) > KB_ENTRY_CHAR_LIMIT
                          ? `超过单条 ${KB_ENTRY_CHAR_LIMIT} 字上限，超出部分不会进提示词`
                          : undefined
                      }
                    >
                      {countAnswerChars(entry.content)} 字
                    </span>
                  </span>
                  <span className="mt-0.5 block truncate text-xs text-app-muted">
                    {entry.content.slice(0, 60) || '（空）'}
                  </span>
                </button>
              ))}
            </div>
          </>
        )}
      </div>

      {/* 条目编辑 */}
      <div className="min-h-0 overflow-y-auto p-4">
        {selectedEntry ? (
          <div className="flex flex-col gap-3">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void updateEntry({ isEnabled: !selectedEntry.isEnabled })}
                className={selectedEntry.isEnabled ? 'pill-success' : 'pill-muted'}
              >
                {selectedEntry.isEnabled ? '已启用' : '已停用'}
              </button>
              {/*
                逐字作答：命中这条时原样输出正文，不经过模型。
                自我介绍这类逐字打磨过的稿子必须开；八股类条目开着会念出
                书面语和 markdown，所以默认关、逐条决定。
              */}
              <button
                type="button"
                onClick={() => void updateEntry({ verbatim: !selectedEntry.verbatim })}
                className={selectedEntry.verbatim ? 'pill-success' : 'pill-muted'}
                title="开启后命中该条目时原样输出正文，一个字都不改；关闭则由模型按要点重讲"
              >
                {selectedEntry.verbatim ? '逐字作答' : '模型改写'}
              </button>
              <span className="text-xs text-app-muted">
                {new Date(selectedEntry.updatedAt).toLocaleString('zh-CN')}
              </span>
              <button
                type="button"
                className="ml-auto text-xs text-status-danger hover:underline"
                onClick={deleteEntry}
              >
                删除
              </button>
            </div>

            <div>
              <label className="label">标题</label>
              <input
                className="input"
                placeholder="写成面试官会问的那句话，例如：const 关键字的作用"
                value={entryTitleDraft.value}
                onChange={(event) => entryTitleDraft.setValue(event.target.value)}
                onBlur={entryTitleDraft.flush}
              />
              {!entryTitleDraft.value.trim() && (
                <p className="mt-1 text-xs text-app-muted">
                  留空也能用，但命中会退化：系统只能拿正文首行当标题，问法和首行对不上就命中不了。
                </p>
              )}
            </div>

            <div>
              <div className="flex items-baseline justify-between">
                <label className="label">其他叫法</label>
                <span className="text-[11px] tabular-nums text-app-muted">
                  {normalizeAliases(entryAliasDraft.value).length} / {KB_ALIAS_MAX}
                </span>
              </div>
              <input
                className="input"
                placeholder="同一道题的别的问法，逗号分隔，例如：const 是干嘛的，说一下 const"
                value={entryAliasDraft.value}
                onChange={(event) => entryAliasDraft.setValue(event.target.value)}
                onBlur={entryAliasDraft.flush}
              />
              {(() => {
                const chips = normalizeAliases(entryAliasDraft.value)
                if (chips.length === 0) return null
                const shown = chips.slice(0, 8)
                const extra = chips.length - shown.length
                return (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {shown.map((alias) => (
                      <span
                        key={alias}
                        className="rounded-md border border-app-border/15 bg-app-surface-2 px-2 py-0.5 text-[11px] text-app-text"
                      >
                        {alias}
                      </span>
                    ))}
                    {extra > 0 && (
                      <span className="rounded-md border border-app-border/15 bg-app-border/10 px-2 py-0.5 text-[11px] tabular-nums text-app-muted">
                        +{extra}
                      </span>
                    )}
                  </div>
                )
              })()}
              <p className="mt-1 text-xs text-app-muted">
                标题只有一个，但面试官问同一道题的说法有十几种。把别的问法写在这里，
                标题对不上也能命中。逗号 / 顿号 / 分号 / 换行都能分隔，最多 {KB_ALIAS_MAX} 条。
              </p>
            </div>

            <div className="flex min-h-0 flex-1 flex-col">
              <div className="flex items-baseline justify-between">
                <label className="label">内容</label>                {/**
                 * 字数必须显示在这里。单条超过 1500 字时，超出部分根本不进提示词，
                 * 而模型看不到「这里被截了」的标记，会以为自己读完了全文——
                 * 用户完全无从得知自己写的后半段被丢掉了。
                 */}
                <span
                  className={`text-[11px] tabular-nums ${
                    countAnswerChars(entryContentDraft.value) > KB_ENTRY_CHAR_LIMIT
                      ? 'text-status-warning'
                      : 'text-app-muted'
                  }`}
                >
                  {countAnswerChars(entryContentDraft.value)} 字
                  {countAnswerChars(entryContentDraft.value) > KB_ENTRY_CHAR_LIMIT && (
                    <> · 超出上限，后 {countAnswerChars(entryContentDraft.value) - KB_ENTRY_CHAR_LIMIT} 字不进提示词</>
                  )}
                </span>
              </div>
              <textarea
                className="input min-h-[420px] font-mono text-[13px] leading-relaxed"
                value={entryContentDraft.value}
                onChange={(event) => entryContentDraft.setValue(event.target.value)}
                onBlur={entryContentDraft.flush}
              />
              {countAnswerChars(entryContentDraft.value) > KB_ENTRY_CHAR_LIMIT && (
                <p className="mt-1 text-xs text-status-warning">
                  单条上限 {KB_ENTRY_CHAR_LIMIT} 字。超长的一条建议拆成几条（各自起标题），
                  否则后半段既进不了提示词，也匹配不到。
                </p>
              )}
            </div>
          </div>
        ) : (
          <div className="flex h-full items-center justify-center px-6 text-center text-xs text-app-muted">
            从左侧选择一个条目进行编辑，或新建一个
          </div>
        )}
      </div>
      </div>
      <QaImportModal
        open={qaImportOpen}
        knowledgeBases={knowledgeBases}
        defaultKbId={selectedId ?? undefined}
        onClose={() => setQaImportOpen(false)}
        onCommitted={(summary) => {
          void reloadKnowledgeBases()
          showToast(
            `批量导入完成：新增 ${summary.inserted}，覆盖 ${summary.overwritten}，跳过 ${summary.skipped}`,
            'success'
          )
        }}
      />
    </div>
  )
}
