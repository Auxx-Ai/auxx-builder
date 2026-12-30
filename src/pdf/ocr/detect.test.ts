import { describe, expect, it } from 'vitest'
import type { PageLinework } from '../../integrations/pdf/linework'
import type { PageImagePlacement } from '../../integrations/pdf/page-images'
import type { PdfTextRun } from '../../integrations/pdf/text'
import type { ShxRow, ShxText } from '../drawing/shx-text'
import { detectOcrNeed, imageAreaShareOf, titleBlockStripBoxes } from './detect'
import { OCR_DETECT, OCR_POLICY } from './types'

const makeRuns = (count: number, text = 'NOTE'): PdfTextRun[] =>
  Array.from({ length: count }, (_, i) => ({
    text: text ? `${text} ${i}` : '   ',
    startMm: { x: 10, y: 10 + i * 5 },
    endMm: { x: 40, y: 10 + i * 5 },
    upMm: { x: 0, y: 3 },
    boxMm: { minX: 10, minY: 10 + i * 5, maxX: 40, maxY: 13 + i * 5 },
    endsLine: true,
    angleDeg: 0,
  }))

const makeShx = (rowCount: number): ShxText => ({
  segments: new Uint32Array(0),
  rows: Array.from(
    { length: rowCount },
    (_, i): ShxRow => ({
      box: { minX: 10, minY: 10 + i * 4, maxX: 40, maxY: 13 + i * 4 },
      direction: 'h',
      heightMm: 2.5,
      segmentCount: 12,
    }),
  ),
})

const fullPageImage: PageImagePlacement = {
  origin: { x: 0, y: 0 },
  edgeS: { x: 1, y: 0 },
  edgeT: { x: 0, y: 1 },
  clip: null,
}

describe('imageAreaShareOf', () => {
  it('computes clipped raster coverage in [0, 1]', () => {
    expect(imageAreaShareOf([])).toBe(0)
    expect(imageAreaShareOf([fullPageImage])).toBeCloseTo(1)

    // Full-page image clipped to the bottom-left quadrant covers 25%.
    expect(
      imageAreaShareOf([{ ...fullPageImage, clip: { minX: 0, minY: 0, maxX: 0.5, maxY: 0.5 } }]),
    ).toBeCloseTo(0.25)

    // Overlapping images cap at 1.
    expect(imageAreaShareOf([fullPageImage, fullPageImage])).toBe(1)
  })
})

describe('detectOcrNeed', () => {
  it('flags scanned pages with large raster coverage and sparse text, but skips OCRd scans', () => {
    const scan = detectOcrNeed({
      widthMm: 914.4,
      heightMm: 609.6,
      runs: makeRuns(5),
      images: [fullPageImage],
    })
    expect(scan).toEqual({ needed: true, reason: 'scan', imageAreaShare: 1 })

    const alreadyOcrd = detectOcrNeed({
      widthMm: 914.4,
      heightMm: 609.6,
      runs: makeRuns(OCR_DETECT.maxScanRealRuns + 20),
      images: [fullPageImage],
    })
    expect(alreadyOcrd).toEqual({ needed: false })
  })

  it('flags stamped SHX drawings and skips normal vector drawings', () => {
    // Stamped SHX drawing (like CON-000000-001): 20 review-stamp runs vs. 150 SHX rows.
    const stampedShx = detectOcrNeed({
      widthMm: 914.4,
      heightMm: 609.6,
      runs: makeRuns(20),
      shx: makeShx(150),
    })
    expect(stampedShx).toEqual({ needed: true, reason: 'shx', shxRowCount: 150 })

    // Normal vector drawing with abundant real text and a few SHX-like strokes.
    const normalVector = detectOcrNeed({
      widthMm: 914.4,
      heightMm: 609.6,
      runs: makeRuns(300),
      shx: makeShx(30),
    })
    expect(normalVector).toEqual({ needed: false })
  })

  it('ignores whitespace-only runs and skips geometric SHX on tooDense linework', () => {
    const blankRunsScan = detectOcrNeed({
      widthMm: 600,
      heightMm: 400,
      runs: makeRuns(100, ''),
      images: [fullPageImage],
    })
    expect(blankRunsScan.needed).toBe(true)

    const tooDense = { tooDense: true } as unknown as PageLinework
    expect(
      detectOcrNeed({
        widthMm: 600,
        heightMm: 400,
        runs: [],
        linework: tooDense,
      }),
    ).toEqual({ needed: false })
  })
})

describe('titleBlockStripBoxes', () => {
  it('returns non-overlapping right and bottom strips covering the configured shares', () => {
    const widthMm = 1000
    const heightMm = 600
    const strips = titleBlockStripBoxes(widthMm, heightMm)
    expect(strips).toHaveLength(2)

    const [right, bottom] = strips
    expect(right).toEqual({
      minX: widthMm * (1 - OCR_POLICY.titleBlockRightShare),
      minY: 0,
      maxX: widthMm,
      maxY: heightMm,
    })
    expect(bottom).toEqual({
      minX: 0,
      minY: 0,
      maxX: right.minX,
      maxY: heightMm * OCR_POLICY.titleBlockBottomShare,
    })
    // Non-overlapping: bottom strip ends where right strip begins.
    expect(bottom.maxX).toBeLessThanOrEqual(right.minX)

    expect(titleBlockStripBoxes(0, 600)).toEqual([])
    expect(titleBlockStripBoxes(1000, -10)).toEqual([])
  })
})
