import {
  evidenceFoundInResume,
  type ResumeAnalysis,
  type ResumeProbe
} from '@shared/resumeAnalysis'
import type { KnowledgeBase } from '@shared/types'

interface ResumeAnalysisCardProps {
  analysis: ResumeAnalysis
  resumeText: string
  knowledgeBases: KnowledgeBase[]
  savedProbes: Record<number, string>
  probeKbPick: number | null
  setProbeKbPick: (updater: (prev: number | null) => number | null) => void
  onSaveProbe: (index: number, probe: ResumeProbe, kbId: string) => Promise<void>
  onClose: () => void
  onNoKb: () => void
}

export function ResumeAnalysisCard({
  analysis,
  resumeText,
  knowledgeBases,
  savedProbes,
  probeKbPick,
  setProbeKbPick,
  onSaveProbe,
  onClose,
  onNoKb
}: ResumeAnalysisCardProps): JSX.Element {
  return (
    <section
      className="mb-8 rounded-xl border border-app-border/10 bg-app-surface p-5"
      data-testid="setup-resume-analysis"
    >
      <div className="mb-3 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-[13px] font-semibold tracking-[0.01em] text-app-muted">简历分析</h2>
          {analysis.positioning && (
            <p
              className="mt-1 text-sm leading-relaxed text-app-text"
              data-testid="resume-analysis-positioning"
            >
              {analysis.positioning}
            </p>
          )}
        </div>
        <button
          type="button"
          className="btn-secondary h-8 shrink-0 px-3 text-xs"
          onClick={onClose}
        >
          关闭
        </button>
      </div>

      {analysis.probes.length > 0 && (
        <div className="mb-4">
          <h3 className="mb-2 text-[11px] font-medium uppercase tracking-wide text-app-muted">
            会被追问的地方 · {analysis.probes.length}
          </h3>
          <ul className="space-y-2">
            {analysis.probes.map((probe, index) => (
              <li
                key={`resume-probe-${index}`}
                className="rounded-xl border border-app-border/10 bg-app-border/[0.03] px-3.5 py-2.5"
              >
                {probe.anchor && (
                  <p className="mb-1 border-l-2 border-status-warning/60 pl-2 text-[11px] leading-relaxed text-app-muted">
                    简历原句：{probe.anchor}
                  </p>
                )}
                <p className="text-sm leading-relaxed">{probe.question}</p>
                {probe.risk && (
                  <p className="mt-1 text-[11px] leading-relaxed text-status-warning">
                    答不好会暴露：{probe.risk}
                  </p>
                )}
                <div className="mt-1.5 flex flex-wrap items-center gap-2">
                  {savedProbes[index] ? (
                    <span
                      className="text-[11px] text-status-success"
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
                          onNoKb()
                          return
                        }
                        if (knowledgeBases.length === 1) {
                          void onSaveProbe(index, probe, knowledgeBases[0].id)
                          return
                        }
                        setProbeKbPick((prev) => (prev === index ? null : index))
                      }}
                      className="rounded-lg px-2 py-0.5 text-[11px] text-app-muted hover:bg-app-border/15 hover:text-app-text"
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
                          onClick={() => void onSaveProbe(index, probe, kb.id)}
                          className="rounded-full border border-app-border/40 px-2 py-0.5 text-[11px] text-app-muted hover:border-accent/50 hover:text-app-text"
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

      {analysis.gaps.length > 0 && (
        <div className="mb-4">
          <h3 className="mb-2 text-[11px] font-medium uppercase tracking-wide text-app-muted">
            相对 JD 的缺口 · {analysis.gaps.length}
          </h3>
          <ul className="space-y-2">
            {analysis.gaps.map((gap, index) => (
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

      {analysis.strengths.length > 0 && (
        <div>
          <h3 className="mb-2 text-[11px] font-medium uppercase tracking-wide text-app-muted">
            站得住的强项 · {analysis.strengths.length}
          </h3>
          <ul className="space-y-2">
            {analysis.strengths.map((item, index) => {
              const verified = evidenceFoundInResume(item.evidence, resumeText)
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
  )
}
