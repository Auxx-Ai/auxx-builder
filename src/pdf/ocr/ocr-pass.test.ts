import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { PdfBox, PdfTextRun } from '../../integrations/pdf'
import {
  MemoryDrawingIndexBackend,
  memoryDrawingIndexStore,
} from '../../persistence/drawing-index-store'
import { configureDrawingIndex } from '../drawing-index/cache'
import { readTextEntries, textKey } from '../drawing-index/text-pass'
import { clearOcrEntry, isOcrEntry, ocrPage, ocrTitleBlockStrips, readOcrEntry } from './ocr-pass'
import type { OcrEngine, OcrTileImage, OcrTilePlan } from './types'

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
    ...extra,
  }
}

const renderFakeTile = async (plan: OcrTilePlan): Promise<OcrTileImage> => ({
  data: new Uint8ClampedArray(4),
  width: 1,
  height: 1,
  boxMm: plan.boxMm,
  dpi: plan.dpi,
})

describe('ocr-pass', () => {
  let restoreIndex: (() => void) | null = null

  beforeEach(() => {
    const store = memoryDrawingIndexStore(new MemoryDrawingIndexBackend())
    restoreIndex = configureDrawingIndex(store)
  })

  afterEach(() => {
    restoreIndex?.()
    restoreIndex = null
  })

  it('runs full-page OCR, stores ocr and text entries, and clears ocr cleanly', async () => {
    const sha256 = 'sha256-test-sheet-1'
    const nativeRuns = [
      makeRun('STAMPED', { minX: 10, minY: 10, maxX: 40, maxY: 16 }, { source: 'pdf' }),
    ]
    const fakeEngine: OcrEngine = {
      modelVersion: 'test-ocr-v1',
      async recognizeTile() {
        return [
          makeRun(
            'STAMPED',
            { minX: 10, minY: 10, maxX: 40, maxY: 16 },
            { source: 'ocr', confidence: 0.9 },
          ),
          makeRun(
            '3 / A-501',
            { minX: 100, minY: 100, maxX: 130, maxY: 106 },
            { source: 'ocr', confidence: 0.8 },
          ),
          makeRun(
            '12′-6″',
            { minX: 200, minY: 100, maxX: 230, maxY: 106 },
            { source: 'ocr', confidence: 1.0 },
          ),
        ]
      },
    }

    const progress: [number, number][] = []
    const { entry, mergedRuns } = await ocrPage(
      {
        sha256,
        sourceIndex: 0,
        pages: 3,
        widthMm: 150,
        heightMm: 150,
        nativeRuns,
        renderTile: renderFakeTile,
        engine: fakeEngine,
      },
      {
        dpi: 150,
        onProgress: (done, total) => progress.push([done, total]),
      },
    )

    expect(entry.mode).toBe('full')
    expect(entry.modelVersion).toBe('test-ocr-v1')
    expect(entry.dpi).toBe(150)
    expect(entry.runs.map((r) => r.text)).toEqual(['STAMPED', '3/A-501', `12'-6"`])
    expect(entry.meanConfidence).toBeCloseTo(0.9, 3)
    // Native "STAMPED" kept; duplicate OCR "STAMPED" dropped in mergedRuns.
    expect(mergedRuns.map((r) => r.text)).toEqual(['STAMPED', '3/A-501', `12'-6"`])
    expect(mergedRuns[0]!.source).toBe('pdf')
    expect(progress.at(-1)).toEqual([1, 1])

    const storedOcr = await readOcrEntry(sha256, 0)
    expect(isOcrEntry(storedOcr)).toBe(true)
    expect(storedOcr).toEqual(entry)

    const [storedText] = await readTextEntries([textKey(sha256, 0)])
    expect(storedText?.pages).toBe(3)
    expect(storedText?.text).toContain('3/A-501')
    expect(storedText?.text).toContain(`12'-6"`)

    await clearOcrEntry(sha256, 0)
    expect(await readOcrEntry(sha256, 0)).toBeNull()
  })

  it('runs title-block strip OCR without writing a full-page text entry', async () => {
    const sha256 = 'sha256-test-sheet-2'
    let tileCount = 0
    const fakeEngine: OcrEngine = {
      modelVersion: 'test-ocr-v1',
      async recognizeTile(tile) {
        tileCount++
        // Emit sheet number only for the right-edge strip tile.
        if (tile.boxMm.maxX > 850) {
          return [
            makeRun(
              'S-0433',
              { minX: 860, minY: 40, maxX: 900, maxY: 50 },
              { source: 'ocr', confidence: 0.94 },
            ),
          ]
        }
        return []
      },
    }

    const { entry, mergedRuns } = await ocrTitleBlockStrips(
      {
        sha256,
        sourceIndex: 2,
        widthMm: 914,
        heightMm: 1219,
        nativeRuns: [],
        renderTile: renderFakeTile,
        engine: fakeEngine,
      },
      { dpi: 150 },
    )

    expect(tileCount).toBeGreaterThan(0)
    expect(entry.mode).toBe('title-block')
    expect(mergedRuns.map((r) => r.text)).toEqual(['S-0433'])

    const storedOcr = await readOcrEntry(sha256, 2)
    expect(storedOcr?.mode).toBe('title-block')
    const [storedText] = await readTextEntries([textKey(sha256, 2)])
    expect(storedText).toBeNull()
  })
})
