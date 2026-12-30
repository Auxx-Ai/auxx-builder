import { describe, expect, it } from 'vitest'
import type { PdfBox, PdfTextRun } from '../../integrations/pdf'
import {
  cleanupOcrRuns,
  cleanupOcrText,
  mergeTiledRuns,
  mergeWithNativeRuns,
  type OcrReadingAngle,
  ocrRunInBox,
  planOcrTiles,
} from './tiling'
import { OCR_POLICY, type OcrTileRun } from './types'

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

describe('planOcrTiles', () => {
  const archE = { widthMm: 914, heightMm: 1219 }

  it('partitions ARCH E into bounded overlapping tiles covering the full sheet', () => {
    const tiles = planOcrTiles(archE.widthMm, archE.heightMm)
    expect(tiles.length).toBeGreaterThan(1)
    for (const tile of tiles) {
      expect(tile.widthPx).toBeGreaterThan(0)
      expect(tile.widthPx).toBeLessThanOrEqual(OCR_POLICY.tileSizePx)
      expect(tile.heightPx).toBeGreaterThan(0)
      expect(tile.heightPx).toBeLessThanOrEqual(OCR_POLICY.tileSizePx)
      expect(tile.dpi).toBe(OCR_POLICY.defaultDpi)
    }
    expect(Math.min(...tiles.map((t) => t.boxMm.minX))).toBeCloseTo(0, 3)
    expect(Math.max(...tiles.map((t) => t.boxMm.maxX))).toBeCloseTo(archE.widthMm, 3)
    expect(Math.min(...tiles.map((t) => t.boxMm.minY))).toBeCloseTo(0, 3)
    expect(Math.max(...tiles.map((t) => t.boxMm.maxY))).toBeCloseTo(archE.heightMm, 3)

    // Adjacent tiles in the first row must overlap by roughly tileOverlapPx.
    const firstRow = tiles.filter((t) => t.boxMm.minY === 0)
    expect(firstRow.length).toBeGreaterThan(1)
    const overlapMm = firstRow[0]!.boxMm.maxX - firstRow[1]!.boxMm.minX
    const expectedOverlapMm = OCR_POLICY.tileOverlapPx / (OCR_POLICY.defaultDpi / 25.4)
    expect(overlapMm).toBeCloseTo(expectedOverlapMm, 1)
  })

  it('plans strictly fewer tiles in title-block mode and covers only right and bottom strips', () => {
    const fullTiles = planOcrTiles(archE.widthMm, archE.heightMm, { mode: 'full' })
    const tbTiles = planOcrTiles(archE.widthMm, archE.heightMm, { mode: 'title-block' })
    expect(tbTiles.length).toBeGreaterThan(0)
    expect(tbTiles.length).toBeLessThan(fullTiles.length)

    // A point in the interior drawing field (center-left, upper half) should not be covered.
    const interior = { x: archE.widthMm * 0.35, y: archE.heightMm * 0.65 }
    const coversPoint = (pt: { x: number; y: number }) =>
      tbTiles.some(
        (t) =>
          pt.x >= t.boxMm.minX &&
          pt.x <= t.boxMm.maxX &&
          pt.y >= t.boxMm.minY &&
          pt.y <= t.boxMm.maxY,
      )
    expect(coversPoint(interior)).toBe(false)
    // Points inside the right-edge strip and bottom-edge strip must be covered.
    expect(coversPoint({ x: archE.widthMm * 0.9, y: archE.heightMm * 0.5 })).toBe(true)
    expect(coversPoint({ x: archE.widthMm * 0.3, y: archE.heightMm * 0.1 })).toBe(true)
    expect(coversPoint({ x: archE.widthMm * 0.9, y: archE.heightMm * 0.1 })).toBe(true)
  })
})

describe('mergeTiledRuns', () => {
  it('deduplicates overlapping runs across tile borders keeping higher-confidence and fuller text', () => {
    const lowConf = makeRun(
      'S-101',
      { minX: 100, minY: 50, maxX: 120, maxY: 56 },
      { source: 'ocr', confidence: 0.72 },
    )
    const highConf = makeRun(
      'S-101',
      { minX: 100.5, minY: 50.1, maxX: 120.5, maxY: 56.1 },
      { source: 'ocr', confidence: 0.96 },
    )
    const clipped = makeRun(
      '501',
      { minX: 205, minY: 80, maxX: 215, maxY: 85 },
      { source: 'ocr', confidence: 0.93 },
    )
    const full = makeRun(
      '3/A-501',
      { minX: 195, minY: 80, maxX: 216, maxY: 85 },
      { source: 'ocr', confidence: 0.91 },
    )
    const distinct = makeRun(
      'GRID A',
      { minX: 300, minY: 120, maxX: 325, maxY: 126 },
      { source: 'ocr', confidence: 0.88 },
    )

    const merged = mergeTiledRuns([lowConf, highConf, clipped, full, distinct])
    expect(merged).toHaveLength(3)
    expect(merged[0]).toEqual(highConf)
    expect(merged[1]).toEqual(full)
    expect(merged[2]).toEqual(distinct)
  })
})

describe('mergeTiledRuns at tile borders', () => {
  /** `text` with letters 2 mm apart and 3 mm high, its first letter's cell starting at `from`. */
  const piece = (
    text: string,
    from: number,
    cut: { start?: boolean; end?: boolean } = {},
    angle: OcrReadingAngle = 0,
    across = 50,
  ): OcrTileRun => {
    const to = from + text.length * 2
    const box: PdfBox =
      angle === 0
        ? { minX: from, maxX: to, minY: across, maxY: across + 3 }
        : angle === 90
          ? { minX: across, maxX: across + 3, minY: from, maxY: to }
          : { minX: across, maxX: across + 3, minY: -to, maxY: -from }
    return {
      ...ocrRunInBox(box, angle, text, 0.9),
      piece: {
        charsMm: [...text].map((_, i) => from + i * 2 + 1),
        cutStart: cut.start ?? false,
        cutEnd: cut.end ?? false,
      },
    }
  }

  it('joins the halves of a cut line in every reading direction, without doubled letters', () => {
    for (const angle of [0, 90, 270] as const) {
      const first = piece('CONTRACTOR SHALL VER', 100, { end: true }, angle)
      const second = piece('HALL VERIFY ALL', 124, { start: true }, angle)
      for (const runs of [
        [first, second],
        [second, first],
      ]) {
        const merged = mergeTiledRuns(runs)
        expect(merged, String(angle)).toHaveLength(1)
        expect(merged[0]!.text, String(angle)).toBe('CONTRACTOR SHALL VERIFY ALL')
        expect(merged[0]).not.toHaveProperty('piece')
        const { startMm, endMm } = merged[0]!
        expect(Math.hypot(endMm.x - startMm.x, endMm.y - startMm.y)).toBeCloseTo(54)
      }
    }
  })

  it('leaves out the letter a border cut through, and joins a line over three tiles', () => {
    const merged = mergeTiledRuns([
      piece('SHEAR WALLS LEI', 0, { end: true }),
      piece('ILLS LEVEL B3 EAST I', 14, { start: true, end: true }),
      piece('3 EAST ELEVATION', 38, { start: true }),
    ])
    expect(merged.map((run) => run.text)).toEqual(['SHEAR WALLS LEVEL B3 EAST ELEVATION'])
  })

  it('drops a cut fragment of a line another tile holds whole, and joins no separate texts', () => {
    const whole = piece('ADMISSIONS', 100)
    expect(mergeTiledRuns([piece('ADMISS', 100, { end: true }), whole])[0]!.text).toBe('ADMISSIONS')

    const apart = [
      piece('ROOM', 100, { end: true }),
      piece('AREA', 104, { start: true }, 0, 54),
      piece('W12', 130, { start: true }),
    ]
    expect(mergeTiledRuns(apart).map((run) => run.text)).toEqual(['ROOM', 'AREA', 'W12'])
    // Two readings that overlap but that no border cut stay as the detector found them.
    const uncut = [piece('GRID A', 0), piece('B LINE', 10)]
    expect(mergeTiledRuns(uncut)).toHaveLength(2)
  })
})

describe('mergeWithNativeRuns', () => {
  it('keeps all native runs and drops OCR runs overlapping a native run by more than 50%', () => {
    const native = [
      makeRun('APPROVED', { minX: 10, minY: 10, maxX: 40, maxY: 16 }, { source: 'pdf' }),
    ]
    const ocr = [
      // Heavy overlap (> 50%) with native stamp -> dropped.
      makeRun('APPROVED', { minX: 11, minY: 10, maxX: 39, maxY: 16 }, { source: 'ocr' }),
      // Slight overlap (< 50%) -> kept.
      makeRun('NOTE', { minX: 35, minY: 10, maxX: 60, maxY: 16 }, { source: 'ocr' }),
      // Disjoint drawing text -> kept.
      makeRun('LEVEL 1 PLAN', { minX: 100, minY: 200, maxX: 150, maxY: 208 }, { source: 'ocr' }),
    ]

    const merged = mergeWithNativeRuns(native, ocr)
    expect(merged.map((r) => r.text)).toEqual(['APPROVED', 'NOTE', 'LEVEL 1 PLAN'])
    expect(merged[0]!.source).toBe('pdf')
  })
})

describe('cleanupOcrText & cleanupOcrRuns', () => {
  it('normalizes drawing dimensions and callouts while preserving engineering symbols', () => {
    const cases: readonly [string, string][] = [
      ['12′-6″', `12'-6"`],
      ['12′–6 1 / 2″', `12'-6 1/2"`],
      ['3 / A-501', '3/A-501'],
      ['10 / S-0433', '10/S-0433'],
      ['Ø16 @ 150 ±5mm 45°', 'Ø16 @ 150 ±5mm 45°'],
      ['  LEVEL   2   FRAMING  ', 'LEVEL 2 FRAMING'],
    ]
    for (const [input, expected] of cases) {
      expect(cleanupOcrText(input), input).toBe(expected)
    }
  })

  it('cleans runs and drops whitespace-only runs without mutating inputs', () => {
    const runs = [
      makeRun('12′-6″', { minX: 0, minY: 0, maxX: 20, maxY: 5 }, { source: 'ocr' }),
      makeRun('   ', { minX: 30, minY: 0, maxX: 40, maxY: 5 }, { source: 'ocr' }),
      makeRun('3 / A-501', { minX: 50, minY: 0, maxX: 70, maxY: 5 }, { source: 'ocr' }),
    ]
    const cleaned = cleanupOcrRuns(runs)
    expect(cleaned.map((r) => r.text)).toEqual([`12'-6"`, '3/A-501'])
    expect(runs[0]!.text).toBe('12′-6″')
  })
})
