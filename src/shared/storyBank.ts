import { segmentForSearch } from './kbMatch'
import type { KnowledgeBase, KnowledgeEntry, StarStory } from './types'

export const STAR_STORY_KB_ID = 'v3-star-story-bank'
export const STAR_STORY_KB_NAME = 'STAR 故事库'

export function normalizeStarStory(
  input: Partial<StarStory> & { id: string },
  now = Date.now()
): StarStory {
  const tags = Array.isArray(input.tags)
    ? [...new Set(input.tags.map((t) => String(t).trim()).filter(Boolean))]
    : []
  return {
    id: input.id,
    title: String(input.title ?? '').trim() || '未命名 STAR 故事',
    tags,
    situation: String(input.situation ?? '').trim(),
    task: String(input.task ?? '').trim(),
    action: String(input.action ?? '').trim(),
    result: String(input.result ?? '').trim(),
    updatedAt: Number(input.updatedAt ?? now)
  }
}

/** 将一条 STAR 故事格式化为结构化文本，供检索与模型口语展开 */
export function formatStarStoryContent(story: StarStory): string {
  const parts: string[] = []
  if (story.tags.length > 0) parts.push(`标签：${story.tags.join('、')}`)
  if (story.situation) parts.push(`情境(S)：${story.situation}`)
  if (story.task) parts.push(`任务(T)：${story.task}`)
  if (story.action) parts.push(`行动(A)：${story.action}`)
  if (story.result) parts.push(`量化结果(R)：${story.result}`)
  return parts.join('\n')
}

export function storyToKnowledgeEntry(story: StarStory): KnowledgeEntry {
  return {
    id: `star-${story.id}`,
    title: `【STAR故事】${story.title}`,
    aliases: story.tags,
    content: formatStarStoryContent(story),
    source: 'star-story-bank',
    isEnabled: true,
    createdAt: story.updatedAt,
    updatedAt: story.updatedAt
  }
}

/** 将整个 STAR 故事库包装为虚拟 KnowledgeBase，无缝接入现有 planKbInjection / findKbMatch */
export function storiesToVirtualKnowledgeBase(stories: StarStory[]): KnowledgeBase | null {
  if (!stories || stories.length === 0) return null
  const updatedAt = Math.max(...stories.map((s) => s.updatedAt || 0), 0)
  return {
    id: STAR_STORY_KB_ID,
    name: STAR_STORY_KB_NAME,
    desc: '结构化 STAR 行为面与项目深挖故事库',
    createdAt: updatedAt,
    updatedAt,
    entries: stories.map(storyToKnowledgeEntry)
  }
}

/** 本地轻量 BM25/词面 + 标签加权检索 STAR 故事，用于面板搜索与定向召回 */
export function searchStarStories(
  stories: StarStory[],
  query: string,
  topK = 5
): Array<{ story: StarStory; score: number }> {
  const q = String(query ?? '').trim()
  if (!q) return stories.slice(0, topK).map((story) => ({ story, score: 1 }))
  const qTokens = new Set(segmentForSearch(q.toLowerCase()))
  if (qTokens.size === 0) return []

  const scored: Array<{ story: StarStory; score: number }> = []
  for (const story of stories) {
    let score = 0
    const titleLower = story.title.toLowerCase()
    if (titleLower.includes(q.toLowerCase())) score += 4

    for (const tag of story.tags) {
      const tagLower = tag.toLowerCase()
      if (q.toLowerCase().includes(tagLower) || tagLower.includes(q.toLowerCase())) {
        score += 3.5
      }
      for (const tok of segmentForSearch(tagLower)) {
        if (qTokens.has(tok)) score += 2
      }
    }

    const bodyTokens = segmentForSearch(
      `${story.title} ${story.situation} ${story.task} ${story.action} ${story.result}`.toLowerCase()
    )
    const matched = new Set<string>()
    for (const tok of bodyTokens) {
      if (qTokens.has(tok)) matched.add(tok)
    }
    score += matched.size * 1.2
    if (score > 0) scored.push({ story, score })
  }

  return scored.sort((a, b) => b.score - a.score).slice(0, topK)
}
