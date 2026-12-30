import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { PdfBox, PdfTextRun } from '../../integrations/pdf'
import {
  MemoryDrawingIndexBackend,
  memoryDrawingIndexStore,
} from '../../persistence/drawing-index-store'
import { configureDrawingIndex } from '../drawing-index/cache'
import { readTextEntries, textKey } from '../drawing-index/text-pass'
import { readOcrEntry, writeOcrEntry } from './ocr-pass'
import {
  OCR_REVIEW_POLICY,
  applyOcrCorrection,
  lowConfidenceItems,
  saveOcrCorrection,
} from './review'
import type { OcrEntry } from './types'

function makeRun(
  text: string,
  boxMm: PdfBox,
  extra: Partial<Pick<PdfTextRun, 'source' | 'confidence'>> = {},
): PdfTextRun {
  const h = boxMm.maxY - boxMm.minY
  return {
    text,
    startMm: { x: boxMm.minX, y: boxMm.minY + h * 0.2 },
    endMm: { x: boxMm.maxX, y: boxMm.minY + h * 0.2 },
    upMm: { x: 0, y: h },
    boxMm,
    endsLine: true,
    angleDeg: 0,
    source: 'ocr',
    ...extra,
  }
}

function makeEntry(runs: PdfTextRun[], mode: OcrEntry['mode'] = 'full'): OcrEntry {
  const meanConfidence =
    runs.length === 0 ? 1 : runs.reduce((sum, run) => sum + (run.confidence ?? 1), 0) / runs.length
  return {
    mode,
    modelVersion: 'test-ocr-v1',
    dpi: 300,
    runs,
    meanConfidence,
  }
}

describe('ocr review', () => {
  let restoreIndex: (() => void) | null = null

  beforeEach(() => {
    const store = memoryDrawingIndexStore(new MemoryDrawingIndexBackend())
    restoreIndex = configureDrawingIndex(store)
  })

  afterEach(() => {
    restoreIndex?.()
    restoreIndex = null
  })

  it('filters low-confidence runs and sorts by ascending confidence then reading order', () => {
    const runs = [
      // At threshold or above: excluded.
      makeRun('HIGH', { minX: 10, minY: 200, maxX: 30, maxY: 206 }, { confidence: 0.95 }),
      makeRun(
        'AT_THRESHOLD',
        { minX: 10, minY: 180, maxX: 30, maxY: 186 },
        { confidence: OCR_REVIEW_POLICY.confidenceThreshold },
      ),
      makeRun('NO_CONF', { minX: 10, minY: 160, maxX: 30, maxY: 166 }, { confidence: undefined }),
      // Same confidence (0.65): should sort top-to-bottom (higher maxY first), then left-to-right.
      makeRun('BOTTOM_LEFT', { minX: 20, minY: 50, maxX: 40, maxY: 56 }, { confidence: 0.65 }),
      makeRun('TOP_RIGHT', { minX: 80, minY: 150, maxX: 100, maxY: 156 }, { confidence: 0.65 }),
      makeRun('TOP_LEFT', { minX: 20, minY: 150, maxX: 40, maxY: 156 }, { confidence: 0.65 }),
      // Lowest confidence comes first regardless of position.
      makeRun('WORST', { minX: 200, minY: 10, maxX: 220, maxY: 16 }, { confidence: 0.42 }),
    ]

    const items = lowConfidenceItems(makeEntry(runs), 2)
    expect(
      items.map((item) => ({
        text: item.text,
        runIndex: item.runIndex,
        pageIndex: item.pageIndex,
      })),
    ).toEqual([
      { text: 'WORST', runIndex: 6, pageIndex: 2 },
      { text: 'TOP_LEFT', runIndex: 5, pageIndex: 2 },
      { text: 'TOP_RIGHT', runIndex: 4, pageIndex: 2 },
      { text: 'BOTTOM_LEFT', runIndex: 3, pageIndex: 2 },
    ])

    // Custom threshold narrows the list further.
    const strict = lowConfidenceItems(makeEntry(runs), 2, 0.5)
    expect(strict.map((item) => item.text)).toEqual(['WORST'])
  })

  it('applies a correction immutably while preserving geometry and source', () => {
    const original = [
      makeRun('5-0433', { minX: 10, minY: 20, maxX: 40, maxY: 28 }, { confidence: 0.55 }),
      makeRun('PLAN', { minX: 50, minY: 20, maxX: 80, maxY: 28 }, { confidence: 0.92 }),
    ]

    const updated = applyOcrCorrection(original, 0, '  S-0433  ')

    expect(updated).not.toBe(original)
    expect(original[0]!.text).toBe('5-0433')
    expect(original[0]!.confidence).toBe(0.55)

    expect(updated[0]).toEqual({
      ...original[0]!,
      text: 'S-0433',
      confidence: 1,
    })
    expect(updated[1]).toBe(original[1])

    // Out-of-bounds index returns a shallow copy without throwing.
    expect(applyOcrCorrection(original, 5, 'X')).toEqual(original)
  })

  it('persists a correction to both ocr and text entries and recomputes meanConfidence', async () => {
    const sha256 = 'sha256-review-sheet-1'
    const nativeRuns = [
      makeRun(
        'STAMP',
        { minX: 10, minY: 10, maxX: 30, maxY: 16 },
        { source: 'pdf', confidence: undefined },
      ),
    ]
    const ocrRuns = [
      makeRun('5-0433', { minX: 100, minY: 100, maxX: 140, maxY: 108 }, { confidence: 0.5 }),
      makeRun('SECTION', { minX: 150, minY: 100, maxX: 200, maxY: 108 }, { confidence: 0.9 }),
    ]
    await writeOcrEntry(sha256, 1, makeEntry(ocrRuns, 'full'))

    const updated = await saveOcrCorrection({
      sha256,
      sourceIndex: 1,
      runIndex: 0,
      newText: ' S-0433 ',
      nativeRuns,
      pageCount: 4,
    })

    expect(updated).not.toBeNull()
    expect(updated!.runs[0]!.text).toBe('S-0433')
    expect(updated!.runs[0]!.confidence).toBe(1)
    expect(updated!.meanConfidence).toBeCloseTo(0.95, 6)

    const storedOcr = await readOcrEntry(sha256, 1)
    expect(storedOcr).toEqual(updated)

    const [storedText] = await readTextEntries([textKey(sha256, 1)])
    expect(storedText?.pages).toBe(4)
    expect(storedText?.text).toContain('STAMP')
    expect(storedText?.text).toContain('S-0433')
    expect(storedText?.text).not.toContain('5-0433')
  })

  it('updates ocr entry without writing a text entry for title-block mode and returns null when missing', async () => {
    const sha256 = 'sha256-review-sheet-2'
    expect(
      await saveOcrCorrection({
        sha256,
        sourceIndex: 0,
        runIndex: 0,
        newText: 'A-101',
        pageCount: 2,
      }),
    ).toBeNull()

    await writeOcrEntry(
      sha256,
      0,
      makeEntry(
        [makeRun('A-l01', { minX: 800, minY: 20, maxX: 840, maxY: 28 }, { confidence: 0.6 })],
        'title-block',
      ),
    )

    const updated = await saveOcrCorrection({
      sha256,
      sourceIndex: 0,
      runIndex: 0,
      newText: 'A-101',
      pageCount: 2,
    })
    expect(updated?.runs[0]?.text).toBe('A-101')
    expect(updated?.meanConfidence).toBe(1)

    const [storedText] = await readTextEntries([textKey(sha256, 0)])
    expect(storedText).toBeNull()
  })
})
