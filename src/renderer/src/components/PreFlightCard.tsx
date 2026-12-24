import { useState } from 'react'
import type { ProctorHit } from '@shared/proctorDetector'

interface PreFlightCheckItem {
  id: 'audio' | 'asr' | 'api' | 'stealth'
  label: string
  status: 'ok' | 'warn' | 'fail'
  detail: string
  latencyMs?: number
}

interface StealthVerifyResult {
  testCode: string
  thumbnailDataUrl: string
  zoomTip: string
  capturedAt: number
}

const STATUS_BADGE: Record<PreFlightCheckItem['status'], string> = {
  ok: 'bg-status-success/15 text-status-success',
  warn: 'bg-status-warning/15 text-status-warning',
  fail: 'bg-status-danger/15 text-status-danger'
}

const STATUS_LABEL: Record<PreFlightCheckItem['status'], string> = {
  ok: '通过',
  warn: '注意',
  fail: '失败'
}

/**
 * B2-4：战前 4 项一键自检 + Stealth 抓屏验证 + 监考软件善意预警。
 */
export default function PreFlightCard(): JSX.Element {
  const [checks, setChecks] = useState<PreFlightCheckItem[]>([])
  const [proctorHits, setProctorHits] = useState<ProctorHit[]>([])
  const [stealthResult, setStealthResult] = useState<StealthVerifyResult | null>(null)
  const [running, setRunning] = useState(false)
  const [verifyingStealth, setVerifyingStealth] = useState(false)

  const handleRunPreflight = async (): Promise<void> => {
    setRunning(true)
    try {
      const [preflightRes, proctorRes] = await Promise.all([
        window.api.stealth.preflight() as Promise<{ checks?: PreFlightCheckItem[] }>,
        window.api.stealth.proctorCheck() as Promise<{ hits?: ProctorHit[] }>
      ])
      setChecks(preflightRes?.checks ?? [])
      setProctorHits(proctorRes?.hits ?? [])
    } finally {
      setRunning(false)
    }
  }

  const handleVerifyStealth = async (): Promise<void> => {
    setVerifyingStealth(true)
    try {
      const res = (await window.api.stealth.verify()) as StealthVerifyResult
      setStealthResult(res)
    } finally {
      setVerifyingStealth(false)
    }
  }

  return (
    <section
      data-testid="preflight-card"
      className="rounded-xl border border-app-border/[0.12] bg-app-surface p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-app-text">战前 4 项自检与 Stealth 核验</h3>
          <p className="mt-0.5 text-xs text-app-muted">
            15 秒核验音频捕获、ASR 配置、模型 API 延迟、防截屏状态与监考进程提醒。
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            disabled={verifyingStealth}
            onClick={() => void handleVerifyStealth()}
            className="rounded-lg border border-app-border/[0.16] px-2.5 py-1 text-xs text-app-text hover:bg-app-surface-2 disabled:opacity-50"
          >
            {verifyingStealth ? '抓屏中...' : '一键 Stealth 自检'}
          </button>
          <button
            type="button"
            disabled={running}
            onClick={() => void handleRunPreflight()}
            className="rounded-lg bg-accent px-3 py-1 text-xs font-medium text-app-bg hover:opacity-90 disabled:opacity-50"
          >
            {running ? '检测中...' : '开始战前自检'}
          </button>
        </div>
      </div>

      {proctorHits.length > 0 && (
        <div
          role="alert"
          className="mt-3 rounded-lg border border-status-warning/50 bg-status-warning/10 p-3 text-xs text-status-warning"
        >
          <div className="font-semibold">检测到监考/锁屏客户端正在运行</div>
          <ul className="mt-1 list-disc pl-4">
            {proctorHits.map((hit) => (
              <li key={hit.processName}>
                {hit.label}（{hit.processName}）：{hit.advice}
              </li>
            ))}
          </ul>
        </div>
      )}

      {checks.length > 0 && (
        <div className="mt-3 grid grid-cols-1 gap-2 md:grid-cols-2">
          {checks.map((item) => (
            <div
              key={item.id}
              className="flex items-start justify-between gap-2 rounded-lg border border-app-border/[0.1] bg-app-surface-2/60 p-2.5"
            >
              <div className="min-w-0 flex-1">
                <div className="text-xs font-medium text-app-text">{item.label}</div>
                <div className="mt-0.5 text-[11px] text-app-muted">{item.detail}</div>
              </div>
              <span
                className={`shrink-0 rounded px-1.5 py-0.5 text-[11px] font-medium tabular-nums ${STATUS_BADGE[item.status]}`}
              >
                {STATUS_LABEL[item.status]}
              </span>
            </div>
          ))}
        </div>
      )}

      {stealthResult && (
        <div className="mt-3 rounded-lg border border-app-border/[0.14] bg-app-surface-2/70 p-3">
          <div className="flex items-center justify-between text-xs">
            <span className="font-medium text-app-text">
              Stealth 抓屏核验码：<code className="rounded bg-app-surface px-1.5 py-0.5 tabular-nums text-accent">{stealthResult.testCode}</code>
            </span>
            <span className="text-[11px] text-app-muted">若下方系统截图中看不到提示板，即防截屏生效</span>
          </div>
          {stealthResult.thumbnailDataUrl && (
            <img
              src={stealthResult.thumbnailDataUrl}
              alt="系统屏幕捕获预览"
              className="mt-2 max-h-40 w-full rounded-lg border border-app-border/[0.12] object-contain bg-black"
            />
          )}
          <p className="mt-2 text-[11px] text-status-info">{stealthResult.zoomTip}</p>
        </div>
      )}
    </section>
  )
}
