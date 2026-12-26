import { useCallback, useEffect, useRef, useState } from 'react'
import { shouldDim } from '@shared/overlayIdle'
import type { AppSettings } from '@shared/types'
import { applyThemeToDom, watchSystemTheme } from '../../lib/theme'

/** 归一化一个 HEX 色值；非法输入回退到 fallback */
export function normalizeHexColor(value: unknown, fallback: string): string {
  if (typeof value !== 'string') return fallback
  const trimmed = value.trim()
  if (/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(trimmed)) return trimmed.toUpperCase()
  return fallback
}

/** #RRGGBB → "r g b"（供 `--app-text` 这类 RGB 三元组变量使用） */
export function hexToRgbTriplet(hex: string): string {
  const clean = hex.replace('#', '')
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((char) => char + char)
          .join('')
      : clean
  return [
    parseInt(full.slice(0, 2), 16),
    parseInt(full.slice(2, 4), 16),
    parseInt(full.slice(4, 6), 16)
  ].join(' ')
}

/** #RRGGBB + 透明度 → rgba()，用于提示板底色 */
export function hexToRgba(hex: string, alpha: number): string {
  const [r, g, b] = hexToRgbTriplet(hex).split(' ').map(Number)
  return `rgba(${r}, ${g}, ${b}, ${alpha})`
}

export interface OverlaySettingsState {
  fontSize: number
  titleFont: number
  opacity: number
  overlayBgColor: string
  overlayTextColor: string
  overlayVisibility: number
  autoHideSeconds: number
  dimmed: boolean
  candidateContextEnabled: boolean
  answerOnlyMode: boolean
}

/**
 * 提示板设置同步、主题监听与闲置淡出状态。
 * 从 OverlayApp 抽离，避免设置变更逻辑与音频/AI 流式状态耦合。
 */
export function useOverlaySettings(params: {
  answer: string
  streaming: boolean
}): OverlaySettingsState {
  const { answer, streaming } = params

  const [fontSize, setFontSize] = useState(18)
  const [titleFont, setTitleFont] = useState(14)
  const [opacity, setOpacity] = useState(0.55)
  const [overlayBgColor, setOverlayBgColor] = useState('#000000')
  const [overlayTextColor, setOverlayTextColor] = useState('#FFFFFF')
  const [overlayVisibility, setOverlayVisibility] = useState(1)
  const [autoHideSeconds, setAutoHideSeconds] = useState(0)
  const [dimmed, setDimmed] = useState(false)
  const [candidateContextEnabled, setCandidateContextEnabled] = useState(false)
  const [answerOnlyMode, setAnswerOnlyMode] = useState(false)

  const lastActivityRef = useRef(Date.now())
  const themeRef = useRef<AppSettings['theme']>('dark')

  const applySettingsToView = useCallback((settings: AppSettings): void => {
    themeRef.current = settings.theme
    applyThemeToDom(settings.theme)
    setFontSize(settings.overlayBodyFontSize ?? settings.overlayFontSize ?? 18)
    setTitleFont(settings.overlayTitleFontSize ?? 14)
    setOpacity(settings.overlayOpacity)
    setOverlayBgColor(normalizeHexColor(settings.overlayBgColor, '#000000'))
    setOverlayTextColor(normalizeHexColor(settings.overlayTextColor, '#FFFFFF'))
    setOverlayVisibility(Math.max(0, Math.min(1, Number(settings.overlayVisibility ?? 1))))
    setAutoHideSeconds(Math.max(0, Math.min(600, Number(settings.overlayAutoHideSeconds ?? 0))))
    setCandidateContextEnabled(Boolean(settings.captureCandidateAnswerContext))
    setAnswerOnlyMode(Boolean(settings.answerOnlyMode))
  }, [])

  useEffect(() => {
    void window.api.settings.get().then(applySettingsToView)
  }, [applySettingsToView])

  useEffect(() => {
    const unsubSettings = window.api.subscribe('settings:changed', () => {
      void window.api.settings.get().then(applySettingsToView)
    })
    const unwatchTheme = watchSystemTheme(() => themeRef.current)
    return () => {
      unsubSettings()
      unwatchTheme()
    }
  }, [applySettingsToView])

  useEffect(() => {
    lastActivityRef.current = Date.now()
    setDimmed(false)
  }, [answer, streaming])

  useEffect(() => {
    if (autoHideSeconds <= 0) {
      setDimmed(false)
      return
    }
    const bump = (): void => {
      lastActivityRef.current = Date.now()
      setDimmed(false)
    }
    window.addEventListener('mousemove', bump)
    window.addEventListener('pointerdown', bump)
    const timer = window.setInterval(() => {
      setDimmed(
        shouldDim({
          now: Date.now(),
          lastActivity: lastActivityRef.current,
          autoHideSeconds,
          streaming
        })
      )
    }, 1000)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('mousemove', bump)
      window.removeEventListener('pointerdown', bump)
    }
  }, [autoHideSeconds, streaming])

  return {
    fontSize,
    titleFont,
    opacity,
    overlayBgColor,
    overlayTextColor,
    overlayVisibility,
    autoHideSeconds,
    dimmed,
    candidateContextEnabled,
    answerOnlyMode
  }
}
