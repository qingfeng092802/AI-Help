import { collectRecentRecapContext, parseRecapThreeLines } from '../../../shared/recap'
import { callAIModel } from '../../ai'
import { services, writeDiagLog } from '../../container'
import { currentAPIConfig } from '../../services/configBuilder'
import { broadcastToAll } from '../../windows'
import { handleTyped } from '../typedIpc'

const RECAP_SYSTEM_PROMPT =
  '你是面试现场的极简前情回顾助手。根据最近 3-5 分钟的对话片段，严格输出 3 行超短回顾（每行不超过 28 字，不要输出其他任何多余文字）：\n' +
  '他最初问：<一句话概括面试官原问题>\n' +
  '你刚才说到：<一句话概括候选人刚讲到的点>\n' +
  '还没答的点：<一句话指出尚未覆盖的核心追问点或量化结果>'

export function registerRecapHandlers(): void {
  handleTyped('recap:generate', async (_event, sessionId: string) => {
    const sessions = services.database.listSessions()
    const session = sessions.find((s) => s.id === String(sessionId ?? ''))
    const context = collectRecentRecapContext(session)
    if (!context) {
      return {
        ok: false,
        error: '最近 5 分钟暂无可用对话记录，暂无需回顾'
      }
    }

    const raw = await callAIModel(currentAPIConfig(services), RECAP_SYSTEM_PROMPT, context, 220)
    const recap = parseRecapThreeLines(raw)
    broadcastToAll('overlay:recap', recap)
    writeDiagLog(`[recap] generated asked=${JSON.stringify(recap.originallyAsked.slice(0, 30))}`)
    return { ok: true, recap }
  })
}
