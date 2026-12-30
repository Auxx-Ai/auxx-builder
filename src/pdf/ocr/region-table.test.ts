import { describe, expect, it } from 'vitest'
import type { PdfBox, PdfTextRun } from '../../integrations/pdf'
import type { DrawingLine } from '../drawing/frame'
import {
  extractOcrTable,
  ocrRegion,
  ocrTableToCsv,
  ocrTableToCustomColumnRows,
  ocrTableToTsv,
  planRegionOcrTiles,
  type OcrTable,
} from './region-table'
import { OCR_POLICY, type OcrEngine, type OcrTileImage, type OcrTilePlan } from './types'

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

function fakeTileImage(plan: OcrTilePlan): OcrTileImage {
  return {
    data: new Uint8ClampedArray(4),
    width: plan.widthPx,
    height: plan.heightPx,
    boxMm: plan.boxMm,
    dpi: plan.dpi,
  }
}

describe('planRegionOcrTiles', () => {
  it('plans a single tile covering only a small region', () => {
    const region: PdfBox = { minX: 40, minY: 60, maxX: 140, maxY: 110 }
    const tiles = planRegionOcrTiles(region, { dpi: 300 })
    expect(tiles).toHaveLength(1)
    expect(tiles[0]!.boxMm).toEqual(region)
    expect(tiles[0]!.widthPx).toBe(Math.round(100 * (300 / 25.4)))
    expect(tiles[0]!.heightPx).toBe(Math.round(50 * (300 / 25.4)))
  })

  it('splits a large region into bounded overlapping tiles without exceeding region bounds', () => {
    const region: PdfBox = { minX: 50, minY: 100, maxX: 450, maxY: 400 }
    const tiles = planRegionOcrTiles(region, { dpi: 300, tileSizePx: 1024, overlapPx: 64 })
    expect(tiles.length).toBeGreaterThan(1)
    for (const tile of tiles) {
      expect(tile.widthPx).toBeGreaterThan(0)
      expect(tile.widthPx).toBeLessThanOrEqual(1024)
      expect(tile.heightPx).toBeGreaterThan(0)
      expect(tile.heightPx).toBeLessThanOrEqual(1024)
      expect(tile.boxMm.minX).toBeGreaterThanOrEqual(region.minX - 1e-6)
      expect(tile.boxMm.maxX).toBeLessThanOrEqual(region.maxX + 1e-6)
      expect(tile.boxMm.minY).toBeGreaterThanOrEqual(region.minY - 1e-6)
      expect(tile.boxMm.maxY).toBeLessThanOrEqual(region.maxY + 1e-6)
    }
    expect(Math.min(...tiles.map((t) => t.boxMm.minX))).toBeCloseTo(region.minX, 3)
    expect(Math.max(...tiles.map((t) => t.boxMm.maxX))).toBeCloseTo(region.maxX, 3)
    expect(Math.min(...tiles.map((t) => t.boxMm.minY))).toBeCloseTo(region.minY, 3)
    expect(Math.max(...tiles.map((t) => t.boxMm.maxY))).toBeCloseTo(region.maxY, 3)
  })

  it('clips negative coordinates and returns empty for degenerate regions', () => {
    const clipped = planRegionOcrTiles({ minX: -15, minY: -5, maxX: 40, maxY: 30 })
    expect(clipped).toHaveLength(1)
    expect(clipped[0]!.boxMm).toEqual({ minX: 0, minY: 0, maxX: 40, maxY: 30 })

    expect(planRegionOcrTiles({ minX: 20, minY: 10, maxX: 20, maxY: 30 })).toEqual([])
    expect(planRegionOcrTiles({ minX: 30, minY: 10, maxX: 10, maxY: 30 })).toEqual([])
    expect(planRegionOcrTiles({ minX: -20, minY: -10, maxX: -5, maxY: 20 })).toEqual([])
  })
})

describe('ocrRegion', () => {
  it('recognizes only the region, deduplicates overlaps, cleans text, and merges with native runs', async () => {
    const region: PdfBox = { minX: 100, minY: 200, maxX: 220, maxY: 260 }
    const renderedBoxes: PdfBox[] = []

    const nativeRuns: PdfTextRun[] = [
      // Inside region -> kept, suppresses overlapping OCR duplicate.
      makeRun('DOOR SCHEDULE', { minX: 105, minY: 250, maxX: 165, maxY: 256 }, { source: 'pdf' }),
      // Outside region -> ignored.
      makeRun('OUTSIDE TITLE', { minX: 10, minY: 10, maxX: 60, maxY: 18 }, { source: 'pdf' }),
    ]

    const engine: OcrEngine = {
      modelVersion: OCR_POLICY.modelVersion,
      async recognizeTile() {
        return [
          // Duplicate of native run -> dropped by mergeWithNativeRuns.
          makeRun(
            'DOOR SCHEDULE',
            { minX: 106, minY: 250, maxX: 164, maxY: 256 },
            { source: 'ocr', confidence: 0.9 },
          ),
          // Overlapping OCR pair -> higher confidence kept, prime quotes cleaned.
          makeRun(
            '3′-0″',
            { minX: 150, minY: 220, maxX: 170, maxY: 225 },
            { source: 'ocr', confidence: 0.7 },
          ),
          makeRun(
            '3′-0″ x 7′-0″',
            { minX: 150, minY: 220, maxX: 190, maxY: 225 },
            { source: 'ocr', confidence: 0.95 },
          ),
          // Second run on same row, left of dimensions.
          makeRun(
            'D-101',
            { minX: 108, minY: 220, maxX: 130, maxY: 225 },
            { source: 'ocr', confidence: 0.96 },
          ),
          // Run outside region center -> filtered out.
          makeRun(
            'STRAY NOTE',
            { minX: 225, minY: 220, maxX: 260, maxY: 225 },
            { source: 'ocr', confidence: 0.99 },
          ),
        ]
      },
    }

    const result = await ocrRegion({
      regionMm: region,
      nativeRuns,
      renderTile: async (plan) => {
        renderedBoxes.push(plan.boxMm)
        return fakeTileImage(plan)
      },
      engine,
      dpi: 300,
    })

    expect(renderedBoxes).toHaveLength(1)
    expect(renderedBoxes[0]).toEqual(region)
    expect(result.runs.map((r) => r.text)).toEqual(['DOOR SCHEDULE', 'D-101', `3'-0" x 7'-0"`])
    expect(result.text).toBe(`DOOR SCHEDULE\nD-101 3'-0" x 7'-0"`)
  })

  it('rejects with AbortError when signal is already aborted', async () => {
    const controller = new AbortController()
    controller.abort()
    const engine: OcrEngine = {
      modelVersion: OCR_POLICY.modelVersion,
      async recognizeTile() {
        return []
      },
    }
    await expect(
      ocrRegion({
        regionMm: { minX: 0, minY: 0, maxX: 50, maxY: 50 },
        nativeRuns: [],
        renderTile: async (plan) => fakeTileImage(plan),
        engine,
        signal: controller.signal,
      }),
    ).rejects.toThrow(/aborted/i)
  })
})

describe('extractOcrTable', () => {
  it('extracts a ruled rebar schedule using DrawingLine grid separators', () => {
    const region: PdfBox = { minX: 10, minY: 20, maxX: 130, maxY: 60 }
    // Grid: 3 columns [10, 40], [40, 80], [80, 130]; 3 rows (top to bottom): [48, 60], [34, 48], [20, 34].
    const lines: DrawingLine[] = [
      // Horizontal rules spanning full width (120 mm >= 40%).
      { a: { x: 10, y: 60 }, b: { x: 130, y: 60 } },
      { a: { x: 10, y: 48 }, b: { x: 130, y: 48 } },
      { a: { x: 10, y: 34 }, b: { x: 130, y: 34 } },
      { a: { x: 10, y: 20 }, b: { x: 130, y: 20 } },
      // Vertical rules spanning full height (40 mm >= 40%).
      { a: { x: 10, y: 20 }, b: { x: 10, y: 60 } },
      { a: { x: 40, y: 20 }, b: { x: 40, y: 60 } },
      { a: { x: 80, y: 20 }, b: { x: 80, y: 60 } },
      { a: { x: 130, y: 20 }, b: { x: 130, y: 60 } },
      // Short stray tick (< 40% span) -> must not split a column or row.
      { a: { x: 60, y: 36 }, b: { x: 60, y: 44 } },
    ]

    const runs: PdfTextRun[] = [
      // Header row [48, 60]
      makeRun('MARK', { minX: 14, minY: 52, maxX: 30, maxY: 56 }),
      makeRun('BAR', { minX: 44, minY: 52, maxX: 55, maxY: 56 }),
      makeRun('SIZE', { minX: 57, minY: 52, maxX: 70, maxY: 56 }),
      makeRun('SPACING', { minX: 85, minY: 52, maxX: 112, maxY: 56 }),
      // Data row 1 [34, 48]
      makeRun('B1', { minX: 16, minY: 39, maxX: 25, maxY: 43 }),
      makeRun('#5', { minX: 46, minY: 39, maxX: 56, maxY: 43 }),
      makeRun('12" O.C.', { minX: 86, minY: 39, maxX: 115, maxY: 43 }),
      // Data row 2 [20, 34] with blank middle cell
      makeRun('B2', { minX: 16, minY: 25, maxX: 25, maxY: 29 }),
      makeRun('6" O.C.', { minX: 86, minY: 25, maxX: 112, maxY: 29 }),
      // Run outside region -> ignored
      makeRun('NOTES', { minX: 150, minY: 52, maxX: 170, maxY: 56 }),
    ]

    const table = extractOcrTable(runs, region, lines)
    expect(table.headers).toEqual(['MARK', 'BAR SIZE', 'SPACING'])
    expect(table.rows).toEqual([
      ['B1', '#5', '12" O.C.'],
      ['B2', '', '6" O.C.'],
    ])
    expect(table.columnBoundsMm).toEqual([
      [10, 40],
      [40, 80],
      [80, 130],
    ])
    expect(table.rowBoundsMm).toEqual([
      [48, 60],
      [34, 48],
      [20, 34],
    ])
  })

  it('extracts an unruled scanned door schedule by clustering rows and X projection gaps', () => {
    const region: PdfBox = { minX: 0, minY: 0, maxX: 150, maxY: 80 }
    // No drawing lines; 3 columns with clear X gaps and 3 rows separated in Y.
    const runs: PdfTextRun[] = [
      // Header row (y ~ 65..69)
      makeRun('DOOR', { minX: 10, minY: 65, maxX: 24, maxY: 69 }),
      makeRun('WIDTH', { minX: 50, minY: 65.2, maxX: 68, maxY: 69.2 }),
      makeRun('FRAME', { minX: 95, minY: 64.8, maxX: 110, maxY: 68.8 }),
      makeRun('TYPE', { minX: 111.2, minY: 64.8, maxX: 124, maxY: 68.8 }),
      // Row 1 (y ~ 50..54)
      makeRun('101', { minX: 11, minY: 50, maxX: 21, maxY: 54 }),
      makeRun(`3'-0"`, { minX: 51, minY: 50, maxX: 65, maxY: 54 }),
      makeRun('HM', { minX: 96, minY: 50, maxX: 106, maxY: 54 }),
      // Row 2 (y ~ 35..39)
      makeRun('102', { minX: 11, minY: 35, maxX: 21, maxY: 39 }),
      makeRun(`3'-6"`, { minX: 51, minY: 35, maxX: 65, maxY: 39 }),
      makeRun('ALUM', { minX: 96, minY: 35, maxX: 114, maxY: 39 }),
    ]

    const table = extractOcrTable(runs, region)
    expect(table.headers).toEqual(['DOOR', 'WIDTH', 'FRAME TYPE'])
    expect(table.rows).toEqual([
      ['101', `3'-0"`, 'HM'],
      ['102', `3'-6"`, 'ALUM'],
    ])
    expect(table.columnBoundsMm).toHaveLength(3)
    expect(table.rowBoundsMm).toHaveLength(3)
    // Rows ordered top-to-bottom (higher Y first).
    expect(table.rowBoundsMm[0]![0]).toBeGreaterThan(table.rowBoundsMm[1]![1])
    expect(table.rowBoundsMm[1]![0]).toBeGreaterThan(table.rowBoundsMm[2]![1])
  })

  it('returns an empty table when no runs fall inside the region', () => {
    const runs = [makeRun('OUTSIDE', { minX: 200, minY: 200, maxX: 230, maxY: 205 })]
    const table = extractOcrTable(runs, { minX: 0, minY: 0, maxX: 50, maxY: 50 })
    expect(table).toEqual({ headers: [], rows: [], columnBoundsMm: [], rowBoundsMm: [] })
  })
})

describe('table serializers', () => {
  const sampleTable: OcrTable = {
    headers: ['Mark', 'Size', '', 'Notes'],
    rows: [
      ['D-101', `3'-0" x 7'-0"`, 'HM', 'Fire rated, 90 min'],
      ['D-102', `6'-0"`, 'ALUM', 'Line 1\nLine 2'],
    ],
    columnBoundsMm: [
      [0, 20],
      [20, 50],
      [50, 70],
      [70, 120],
    ],
    rowBoundsMm: [
      [20, 30],
      [10, 20],
      [0, 10],
    ],
  }

  it('formats RFC-4180 CSV quoting commas, quotes, and newlines', () => {
    const csv = ocrTableToCsv(sampleTable)
    expect(csv).toBe(
      [
        'Mark,Size,,Notes',
        `D-101,"3'-0"" x 7'-0""",HM,"Fire rated, 90 min"`,
        `D-102,"6'-0""",ALUM,"Line 1\nLine 2"`,
      ].join('\r\n'),
    )
    expect(ocrTableToCsv({ headers: [], rows: [], columnBoundsMm: [], rowBoundsMm: [] })).toBe('')
  })

  it('formats TSV for Excel/Google Sheets clipboard paste', () => {
    const tsv = ocrTableToTsv(sampleTable)
    expect(tsv).toBe(
      [
        'Mark\tSize\t\tNotes',
        `D-101\t3'-0" x 7'-0"\tHM\tFire rated, 90 min`,
        `D-102\t6'-0"\tALUM\tLine 1 Line 2`,
      ].join('\n'),
    )
  })

  it('converts rows to custom column records with fallback Column N names', () => {
    const records = ocrTableToCustomColumnRows(sampleTable)
    expect(records).toEqual([
      {
        Mark: 'D-101',
        Size: `3'-0" x 7'-0"`,
        'Column 3': 'HM',
        Notes: 'Fire rated, 90 min',
      },
      {
        Mark: 'D-102',
        Size: `6'-0"`,
        'Column 3': 'ALUM',
        Notes: 'Line 1\nLine 2',
      },
    ])
  })
})
