import { describe, expect, it } from 'vitest'
import { MM_PER_POINT } from '../../units/paper'
import type { PdfBox, PdfPageFrame } from './page-geometry'
import { mergeTextRuns, shxRunsFromPdfJsAnnotations } from './shx-runs'
import { PAGE_TEXT_DESCENT, type PdfTextRun } from './text'

const runAt = (text: string, boxMm: PdfBox, source?: PdfTextRun['source']): PdfTextRun => ({
  text,
  startMm: { x: boxMm.minX, y: boxMm.minY },
  endMm: { x: boxMm.maxX, y: boxMm.minY },
  upMm: { x: 0, y: boxMm.maxY - boxMm.minY },
  boxMm,
  endsLine: true,
  angleDeg: 0,
  ...(source ? { source } : {}),
})

describe('shxRunsFromPdfJsAnnotations', () => {
  it('converts horizontal and vertical AutoCAD SHX Text annotations to page mm runs', () => {
    const frame: PdfPageFrame = { view: [10, 20, 610, 820], userUnit: 2 }
    const mm = MM_PER_POINT * 2
    const runs = shxRunsFromPdfJsAnnotations(
      [
        {
          subtype: 'Square',
          titleObj: { str: 'AutoCAD SHX Text' },
          contentsObj: { str: 'S-101' },
          rect: [110, 120, 210, 140],
        },
        {
          subtype: 'Square',
          title: 'autocad shx text',
          contents: 'SECTION A',
          rect: [310, 220, 325, 320],
        },
      ],
      frame,
    )

    expect(runs).toHaveLength(2)

    const [horiz, vert] = runs
    expect(horiz.text).toBe('S-101')
    expect(horiz.source).toBe('shx-annotation')
    expect(horiz.endsLine).toBe(true)
    expect(horiz.angleDeg).toBe(0)
    expect(horiz.boxMm).toEqual({
      minX: 100 * mm,
      minY: 100 * mm,
      maxX: 200 * mm,
      maxY: 120 * mm,
    })
    expect(horiz.startMm.x).toBeCloseTo(100 * mm)
    expect(horiz.endMm.x).toBeCloseTo(200 * mm)
    expect(horiz.startMm.y).toBeCloseTo((100 + 20 * PAGE_TEXT_DESCENT) * mm)
    expect(horiz.upMm.x).toBe(0)
    expect(horiz.upMm.y).toBeCloseTo(20 * mm)

    expect(vert.text).toBe('SECTION A')
    expect(vert.source).toBe('shx-annotation')
    expect(vert.endsLine).toBe(true)
    expect(vert.angleDeg).toBe(90)
    expect(vert.startMm.y).toBeCloseTo(200 * mm)
    expect(vert.endMm.y).toBeCloseTo(300 * mm)
    expect(vert.upMm.x).toBeCloseTo(-15 * mm)
    expect(vert.upMm.y).toBe(0)
  })

  it('ignores non-SHX, non-Square, empty, and degenerate annotations', () => {
    const frame: PdfPageFrame = { view: [0, 0, 612, 792], userUnit: 1 }
    const runs = shxRunsFromPdfJsAnnotations(
      [
        null,
        {
          subtype: 'Text',
          title: 'AutoCAD SHX Text',
          contents: 'Wrong subtype',
          rect: [0, 0, 50, 10],
        },
        { subtype: 'Square', title: 'Review Comment', contents: 'Not SHX', rect: [0, 0, 50, 10] },
        { subtype: 'Square', title: 'AutoCAD SHX Text', contents: '   ', rect: [0, 0, 50, 10] },
        {
          subtype: 'Square',
          title: 'AutoCAD SHX Text',
          contents: 'Zero height',
          rect: [0, 10, 50, 10],
        },
        { subtype: 'Square', title: 'AutoCAD SHX Text', contents: 'Bad rect', rect: [0, 10] },
        { subtype: 'Square', title: 'AutoCAD SHX Text', contents: 'Valid', rect: [10, 10, 60, 22] },
      ],
      frame,
    )
    expect(runs.map((r) => r.text)).toEqual(['Valid'])
  })
})

describe('mergeTextRuns', () => {
  it('drops extra runs overlapping a native run by more than overlapDropShare and keeps the rest', () => {
    const native = [runAt('NATIVE', { minX: 10, minY: 10, maxX: 50, maxY: 20 }, 'pdf')]
    const extra = [
      // 80% overlap -> dropped
      runAt('DUP', { minX: 10, minY: 10, maxX: 60, maxY: 20 }, 'shx-annotation'),
      // Exactly 50% overlap -> kept (must be strictly greater than threshold)
      runAt('HALF', { minX: 30, minY: 10, maxX: 70, maxY: 20 }, 'shx-annotation'),
      // Disjoint -> kept
      runAt('SEPARATE', { minX: 100, minY: 10, maxX: 140, maxY: 20 }, 'ocr'),
    ]

    const merged = mergeTextRuns(native, extra)
    expect(merged.map((r) => r.text)).toEqual(['NATIVE', 'HALF', 'SEPARATE'])

    // Stricter threshold drops the 50% overlap too.
    expect(mergeTextRuns(native, extra, 0.4).map((r) => r.text)).toEqual(['NATIVE', 'SEPARATE'])
  })
})
