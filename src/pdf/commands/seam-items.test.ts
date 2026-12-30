/**
 * Linked items across a seam on one PDF's history: pieces on their own sheets, each measured at its
 * own scale, refusals that leave nothing, and what acts on all pieces. Across sheet files:
 * `store/project-store-seams.test.ts`.
 */
import { describe, expect, it } from 'vitest'
import type { Point2 } from '../../geometry/vec2'
import {
  CLIPBOARD_REFUSALS,
  type ClipboardStorage,
  pastedMarkups,
  readMarkupClipboard,
  resetMarkupClipboardMemory,
} from '../clipboard/clipboard'
import {
  clipboardBasePointRefusal,
  copySelectedMarkups,
  cutSelectedMarkups,
  type MarkupEditInput,
} from '../edit/commands'
import { pdfCommandRefusal } from '../inspector/run-command'
import { createPdfSelectionStore } from '../interaction/selection'
import { measureValue } from '../measure/scale'
import type { PdfDocument } from '../model/document'
import { createCalibration, createMeasurementMarkup, defaultMeasureFormat } from '../model/factory'
import type { PdfMarkup, PdfMeasurementMarkup } from '../model/markup'
import type { PdfMeasureVertex } from '../model/measurement'
import { regionFilledArea } from '../model/region'
import { pdfDocumentErrors } from '../model/validation'
import { carryAcrossFilesMutation } from '../project/carry-forward'
import {
  commitMarkupDrafts,
  fixedMarkupAuthor,
  memoryMarkupStyleDefaults,
  type PdfMarkupDraft,
} from '../tools/common'
import type { PdfAreaOverlapQuestion } from '../tools/area-overlap'
import { selectionUnitIds, seamPieceShown, withSeamPieces } from './group-rules'
import { PdfHistory, runPdfCommand } from './history'
import {
  addMarkupsMutation,
  copiedMarkup,
  deleteMarkupsMutation,
  markupExtent,
  setMarkupGeometriesMutation,
} from './markups'
import { addMeasurementTypeMutation, setMeasurementsTypeMutation } from './measurement-types'
import {
  SEAM_REFUSALS,
  seamCutMutation,
  seamDraftParts,
  seamDraftRefusal,
  seamRecutMutation,
} from './seam-items'
import { slipSheetMutation } from './slip-sheet'
import { markupHistory, T0, testMarkup } from './test-fixtures'
import type { SeamCell, SeamFrame } from '../takeoff/seam-cut'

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

// page-1 is grid x 0 to 100 at its own x; page-2 is grid x 100 to 300 at x − 100.
const left = cell('a', 'page-1', 0, 100, 0)
const right = cell('b', 'page-2', 100, 300, 100)
const frame: SeamFrame = { groupId: 'g', activeKey: 'a', cells: [left, right] }

const ids = () => {
  let n = 0
  return () => `id-${++n}`
}

/** A history with a scale on each page, the second at another ratio. */
function scaled(ratios: Readonly<Record<string, number>> = { 'page-1': 10, 'page-2': 20 }) {
  const history = markupHistory()
  const document: PdfDocument = structuredClone(history.document)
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

const drawn = (document: PdfDocument, kind: PdfMarkup['kind'], geometry: unknown): PdfMarkup =>
  createMeasurementMarkup(
    document,
    { kind, pageId: 'page-1', geometry, author: 'Ann', at: T0 } as never,
    () => 'drawn',
  ) as PdfMarkup

const box = (x0: number, y0: number, x1: number, y1: number): Point2[] => [
  { x: x0, y: y0 },
  { x: x1, y: y0 },
  { x: x1, y: y1 },
  { x: x0, y: y1 },
]

/** Draws a shape as a tool's commit does. */
function draw(history: PdfHistory, kind: PdfMarkup['kind'], geometry: unknown, on = frame) {
  const markup = drawn(history.document, kind, geometry)
  return runPdfCommand(history, seamCutMutation(addMarkupsMutation([markup]), on, { newId: ids() }))
}

const pieces = (document: PdfDocument) =>
  document.records.markups.filter((markup) => markup.id === 'drawn' || markup.seamItemId)

const value = (document: PdfDocument, markup: PdfMarkup) => {
  const { quantities } = measureValue(document, markup as PdfMeasurementMarkup)
  if (!quantities) throw new Error('This measurement has no scale.')
  return { quantities }
}

describe('a shape across a seam', () => {
  it('is one ordinary markup per sheet, linked, each at its own sheet’s scale', () => {
    const history = scaled()
    expect(draw(history, 'measure-area', { loops: [box(60, 10, 160, 50)] }).status).toBe(
      'committed',
    )
    const [a, b] = pieces(history.document)
    expect([a.pageId, b.pageId]).toEqual(['page-1', 'page-2'])
    expect(a.seamItemId).toBeTruthy()
    expect(a.seamItemId).toBe(b.seamItemId)
    expect(a.id).toBe('drawn')
    expect(value(history.document, a).quantities.areaMm2).toBeCloseTo(40 * 40 * 100, 3)
    expect(value(history.document, b).quantities.areaMm2).toBeCloseTo(60 * 40 * 400, 3)
  })

  it('leaves a shape that crosses nothing as it was, with no link', () => {
    const history = scaled()
    draw(history, 'measure-area', { loops: [box(10, 10, 60, 50)] })
    const [only, ...rest] = pieces(history.document)
    expect(rest).toEqual([])
    expect(only.seamItemId).toBeUndefined()
    expect(only.pageId).toBe('page-1')
  })

  it('splits a Linear, and leaves an angle whole on its sheet', () => {
    const history = scaled()
    draw(history, 'measure-polylength', {
      points: [
        { x: 60, y: 10 },
        { x: 160, y: 10 },
      ],
    })
    const list = pieces(history.document)
    expect(list).toHaveLength(2)
    expect(list.map((m) => value(history.document, m).quantities.lengthMm)).toEqual([
      expect.closeTo(400, 3),
      expect.closeTo(1200, 3),
    ])
    const angles = scaled()
    draw(angles, 'measure-angle', {
      vertex: { x: 60, y: 10 },
      a: { x: 160, y: 10 },
      b: { x: 60, y: 100 },
      radiusMm: 10,
    })
    expect(pieces(angles.document)).toHaveLength(1)
  })

  it('puts count points on their sheets, one seam point on one sheet, with no scale needed', () => {
    const history = scaled({})
    const points = [
      { x: 60, y: 10 },
      { x: 100, y: 20 },
      { x: 160, y: 10 },
    ]
    expect(draw(history, 'measure-count', { points }).status).toBe('committed')
    const list = pieces(history.document)
    expect(list.map((m) => m.pageId)).toEqual(['page-1', 'page-2'])
    expect(list.map((m) => (m.geometry as { points: Point2[] }).points.length)).toEqual([2, 1])
  })
})

describe('a finish that cannot be saved', () => {
  it('stops on a sheet with no scale and saves no piece', () => {
    const history = scaled({ 'page-1': 10 })
    const result = draw(history, 'measure-area', { loops: [box(60, 10, 160, 50)] })
    expect(result).toMatchObject({
      status: 'rejected',
      errors: [SEAM_REFUSALS.noScale('PAGE-2')],
    })
    expect(pieces(history.document)).toEqual([])
    expect(
      seamDraftRefusal(
        history.document,
        [drawn(history.document, 'measure-area', { loops: [box(60, 10, 160, 50)] })],
        frame,
      ),
    ).toBe(SEAM_REFUSALS.noScale('PAGE-2'))
  })

  it('stops on a scale of the active sheet missing too, and on none in a shape inside one sheet', () => {
    const history = scaled({ 'page-2': 10 })
    expect(draw(history, 'measure-area', { loops: [box(60, 10, 160, 50)] }).status).toBe('rejected')
    expect(draw(history, 'measure-area', { loops: [box(10, 10, 60, 50)] }).status).toBe('committed')
  })

  it('does not reach a sheet of another PDF: nothing is saved', () => {
    const history = scaled()
    const away: SeamCell = { ...right, pageId: 'other', sheetNumber: 'S-2' }
    const result = draw(
      history,
      'measure-area',
      { loops: [box(60, 10, 160, 50)] },
      { ...frame, cells: [left, away] },
    )
    expect(result).toMatchObject({ status: 'rejected', errors: [SEAM_REFUSALS.notHere('S-2')] })
    expect(pieces(history.document)).toEqual([])
  })

  it('asks nothing of a sheet whose records are not known yet: the commit checks it', () => {
    const history = scaled({ 'page-1': 10 })
    const shape = drawn(history.document, 'measure-area', { loops: [box(60, 10, 160, 50)] })
    expect(seamDraftRefusal(history.document, [shape], frame, (id) => id === 'page-1')).toBeNull()
  })
})

describe('a linked item acts as one', () => {
  const linked = () => {
    const history = scaled()
    draw(history, 'measure-area', { loops: [box(60, 10, 160, 50)] })
    return history
  }

  it('selects whole, with its piece on the page shown standing for it', () => {
    const history = linked()
    const [a, b] = pieces(history.document)
    const { records } = history.document
    expect(selectionUnitIds(records, a.id)).toEqual([a.id, b.id])
    expect(selectionUnitIds(records, b.id)).toEqual([b.id, a.id])
    expect(seamPieceShown(records.markups, [a.id, b.id], (pageId) => pageId === 'page-2')?.id).toBe(
      b.id,
    )
    expect(seamPieceShown(records.markups, [a.id, 'x'], () => true)?.id).toBe(a.id)
    expect(withSeamPieces(records.markups, ['nothing'])).toEqual(['nothing'])
  })

  it('deletes whole, in one step', () => {
    const history = linked()
    const [a] = pieces(history.document)
    runPdfCommand(history, deleteMarkupsMutation([a.id]))
    expect(pieces(history.document)).toEqual([])
    expect(history.undo()).not.toBeNull()
    expect(pieces(history.document)).toHaveLength(2)
  })

  it('moves to a condition whole', () => {
    const history = linked()
    let typeId = ''
    runPdfCommand(
      history,
      addMeasurementTypeMutation('measure-area', 'Deck', { onAdded: (id) => (typeId = id) }),
    )
    const [a] = pieces(history.document)
    runPdfCommand(history, setMeasurementsTypeMutation([a.id], typeId))
    expect(pieces(history.document).map((m) => (m as PdfMeasurementMarkup).typeId)).toEqual([
      typeId,
      typeId,
    ])
  })

  it('leaves a copy unlinked, its edges all real', () => {
    const history = linked()
    const [a] = pieces(history.document)
    const copy = copiedMarkup(a, { newId: () => 'copy' })
    expect(copy.seamItemId).toBeUndefined()
    expect(JSON.stringify(copy.geometry)).not.toMatch(/seamEdge/)
  })
})

describe('reshaping a piece', () => {
  const linked = () => {
    const history = scaled()
    draw(history, 'measure-area', { loops: [box(60, 10, 160, 50)] })
    return history
  }
  const dragged = (piece: PdfMarkup, from: number, to: number) => ({
    id: piece.id,
    geometry: {
      loops: (piece.geometry as { loops: Point2[][] }).loops.map((loop) =>
        loop.map((vertex) => (vertex.x === from ? { ...vertex, x: to } : vertex)),
      ),
    },
  })

  it('with Stitch on cuts the item again, the piece on the other sheet following', () => {
    const history = linked()
    const [a, b] = pieces(history.document)
    // The left piece's far edge drawn back from 60 to 30: more on the left, the right unchanged.
    const edit = setMarkupGeometriesMutation([dragged(a, 60, 30)] as never)
    expect(runPdfCommand(history, seamRecutMutation(edit, frame, { newId: ids() })).status).toBe(
      'committed',
    )
    const after = pieces(history.document)
    expect(after.map((m) => m.id)).toEqual([a.id, b.id])
    expect(value(history.document, after[0]).quantities.areaMm2).toBeCloseTo(70 * 40 * 100, 3)
    expect(value(history.document, after[1]).quantities.areaMm2).toBeCloseTo(60 * 40 * 400, 3)
    expect(history.undo()).not.toBeNull()
    expect(value(history.document, pieces(history.document)[0]).quantities.areaMm2).toBeCloseTo(
      40 * 40 * 100,
      3,
    )
  })

  it('moving a piece’s edge past the seam moves that part to the other sheet', () => {
    const history = linked()
    const [, b] = pieces(history.document)
    // The right piece's far edge, 60 on its page, pulled back onto the left sheet.
    const edit = setMarkupGeometriesMutation([
      {
        id: b.id,
        geometry: {
          loops: [box(0, 10, 60, 50).map((p) => (p.x === 60 ? { ...p, x: -20 } : p))],
        },
      },
    ] as never)
    runPdfCommand(history, seamRecutMutation(edit, frame, { newId: ids() }))
    const after = pieces(history.document)
    expect(after).toHaveLength(1)
    expect(after[0].pageId).toBe('page-1')
    expect(after[0].seamItemId).toBeUndefined()
  })

  it('refuses a recut that would reach a sheet with no scale, whole', () => {
    const history = scaled()
    draw(history, 'measure-area', { loops: [box(60, 10, 160, 50)] })
    const third = cell('c', 'page-3', 300, 500, 300)
    const [, b] = pieces(history.document)
    const edit = setMarkupGeometriesMutation([dragged(b, 60, 240)] as never)
    const result = runPdfCommand(
      history,
      seamRecutMutation(edit, { ...frame, cells: [left, right, third] }, { newId: ids() }),
    )
    expect(result.status).toBe('rejected')
    expect(pieces(history.document)).toHaveLength(2)
  })

  it('with Stitch off changes that piece alone, its other piece and link standing', () => {
    const history = linked()
    const [a, b] = pieces(history.document)
    runPdfCommand(history, setMarkupGeometriesMutation([dragged(a, 60, 30)] as never))
    const after = pieces(history.document)
    expect(after).toHaveLength(2)
    expect(after[0].seamItemId).toBe(after[1].seamItemId)
    expect(JSON.stringify(after[1].geometry)).toBe(JSON.stringify(b.geometry))
    // Its cut edge is still the cut: not counted.
    expect(value(history.document, after[0]).quantities.perimeterMm).toBeCloseTo(
      (70 + 40 + 70) * 10,
      3,
    )
  })

  it('leaves an item with a piece outside the plan to reshape alone', () => {
    const history = linked()
    const [a] = pieces(history.document)
    const onlyLeft = { ...frame, cells: [left] }
    const edit = setMarkupGeometriesMutation([dragged(a, 60, 30)] as never)
    runPdfCommand(history, seamRecutMutation(edit, onlyLeft, { newId: ids() }))
    expect(pieces(history.document)).toHaveLength(2)
  })
})

describe('a hole across a seam', () => {
  const measures = ['areaMm2', 'perimeterMm', 'holeCount', 'holeAreaMm2'] as const
  const shape = () => ({
    loops: [box(50, 20, 150, 120), box(90, 60, 110, 80)],
  })
  const even = { 'page-1': 10, 'page-2': 10 }
  const sumOf = (document: PdfDocument, key: (typeof measures)[number]) =>
    pieces(document).reduce((total, m) => total + (value(document, m).quantities[key] ?? 0), 0)
  /** The numbers a shape reads uncut. */
  const uncut = (geometry: unknown, ratios = even) => {
    const history = scaled(ratios)
    const whole = { ...frame, cells: [{ ...left, polygon: box(0, 0, 400, 400) }] }
    draw(history, 'measure-area', geometry, whole)
    return history
  }
  const expectSameTotals = (document: PdfDocument, whole: PdfDocument) => {
    expect(pieces(whole)).toHaveLength(1)
    for (const key of measures) expect(sumOf(document, key), key).toBeCloseTo(sumOf(whole, key), 3)
    const lengths = (doc: PdfDocument, key: 'outerMm' | 'innerMm' | 'totalMm') =>
      pieces(doc).reduce((t, m) => t + (value(doc, m).quantities.loopLengths?.[key] ?? 0), 0)
    for (const key of ['outerMm', 'innerMm', 'totalMm'] as const)
      expect(lengths(document, key), key).toBeCloseTo(lengths(whole, key), 3)
  }

  it('reads as the uncut shape: one hole, once', () => {
    const history = scaled(even)
    draw(history, 'measure-area', shape())
    expect(pieces(history.document)).toHaveLength(2)
    const whole = uncut(shape())
    expectSameTotals(history.document, whole.document)
    expect(sumOf(history.document, 'holeCount')).toBeCloseTo(1, 6)
    expect(sumOf(history.document, 'holeAreaMm2')).toBeCloseTo(20 * 20 * 100, 3)
  })

  it('sits off-centre with the right share each side', () => {
    const history = scaled(even)
    const geometry = {
      loops: [box(50, 20, 150, 120), box(70, 60, 110, 80)],
    }
    draw(history, 'measure-area', geometry)
    expectSameTotals(history.document, uncut(geometry).document)
    const [a, b] = pieces(history.document)
    expect(value(history.document, a).quantities.holeCount).toBeCloseTo(0.75, 6)
    expect(value(history.document, b).quantities.holeCount).toBeCloseTo(0.25, 6)
  })

  it('keeps the totals when a sheet’s scale differs, each part at its own', () => {
    const history = scaled({ 'page-1': 10, 'page-2': 20 })
    draw(history, 'measure-area', shape())
    const area = 50 * 100 * 100 + 50 * 100 * 400 - (10 * 20 * 100 + 10 * 20 * 400)
    expect(sumOf(history.document, 'areaMm2')).toBeCloseTo(area, 3)
    expect(sumOf(history.document, 'holeAreaMm2')).toBeCloseTo(10 * 20 * 500, 3)
  })

  it('stays one hole through a reshape with Stitch on, and through one with Stitch off', () => {
    const history = scaled(even)
    draw(history, 'measure-area', shape())
    const [a] = pieces(history.document)
    const grown = (piece: PdfMarkup) => ({
      id: piece.id,
      geometry: {
        loops: (piece.geometry as { loops: Point2[][] }).loops.map((loop) =>
          loop.map((vertex) => (vertex.x === 50 ? { ...vertex, x: 40 } : vertex)),
        ),
      },
    })
    const edit = setMarkupGeometriesMutation([grown(a)] as never)
    expect(runPdfCommand(history, seamRecutMutation(edit, frame, { newId: ids() })).status).toBe(
      'committed',
    )
    const wider = { loops: [box(40, 20, 150, 120), box(90, 60, 110, 80)] }
    expectSameTotals(history.document, uncut(wider).document)
    const [b] = pieces(history.document)
    runPdfCommand(
      history,
      setMarkupGeometriesMutation([
        { ...grown(b), geometry: { loops: (b.geometry as { loops: Point2[][] }).loops } },
      ] as never),
    )
    expect(sumOf(history.document, 'holeCount')).toBeCloseTo(1, 6)
  })

  it('is whole again when the seam no longer runs through it', () => {
    const history = scaled(even)
    draw(history, 'measure-area', shape())
    const [, b] = pieces(history.document)
    // The right piece's far edge, with the rest of the shape, pulled back onto the left sheet.
    const edit = setMarkupGeometriesMutation([
      {
        id: b.id,
        geometry: {
          loops: (b.geometry as { loops: Point2[][] }).loops.map((loop) =>
            loop.map((vertex) => (vertex.x === 50 ? { ...vertex, x: 20 } : vertex)),
          ),
        },
      },
    ] as never)
    const moved = runPdfCommand(history, seamRecutMutation(edit, frame, { newId: ids() }))
    expect(moved.status).toBe('committed')
    expectSameTotals(
      history.document,
      uncut({ loops: [box(50, 20, 120, 120), box(90, 60, 110, 80)] }).document,
    )
  })

  it('refuses a seam hole on an open chain or with no share', () => {
    const history = scaled(even)
    draw(history, 'measure-area', shape())
    const document = structuredClone(history.document)
    const [a] = pieces(document)
    const notch = (a.geometry as { loops: PdfMeasureVertex[][] }).loops[0].find((v) => v.seamHole)!
    notch.seamHole = { share: 0 }
    expect(pdfDocumentErrors(document).join()).toMatch(/seam hole/)
  })
})

describe('a finish the cut cannot save', () => {
  /** A V notch from the far side whose tip lies on the seam: the right part's two touch there. */
  const vNotch = [
    { x: 60, y: 10 },
    { x: 160, y: 10 },
    { x: 160, y: 25 },
    { x: 100, y: 30 },
    { x: 160, y: 35 },
    { x: 160, y: 50 },
    { x: 60, y: 50 },
  ]
  /** A hole with a corner on the seam: it touches the left piece's cut edge. */
  const cornerHole = {
    loops: [
      box(60, 10, 160, 50),
      [
        { x: 70, y: 30 },
        { x: 85, y: 20 },
        { x: 100, y: 30 },
        { x: 85, y: 40 },
      ],
    ],
  }

  it('is refused before the tool lets go, by the very check of the commit', () => {
    for (const geometry of [{ loops: [vNotch] }, cornerHole]) {
      const history = scaled()
      const shape = drawn(history.document, 'measure-area', geometry)
      const refusal = seamDraftRefusal(history.document, [shape], frame)
      const result = draw(history, 'measure-area', geometry)
      expect(result).toMatchObject({ status: 'rejected' })
      expect(refusal ? result : { errors: [null] }).toMatchObject({ errors: [refusal] })
      expect(pieces(history.document)).toEqual([])
    }
  })
})

describe('a slip sheet of a page holding a piece', () => {
  const linked = (carryMarkups: boolean) => {
    const history = scaled()
    draw(history, 'measure-area', { loops: [box(60, 10, 160, 50)] })
    const [a, b] = pieces(history.document)
    const before = value(history.document, b).quantities
    const document = history.document
    runPdfCommand(
      history,
      slipSheetMutation({
        previousAssetId: document.source.assetId,
        source: { ...document.source, assetId: 'c'.repeat(64), pageCount: 3 },
        pages: [
          { ...document.pages[1], id: 'page-2b', sourceIndex: 2, previousVersionId: undefined },
        ],
        replacements: [{ oldPageId: 'page-2', newPageId: 'page-2b' }],
        additions: [],
        carryMarkups,
        options: { newId: ids(), now: T0 },
      }),
    )
    return { history, a, b, before }
  }

  it('leaves the archived piece out of what acts on the item', () => {
    for (const carry of [true, false]) {
      const { history, a, b, before } = linked(carry)
      const archived = () => history.document.records.markups.find((m) => m.id === b.id)!
      expect(archived().pageId).toBe('page-2')
      expect(archived().seamItemId).toBeUndefined()
      expect(selectionUnitIds(history.document.records, a.id)).not.toContain(b.id)
      expect(selectionUnitIds(history.document.records, a.id)).toHaveLength(carry ? 2 : 1)
      let typeId = ''
      runPdfCommand(
        history,
        addMeasurementTypeMutation('measure-area', 'Deck', { onAdded: (id) => (typeId = id) }),
      )
      const oldType = (archived() as PdfMeasurementMarkup).typeId
      runPdfCommand(history, setMeasurementsTypeMutation([a.id], typeId))
      expect((archived() as PdfMeasurementMarkup).typeId).toBe(oldType)
      runPdfCommand(history, deleteMarkupsMutation([a.id]))
      expect(history.document.records.markups.map((m) => m.id)).toEqual([b.id])
      // The archive still reads as it did, its cut edge out of the perimeter.
      expect(value(history.document, archived()).quantities.perimeterMm).toBeCloseTo(
        before.perimeterMm ?? 0,
        3,
      )
    }
  })

  it('does not stop a delete on a locked archived piece', () => {
    const { history, a, b } = linked(false)
    const document = structuredClone(history.document)
    document.records.markups.find((m) => m.id === b.id)!.locked = true
    const locked = new PdfHistory(document)
    expect(runPdfCommand(locked, deleteMarkupsMutation([a.id])).status).toBe('committed')
  })

  it('carries a piece as the same item, measuring as it did', () => {
    const { history, a, before } = linked(true)
    const copy = history.document.records.markups.find((m) => m.pageId === 'page-2b')!
    expect(copy.seamItemId).toBe(a.seamItemId)
    expect(value(history.document, copy).quantities.perimeterMm).toBeCloseTo(
      before.perimeterMm ?? 0,
      3,
    )
    expect(value(history.document, copy).quantities.areaMm2).toBeCloseTo(before.areaMm2 ?? 0, 3)
  })

  it('carries a piece across files measuring as it did, a plain markup there', () => {
    const history = scaled()
    draw(history, 'measure-area', { loops: [box(60, 10, 160, 50)] })
    const [, b] = pieces(history.document)
    const newer = scaled({ 'page-1': 10 })
    const carry = carryAcrossFilesMutation(history.document, 'page-2', 'page-2', { newId: ids() })
    runPdfCommand(newer, carry!)
    const [copy] = newer.document.records.markups
    expect(copy.seamItemId).toBeUndefined()
    expect(value(newer.document, copy).quantities.perimeterMm).toBeCloseTo(
      value(history.document, b).quantities.perimeterMm ?? 0,
      3,
    )
  })
})

describe('Copy and Cut of a linked item', () => {
  const storage = (): ClipboardStorage => {
    const map = new Map<string, string>()
    return { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v) }
  }
  const setup = (pageId: string) => {
    const history = scaled()
    draw(history, 'measure-area', { loops: [box(60, 10, 160, 50)] })
    const selection = createPdfSelectionStore()
    selection.select(pieces(history.document).map((m) => m.id))
    const input: MarkupEditInput = {
      document: history.document,
      selection,
      run: (mutation) => pdfCommandRefusal(runPdfCommand(history, mutation)),
      storage: storage(),
      pageId,
    }
    return { history, input }
  }

  it('copies the piece on the page shown, which pastes in place as a plain markup', () => {
    const { history, input } = setup('page-2')
    expect(copySelectedMarkups(input)).toBeNull()
    const clipboard = readMarkupClipboard(input.storage)!
    expect(clipboard.markups.map((m) => m.pageId)).toEqual(['page-2'])
    const copies = pastedMarkups(history.document, clipboard, {
      mode: 'in-place',
      pageId: 'page-1',
    })!
    expect(copies).toHaveLength(1)
    const [copy] = copies
    expect(copy.pageId).toBe('page-1')
    expect(copy.seamItemId).toBeUndefined()
    expect(JSON.stringify(copy.geometry)).not.toMatch(/seamEdge/)
    expect(markupExtent(copy)).toEqual(markupExtent(clipboard.markups[0]))
  })

  it('takes the first piece’s page when no piece is on the page shown', () => {
    const { input } = setup('elsewhere')
    expect(copySelectedMarkups(input)).toBeNull()
    expect(readMarkupClipboard(input.storage)!.markups).toHaveLength(1)
  })

  it('refuses Cut, as one piece on the clipboard cannot stand for the item', () => {
    resetMarkupClipboardMemory()
    const { history, input } = setup('page-2')
    expect(cutSelectedMarkups(input)).toBe(CLIPBOARD_REFUSALS.linkedCut)
    expect(clipboardBasePointRefusal(input, 'cut')).toBe(CLIPBOARD_REFUSALS.linkedCut)
    expect(pieces(history.document)).toHaveLength(2)
    expect(readMarkupClipboard(input.storage)).toBeNull()
  })
})

describe('the Overlapping area prompt across a seam', () => {
  const DECK = 'deck'
  const area = (id: string, pageId: string, loops: Point2[][]): PdfMarkup =>
    ({
      ...(createMeasurementMarkup(
        scaled().document,
        { kind: 'measure-area', pageId, geometry: { loops }, author: 'Ann', at: T0 } as never,
        () => id,
      ) as PdfMarkup),
      typeId: DECK,
    }) as PdfMarkup
  const historyWith = (markups: PdfMarkup[]) => {
    const document = structuredClone(scaled().document)
    const base = document.records.measurementTypes.find((type) => type.kind === 'measure-area')!
    document.records.measurementTypes.push({ ...structuredClone(base), id: DECK, name: 'Deck' })
    document.records.markups = markups
    return new PdfHistory(document)
  }
  const draft = {
    kind: 'measure-area',
    pageId: 'page-1',
    geometry: { loops: [box(60, 10, 160, 50)] },
    style: testMarkup('measure-area', { loops: [] }).style,
  } as unknown as PdfMarkupDraft

  async function finish(history: PdfHistory, answer: boolean) {
    const asked: PdfAreaOverlapQuestion[] = []
    let n = 0
    const result = await commitMarkupDrafts(
      {
        history: () => history,
        document: () => history.document,
        run: (mutate, afterCut) =>
          runPdfCommand(history, seamCutMutation(mutate, frame, { newId: ids(), afterCut })),
        areaPieces: (each) => {
          const parts = seamDraftParts(each as never, frame)
          return parts && { document: history.document, pieces: parts }
        },
        author: fixedMarkupAuthor('Ann'),
        styles: memoryMarkupStyleDefaults(),
        newId: () => `new-${++n}`,
        areaOverlap: async (question) => {
          asked.push(question)
          return answer
        },
      },
      [draft],
    )
    return { asked, result }
  }
  const fill = (history: PdfHistory, id: string) =>
    regionFilledArea(
      (
        history.document.records.markups.find((m) => m.id === id)!.geometry as never as {
          loops: Point2[][]
        }
      ).loops,
    )

  it('asks for the overlap on every sheet, and subtracts on each, in one undo step', async () => {
    // On page-2's own mm: the new shape covers x 0 to 60 there.
    const history = historyWith([
      area('near', 'page-1', [box(50, 20, 80, 40)]),
      area('far', 'page-2', [box(20, 20, 80, 40)]),
    ])
    const { asked, result } = await finish(history, true)
    expect(result.status).toBe('committed')
    expect(asked).toEqual([{ count: 2, conditions: ['Deck'] }])
    expect(fill(history, 'near')).toBeCloseTo(10 * 20, 3)
    expect(fill(history, 'far')).toBeCloseTo(20 * 20, 3)
    expect(history.undo()).not.toBeNull()
    expect(fill(history, 'far')).toBeCloseTo(60 * 20, 3)
  })

  it('asks when the overlap is on the neighbour only', async () => {
    const history = historyWith([area('far', 'page-2', [box(20, 20, 80, 40)])])
    const { asked } = await finish(history, true)
    expect(asked).toEqual([{ count: 1, conditions: ['Deck'] }])
    expect(fill(history, 'far')).toBeCloseTo(20 * 20, 3)
  })

  it('leaves both sheets alone on Keep overlap', async () => {
    const history = historyWith([area('far', 'page-2', [box(20, 20, 80, 40)])])
    await finish(history, false)
    expect(fill(history, 'far')).toBeCloseTo(60 * 20, 3)
    expect(pieces(history.document).filter((m) => m.seamItemId)).toHaveLength(2)
  })
})
