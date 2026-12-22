import { promisify } from 'util'
import zlib from 'zlib'

const inflateRawAsync = promisify(zlib.inflateRaw)

/** 单个 ZIP 条目的解压上限（防压缩炸弹） */
export const MAX_INFLATE_BYTES = 50 * 1024 * 1024
/** 简历 PDF 最多读这么多页：一份简历正常 1–3 页，40 页基本是误选（作品集/论文） */
export const MAX_PDF_PAGES = 40

export interface PdfTextResult {
  text: string
  pages: number
  /** 是否因为超过页数上限而截断 */
  truncated: boolean
}

function findEOCD(buffer: Buffer): number {
  const minOffset = Math.max(0, buffer.length - 0xffff - 22)
  for (let i = buffer.length - 22; i >= minOffset; i -= 1) {
    if (buffer.readUInt32LE(i) === 0x06054b50) return i
  }
  return -1
}

interface ZipEntry {
  name: string
  compressionMethod: number
  compressedSize: number
  localHeaderOffset: number
}

function readCentralDirectory(buffer: Buffer): ZipEntry[] {
  const eocd = findEOCD(buffer)
  if (eocd === -1) throw new Error('不是有效的 ZIP/DOCX 文件')

  const entryCount = buffer.readUInt16LE(eocd + 10)
  let offset = buffer.readUInt32LE(eocd + 16)
  const entries: ZipEntry[] = []

  for (let i = 0; i < entryCount; i += 1) {
    if (offset + 46 > buffer.length) throw new Error('ZIP 中央目录损坏')
    if (buffer.readUInt32LE(offset) !== 0x02014b50) break
    const compressionMethod = buffer.readUInt16LE(offset + 10)
    const compressedSize = buffer.readUInt32LE(offset + 20)
    const nameLength = buffer.readUInt16LE(offset + 28)
    const extraLength = buffer.readUInt16LE(offset + 30)
    const commentLength = buffer.readUInt16LE(offset + 32)
    const localHeaderOffset = buffer.readUInt32LE(offset + 42)
    const nextOffset = offset + 46 + nameLength + extraLength + commentLength
    if (nextOffset > buffer.length) throw new Error('ZIP 目录项越界')
    const name = buffer.toString('utf-8', offset + 46, offset + 46 + nameLength)

    entries.push({ name, compressionMethod, compressedSize, localHeaderOffset })
    offset = nextOffset
  }
  return entries
}

async function extractZipEntryAsync(buffer: Buffer, entry: ZipEntry): Promise<Buffer> {
  const { localHeaderOffset } = entry
  if (localHeaderOffset < 0 || localHeaderOffset + 30 > buffer.length) {
    throw new Error('ZIP 局部头越界')
  }
  if (buffer.readUInt32LE(localHeaderOffset) !== 0x04034b50) {
    throw new Error('ZIP 局部头损坏')
  }
  const nameLength = buffer.readUInt16LE(localHeaderOffset + 26)
  const extraLength = buffer.readUInt16LE(localHeaderOffset + 28)
  const dataStart = localHeaderOffset + 30 + nameLength + extraLength
  if (entry.compressedSize < 0 || dataStart + entry.compressedSize > buffer.length) {
    throw new Error('ZIP 条目数据越界')
  }
  const raw = buffer.subarray(dataStart, dataStart + entry.compressedSize)

  if (entry.compressionMethod === 0) return raw
  if (entry.compressionMethod === 8) {
    return inflateRawAsync(raw, { maxOutputLength: MAX_INFLATE_BYTES })
  }
  throw new Error(`不支持的 ZIP 压缩方式: ${entry.compressionMethod}`)
}

export function decodeXmlEntities(text: string): string {
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
}

export async function parseDocxBuffer(buffer: Buffer): Promise<string> {
  const entries = readCentralDirectory(buffer)
  const documentEntry = entries.find((entry) => entry.name === 'word/document.xml')
  if (!documentEntry) throw new Error('DOCX 中未找到 word/document.xml')

  const xml = (await extractZipEntryAsync(buffer, documentEntry)).toString('utf-8')
  const withBreaks = xml
    .replace(/<w:p[ >]/g, '\n<w:p ')
    .replace(/<\/w:p>/g, '\n')
    .replace(/<w:tab\s*\/>/g, '\t')
    .replace(/<w:br\s*\/>/g, '\n')
  const textOnly = withBreaks.replace(/<[^>]+>/g, '')
  return decodeXmlEntities(textOnly)
    .split('\n')
    .map((line) => line.trim())
    .filter((line, index, array) => line.length > 0 || (index > 0 && array[index - 1].length > 0))
    .join('\n')
    .trim()
}

function looksLikePdf(data: Uint8Array): boolean {
  const limit = Math.min(data.length, 1024)
  for (let i = 0; i + 4 < limit; i += 1) {
    if (
      data[i] === 0x25 &&
      data[i + 1] === 0x50 &&
      data[i + 2] === 0x44 &&
      data[i + 3] === 0x46 &&
      data[i + 4] === 0x2d
    ) {
      return true
    }
  }
  return false
}

export async function extractPdfTextDirect(
  data: Uint8Array,
  maxPages = MAX_PDF_PAGES
): Promise<PdfTextResult> {
  if (!looksLikePdf(data)) {
    throw new Error('这不是 PDF 文件（文件头对不上），请确认后缀与实际格式一致')
  }

  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
  let document: Awaited<ReturnType<typeof pdfjs.getDocument>['promise']>
  try {
    document = await pdfjs.getDocument({
      data,
      useSystemFonts: true,
      disableFontFace: true,
      isEvalSupported: false
    }).promise
  } catch (error) {
    const name = (error as { name?: string })?.name
    if (name === 'PasswordException') {
      throw new Error('这份 PDF 有密码保护，请先取消密码或另存一份无密码的 PDF')
    }
    throw new Error('PDF 打不开：文件可能已损坏或不是完整的 PDF')
  }

  const total = document.numPages
  const pages = Math.min(total, Math.max(1, maxPages))
  const collected: string[] = []
  try {
    for (let pageNumber = 1; pageNumber <= pages; pageNumber += 1) {
      try {
        const page = await document.getPage(pageNumber)
        const content = await page.getTextContent()
        const line = content.items
          .map((item) => ('str' in item ? item.str : ''))
          .join(' ')
          .replace(/\s+/g, ' ')
          .trim()
        if (line) collected.push(line)
      } catch {
        // 单页损坏跳过，保留其余可用页
      }
    }
  } finally {
    await document.destroy().catch(() => {})
  }

  return {
    text: collected.join('\n\n').trim(),
    pages: total,
    truncated: total > pages
  }
}
