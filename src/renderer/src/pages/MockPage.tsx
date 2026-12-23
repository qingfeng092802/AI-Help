import { useMemo } from 'react'
import { selectActiveSession } from '@shared/sessions'
import { useAppStore } from '../lib/store'
import { MockReport } from './mock/MockReport'
import { MockSession } from './mock/MockSession'
import { MockSetup } from './mock/MockSetup'

/**
 * 模拟面试页（三态编排壳层：配置态 -> 沉浸式答题态 -> 复盘报告态）。
 * `selectActiveSession` 只认 `kind='formal'`，因此模拟面试不会推流到提示板。
 */
export default function MockPage(): JSX.Element {
  const sessions = useAppStore((state) => state.sessions)
  const reportId = useAppStore((state) => state.mockReportId)
  const setReportId = useAppStore((state) => state.setMockReportId)

  const activeSession = useMemo(() => selectActiveSession(sessions, 'mock'), [sessions])
  const reportSession = useMemo(
    () => (reportId ? sessions.find((item) => item.id === reportId) ?? null : null),
    [sessions, reportId]
  )

  if (activeSession) {
    return <MockSession session={activeSession} onFinished={(id) => setReportId(id)} />
  }

  if (reportSession) {
    return <MockReport session={reportSession} onRestart={() => setReportId(null)} />
  }

  return <MockSetup onStarted={() => setReportId(null)} />
}
