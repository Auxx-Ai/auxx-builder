import { describe, expect, it } from 'vitest'
import type { PdfTextRun } from '../../integrations/pdf/text'
import { MM_PER_FOOT, MM_PER_INCH } from '../../units/length'
import type { DrawingLine } from '../drawing/frame'
import {
  countHitsFromText,
  ocrEditFontClass,
  proposeCalibrationFromDimension,
  proposeScalesFromNotes,
} from './drawing-tools'

function makeRun(
  text: string,
  x: number,
  y: number,
  width = 20,
  height = 4,
  extra: Partial<PdfTextRun> = {},
): PdfTextRun {
  return {
    text,
    startMm: { x, y },
    endMm: { x: x + width, y },
    upMm: { x: 0, y: height },
    boxMm: { minX: x, minY: y - height * 0.2, maxX: x + width, maxY: y + height * 0.8 },
    endsLine: true,
    ...extra,
  }
}

describe('proposeCalibrationFromDimension', () => {
  it('calibrates imperial dimension against parallel dimension linework', () => {
    const dimRun = makeRun(`12'-6"`, 90, 55, 16, 4, { source: 'ocr' })
    // 12'-6" = 3810 mm; at 1/4" = 1'-0" (ratio 48), paper length = 3810 / 48 = 79.375 mm
    const paperLen = (12 * MM_PER_FOOT + 6 * MM_PER_INCH) / 48
    const dimLine: DrawingLine = { a: { x: 60, y: 50 }, b: { x: 60 + paperLen, y: 50 } }
    const crossLine: DrawingLine = { a: { x: 98, y: 20 }, b: { x: 98, y: 90 } }
    const farLine: DrawingLine = { a: { x: 60, y: 20 }, b: { x: 60 + paperLen, y: 20 } }

    const proposal = proposeCalibrationFromDimension(
      [dimRun],
      { x: 98, y: 56 },
      {
        lines: [crossLine, farLine, dimLine],
      },
    )

    expect(proposal).not.toBeNull()
    expect(proposal?.source).toBe('dimension-line')
    expect(proposal?.lengthMm).toBeCloseTo(3810, 6)
    expect(proposal?.pointA).toEqual(dimLine.a)
    expect(proposal?.pointB).toEqual(dimLine.b)
    expect(proposal?.paperDistanceMm).toBeCloseTo(paperLen, 6)
    expect(proposal?.ratio).toBeCloseTo(48, 6)
  })

  it('falls back to text-span for metric dimension without matching linework', () => {
    const run = makeRun('3800', 40, 80, 19, 4, { source: 'ocr' })
    const tooShortLine: DrawingLine = { a: { x: 45, y: 76 }, b: { x: 55, y: 76 } }

    const proposal = proposeCalibrationFromDimension(
      [run],
      { x: 50, y: 81 },
      {
        lines: [tooShortLine],
      },
    )

    expect(proposal).not.toBeNull()
    expect(proposal?.source).toBe('text-span')
    expect(proposal?.lengthMm).toBe(3800)
    expect(proposal?.pointA).toEqual(run.startMm)
    expect(proposal?.pointB).toEqual(run.endMm)
    expect(proposal?.paperDistanceMm).toBeCloseTo(19, 6)
    expect(proposal?.ratio).toBeCloseTo(200, 6)
  })

  it('returns null for non-dimension text or clicks outside radius', () => {
    const label = makeRun('FIRST FLOOR PLAN', 40, 80, 40, 5)
    const dim = makeRun('3800', 200, 200, 20, 4)

    expect(proposeCalibrationFromDimension([label], { x: 50, y: 81 })).toBeNull()
    expect(
      proposeCalibrationFromDimension([label, dim], { x: 50, y: 81 }, { radiusMm: 20 }),
    ).toBeNull()
  })
})

describe('proposeScalesFromNotes', () => {
  it('parses imperial and metric scale notes, filters by region, deduplicates, and sorts by reading order', () => {
    const runs: PdfTextRun[] = [
      makeRun('SCALE 1:50', 20, 40, 30, 4, { source: 'ocr' }),
      makeRun(`1/4" = 1'-0"`, 20, 120, 30, 4, { source: 'pdf' }),
      makeRun(`SCALE: 1/4" = 1'-0"`, 120, 120, 40, 4, { source: 'ocr' }),
      makeRun('NTS', 20, 100, 12, 4, { source: 'pdf' }),
      makeRun('1:100', 260, 120, 20, 4, { source: 'shx-annotation' }),
    ]

    const all = proposeScalesFromNotes(runs)
    expect(all.map((p) => p.ratio)).toEqual([48, 100, 50])
    expect(all[0]?.family).toBe('imperial')
    expect(all[0]?.source).toBe('pdf')
    expect(all[2]?.family).toBe('metric')
    expect(all[2]?.source).toBe('ocr')

    const insideRegion = proposeScalesFromNotes(runs, { minX: 0, minY: 0, maxX: 200, maxY: 200 })
    expect(insideRegion.map((p) => p.ratio)).toEqual([48, 50])
  })
})

describe('countHitsFromText', () => {
  it('matches whole words across punctuation without false-matching longer tokens', () => {
    const runs: PdfTextRun[] = [
      makeRun('W509', 10, 100, 16, 4, { source: 'ocr' }),
      makeRun('3-W509', 50, 100, 24, 4, { source: 'ocr' }),
      makeRun('W5090', 90, 100, 20, 4, { source: 'pdf' }),
      makeRun('w509', 130, 100, 16, 4, { source: 'shx-annotation' }),
    ]

    const hits = countHitsFromText(runs, 'W509')
    expect(hits.map((h) => h.text)).toEqual(['W509', 'W509', 'w509'])
    expect(hits[0]?.center.x).toBeCloseTo(18, 6)
    expect(hits[1]?.center.x).toBeGreaterThan(58)
    expect(hits[1]?.source).toBe('ocr')

    const sensitive = countHitsFromText(runs, 'W509', { caseSensitive: true })
    expect(sensitive).toHaveLength(2)

    const partial = countHitsFromText(runs, 'W509', { wholeWord: false })
    expect(partial).toHaveLength(4)

    const inRegion = countHitsFromText(runs, 'W509', {
      regionMm: { minX: 0, minY: 90, maxX: 80, maxY: 110 },
    })
    expect(inRegion).toHaveLength(2)
    expect(countHitsFromText(runs, '   ')).toEqual([])
  })
})

describe('ocrEditFontClass', () => {
  it('returns sans for OCR runs and delegates native/SHX runs to pdfTextFontClass', () => {
    expect(ocrEditFontClass({ source: 'ocr', fontFamily: 'Times New Roman' })).toBe('sans')
    expect(ocrEditFontClass({ source: 'ocr', fontFamily: 'Courier New' })).toBe('sans')
    expect(ocrEditFontClass({ source: 'pdf', fontFamily: 'Times New Roman' })).toBe('serif')
    expect(ocrEditFontClass({ source: 'shx-annotation', fontFamily: 'Courier New' })).toBe('mono')
    expect(ocrEditFontClass({ fontFamily: undefined })).toBe('sans')
  })
})
