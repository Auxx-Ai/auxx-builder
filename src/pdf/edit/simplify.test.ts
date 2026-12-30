import { describe, expect, it } from 'vitest'
import { runPdfCommand } from '../commands/history'
import { markupHistory, testMarkup, testZone } from '../commands/test-fixtures'
import { createCalibration, defaultMeasureFormat } from '../model/factory'
import type { PdfMarkup } from '../model/markup'
import type { PdfMeasureVertex } from '../model/measurement'
import type { PdfNodeMarkup } from './nodes'
import {
  pdfSimplifyChange,
  pdfSimplifyHint,
  pdfSimplifyMutation,
  pdfSimplifyPlan,
  pdfSimplifyPreviewOf,
  pdfSimplifyToastText,
  simplifyPdfMarkup,
} from './simplify'

/** A 100 × 50 outline with two extra nodes on its bottom edge and a doubled corner (49.9). */
const busyOutline = (): PdfMeasureVertex[] => [
  { x: 0, y: 0 },
  { x: 30, y: 0 },
  { x: 60, y: 0 },
  { x: 100, y: 0 },
  { x: 100, y: 49.9 },
  { x: 100, y: 50 },
  { x: 0, y: 50 },
]

/** Edges 1 and 2 (from 30 to 100 along the bottom) tagged Brick. */
const tagged = () => {
  const outline = busyOutline()
  for (const index of [1, 2]) outline[index] = { ...outline[index], fields: { wall: ['Brick'] } }
  return outline
}

const area = (loops: PdfMeasureVertex[][], id = 'a') =>
  testMarkup('measure-area', { loops }, id) as PdfNodeMarkup
const loopsOf = (geometry: unknown) => (geometry as { loops: PdfMeasureVertex[][] }).loops

describe('simplifyPdfMarkup (SG-2)', () => {
  it('removes nodes on straight edges and doubled nodes, area unchanged', () => {
    const result = simplifyPdfMarkup(area([busyOutline()]))!
    expect(result.removed.map((node) => node.index)).toEqual([1, 2, 4])
    expect(result.doubled).toBe(1)
    expect(loopsOf(result.geometry)[0]).toHaveLength(4)
    expect(result.areaAfter).toBeCloseTo(result.areaBefore, 0)
    expect(result.kept).toEqual([])
  })

  it('keeps a node whose two edges carry different tags (G4, Q1)', () => {
    const result = simplifyPdfMarkup(area([tagged()]))!
    // Node 1 starts a tagged edge after an untagged one: it stays; node 2 (same tags as 1) goes.
    expect(result.removed.map((node) => node.index)).toEqual([2, 4])
    expect(result.kept).toEqual([{ loop: 0, index: 1, x: 30, y: 0, reason: 'edge-data' }])
    const loop = loopsOf(result.geometry)[0]
    expect(loop[1]).toMatchObject({ x: 30, y: 0, fields: { wall: ['Brick'] } })
  })

  it('keeps a Linear node between different justifications and never touches an arc', () => {
    const linear = testMarkup('measure-polylength', {
      points: [
        { x: 0, y: 0 },
        { x: 10, y: 0, justification: 'left' },
        { x: 20, y: 0 },
      ],
    }) as PdfNodeMarkup
    expect(simplifyPdfMarkup(linear)).toBeNull()
    const arc = testMarkup('polyline', {
      points: [
        { x: 0, y: 0, bulge: 0.3 },
        { x: 10, y: 0 },
        { x: 20, y: 0 },
      ],
    }) as PdfNodeMarkup
    expect(simplifyPdfMarkup(arc)).toBeNull()
  })

  it('simplifies every loop of a zone with holes', () => {
    const hole: PdfMeasureVertex[] = [
      { x: 20, y: 20 },
      { x: 30, y: 20 },
      { x: 40, y: 20 },
      { x: 40, y: 30 },
      { x: 20, y: 30 },
    ]
    const zone = testZone({ setId: 'set', name: 'A', loops: [busyOutline(), hole] })
    const result = simplifyPdfMarkup(zone as PdfNodeMarkup)!
    expect(result.removed.map((node) => [node.loop, node.index])).toEqual([
      [0, 1],
      [0, 2],
      [0, 4],
      [1, 1],
    ])
    expect(loopsOf(result.geometry).map((loop) => loop.length)).toEqual([4, 4])
    // The hole is subtracted before and after.
    expect(result.areaBefore).toBeCloseTo(100 * 50 - 20 * 10, 0)
  })

  it('is null when nothing changes', () => {
    const square = area([
      [
        { x: 0, y: 0 },
        { x: 10, y: 0 },
        { x: 10, y: 10 },
        { x: 0, y: 10 },
      ],
    ])
    expect(simplifyPdfMarkup(square)).toBeNull()
  })
})

describe('pdfSimplifyPlan, the mutation and the texts (SG-2)', () => {
  /** A document holding `markups`, not validated (the plan reads it only). */
  const history = (markups: PdfMarkup[]) => {
    const document = structuredClone(markupHistory([]).document)
    document.records.markups = markups
    return { document }
  }
  const polygon = (points: PdfMeasureVertex[], id: string) =>
    testMarkup('polygon', { points }, id) as PdfNodeMarkup

  it('sums the selection, leaving out locked markups and other kinds', () => {
    const locked = { ...area([busyOutline()], 'locked'), locked: true }
    const line = testMarkup('line', { start: { x: 0, y: 0 }, end: { x: 1, y: 1 } } as never, 'l')
    const { document } = history([area([busyOutline()], 'a'), area([tagged()], 'b'), locked, line])
    const plan = pdfSimplifyPlan(document, ['a', 'b', 'locked', 'l'])
    expect(plan.offered).toBe(true)
    expect(plan.results.map((result) => result.markupId)).toEqual(['a', 'b'])
    expect([plan.removed, plan.doubled, plan.kept, plan.keptForEdgeData]).toEqual([5, 2, 1, 1])
    expect(pdfSimplifyPlan(document, ['locked', 'l']).offered).toBe(false)
  })

  it('applies as one undo step and Undo restores every markup', () => {
    const moved = busyOutline().map((p) => ({ x: p.x, y: p.y + 100 }))
    const h = markupHistory([polygon(busyOutline(), 'a'), polygon(moved, 'b')])
    const plan = pdfSimplifyPlan(h.document, ['a', 'b'])
    expect(runPdfCommand(h, pdfSimplifyMutation(plan)).status).toBe('committed')
    const counts = () =>
      h.document.records.markups.map(
        (markup) => (markup.geometry as { points: unknown[] }).points.length,
      )
    expect(counts()).toEqual([4, 4])
    h.undo()
    expect(counts()).toEqual([7, 7])
    expect(h.canUndo).toBe(false)
  })

  it('says the area is unchanged when it rounds the same, else the change', () => {
    const { document } = history([polygon(busyOutline(), 'a')])
    document.records.calibrations = [
      createCalibration(
        {
          pageId: 'page-1',
          ratio: 48,
          source: { kind: 'preset', presetId: 'arch-48' },
          format: defaultMeasureFormat('imperial'),
        },
        () => 'cal',
      ),
    ]
    const plan = pdfSimplifyPlan(document, ['a'])
    expect(pdfSimplifyToastText(document, plan)).toBe(
      'Simplified: removed 3 nodes · area unchanged',
    )
    expect(pdfSimplifyHint(document, plan)).toEqual({
      counts: ['2 nodes on straight edges', '1 doubled node'],
      change: 'Area and perimeter unchanged',
      kept: null,
    })
    // A node a little off the line (within the deviation) moves the area measurably at 1:48.
    const bowed = busyOutline()
    bowed[2] = { x: 60, y: -0.09 }
    const { document: other } = history([polygon(bowed, 'a')])
    other.records.calibrations = document.records.calibrations
    const change = pdfSimplifyChange(other, pdfSimplifyPlan(other, ['a']))
    expect(change.unchanged).toBe(false)
    expect(change.text).toMatch(/^area −/)
  })

  it('names the kept nodes in the hint and previews removed and kept nodes', () => {
    const { document } = history([area([tagged()], 'b')])
    const plan = pdfSimplifyPlan(document, ['b'])
    expect(pdfSimplifyHint(document, plan).kept).toBe('1 node kept: its edges carry different tags')
    expect(pdfSimplifyToastText(document, plan)).toBe(
      'Simplified: removed 2 nodes · area unchanged · 1 node kept',
    )
    expect(pdfSimplifyPreviewOf(plan)).toEqual({
      markups: [
        {
          markupId: 'b',
          pageId: 'page-1',
          removed: [
            { x: 60, y: 0 },
            { x: 100, y: 49.9 },
          ],
          kept: [{ x: 30, y: 0 }],
        },
      ],
    })
  })
})
