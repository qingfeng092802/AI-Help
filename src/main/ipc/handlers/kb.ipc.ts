import { dialog } from 'electron'
import path from 'path'
import { warmKbCache } from '../../../shared/kbMatch'
import { services } from '../../container'
import { extractDocument, SUPPORTED_EXTENSIONS } from '../../knowledge/importer'
import { presetSummaries } from '../../knowledge/presets'
import { fetchUrl } from '../../knowledge/web'
import { broadcastToAll, getMainWindow } from '../../windows'
import { handleTyped } from '../typedIpc'

export function registerKnowledgeHandlers(): void {
  handleTyped('presets:list', () => presetSummaries())

  handleTyped('kb:list', () => {
    const list = services.database.listKnowledgeBases()
    setImmediate(() => warmKbCache(list))
    return list
  })

  handleTyped('kb:create', (_event, name: string, desc: string) => {
    if (typeof name !== 'string' || !name.trim()) {
      throw new Error('创建知识库失败：名称必须是非空字符串')
    }
    const kb = services.database.createKnowledgeBase(
      name.trim(),
      typeof desc === 'string' ? desc : ''
    )
    broadcastToAll('data:changed')
    return kb
  })

  handleTyped('kb:update', (_event, id: string, patch: { name?: string; desc?: string }) => {
    const kb = services.database.updateKnowledgeBase(id, patch)
    broadcastToAll('data:changed')
    return kb
  })

  handleTyped('kb:delete', (_event, id: string) => {
    const result = services.database.deleteKnowledgeBase(id)
    broadcastToAll('data:changed')
    return result
  })

  handleTyped(
    'kb:addEntry',
    (_event, kbId: string, input: { title: string; content: string; source?: string }) => {
      const entry = services.database.addEntry(kbId, input)
      broadcastToAll('data:changed')
      return entry
    }
  )

  handleTyped(
    'kb:updateEntry',
    (
      _event,
      kbId: string,
      entryId: string,
      patch: {
        title?: string
        content?: string
        aliases?: string[]
        isEnabled?: boolean
        verbatim?: boolean
      }
    ) => {
      const entry = services.database.updateEntry(kbId, entryId, patch)
      broadcastToAll('data:changed')
      return entry
    }
  )

  handleTyped('kb:deleteEntry', (_event, kbId: string, entryId: string) => {
    const result = services.database.deleteEntry(kbId, entryId)
    broadcastToAll('data:changed')
    return result
  })

  handleTyped('kb:importFiles', async (_event, kbId: string) => {
    const window = getMainWindow()
    const dialogOptions: Electron.OpenDialogOptions = {
      title: '导入知识库文件',
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: '文档', extensions: SUPPORTED_EXTENSIONS.map((ext) => ext.replace('.', '')) },
        { name: '全部文件', extensions: ['*'] }
      ]
    }
    const result = window
      ? await dialog.showOpenDialog(window, dialogOptions)
      : await dialog.showOpenDialog(dialogOptions)
    if (result.canceled) return { imported: 0, failed: [] as string[] }

    let imported = 0
    const failed: string[] = []
    for (const filePath of result.filePaths) {
      try {
        const document = await extractDocument(filePath)
        if (!document.text.trim()) {
          failed.push(`${path.basename(filePath)}：未提取到文本`)
          continue
        }
        services.database.addEntry(kbId, {
          title: document.title,
          content: document.text,
          source: 'file'
        })
        imported += 1
      } catch (error) {
        failed.push(
          `${path.basename(filePath)}：${error instanceof Error ? error.message : '解析失败'}`
        )
      }
    }
    if (imported > 0) broadcastToAll('data:changed')
    return { imported, failed }
  })

  handleTyped('kb:importUrl', async (_event, kbId: string, url: string) => {
    const page = await fetchUrl(url)
    const entry = services.database.addEntry(kbId, {
      title: page.title,
      content: page.text,
      source: 'url'
    })
    broadcastToAll('data:changed')
    return entry
  })
}
