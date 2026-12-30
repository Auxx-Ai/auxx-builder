import { describe, expect, it } from 'vitest'
import { zoneLabelOf } from '../model/zone'
import { PdfHistory, runPdfCommand } from '../commands/history'
import { LOCKED_MARKUP_MESSAGE } from '../commands/markups'
import { markupHistory, T1, testMarkup, testZone } from '../commands/test-fixtures'
import { pdfCommandRefusal } from '../inspector/run-command'
import { measurementScale } from '../measure/scale'
import { createCalibration, createMeasurementMarkup, defaultMeasureFormat } from '../model/factory'
import type { PdfMarkup, PdfMarkupBox, PdfMeasurementMarkup, PdfZoneMarkup } from '../model/markup'
import type { PdfMeasureAreaGeometry, PdfMeasureVertex } from '../model/measurement'
import { knifeCut, knifeEdit, PDF_KNIFE_TEXTS } from './area-cut'
import {
  beginMarkupModify,
  markupModifyKey,
  markupModifyPointer,
  markupModifyPrompt,
  markupModifyView,
  type MarkupModifySession,
} from './modify-session'
import type { MarkupModifyContext } from './modify-target'

let n = 0
const options = { now: T1, newId: () => `new-${++n}` }
const TYPES = markupHistory([]).document

type XY = [number, number]
const loop = (...points: XY[]): PdfMeasureVertex[] => points.map(([x, y]) => ({ x, y }))
const rect = (x0: number, y0: number, x1: number, y1: number) =>
  loop([x0, y0], [x1, y0], [x1, y1], [x0, y1])

const measurement = (
  kind: 'measure-area' | 'measure-perimeter',
  geometry: PdfMeasureAreaGeometry,
  id: string,
) => createMeasurementMarkup(TYPES, { kind, pageId: 'page-1', author: 'Ann', geometry }, () => id)

function historyOf(markups: PdfMarkup[], configure?: (document: PdfHistory['document']) => void) {
  const document = structuredClone(markupHistory([]).document)
  document.records.markups = markups
  document.records.fields = [
    {
      id: 'bays',
      name: 'Bays',
      kind: 'choice',
      order: 0,
      choices: [{ id: 'bay-1', name: 'Bay 1' }],
    },
    {
      id: 'walls',
      name: 'Edge type',
      kind: 'choice',
      order: 1,
      appliesTo: 'edges',
      several: 'tags',
    },
  ]
  configure?.(document)
  return new PdfHistory(document)
}
const byId = (history: PdfHistory, id: string) =>
  history.document.records.markups.find((markup) => markup.id === id) as PdfMarkup
const cut = (...points: XY[]) => points.map(([x, y]) => ({ x, y }))

/** Cuts the page with `points` and commits the edit; the selected ids. */
function applyCut(history: PdfHistory, points: XY[], targetIds: string[] = []): string[] {
  const result = knifeCut({
    document: history.document,
    pageId: 'page-1',
    cut: cut(...points),
    targetIds,
  })
  const edit = knifeEdit(history.document, result, options)
  if (!edit) throw new Error('nothing cut')
  expect(pdfCommandRefusal(runPdfCommand(history, edit.mutation))).toBeNull()
  return edit.selectIds
}

const area = (markup: PdfMarkup) => {
  const loops = (markup.geometry as PdfMeasureAreaGeometry).loops
  const signed = (vertices: PdfMeasureVertex[]) =>
    vertices.reduce((sum, v, i) => {
      const w = vertices[(i + 1) % vertices.length]
      return sum + v.x * w.y - w.x * v.y
    }, 0) / 2
  // Even-odd over loops nested one deep: the outer outlines minus the holes.
  const areas = loops.map((vertices) => Math.abs(signed(vertices)))
  const [outer, ...holes] = areas
  return outer - holes.reduce((sum, a) => sum + a, 0)
}

describe('the Knife on PDF areas, zones, perimeters and polygons (KN-1)', () => {
  it('cuts an Area through one hole and past another: the largest piece keeps the id, tags follow', () => {
    const outer = rect(0, 0, 100, 50)
    // The bottom edge is tagged; the cut crosses it.
    outer[0] = { ...outer[0], fields: { walls: ['Footing'] } }
    const kept = measurement(
      'measure-area',
      {
        loops: [outer, rect(10, 10, 20, 20), rect(55, 20, 65, 30)],
      },
      'area',
    )
    const history = historyOf([kept])
    const ids = applyCut(history, [
      [60, -10],
      [60, 60],
    ])
    expect(ids[0]).toBe('area')
    expect(ids).toHaveLength(2)
    const left = byId(history, 'area')
    const right = byId(history, ids[1])
    expect(area(left)).toBeCloseTo(60 * 50 - 100 - 50)
    expect(area(right)).toBeCloseTo(40 * 50 - 50)
    const leftGeometry = left.geometry as PdfMeasureAreaGeometry
    // The uncrossed hole stays; the crossed one is now part of each outline.
    expect(leftGeometry.loops).toHaveLength(2)
    // The bottom edge's tags on both of its parts; no cut edge has any.
    const tagged = (markup: PdfMarkup) =>
      (markup.geometry as PdfMeasureAreaGeometry).loops[0].filter((v) => v.fields).length
    expect(tagged(left)).toBe(1)
    expect(tagged(right)).toBe(1)
    // The copy is the original's: condition, layer, author.
    expect((right as PdfMeasurementMarkup).typeId).toBe((kept as PdfMeasurementMarkup).typeId)
    expect(right.layerId).toBe(kept.layerId)
    expect(right.locked).toBe(false)
  })

  it('keeps a hole the cut misses with the piece that holds it', () => {
    const history = historyOf([
      measurement('measure-area', { loops: [rect(0, 0, 100, 50), rect(70, 10, 80, 20)] }, 'area'),
    ])
    const ids = applyCut(history, [
      [40, -5],
      [40, 55],
    ])
    const right = byId(history, ids[0])
    expect(ids[0]).toBe('area')
    expect((right.geometry as PdfMeasureAreaGeometry).loops).toHaveLength(2)
    expect((byId(history, ids[1]).geometry as PdfMeasureAreaGeometry).loops).toHaveLength(1)
  })

  it('cuts with an L-shaped polyline into the pieces it separates, in one undo step', () => {
    const history = historyOf([
      measurement('measure-perimeter', { loops: [rect(0, 0, 100, 100)] }, 'perimeter'),
    ])
    const ids = applyCut(history, [
      [30, -10],
      [30, 30],
      [110, 30],
    ])
    expect(ids).toHaveLength(2)
    expect(area(byId(history, 'perimeter'))).toBeCloseTo(10000 - 70 * 30)
    expect(area(byId(history, ids[1]))).toBeCloseTo(70 * 30)
    expect(history.document.records.markups.map((m) => m.kind)).toEqual([
      'measure-perimeter',
      'measure-perimeter',
    ])
    history.undo()
    expect(history.document.records.markups).toHaveLength(1)
    expect(area(byId(history, 'perimeter'))).toBeCloseTo(10000)
  })

  it('names a zone’s piece with the next free name (Bay 1 and Bay 2)', () => {
    const zone = testZone({
      id: 'zone',
      setId: 'bays',
      name: 'Bay 1',
      outline: rect(0, 0, 100, 40),
    })
    const history = historyOf([zone])
    const ids = applyCut(history, [
      [60, -5],
      [60, 45],
    ])
    expect(zoneLabelOf(byId(history, 'zone') as PdfZoneMarkup)).toBe('Bay 1')
    expect(zoneLabelOf(byId(history, ids[1]) as PdfZoneMarkup)).toBe('Bay 2')
  })

  it('cuts a polygon, arcs kept as bulges', () => {
    const polygon = testMarkup(
      'polygon',
      {
        points: [
          { x: 0, y: 0 },
          { x: 40, y: 0, bulge: 0.5 },
          { x: 40, y: 20 },
          { x: 0, y: 20 },
        ],
      },
      'polygon',
    )
    const history = historyOf([polygon])
    const ids = applyCut(history, [
      [10, -5],
      [10, 30],
    ])
    expect(ids).toHaveLength(2)
    const big = byId(history, 'polygon')
    expect(big.kind).toBe('polygon')
    const points = (big.geometry as { points: PdfMeasureVertex[] }).points
    expect(points.some((point) => point.bulge === 0.5)).toBe(true)
  })

  const rectangle = (box: Partial<PdfMarkupBox> = {}, cloudy = false) =>
    testMarkup(
      'rectangle',
      {
        box: { center: { x: 50, y: 25 }, widthMm: 100, heightMm: 50, rotationDeg: 0, ...box },
        cloudy,
        arcLengthMm: 5,
      },
      'rect',
    )
  const boxOf = (markup: PdfMarkup) => (markup.geometry as { box: PdfMarkupBox }).box

  it('cuts a rectangle square to its sides into two rectangles', () => {
    const history = historyOf([rectangle()])
    const ids = applyCut(history, [
      [70, -5],
      [70, 55],
    ])
    expect(ids).toHaveLength(2)
    const [big, small] = ids.map((id) => byId(history, id))
    expect(big.id).toBe('rect')
    expect([big.kind, small.kind]).toEqual(['rectangle', 'rectangle'])
    expect(boxOf(big)).toMatchObject({ widthMm: 70, heightMm: 50, rotationDeg: 0 })
    expect(boxOf(big).center.x).toBeCloseTo(35)
    expect(boxOf(small)).toMatchObject({ widthMm: 30, heightMm: 50 })
    expect(boxOf(small).center.x).toBeCloseTo(85)
    expect(small.subject).toBe(big.subject)
  })

  it('keeps a turned rectangle’s rotation when the cut is square to it', () => {
    const history = historyOf([rectangle({ center: { x: 0, y: 0 }, rotationDeg: 90 })])
    // Turned 90°: its width runs along the page's y; a cut along the page's x halves it.
    const ids = applyCut(history, [
      [-40, 10],
      [40, 10],
    ])
    const pieces = ids.map((id) => byId(history, id))
    expect(pieces.map((piece) => piece.kind)).toEqual(['rectangle', 'rectangle'])
    expect(boxOf(pieces[0])).toMatchObject({ heightMm: 50, rotationDeg: 90 })
    expect(boxOf(pieces[0]).widthMm).toBeCloseTo(60)
    expect(boxOf(pieces[1]).widthMm).toBeCloseTo(40)
  })

  it('makes polygons of a rectangle cut at an angle, and a cloud of a cloudy one', () => {
    const history = historyOf([rectangle()])
    const ids = applyCut(history, [
      [40, -5],
      [60, 55],
    ])
    const pieces = ids.map((id) => byId(history, id))
    expect(pieces.map((piece) => piece.kind)).toEqual(['polygon', 'polygon'])
    expect(pieces.map((piece) => piece.subject)).toEqual(['Polygon', 'Polygon'])
    expect((pieces[0].geometry as { points: PdfMeasureVertex[] }).points).toHaveLength(4)

    const cloudy = historyOf([rectangle({}, true)])
    const cloudIds = applyCut(cloudy, [
      [40, -5],
      [60, 55],
    ])
    const clouds = cloudIds.map((id) => byId(cloudy, id))
    expect(clouds.map((piece) => piece.kind)).toEqual(['cloud', 'cloud'])
    expect(clouds[0].geometry).toMatchObject({ arcLengthMm: 5 })
  })

  it('keeps the square piece of an L-shaped cut a rectangle and makes the rest a polygon', () => {
    const history = historyOf([rectangle()])
    const ids = applyCut(history, [
      [70, -5],
      [70, 30],
      [105, 30],
    ])
    const pieces = ids.map((id) => byId(history, id))
    expect(pieces.map((piece) => piece.kind)).toEqual(['polygon', 'rectangle'])
    expect(boxOf(pieces[1])).toMatchObject({ widthMm: 30, heightMm: 30 })
  })

  it('cuts a cloud into clouds with its scallop length', () => {
    const cloud = testMarkup(
      'cloud',
      { points: rect(0, 0, 40, 40).map(({ x, y }) => ({ x, y })), arcLengthMm: 5 },
      'cloud',
    )
    const history = historyOf([cloud])
    const ids = applyCut(history, [
      [10, -5],
      [30, 45],
    ])
    const pieces = ids.map((id) => byId(history, id))
    expect(pieces.map((piece) => piece.kind)).toEqual(['cloud', 'cloud'])
    expect(pieces[0].id).toBe('cloud')
    for (const piece of pieces) {
      expect(piece.geometry).toMatchObject({ arcLengthMm: 5 })
      expect((piece.geometry as { points: PdfMeasureVertex[] }).points).toHaveLength(4)
    }
  })

  const ellipse = (box: Partial<PdfMarkupBox> = {}, cloudy = false) =>
    testMarkup(
      'ellipse',
      {
        box: { center: { x: 0, y: 0 }, widthMm: 40, heightMm: 40, rotationDeg: 0, ...box },
        cloudy,
        arcLengthMm: 5,
      },
      'ellipse',
    )

  it('cuts a circle into polygons with exact arcs', () => {
    const history = historyOf([ellipse()])
    const ids = applyCut(history, [
      [5, -30],
      [5, 30],
    ])
    const pieces = ids.map((id) => byId(history, id))
    expect(pieces.map((piece) => piece.kind)).toEqual(['polygon', 'polygon'])
    expect(pieces[0].id).toBe('ellipse')
    expect(pieces.map((piece) => piece.subject)).toEqual(['Polygon', 'Polygon'])
    // Every point of the pieces lies on the circle or on the cut.
    for (const piece of pieces) {
      const points = (piece.geometry as { points: PdfMeasureVertex[] }).points
      expect(points.some((point) => point.bulge)).toBe(true)
      for (const { x, y } of points)
        expect(Math.abs(x - 5) < 1e-6 || Math.abs(Math.hypot(x, y) - 20) < 1e-6).toBe(true)
    }
  })

  it('cuts an ellipse into polygons, and a cloudy one into clouds', () => {
    const history = historyOf([ellipse({ widthMm: 60, heightMm: 30, rotationDeg: 30 })])
    expect(
      applyCut(history, [
        [-40, 5],
        [40, 5],
      ]).map((id) => byId(history, id).kind),
    ).toEqual(['polygon', 'polygon'])

    const cloudy = historyOf([ellipse({}, true)])
    const clouds = applyCut(cloudy, [
      [5, -30],
      [5, 30],
    ]).map((id) => byId(cloudy, id))
    expect(clouds.map((piece) => piece.kind)).toEqual(['cloud', 'cloud'])
    expect(clouds[0].geometry).toMatchObject({ arcLengthMm: 5 })
  })

  it('refuses a locked markup and skips what the cut does not reach', () => {
    const locked = {
      ...measurement('measure-area', { loops: [rect(50, 0, 90, 40)] }, 'locked'),
      locked: true,
    }
    const far = measurement('measure-area', { loops: [rect(150, 150, 160, 160)] }, 'far')
    const history = historyOf([locked, far])
    const result = knifeCut({
      document: history.document,
      pageId: 'page-1',
      cut: cut([70, -5], [70, 45]),
    })
    expect(result.items.map((item) => [item.markup.id, item.ok ? '' : item.message])).toEqual([
      ['locked', LOCKED_MARKUP_MESSAGE],
    ])
    expect(knifeEdit(history.document, result, options)).toBeNull()
  })

  it('refuses a cut that ends inside the area', () => {
    const history = historyOf([measurement('measure-area', { loops: [rect(0, 0, 100, 50)] }, 'a')])
    const result = knifeCut({
      document: history.document,
      pageId: 'page-1',
      cut: cut([50, -5], [50, 25]),
    })
    expect(result.items).toHaveLength(1)
    expect(result.items[0].ok ? '' : result.items[0].message).toBe(
      PDF_KNIFE_TEXTS.refusals['open-end'],
    )
  })

  it('gives a piece in another scale the original’s scale as its own', () => {
    const format = defaultMeasureFormat('imperial')
    const history = historyOf(
      [measurement('measure-area', { loops: [rect(0, 0, 100, 50)] }, 'area')],
      (document) => {
        document.records.calibrations = [
          createCalibration(
            {
              pageId: 'page-1',
              ratio: 48,
              source: { kind: 'preset', presetId: 'arch-48' },
              format,
            },
            () => 'page',
          ),
          createCalibration(
            {
              pageId: 'page-1',
              ratio: 96,
              source: { kind: 'preset', presetId: 'arch-96' },
              format,
              region: {
                name: 'Region 1',
                outline: cut([-10, -10], [30, -10], [30, 60], [-10, 60]),
              },
            },
            () => 'region',
          ),
        ]
      },
    )
    const before = measurementScale(history.document, byId(history, 'area') as PdfMeasurementMarkup)
    expect(before?.ratio).toBe(96)
    const ids = applyCut(history, [
      [40, -5],
      [40, 55],
    ])
    for (const id of ids) {
      const piece = byId(history, id) as PdfMeasurementMarkup
      expect(measurementScale(history.document, piece)?.ratio, id).toBe(96)
    }
  })
})

describe('the Knife session (KN-1)', () => {
  const ctx = (history: PdfHistory, ids: string[] = []): MarkupModifyContext => ({
    document: history.document,
    ids,
    commandOptions: options,
  })
  const click = (
    session: MarkupModifySession,
    history: PdfHistory,
    [x, y]: XY,
    phase: 'move' | 'click' = 'click',
  ) => markupModifyPointer(session, { phase, point: { x, y }, pageId: 'page-1' }, ctx(history))

  it('draws a cut by clicks, previews the pieces, applies on Enter and steps back on Escape', () => {
    const history = historyOf([measurement('measure-area', { loops: [rect(0, 0, 100, 50)] }, 'a')])
    let session = beginMarkupModify('knife', ctx(history)).session
    expect(session.tool).toBe('knife')
    expect(markupModifyPrompt(session)).toBe(PDF_KNIFE_TEXTS.prompt)
    session = click(session, history, [40, -5]).session
    // The live point previews the cut.
    const moved = click(session, history, [40, 55], 'move')
    expect(markupModifyView(moved.session, ctx(history)).outlines).toHaveLength(2)
    expect(markupModifyPrompt(moved.session)).toMatch(/^Cuts 1 markup into 2 pieces\./)
    // An end inside the area refuses, with its mark.
    const inside = click(session, history, [40, 25], 'move')
    expect(inside.error).toBe(PDF_KNIFE_TEXTS.refusals['open-end'])
    expect(markupModifyView(inside.session, ctx(history)).refusals.length).toBeGreaterThan(0)
    session = click(session, history, [40, 55]).session
    session = click(session, history, [90, 55]).session
    // Escape drops the last point.
    session = markupModifyKey(session, 'escape', ctx(history))!.session
    expect(session.tool === 'knife' && session.chain.vertices).toHaveLength(2)
    const step = markupModifyKey(session, 'enter', ctx(history))!
    expect(step.commit?.selectIds).toHaveLength(2)
    expect(step.done).toBeUndefined()
    runPdfCommand(history, step.commit!.mutation)
    expect(history.document.records.markups).toHaveLength(2)
    // The tool stays; Escape with no cut ends it.
    expect(markupModifyKey(step.session, 'escape', ctx(history))?.done).toBe(true)
  })

  it('drops the cut point by point, then ends; Enter without a cut ends', () => {
    const history = historyOf([])
    let session = beginMarkupModify('knife', ctx(history)).session
    session = click(session, history, [0, 0]).session
    session = markupModifyKey(session, 'escape', ctx(history))!.session
    expect(session.tool === 'knife' && session.chain.vertices).toHaveLength(0)
    expect(markupModifyKey(session, 'escape', ctx(history))?.done).toBe(true)
    expect(markupModifyKey(session, 'enter', ctx(history))?.done).toBe(true)
  })

  it('cuts only the markups selected before the tool', () => {
    const history = historyOf([
      measurement('measure-area', { loops: [rect(0, 0, 100, 20)] }, 'a'),
      measurement('measure-area', { loops: [rect(0, 30, 100, 50)] }, 'b'),
    ])
    let session = beginMarkupModify('knife', ctx(history, ['b'])).session
    session = click(session, history, [50, -5]).session
    session = click(session, history, [50, 55]).session
    const step = markupModifyKey(session, 'enter', ctx(history, ['b']))!
    expect(step.commit?.selectIds[0]).toBe('b')
    expect(step.commit?.selectIds).toHaveLength(2)
  })

  it('starts Split in its remembered mode', () => {
    const history = historyOf([])
    expect(beginMarkupModify('split', ctx(history)).session.tool).toBe('split')
    expect(beginMarkupModify('split', ctx(history), { splitMode: 'knife' }).session.tool).toBe(
      'knife',
    )
  })
})
