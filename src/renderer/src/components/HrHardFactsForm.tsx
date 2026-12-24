import { useEffect, useState } from 'react'
import { emptyHrHardFacts } from '@shared/hrCard'
import type { HrHardFacts } from '@shared/types'

interface HrHardFactsFormProps {
  /** 保存成功后回调（可用于将 contextBlock 同步写入开场准备草稿） */
  onSaved?: (result: { facts: HrHardFacts; contextBlock: string; qaCount: number }) => void
}

const FIELD_META: Array<{
  key: keyof Omit<HrHardFacts, 'updatedAt'>
  label: string
  placeholder: string
}> = [
  {
    key: 'expectedSalaryRange',
    label: '期望薪资范围',
    placeholder: '例如：28K-35K * 15，或总包 45W-55W'
  },
  {
    key: 'salaryFloorNote',
    label: '薪资底线口径',
    placeholder: '例如：不低于当前平薪，可看期权与年终结构'
  },
  {
    key: 'earliestStartDate',
    label: '最早到岗时间',
    placeholder: '例如：Offer 后 2 周内到岗 / 1 个月交接期'
  },
  {
    key: 'leavingReason',
    label: '一句话离职原因',
    placeholder: '例如：团队业务收缩，希望寻找更核心的 AI 工程化落地场景'
  },
  {
    key: 'otherOffersStatus',
    label: '目前面试 / Offer 进度',
    placeholder: '例如：已有 1 家终面推进中，更看重贵司技术方向'
  },
  {
    key: 'cityPreference',
    label: 'Base / 换城市意愿',
    placeholder: '例如：优先上海/杭州，核心岗位可考虑远程或搬迁'
  }
]

export default function HrHardFactsForm({ onSaved }: HrHardFactsFormProps): JSX.Element {
  const [facts, setFacts] = useState<HrHardFacts>(emptyHrHardFacts)
  const [saving, setSaving] = useState(false)
  const [statusMsg, setStatusMsg] = useState<string>('')

  useEffect(() => {
    void window.api.hrCard.get().then((res: { facts?: HrHardFacts }) => {
      if (res?.facts) setFacts(res.facts)
    })
  }, [])

  const handleSave = async (): Promise<void> => {
    setSaving(true)
    setStatusMsg('')
    try {
      const res = (await window.api.hrCard.save(facts as unknown as Record<string, unknown>)) as {
        facts: HrHardFacts
        contextBlock: string
        qaCount: number
      }
      setFacts(res.facts)
      setStatusMsg(`已双通道同步：生成 ${res.qaCount} 条标准 Q&A，并更新 HR 口径摘要`)
      onSaved?.(res)
    } catch (error) {
      setStatusMsg(error instanceof Error ? error.message : '保存失败')
    } finally {
      setSaving(false)
    }
  }

  const handleClear = async (): Promise<void> => {
    setSaving(true)
    try {
      const res = (await window.api.hrCard.clear()) as { facts: HrHardFacts }
      setFacts(res.facts)
      setStatusMsg('已清空 HR 硬信息卡')
      onSaved?.({ facts: res.facts, contextBlock: '', qaCount: 0 })
    } finally {
      setSaving(false)
    }
  }

  return (
    <section
      data-testid="hr-hard-facts-form"
      className="rounded-xl border border-app-border/[0.12] bg-app-surface p-4"
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-app-text">HR 硬信息卡（防瞎编）</h3>
          <p className="mt-0.5 text-xs text-app-muted">
            保存后自动双通道注入：生成 6 条标准 Q&amp;A 零延迟命中 + 写入背景摘要供追问引用。
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleClear()}
            className="rounded-lg border border-app-border/[0.14] px-2.5 py-1 text-xs text-app-muted hover:text-app-text disabled:opacity-50"
          >
            清空
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSave()}
            className="rounded-lg bg-accent px-3 py-1 text-xs font-medium text-app-bg hover:opacity-90 disabled:opacity-50"
          >
            {saving ? '保存中...' : '保存并同步'}
          </button>
        </div>
      </div>

      <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2">
        {FIELD_META.map((field) => (
          <label key={field.key} className="block">
            <span className="mb-1 block text-xs font-medium text-app-text">{field.label}</span>
            <input
              type="text"
              value={facts[field.key]}
              onChange={(e) => setFacts((prev) => ({ ...prev, [field.key]: e.target.value }))}
              placeholder={field.placeholder}
              className="w-full rounded-lg border border-app-border/[0.14] bg-app-surface-2 px-3 py-1.5 text-xs text-app-text placeholder:text-app-muted/60 focus:border-accent focus:outline-none"
            />
          </label>
        ))}
      </div>

      {statusMsg && <p className="mt-2.5 text-xs text-status-info">{statusMsg}</p>}
    </section>
  )
}
