import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  MemoryDrawingIndexBackend,
  memoryDrawingIndexStore,
} from '../../persistence/drawing-index-store'
import { SHEET, textRun, titleBlockRuns } from '../drawing/test-fixtures'
import { findTitleBlock, listSheets, type SheetPageText } from '../drawing/title-block'
import {
  configureDrawingIndex,
  indexKey,
  readIndexEntry,
  writeIndexEntry,
} from '../drawing-index/cache'
import type { CalloutsEntry } from '../drawing-index/callout-resolver'
import { pageTextOf, type TextEntry } from '../drawing-index/text-pass'
import { withStoredOcr } from '../ocr/ocr-pass'
import { OCR_DETECT, OCR_POLICY, type OcrEntry } from '../ocr/types'
import {
  enrichVolumeTextWithTitleBlockOcr,
  readVolumeSheetsWithOcr,
  runQueuedSheetOcr,
} from './intake-ocr'
import { sheetFileDocument } from './sheet-file'
import { readVolumeSheets } from './volume'

let releaseIndex: (() => void) | null = null
afterEach(() => {
  releaseIndex?.()
  releaseIndex = null
})

/** Flattened review stamp positioned in the right-edge strip, mimicking stamped SHX sets. */
const reviewStampRuns = () => [
  textRun('Date: 14 Feb 19', 820, 480, 3),
  textRun('Foster + Partners', 820, 465, 5),
  textRun('A-999', 820, 450, 6),
]

describe('intake-ocr', () => {
  it('skips detection and title-block OCR on dense vector pages', async () => {
    const denseRuns = Array.from({ length: OCR_DETECT.sparseTextCeiling }, (_, i) =>
      textRun(`NOTE ${i}`, 50 + (i % 10) * 40, 500 - Math.floor(i / 10) * 15, 3),
    )
    const detectPageNeed = vi.fn()
    const ocrTitleBlock = vi.fn()

    const result = await enrichVolumeTextWithTitleBlockOcr(
      [{ bytes: new Uint8Array([1, 2, 3]), pageIndex: 0, ...SHEET, runs: denseRuns }],
      { detectPageNeed, ocrTitleBlock },
    )

    expect(detectPageNeed).not.toHaveBeenCalled()
    expect(ocrTitleBlock).not.toHaveBeenCalled()
    expect(result.needsFullOcr).toEqual([false])
    expect(result.ocrFailedPages.size).toBe(0)
    expect(result.runsByPage[0]).toHaveLength(denseRuns.length)
  })

  it('runs title-block strip OCR on stroked-SHX pages so real sheet numbers are read', async () => {
    const stamp1 = reviewStampRuns()
    const stamp2 = reviewStampRuns()
    const ocrRuns = [
      [...stamp1, ...titleBlockRuns({ number: 'S-0433', title: ['SLAB REINFORCEMENT PLAN'] })],
      [...stamp2, ...titleBlockRuns({ number: 'S-0434', title: ['BEAM SECTIONS'] })],
    ]
    const detectPageNeed = vi.fn(async () => ({
      needed: true as const,
      reason: 'shx' as const,
      shxRowCount: 210,
    }))
    const ocrTitleBlock = vi.fn(
      async (_bytes: Uint8Array, pageIndex: number) => ocrRuns[pageIndex]!,
    )

    const enriched = await enrichVolumeTextWithTitleBlockOcr(
      [
        { bytes: new Uint8Array([1]), pageIndex: 0, ...SHEET, runs: stamp1 },
        { bytes: new Uint8Array([2]), pageIndex: 1, ...SHEET, runs: stamp2 },
      ],
      { detectPageNeed, ocrTitleBlock },
    )

    expect(detectPageNeed).toHaveBeenCalledTimes(2)
    expect(ocrTitleBlock).toHaveBeenCalledTimes(2)
    expect(enriched.needsFullOcr).toEqual([true, true])
    expect(enriched.ocrFailedPages.size).toBe(0)

    const sheets = readVolumeSheets(
      enriched.runsByPage.map((runs, i) => ({ pageIndex: i, ...SHEET, runs })),
    )
    expect(sheets.map((s) => s.number)).toEqual(['S-0433', 'S-0434'])
    expect(sheets.map((s) => s.title)).toEqual(['SLAB REINFORCEMENT PLAN', 'BEAM SECTIONS'])
  })

  it('marks failed title-block OCR pages and avoids latching onto review stamps', async () => {
    const stamp = reviewStampRuns()
    const enriched = await enrichVolumeTextWithTitleBlockOcr(
      [{ bytes: new Uint8Array([1]), pageIndex: 0, ...SHEET, runs: stamp }],
      {
        detectPageNeed: async () => ({ needed: true, reason: 'shx', shxRowCount: 180 }),
        ocrTitleBlock: async () => {
          throw new Error('OCR worker unavailable')
        },
      },
    )

    expect(enriched.needsFullOcr).toEqual([true])
    expect(enriched.ocrFailedPages.has(0)).toBe(true)

    const sheets = readVolumeSheetsWithOcr(
      [{ pageIndex: 0, ...SHEET, runs: enriched.runsByPage[0]! }],
      null,
      enriched.ocrFailedPages,
    )
    expect(sheets[0]!.number).toBeNull()
    expect(sheets[0]!.read.titleBlockMm).toBeNull()
  })

  it('prevents skipWeakLabelFallback pages from reading a review stamp as a title block', () => {
    const stampedPage: SheetPageText = {
      pageId: 'p1',
      number: 1,
      ...SHEET,
      runs: reviewStampRuns(),
    }

    // Without options, the weak label fallback latches onto the "Date:" review stamp.
    const withoutOption = findTitleBlock([stampedPage])
    expect(withoutOption?.source).toBe('labels')

    // With skipWeakLabelFallback, the review stamp is ignored.
    const withOption = listSheets([stampedPage], undefined, {
      skipWeakLabelFallback: new Set(['p1']),
    })
    expect(withOption.layouts).toHaveLength(0)
    expect(withOption.sheets[0]).toMatchObject({
      sheetNumber: null,
      title: null,
      titleBlockMm: null,
      confidence: 'none',
    })
  })

  it('runs queued full-page OCR, writes text and callouts entries, and skips already-full pages', async () => {
    const store = memoryDrawingIndexStore(new MemoryDrawingIndexBackend())
    releaseIndex = configureDrawingIndex(store)

    const sha256 = 'b'.repeat(64)
    const document = sheetFileDocument({
      sha256,
      fileName: 'S-0433.pdf',
      byteLength: 1024,
      pages: [
        { ...SHEET, rotation: 0 },
        { ...SHEET, rotation: 0 },
      ],
    })

    // Pre-populate page 1 (second page) with an existing full-page OCR entry.
    const existingEntry: OcrEntry = {
      mode: 'full',
      modelVersion: OCR_POLICY.modelVersion,
      dpi: OCR_POLICY.defaultDpi,
      runs: [textRun('EXISTING FULL OCR', 100, 300, 3)],
      meanConfidence: 0.96,
    }
    await writeIndexEntry(indexKey(document, document.pages[1]!.id, 'ocr'), existingEntry)

    const recognizedRuns = [
      ...reviewStampRuns(),
      textRun('SEE SECTION 3/S-0434', 200, 350, 3.5),
      textRun('TYPICAL SLAB SECTION', 200, 320, 4),
    ]
    const fullOcrEntry: OcrEntry = {
      mode: 'full',
      modelVersion: OCR_POLICY.modelVersion,
      dpi: OCR_POLICY.defaultDpi,
      runs: recognizedRuns,
      meanConfidence: 0.94,
    }
    const detectPageNeed = vi.fn(async () => ({
      needed: true as const,
      reason: 'shx' as const,
      shxRowCount: 300,
    }))
    const ocrFullPage = vi.fn(async () => ({
      entry: fullOcrEntry,
      mergedRuns: recognizedRuns,
    }))

    const result = await runQueuedSheetOcr({
      document,
      sha256,
      bytes: new Uint8Array([9, 8, 7]),
      nativeRunsByPage: [reviewStampRuns(), []],
      sheets: { layouts: [], sheets: [] },
      ocr: { detectPageNeed, ocrFullPage },
    })

    expect(result.ran).toBe(true)
    // Only page 0 ran; page 1 was skipped because it already has a mode: 'full' entry.
    expect(detectPageNeed).toHaveBeenCalledTimes(1)
    expect(ocrFullPage).toHaveBeenCalledTimes(1)
    expect(result.mergedRunsByPage[0]).toEqual(recognizedRuns)
    // Page 1 has no current `text` entry: its words come from the stored OCR, and a `text` entry
    // made again from the native runs keeps them.
    const words = (runs: readonly { text: string }[]) => runs.map((run) => run.text)
    expect(words(result.mergedRunsByPage[1]!)).toEqual(['EXISTING FULL OCR'])
    const [again] = await withStoredOcr(sha256, [
      { pageIndex: 1, runs: [textRun('NATIVE', 10, 10, 3)] },
    ])
    expect(words(again!.runs)).toEqual(['NATIVE', 'EXISTING FULL OCR'])

    const storedOcr = await readIndexEntry<OcrEntry>(
      indexKey(document, document.pages[0]!.id, 'ocr'),
    )
    expect(storedOcr?.value.mode).toBe('full')

    const storedText = await readIndexEntry<TextEntry>(
      indexKey(document, document.pages[0]!.id, 'text'),
    )
    expect(storedText).not.toBeNull()
    const reconstructed = pageTextOf(storedText!.value, 0)
    expect(reconstructed.runs.map((r) => r.text)).toContain('SEE SECTION 3/S-0434')

    const storedCallouts = await readIndexEntry<CalloutsEntry>(
      indexKey(document, document.pages[0]!.id, 'callouts'),
    )
    expect(storedCallouts).not.toBeNull()
    expect(storedCallouts!.value.lines.some((line) => line.reference?.sheet === 'S-0434')).toBe(
      true,
    )
  })
})
