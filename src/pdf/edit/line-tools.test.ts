import { describe, expect, it } from 'vitest'
import { FIXED_INPUT_IDS } from '../../project-records/fixed-fields'
import { PdfHistory, runPdfCommand } from '../commands/history'
import { LOCKED_MARKUP_MESSAGE } from '../commands/markups'
import { markupHistory, T1, testLine, testMarkup, testRectangle } from '../commands/test-fixtures'
import { pdfCommandRefusal } from '../inspector/run-command'
import { measureValue } from '../measure/scale'
import { createCalibration, createMeasurementMarkup, defaultMeasureFormat } from '../model/factory'
import type {
  PdfLineGeometry,
  PdfMarkup,
  PdfMeasurementMarkup,
  PdfPointsGeometry,
  PdfShapeGeometry,
} from '../model/markup'
import type {
  PdfMeasureLengthGeometry,
  PdfMeasureRegionGeometry,
  PdfMeasurePolylengthGeometry,
} from '../model/measurement'
import type { PdfAxisPick } from '../snap/provider'
import { lineChainOwner, markupLineChains, PDF_LINE_KINDS } from './line-kinds'
import {
  createPdfLinePickCycle,
  type PdfLinePick,
  pdfLinePickAt,
  pdfLinePickKey,
  pdfLinePicksAt,
} from './line-pick'
import { MARKUP_LINE_REFUSALS } from './line-target'
import {
  beginMarkupModify,
  markupModifyKey,
  markupModifyOffset,
  markupModifyPointer,
  markupModifyPrompt,
  markupModifyLineSwitches,
  markupModifyView,
  type MarkupModifySession,
} from './modify-session'
import { markupModifySnapPlan, snapMarkupModifyPointer } from './modify-snap'
import { createPdfPointSnap } from '../snap/provider'
import type { MarkupModifyContext } from './modify-target'

let n = 0
const options = { now: T1, newId: () => `new-${++n}` }
const ctx = (history: PdfHistory): MarkupModifyContext => ({
  document: history.document,
  ids: [],
  commandOptions: options,
})
const byId = (history: PdfHistory, id: string) =>
  history.document.records.markups.find((m) => m.id === id) as PdfMarkup
const line = (id: string, start: { x: number; y: number }, end: { x: number; y: number }) =>
  testMarkup('line', { start, end, lineEnds: ['none', 'open'] }, id)
const polyline = (id: string, points: { x: number; y: number }[]) =>
  testMarkup('polyline', { points }, id)

/** The document of `markupHistory` (with measurement types) for building measurements. */
const TYPES = markupHistory([]).document
const CALIBRATION = () =>
  createCalibration(
    {
      pageId: 'page-1',
      ratio: 48,
      source: { kind: 'preset', presetId: 'arch-48' },
      format: defaultMeasureFormat('imperial'),
    },
    () => 'cal',
  )
/** A history of `markups`, with a 1/4″ = 1′-0″ page scale on page 1 when `scaled`. */
function historyOf(markups: PdfMarkup[], scaled = false): PdfHistory {
  const document = structuredClone(markupHistory([]).document)
  document.records.markups = markups
  if (scaled) document.records.calibrations = [CALIBRATION()]
  return new PdfHistory(document)
}

/** The pick at `x, y` within 2 mm (a drawing line `axis` when given). */
const pickAt = (history: PdfHistory, x: number, y: number, axis: PdfAxisPick | null = null) =>
  pdfLinePickAt(
    { document: history.document, pageId: 'page-1', point: { x, y }, radiusMm: 2 },
    axis,
  ) ?? undefined
const drawingLine = (
  start: { x: number; y: number },
  end: { x: number; y: number },
  at: { x: number; y: number },
): PdfAxisPick => ({
  start,
  end,
  point: at,
  label: 'Drawing line',
  source: 'linework',
})

/** A click with the pick at `x, y`, then the step's commit run on the history. */
function clickAt(
  history: PdfHistory,
  session: MarkupModifySession,
  x: number,
  y: number,
  axis: PdfAxisPick | null = null,
) {
  const pick = pickAt(history, x, y, axis)
  const step = markupModifyPointer(
    session,
    { phase: 'click', point: pick?.point ?? { x, y }, ...(pick ? { pick } : {}) },
    ctx(history),
  )
  const refusal = step.commit
    ? pdfCommandRefusal(runPdfCommand(history, step.commit.mutation))
    : null
  return { ...step, refusal }
}

describe('the PDF line-kind table', () => {
  it('reads markups as chains and back, arcs as bulges', () => {
    const length = createMeasurementMarkup(
      TYPES,
      {
        kind: 'measure-polylength',
        pageId: 'page-1',
        author: 'Ann',
        geometry: {
          points: [
            { x: 0, y: 0, bulge: 0.5 },
            { x: 10, y: 0 },
            { x: 10, y: 10 },
          ],
        },
      },
      () => 'pl',
    )
    const chains = markupLineChains(length)
    expect(chains).toHaveLength(1)
    expect(chains[0].vertices[0].curve).toEqual({ kind: 'arc', bulge: 0.5 })
    const kind = PDF_LINE_KINDS['measure-polylength']!
    expect(kind.withChains!(length, chains, false).geometry).toEqual(length.geometry)
    expect(lineChainOwner('a~c1')).toEqual({ markupId: 'a', loop: 2 })
    expect(lineChainOwner('a')).toEqual({ markupId: 'a', loop: 0 })
  })

  it('picks the nearest markup segment, a free end, or a nearer drawing line', () => {
    const history = markupHistory([line('a', { x: 0, y: 0 }, { x: 40, y: 0 })])
    expect(pickAt(history, 20, 1)).toMatchObject({
      kind: 'markup',
      markupId: 'a',
      point: { x: 20, y: 0 },
    })
    expect(pickAt(history, 39.5, 0.5)).toMatchObject({ freeEnd: 'v1' })
    const axis = drawingLine({ x: 20, y: -5 }, { x: 20, y: 5 }, { x: 20, y: 0.5 })
    expect(pickAt(history, 20, 0.5, axis)).toMatchObject({ kind: 'fixed', label: 'Drawing line' })
    expect(pickAt(history, 20, 30)).toBeUndefined()
  })
})

describe('a selected markup is the first pick (as the builder)', () => {
  const selected = (history: PdfHistory, ids: string[]): MarkupModifyContext => ({
    ...ctx(history),
    ids,
  })

  it('Trim to Corner starts with a selected line as the part to keep, at its midpoint', () => {
    const history = markupHistory([
      line('a', { x: 0, y: 0 }, { x: 30, y: 0 }),
      line('b', { x: 40, y: 10 }, { x: 40, y: 50 }),
    ])
    const session = beginMarkupModify('trim', selected(history, ['a'])).session
    expect(session.tool === 'trim' && session.machine.first).toMatchObject({
      markupId: 'a',
      point: { x: 15, y: 0 },
    })
    const step = clickAt(history, session, 40, 30)
    expect(step.refusal).toBeNull()
    expect((byId(history, 'a').geometry as PdfLineGeometry).end).toEqual({ x: 40, y: 0 })
  })

  it('Align starts with a selected line as the line to align to', () => {
    const history = markupHistory([line('a', { x: 0, y: 0 }, { x: 30, y: 0 })])
    const session = beginMarkupModify('align', selected(history, ['a'])).session
    expect(session.tool === 'align' && session.machine.first).toMatchObject({ markupId: 'a' })
  })

  it('starts with no pick for several markups, several segments or no line markup', () => {
    const history = markupHistory([
      line('a', { x: 0, y: 0 }, { x: 30, y: 0 }),
      line('b', { x: 40, y: 10 }, { x: 40, y: 50 }),
      polyline('p', [
        { x: 0, y: 20 },
        { x: 10, y: 20 },
        { x: 10, y: 30 },
      ]),
      testRectangle('r'),
    ])
    for (const ids of [['a', 'b'], ['p'], ['r'], []]) {
      const session = beginMarkupModify('trim', selected(history, ids)).session
      expect(session.tool === 'trim' && session.machine.first).toBeNull()
    }
  })
})

describe('Trim/Extend on markups (TR)', () => {
  it('Corner: two lines trimmed and extended to their corner, the picked parts kept', () => {
    const history = markupHistory([
      line('a', { x: 0, y: 0 }, { x: 30, y: 0 }),
      line('b', { x: 40, y: 10 }, { x: 40, y: 50 }),
    ])
    let session = beginMarkupModify('trim', ctx(history)).session
    expect(markupModifySnapPlan(session)).toEqual({ kind: 'line' })
    session = clickAt(history, session, 10, 0).session
    expect(markupModifyView(session, ctx(history)).lines).toHaveLength(1)
    const step = clickAt(history, session, 40, 30)
    expect(step.refusal).toBeNull()
    expect(step.done).toBe(true)
    expect((byId(history, 'a').geometry as PdfLineGeometry).end).toEqual({ x: 40, y: 0 })
    expect((byId(history, 'b').geometry as PdfLineGeometry).start).toEqual({ x: 40, y: 0 })
    // Line ends stay with their end.
    expect((byId(history, 'a').geometry as PdfLineGeometry).lineEnds).toEqual(['none', 'open'])
  })

  it('Corner on two Linears of one condition joins them into one (owner, November 2)', () => {
    const linear = (id: string, points: { x: number; y: number }[]) =>
      createMeasurementMarkup(
        TYPES,
        { kind: 'measure-polylength', pageId: 'page-1', author: 'Ann', geometry: { points } },
        () => id,
      )
    const history = historyOf([
      linear('a', [
        { x: 0, y: 0 },
        { x: 30, y: 0 },
      ]),
      linear('b', [
        { x: 40, y: 10 },
        { x: 40, y: 50 },
      ]),
    ])
    let session = beginMarkupModify('trim', ctx(history)).session
    session = clickAt(history, session, 10, 0).session
    const step = clickAt(history, session, 40, 30)
    expect(step.refusal).toBeNull()
    expect(step.commit?.selectIds).toEqual(['a'])
    expect(byId(history, 'b')).toBeUndefined()
    expect((byId(history, 'a').geometry as PdfMeasurePolylengthGeometry).points).toEqual([
      { x: 0, y: 0 },
      { x: 40, y: 0 },
      { x: 40, y: 50 },
    ])
  })

  describe('Corner on Linears whose values differ', () => {
    const HEIGHT = FIXED_INPUT_IDS.heightMm
    const linear = (id: string, points: { x: number; y: number }[], more: object) =>
      ({
        ...createMeasurementMarkup(
          TYPES,
          { kind: 'measure-polylength', pageId: 'page-1', author: 'Ann', geometry: { points } },
          () => id,
        ),
        ...more,
      }) as PdfMarkup
    const pair = (a: object, b: object) => {
      const document = structuredClone(TYPES)
      document.records.markups = [
        linear(
          'a',
          [
            { x: 0, y: 0 },
            { x: 30, y: 0 },
          ],
          a,
        ),
        linear(
          'b',
          [
            { x: 40, y: 10 },
            { x: 40, y: 50 },
          ],
          b,
        ),
      ]
      return new PdfHistory(document)
    }
    const corner = (history: PdfHistory) => {
      let session = beginMarkupModify('trim', ctx(history)).session
      session = clickAt(history, session, 10, 0).session
      return clickAt(history, session, 40, 30)
    }

    it('joins them, a differing Height going to the second’s segments, in one undo step', () => {
      const history = pair({ fields: { [HEIGHT]: 900 } }, { fields: { [HEIGHT]: 1200 } })
      const before = structuredClone(history.document.records.markups)
      const step = corner(history)
      expect(step.refusal).toBeNull()
      expect(step.commit?.selectIds).toEqual(['a'])
      expect(byId(history, 'b')).toBeUndefined()
      const joined = byId(history, 'a') as PdfMeasurementMarkup
      expect(joined.fields).toEqual({ [HEIGHT]: 900 })
      const { points } = joined.geometry as PdfMeasurePolylengthGeometry
      expect(points.map(({ x, y }) => [x, y])).toEqual([
        [0, 0],
        [40, 0],
        [40, 50],
      ])
      expect(points[0].segment).toBeUndefined()
      expect(points[1].segment?.fields).toEqual({ [HEIGHT]: 1200 })
      history.undo()
      expect(history.document.records.markups).toEqual(before)
    })

    it('trims them and leaves them apart when Slope differs', () => {
      const history = pair({}, { overrides: { quantities: { slopeRad: 0.2 } } })
      expect(corner(history).refusal).toBeNull()
      expect(byId(history, 'b')).toBeDefined()
      expect((byId(history, 'a').geometry as PdfMeasurePolylengthGeometry).points.at(-1)).toEqual({
        x: 40,
        y: 0,
      })
    })
  })

  it('Corner with a drawing line as the second pick: only the markup moves', () => {
    const history = markupHistory([line('a', { x: 0, y: 0 }, { x: 30, y: 0 })])
    let session = beginMarkupModify('trim', ctx(history)).session
    session = clickAt(history, session, 10, 0).session
    const axis = drawingLine({ x: 50, y: -10 }, { x: 50, y: 10 }, { x: 50, y: 5 })
    const step = clickAt(history, session, 50, 5, axis)
    expect(step.refusal).toBeNull()
    expect((byId(history, 'a').geometry as PdfLineGeometry).end).toEqual({ x: 50, y: 0 })
  })

  it('Single and Multiple: a boundary (linework or a rectangle side), then lines', () => {
    const history = markupHistory([
      line('a', { x: 0, y: 0 }, { x: 30, y: 0 }),
      line('b', { x: 0, y: 10 }, { x: 70, y: 10 }),
      testMarkup(
        'rectangle',
        {
          box: { center: { x: 60, y: 5 }, widthMm: 20, heightMm: 40, rotationDeg: 0 },
          cloudy: false,
          arcLengthMm: 10,
        },
        'r',
      ),
    ])
    let session = markupModifyLineSwitches(beginMarkupModify('trim', ctx(history)).session, {
      single: true,
      multiple: true,
    })
    expect(markupModifyPrompt(session)).toMatch(/boundary/)
    // The rectangle's left side (x = 50) is the boundary.
    session = clickAt(history, session, 50, -5).session
    expect(markupModifyPrompt(session)).toMatch(/Escape picks a new boundary/)
    let step = clickAt(history, session, 10, 0)
    expect(step.refusal).toBeNull()
    expect(step.done).toBeFalsy()
    step = clickAt(history, step.session, 10, 10)
    expect(step.refusal).toBeNull()
    expect((byId(history, 'a').geometry as PdfLineGeometry).end).toEqual({ x: 50, y: 0 })
    expect((byId(history, 'b').geometry as PdfLineGeometry).end).toEqual({ x: 50, y: 10 })
    expect((byId(history, 'r').geometry as PdfShapeGeometry).box.widthMm).toBe(20)
    // Escape drops the boundary, then ends the tool.
    const back = markupModifyKey(step.session, 'escape', ctx(history))!
    expect(markupModifyPrompt(back.session)).toMatch(/boundary/)
    expect(markupModifyKey(back.session, 'escape', ctx(history))!.done).toBe(true)
  })

  it('refuses closed shapes, locked markups and arcs, naming what it takes', () => {
    const locked = { ...line('lk', { x: 0, y: 20 }, { x: 30, y: 20 }), locked: true }
    const history = markupHistory([testRectangle('r'), locked])
    const session = beginMarkupModify('trim', ctx(history)).session
    const rect = byId(history, 'r').geometry as PdfShapeGeometry
    const left = rect.box.center.x - rect.box.widthMm / 2
    expect(clickAt(history, session, left, rect.box.center.y).error).toBe(
      MARKUP_LINE_REFUSALS.trimKind,
    )
    expect(clickAt(history, session, 10, 20).error).toBe(LOCKED_MARKUP_MESSAGE)
    expect(clickAt(history, session, 200, 200).error).toBe(MARKUP_LINE_REFUSALS.trimKind)
  })

  it('extends a length measurement and its value follows', () => {
    const length = createMeasurementMarkup(
      TYPES,
      {
        kind: 'measure-length',
        pageId: 'page-1',
        author: 'Ann',
        geometry: { a: { x: 0, y: 0 }, b: { x: 20, y: 0 }, offsetMm: 5 },
      },
      () => 'len',
    )
    const history = historyOf([length], true)
    let session = markupModifyLineSwitches(beginMarkupModify('trim', ctx(history)).session, {
      single: true,
    })
    session = clickAt(
      history,
      session,
      40,
      3,
      drawingLine({ x: 40, y: -10 }, { x: 40, y: 10 }, { x: 40, y: 3 }),
    ).session
    expect(clickAt(history, session, 10, 0).refusal).toBeNull()
    const after = byId(history, 'len') as PdfMeasurementMarkup
    expect((after.geometry as PdfMeasureLengthGeometry).b).toEqual({ x: 40, y: 0 })
    expect(measureValue(history.document, after).quantities?.lengthMm).toBeCloseTo(40 * 48, 6)
  })
})

describe('Split on markups (SP)', () => {
  it('splits a line at a point: two lines, each keeping its own line end and the comments', () => {
    const source = line('a', { x: 0, y: 0 }, { x: 40, y: 0 })
    source.comments = [{ id: 'k', author: 'A', text: 'Hi', createdAt: T1 }]
    const history = markupHistory([source])
    let session = beginMarkupModify('split', ctx(history)).session
    session = clickAt(history, session, 10, 0).session
    const step = markupModifyKey(session, 'enter', ctx(history))!
    expect(pdfCommandRefusal(runPdfCommand(history, step.commit!.mutation))).toBeNull()
    expect(step.commit!.selectIds).toHaveLength(2)
    const [first, second] = history.document.records.markups
    expect(first.geometry).toMatchObject({
      start: { x: 0, y: 0 },
      end: { x: 10, y: 0 },
      lineEnds: ['none', 'none'],
    })
    expect(second.geometry).toMatchObject({
      start: { x: 10, y: 0 },
      end: { x: 40, y: 0 },
      lineEnds: ['none', 'open'],
    })
    // The copy rules: the new piece carries the comments under new ids.
    expect(first.comments.map((c) => c.id)).toEqual(['k'])
    expect(second.comments.map((c) => c.text)).toEqual(['Hi'])
    expect(second.comments[0].id).not.toBe('k')
  })

  it('cuts a piece out of a polylength: two measurements of the same type, each its own value', () => {
    const length = createMeasurementMarkup(
      TYPES,
      {
        kind: 'measure-polylength',
        pageId: 'page-1',
        author: 'Ann',
        geometry: {
          points: [
            { x: 0, y: 0 },
            { x: 40, y: 0 },
            { x: 40, y: 40 },
          ],
        },
      },
      () => 'pl',
    )
    const history = historyOf([length])
    let session = beginMarkupModify('split', ctx(history)).session
    session = clickAt(history, session, 10, 0).session
    expect(markupModifyView(session, ctx(history)).lines).toHaveLength(1)
    const step = clickAt(history, session, 40, 10)
    expect(step.refusal).toBeNull()
    const pieces = history.document.records.markups as PdfMeasurementMarkup[]
    expect(pieces).toHaveLength(2)
    expect(pieces.map((p) => (p.geometry as PdfMeasurePolylengthGeometry).points)).toEqual([
      [
        { x: 0, y: 0 },
        { x: 10, y: 0 },
      ],
      [
        { x: 40, y: 10 },
        { x: 40, y: 40 },
      ],
    ])
    expect(pieces[1].typeId).toBe(pieces[0].typeId)
    expect(pieces[1].layerId).toBe(pieces[0].layerId)
    expect(pieces.map((p) => measureValue(history.document, p).paper.lengthMm)).toEqual([10, 30])
  })

  it('refuses closed shapes and a second point on another markup', () => {
    const history = markupHistory([
      line('a', { x: 0, y: 0 }, { x: 40, y: 0 }),
      line('b', { x: 0, y: 20 }, { x: 40, y: 20 }),
      testMarkup(
        'polygon',
        {
          points: [
            { x: 100, y: 0 },
            { x: 140, y: 0 },
            { x: 140, y: 40 },
          ],
        },
        'pg',
      ),
    ])
    const session = beginMarkupModify('split', ctx(history)).session
    expect(clickAt(history, session, 120, 0).error).toBe(MARKUP_LINE_REFUSALS.splitKind)
    const first = clickAt(history, session, 10, 0).session
    expect(clickAt(history, first, 10, 20).error).toMatch(/same markup/)
  })
})

describe('Offset on markups (OF)', () => {
  it('copies a polyline at the distance on the cursor side (Copy on by default)', () => {
    const history = markupHistory([
      polyline('p', [
        { x: 0, y: 0 },
        { x: 40, y: 0 },
        { x: 40, y: 40 },
      ]),
    ])
    let session = beginMarkupModify('offset', ctx(history)).session
    session = markupModifyOffset(session, { distanceMm: 5 })
    const pick = pickAt(history, 10, 1) as PdfLinePick
    session = markupModifyPointer(
      session,
      { phase: 'move', point: { x: 10, y: 1 }, pick },
      ctx(history),
    ).session
    expect(markupModifyView(session, ctx(history)).markups).toHaveLength(1)
    const step = markupModifyPointer(
      session,
      { phase: 'click', point: { x: 10, y: 1 }, pick },
      ctx(history),
    )
    expect(pdfCommandRefusal(runPdfCommand(history, step.commit!.mutation))).toBeNull()
    expect(step.done).toBeFalsy()
    const [, copy] = history.document.records.markups
    expect((copy.geometry as PdfPointsGeometry).points).toEqual([
      { x: 0, y: 5 },
      { x: 35, y: 5 },
      { x: 35, y: 40 },
    ])
    expect(step.commit!.selectIds).toEqual([copy.id])
  })

  it('grows a rectangle as a rectangle and an area’s outer loop, its cutouts kept', () => {
    const area = createMeasurementMarkup(
      TYPES,
      {
        kind: 'measure-area',
        pageId: 'page-1',
        author: 'Ann',
        geometry: {
          loops: [
            [
              { x: 100, y: 100 },
              { x: 150, y: 100 },
              { x: 150, y: 150 },
              { x: 100, y: 150 },
            ],
            [
              { x: 110, y: 110 },
              { x: 120, y: 110 },
              { x: 120, y: 120 },
              { x: 110, y: 120 },
            ],
          ],
        },
      },
      () => 'area',
    )
    const history = historyOf([testRectangle('r'), area])
    const box = (byId(history, 'r').geometry as PdfShapeGeometry).box
    let session = beginMarkupModify('offset', ctx(history)).session
    session = markupModifyOffset(session, { distanceMm: 2, copy: false })
    const left = box.center.x - box.widthMm / 2
    const outside = { x: left - 1, y: box.center.y }
    const pick = pickAt(history, outside.x, outside.y) as PdfLinePick
    const step = markupModifyPointer(
      session,
      { phase: 'click', point: outside, pick },
      ctx(history),
    )
    expect(pdfCommandRefusal(runPdfCommand(history, step.commit!.mutation))).toBeNull()
    const grown = (byId(history, 'r').geometry as PdfShapeGeometry).box
    expect(grown.widthMm).toBeCloseTo(box.widthMm + 4, 6)
    expect(grown.heightMm).toBeCloseTo(box.heightMm + 4, 6)
    expect(grown.center.x).toBeCloseTo(box.center.x, 6)

    const cut = pickAt(history, 115, 109.5) as PdfLinePick
    let offset = beginMarkupModify('offset', ctx(history)).session
    offset = markupModifyOffset(offset, { distanceMm: 5, copy: false })
    expect(
      markupModifyPointer(
        offset,
        { phase: 'click', point: { x: 115, y: 109 }, pick: cut },
        ctx(history),
      ).error,
    ).toBe(MARKUP_LINE_REFUSALS.offsetCutout)
    const outer = pickAt(history, 120, 99.5) as PdfLinePick
    const grow = markupModifyPointer(
      offset,
      { phase: 'click', point: { x: 120, y: 99 }, pick: outer },
      ctx(history),
    )
    expect(pdfCommandRefusal(runPdfCommand(history, grow.commit!.mutation))).toBeNull()
    const geometry = byId(history, 'area').geometry as PdfMeasureRegionGeometry
    expect(geometry.loops[0][0]).toEqual({ x: 95, y: 95 })
    expect(geometry.loops.slice(1)).toEqual(area.geometry.loops.slice(1))
  })

  it('reads a distance typed in measurement units at the pick’s scale', () => {
    const history = historyOf([line('a', { x: 0, y: 0 }, { x: 40, y: 0 })], true)
    let session = beginMarkupModify('offset', ctx(history)).session
    // 4′-0″ at 1/4″ = 1′-0″: 1219.2 / 48 = 25.4 mm on paper.
    session = markupModifyOffset(session, { real: 1219.2 })
    const pick = pickAt(history, 10, 1) as PdfLinePick
    const step = markupModifyPointer(
      session,
      { phase: 'click', point: { x: 10, y: 1 }, pick },
      ctx(history),
    )
    expect(pdfCommandRefusal(runPdfCommand(history, step.commit!.mutation))).toBeNull()
    expect((history.document.records.markups[1].geometry as PdfLineGeometry).start.y).toBeCloseTo(
      25.4,
      6,
    )
    // The typed distance stays for the next placement.
    expect(step.session.tool === 'offset' && step.session.typedReal).toBe(1219.2)
  })
})

describe('Align on markups (AL)', () => {
  it('slides a parallel edge onto a drawing line, and turns a slanted one first', () => {
    const history = markupHistory([
      line('a', { x: 0, y: 10 }, { x: 40, y: 10 }),
      line('b', { x: 0, y: 30 }, { x: 40, y: 50 }),
    ])
    const axis = drawingLine({ x: -10, y: 0 }, { x: 100, y: 0 }, { x: 60, y: 0 })
    let session = beginMarkupModify('align', ctx(history)).session
    session = clickAt(history, session, 60, 0, axis).session
    expect(clickAt(history, session, 20, 10).refusal).toBeNull()
    expect(byId(history, 'a').geometry).toMatchObject({
      start: { x: 0, y: 0 },
      end: { x: 40, y: 0 },
    })

    session = beginMarkupModify('align', ctx(history)).session
    session = clickAt(history, session, 60, 0, axis).session
    expect(clickAt(history, session, 20, 40).refusal).toBeNull()
    const turned = byId(history, 'b').geometry as PdfLineGeometry
    expect(turned.start.y).toBeCloseTo(0, 6)
    expect(turned.end.y).toBeCloseTo(0, 6)
  })

  it('moves a free end along its segment onto the reference', () => {
    const history = markupHistory([
      line('a', { x: 0, y: 0 }, { x: 30, y: 0 }),
      line('ref', { x: 50, y: -20 }, { x: 50, y: 20 }),
    ])
    let session = beginMarkupModify('align', ctx(history)).session
    session = clickAt(history, session, 50, 10).session
    expect(clickAt(history, session, 29.5, 0.5).refusal).toBeNull()
    expect(byId(history, 'a').geometry).toMatchObject({
      start: { x: 0, y: 0 },
      end: { x: 50, y: 0 },
    })
  })

  it('refuses the reference itself, locked markups and markups already aligned', () => {
    const history = markupHistory([
      line('a', { x: 0, y: 0 }, { x: 30, y: 0 }),
      { ...line('lk', { x: 0, y: 10 }, { x: 30, y: 10 }), locked: true },
    ])
    let session = beginMarkupModify('align', ctx(history)).session
    session = clickAt(history, session, 10, 0).session
    expect(clickAt(history, session, 20, 0).error).toBe(MARKUP_LINE_REFUSALS.alignSame)
    expect(clickAt(history, session, 15, 10).error).toBe(LOCKED_MARKUP_MESSAGE)
    const axis = drawingLine({ x: -10, y: 0 }, { x: 100, y: 0 }, { x: 60, y: 0 })
    session = clickAt(
      history,
      beginMarkupModify('align', ctx(history)).session,
      60,
      0,
      axis,
    ).session
    expect(clickAt(history, session, 15, 0).error).toBe(MARKUP_LINE_REFUSALS.aligned)
  })
})

describe('line tools without a selection', () => {
  it('start without a selection step and keep Copy for markups only', () => {
    const history = markupHistory([testLine('a')])
    for (const tool of ['trim', 'split', 'offset', 'align'] as const) {
      const step = beginMarkupModify(tool, ctx(history))
      expect(step.error).toBeUndefined()
      expect(markupModifySnapPlan(step.session)).toEqual({ kind: 'line' })
    }
  })
})

/** A hover with the pick at `x, y` (the dry run of a second pick). */
function hoverAt(history: PdfHistory, session: MarkupModifySession, x: number, y: number) {
  const pick = pickAt(history, x, y)
  return markupModifyPointer(
    session,
    { phase: 'move', point: pick?.point ?? { x, y }, ...(pick ? { pick } : {}) },
    ctx(history),
  ).session
}

describe('Tab among overlapping line picks', () => {
  const history = markupHistory([
    line('a', { x: 0, y: 0 }, { x: 40, y: 0 }),
    line('b', { x: 0, y: 0.5 }, { x: 40, y: 0.5 }),
  ])
  const query = (x: number, y: number) => ({
    document: history.document,
    pageId: 'page-1',
    point: { x, y },
    radiusMm: 2,
  })
  const axis = drawingLine({ x: -10, y: 1 }, { x: 100, y: 1 }, { x: 20, y: 1 })

  it('lists every segment under the cursor nearest first, a nearer drawing line among them', () => {
    expect(pdfLinePicksAt(query(20, 0.4), null).map(pdfLinePickKey)).toEqual([
      'markup:b:b:v0',
      'markup:a:a:v0',
    ])
    expect(pdfLinePicksAt(query(20, 0.9), axis).map((pick) => pick.kind)).toEqual([
      'fixed',
      'markup',
      'markup',
    ])
  })

  it('steps with Tab and Shift+Tab, holds the choice near the cursor and drops it further away', () => {
    const cycle = createPdfLinePickCycle()
    const keyAt = (x: number, y: number, step = 0) => {
      const { pick } = cycle.pick(query(x, y), null, 0.25, step)
      return pick && pdfLinePickKey(pick)
    }
    expect(keyAt(20, 0.4)).toBe('markup:b:b:v0')
    expect(keyAt(20, 0.4, 1)).toBe('markup:a:a:v0')
    // Within the stability radius the choice holds, its point following the cursor.
    const held = cycle.pick(query(20.5, 0.4), null, 0.25).pick as PdfLinePick
    expect(pdfLinePickKey(held)).toBe('markup:a:a:v0')
    expect(held.point).toEqual({ x: 20.5, y: 0 })
    expect(keyAt(20, 0.4, -1)).toBe('markup:b:b:v0')
    expect(keyAt(20, 0.4, -1)).toBe('markup:a:a:v0')
    // Far away, or after a reset, the nearest again.
    expect(keyAt(30, 0.4)).toBe('markup:b:b:v0')
    expect(keyAt(30, 0.4, 1)).toBe('markup:a:a:v0')
    cycle.reset()
    expect(keyAt(30, 0.4)).toBe('markup:b:b:v0')
  })
})

describe('Tab through the line plan of the snap', () => {
  it('reaches a page edge under a markup line, and a click takes it', () => {
    const history = markupHistory([line('a', { x: 209.6, y: 50 }, { x: 209.6, y: 150 })])
    const snap = createPdfPointSnap()
    const cycle = createPdfLinePickCycle()
    const at = (step: number) =>
      snapMarkupModifyPointer(
        { kind: 'line' },
        snap,
        {
          document: history.document,
          pageId: 'page-1',
          point: { x: 209.6, y: 100 },
          mmPerPixel: 0.1,
          cycle: step,
        },
        [],
        cycle,
      ).pointer.pick
    expect(at(0)).toMatchObject({ kind: 'markup', markupId: 'a' })
    expect(at(1)).toMatchObject({ kind: 'fixed', label: 'Page edge', start: { x: 210, y: 0 } })
    expect(at(0)).toMatchObject({ kind: 'fixed' })
    expect(at(1)).toMatchObject({ kind: 'markup' })
  })
})

describe('the dry run of Trim/Extend and Align', () => {
  it('Trim/Extend: the hovered second pick shows dashed lines to their corner, nothing changed', () => {
    const history = markupHistory([
      line('a', { x: 0, y: 0 }, { x: 30, y: 0 }),
      line('b', { x: 40, y: 10 }, { x: 40, y: 50 }),
    ])
    let session = beginMarkupModify('trim', ctx(history)).session
    session = clickAt(history, session, 10, 0).session
    expect(markupModifyView(session, ctx(history)).result).toEqual([])
    session = hoverAt(history, session, 40, 30)
    const view = markupModifyView(session, ctx(history))
    expect(view.error).toBe('')
    // Drawn dashed (ARX), not as markups: every changed line reaches the corner.
    expect(view.markups).toEqual([])
    const ends = view.result.flatMap((points) => [points[0], points[points.length - 1]])
    expect(ends.filter((p) => Math.hypot(p.x - 40, p.y) < 1e-6).length).toBeGreaterThanOrEqual(2)
    expect((byId(history, 'a').geometry as PdfLineGeometry).end).toEqual({ x: 30, y: 0 })
    // The click commits what the preview showed.
    expect(clickAt(history, session, 40, 30).refusal).toBeNull()
    expect((byId(history, 'a').geometry as PdfLineGeometry).end).toEqual({ x: 40, y: 0 })
  })

  it('Align: the moved markup on the reference; a refused pick shows its reason instead', () => {
    const history = markupHistory([
      line('a', { x: 0, y: 10 }, { x: 40, y: 10 }),
      line('ref', { x: 0, y: 0 }, { x: 40, y: 0 }),
      { ...line('lk', { x: 0, y: 20 }, { x: 40, y: 20 }), locked: true },
    ])
    let session = beginMarkupModify('align', ctx(history)).session
    session = clickAt(history, session, 20, 0).session
    let view = markupModifyView(hoverAt(history, session, 20, 10), ctx(history))
    expect(view.markups).toEqual([])
    expect(view.result.length).toBeGreaterThan(0)
    // The line on the reference (its open arrowhead's outline beside it).
    expect(view.result).toContainEqual([
      { x: 0, y: 0 },
      { x: 40, y: 0 },
    ])
    view = markupModifyView(hoverAt(history, session, 20, 20), ctx(history))
    expect(view).toMatchObject({ markups: [], result: [], error: LOCKED_MARKUP_MESSAGE })
  })
})

describe('the fixed reference a dashed line extends (pdf-transform-glyphs.md, TG-6)', () => {
  const lines = () =>
    markupHistory([
      line('a', { x: 0, y: 0 }, { x: 30, y: 0 }),
      line('b', { x: 40, y: 10 }, { x: 40, y: 50 }),
    ])
  const ON_A = [
    { x: 0, y: 0 },
    { x: 30, y: 0 },
  ]

  it('Align: the first pick, once made', () => {
    const history = lines()
    let session = beginMarkupModify('align', ctx(history)).session
    expect(markupModifyView(session, ctx(history)).reference).toBeNull()
    session = clickAt(history, session, 10, 0).session
    expect(markupModifyView(session, ctx(history)).reference).toEqual(ON_A)
  })

  it('Trim: Single and Multi have it; Corner’s first pick has none, as in the builder', () => {
    const history = lines()
    let session = beginMarkupModify('trim', ctx(history)).session
    session = clickAt(history, session, 10, 0).session
    expect(markupModifyView(session, ctx(history)).reference).toBeNull()
    // Its solid line stays.
    expect(markupModifyView(session, ctx(history)).lines).toHaveLength(1)
    for (const change of [{ single: true }, { single: true, multiple: true }]) {
      session = markupModifyLineSwitches(beginMarkupModify('trim', ctx(history)).session, change)
      session = clickAt(history, session, 10, 0).session
      expect(markupModifyView(session, ctx(history)).reference).toEqual(ON_A)
    }
  })

  it('the dashed result still shows beside it', () => {
    const history = lines()
    let session = beginMarkupModify('align', ctx(history)).session
    session = clickAt(history, session, 10, 0).session
    const view = markupModifyView(hoverAt(history, session, 40, 30), ctx(history))
    expect(view.reference).toEqual(ON_A)
    expect(view.result.length).toBeGreaterThan(0)
  })

  it('a drawing line counts; a curved reference has none', () => {
    const history = lines()
    const axis = drawingLine({ x: -10, y: 5 }, { x: 100, y: 5 }, { x: 60, y: 5 })
    let session = beginMarkupModify('align', ctx(history)).session
    session = clickAt(history, session, 60, 5, axis).session
    expect(markupModifyView(session, ctx(history)).reference).toEqual([
      { x: -10, y: 5 },
      { x: 100, y: 5 },
    ])
    const curved: PdfLinePick = {
      kind: 'markup',
      pageId: 'page-1',
      markupId: 'arc',
      chainId: 'chain',
      startVertexId: 'v',
      start: { x: 0, y: 0 },
      end: { x: 30, y: 0 },
      curve: { kind: 'arc', bulge: 0.5 },
      point: { x: 15, y: 7 },
    }
    const align = beginMarkupModify('align', ctx(history)).session
    if (align.tool !== 'align') throw new Error('not Align')
    const view = markupModifyView(
      { ...align, machine: { ...align.machine, first: curved } },
      ctx(history),
    )
    expect(view.reference).toBeNull()
    expect(view.lines).toHaveLength(1)
  })
})

describe('locked markups in the line tools', () => {
  const locked = (id: string, start: { x: number; y: number }, end: { x: number; y: number }) => ({
    ...line(id, start, end),
    locked: true,
  })

  it('a locked markup is a Trim/Extend boundary and an Align reference, never the edited one', () => {
    const history = markupHistory([
      line('a', { x: 0, y: 0 }, { x: 30, y: 0 }),
      locked('lk', { x: 40, y: -20 }, { x: 40, y: 20 }),
    ])
    // Corner: the locked second pick holds as a fixed boundary.
    let session = beginMarkupModify('trim', ctx(history)).session
    session = clickAt(history, session, 10, 0).session
    expect(clickAt(history, session, 40, 10).refusal).toBeNull()
    expect((byId(history, 'a').geometry as PdfLineGeometry).end).toEqual({ x: 40, y: 0 })
    expect(byId(history, 'lk').geometry).toMatchObject({ start: { x: 40, y: -20 } })
    // Single: the locked boundary, then the line; the locked one refused as the edited pick.
    session = markupModifyLineSwitches(beginMarkupModify('trim', ctx(history)).session, {
      single: true,
    })
    session = clickAt(history, session, 40, 10).session
    expect(clickAt(history, session, 20, 0).refusal).toBeNull()
    expect(clickAt(history, session, 40, -10).error).toBe(LOCKED_MARKUP_MESSAGE)
    session = markupModifyLineSwitches(beginMarkupModify('trim', ctx(history)).session, {
      single: true,
    })
    session = clickAt(history, session, 20, 0).session
    expect(clickAt(history, session, 40, 10).error).toBe(LOCKED_MARKUP_MESSAGE)
    // Align: the locked reference, the line turned onto it.
    session = beginMarkupModify('align', ctx(history)).session
    session = clickAt(history, session, 40, 10).session
    expect(clickAt(history, session, 20, 0).refusal).toBeNull()
    const turned = byId(history, 'a').geometry as PdfLineGeometry
    expect(turned.start.x).toBeCloseTo(40, 6)
    expect(turned.end.x).toBeCloseTo(40, 6)
  })

  it('Split refuses a locked markup; Offset copies it but does not move it', () => {
    const history = markupHistory([locked('lk', { x: 0, y: 0 }, { x: 40, y: 0 })])
    const split = beginMarkupModify('split', ctx(history)).session
    expect(clickAt(history, split, 20, 0).error).toBe(LOCKED_MARKUP_MESSAGE)
    let offset = beginMarkupModify('offset', ctx(history)).session
    offset = markupModifyOffset(offset, { copy: false })
    expect(clickAt(history, offset, 20, -1).error).toBe(LOCKED_MARKUP_MESSAGE)
    offset = markupModifyOffset(offset, { copy: true })
    expect(clickAt(history, offset, 20, -1).refusal).toBeNull()
    expect(history.document.records.markups).toHaveLength(2)
  })
})
