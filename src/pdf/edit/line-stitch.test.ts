/**
 * The line tools across the seams of a stitched plan: one representative edit per tool family on a
 * linked item or on markups of two sheets, each one commit, and the refusals that stay with Stitch
 * off. Cutting itself: `commands/seam-items*.test.ts`.
 */
import { describe, expect, it } from 'vitest'
import type { Point2 } from '../../geometry/vec2'
import { PdfHistory, runPdfCommand } from '../commands/history'
import { addMarkupsMutation } from '../commands/markups'
import { seamCutMutation } from '../commands/seam-items'
import { markupHistory, T0, testMarkup } from '../commands/test-fixtures'
import type { PdfDocument } from '../model/document'
import { createCalibration, createMeasurementMarkup, defaultMeasureFormat } from '../model/factory'
import type { PdfLineGeometry, PdfMarkup } from '../model/markup'
import type { PdfMeasurePolylengthGeometry, PdfMeasureVertex } from '../model/measurement'
import type { SeamCell, SeamFrame } from '../takeoff/seam-cut'
import { PDF_FILLET_TEXTS } from './fillet'
import { PDF_LINE_COMMAND_TEXTS, pdfLineCommandEdit } from './line-commands'
import { type PdfLinePick, pdfMarkupLinePickAt } from './line-pick'
import { pdfStitchedFilletEdit } from './line-stitch-fillet'
import { MARKUP_LINE_REFUSALS, MARKUP_LINE_TARGET, MARKUP_SPLIT_TARGET } from './line-target'
import type { MarkupModifyCommit, MarkupModifyContext } from './modify-target'

// page-1 is grid x 0 to 100 at its own mm; page-2 is grid x 100 to 300 at twice its mm, from x 100.
const strip = (minX: number, maxX: number) => [
  { x: minX, y: 0 },
  { x: maxX, y: 0 },
  { x: maxX, y: 200 },
  { x: minX, y: 200 },
]
function cell(key: string, pageId: string, ratio: number, x0: number, polygon: Point2[]): SeamCell {
  return {
    key,
    documentId: 'd',
    pageId,
    sheetNumber: pageId.toUpperCase(),
    polygon,
    holes: [],
    toGrid: (p) => ({ x: ratio * p.x + x0, y: ratio * p.y }),
    toPage: (p) => ({ x: (p.x - x0) / ratio, y: p.y / ratio }),
  }
}
const left = cell('a', 'page-1', 1, 0, strip(0, 100))
const right = cell('b', 'page-2', 2, 100, strip(100, 300))
const frame: SeamFrame = { groupId: 'g', activeKey: 'a', cells: [left, right] }
const cellOf = (pageId: string) => (pageId === 'page-1' ? left : right)
const toGrid = (pageId: string, p: Point2) => cellOf(pageId).toGrid(p)
const toPage = (pageId: string, p: Point2) => cellOf(pageId).toPage(p)

const counter = (prefix: string) => {
  let n = 0
  return () => `${prefix}-${++n}`
}

function scaled(): PdfHistory {
  const document: PdfDocument = structuredClone(markupHistory().document)
  for (const pageId of ['page-1', 'page-2'])
    document.records.calibrations.push(
      createCalibration(
        {
          pageId,
          ratio: pageId === 'page-1' ? 10 : 20,
          source: { kind: 'preset', presetId: 'one' },
          format: defaultMeasureFormat('metric'),
        },
        () => `scale-${pageId}`,
      ),
    )
  return new PdfHistory(document)
}

const linear = (document: PdfDocument, id: string, pageId: string, points: PdfMeasureVertex[]) =>
  createMeasurementMarkup(
    document,
    { kind: 'measure-polylength', pageId, geometry: { points }, author: 'Ann', at: T0 } as never,
    () => id,
  ) as PdfMarkup

const line = (id: string, pageId: string, start: Point2, end: Point2): PdfMarkup => ({
  ...testMarkup('line', { start, end, lineEnds: ['none', 'none'] }, id),
  pageId,
})

const add = (history: PdfHistory, markups: PdfMarkup[]) =>
  expect(runPdfCommand(history, addMarkupsMutation(markups)).status).toBe('committed')

/** A Linear drawn on page-1 through grid `points` with Stitch on: linked pieces at the seam. */
function linked(history: PdfHistory, points: Point2[]): PdfMarkup[] {
  const drawn = linear(history.document, 'drawn', 'page-1', points)
  const cut = seamCutMutation(addMarkupsMutation([drawn]), frame, { newId: counter('piece') })
  expect(runPdfCommand(history, cut).status).toBe('committed')
  return linears(history.document)
}

const linears = (document: PdfDocument) =>
  document.records.markups.filter((markup) => markup.kind === 'measure-polylength')

const pointsOf = (markup: PdfMarkup) => (markup.geometry as PdfMeasurePolylengthGeometry).points

/** A Linear's points in grid mm. */
const gridPoints = (markup: PdfMarkup) => pointsOf(markup).map((p) => toGrid(markup.pageId, p))

/** A Linear's x extent in grid mm. */
function gridSpan(markup: PdfMarkup): [number, number] {
  const xs = gridPoints(markup).map((p) => p.x)
  return [Math.min(...xs), Math.max(...xs)]
}

const spans = (markups: PdfMarkup[]) =>
  markups
    .map(gridSpan)
    .map(([a, b]) => [Math.round(a * 1000) / 1000, Math.round(b * 1000) / 1000])
    .sort((p, q) => p[0] - q[0])

const context = (document: PdfDocument, stitched = true): MarkupModifyContext => ({
  document,
  ids: [],
  commandOptions: { now: T0, newId: counter('new') },
  ...(stitched ? { stitch: { frame, pageId: 'page-1' } } : {}),
})

/** The pick at grid point `at` on `pageId`. */
function pickAt(document: PdfDocument, pageId: string, at: Point2): PdfLinePick {
  const pick = pdfMarkupLinePickAt({ document, pageId, point: toPage(pageId, at), radiusMm: 1 })
  if (!pick) throw new Error('nothing picked')
  return pick
}

/** Commits a tool's edit as one command. */
function commit(history: PdfHistory, applied: { commit: MarkupModifyCommit | null }) {
  expect(applied.commit).not.toBeNull()
  return runPdfCommand(history, applied.commit!.mutation)
}

const itemsOf = (markups: PdfMarkup[]) => new Set(markups.map((m) => m.seamItemId))

describe('Join across sheets', () => {
  it('joins Linears on two sheets in grid mm and cuts the result into linked pieces', () => {
    const history = scaled()
    add(history, [
      linear(history.document, 'a', 'page-1', [
        { x: 20, y: 30 },
        { x: 90, y: 30 },
      ]),
      // Grid x 90 to 160 on page-2's half scale.
      linear(history.document, 'b', 'page-2', [
        toPage('page-2', { x: 90, y: 30 }),
        toPage('page-2', { x: 160, y: 30 }),
      ]),
    ])
    const edit = pdfLineCommandEdit(
      'join',
      history.document,
      ['a', 'b'],
      { now: T0, newId: counter('j') },
      { frame, pageId: 'page-1' },
    )
    if ('error' in edit) throw new Error(edit.error)
    expect(runPdfCommand(history, edit.mutation).status).toBe('committed')
    const pieces = linears(history.document)
    expect(spans(pieces)).toEqual([
      [20, 100],
      [100, 160],
    ])
    expect(pieces.find((m) => m.pageId === 'page-1')?.id).toBe('a')
    expect(itemsOf(pieces).size).toBe(1)
    expect(pieces[0].seamItemId).toBeTruthy()
    expect(new Set(edit.selectIds)).toEqual(new Set(pieces.map((m) => m.id)))
    // One step: undo leaves the two Linears as they were.
    history.undo()
    expect(
      linears(history.document)
        .map((m) => m.id)
        .sort(),
    ).toEqual(['a', 'b'])
  })

  it('keeps an ordinary joined line whole on the first markup’s sheet', () => {
    const history = scaled()
    add(history, [
      line('a', 'page-1', { x: 20, y: 30 }, { x: 80, y: 30 }),
      line('b', 'page-2', toPage('page-2', { x: 80, y: 30 }), toPage('page-2', { x: 140, y: 30 })),
    ])
    const edit = pdfLineCommandEdit('join', history.document, ['a', 'b'], undefined, {
      frame,
      pageId: 'page-1',
    })
    if ('error' in edit) throw new Error(edit.error)
    runPdfCommand(history, edit.mutation)
    const [joined, ...rest] = history.document.records.markups
    expect(rest).toEqual([])
    expect(joined).toMatchObject({ id: 'a', pageId: 'page-1', kind: 'polyline' })
    expect(Math.max(...pointsOf(joined).map((p) => p.x))).toBeCloseTo(140, 6)
  })

  it('keeps the refusals with Stitch off: one page, and a piece stays in its pieces', () => {
    const history = scaled()
    const pieces = linked(history, [
      { x: 20, y: 30 },
      { x: 160, y: 30 },
    ])
    const onPage1 = pieces.find((m) => m.pageId === 'page-1')!
    expect(
      pdfLineCommandEdit(
        'join',
        history.document,
        pieces.map((m) => m.id),
      ),
    ).toEqual({
      error: PDF_LINE_COMMAND_TEXTS.onePage,
    })
    add(history, [
      linear(history.document, 'c', 'page-1', [
        { x: 10, y: 50 },
        { x: 20, y: 30 },
      ]),
    ])
    expect(pdfLineCommandEdit('join', history.document, ['c', onPage1.id])).toEqual({
      error: PDF_LINE_COMMAND_TEXTS.join.seam,
    })
  })
})

describe('Trim/Extend across a seam', () => {
  it('extends a linked Linear to a boundary on the other sheet, cut again in one step', () => {
    const history = scaled()
    const pieces = linked(history, [
      { x: 20, y: 30 },
      { x: 160, y: 30 },
    ])
    add(history, [
      line(
        'edge',
        'page-2',
        toPage('page-2', { x: 200, y: 0 }),
        toPage('page-2', { x: 200, y: 100 }),
      ),
    ])
    const ctx = context(history.document)
    const boundary = pickAt(history.document, 'page-2', { x: 200, y: 50 })
    const target = pickAt(history.document, 'page-1', { x: 50, y: 30 })
    expect(MARKUP_LINE_TARGET.accepts(ctx, 'trim', boundary, target, { single: true })).toBeNull()
    const result = commit(
      history,
      MARKUP_LINE_TARGET.pair(ctx, 'trim', boundary, target, { single: true }),
    )
    expect(result.status).toBe('committed')
    const after = linears(history.document)
    expect(spans(after)).toEqual([
      [20, 100],
      [100, 200],
    ])
    // The records stay sheet by sheet.
    expect(after.map((m) => m.id).sort()).toEqual(pieces.map((m) => m.id).sort())
    expect(itemsOf(after)).toEqual(itemsOf(pieces))
  })

  it('refuses picks on two sheets with Stitch off', () => {
    const history = scaled()
    linked(history, [
      { x: 20, y: 30 },
      { x: 160, y: 30 },
    ])
    add(history, [
      line(
        'edge',
        'page-2',
        toPage('page-2', { x: 200, y: 0 }),
        toPage('page-2', { x: 200, y: 100 }),
      ),
    ])
    const boundary = pickAt(history.document, 'page-2', { x: 200, y: 50 })
    const target = pickAt(history.document, 'page-1', { x: 50, y: 30 })
    expect(
      MARKUP_LINE_TARGET.accepts(context(history.document, false), 'trim', boundary, target, {
        single: true,
      }),
    ).toBe(MARKUP_LINE_REFUSALS.samePage)
  })
})

describe('Split across a seam', () => {
  it('splits the joined Linear: each part cut again, one left whole on its sheet', () => {
    const history = scaled()
    linked(history, [
      { x: 20, y: 30 },
      { x: 160, y: 30 },
    ])
    const at = pickAt(history.document, 'page-1', { x: 60, y: 30 })
    const result = commit(history, MARKUP_SPLIT_TARGET.splitAt(context(history.document), at))
    expect(result.status).toBe('committed')
    const after = linears(history.document)
    expect(spans(after)).toEqual([
      [20, 60],
      [60, 100],
      [100, 160],
    ])
    const whole = after.find((m) => gridSpan(m)[0] === 20)!
    expect(whole.seamItemId).toBeUndefined()
    const rest = after.filter((m) => m !== whole)
    expect(itemsOf(rest).size).toBe(1)
    expect(rest[0].seamItemId).toBeTruthy()
  })
})

describe('Offset across a seam', () => {
  it('copies the joined Linear parallel, the copy a new linked item', () => {
    const history = scaled()
    const pieces = linked(history, [
      { x: 20, y: 30 },
      { x: 160, y: 30 },
    ])
    const onPage1 = pieces.find((m) => m.pageId === 'page-1')!
    const pick = pickAt(history.document, 'page-1', { x: 50, y: 30 })
    if (pick.kind !== 'markup') throw new Error('no markup pick')
    const line = {
      pageId: 'page-1',
      markupId: onPage1.id,
      chainId: pick.chainId,
      point: pick.point,
    }
    const applied = MARKUP_LINE_TARGET.offset(context(history.document), line, 10, 1, true)
    expect(commit(history, applied).status).toBe('committed')
    const after = linears(history.document)
    expect(after).toHaveLength(4)
    const copies = after.filter((m) => !pieces.some((p) => p.id === m.id))
    expect(spans(copies)).toEqual([
      [20, 100],
      [100, 160],
    ])
    expect(itemsOf(copies).size).toBe(1)
    expect(copies[0].seamItemId).not.toBe(pieces[0].seamItemId)
    // 10 page-1 mm off the original, in grid mm on both sheets.
    const ys = new Set(copies.flatMap(gridPoints).map((p) => Math.round(Math.abs(p.y - 30))))
    expect(ys).toEqual(new Set([10]))
    // The originals are left as they were.
    for (const piece of pieces)
      expect(history.document.records.markups.find((m) => m.id === piece.id)).toEqual(piece)
  })
})

describe('Fillet across a seam', () => {
  it('rounds a corner at the seam on the joined Linear, which Stitch off refuses', () => {
    const history = scaled()
    linked(history, [
      { x: 20, y: 30 },
      { x: 100, y: 30 },
      { x: 160, y: 90 },
    ])
    const pick = pickAt(history.document, 'page-1', { x: 95, y: 30 })
    expect(pdfStitchedFilletEdit(context(history.document, false), pick, 'fillet', 5)).toEqual({
      error: PDF_FILLET_TEXTS.end,
    })
    const edit = pdfStitchedFilletEdit(context(history.document), pick, 'fillet', 5)
    if ('error' in edit) throw new Error(edit.error)
    expect(runPdfCommand(history, edit.mutation).status).toBe('committed')
    const after = linears(history.document)
    expect(after).toHaveLength(2)
    expect(itemsOf(after).size).toBe(1)
    const corner = after.flatMap(gridPoints).some((p) => Math.hypot(p.x - 100, p.y - 30) < 0.01)
    expect(corner).toBe(false)
  })
})

describe('Align across sheets', () => {
  it('slides a line onto a reference on the other sheet, staying whole on its own', () => {
    const history = scaled()
    add(history, [
      line('moved', 'page-1', { x: 50, y: 10 }, { x: 50, y: 40 }),
      line(
        'ref',
        'page-2',
        toPage('page-2', { x: 180, y: 0 }),
        toPage('page-2', { x: 180, y: 100 }),
      ),
    ])
    const ctx = context(history.document)
    const reference = pickAt(history.document, 'page-2', { x: 180, y: 50 })
    const moved = pickAt(history.document, 'page-1', { x: 50, y: 25 })
    expect(MARKUP_LINE_TARGET.accepts(ctx, 'align', reference, moved)).toBeNull()
    expect(commit(history, MARKUP_LINE_TARGET.pair(ctx, 'align', reference, moved)).status).toBe(
      'committed',
    )
    const after = history.document.records.markups.find((m) => m.id === 'moved')!
    expect(after.pageId).toBe('page-1')
    const geometry = after.geometry as PdfLineGeometry
    expect(geometry.start.x).toBeCloseTo(180, 6)
    expect(geometry.end.x).toBeCloseTo(180, 6)
  })
})
