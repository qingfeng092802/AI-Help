import { createHash } from 'node:crypto'
import { buildSystemPrompt, FOLLOW_UP_HANDLING } from '../../src/main/ai/prompts'
import type { KnowledgeBase } from '../../src/shared/types'

const FRONTEND_CONTEXT = [
  '目标岗位：前端工程师（自研 AI 产品+全栈培养路线）',
  '岗位描述（JD）：\n负责公司核心 AI 产品、业务系统的前端设计开发。熟练使用 React 或 Vue，关注交互细节和用户体验。',
  '候选人简历：\n精通 Python 3.12、LangGraph、FastAPI 异步后端与 SSE，沉淀 2774 条 pytest 用例。',
  '公司名称：比特鹰（深圳）科技有限公司'
].join('\n\n')

const KB: KnowledgeBase[] = [{
  id: 'kb1', name: '测试库', desc: '', createdAt: 1, updatedAt: 1,
  entries: [{ id: 'e1', title: '首屏性能', content: '把首屏渲染从 3.2 秒压到 1.1 秒，主要是路由级代码分割和图片懒加载。', source: 'resume', createdAt: 1, updatedAt: 1, isEnabled: true }]
} as KnowledgeBase]

function prefixOf(prompt: string): string {
  const at = prompt.lastIndexOf(FOLLOW_UP_HANDLING)
  return at > 0 ? prompt.slice(0, at + FOLLOW_UP_HANDLING.length) : ''
}
const sha = (t: string) => createHash('sha256').update(t, 'utf8').digest('hex')
const out: Record<string, { len: number; sha: string }> = {}
for (const questionType of ['technical', 'behavioral', 'design', 'intro', 'general'] as const) {
  const p = prefixOf(buildSystemPrompt({ context: FRONTEND_CONTEXT, knowledgeBases: KB, activeIDs: ['kb1'], questionType }))
  out[questionType] = { len: p.length, sha: sha(p) }
}
console.log(JSON.stringify(out, null, 2))
