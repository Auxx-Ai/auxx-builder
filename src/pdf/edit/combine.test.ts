import { describe, expect, it } from 'vitest'
import { markupHistory, T1, testMarkup, testZone } from '../commands/test-fixtures'
import { createMeasurementMarkup } from '../model/factory'
import type { PdfMarkup, PdfMarkupBox } from '../model/markup'
import type { PdfMeasureAreaGeometry, PdfMeasureVertex } from '../model/measurement'
import { regionFilledArea } from '../model/region'
import {
  COMBINE_MESSAGES,
  combineCandidates,
  combineKeeper,
  combinePieces,
  combineRegions,
  type PdfCombineOperation,
  type PdfCombineRegions,
} from './combine'
import { markupRegionLoops, type PdfRegionMarkup } from './region-markups'

let n = 0
const options = { now: T1, newId: () => `new-${++n}` }
const DOCUMENT = markupHistory([]).document

type XY = [number, number]
const loop = (...points: XY[]): PdfMeasureVertex[] => points.map(([x, y]) => ({ x, y }))
const rect = (x0: number, y0: number, x1: number, y1: number) =>
  loop([x0, y0], [x1, y0], [x1, y1], [x0, y1])

const area = (loops: PdfMeasureVertex[][], id: string) =>
  createMeasurementMarkup(
    DOCUMENT,
    {
      kind: 'measure-area',
      pageId: 'page-1',
      author: 'Ann',
      geometry: { loops },
    },
    () => id,
  ) as PdfRegionMarkup
const perimeter = (loops: PdfMeasureVertex[][], id: string) =>
  createMeasurementMarkup(
    DOCUMENT,
    { kind: 'measure-perimeter', pageId: 'page-1', author: 'Ann', geometry: { loops } },
    () => id,
  ) as PdfRegionMarkup
const rectangle = (x0: number, y0: number, x1: number, y1: number, id: string, cloudy = false) =>
  testMarkup(
    'rectangle',
    {
      box: {
        center: { x: (x0 + x1) / 2, y: (y0 + y1) / 2 },
        widthMm: x1 - x0,
        heightMm: y1 - y0,
        rotationDeg: 0,
      },
      cloudy,
      arcLengthMm: 5,
    },
    id,
  ) as PdfRegionMarkup
const polygon = (points: PdfMeasureVertex[], id: string) =>
  testMarkup('polygon', { points }, id) as PdfRegionMarkup
const cloud = (points: PdfMeasureVertex[], id: string) =>
  testMarkup('cloud', { points, arcLengthMm: 7 }, id) as PdfRegionMarkup

/** The combine of `markups` (selection order) through the core: regions, then pieces. */
function combine(
  operation: PdfCombineOperation,
  markups: PdfRegionMarkup[],
  extra: { keeperId?: string; closeGapsMm?: number } = {},
) {
  const keeper = combineKeeper(markups, extra.keeperId)!
  const others = markups.filter((markup) => markup.id !== keeper.id)
  const regions = combineRegions({ operation, keeper, others, closeGapsMm: extra.closeGapsMm })
  if (!regions.ok) return { regions, pieces: null }
  return { regions, pieces: combinePieces(regions, keeper, DOCUMENT, options) }
}
const ok = (result: ReturnType<typeof combine>) => {
  if (!result.regions.ok) throw new Error(result.regions.message)
  if (!result.pieces?.ok) throw new Error(result.pieces?.message ?? 'no pieces')
  return { regions: result.regions as PdfCombineRegions, pieces: result.pieces }
}
const filled = (markup: PdfMarkup) => regionFilledArea(markupRegionLoops(markup as PdfRegionMarkup))
const boxOf = (markup: PdfMarkup) => (markup.geometry as { box: PdfMarkupBox }).box

describe('Combine shapes, the core (CB-0)', () => {
  it('merges two overlapping rectangles into one polygon', () => {
    const { regions, pieces } = ok(
      combine('merge', [rectangle(0, 0, 40, 20, 'a'), rectangle(20, 10, 60, 40, 'b')]),
    )
    expect(regions.loops).toHaveLength(1)
    expect(pieces.kept.id).toBe('a')
    expect(pieces.kept.kind).toBe('polygon')
    expect(pieces.kept.subject).toBe('Polygon')
    expect(pieces.copies).toHaveLength(0)
    expect(filled(pieces.kept)).toBeCloseTo(800 + 1200 - 200)
  })

  it('folds a rectangle into an Area, the Area kept even when selected second (CB3)', () => {
    const shapes = [rectangle(50, 0, 80, 50, 'r'), area([rect(0, 0, 60, 50)], 'area')]
    expect(combineKeeper(shapes)?.id).toBe('area')
    // A plain shape is no keeper while a measurement is selected.
    expect(combineKeeper(shapes, 'r')?.id).toBe('area')
    const { pieces } = ok(combine('merge', shapes))
    expect(pieces.kept.id).toBe('area')
    expect(pieces.kept.kind).toBe('measure-area')
    expect(filled(pieces.kept)).toBeCloseTo(60 * 50 + 20 * 50)
  })

  it('keeps shapes apart as parts of one Area, and as a polygon each for plain shapes (CB7)', () => {
    const { pieces } = ok(
      combine('merge', [area([rect(0, 0, 10, 10)], 'area'), rectangle(20, 0, 50, 10, 'r')]),
    )
    expect((pieces.kept.geometry as PdfMeasureAreaGeometry).loops).toHaveLength(2)
    expect(filled(pieces.kept)).toBeCloseTo(400)

    const plain = ok(
      combine('merge', [polygon(rect(0, 0, 10, 10), 'p'), polygon(rect(20, 0, 50, 10), 'q')]),
    ).pieces
    // The keeper takes the largest part; the other is a copy of it with a new id.
    expect(plain.kept.id).toBe('p')
    expect(filled(plain.kept)).toBeCloseTo(300)
    expect(plain.copies).toHaveLength(1)
    expect(plain.copies[0].id).toMatch(/^new-/)
    expect(plain.copies[0].kind).toBe('polygon')
    expect(filled(plain.copies[0])).toBeCloseTo(100)
  })

  it('leaves a ring of four rectangles a hole of kind opening in an Area, and refuses it for polygons (CB8)', () => {
    const ring = [
      rectangle(10, 0, 40, 10, 'r1'),
      rectangle(30, 0, 40, 40, 'r2'),
      rectangle(0, 30, 40, 40, 'r3'),
    ]
    const { regions, pieces } = ok(combine('merge', [area([rect(0, 0, 10, 40)], 'area'), ...ring]))
    expect(regions.holes.filter(Boolean)).toHaveLength(1)
    const geometry = pieces.kept.geometry as PdfMeasureAreaGeometry
    expect(geometry.loops).toHaveLength(2)
    expect(geometry.holeFields).toBeUndefined()
    expect(filled(pieces.kept)).toBeCloseTo(1600 - 400)

    const plain = combine('merge', [rectangle(0, 0, 10, 40, 'r0'), ...ring])
    expect(plain.regions.ok).toBe(true)
    expect(plain.pieces).toMatchObject({ ok: false, message: COMBINE_MESSAGES.polygonHole })
  })

  it('subtracts a notch, and refuses a cut that covers the keeper (A3)', () => {
    const { pieces } = ok(
      combine('subtract', [area([rect(0, 0, 40, 20)], 'area'), rectangle(30, -5, 50, 10, 'r')]),
    )
    expect(filled(pieces.kept)).toBeCloseTo(800 - 100)

    const covered = combine('subtract', [
      area([rect(0, 0, 40, 20)], 'area'),
      rectangle(-5, -5, 50, 30, 'r'),
    ])
    expect(covered.regions).toMatchObject({ ok: false, message: COMBINE_MESSAGES.covers })

    const apart = combine('subtract', [
      area([rect(0, 0, 40, 20)], 'area'),
      rectangle(100, 100, 110, 110, 'r'),
    ])
    expect(apart.regions).toMatchObject({
      ok: false,
      message: COMBINE_MESSAGES.refusals['no-overlap'],
    })
  })

  it('subtracts a markup inside the keeper as a new, plain hole', () => {
    const { pieces } = ok(
      combine('subtract', [area([rect(0, 0, 40, 40)], 'area'), polygon(rect(10, 10, 20, 20), 'p')]),
    )
    const geometry = pieces.kept.geometry as PdfMeasureAreaGeometry
    expect(geometry.loops).toHaveLength(2)
    expect(geometry.holeFields).toBeUndefined()
  })

  it('intersects three markups to their common part, and refuses an empty one (A2)', () => {
    const { pieces } = ok(
      combine('intersect', [
        rectangle(0, 0, 40, 40, 'a'),
        rectangle(20, 0, 60, 40, 'b'),
        rectangle(0, 30, 60, 60, 'c'),
      ]),
    )
    expect(pieces.kept.kind).toBe('rectangle')
    expect(boxOf(pieces.kept)).toMatchObject({ widthMm: 20, heightMm: 10 })
    const none = combine('intersect', [rectangle(0, 0, 10, 10, 'a'), rectangle(20, 0, 30, 10, 'b')])
    expect(none.regions).toMatchObject({ ok: false, message: COMBINE_MESSAGES.noCommon })
  })

  it('keeps an arc exact through a merge', () => {
    const arched = polygon(
      [
        { x: 0, y: 0 },
        { x: 40, y: 0, bulge: 0.5 },
        { x: 40, y: 20 },
        { x: 0, y: 20 },
      ],
      'p',
    )
    const { pieces } = ok(combine('merge', [arched, rectangle(-10, 5, 10, 15, 'r')]))
    const points = (pieces.kept.geometry as { points: PdfMeasureVertex[] }).points
    expect(points.filter((point) => point.bulge === 0.5)).toHaveLength(1)
  })

  it('bridges a 1 mm gap with Close gaps, and keeps two parts without it (CB9)', () => {
    const shapes = () => [area([rect(0, 0, 20, 10)], 'area'), rectangle(21, 0, 40, 10, 'r')]
    const exact = ok(combine('merge', shapes())).pieces
    expect((exact.kept.geometry as PdfMeasureAreaGeometry).loops).toHaveLength(2)
    const bridged = ok(combine('merge', shapes(), { closeGapsMm: 2 })).pieces
    const loops = (bridged.kept.geometry as PdfMeasureAreaGeometry).loops
    expect(loops).toHaveLength(1)
    expect(filled(bridged.kept)).toBeCloseTo(400, 0)
  })

  it('keeps a cloud merged with a cloud a cloud, its scallop length kept', () => {
    const { pieces } = ok(
      combine('merge', [cloud(rect(0, 0, 20, 20), 'c1'), cloud(rect(10, 10, 30, 30), 'c2')]),
    )
    expect(pieces.kept.kind).toBe('cloud')
    expect(pieces.kept.geometry).toMatchObject({ arcLengthMm: 7 })
    expect(filled(pieces.kept)).toBeCloseTo(400 + 400 - 100)
  })

  it('keeps a rectangle whose result is square to it a rectangle', () => {
    const { pieces } = ok(
      combine('merge', [rectangle(0, 0, 20, 10, 'a'), rectangle(20, 0, 50, 10, 'b')]),
    )
    expect(pieces.kept.kind).toBe('rectangle')
    expect(boxOf(pieces.kept)).toMatchObject({ widthMm: 50, heightMm: 10, rotationDeg: 0 })
    expect(boxOf(pieces.kept).center.x).toBeCloseTo(25)
  })

  it('takes the keeper’s kind among measurements: an Area kept with a Perimeter (CB10)', () => {
    const shapes = [perimeter([rect(0, 0, 20, 20)], 'per'), area([rect(10, 0, 30, 20)], 'area')]
    expect(ok(combine('merge', shapes)).pieces.kept.kind).toBe('measure-perimeter')
    const picked = ok(combine('merge', shapes, { keeperId: 'area' })).pieces.kept
    expect(picked.id).toBe('area')
    expect(picked.kind).toBe('measure-area')
  })

  it('carries edge tags along the edges they were on', () => {
    const tagged = rect(0, 0, 40, 20)
    tagged[3] = { ...tagged[3], edgeTags: { walls: ['Glazing'] } } // the left edge, x = 0
    const { pieces } = ok(combine('merge', [area([tagged], 'area'), rectangle(30, 5, 60, 15, 'r')]))
    const [outline] = (pieces.kept.geometry as PdfMeasureAreaGeometry).loops
    const left = outline.filter((vertex, index) => {
      const next = outline[(index + 1) % outline.length]
      return vertex.x === 0 && next.x === 0
    })
    expect(left).toHaveLength(1)
    expect(left[0].edgeTags).toEqual({ walls: ['Glazing'] })
    expect(outline.filter((vertex) => vertex.edgeTags)).toHaveLength(1)
  })

  it('names the markups that take no part (CB2, CB6)', () => {
    const zone = (id: string, setId: string) =>
      testZone({ id, setId, name: id, outline: rect(0, 0, 10, 10) })
    const line = testMarkup(
      'line',
      { start: { x: 0, y: 0 }, end: { x: 1, y: 1 }, lineEnds: ['none', 'none'] },
      'line',
    )
    const locked = { ...rectangle(0, 0, 5, 5, 'locked'), locked: true } as PdfMarkup
    const { candidates, refused } = combineCandidates([
      zone('z1', 'bays'),
      zone('z2', 'bays'),
      zone('z3', 'rooms'),
      rectangle(0, 0, 5, 5, 'r'),
      line,
      locked,
    ])
    expect(candidates.map((markup) => markup.id)).toEqual(['z1', 'z2'])
    expect(refused.map(({ markup, reason }) => [markup.id, reason])).toEqual([
      ['z3', COMBINE_MESSAGES.zones],
      ['r', COMBINE_MESSAGES.zones],
      ['line', COMBINE_MESSAGES.kinds],
      ['locked', COMBINE_MESSAGES.zones],
    ])
    expect(combineCandidates([rectangle(0, 0, 5, 5, 'r'), locked]).refused).toEqual([
      { markup: locked, reason: COMBINE_MESSAGES.locked },
    ])
  })

  // Property form, as KN-0's: area(a ∪ b) = area(a) + area(b) − area(a ∩ b).
  it.each([
    [rect(0, 0, 40, 20), rect(20, 10, 60, 40)],
    [rect(0, 0, 30, 30), loop([10, -10], [50, 15], [10, 40])],
    [rect(0, 0, 10, 10), rect(2, 2, 8, 8)],
    [loop([0, 0], [40, 0], [20, 30]), loop([0, 20], [40, 20], [20, -10])],
  ])('keeps area(merge) = area(a) + area(b) − area(a ∩ b) (%#)', (a, b) => {
    const first = () => area([a], 'a')
    const second = () => area([b], 'b')
    const union = ok(combine('merge', [first(), second()])).regions.area
    const common = ok(combine('intersect', [first(), second()])).regions.area
    expect(union).toBeCloseTo(regionFilledArea([a]) + regionFilledArea([b]) - common, 6)
  })
})
