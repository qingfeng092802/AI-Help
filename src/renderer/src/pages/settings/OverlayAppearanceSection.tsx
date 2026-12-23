import type { AppSettings } from '@shared/types'
import { Row, Section, Toggle } from '../../components/SettingsSection'
import { normalizeHexInput } from './settingsShared'

interface DraftControl<T> {
  value: T
  setValue: (next: T) => void
  flush: () => void
}

interface OverlayAppearanceSectionProps {
  settings: AppSettings
  titleFontDraft: DraftControl<number>
  bodyFontDraft: DraftControl<number>
  opacityDraft: DraftControl<number>
  visibilityDraft: DraftControl<number>
  autoHideDraft: DraftControl<number>
  overlayWidthDraft: DraftControl<number>
  overlayHeightDraft: DraftControl<number>
  silenceDraft: DraftControl<number>
  bgColorInput: string
  setBgColorInput: (v: string) => void
  textColorInput: string
  setTextColorInput: (v: string) => void
  commitColor: (
    raw: string,
    key: 'overlayBgColor' | 'overlayTextColor',
    fallback: string
  ) => void
  scheduleColorCommit: (
    raw: string,
    key: 'overlayBgColor' | 'overlayTextColor',
    fallback: string
  ) => void
  patch: (value: Record<string, unknown>) => Promise<void>
  showToast: (text: string, type: 'success' | 'error') => void
}

export function OverlayAppearanceSection({
  settings,
  titleFontDraft,
  bodyFontDraft,
  opacityDraft,
  visibilityDraft,
  autoHideDraft,
  overlayWidthDraft,
  overlayHeightDraft,
  silenceDraft,
  bgColorInput,
  setBgColorInput,
  textColorInput,
  setTextColorInput,
  commitColor,
  scheduleColorCommit,
  patch,
  showToast
}: OverlayAppearanceSectionProps): JSX.Element {
  return (
    <div id="settings-cat-overlay" className="scroll-mt-6">
      <Section title="外观">
        <Row
          label="界面语言"
          hint="暂未生效：界面文案目前固定为简体中文。多语言需要把各页面文案与主进程返回的提示统一改为查表，属于独立改造，尚未接入。"
        >
          <div className="segmented opacity-60">
            {(
              [
                ['zh', '简体中文'],
                ['en', 'English']
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                disabled
                aria-disabled="true"
                title="暂未生效"
                data-active={settings.language === value}
                className="segmented-item cursor-not-allowed"
              >
                {label}
              </button>
            ))}
          </div>
        </Row>
        <Row label="主题">
          <div className="segmented">
            {(
              [
                ['dark', '深色'],
                ['light', '浅色'],
                ['system', '跟随系统']
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                data-active={settings.theme === value}
                className="segmented-item"
                onClick={() => void patch({ theme: value })}
              >
                {label}
              </button>
            ))}
          </div>
        </Row>
      </Section>

      <Section title="提示板外观" description="外观与尺寸；屏幕共享隐藏、兼容模式与副屏已移到左侧「提示板」">
        <Row label="问题标题字号" hint="题目只用来定位，建议保持偏小">
          <input
            type="range"
            min={11}
            max={20}
            step={1}
            data-testid="settings-title-font-size"
            className="w-[220px]"
            value={titleFontDraft.value}
            onChange={(event) => titleFontDraft.setValue(Number(event.target.value))}
            onPointerUp={titleFontDraft.flush}
            onBlur={titleFontDraft.flush}
          />
          <span
            className="w-14 text-right font-mono text-[13px] tabular-nums text-app-muted"
            data-testid="settings-title-font-size-value"
          >
            {titleFontDraft.value} px
          </span>
        </Row>

        <Row label="正文字号">
          <input
            type="range"
            min={14}
            max={28}
            step={1}
            data-testid="settings-body-font-size"
            className="w-[220px]"
            value={bodyFontDraft.value}
            onChange={(event) => bodyFontDraft.setValue(Number(event.target.value))}
            onPointerUp={bodyFontDraft.flush}
            onBlur={bodyFontDraft.flush}
          />
          <span
            className="w-14 text-right font-mono text-[13px] tabular-nums text-app-muted"
            data-testid="settings-body-font-size-value"
          >
            {bodyFontDraft.value} px
          </span>
        </Row>

        <Row label="不透明度">
          <input
            type="range"
            min={0.5}
            max={1}
            step={0.02}
            className="w-[220px]"
            value={opacityDraft.value}
            onChange={(event) => opacityDraft.setValue(Number(event.target.value))}
            onPointerUp={opacityDraft.flush}
            onBlur={opacityDraft.flush}
          />
          <span className="w-14 text-right font-mono text-[13px] tabular-nums text-app-muted">
            {Math.round(opacityDraft.value * 100)}%
          </span>
        </Row>

        <Row
          label="显示强度"
          hint="与不透明度相乘：想把提示板压得更淡又不改基础透明度时用；0% 完全不显示（共享屏幕时彻底抹掉），拖回去即可恢复"
        >
          <input
            type="range"
            min={0}
            max={1}
            step={0.02}
            className="w-[220px]"
            value={visibilityDraft.value}
            onChange={(event) => visibilityDraft.setValue(Number(event.target.value))}
            onPointerUp={visibilityDraft.flush}
            onBlur={visibilityDraft.flush}
          />
          <span className="w-14 text-right font-mono text-[13px] tabular-nums text-app-muted">
            {Math.round(visibilityDraft.value * 100)}%
          </span>
        </Row>

        <Row
          label="闲置淡出"
          hint="停手一段时间后把提示板压到 15%，鼠标一动或新答案进来立即恢复；流式输出期间不淡。0 = 关闭"
        >
          <input
            type="range"
            min={0}
            max={120}
            step={5}
            className="w-[220px]"
            value={autoHideDraft.value}
            onChange={(event) => autoHideDraft.setValue(Number(event.target.value))}
            onPointerUp={autoHideDraft.flush}
            onBlur={autoHideDraft.flush}
          />
          <span className="w-16 text-right font-mono text-[13px] tabular-nums text-app-muted">
            {autoHideDraft.value > 0 ? `${autoHideDraft.value} 秒` : '关闭'}
          </span>
        </Row>

        <Row label="宽度" hint="也可以直接拖动提示板右下角的手柄调整">
          <input
            type="range"
            min={360}
            max={1100}
            step={10}
            className="w-[220px]"
            value={overlayWidthDraft.value}
            onChange={(event) => {
              const width = Number(event.target.value)
              overlayWidthDraft.setValue(width)
              void window.api.overlay.resizeTo(width, overlayHeightDraft.value)
            }}
            onPointerUp={overlayWidthDraft.flush}
            onBlur={overlayWidthDraft.flush}
          />
          <span className="w-14 text-right font-mono text-[13px] tabular-nums text-app-muted">
            {overlayWidthDraft.value} px
          </span>
        </Row>

        <Row label="高度">
          <input
            type="range"
            min={160}
            max={900}
            step={10}
            className="w-[220px]"
            value={overlayHeightDraft.value}
            onChange={(event) => {
              const height = Number(event.target.value)
              overlayHeightDraft.setValue(height)
              void window.api.overlay.resizeTo(overlayWidthDraft.value, height)
            }}
            onPointerUp={overlayHeightDraft.flush}
            onBlur={overlayHeightDraft.flush}
          />
          <span className="w-14 text-right font-mono text-[13px] tabular-nums text-app-muted">
            {overlayHeightDraft.value} px
          </span>
        </Row>

        <Row label="尺寸重置">
          <button
            type="button"
            className="btn-secondary"
            onClick={() => {
              overlayWidthDraft.setValue(620)
              overlayHeightDraft.setValue(260)
              overlayWidthDraft.flush()
              overlayHeightDraft.flush()
              void window.api.overlay.resizeTo(620, 260)
              showToast('提示板尺寸已恢复默认', 'success')
            }}
          >
            恢复默认尺寸（620 × 260）
          </button>
        </Row>

        <Row label="提示板底色" hint="默认 #000000；只改色调，透明度仍由上面那条控制">
          <input
            type="color"
            className="h-8 w-10 cursor-pointer rounded border border-app-border bg-transparent"
            value={normalizeHexInput(bgColorInput) ?? '#000000'}
            onChange={(event) => {
              const next = event.target.value.toUpperCase()
              setBgColorInput(next)
              scheduleColorCommit(next, 'overlayBgColor', '#000000')
            }}
            onBlur={() => commitColor(bgColorInput, 'overlayBgColor', '#000000')}
          />
          <input
            className="input w-[110px] font-mono"
            spellCheck={false}
            value={bgColorInput}
            onChange={(event) => {
              const next = event.target.value
              setBgColorInput(next)
              const normalized = normalizeHexInput(next)
              if (normalized) void patch({ overlayBgColor: normalized })
            }}
            onBlur={() => commitColor(bgColorInput, 'overlayBgColor', '#000000')}
          />
        </Row>

        <Row label="提示板文字色" hint="默认 #FFFFFF">
          <input
            type="color"
            className="h-8 w-10 cursor-pointer rounded border border-app-border bg-transparent"
            value={normalizeHexInput(textColorInput) ?? '#FFFFFF'}
            onChange={(event) => {
              const next = event.target.value.toUpperCase()
              setTextColorInput(next)
              scheduleColorCommit(next, 'overlayTextColor', '#FFFFFF')
            }}
            onBlur={() => commitColor(textColorInput, 'overlayTextColor', '#FFFFFF')}
          />
          <input
            className="input w-[110px] font-mono"
            spellCheck={false}
            value={textColorInput}
            onChange={(event) => {
              const next = event.target.value
              setTextColorInput(next)
              const normalized = normalizeHexInput(next)
              if (normalized) void patch({ overlayTextColor: normalized })
            }}
            onBlur={() => commitColor(textColorInput, 'overlayTextColor', '#FFFFFF')}
          />
        </Row>

        <Row
          label="仅答案模式"
          hint="只给能直接念出口的答案，不展开「解析 / 思路 / 为什么」。适合追问与快问快答；原理题建议关闭。"
        >
          <Toggle
            on={Boolean(settings.answerOnlyMode)}
            onChange={() => void patch({ answerOnlyMode: !settings.answerOnlyMode })}
            label="切换仅答案模式"
          />
        </Row>

        <Row label="静音判定时长" hint="连续静音超过该时长后，提示板会显示「转写中」">
          <input
            type="range"
            min={2}
            max={20}
            step={1}
            className="w-[220px]"
            value={silenceDraft.value}
            onChange={(event) => silenceDraft.setValue(Number(event.target.value))}
            onPointerUp={silenceDraft.flush}
            onBlur={silenceDraft.flush}
          />
          <span className="w-10 text-right font-mono text-[13px] tabular-nums text-app-muted">
            {silenceDraft.value}s
          </span>
        </Row>
      </Section>
    </div>
  )
}
