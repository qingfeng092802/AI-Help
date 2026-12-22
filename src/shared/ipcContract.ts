/**
 * IPC 契约常量单一真相源（主进程护栏、预加载桥、测试共用）。
 */

export const MAX_TURN_TEXT = 20_000

export const SESSION_WRITABLE_KEYS = new Set([
  'title',
  'role',
  'context',
  'activeKBIds',
  'endedAt',
  'overallScore',
  'summaryFeedback',
  'strengthsText',
  'improvementsText'
])

export const TURN_WRITABLE_KEYS = new Set([
  'answer',
  'score',
  'feedback',
  'suggestedAnswer',
  'dimensions',
  'speakerLabel',
  'category',
  'supersededAnswers',
  'kbMatched',
  'kbImported',
  'shadowCorrection'
])

export const TURN_TEXT_KEYS = new Set(['answer', 'feedback', 'suggestedAnswer'])

export const ALLOWED_SECRET_KEYS = new Set<string>([
  'asr-volcano-api-key',
  'asr-volcano-app-key',
  'asr-volcano-access-key',
  'asr-whisper-api-key',
  'search-api-key-deepseek'
])
