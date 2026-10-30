import fs from 'fs'
import path from 'path'
import zlib from 'zlib'

/**
 * 文档文本提取 —— 对应原版 `Shared/DocumentTextImporter.swift` + `PDFImporter.swift`。
 *
 * 支持：txt / md / json / html / htm / rtf / csv / log / xml / yaml / docx / pdf
 *
 * DOCX 用自带的极简 ZIP 解析器读取（避免引入需要编译的原生依赖），
 * PDF 交给 pdfjs-dist（纯 JS 实现）。
 */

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
    if (buffer.readUInt32LE(offset) !== 0x02014b50) break
    const compressionMethod = buffer.readUInt16LE(offset + 10)
    const compressedSize = buffer.readUInt32LE(offset + 20)
    const nameLength = buffer.readUInt16LE(offset + 28)
    const extraLength = buffer.readUInt16LE(offset + 30)
    const commentLength = buffer.readUInt16LE(offset + 32)
    const localHeaderOffset = buffer.readUInt32LE(offset + 42)
    const name = buffer.toString('utf-8', offset + 46, offset + 46 + nameLength)

    entries.push({ name, compressionMethod, compressedSize, localHeaderOffset })
    offset += 46 + nameLength + extraLength + commentLength
  }
  return entries
}

function extractZipEntry(buffer: Buffer, entry: ZipEntry): Buffer {
  const { localHeaderOffset } = entry
  if (buffer.readUInt32LE(localHeaderOffset) !== 0x04034b50) {
    throw new Error('ZIP 局部头损坏')
  }
  const nameLength = buffer.readUInt16LE(localHeaderOffset + 26)
  const extraLength = buffer.readUInt16LE(localHeaderOffset + 28)
  const dataStart = localHeaderOffset + 30 + nameLength + extraLength
  const raw = buffer.subarray(dataStart, dataStart + entry.compressedSize)

  if (entry.compressionMethod === 0) return raw
  if (entry.compressionMethod === 8) return zlib.inflateRawSync(raw)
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

function parseDocx(buffer: Buffer): string {
  const entries = readCentralDirectory(buffer)
  const documentEntry = entries.find((entry) => entry.name === 'word/document.xml')
  if (!documentEntry) throw new Error('DOCX 中未找到 word/document.xml')

  const xml = extractZipEntry(buffer, documentEntry).toString('utf-8')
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

async function parsePdf(filePath: string): Promise<string> {
  // 动态引入：pdfjs 体积较大，只有真正导入 PDF 时才加载
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const data = new Uint8Array(fs.readFileSync(filePath))
  const document = await pdfjs.getDocument({
    data,
    useSystemFonts: true,
    // Node 环境没有 worker / canvas，禁用相关能力
    disableFontFace: true,
    isEvalSupported: false
  }).promise

  const pages: string[] = []
  for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
    const page = await document.getPage(pageNumber)
    const content = await page.getTextContent()
    const line = content.items
      .map((item) => ('str' in item ? item.str : ''))
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim()
    if (line) pages.push(line)
  }
  return pages.join('\n\n').trim()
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

  if (extension === '.docx') {
    return { text: parseDocx(fs.readFileSync(filePath)), title }
  }
  if (extension === '.pdf') {
    return { text: await parsePdf(filePath), title }
  }
  if (extension === '.html' || extension === '.htm') {
    return { text: stripHtml(fs.readFileSync(filePath, 'utf-8')), title }
  }
  if (extension === '.rtf') {
    return { text: stripRtf(fs.readFileSync(filePath, 'utf-8')), title }
  }
  if (extension === '.doc') {
    // 老式 .doc 是二进制复合文档，无法可靠地纯文本解析
    throw new Error('暂不支持旧版 .doc 格式，请另存为 .docx 后重新导入')
  }
  if (TEXT_EXTENSIONS.has(extension)) {
    return { text: fs.readFileSync(filePath, 'utf-8').trim(), title }
  }

  // 未知扩展名：按 UTF-8 文本尽力读取，含大量不可打印字符则报错
  const raw = fs.readFileSync(filePath, 'utf-8')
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

