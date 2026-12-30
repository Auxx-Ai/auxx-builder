/**
 * The `pdf.text-scan` job, shared by page labels from a region (L6) and Batch Link (L5): the text
 * of chosen pages of a PDF file, each page's runs in page millimetres (lower-left origin of the
 * unrotated page, as `../model/document.ts`), the runs joined into lines (`./text-lines.ts`) and
 * the page's unrotated size.
 *
 * pdf.js runs inside the job's worker (`./text-scan.worker.ts`) and starts its own parsing worker
 * from there, as the import worker does (`src/platform/browser/raster/worker.ts`); without a
 * `Worker` the in-process runner reads on the page through the same reader. The handler is a thin
 * wrapper: the reading is `readPdfTextPages` (`src/integrations/pdf`), the joining is pure.
 *
 * This module has no worker URL, so the worker bundles it without itself; the registration and the
 * call (`scanPdfText`) are in `./index.ts`.
 */
import type { PdfTextPage, ReadTextPagesOptions } from '../../integrations/pdf'
import type { JobHandler } from '../../jobs'
import { type PdfTextLine, textLines } from './text-lines'

/** What the scan reads: a PDF file's bytes (transferred) and its pages, from 0 (absent: all). */
export interface TextScanInput {
  bytes: Uint8Array
  pageIndices?: number[]
}

/** One page's text: its index in the file, unrotated size, runs and the runs joined into lines. */
export interface TextScanPage extends PdfTextPage {
  lines: PdfTextLine[]
}

/** The pages in the order asked for. */
export interface TextScanOutput {
  pages: TextScanPage[]
}

declare module '../../jobs/types' {
  interface JobKinds {
    'pdf.text-scan': { input: TextScanInput; output: TextScanOutput }
  }
}

export const TEXT_SCAN_JOB = 'pdf.text-scan' as const

/** Reads the runs of a file's pages (`readPdfTextPages`; tests pass a Node reader). */
export type TextPageReader = (
  bytes: Uint8Array,
  pageIndices: readonly number[] | undefined,
  options: ReadTextPagesOptions,
) => Promise<PdfTextPage[]>

const readWithPdfjs: TextPageReader = async (bytes, pageIndices, options) => {
  const { readPdfTextPages } = await import('../../integrations/pdf')
  return readPdfTextPages(bytes, pageIndices, options)
}

/** The handler over `read`; progress is per page read. */
export function createTextScanJob(
  read: TextPageReader = readWithPdfjs,
): JobHandler<'pdf.text-scan'> {
  return async ({ bytes, pageIndices }, { signal, progress }) => {
    const pages = await read(bytes, pageIndices, { signal, onProgress: progress })
    return { pages: pages.map((page) => ({ ...page, lines: textLines(page.runs) })) }
  }
}

export const textScanJob = createTextScanJob()
