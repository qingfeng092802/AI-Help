import type React from 'react'

/**
 * 设置类页面的分组与行（提示板页与设置页共用，避免两套视觉）。
 *
 * 视觉对齐远端 v1.3.0 的一级设置页（`Views/SettingsView.xaml` + `Themes/DarkTheme.xaml`）：
 * 那一页**没有卡片**——分组名是一行灰字，下面是裸露的行，行与行之间只有一条极淡的分隔线，
 * 组与组之间是整段留白。行本身是「左边标题（+灰副标），右边控件」的横排。
 *
 * 之前这里是「9 个大卡片，每张卡里再竖排一堆字段」，所以整页拉到 5000 多像素、
 * 一眼看过去全是框。改成行式之后同样的信息量会紧凑很多。
 *
 * 两种行都保留：
 *  - `Row`：短控件（开关 / 分段选择 / 下拉 / 按钮 / 数值）走横排，一眼扫完；
 *  - `Field`：全宽控件（API 地址、Key、textarea）没法塞进右栏，退回竖排，
 *    但不套卡片、照样吃同一条分隔线，视觉上仍是同一个列表。
 */
export function Section({
  title,
  description,
  testId,
  children
}: {
  title: string
  description?: string
  testId?: string
  children: React.ReactNode
}): JSX.Element {
  return (
    <section className="mb-8" data-testid={testId}>
      <h2 className="mb-1 text-[13px] font-semibold text-app-text/85">{title}</h2>
      {description && (
        <p className="mb-2.5 text-xs leading-relaxed text-app-muted">{description}</p>
      )}
      <div className="divide-y divide-app-border/[0.07] border-t border-app-border/[0.07]">
        {children}
      </div>
    </section>
  )
}

/** 横排一行：左侧标题 + 灰色副标，右侧控件。用于短控件。 */
export function Row({
  label,
  hint,
  children
}: {
  label: string
  hint?: string
  children: React.ReactNode
}): JSX.Element {
  return (
    <div className="flex items-center justify-between gap-8 py-3.5">
      <div className="min-w-0 flex-1">
        <div className="text-[14px] font-medium leading-5 text-app-text">{label}</div>
        {hint && <p className="mt-1 text-xs leading-relaxed text-app-muted">{hint}</p>}
      </div>
      <div className="flex shrink-0 items-center gap-3">{children}</div>
    </div>
  )
}

/** 竖排一行：标签在上、全宽控件在下。用于塞不进右栏的长控件。 */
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
    <div className="py-3.5">
      <div className="mb-2 text-[14px] font-medium leading-5 text-app-text">{label}</div>
      {children}
      {hint && <p className="mt-1.5 text-xs leading-relaxed text-app-muted">{hint}</p>}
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
      className={`relative h-6 w-10 shrink-0 rounded-full transition-colors duration-150 ${
        on ? 'bg-accent' : 'bg-app-border/20'
      }`}
    >
      <span
        className={`absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white shadow-sm transition-transform duration-150 ${
          on ? 'translate-x-4' : 'translate-x-0'
        }`}
      />
    </button>
  )
}