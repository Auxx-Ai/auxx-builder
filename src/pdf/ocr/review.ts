/**
 * Low-confidence OCR review model and persisted word corrections.
 */
import type { PdfBox, PdfTextRun } from '../../integrations/pdf'
import { writeIndexEntry } from '../drawing-index/cache'
import { textEntryOf, textKey } from '../drawing-index/text-pass'
import { readOcrEntry, writeOcrEntry } from './ocr-pass'
import { mergeWithNativeRuns } from './tiling'
import type { OcrEntry } from './types'

/** Review thresholds for flagging uncertain OCR words. */
export const OCR_REVIEW_POLICY = Object.freeze({
  confidenceThreshold: 0.8,
})

/** One low-confidence OCR word surfaced for manual review. */
export interface OcrReviewItem {
  pageIndex: number
  runIndex: number
  text: string
  confidence: number
  boxMm: PdfBox
}

/** Input for persisting a manual correction to one cached OCR run. */
export interface SaveOcrCorrectionInput {
  sha256: string
  sourceIndex: number
  runIndex: number
  newText: string
  nativeRuns?: readonly PdfTextRun[]
  pageCount?: number
}

function meanConfidenceOf(runs: readonly PdfTextRun[]): number {
  if (runs.length === 0) return 1
  return runs.reduce((sum, run) => sum + (run.confidence ?? 1), 0) / runs.length
}

/**
 * Returns all runs in `entry` whose confidence is below `threshold` (default
 * `OCR_REVIEW_POLICY.confidenceThreshold`), sorted by ascending confidence and then top-to-bottom,
 * left-to-right reading order in page millimetres (Y up).
 */
export function lowConfidenceItems(
  entry: OcrEntry,
  pageIndex: number,
  threshold: number = OCR_REVIEW_POLICY.confidenceThreshold,
): OcrReviewItem[] {
  const items: OcrReviewItem[] = []
  for (let runIndex = 0; runIndex < entry.runs.length; runIndex++) {
    const run = entry.runs[runIndex]!
    const confidence = run.confidence ?? 1
    if (confidence < threshold) {
      items.push({
        pageIndex,
        runIndex,
        text: run.text,
        confidence,
        boxMm: run.boxMm,
      })
    }
  }
  items.sort((a, b) => {
    if (Math.abs(a.confidence - b.confidence) > 1e-9) return a.confidence - b.confidence
    if (Math.abs(a.boxMm.maxY - b.boxMm.maxY) > 1e-6) return b.boxMm.maxY - a.boxMm.maxY
    if (Math.abs(a.boxMm.minX - b.boxMm.minX) > 1e-6) return a.boxMm.minX - b.boxMm.minX
    return a.runIndex - b.runIndex
  })
  return items
}

/**
 * Returns a new runs array where `runs[runIndex]` has its text replaced with `newText.trim()` and
 * its confidence raised to `1`, preserving its geometry and source metadata.
 */
export function applyOcrCorrection(
  runs: readonly PdfTextRun[],
  runIndex: number,
  newText: string,
): PdfTextRun[] {
  if (!Number.isInteger(runIndex) || runIndex < 0 || runIndex >= runs.length) {
    return [...runs]
  }
  const next = [...runs]
  const target = runs[runIndex]!
  next[runIndex] = {
    ...target,
    text: newText.trim(),
    confidence: 1,
  }
  return next
}

/**
 * Reads the cached `OcrEntry` for `(sha256, sourceIndex)`, applies the word correction, recalculates
 * `meanConfidence`, writes the updated `OcrEntry`, and—when `entry.mode === 'full'` and `pageCount`
 * is provided—updates the stored `text` pass with merged runs so search sees the correction.
 */
export async function saveOcrCorrection(input: SaveOcrCorrectionInput): Promise<OcrEntry | null> {
  const entry = await readOcrEntry(input.sha256, input.sourceIndex)
  if (!entry) return null
  if (
    !Number.isInteger(input.runIndex) ||
    input.runIndex < 0 ||
    input.runIndex >= entry.runs.length
  ) {
    return null
  }
  const runs = applyOcrCorrection(entry.runs, input.runIndex, input.newText)
  const updated: OcrEntry = {
    ...entry,
    runs,
    meanConfidence: meanConfidenceOf(runs),
  }
  await writeOcrEntry(input.sha256, input.sourceIndex, updated)
  if (updated.mode === 'full' && input.pageCount !== undefined) {
    const mergedRuns = mergeWithNativeRuns(input.nativeRuns ?? [], runs)
    await writeIndexEntry(
      textKey(input.sha256, input.sourceIndex),
      textEntryOf(mergedRuns, input.pageCount),
      true,
    )
  }
  return updated
}
