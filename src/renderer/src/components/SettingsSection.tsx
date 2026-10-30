import type React from 'react'

/** 设置类页面的分组卡片（提示板页与设置页共用，避免两套视觉） */
export function Section({
  title,
  description,
  children
}: {
  title: string
  description?: string
  children: React.ReactNode
}): JSX.Element {
  return (
    <section className="card mb-4">
      <h2 className="text-base font-semibold">{title}</h2>
      {description && <p className="mt-1 text-xs text-app-muted">{description}</p>}
      <div className="mt-4">{children}</div>
    </section>
  )
}

/** 一行设置项：左侧标签 + 控件 + 可选说明 */
export function Field({
  label,
  children,
  hint
}: {
  label: string
  children: React.ReactNode
  hint?: string
}): JSX.Element {
  return (
    <div className="mb-3.5 last:mb-0">
      <label className="label">{label}</label>
      {children}
      {hint && <p className="mt-1.5 text-[11px] leading-relaxed text-app-muted">{hint}</p>}
    </div>
  )
}

/** 开关按钮（设置页与提示板页共用同一套外观） */
export function Toggle({
  on,
  onChange,
  label
}: {
  on: boolean
  onChange: () => void
  label?: string
}): JSX.Element {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={on}
      onClick={onChange}
      className={`relative h-7 w-12 rounded-full transition-colors ${
        on ? 'bg-accent' : 'bg-app-border/20'
      }`}
    >
      <span
        className={`absolute top-1 h-5 w-5 rounded-full bg-white transition-all ${
          on ? 'left-6' : 'left-1'
        }`}
      />
    </button>
  )
}

