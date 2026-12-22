import { parentPort, workerData } from 'node:worker_threads'
import { extractPdfTextDirect, parseDocxBuffer, type PdfTextResult } from './docParsers'

export interface ImporterWorkerRequest {
  kind: 'docx' | 'pdf'
  data: Uint8Array
  maxPages?: number
}

export type ImporterWorkerResponse =
  | { ok: true; result: string | PdfTextResult }
  | { ok: false; error: string }

async function run(): Promise<void> {
  const req = workerData as ImporterWorkerRequest | undefined
  if (!req || !parentPort) return
  try {
    if (req.kind === 'docx') {
      const text = await parseDocxBuffer(Buffer.from(req.data))
      parentPort.postMessage({ ok: true, result: text } satisfies ImporterWorkerResponse)
      return
    }
    const pdf = await extractPdfTextDirect(req.data, req.maxPages)
    parentPort.postMessage({ ok: true, result: pdf } satisfies ImporterWorkerResponse)
  } catch (error) {
    parentPort.postMessage({
      ok: false,
      error: error instanceof Error ? error.message : String(error)
    } satisfies ImporterWorkerResponse)
  }
}

void run()
