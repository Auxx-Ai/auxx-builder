/**
 * Hybrid Project Sheets OCR integration:
 *
 * 1. **Title-block strip OCR at intake (`enrichVolumeTextWithTitleBlockOcr`):** runs synchronously
 *    on sparse drawing pages (fewer than `OCR_DETECT.sparseTextCeiling` runs) before
 *    `readVolumeSheets` / `applyIntake` so real sheet numbers, titles, scales, and revision
 *    matching land immediately without waiting for full-page OCR. Normal vector PDFs skip
 *    detection with zero overhead.
 * 2. **Full-page OCR in the background index queue (`runQueuedSheetOcr`):** runs ahead of the
 *    `views` pass for sparse sheets that do not already have a cached `mode: 'full'` `ocr` entry,
 *    updating the stored `ocr`, `text`, and `callouts` entries so `views`, `scales`, and
 *    `autoLinkPiece` operate on the full recognized text.
 */
import type { PdfTextRun } from '../../integrations/pdf'
import { sheetNumberDiscipline } from '../../persistence/set-disciplines'
import {
  listSheets,
  type SheetIndex,
  type SheetPageText,
  type TitleBlockLayout,
} from '../drawing/title-block'
import { indexKey, openIndexBatch, readIndexEntry, writeIndexEntry } from '../drawing-index/cache'
import { type CalloutsEntry, readCalloutCandidates } from '../drawing-index/callout-resolver'
import { type TextEntry, textEntryOf } from '../drawing-index/text-pass'
import type { PdfDocument } from '../model/document'
import { mergeWithNativeRuns } from '../ocr/tiling'
import { OCR_DETECT, type OcrEntry, type OcrNeedResult } from '../ocr/types'
import { ownLabel } from '../project/slip-sheet-plan'
import { readVolumeSheets, type VolumeSheet, type VolumeTextPage } from './volume'

/** OCR hooks supplied to Project Sheets intake and the background sheet index queue. */
export interface IntakeOcrDeps {
  detectPageNeed(
    bytes: Uint8Array,
    pageIndex: number,
    runs: readonly PdfTextRun[],
    signal?: AbortSignal,
  ): Promise<OcrNeedResult>
  ocrTitleBlock(
    bytes: Uint8Array,
    pageIndex: number,
    nativeRuns: readonly PdfTextRun[],
    signal?: AbortSignal,
  ): Promise<PdfTextRun[]>
  ocrFullPage(
    bytes: Uint8Array,
    sha256: string,
    sourceIndex: number,
    nativeRuns: readonly PdfTextRun[],
    signal?: AbortSignal,
  ): Promise<{ entry: OcrEntry; mergedRuns: PdfTextRun[] }>
}

/** One drawing page handed to title-block strip OCR at intake. */
export interface VolumeOcrPage {
  bytes: Uint8Array
  pageIndex: number
  widthMm: number
  heightMm: number
  runs: readonly PdfTextRun[]
}

/** Result of running fast title-block strip OCR over a drawing volume's sparse pages. */
export interface EnrichedVolumeText {
  runsByPage: PdfTextRun[][]
  needsFullOcr: boolean[]
  ocrFailedPages: Set<number>
}

/**
 * Enriches sparse drawing pages in a volume with title-block strip OCR before `readVolumeSheets`.
 * Pages with at least `OCR_DETECT.sparseTextCeiling` runs skip detection entirely.
 */
export async function enrichVolumeTextWithTitleBlockOcr(
  pages: readonly VolumeOcrPage[],
  deps: Pick<IntakeOcrDeps, 'detectPageNeed' | 'ocrTitleBlock'>,
  options?: { signal?: AbortSignal },
): Promise<EnrichedVolumeText> {
  const signal = options?.signal
  const runsByPage: PdfTextRun[][] = []
  const needsFullOcr: boolean[] = []
  const ocrFailedPages = new Set<number>()

  for (let i = 0; i < pages.length; i++) {
    signal?.throwIfAborted()
    const page = pages[i]!
    runsByPage.push([...page.runs])
    needsFullOcr.push(false)

    if (page.runs.length >= OCR_DETECT.sparseTextCeiling) continue

    let need: OcrNeedResult
    try {
      need = await deps.detectPageNeed(page.bytes, page.pageIndex, page.runs, signal)
    } catch (error) {
      if (signal?.aborted) throw error
      continue
    }

    if (!need.needed) continue
    needsFullOcr[i] = true

    try {
      const merged = await deps.ocrTitleBlock(page.bytes, page.pageIndex, page.runs, signal)
      if (merged.length === 0) {
        ocrFailedPages.add(i)
      } else {
        runsByPage[i] = merged
      }
    } catch (error) {
      if (signal?.aborted) throw error
      ocrFailedPages.add(i)
    }
  }

  return { runsByPage, needsFullOcr, ocrFailedPages }
}

const volumePageText = (page: VolumeTextPage, index: number): SheetPageText => ({
  pageId: `v${page.pageIndex}`,
  number: index + 1,
  widthMm: page.widthMm,
  heightMm: page.heightMm,
  runs: page.runs,
})

/**
 * Reads a drawing volume's sheets, skipping weak label-only title-block fallback on pages where
 * title-block OCR failed or returned empty so flattened review stamps are not misread.
 */
export function readVolumeSheetsWithOcr(
  pages: readonly VolumeTextPage[],
  labels: readonly string[] | null,
  ocrFailedPages: ReadonlySet<number>,
): VolumeSheet[] {
  if (!ocrFailedPages.size) return readVolumeSheets(pages, labels)
  const skipWeakLabelFallback = new Set<string>()
  for (const index of ocrFailedPages) {
    const page = pages[index]
    if (page) skipWeakLabelFallback.add(`v${page.pageIndex}`)
  }
  const options = { skipWeakLabelFallback }
  const index = listSheets(pages.map(volumePageText), undefined, options)
  return pages.map((page, i) => {
    let read = index.sheets[i]!
    let layouts: readonly TitleBlockLayout[] = index.layouts
    let from: VolumeSheet['from'] = read.sheetNumber ? 'volume' : null
    if (!read.sheetNumber) {
      const alone = listSheets([volumePageText(page, i)], undefined, options)
      if (alone.sheets[0]?.sheetNumber) {
        read = { ...alone.sheets[0], pageId: read.pageId, number: read.number }
        layouts = alone.layouts
        from = 'page'
      }
    }
    let number = read.sheetNumber?.text.trim() || null
    if (!number) {
      number = ownLabel(labels?.[page.pageIndex] ?? null, page.pageIndex)
      if (number) from = 'label'
    }
    return {
      sourceIndex: page.pageIndex,
      number,
      title: read.title?.text.trim() || null,
      discipline: number ? sheetNumberDiscipline(number) : null,
      from,
      read,
      layouts,
    }
  })
}

/**
 * Runs full-page OCR for sparse pages of a queued sheet file that do not already have a cached
 * `mode: 'full'` `ocr` entry, writing updated `ocr`, `text`, and `callouts` entries so subsequent
 * `views`, `scales`, and `autoLinkPiece` passes operate on the full recognized text.
 */
export async function runQueuedSheetOcr(input: {
  document: PdfDocument
  sha256: string
  bytes: Uint8Array
  nativeRunsByPage: readonly (readonly PdfTextRun[])[]
  sheets: SheetIndex
  ocr: Pick<IntakeOcrDeps, 'detectPageNeed' | 'ocrFullPage'>
  signal?: AbortSignal
}): Promise<{ ran: boolean; mergedRunsByPage: PdfTextRun[][] }> {
  const { document, sha256, bytes, nativeRunsByPage, ocr, signal } = input
  let ran = false
  const mergedRunsByPage: PdfTextRun[][] = document.pages.map((_, i) => [
    ...(nativeRunsByPage[i] ?? []),
  ])

  const batch = openIndexBatch()
  try {
    for (const [i, page] of document.pages.entries()) {
      signal?.throwIfAborted()
      const nativeRuns = nativeRunsByPage[i] ?? []
      const existingOcr = await readIndexEntry<OcrEntry>(indexKey(document, page.id, 'ocr'))
      if (existingOcr?.value.mode === 'full') {
        // From the OCR itself: the `text` entry may be of an older pass version.
        mergedRunsByPage[i] = mergeWithNativeRuns(nativeRuns, existingOcr.value.runs)
        continue
      }
      if (nativeRuns.length >= OCR_DETECT.sparseTextCeiling) continue

      let need: OcrNeedResult
      try {
        need = await ocr.detectPageNeed(bytes, page.sourceIndex, nativeRuns, signal)
      } catch (error) {
        if (signal?.aborted) throw error
        continue
      }
      if (!need.needed) continue

      try {
        const { entry, mergedRuns } = await ocr.ocrFullPage(
          bytes,
          sha256,
          page.sourceIndex,
          nativeRuns,
          signal,
        )
        ran = true
        mergedRunsByPage[i] = mergedRuns
        await writeIndexEntry(indexKey(document, page.id, 'ocr'), entry)
        await writeIndexEntry(
          indexKey(document, page.id, 'text'),
          textEntryOf(mergedRuns, document.pages.length) satisfies TextEntry,
        )
        await writeIndexEntry(
          indexKey(document, page.id, 'callouts'),
          readCalloutCandidates(mergedRuns, page.sourceIndex) satisfies CalloutsEntry,
        )
      } catch (error) {
        if (signal?.aborted) throw error
      }
    }
  } finally {
    await batch.close()
  }

  return { ran, mergedRunsByPage }
}
