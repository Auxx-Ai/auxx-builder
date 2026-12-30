/**
 * The PDF app's worker jobs. `pdf.text-scan` (`./text-scan.ts`) and `pdf.compare` (`./compare.ts`)
 * are registered on first use; call them through `scanPdfText` and `comparePdfPages` /
 * `comparePages`. Fill area's `pdf.face-map` (`./face-map.ts`) has its own client, `FaceMapClient`
 * in `./face-map-client.ts`.
 */
import { PDF_COMPARE, type PdfCompareSensitivity } from '../../config/pdf-compare-policy'
import type { PdfFormDrawValues } from '../../integrations/pdf'
import { type JobRunner, type JobRunOptions, jobRunner, registerJobKind } from '../../jobs'
import { DEFAULT_PAGE_ALIGNMENT, similarityAffine } from '../compare/alignment'
import type { PdfSimilarityTransform } from '../model/page-alignment'
import {
  COMPARE_JOB,
  type CompareJobInput,
  type CompareJobOutput,
  type CompareJobPairResult,
  compareJobOnMainThread,
} from './compare'
import { TEXT_SCAN_JOB, type TextScanOutput, textScanJob } from './text-scan'

export {
  COMPARE_JOB,
  type CompareGrayOpener,
  type CompareGrayPages,
  type CompareJobInput,
  type CompareJobOutput,
  type CompareJobPair,
  type CompareJobOptions,
  type CompareJobPairResult,
  compareJob,
  compareJobOnMainThread,
  createCompareJob,
} from './compare'
export {
  createTextScanJob,
  TEXT_SCAN_JOB,
  type TextPageReader,
  type TextScanInput,
  type TextScanOutput,
  type TextScanPage,
  textScanJob,
} from './text-scan'
export { type PdfTextLine, type PdfTextLineSpan, TEXT_LINE_JOIN, textLines } from './text-lines'

let registered = false

/** Registers `pdf.text-scan` with its worker; again is a no-op. */
export function registerTextScanJob(): void {
  if (registered) return
  registered = true
  registerJobKind(TEXT_SCAN_JOB, {
    worker: () =>
      new Worker(new URL('./text-scan.worker.ts', import.meta.url), {
        type: 'module',
        name: 'pdf-text-scan',
      }),
    handler: () => textScanJob,
  })
}

export interface ScanPdfTextOptions extends Omit<JobRunOptions, 'transfer'> {
  /** Default the app's runner (`jobRunner()`). */
  runner?: JobRunner
}

/**
 * The text of `pageIndices` (pages of the file from 0, `PdfPage.sourceIndex`; absent: every page)
 * of the PDF in `bytes`, off the main thread. `bytes` stay the caller's: a copy is transferred to
 * the worker. Cancel with `signal` (rejects with an `AbortError`); progress is per page.
 *
 * For Batch Link (P5-f): call it once per document with the source bytes (`session.fileBytes`) and
 * the pages to scan, then match `pages[i].lines[j].text` and map a hit back to its runs' boxes
 * through `lines[j].spans` (each span's `run` indexes `pages[i].runs`).
 */
export function scanPdfText(
  bytes: Uint8Array,
  pageIndices?: readonly number[],
  options: ScanPdfTextOptions = {},
): Promise<TextScanOutput> {
  registerTextScanJob()
  const { runner = jobRunner(), ...run } = options
  // A copy of its own (`slice` of a Node `Buffer` would share the memory), transferred.
  const copy = new Uint8Array(bytes)
  return runner.run(
    TEXT_SCAN_JOB,
    { bytes: copy, ...(pageIndices ? { pageIndices: [...pageIndices] } : {}) },
    { ...run, transfer: [copy.buffer] },
  )
}

let compareRegistered = false

/**
 * Registers `pdf.compare` with its worker; again is a no-op. The worker draws on `OffscreenCanvas`;
 * where the page has none, the job runs on the main thread in page-pair slices.
 */
export function registerCompareJob(): void {
  if (compareRegistered) return
  compareRegistered = true
  registerJobKind(COMPARE_JOB, {
    worker: () =>
      new Worker(new URL('./compare.worker.ts', import.meta.url), {
        type: 'module',
        name: 'pdf-compare',
      }),
    handler: () => compareJobOnMainThread,
    needs: { offscreenCanvas: true },
  })
}

/** Options of a compare run besides its pages. */
export interface ComparePdfOptions extends Omit<JobRunOptions, 'transfer'> {
  /** Default `PDF_COMPARE.defaultSensitivity`. */
  sensitivity?: PdfCompareSensitivity
  /** Default `PDF_COMPARE.minChangeMm`. */
  minChangeMm?: number
  /** Default `PDF_COMPARE.dpi` and `maxPixels`. */
  dpi?: number
  maxPixels?: number
  /** Default the app's runner (`jobRunner()`). */
  runner?: JobRunner
  /** The form values each file's pages are drawn with (`records.formValues`). */
  olderFormValues?: PdfFormDrawValues
  newerFormValues?: PdfFormDrawValues
  /** An owned form's fields per page of each file (form authoring, FA18; `CompareJobInput`). */
  olderFormDraws?: CompareJobInput['olderFormDraws']
  newerFormDraws?: CompareJobInput['newerFormDraws']
}

/** One page pair of `comparePdfPages`: pages of the files from 0 (`PdfPage.sourceIndex`). */
export interface ComparePdfPair {
  olderPageIndex: number
  newerPageIndex: number
  /** Older page mm → newer page mm (`alignmentFor(...).transform`). */
  transform: PdfSimilarityTransform
  /** The diff only inside these polygons, page mm of each page (`CompareJobPair`). */
  olderClipMm?: CompareJobInput['pairs'][number]['olderClipMm']
  newerClipMm?: CompareJobInput['pairs'][number]['newerClipMm']
}

/**
 * The changed regions of each page pair of an older and a newer PDF file, off the main thread
 * (L7). `newer` null (or the same array as `older`, with the same form values) compares pages of one
 * file. The bytes stay the caller's: copies are transferred. Cancel with `signal` (rejects with an
 * `AbortError`); progress is per page pair. Rejects with the reader's refusal for a file it cannot open.
 */
export function comparePdfPages(
  older: Uint8Array,
  newer: Uint8Array | null,
  pairs: readonly ComparePdfPair[],
  options: ComparePdfOptions = {},
): Promise<CompareJobOutput> {
  registerCompareJob()
  const {
    runner = jobRunner(),
    sensitivity,
    minChangeMm,
    dpi,
    maxPixels,
    olderFormValues,
    newerFormValues,
    olderFormDraws,
    newerFormDraws,
    ...run
  } = options
  const olderCopy = new Uint8Array(older)
  // Two documents on one file (the same bytes) with their own values are two drawings of it.
  const newerCopy =
    newer &&
    (newer !== older || olderFormValues !== newerFormValues || olderFormDraws !== newerFormDraws)
      ? new Uint8Array(newer)
      : null
  return runner.run(
    COMPARE_JOB,
    {
      older: olderCopy,
      newer: newerCopy,
      pairs: pairs.map((pair) => ({
        olderPageIndex: pair.olderPageIndex,
        newerPageIndex: pair.newerPageIndex,
        olderToNewerMm: similarityAffine(pair.transform),
        ...(pair.olderClipMm ? { olderClipMm: pair.olderClipMm } : {}),
        ...(pair.newerClipMm ? { newerClipMm: pair.newerClipMm } : {}),
      })),
      sensitivity: sensitivity ?? PDF_COMPARE.defaultSensitivity,
      minChangeMm: minChangeMm ?? PDF_COMPARE.minChangeMm,
      ...(dpi !== undefined ? { dpi } : {}),
      ...(maxPixels !== undefined ? { maxPixels } : {}),
      ...(olderFormValues ? { olderFormValues } : {}),
      ...(newerFormValues ? { newerFormValues } : {}),
      ...(olderFormDraws ? { olderFormDraws } : {}),
      ...(newerFormDraws ? { newerFormDraws } : {}),
    },
    { ...run, transfer: newerCopy ? [olderCopy.buffer, newerCopy.buffer] : [olderCopy.buffer] },
  )
}

/** One side of `comparePages`: a file's bytes and its page from 0. */
export interface ComparePageSide {
  bytes: Uint8Array
  pageIndex: number
}

/**
 * One page against one page (L7 "a page against a page"): `comparePdfPages` with a single pair.
 * `transform` defaults to the default alignment (lower-left corners together).
 */
export async function comparePages(
  input: {
    older: ComparePageSide
    newer: ComparePageSide
    transform?: PdfSimilarityTransform
  } & ComparePdfOptions,
): Promise<CompareJobPairResult> {
  const { older, newer, transform = DEFAULT_PAGE_ALIGNMENT, ...options } = input
  const output = await comparePdfPages(
    older.bytes,
    newer.bytes === older.bytes ? null : newer.bytes,
    [{ olderPageIndex: older.pageIndex, newerPageIndex: newer.pageIndex, transform }],
    options,
  )
  return output.pairs[0]
}
