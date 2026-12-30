/**
 * The `pdf.compare` job: page pairs of an older and a newer PDF file rendered by pdf.js as
 * grayscale bitmaps (`PDF_COMPARE.dpi`, capped by `maxPixels`), the older aligned onto the newer
 * and diffed (`../compare/diff.ts`), each pair's changed regions in both pages' mm. Progress is per
 * page pair; a cancelled run stops before the next page is drawn.
 *
 * pdf.js runs inside the job's worker (`./compare.worker.ts`) and draws on `OffscreenCanvas`es
 * (`workerDrawing()`), as the import worker does (`src/platform/browser/raster/worker.ts`). Where
 * the page has no `Worker` or no `OffscreenCanvas` (the kind's `needs`), the runner calls
 * `compareJobOnMainThread` instead, which draws on the page through the same renderer and yields to
 * the page between page pairs, so frames keep coming (the `IMPORT_WORKERS` fallback rule). The
 * handler is a thin wrapper over an opener (`openPdfGrayPages`; tests pass a Node one) and the pure
 * diff. Each file's pages are drawn with its document's form values (the input's `olderFormValues`
 * and `newerFormValues`), so filled answers that differ are changes. A document with an owned form
 * (form authoring, FA18) sends its file without widgets and its fields' draw lists
 * (`olderFormDraws`, `newerFormDraws`), painted onto each page before it turns gray.
 *
 * This module has no worker URL, so the worker bundles it without itself; the registration and the
 * call (`comparePdfPages`) are in `./index.ts`. It imports nothing of the document model, so the
 * worker stays small: the alignment comes in as an affine.
 */
import { PDF_COMPARE, type PdfCompareSensitivity } from '../../config/pdf-compare-policy'
import type {
  PdfFormDrawValues,
  PdfGrayPage,
  PdfGrayPagePaint,
  PdfGrayResolution,
} from '../../integrations/pdf'
import type { Point2 } from '../../geometry/vec2'
import type { JobHandler } from '../../jobs'
import {
  type FormPaintContext,
  type PlacedFormDraw,
  paintFormDraws,
  unrotatedPageToPx,
} from '../forms/appearance-paint'
import {
  type CompareAffine,
  type CompareRegion,
  compareDiffOptions,
  comparePxPerMm,
  diffBitmaps,
  whiteOutside,
} from '../compare/diff'

/** One pair: pages of the files from 0 and the alignment, older page mm → newer page mm. */
export interface CompareJobPair {
  olderPageIndex: number
  newerPageIndex: number
  olderToNewerMm: CompareAffine
  /**
   * The diff only inside these polygons (page mm of each page): ink outside is whited out before
   * the diff (`whiteOutside`; an area between levels). Absent: the whole page.
   */
  olderClipMm?: Point2[]
  newerClipMm?: Point2[]
}

export interface CompareJobInput {
  /** The older file's bytes (transferred). */
  older: Uint8Array
  /** The newer file's bytes (transferred), or null when both pages are of the older file. */
  newer: Uint8Array | null
  pairs: CompareJobPair[]
  sensitivity: PdfCompareSensitivity
  /** A region narrower and lower than this is dropped, mm (L7 option). */
  minChangeMm: number
  /** Default `PDF_COMPARE.dpi` and `maxPixels`. */
  dpi?: number
  maxPixels?: number
  /** The form values drawn on the older file's pages (its document's `records.formValues`). */
  olderFormValues?: PdfFormDrawValues
  /** The same for the newer file; with `newer` null the older's values are used. */
  newerFormValues?: PdfFormDrawValues
  /** An owned form's fields per page of the older file (from 0), painted over it (FA18). */
  olderFormDraws?: Record<number, PlacedFormDraw[]>
  /** The same for the newer file (also when `newer` is null). */
  newerFormDraws?: Record<number, PlacedFormDraw[]>
}

/** One pair's result: its regions, largest first, and the page sizes the diff saw. */
export interface CompareJobPairResult {
  olderPageIndex: number
  newerPageIndex: number
  regions: CompareRegion[]
  /** Resolution of the newer page's bitmap, pixels per mm. */
  pxPerMm: number
  olderSizeMm: { widthMm: number; heightMm: number }
  newerSizeMm: { widthMm: number; heightMm: number }
  /**
   * Dark pixels of each page (darker than the sensitivity's threshold below white): the ink the
   * revision alignment's verifier weighs the changed pixels against.
   */
  olderInkPx?: number
  newerInkPx?: number
}

/** Pixels of `page` darker than `threshold` below white. */
export function inkPixels(page: { pixels: Uint8Array }, threshold: number): number {
  const limit = 255 - threshold
  let count = 0
  for (const value of page.pixels) if (value < limit) count++
  return count
}

/** The pairs in the order asked for. */
export interface CompareJobOutput {
  pairs: CompareJobPairResult[]
}

declare module '../../jobs/types' {
  interface JobKinds {
    'pdf.compare': { input: CompareJobInput; output: CompareJobOutput }
  }
}

export const COMPARE_JOB = 'pdf.compare' as const

/** An open PDF file whose pages render as grayscale bitmaps (`openPdfGrayPages`). */
export interface CompareGrayPages {
  render(
    pageIndex: number,
    resolution: PdfGrayResolution,
    paint?: PdfGrayPagePaint,
  ): Promise<PdfGrayPage>
  /** The form values its pages are drawn with (absent: the file's own). */
  setFormValues?(values: PdfFormDrawValues | undefined): void
  close(): void
}
/** Opens a file for grayscale renders (tests pass a Node opener). */
export type CompareGrayOpener = (bytes: Uint8Array) => Promise<CompareGrayPages>

const openWithPdfjs: CompareGrayOpener = async (bytes) => {
  const { openPdfGrayPages, workerDrawing } = await import('../../integrations/pdf')
  return openPdfGrayPages(bytes, workerDrawing() ?? undefined)
}

const sizeOf = (page: PdfGrayPage) => ({ widthMm: page.widthMm, heightMm: page.heightMm })

/** The painter of a page's owned fields, or undefined without any. */
export function formDrawPaint(
  draws: readonly PlacedFormDraw[] | undefined,
): PdfGrayPagePaint | undefined {
  if (!draws?.length) return undefined
  return (context, pxPerMm, heightMm) => {
    if (context)
      paintFormDraws(context as FormPaintContext, draws, unrotatedPageToPx(heightMm, pxPerMm))
  }
}

export interface CompareJobOptions {
  /** Awaited after each page pair but the last (the main-thread slices). */
  betweenPairs?: () => Promise<void>
}

/** The handler over `open`; progress is per page pair. */
export function createCompareJob(
  open: CompareGrayOpener = openWithPdfjs,
  { betweenPairs }: CompareJobOptions = {},
): JobHandler<'pdf.compare'> {
  return async (input, { signal, progress }) => {
    const dpi = input.dpi ?? PDF_COMPARE.dpi
    const maxPixels = input.maxPixels ?? PDF_COMPARE.maxPixels
    const resolution: PdfGrayResolution = (w, h) => comparePxPerMm(w, h, dpi, maxPixels)
    const options = compareDiffOptions(input.sensitivity, input.minChangeMm)
    const older = await open(input.older)
    let newer: CompareGrayPages | null = null
    try {
      older.setFormValues?.(input.olderFormValues)
      newer = input.newer ? await open(input.newer) : older
      if (newer !== older) newer.setFormValues?.(input.newerFormValues)
      const pairs: CompareJobPairResult[] = []
      for (const pair of input.pairs) {
        signal.throwIfAborted()
        const olderPage = await older.render(
          pair.olderPageIndex,
          resolution,
          formDrawPaint(input.olderFormDraws?.[pair.olderPageIndex]),
        )
        signal.throwIfAborted()
        const newerPage = await newer.render(
          pair.newerPageIndex,
          resolution,
          formDrawPaint(input.newerFormDraws?.[pair.newerPageIndex]),
        )
        signal.throwIfAborted()
        if (pair.olderClipMm) whiteOutside(olderPage, pair.olderClipMm)
        if (pair.newerClipMm) whiteOutside(newerPage, pair.newerClipMm)
        const olderInkPx = inkPixels(olderPage, options.threshold)
        const newerInkPx = inkPixels(newerPage, options.threshold)
        pairs.push({
          olderPageIndex: pair.olderPageIndex,
          newerPageIndex: pair.newerPageIndex,
          olderInkPx,
          newerInkPx,
          regions: diffBitmaps(olderPage, newerPage, pair.olderToNewerMm, options),
          pxPerMm: newerPage.pxPerMm,
          olderSizeMm: sizeOf(olderPage),
          newerSizeMm: sizeOf(newerPage),
        })
        progress(pairs.length, input.pairs.length)
        if (betweenPairs && pairs.length < input.pairs.length) await betweenPairs()
      }
      return { pairs }
    } finally {
      older.close()
      if (newer && newer !== older) newer.close()
    }
  }
}

export const compareJob = createCompareJob()

/** A macrotask later: the page draws and handles input before the next pair. */
const nextTask = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

/** `compareJob` on the main thread, one page pair per slice (registered as the kind's handler). */
export const compareJobOnMainThread = createCompareJob(openWithPdfjs, { betweenPairs: nextTask })
