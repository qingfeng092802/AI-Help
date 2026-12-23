import { parseHotwordsDetailed } from '@shared/hotwords'
import type { InterviewSession, KnowledgeBase } from '@shared/types'
import { StatusPill } from '../../components/ui/StatusPill'

interface PrepChecklistProps {
  role: string
  jdChars: number
  resumeChars: number
  knowledgeBases: KnowledgeBase[]
  activeKBIds: string[]
  hotwordsRaw: string
  selfIntroReady: boolean
  selfIntroSelected: boolean
  hasIntroResult: boolean
  sessions: InterviewSession[]
  onOpenSettings: () => void
  onOpenKnowledge: () => void
  onOpenHistory: () => void
}

export function PrepChecklist({
  role,
  jdChars,
  resumeChars,
  knowledgeBases,
  activeKBIds,
  hotwordsRaw,
  selfIntroReady,
  selfIntroSelected,
  hasIntroResult,
  sessions,
  onOpenSettings,
  onOpenKnowledge,
  onOpenHistory
}: PrepChecklistProps): JSX.Element {
  const selectedKbs = knowledgeBases.filter((kb) => activeKBIds.includes(kb.id))
  const hotwordCount = parseHotwordsDetailed(hotwordsRaw).words.length
  const recentSessions = [...sessions].sort((a, b) => b.startedAt - a.startedAt).slice(0, 3)

  return (
    <aside className="space-y-4 lg:sticky lg:top-6 lg:self-start">
      <div className="rounded-xl border border-app-border/[0.08] bg-app-surface p-5">
        <div className="mb-3 flex items-center justify-between gap-2">
          <h2 className="text-[13px] font-semibold text-app-text">本场生效配置</h2>
          {role.trim() ? (
            <StatusPill tone="success">已就绪</StatusPill>
          ) : (
            <StatusPill tone="warning">待填岗位</StatusPill>
          )}
        </div>

        <dl className="space-y-3 text-[13px]">
          <div className="flex items-center justify-between gap-3 border-b border-app-border/[0.06] pb-2.5">
            <dt className="text-app-muted">目标岗位</dt>
            <dd className="min-w-0 truncate text-right font-medium text-app-text">
              {role.trim() || '未填写'}
            </dd>
          </div>
          <div className="flex items-center justify-between gap-3 border-b border-app-border/[0.06] pb-2.5">
            <dt className="text-app-muted">JD / 简历</dt>
            <dd className="font-mono text-xs tabular-nums text-app-text">
              {jdChars} / {resumeChars} 字
            </dd>
          </div>
          <div className="flex items-start justify-between gap-3 border-b border-app-border/[0.06] pb-2.5">
            <dt className="shrink-0 text-app-muted">已选知识库</dt>
            <dd className="min-w-0 text-right">
              <div className="font-mono text-xs tabular-nums text-app-text">
                {selectedKbs.length} / {knowledgeBases.length}
              </div>
              {selectedKbs.length > 0 && (
                <div className="mt-1 truncate text-[11px] text-app-muted">
                  {selectedKbs.map((kb) => kb.name).join('、')}
                </div>
              )}
            </dd>
          </div>
          <div className="flex items-center justify-between gap-3 border-b border-app-border/[0.06] pb-2.5">
            <dt className="text-app-muted">生效热词</dt>
            <dd className="flex items-center gap-2">
              <span className="font-mono text-xs tabular-nums text-app-text">
                {hotwordCount} 词
              </span>
              <button
                type="button"
                className="text-xs text-accent hover:underline"
                onClick={onOpenSettings}
              >
                调整
              </button>
            </dd>
          </div>
          <div className="flex items-center justify-between gap-3">
            <dt className="text-app-muted">自我介绍</dt>
            <dd className="text-xs">
              {hasIntroResult ? (
                <span className="text-status-success">已生成</span>
              ) : selfIntroReady && selfIntroSelected ? (
                <span className="text-app-text">可一键生成</span>
              ) : (
                <span className="text-app-muted">未启用方法论</span>
              )}
            </dd>
          </div>
        </dl>

        <button
          type="button"
          className="btn-secondary mt-4 h-9 w-full text-xs"
          onClick={onOpenKnowledge}
        >
          管理知识库
        </button>
      </div>

      {recentSessions.length > 0 && (
        <div className="rounded-xl border border-app-border/[0.08] bg-app-surface p-4">
          <div className="mb-2.5 flex items-center justify-between">
            <h2 className="text-[12px] font-semibold tracking-[0.01em] text-app-muted">
              最近记录
            </h2>
            <button
              type="button"
              className="text-xs text-accent hover:underline"
              onClick={onOpenHistory}
            >
              全部
            </button>
          </div>
          <div className="flex flex-col gap-1.5">
            {recentSessions.map((session) => (
              <button
                key={session.id}
                type="button"
                className="rounded-lg px-2.5 py-2 text-left hover:bg-app-surface-2"
                onClick={onOpenHistory}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="min-w-0 truncate text-xs font-medium text-app-text">
                    {session.title}
                  </span>
                  <span className={session.kind === 'mock' ? 'pill-info' : 'pill-success'}>
                    {session.kind === 'mock' ? '模拟' : '正式'}
                  </span>
                </div>
                <div className="mt-0.5 text-[11px] tabular-nums text-app-muted">
                  {new Date(session.startedAt).toLocaleString('zh-CN')} · {session.turns.length} 题
                </div>
              </button>
            ))}
          </div>
        </div>
      )}
    </aside>
  )
}
