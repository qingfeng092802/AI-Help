import { useEffect, useState } from 'react'
import type { StarStory } from '@shared/types'

interface StoryDraft {
  id?: string
  title: string
  tagsText: string
  situation: string
  task: string
  action: string
  result: string
}

const EMPTY_DRAFT: StoryDraft = {
  title: '',
  tagsText: '',
  situation: '',
  task: '',
  action: '',
  result: ''
}

export default function StoryBankPanel(): JSX.Element {
  const [stories, setStories] = useState<StarStory[]>([])
  const [draft, setDraft] = useState<StoryDraft>(EMPTY_DRAFT)
  const [editing, setEditing] = useState(false)
  const [saving, setSaving] = useState(false)

  const refresh = async (): Promise<void> => {
    const list = (await window.api.storyBank.list()) as StarStory[]
    setStories(Array.isArray(list) ? list : [])
  }

  useEffect(() => {
    void refresh()
  }, [])

  const startCreate = (): void => {
    setDraft(EMPTY_DRAFT)
    setEditing(true)
  }

  const startEdit = (story: StarStory): void => {
    setDraft({
      id: story.id,
      title: story.title,
      tagsText: story.tags.join('、'),
      situation: story.situation,
      task: story.task,
      action: story.action,
      result: story.result
    })
    setEditing(true)
  }

  const handleSave = async (): Promise<void> => {
    if (!draft.title.trim()) return
    setSaving(true)
    try {
      const tags = draft.tagsText
        .split(/[,，、;\s]+/)
        .map((t) => t.trim())
        .filter(Boolean)
      await window.api.storyBank.upsert({
        id: draft.id,
        title: draft.title.trim(),
        tags,
        situation: draft.situation.trim(),
        task: draft.task.trim(),
        action: draft.action.trim(),
        result: draft.result.trim()
      })
      setEditing(false)
      setDraft(EMPTY_DRAFT)
      await refresh()
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async (id: string): Promise<void> => {
    await window.api.storyBank.delete(id)
    await refresh()
  }

  return (
    <section
      data-testid="story-bank-panel"
      className="rounded-xl border border-app-border/[0.12] bg-app-surface p-4"
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-app-text">
            STAR 故事库（{stories.length}）
          </h3>
          <p className="mt-0.5 text-xs text-app-muted">
            已自动接入 BM25 知识库检索；命中行为题或项目深挖标签时直接注入结构化 STAR 摘要。
          </p>
        </div>
        <button
          type="button"
          onClick={startCreate}
          className="shrink-0 rounded-lg bg-accent px-3 py-1 text-xs font-medium text-app-bg hover:opacity-90"
        >
          新增故事
        </button>
      </div>

      {editing && (
        <div className="mt-3 space-y-2.5 rounded-lg border border-app-border/[0.14] bg-app-surface-2 p-3">
          <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
            <input
              type="text"
              value={draft.title}
              onChange={(e) => setDraft((p) => ({ ...p, title: e.target.value }))}
              placeholder="故事标题（如：高并发订单雪崩治理）"
              className="rounded-lg border border-app-border/[0.14] bg-app-surface px-3 py-1.5 text-xs text-app-text focus:border-accent focus:outline-none"
            />
            <input
              type="text"
              value={draft.tagsText}
              onChange={(e) => setDraft((p) => ({ ...p, tagsText: e.target.value }))}
              placeholder="标签（逗号分隔，如：性能治理, 线上故障, 跨团队冲突）"
              className="rounded-lg border border-app-border/[0.14] bg-app-surface px-3 py-1.5 text-xs text-app-text focus:border-accent focus:outline-none"
            />
          </div>
          <textarea
            rows={2}
            value={draft.situation}
            onChange={(e) => setDraft((p) => ({ ...p, situation: e.target.value }))}
            placeholder="Situation（背景与痛点）"
            className="w-full rounded-lg border border-app-border/[0.14] bg-app-surface px-3 py-1.5 text-xs text-app-text focus:border-accent focus:outline-none"
          />
          <textarea
            rows={2}
            value={draft.task}
            onChange={(e) => setDraft((p) => ({ ...p, task: e.target.value }))}
            placeholder="Task（你的目标与职责边界）"
            className="w-full rounded-lg border border-app-border/[0.14] bg-app-surface px-3 py-1.5 text-xs text-app-text focus:border-accent focus:outline-none"
          />
          <textarea
            rows={2}
            value={draft.action}
            onChange={(e) => setDraft((p) => ({ ...p, action: e.target.value }))}
            placeholder="Action（关键技术决策与落地动作）"
            className="w-full rounded-lg border border-app-border/[0.14] bg-app-surface px-3 py-1.5 text-xs text-app-text focus:border-accent focus:outline-none"
          />
          <textarea
            rows={2}
            value={draft.result}
            onChange={(e) => setDraft((p) => ({ ...p, result: e.target.value }))}
            placeholder="Result（强烈建议填写量化指标：QPS / P99 / 成本下降百分比）"
            className="w-full rounded-lg border border-app-border/[0.14] bg-app-surface px-3 py-1.5 text-xs text-app-text focus:border-accent focus:outline-none"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setEditing(false)}
              className="rounded-lg border border-app-border/[0.14] px-3 py-1 text-xs text-app-muted hover:text-app-text"
            >
              取消
            </button>
            <button
              type="button"
              disabled={saving || !draft.title.trim()}
              onClick={() => void handleSave()}
              className="rounded-lg bg-accent px-3 py-1 text-xs font-medium text-app-bg hover:opacity-90 disabled:opacity-50"
            >
              {saving ? '保存中...' : '保存故事'}
            </button>
          </div>
        </div>
      )}

      {stories.length === 0 && !editing ? (
        <p className="mt-3 text-xs text-app-muted">
          尚未添加 STAR 故事。建议录入 3–5 个含真实量化指标的核心项目故事。
        </p>
      ) : (
        <div className="mt-3 space-y-2">
          {stories.map((story) => (
            <div
              key={story.id}
              className="rounded-lg border border-app-border/[0.1] bg-app-surface-2/60 p-3"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-xs font-semibold text-app-text">{story.title}</div>
                  {story.tags.length > 0 && (
                    <div className="mt-1 flex flex-wrap gap-1">
                      {story.tags.map((tag) => (
                        <span
                          key={tag}
                          className="rounded bg-app-surface px-1.5 py-0.5 text-[11px] text-app-muted"
                        >
                          {tag}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
                <div className="flex shrink-0 gap-2 text-xs">
                  <button
                    type="button"
                    onClick={() => startEdit(story)}
                    className="text-app-muted hover:text-app-text"
                  >
                    编辑
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDelete(story.id)}
                    className="text-status-danger/80 hover:text-status-danger"
                  >
                    删除
                  </button>
                </div>
              </div>
              {story.result && (
                <p className="mt-1.5 text-xs text-app-muted">
                  <span className="font-medium text-app-text">量化结果：</span>
                  {story.result}
                </p>
              )}
            </div>
          ))}
        </div>
      )}
    </section>
  )
}
