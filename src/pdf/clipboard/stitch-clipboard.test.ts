/**
 * The clipboard across the sheets of one stitched plan: Copy and Cut hold a linked item whole with
 * each page's grid map, a paste in the plan places each piece through its sheet as a new item, and
 * any other paste takes one sheet's pieces.
 */
import { describe, expect, it } from 'vitest'
import { applyPoint } from '../../editor/actions/transform'
import type { Point2 } from '../../geometry/vec2'
import { PdfHistory, runPdfCommand } from '../commands/history'
import { addMarkupsMutation } from '../commands/markups'
import { seamCutMutation } from '../commands/seam-items'
import { markupHistory, T0 } from '../commands/test-fixtures'
import {
  clipboardBasePointRefusal,
  copySelectedMarkups,
  cutSelectedMarkups,
  type MarkupEditInput,
  pasteMarkups,
  pasteMarkupsSpecial,
} from '../edit/commands'
import { pdfCommandRefusal } from '../inspector/run-command'
import { createPdfSelectionStore } from '../interaction/selection'
import type { PdfDocument } from '../model/document'
import { createCalibration, createMeasurementMarkup, defaultMeasureFormat } from '../model/factory'
import type { PdfMarkup } from '../model/markup'
import type { PdfMeasureRegionGeometry } from '../model/measurement'
import type { SeamCell, SeamFrame } from '../takeoff/seam-cut'
import { CLIPBOARD_REFUSALS, type ClipboardStorage, readMarkupClipboard } from './clipboard'

/** A cell whose page mm is grid mm shifted by `shiftX`. */
const cell = (key: string, pageId: string, shiftX: number, minX: number, maxX: number) =>
  ({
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
    toGrid: (p: Point2) => ({ x: p.x + shiftX, y: p.y }),
    toPage: (p: Point2) => ({ x: p.x - shiftX, y: p.y }),
  }) satisfies SeamCell

// page-1 is grid x 0 to 100 at its own x; page-2 is grid x 100 to 300 at x − 100.
const frame: SeamFrame = {
  groupId: 'g',
  activeKey: 'a',
  cells: [cell('a', 'page-1', 0, 0, 100), cell('b', 'page-2', 100, 100, 300)],
}

const counter = (prefix: string) => {
  let n = 0
  return () => `${prefix}-${++n}`
}

const box = (x0: number, y0: number, x1: number, y1: number): Point2[] => [
  { x: x0, y: y0 },
  { x: x1, y: y0 },
  { x: x1, y: y1 },
  { x: x0, y: y1 },
]

/** An area drawn on page-1 from grid x 60 to 160, cut into two linked pieces. */
function linkedArea(): PdfHistory {
  const document: PdfDocument = structuredClone(markupHistory().document)
  for (const pageId of ['page-1', 'page-2'])
    document.records.calibrations.push(
      createCalibration(
        {
          pageId,
          ratio: 10,
          source: { kind: 'preset', presetId: 'one' },
          format: defaultMeasureFormat('metric'),
        },
        () => `scale-${pageId}`,
      ),
    )
  const history = new PdfHistory(document)
  const markup = createMeasurementMarkup(
    history.document,
    {
      kind: 'measure-area',
      pageId: 'page-1',
      geometry: { loops: [box(60, 10, 160, 50)] },
      author: 'Ann',
      at: T0,
    } as never,
    () => 'drawn',
  ) as PdfMarkup
  runPdfCommand(
    history,
    seamCutMutation(addMarkupsMutation([markup]), frame, { newId: counter('cut') }),
  )
  return history
}

const areas = (document: PdfDocument) =>
  document.records.markups.filter((markup) => markup.kind === 'measure-area')

/** A piece's extent in grid mm. */
function gridBox(markup: PdfMarkup) {
  const shift = markup.pageId === 'page-2' ? 100 : 0
  const loop = (markup.geometry as PdfMeasureRegionGeometry).loops[0]
  const xs = loop.map((v) => v.x + shift)
  const ys = loop.map((v) => v.y)
  return {
    minX: Math.min(...xs),
    maxX: Math.max(...xs),
    minY: Math.min(...ys),
    maxY: Math.max(...ys),
  }
}

const storage = (): ClipboardStorage => {
  const map = new Map<string, string>()
  return { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v) }
}

function setup(stitch: SeamFrame | null, select: 'both' | 'one' = 'both') {
  const history = linkedArea()
  const pieces = areas(history.document)
  const selection = createPdfSelectionStore()
  selection.select(select === 'both' ? pieces.map((m) => m.id) : [pieces[1].id])
  const store = storage()
  const input = (on: SeamFrame | null = stitch): MarkupEditInput => ({
    document: history.document,
    selection,
    run: (mutation) => pdfCommandRefusal(runPdfCommand(history, mutation)),
    storage: store,
    commandOptions: { now: T0, newId: counter('new') },
    pageId: 'page-1',
    stitch: on,
  })
  return { history, pieces, selection, input, store }
}

describe('Copy and Cut across sheets with Stitch on', () => {
  it('holds every piece with its page’s map to grid mm and the plan', () => {
    const { input, store } = setup(frame, 'one')
    expect(copySelectedMarkups(input())).toBeNull()
    const clipboard = readMarkupClipboard(store)!
    expect(clipboard.markups.map((m) => m.pageId).sort()).toEqual(['page-1', 'page-2'])
    expect(clipboard.stitch?.groupId).toBe(frame.groupId)
    const right = clipboard.stitch!.pages.find((page) => page.pageId === 'page-2')!
    const at = applyPoint(right.toGrid, { x: 5, y: 7 })
    expect(at.x).toBeCloseTo(105, 9)
    expect(at.y).toBeCloseTo(7, 9)
    // The default base point is the centre of the whole item in grid mm, on the first page.
    expect(clipboard.basePoint.point.x).toBeCloseTo(110, 6)
  })

  it('cuts a linked item whole with Stitch on, and refuses it with Stitch off', () => {
    const off = setup(null)
    expect(clipboardBasePointRefusal(off.input(), 'cut')).toBe(CLIPBOARD_REFUSALS.linkedCut)
    expect(cutSelectedMarkups(off.input())).toBe(CLIPBOARD_REFUSALS.linkedCut)
    expect(areas(off.history.document)).toHaveLength(2)

    const on = setup(frame, 'one')
    expect(clipboardBasePointRefusal(on.input(), 'cut')).toBeNull()
    expect(cutSelectedMarkups(on.input())).toBeNull()
    expect(areas(on.history.document)).toEqual([])
    expect(readMarkupClipboard(on.store)!.markups).toHaveLength(2)
  })
})

describe('Paste with Stitch on in the same plan', () => {
  it('puts each piece back on its own page in place, as a new linked item', () => {
    const { history, pieces, input, selection } = setup(frame)
    const before = pieces.map(gridBox)
    expect(cutSelectedMarkups(input())).toBeNull()
    expect(pasteMarkups(input(), { mode: 'in-place', pageId: 'page-1' })).toBeNull()
    const after = areas(history.document)
    expect(after.map((m) => m.pageId).sort()).toEqual(['page-1', 'page-2'])
    expect(after[0].seamItemId).toBeTruthy()
    expect(after[0].seamItemId).toBe(after[1].seamItemId)
    expect(after[0].seamItemId).not.toBe(pieces[0].seamItemId)
    for (const piece of after) {
      const was = before[pieces.findIndex((p) => p.pageId === piece.pageId)]
      const now = gridBox(piece)
      expect(now.minX).toBeCloseTo(was.minX, 6)
      expect(now.maxX).toBeCloseTo(was.maxX, 6)
    }
    expect([...selection.get().ids].sort()).toEqual(after.map((m) => m.id).sort())
  })

  it('moves the set in grid mm at the cursor and cuts it again as a new item, one step', () => {
    const { history, pieces, input, selection } = setup(frame)
    expect(copySelectedMarkups(input())).toBeNull()
    const before = history.document
    // The base point (grid 110, 30) lands on grid (90, 40): the item moves by (−20, 10).
    const outcome = pasteMarkupsSpecial(
      input(),
      { mode: 'cursor', pageId: 'page-1', point: { x: 90, y: 40 } },
      'page-1',
    )
    expect(outcome.refusal).toBeNull()
    // One step: undoing it gives back the document as it was before the paste.
    expect(history.undoStep?.before).toEqual(before)
    const copies = areas(history.document).filter((m) => !pieces.some((p) => p.id === m.id))
    expect(copies).toHaveLength(2)
    expect(copies[0].seamItemId).toBeTruthy()
    expect(copies[0].seamItemId).toBe(copies[1].seamItemId)
    expect(copies[0].seamItemId).not.toBe(pieces[0].seamItemId)
    const boxes = copies.map(gridBox).sort((a, b) => a.minX - b.minX)
    expect(boxes[0].minX).toBeCloseTo(40, 6)
    expect(boxes[1].maxX).toBeCloseTo(140, 6)
    expect(boxes[0].minY).toBeCloseTo(20, 6)
    expect(areas(history.document).filter((m) => pieces.some((p) => p.id === m.id))).toEqual(pieces)
    expect([...selection.get().ids].sort()).toEqual(copies.map((m) => m.id).sort())
  })
})

describe('Paste outside the plan, or with Stitch off', () => {
  it.each([
    ['with Stitch off', null],
    ['in another plan', { ...frame, groupId: 'other' }],
  ])('takes the pieces of the page shown, as plain markups (%s)', (_label, target) => {
    const { history, pieces, input } = setup(frame)
    expect(copySelectedMarkups(input())).toBeNull()
    expect(pasteMarkups(input(target), { mode: 'in-place', pageId: 'page-1' })).toBeNull()
    const copies = areas(history.document).filter((m) => !pieces.some((p) => p.id === m.id))
    expect(copies).toHaveLength(1)
    expect(copies[0].pageId).toBe('page-1')
    expect(copies[0].seamItemId).toBeUndefined()
    const page1 = pieces.find((p) => p.pageId === 'page-1')!
    expect(gridBox(copies[0]).maxX).toBeCloseTo(gridBox(page1).maxX, 6)
  })
})
