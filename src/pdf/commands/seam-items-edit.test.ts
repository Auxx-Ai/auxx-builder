/**
 * Split on edit: with Stitch on, every edit cuts an unlinked takeoff it changed at the seams, on
 * any sheet of the plan, read through that sheet's cell; a refusal leaves nothing. A tool's finish
 * and linked-item re-cuts: `seam-items.test.ts`; the edit tools across sheets:
 * `edit/stitch-modify.test.ts`.
 */
import { describe, expect, it } from 'vitest'
import type { Point2 } from '../../geometry/vec2'
import type { PdfDocument } from '../model/document'
import { createCalibration, createMeasurementMarkup, defaultMeasureFormat } from '../model/factory'
import type { PdfMarkup } from '../model/markup'
import type { PdfMeasureRegionGeometry } from '../model/measurement'
import type { SeamCell, SeamFrame } from '../takeoff/seam-cut'
import { PdfHistory, runPdfCommand } from './history'
import { addMarkupsMutation, setMarkupGeometriesMutation } from './markups'
import { SEAM_REFUSALS, seamDraftRefusal, seamRecutMutation } from './seam-items'
import { markupHistory, T0, testRectangle } from './test-fixtures'

const cell = (
  key: string,
  pageId: string,
  minX: number,
  maxX: number,
  shift: number,
): SeamCell => ({
  key,
  documentId: 'd',
  pageId,
  sheetNumber: pageId.toUpperCase(),
  polygon: [
    { x: minX, y: 0 },
    { x: maxX, y: 0 },
    { x: maxX, y: 200 },
    { x: minX, y: 200 },
  ],
  holes: [],
  toGrid: (p) => ({ x: p.x + shift, y: p.y }),
  toPage: (p) => ({ x: p.x - shift, y: p.y }),
})

// page-1 is grid x 0 to 100 at its own x; page-2 is grid x 100 to 300 at x − 100. page-1 is active.
const frame: SeamFrame = {
  groupId: 'g',
  activeKey: 'a',
  cells: [cell('a', 'page-1', 0, 100, 0), cell('b', 'page-2', 100, 300, 100)],
}

const ids = () => {
  let n = 0
  return () => `id-${++n}`
}

function scaled(ratios: Readonly<Record<string, number>> = { 'page-1': 10, 'page-2': 20 }) {
  const document: PdfDocument = structuredClone(markupHistory().document)
  for (const [pageId, ratio] of Object.entries(ratios))
    document.records.calibrations.push(
      createCalibration(
        {
          pageId,
          ratio,
          source: { kind: 'preset', presetId: 'one' },
          format: defaultMeasureFormat('metric'),
        },
        () => `scale-${pageId}`,
      ),
    )
  return new PdfHistory(document)
}

const box = (x0: number, y0: number, x1: number, y1: number): Point2[] => [
  { x: x0, y: y0 },
  { x: x1, y: y0 },
  { x: x1, y: y1 },
  { x: x0, y: y1 },
]

const area = (document: PdfDocument, pageId: string, loop: Point2[]): PdfMarkup =>
  createMeasurementMarkup(
    document,
    { kind: 'measure-area', pageId, geometry: { loops: [loop] }, author: 'Ann', at: T0 } as never,
    () => 'area',
  ) as PdfMarkup

/** An area saved with Stitch off: one markup, whatever it crosses. */
function stitchOff(history: PdfHistory, pageId: string, loop: Point2[]): PdfMarkup {
  const markup = area(history.document, pageId, loop)
  expect(runPdfCommand(history, addMarkupsMutation([markup])).status).toBe('committed')
  return markup
}

/** An edit of the area's outline, run as the stitched tab runs every command. */
const reshape = (history: PdfHistory, loop: Point2[], on = frame) =>
  runPdfCommand(
    history,
    seamRecutMutation(
      setMarkupGeometriesMutation([{ id: 'area', geometry: { loops: [loop] } }] as never),
      on,
      {
        newId: ids(),
      },
    ),
  )

const areas = (document: PdfDocument) =>
  document.records.markups.filter((markup) => markup.kind === 'measure-area')

const xsOf = (markup: PdfMarkup) =>
  (markup.geometry as PdfMeasureRegionGeometry).loops[0].map((vertex) => vertex.x)

describe('an edit with Stitch on', () => {
  it('splits an unlinked area whose grip is dragged past the seam on the active sheet', () => {
    const history = scaled()
    stitchOff(history, 'page-1', box(10, 10, 60, 50))
    expect(reshape(history, box(10, 10, 160, 50)).status).toBe('committed')
    const [a, b, ...rest] = areas(history.document)
    expect(rest).toEqual([])
    expect([a.pageId, b.pageId].sort()).toEqual(['page-1', 'page-2'])
    expect(a.seamItemId).toBeTruthy()
    expect(a.seamItemId).toBe(b.seamItemId)
    // The piece left on its sheet keeps the record.
    expect(areas(history.document).find((m) => m.pageId === 'page-1')!.id).toBe('area')
  })

  it('splits a takeoff drawn with Stitch off across the match line at its first edit', () => {
    const history = scaled()
    stitchOff(history, 'page-1', box(60, 10, 160, 50))
    expect(areas(history.document)).toHaveLength(1)
    expect(reshape(history, box(60, 10, 170, 50)).status).toBe('committed')
    expect(areas(history.document)).toHaveLength(2)
  })

  it('splits an area edited on a neighbour sheet, read through that sheet’s cell', () => {
    const history = scaled()
    // On page-2 from its x 20 to 60 (grid 120 to 160), pulled to its x −40 (grid 60).
    stitchOff(history, 'page-2', box(20, 10, 60, 50))
    expect(reshape(history, box(-40, 10, 60, 50)).status).toBe('committed')
    const after = areas(history.document)
    expect(after.map((m) => m.pageId).sort()).toEqual(['page-1', 'page-2'])
    const onLeft = after.find((m) => m.pageId === 'page-1')!
    expect(Math.min(...xsOf(onLeft))).toBeCloseTo(60, 6)
    expect(Math.max(...xsOf(onLeft))).toBeCloseTo(100, 6)
  })

  it('moves a markup moved wholly onto a neighbour’s cell to that page, its record kept', () => {
    const history = scaled()
    stitchOff(history, 'page-1', box(10, 10, 60, 50))
    expect(reshape(history, box(110, 10, 160, 50)).status).toBe('committed')
    const [only, ...rest] = areas(history.document)
    expect(rest).toEqual([])
    expect(only).toMatchObject({ id: 'area', pageId: 'page-2' })
    expect(only.seamItemId).toBeUndefined()
    expect(xsOf(only)).toEqual([10, 60, 60, 10])
  })

  it('leaves a markup across the seam alone when the edit does not change its geometry', () => {
    const history = scaled()
    const crossing = stitchOff(history, 'page-1', box(60, 10, 160, 50))
    const other = { ...testRectangle('rect'), pageId: 'page-1' }
    const result = runPdfCommand(
      history,
      seamRecutMutation(addMarkupsMutation([other]), frame, { newId: ids() }),
    )
    expect(result.status).toBe('committed')
    const [only, ...rest] = areas(history.document)
    expect(rest).toEqual([])
    expect(only.geometry).toEqual(crossing.geometry)
    expect(only.seamItemId).toBeUndefined()
  })
})

describe('an edit with Stitch on that cannot be saved', () => {
  it('refuses a sheet it reaches with no scale, and saves nothing', () => {
    const history = scaled({ 'page-1': 10 })
    const saved = stitchOff(history, 'page-1', box(10, 10, 60, 50))
    const result = reshape(history, box(10, 10, 160, 50))
    expect(result).toMatchObject({ status: 'rejected', errors: [SEAM_REFUSALS.noScale('PAGE-2')] })
    expect(areas(history.document)).toEqual([expect.objectContaining({ geometry: saved.geometry })])
  })

  it('refuses a piece that is no valid region, and saves nothing', () => {
    const history = scaled()
    const saved = stitchOff(history, 'page-1', box(10, 10, 60, 50))
    // A V notch from the far side whose tip lies on the seam: the right part's two touch there.
    const vNotch = [
      { x: 60, y: 10 },
      { x: 160, y: 10 },
      { x: 160, y: 25 },
      { x: 100, y: 30 },
      { x: 160, y: 35 },
      { x: 160, y: 50 },
      { x: 60, y: 50 },
    ]
    const refusal = seamDraftRefusal(
      history.document,
      [area(history.document, 'page-1', vNotch)],
      frame,
    )
    expect(refusal).toBeTruthy()
    expect(reshape(history, vNotch)).toMatchObject({ status: 'rejected', errors: [refusal] })
    expect(areas(history.document)).toEqual([expect.objectContaining({ geometry: saved.geometry })])
  })
})
