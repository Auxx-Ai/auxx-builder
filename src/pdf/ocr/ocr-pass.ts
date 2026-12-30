/**
 * `DrawingIndexStore` persistence and page-level orchestration for the `ocr` pass.
 */
import type { PdfPageText, PdfTextRun } from '../../integrations/pdf'
import type { DrawingIndexKey } from '../../persistence/drawing-index-store'
import { drawingIndexStore, readIndexEntry, writeIndexEntry } from '../drawing-index/cache'
import { PASS_VERSIONS } from '../drawing-index/passes'
import { textEntryOf, textKey } from '../drawing-index/text-pass'
import { isProjectViewAsset } from '../store/project-view-source'
import { cleanupOcrRuns, mergeTiledRuns, mergeWithNativeRuns, planOcrTiles } from './tiling'
import {
  OCR_POLICY,
  type OcrEngine,
  type OcrEntry,
  type OcrRecognizeOptions,
  type OcrTileImage,
  type OcrTilePlan,
  type OcrTileRun,
} from './types'

/** The `DrawingIndexStore` key of page `sourceIndex` of file `sha256`'s `ocr` entry. */
export const ocrKey = (sha256: string, sourceIndex: number): DrawingIndexKey => ({
  assetId: sha256,
  sourceIndex,
  pass: 'ocr',
  passVersion: PASS_VERSIONS.ocr,
})

/** Whether `value` has the shape of an `OcrEntry`. */
export function isOcrEntry(value: unknown): value is OcrEntry {
  if (!value || typeof value !== 'object') return false
  const entry = value as Partial<OcrEntry>
  return (
    (entry.mode === 'title-block' || entry.mode === 'full') &&
    typeof entry.modelVersion === 'string' &&
    typeof entry.dpi === 'number' &&
    Array.isArray(entry.runs) &&
    typeof entry.meanConfidence === 'number'
  )
}

/** Reads the cached `ocr` entry for `(sha256, sourceIndex)`, or null when absent or invalid. */
export async function readOcrEntry(sha256: string, sourceIndex: number): Promise<OcrEntry | null> {
  if (!sha256 || isProjectViewAsset(sha256)) return null
  const stored = await readIndexEntry<unknown>(ocrKey(sha256, sourceIndex))
  return isOcrEntry(stored?.value) ? stored.value : null
}

/**
 * `texts` (pages of file `sha256` read natively) with the runs of their stored full-page OCR, so a
 * `text` entry made again keeps the recognized words and their corrections.
 */
export async function withStoredOcr(
  sha256: string,
  texts: readonly PdfPageText[],
): Promise<PdfPageText[]> {
  return Promise.all(
    texts.map(async (page) => {
      const entry = await readOcrEntry(sha256, page.pageIndex)
      return entry?.mode === 'full'
        ? { ...page, runs: mergeWithNativeRuns(page.runs, entry.runs) }
        : page
    }),
  )
}

/** Writes one `ocr` entry for `(sha256, sourceIndex)` into the configured `DrawingIndexStore`. */
export async function writeOcrEntry(
  sha256: string,
  sourceIndex: number,
  entry: OcrEntry,
): Promise<void> {
  if (!sha256 || isProjectViewAsset(sha256)) return
  await writeIndexEntry(ocrKey(sha256, sourceIndex), entry, entry.mode === 'full')
}

/** Removes any stored `ocr` entry for `(sha256, sourceIndex)` from the configured store. */
export async function clearOcrEntry(sha256: string, sourceIndex: number): Promise<void> {
  const store = drawingIndexStore()
  if (!store || !sha256 || isProjectViewAsset(sha256)) return
  try {
    await store.forget(sha256, sourceIndex, ['ocr'])
  } catch {
    // A store that fails is treated as a cache miss.
  }
}

export interface OcrPageInput {
  sha256?: string
  sourceIndex: number
  /** Total page count of the file (default 1), written into the `text` entry on full-page OCR. */
  pages?: number
  widthMm: number
  heightMm: number
  nativeRuns: readonly PdfTextRun[]
  renderTile: (plan: OcrTilePlan, signal?: AbortSignal) => Promise<OcrTileImage>
  engine: OcrEngine
}

export interface OcrPageResult {
  entry: OcrEntry
  mergedRuns: PdfTextRun[]
}

function abortError(): Error {
  return typeof DOMException !== 'undefined'
    ? new DOMException('OCR aborted', 'AbortError')
    : Object.assign(new Error('OCR aborted'), { name: 'AbortError' })
}

/**
 * Runs local OCR over one page: plans tiles, renders each tile, runs `engine.recognizeTile`,
 * deduplicates across tile overlaps, cleans up drawing text, merges with `nativeRuns`, and
 * persists the `ocr` entry (plus the `text` entry for full-page mode) when `sha256` and a
 * `DrawingIndexStore` are configured.
 */
export async function ocrPage(
  input: OcrPageInput,
  options: OcrRecognizeOptions = {},
): Promise<OcrPageResult> {
  const mode = options.mode ?? 'full'
  const dpi = options.dpi ?? OCR_POLICY.defaultDpi
  const plans = planOcrTiles(input.widthMm, input.heightMm, { mode, dpi })
  const rawRuns: OcrTileRun[] = []

  options.onProgress?.(0, plans.length)
  for (let i = 0; i < plans.length; i++) {
    if (options.signal?.aborted) throw abortError()
    const tile = await input.renderTile(plans[i]!, options.signal)
    if (options.signal?.aborted) throw abortError()
    const recognized = await input.engine.recognizeTile(
      { ...tile, overlapPx: plans[i]!.overlapPx },
      options.signal,
    )
    for (const run of recognized) rawRuns.push(run)
    options.onProgress?.(i + 1, plans.length)
  }

  const deduped = mergeTiledRuns(rawRuns)
  const cleaned = cleanupOcrRuns(deduped)
  const meanConfidence =
    cleaned.length === 0
      ? 1
      : cleaned.reduce((sum, run) => sum + (run.confidence ?? 1), 0) / cleaned.length
  const mergedRuns = mergeWithNativeRuns(input.nativeRuns, cleaned)
  const entry: OcrEntry = {
    mode,
    modelVersion: input.engine.modelVersion,
    dpi,
    runs: cleaned,
    meanConfidence,
  }

  if (input.sha256 && drawingIndexStore() && !isProjectViewAsset(input.sha256)) {
    await writeOcrEntry(input.sha256, input.sourceIndex, entry)
    if (mode === 'full') {
      await writeIndexEntry(
        textKey(input.sha256, input.sourceIndex),
        textEntryOf(mergedRuns, input.pages ?? 1),
        true,
      )
    }
  }

  return { entry, mergedRuns }
}

/** Fast title-block edge-strip OCR for intake (`mode: 'title-block'`). */
export function ocrTitleBlockStrips(
  input: OcrPageInput,
  options: Omit<OcrRecognizeOptions, 'mode'> = {},
): Promise<OcrPageResult> {
  return ocrPage(input, { ...options, mode: 'title-block' })
}
