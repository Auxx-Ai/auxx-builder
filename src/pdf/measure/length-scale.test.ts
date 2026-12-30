import { describe, expect, it } from 'vitest'
import { markupHistory } from '../commands/test-fixtures'
import type { PdfCalibration, PdfMeasureFormat } from '../model/calibration'
import type { PdfDocument } from '../model/document'
import {
  PAPER_LENGTH_HINT,
  pdfLengthBarFormat,
  pdfLengthScale,
  pdfLengthScaleAt,
} from './length-scale'

const IMPERIAL: PdfMeasureFormat = {
  length: { units: 'imperial', imperialDenominator: 16 },
  areaUnit: 'ft2',
  areaDecimals: 2,
  volumeUnit: 'ft3',
  volumeDecimals: 2,
  angleDecimals: 1,
  slopeFormat: 'rise-12',
}

const scale = (
  id: string,
  ratio: number,
  region: PdfCalibration['region'] = null,
  format: PdfMeasureFormat = IMPERIAL,
): PdfCalibration => ({
  id,
  pageId: 'page-1',
  region,
  ratio,
  source: { kind: 'preset', presetId: 'arch-1-4' },
  format,
})

/** Two scale regions side by side: 1/4″ = 1′-0″ left of x = 100, 1/8″ = 1′-0″ right of it. */
function twoRegions(document: PdfDocument): PdfDocument {
  document.records.calibrations.push(
    scale('left', 48, {
      name: 'Plan',
      outline: [
        { x: 0, y: 0 },
        { x: 100, y: 0 },
        { x: 100, y: 200 },
        { x: 0, y: 200 },
      ],
    }),
    scale('right', 96, {
      name: 'Detail',
      outline: [
        { x: 100, y: 0 },
        { x: 200, y: 0 },
        { x: 200, y: 200 },
        { x: 100, y: 200 },
      ],
    }),
  )
  return document
}

describe('the calibrated length format (A1)', () => {
  it('shows and reads real lengths on a 1/4″ = 1′-0″ page', () => {
    const document = markupHistory().document
    document.records.calibrations.push(scale('c1', 48))
    const s = pdfLengthScaleAt(document, 'page-1', { x: 10, y: 10 }, 'mm')
    expect(s.calibration?.id).toBe('c1')
    expect(s.hint).toBeNull()
    // 3″ of paper is 12′-0″.
    expect(s.shown(76.2)).toBeCloseTo(12 * 304.8, 9)
    expect(s.format(76.2)).toBe('12′-0″')
    expect(s.paper(12 * 304.8)).toBeCloseTo(76.2, 9)
    // A bare number is feet; marks and inches read too; all back in paper mm.
    const bare = s.parse('12')
    const marks = s.parse('12′-0″')
    const inches = s.parse('144"')
    for (const parsed of [bare, marks, inches]) {
      expect(parsed.ok).toBe(true)
      if (parsed.ok) expect(parsed.millimeters).toBeCloseTo(76.2, 9)
    }
  })

  it('takes the scale under each point across two scale regions', () => {
    const document = twoRegions(markupHistory().document)
    const left = pdfLengthScaleAt(document, 'page-1', { x: 50, y: 50 }, 'mm')
    const right = pdfLengthScaleAt(document, 'page-1', { x: 150, y: 50 }, 'mm')
    expect(left.ratio).toBe(48)
    expect(right.ratio).toBe(96)
    // The same 25.4 mm of paper: 4′-0″ on the left, 8′-0″ on the right.
    expect(left.format(25.4)).toBe('4′-0″')
    expect(right.format(25.4)).toBe('8′-0″')
    // Outside both regions with no page scale: paper.
    expect(pdfLengthScaleAt(document, 'page-1', { x: 250, y: 50 }, 'mm').calibration).toBeNull()
  })

  it('shows paper lengths in the paper units on an uncalibrated page, marked (paper)', () => {
    const document = markupHistory().document
    const mm = pdfLengthScaleAt(document, 'page-1', { x: 10, y: 10 }, 'mm')
    expect(mm.ratio).toBe(1)
    expect(mm.hint).toBe(PAPER_LENGTH_HINT)
    expect(mm.format(76.25)).toBe('76.3 mm')
    const parsed = mm.parse('20')
    expect(parsed.ok && parsed.millimeters).toBe(20)
    const inches = pdfLengthScale(null, 'in')
    expect(inches.preferences.displayUnits).toBe('imperial')
    expect(inches.format(25.4)).toContain('1')
  })

  it('gives bar lengths the shown value and format (survey feet fall back to feet units)', () => {
    const survey = pdfLengthScale(
      scale('s', 120, null, { ...IMPERIAL, length: { units: 'survey-feet', decimalPlaces: 2 } }),
      'mm',
    )
    const bar = pdfLengthBarFormat(survey, 10)
    expect(bar.valueMm).toBeCloseTo(1200, 9)
    expect(bar.units).toBe('feet')
    expect(bar.preferences.displayUnits).toBe('survey-feet')
    const paper = pdfLengthBarFormat(pdfLengthScale(null, 'mm'), 10)
    expect(paper).toMatchObject({ valueMm: 10, units: 'metric' })
  })
})
