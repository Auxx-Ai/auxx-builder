/** Guide lines as snap targets. */
import { describe, expect, it } from 'vitest'
import { DEFAULT_SNAP_SETTINGS } from '../../editor/snap/settings'
import { markupHistory, testLine } from '../commands/test-fixtures'
import type { PdfDocument } from '../model/document'
import { createGuideLine, type PdfGuideLine } from '../model/guide-line'
import type { LineworkState } from '../view/linework-cache'
import { guideLineIdOfTarget, guideLineTargetSink } from './guide-line-targets'
import { pdfPickFixedLines, pdfSnapPoint, pdfSnapTargets, type PdfSnapQuery } from './provider'

const guide = (id: string, direction: 'horizontal' | 'vertical', at: number, pageId = 'page-1') =>
  createGuideLine({
    id,
    pageId,
    direction,
    point: direction === 'horizontal' ? { x: 0, y: at } : { x: at, y: 0 },
  })

function documentWith(lines: PdfGuideLine[], markups = [testLine('l1')]): PdfDocument {
  const document = structuredClone(markupHistory(markups).document)
  if (lines.length) document.records.guideLines = lines
  return document
}

const query = (document: PdfDocument, point: { x: number; y: number }): PdfSnapQuery => ({
  document,
  pageId: 'page-1',
  point,
  mmPerPixel: 0.1,
})

describe('guide line snap targets', () => {
  it('turns each guide line of the page into a segment across the page, no midpoint', () => {
    const document = documentWith([
      guide('h', 'horizontal', 100),
      guide('v', 'vertical', 50),
      guide('other', 'vertical', 20, 'page-2'),
      // Off the page: drawn nowhere, so no target.
      guide('off', 'vertical', 400),
    ])
    const sink = guideLineTargetSink(document, 'page-1')
    expect(sink.segments.map((s) => s.key)).toEqual(['guide-line:h', 'guide-line:v'])
    expect(sink.segments[0]).toMatchObject({
      start: { x: 0, y: 100 },
      end: { x: 210, y: 100 },
      midpoint: false,
      projections: false,
    })
    expect(sink.references.get('guide-line:v')).toMatchObject({ source: 'guide-line' })
    expect(guideLineTargetSink(document, 'page-1', new Set(['h'])).segments).toHaveLength(1)
    expect(guideLineIdOfTarget('guide-line:h:perp')).toBe('h')
    expect(guideLineIdOfTarget('markup:x:s0')).toBeNull()
  })

  it('snaps to a guide crossing and onto a guide line', () => {
    const document = documentWith([guide('h', 'horizontal', 100), guide('v', 'vertical', 50)])
    const crossing = pdfSnapPoint(query(document, { x: 50.4, y: 100.3 }), {
      settings: DEFAULT_SNAP_SETTINGS,
    })
    expect(crossing.point.x).toBeCloseTo(50)
    expect(crossing.point.y).toBeCloseTo(100)
    expect(crossing.glyph).toBe('intersection')
    const on = pdfSnapPoint(query(document, { x: 150, y: 100.4 }), {
      settings: DEFAULT_SNAP_SETTINGS,
    })
    expect(on.point.y).toBeCloseTo(100)
  })

  it('crosses markups: a markup line and a guide line meet', () => {
    // The test line runs y = 10 from x 10 to 50; the vertical guide at x = 30 crosses it.
    const document = documentWith([guide('v', 'vertical', 30)])
    const result = pdfSnapPoint(query(document, { x: 30.3, y: 10.3 }), {
      settings: DEFAULT_SNAP_SETTINGS,
    })
    expect(result.point).toEqual({ x: 30, y: 10 })
  })

  it('offers nothing when the switch is off, and snaps on a too-dense page', () => {
    const document = documentWith([guide('h', 'horizontal', 100)])
    const off = pdfSnapTargets({
      ...query(document, { x: 20, y: 100 }),
      content: { guideLines: () => false },
    })
    expect(off.targets.segments.some((s) => s.key.startsWith('guide-line:'))).toBe(false)
    const dense: LineworkState = { status: 'too-dense', message: 'Too dense' } as LineworkState
    const set = pdfSnapTargets({
      ...query(document, { x: 20, y: 100 }),
      content: { linework: () => dense, guideLines: () => true },
    })
    expect(set.linework).toBe('too-dense')
    expect(set.targets.segments.some((s) => s.key === 'guide-line:h')).toBe(true)
    expect(set.reference('guide-line:h')?.source).toBe('guide-line')
  })

  it('offers guide lines as fixed lines of the line tools, naming the guide line', () => {
    const document = documentWith([guide('h', 'horizontal', 100)], [])
    const [first] = pdfPickFixedLines(query(document, { x: 80, y: 100.2 }))
    expect(first).toMatchObject({ source: 'guide-line', label: 'Guide line', guideLineId: 'h' })
  })
})
