import { randomUUID } from 'crypto'
import fs from 'fs'
import path from 'path'
import { emptyHrHardFacts, normalizeHrHardFacts } from '../../shared/hrCard'
import type { CustomMockQuestion } from '../../shared/mockAnalytics'
import { normalizeStarStory } from '../../shared/storyBank'
import type { HrHardFacts, InterviewGoal, StarStory } from '../../shared/types'
import { logger } from '../logger'

const HR_CARD_FILE = 'hr-card.json'
const STORY_BANK_FILE = 'story-bank.json'
const GOALS_FILE = 'goals.json'
const CUSTOM_QUESTIONS_FILE = 'custom-questions.json'

function readJsonSafe<T>(filePath: string, fallback: T): T {
  try {
    if (!fs.existsSync(filePath)) return fallback
    const raw = fs.readFileSync(filePath, 'utf8')
    return JSON.parse(raw) as T
  } catch (error) {
    logger.warn(`[v3-store] 读取 ${path.basename(filePath)} 失败，已使用默认值:`, error)
    return fallback
  }
}

function writeJsonAtomic(filePath: string, data: unknown): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  const tmpPath = `${filePath}.${process.pid}.tmp`
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8')
  fs.renameSync(tmpPath, filePath)
}

/* ============================== HR 硬信息卡 ============================== */

export function loadHrCard(dataDir: string): HrHardFacts {
  const raw = readJsonSafe<Partial<HrHardFacts> | null>(path.join(dataDir, HR_CARD_FILE), null)
  return raw ? normalizeHrHardFacts(raw) : emptyHrHardFacts()
}

export function saveHrCard(dataDir: string, input: Partial<HrHardFacts>): HrHardFacts {
  const normalized = normalizeHrHardFacts({ ...input, updatedAt: Date.now() })
  writeJsonAtomic(path.join(dataDir, HR_CARD_FILE), normalized)
  return normalized
}

export function clearHrCard(dataDir: string): HrHardFacts {
  const empty = emptyHrHardFacts()
  writeJsonAtomic(path.join(dataDir, HR_CARD_FILE), empty)
  return empty
}

/* ============================== STAR 故事库 ============================== */

export function loadStarStories(dataDir: string): StarStory[] {
  const raw = readJsonSafe<unknown>(path.join(dataDir, STORY_BANK_FILE), [])
  if (!Array.isArray(raw)) return []
  return raw
    .filter((item): item is Partial<StarStory> & { id: string } =>
      Boolean(item && typeof item === 'object' && typeof (item as { id?: unknown }).id === 'string')
    )
    .map((item) => normalizeStarStory(item, item.updatedAt ?? Date.now()))
    .sort((a, b) => b.updatedAt - a.updatedAt)
}

export function upsertStarStory(
  dataDir: string,
  input: Partial<StarStory> & { id?: string }
): StarStory {
  const stories = loadStarStories(dataDir)
  const id = input.id?.trim() || randomUUID()
  const next = normalizeStarStory({ ...input, id, updatedAt: Date.now() })
  const idx = stories.findIndex((s) => s.id === id)
  if (idx >= 0) {
    stories[idx] = next
  } else {
    stories.unshift(next)
  }
  writeJsonAtomic(path.join(dataDir, STORY_BANK_FILE), stories)
  return next
}

export function deleteStarStory(dataDir: string, id: string): boolean {
  const stories = loadStarStories(dataDir)
  const filtered = stories.filter((s) => s.id !== id)
  if (filtered.length === stories.length) return false
  writeJsonAtomic(path.join(dataDir, STORY_BANK_FILE), filtered)
  return true
}

/* ============================== Goal 岗位空间 ============================== */

export function loadGoals(dataDir: string): InterviewGoal[] {
  const raw = readJsonSafe<unknown>(path.join(dataDir, GOALS_FILE), [])
  if (!Array.isArray(raw)) return []
  return raw
    .filter((item): item is InterviewGoal =>
      Boolean(item && typeof item === 'object' && typeof (item as { id?: unknown }).id === 'string')
    )
    .sort((a, b) => b.updatedAt - a.updatedAt)
}

export function createGoal(
  dataDir: string,
  input: { company: string; role: string; inheritRounds?: number; notes?: string }
): InterviewGoal {
  const goals = loadGoals(dataDir)
  const now = Date.now()
  const goal: InterviewGoal = {
    id: randomUUID(),
    company: String(input.company ?? '').trim() || '未命名公司',
    role: String(input.role ?? '').trim() || '目标岗位',
    inheritRounds: Math.max(0, Math.min(5, Number(input.inheritRounds ?? 2))),
    notes: String(input.notes ?? '').trim() || undefined,
    createdAt: now,
    updatedAt: now
  }
  goals.unshift(goal)
  writeJsonAtomic(path.join(dataDir, GOALS_FILE), goals)
  return goal
}

export function updateGoal(
  dataDir: string,
  id: string,
  patch: Partial<Pick<InterviewGoal, 'company' | 'role' | 'inheritRounds' | 'notes'>>
): InterviewGoal | null {
  const goals = loadGoals(dataDir)
  const idx = goals.findIndex((g) => g.id === id)
  if (idx < 0) return null
  const current = goals[idx]
  const next: InterviewGoal = {
    ...current,
    company: patch.company !== undefined ? String(patch.company).trim() || current.company : current.company,
    role: patch.role !== undefined ? String(patch.role).trim() || current.role : current.role,
    inheritRounds:
      patch.inheritRounds !== undefined
        ? Math.max(0, Math.min(5, Number(patch.inheritRounds)))
        : current.inheritRounds,
    notes: patch.notes !== undefined ? String(patch.notes).trim() || undefined : current.notes,
    updatedAt: Date.now()
  }
  goals[idx] = next
  writeJsonAtomic(path.join(dataDir, GOALS_FILE), goals)
  return next
}

export function deleteGoal(dataDir: string, id: string): boolean {
  const goals = loadGoals(dataDir)
  const filtered = goals.filter((g) => g.id !== id)
  if (filtered.length === goals.length) return false
  writeJsonAtomic(path.join(dataDir, GOALS_FILE), filtered)
  return true
}

export function loadCustomQuestions(dataDir: string): CustomMockQuestion[] {
  const list = readJsonSafe<CustomMockQuestion[]>(path.join(dataDir, CUSTOM_QUESTIONS_FILE), [])
  return Array.isArray(list) ? list : []
}

export function upsertCustomQuestion(
  dataDir: string,
  input: { id?: string; question: string; tags?: string[] }
): CustomMockQuestion {
  const list = loadCustomQuestions(dataDir)
  const now = Date.now()
  const existingIdx = input.id ? list.findIndex((item) => item.id === input.id) : -1
  const existing = existingIdx >= 0 ? list[existingIdx] : null
  const tags = Array.isArray(input.tags)
    ? input.tags.map((t) => String(t ?? '').trim()).filter(Boolean)
    : existing?.tags ?? []
  const item: CustomMockQuestion = {
    id: existing ? existing.id : input.id || randomUUID(),
    question: String(input.question ?? '').trim(),
    tags,
    bestScore: existing?.bestScore ?? null,
    lastScore: existing?.lastScore ?? null,
    lastAskedAt: existing?.lastAskedAt ?? null,
    deletedAt: null,
    createdAt: existing ? existing.createdAt : now,
    updatedAt: now
  }
  if (existingIdx >= 0) {
    list[existingIdx] = item
  } else {
    list.unshift(item)
  }
  writeJsonAtomic(path.join(dataDir, CUSTOM_QUESTIONS_FILE), list)
  return item
}

export function softDeleteCustomQuestion(dataDir: string, id: string): boolean {
  const list = loadCustomQuestions(dataDir)
  const idx = list.findIndex((item) => item.id === id)
  if (idx < 0) return false
  list[idx] = { ...list[idx], deletedAt: Date.now(), updatedAt: Date.now() }
  writeJsonAtomic(path.join(dataDir, CUSTOM_QUESTIONS_FILE), list)
  return true
}

export function restoreCustomQuestion(dataDir: string, id: string): boolean {
  const list = loadCustomQuestions(dataDir)
  const idx = list.findIndex((item) => item.id === id)
  if (idx < 0) return false
  list[idx] = { ...list[idx], deletedAt: null, updatedAt: Date.now() }
  writeJsonAtomic(path.join(dataDir, CUSTOM_QUESTIONS_FILE), list)
  return true
}
