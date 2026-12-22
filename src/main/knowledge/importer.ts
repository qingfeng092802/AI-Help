import fs from 'fs'
import path from 'path'
import { promisify } from 'util'
import zlib from 'zlib'

const inflateRawAsync = promisify(zlib.inflateRaw)

/**
 * 文档文本提取 —— 对应原版 `Shared/DocumentTextImporter.swift` + `PDFImporter.swift`。
 *
 * 支持：txt / md / json / html / htm / rtf / csv / log / xml / yaml / docx / pdf
 *
 * DOCX 用自带的极简 ZIP 解析器读取（避免引入需要编译的原生依赖），
 * PDF 交给 pdfjs-dist（纯 JS 实现）。
 */

/** 单个导入文件的体积上限（读取前先 stat，超了直接拒绝） */
const MAX_IMPORT_BYTES = 50 * 1024 * 1024
/** 单个 ZIP 条目的解压上限（防压缩炸弹） */
const MAX_INFLATE_BYTES = 50 * 1024 * 1024

/* ============================ 极简 ZIP 读取器 ============================ */

/** 定位 End of Central Directory 记录 */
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
    // 异步解压 + maxOutputLength 上限，既防压缩炸弹又不阻塞主进程事件循环
    return inflateRawAsync(raw, { maxOutputLength: MAX_INFLATE_BYTES })
  }
  throw new Error(`不支持的 ZIP 压缩方式: ${entry.compressionMethod}`)
}

/* ============================ DOCX ============================ */

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
}

async function parseDocx(buffer: Buffer): Promise<string> {
  const entries = readCentralDirectory(buffer)
  const documentEntry = entries.find((entry) => entry.name === 'word/document.xml')
  if (!documentEntry) throw new Error('DOCX 中未找到 word/document.xml')

  const xml = (await extractZipEntryAsync(buffer, documentEntry)).toString('utf-8')
  // 段落结束符转成换行，制表符转成空格，然后剥掉所有标签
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

/* ============================ HTML / RTF ============================ */

function stripHtml(html: string): string {
  const withoutHead = html
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
  const withBreaks = withoutHead
    .replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/tr)[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
  return decodeXmlEntities(withBreaks)
    .replace(/[ \t\u00a0]+/g, ' ')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .join('\n')
}

function stripRtf(rtf: string): string {
  return rtf
    .replace(/\\'([0-9a-fA-F]{2})/g, (_match, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/\\par[d]?/g, '\n')
    .replace(/\{\\\*[\s\S]*?\}/g, '')
    .replace(/\\[a-zA-Z]+-?\d* ?/g, '')
    .replace(/[{}]/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/* ============================ PDF ============================ */

/** 简历 PDF 最多读这么多页：一份简历正常 1–3 页，40 页基本是误选（作品集/论文） */
export const MAX_PDF_PAGES = 40

export interface PdfTextResult {
  text: string
  pages: number
  /** 是否因为超过页数上限而截断 */
  truncated: boolean
}

/** PDF 文件头是 `%PDF-`；有些导出工具会在前面垫几个字节，所以在前 1KB 内找 */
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

/**
 * 从内存里的 PDF 字节抽文本。
 *
 * 和 `parsePdf(filePath)` 分开是因为简历上传走的是渲染进程拿到的 File：
 * Electron 已移除 `File.path`，只能把字节传过来，不能给路径。
 *
 * 错误分三类，都给可执行的下一步，而不是把 pdfjs 的原始异常抛给用户：
 *  - 加密：`PasswordException` → 让用户去掉密码另存一份
 *  - 损坏：pdfjs 其他异常 → 提示文件可能不完整
 *  - 没有文字层：文本为空（扫描件）→ 由调用方判断，这里只如实返回空串
 */
export async function extractPdfText(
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
      // Node 环境没有 worker / canvas，禁用相关能力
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
        /**
         * 单页解析失败不应该让整份简历作废：真实简历里偶尔有嵌了坏字体的页，
         * pdfjs 会在这一页抛，但其余页是好的。跳过并继续。
         */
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

async function parsePdf(filePath: string): Promise<string> {
  const data = new Uint8Array(await fs.promises.readFile(filePath))
  const { text } = await extractPdfText(data)
  return text
}

/* ============================ 对外接口 ============================ */

export interface ExtractedDocument {
  text: string
  title: string
}

const TEXT_EXTENSIONS = new Set([
  '.txt',
  '.md',
  '.markdown',
  '.json',
  '.csv',
  '.log',
  '.xml',
  '.yaml',
  '.yml',
  '.ini',
  '.conf'
])

export async function extractDocument(filePath: string): Promise<ExtractedDocument> {
  const extension = path.extname(filePath).toLowerCase()
  const title = path.basename(filePath, path.extname(filePath))

  /**
   * 入口处统一卡一次体积。
   *
   * 下面有 6 处 `readFileSync`（docx / pdf / html / rtf / 文本 / 未知扩展名兜底），
   * 以前每一处都没有大小检查 —— 导入一个 500MB 的 `.log` 会整份读进主进程内存，
   * 高压缩比的 docx 还能在解压时把主进程 OOM 掉（用户看到的是应用直接消失）。
   * 所以卡在入口，而不是在 6 个分支各加一遍。
   */
  const size = (await fs.promises.stat(filePath)).size
  if (size > MAX_IMPORT_BYTES) {
    throw new Error(
      `文件过大（${(size / 1024 / 1024).toFixed(1)}MB），上限 ${MAX_IMPORT_BYTES / 1024 / 1024}MB`
    )
  }

  if (extension === '.docx') {
    return { text: await parseDocx(await fs.promises.readFile(filePath)), title }
  }
  if (extension === '.pdf') {
    return { text: await parsePdf(filePath), title }
  }
  if (extension === '.html' || extension === '.htm') {
    return { text: stripHtml(await fs.promises.readFile(filePath, 'utf-8')), title }
  }
  if (extension === '.rtf') {
    return { text: stripRtf(await fs.promises.readFile(filePath, 'utf-8')), title }
  }
  if (extension === '.doc') {
    // 老式 .doc 是二进制复合文档，无法可靠地纯文本解析
    throw new Error('暂不支持旧版 .doc 格式，请另存为 .docx 后重新导入')
  }
  if (TEXT_EXTENSIONS.has(extension)) {
    return { text: (await fs.promises.readFile(filePath, 'utf-8')).trim(), title }
  }

  // 未知扩展名：按 UTF-8 文本尽力读取，含大量不可打印字符则报错
  const raw = await fs.promises.readFile(filePath, 'utf-8')
  const printable = raw.replace(/[\x00-\x08\x0e-\x1f]/g, '')
  if (printable.length < raw.length * 0.9) {
    throw new Error(`不支持的文件类型: ${extension || '(无扩展名)'}`)
  }
  return { text: printable.trim(), title }
}

export const SUPPORTED_EXTENSIONS = [
  '.txt',
  '.md',
  '.markdown',
  '.pdf',
  '.docx',
  '.html',
  '.htm',
  '.rtf',
  '.json',
  '.csv',
  '.log',
  '.xml',
  '.yaml',
  '.yml'
]

