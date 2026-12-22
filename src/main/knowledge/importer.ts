import fs from 'fs'
import path from 'path'
import { Worker } from 'node:worker_threads'
import {
  decodeXmlEntities,
  extractPdfTextDirect,
  MAX_PDF_PAGES,
  parseDocxBuffer,
  type PdfTextResult
} from './docParsers'
import type { ImporterWorkerRequest, ImporterWorkerResponse } from './importerWorker'

export { MAX_PDF_PAGES, type PdfTextResult }

/**
 * 文档文本提取 —— 支持：txt / md / json / html / htm / rtf / csv / log / xml / yaml / docx / pdf。
 * PDF / DOCX 优先在独立 worker_threads 中解析并施加 30s 超时保护；
 * Worker 产物缺失（如纯源码单测）或启动失败时安全回退主线程解析。
 */

const MAX_IMPORT_BYTES = 50 * 1024 * 1024
const WORKER_TIMEOUT_MS = 30_000

/** 定位打包/开发态的 importerWorker.js 路径（优先 app.asar.unpacked） */
export function resolveImporterWorkerPath(baseDir = __dirname): string | null {
  const candidates: string[] = []
  if (baseDir.includes('app.asar')) {
    candidates.push(path.join(baseDir.replace('app.asar', 'app.asar.unpacked'), 'importerWorker.js'))
  }
  candidates.push(path.join(baseDir, 'importerWorker.js'))
  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate)) return candidate
    } catch {
      /* ignore */
    }
  }
  return null
}

/** 在 Worker 线程里跑 DOCX/PDF 解析；区分「业务解析错误」「超时」与「Worker 启动失败」。 */
export async function runInImporterWorker<T>(
  request: ImporterWorkerRequest,
  options?: { workerPath?: string | null; timeoutMs?: number }
): Promise<{ usedWorker: true; result: T } | { usedWorker: false }> {
  const workerPath = options?.workerPath === undefined ? resolveImporterWorkerPath() : options.workerPath
  if (!workerPath) return { usedWorker: false }

  const timeoutMs = options?.timeoutMs ?? WORKER_TIMEOUT_MS
  return new Promise<{ usedWorker: true; result: T } | { usedWorker: false }>((resolve, reject) => {
    let settled = false
    let worker: Worker
    try {
      worker = new Worker(workerPath, { workerData: request })
    } catch {
      resolve({ usedWorker: false })
      return
    }

    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      void worker.terminate().catch(() => {})
      reject(new Error(`文档解析超时（超过 ${Math.round(timeoutMs / 1000)} 秒），请检查文件是否损坏`))
    }, timeoutMs)

    const cleanup = (): void => {
      clearTimeout(timer)
    }

    worker.once('message', (msg: ImporterWorkerResponse) => {
      if (settled) return
      settled = true
      cleanup()
      if (msg.ok) resolve({ usedWorker: true, result: msg.result as T })
      else reject(new Error(msg.error))
    })

    worker.once('error', () => {
      if (settled) return
      settled = true
      cleanup()
      // Worker 本身无法装载/崩溃时回退主线程
      resolve({ usedWorker: false })
    })

    worker.once('exit', (code) => {
      if (settled) return
      settled = true
      cleanup()
      if (code === 0) resolve({ usedWorker: false })
      else reject(new Error(`文档解析线程异常退出（code=${code}）`))
    })
  })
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

/* ============================ PDF / DOCX ============================ */

export async function extractPdfText(
  data: Uint8Array,
  maxPages = MAX_PDF_PAGES
): Promise<PdfTextResult> {
  const workerAttempt = await runInImporterWorker<PdfTextResult>({
    kind: 'pdf',
    data,
    maxPages
  })
  if (workerAttempt.usedWorker) return workerAttempt.result
  return extractPdfTextDirect(data, maxPages)
}

async function parseDocx(buffer: Buffer): Promise<string> {
  const workerAttempt = await runInImporterWorker<string>({
    kind: 'docx',
    data: new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength)
  })
  if (workerAttempt.usedWorker) return workerAttempt.result
  return parseDocxBuffer(buffer)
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
    throw new Error('暂不支持旧版 .doc 格式，请另存为 .docx 后重新导入')
  }
  if (TEXT_EXTENSIONS.has(extension)) {
    return { text: (await fs.promises.readFile(filePath, 'utf-8')).trim(), title }
  }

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
