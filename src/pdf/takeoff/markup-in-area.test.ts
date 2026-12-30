/**
 * Precise overlap (SR3, "3. Precise overlap, one helper"): lengths cut at the box with bulges
 * flattened, areas by overlay with holes respected, counts by point, a long run crossing a box only
 * by its bounds not inside, other markups by their bounding box, and the changed-areas helper.
 */
import { describe, expect, it } from 'vitest'
import { markupExtent } from '../commands/markups'
import { createMeasurementMarkup, createPdfDocument } from '../model/factory'
import type { PdfDocument } from '../model/document'
import type { PdfMarkup } from '../model/markup'
import type { PdfMeasurementGeometryMap, PdfMeasurementKind } from '../model/measurement'
import { markupInArea, markupPartInArea, markupsOnChangedAreas } from './markup-in-area'

const square = (x: number, y: number, w: number, h = w) => [
  { x, y },
  { x: x + w, y },
  { x: x + w, y: y + h },
  { x, y: y + h },
]
const box = (minX: number, minY: number, maxX: number, maxY: number) => ({ minX, minY, maxX, maxY })

const doc: PdfDocument = createPdfDocument({
  assetId: 'd'.repeat(64),
  fileName: 'Sheet.pdf',
  byteLength: 10,
  pageCount: 1,
  pages: [{ sourceIndex: 0, widthMm: 300, heightMm: 300, rotation: 0 }],
})
let n = 0
function measure<K extends PdfMeasurementKind>(kind: K, geometry: PdfMeasurementGeometryMap[K]) {
  return createMeasurementMarkup(
    doc,
    { kind, pageId: doc.pages[0].id, geometry, author: 'me', at: '2026-10-23T00:00:00.000Z' },
    () => `m${++n}`,
  ) as PdfMarkup
}

const overlapsByBox = (markup: PdfMarkup, b: ReturnType<typeof box>) => {
  const e = markupExtent(markup)
  return e.minX <= b.maxX && b.minX <= e.maxX && e.minY <= b.maxY && b.minY <= e.maxY
}

describe('markupInArea', () => {
  it('a long run whose bounds cross a box away from its line is not inside', () => {
    // An L-shaped wall run: along y 0, then up x 100.
    const run = measure('measure-polylength', {
      points: [
        { x: 0, y: 0 },
        { x: 100, y: 0 },
        { x: 100, y: 100 },
      ],
    })
    const corner = box(10, 80, 20, 90)
    expect(overlapsByBox(run, corner)).toBe(true)
    expect(markupInArea(run, corner)).toBe(false)
    // A box the run crosses: 20 mm of its 200 inside.
    const part = markupPartInArea(run, box(90, 40, 110, 60))
    expect(part.inside).toBe(true)
    expect(part.share).toBeCloseTo(0.1)
    expect(part.paper?.lengthMm).toBeCloseTo(20)
    // A box missing the bounds entirely.
    expect(markupPartInArea(run, box(200, 200, 210, 210))).toEqual({ inside: false })
  })

  it('flattens bulges: an arc reaches a box its vertices do not', () => {
    // A half circle of radius 25 from (25, 50) to (75, 50): its vertices' box is the chord.
    const arc = measure('measure-polylength', {
      points: [
        { x: 25, y: 50, bulge: -1 },
        { x: 75, y: 50 },
      ],
    })
    const above = box(45, 20, 55, 30)
    const below = box(45, 70, 55, 80)
    expect(overlapsByBox(arc, above) || overlapsByBox(arc, below)).toBe(false)
    expect(markupInArea(arc, above) !== markupInArea(arc, below)).toBe(true)
    // The left half of the page holds half of the arc, by its true length.
    const half = markupPartInArea(arc, box(0, 0, 50, 100))
    expect(half.share).toBeCloseTo(0.5, 3)
    expect(half.paper?.lengthMm).toBeCloseTo((Math.PI * 25) / 2, 1)
  })

  it('areas by overlay, holes respected', () => {
    const slab = measure('measure-area', { loops: [square(0, 0, 100), square(40, 40, 20)] })
    // A box inside the hole: nothing of the slab in it.
    expect(markupInArea(slab, box(45, 45, 55, 55))).toBe(false)
    // A box over the hole's corner: 400 mm² less the hole's 100.
    const part = markupPartInArea(slab, box(30, 30, 50, 50))
    expect(part.inside).toBe(true)
    expect(part.paper?.areaMm2).toBeCloseTo(300)
    expect(part.share).toBeCloseTo(300 / 9600)
    // The slab wholly in a box.
    expect(markupPartInArea(slab, box(-1, -1, 101, 101))).toMatchObject({ inside: true, share: 1 })
    // A perimeter of the same outline is its lines: a box inside it touches none.
    const edge = measure('measure-perimeter', { loops: [square(0, 0, 100)] })
    expect(markupInArea(edge, box(45, 45, 55, 55))).toBe(false)
    expect(markupInArea(edge, box(95, 45, 105, 55))).toBe(true)
  })

  it('counts by point, a point on the border inside', () => {
    const count = measure('measure-count', {
      points: [
        { x: 0, y: 0 },
        { x: 100, y: 100 },
      ],
    })
    expect(overlapsByBox(count, box(40, 40, 60, 60))).toBe(true)
    expect(markupInArea(count, box(40, 40, 60, 60))).toBe(false)
    expect(markupPartInArea(count, box(99, 99, 101, 101))).toMatchObject({
      inside: true,
      share: 0.5,
      paper: { count: 1 },
    })
    expect(markupInArea(count, box(100, 90, 110, 110))).toBe(true)
  })

  it('a length by its segment; other markups by their bounding box', () => {
    const length = measure('measure-length', {
      a: { x: 0, y: 0 },
      b: { x: 100, y: 100 },
      offsetMm: 0,
    })
    expect(markupInArea(length, box(80, 0, 90, 10))).toBe(false)
    expect(markupInArea(length, box(45, 45, 55, 55))).toBe(true)
    const shape = {
      id: 'r',
      kind: 'rectangle',
      pageId: doc.pages[0].id,
      geometry: { box: { center: { x: 50, y: 50 }, widthMm: 100, heightMm: 100, rotationDeg: 0 } },
    } as unknown as PdfMarkup
    expect(markupInArea(shape, box(45, 45, 55, 55))).toBe(true)
    expect(markupInArea(shape, box(150, 150, 160, 160))).toBe(false)
  })
})

describe('markupsOnChangedAreas', () => {
  const run = measure('measure-polylength', {
    points: [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
    ],
  })
  const dot = measure('measure-count', { points: [{ x: 200, y: 200 }] })
  const regions = [
    { id: 'r1', olderMm: box(40, -5, 60, 5), newerMm: box(190, 190, 210, 210) },
    { id: 'r2', olderMm: box(190, 190, 210, 210), newerMm: box(10, -5, 20, 5) },
  ]

  it('tests each markup against the side asked, with the first region it touches', () => {
    expect(markupsOnChangedAreas([run, dot], regions, 'older')).toEqual([
      { markupId: run.id, region: regions[0] },
      { markupId: dot.id, region: regions[1] },
    ])
    expect(markupsOnChangedAreas([run, dot], regions, 'newer')).toEqual([
      { markupId: run.id, region: regions[1] },
      { markupId: dot.id, region: regions[0] },
    ])
    expect(markupsOnChangedAreas([run], [], 'newer')).toEqual([])
  })
})
