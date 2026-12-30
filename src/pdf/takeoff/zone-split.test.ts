/**
 * Zone clipping (acceptance: lengths, polylengths with arcs, areas with cutouts, counts and the (No
 * zone) remainder).
 */
import { describe, expect, it } from 'vitest'
import { createMeasurementMarkup, createPdfDocument } from '../model/factory'
import type { PdfDocument } from '../model/document'
import type { PdfMeasurementGeometryMap, PdfMeasurementKind } from '../model/measurement'
import { testZone } from '../commands/test-fixtures'
import type { PdfZoneMarkup } from '../model/markup'
import {
  markupZoneNames,
  NO_ZONE_LABEL,
  type PdfTakeoffMarkup,
  splitByPolygon,
  zoneCellSplit,
  zonePartQuantities,
  zoneSplit,
} from './zone-split'

const square = (x: number, y: number, w: number, h = w) => [
  { x, y },
  { x: x + w, y },
  { x: x + w, y: y + h },
  { x, y: y + h },
]

/** Two zones of set `s` side by side: A from x 0 to 50, B from x 50 to 100 (y 0 to 100). */
function document(extra: PdfZoneMarkup[] = []): PdfDocument {
  const doc = createPdfDocument({
    assetId: 'c'.repeat(64),
    fileName: 'Sheet.pdf',
    byteLength: 10,
    pageCount: 1,
    pages: [{ sourceIndex: 0, widthMm: 300, heightMm: 300, rotation: 0 }],
  })
  const page = doc.pages[0].id
  doc.records.markups = [
    testZone({ id: 'b', setId: 's', pageId: page, name: 'B', outline: square(50, 0, 50, 100) }),
    testZone({ id: 'a', setId: 's', pageId: page, name: 'A', outline: square(0, 0, 50, 100) }),
    ...extra.map((zone) => ({ ...zone, pageId: page })),
  ]
  return doc
}

let n = 0
function measure<K extends PdfMeasurementKind>(
  doc: PdfDocument,
  kind: K,
  geometry: PdfMeasurementGeometryMap[K],
) {
  return createMeasurementMarkup(
    doc,
    { kind, pageId: doc.pages[0].id, geometry, author: 'me', at: '2026-10-12T00:00:00.000Z' },
    () => `m${++n}`,
  )
}

const shares = (split: ReturnType<typeof zoneSplit>) =>
  Object.fromEntries((split?.parts ?? []).map((p) => [p.name ?? NO_ZONE_LABEL, p.share]))

describe('zoneSplit', () => {
  it('splits a Linear by the length inside each zone, the rest (No zone)', () => {
    const doc = document()
    const line = measure(doc, 'measure-polylength', {
      points: [
        { x: 25, y: 50 },
        { x: 125, y: 50 },
      ],
    })
    const split = zoneSplit(doc, line, 's')!
    expect(split.parts.map((p) => p.name)).toEqual(['A', 'B', null])
    expect(split.parts[0].paper.lengthMm).toBeCloseTo(25)
    expect(split.parts[1].paper.lengthMm).toBeCloseTo(50)
    expect(split.parts[2].paper.lengthMm).toBeCloseTo(25)
    // The one segment belongs to the zone holding its midpoint (x 75: B).
    expect(split.parts.map((p) => p.segments)).toEqual([0, 1, 0])
    expect(markupZoneNames(doc, line, 's')).toEqual(['A', 'B'])
  })

  it('splits by a plain polygon as by a zone of that outline (splitByPolygon, SR3)', () => {
    const doc = document()
    const line = measure(doc, 'measure-polylength', {
      points: [
        { x: 25, y: 50 },
        { x: 125, y: 50 },
      ],
    })
    const split = splitByPolygon(line as PdfTakeoffMarkup, square(50, 0, 50, 100), 'outer', 'box')
    expect(split.parts.map((p) => [p.zoneId, p.name])).toEqual([
      ['box', 'box'],
      [null, null],
    ])
    expect(split.parts[0].share).toBeCloseTo(zoneSplit(doc, line, 's')!.parts[1].share)
    expect(split.parts[0].paper.lengthMm).toBeCloseTo(50)
  })

  it('keeps an arc’s true length when splitting a polylength', () => {
    const doc = document()
    // A half circle of radius 25 from (25, 50) to (75, 50) bulging down (clockwise), crossing x 50.
    const poly = measure(doc, 'measure-polylength', {
      points: [
        { x: 25, y: 50, bulge: -1 },
        { x: 75, y: 50 },
      ],
    })
    const split = zoneSplit(doc, poly, 's')!
    const whole = Math.PI * 25
    expect(shares(split).A).toBeCloseTo(0.5, 3)
    expect(shares(split).B).toBeCloseTo(0.5, 3)
    expect(split.parts[0].paper.lengthMm! + split.parts[1].paper.lengthMm!).toBeCloseTo(whole, 9)
  })

  it('splits an area with a cutout by the area inside each zone', () => {
    const doc = document()
    // 100 × 20 from x 0 to 100 (2,000 mm²) with a 10 × 10 cutout inside A.
    const area = measure(doc, 'measure-area', {
      loops: [square(0, 10, 100, 20), square(10, 15, 10)],
    })
    const split = zoneSplit(doc, area, 's')!
    expect(split.parts.map((p) => p.name)).toEqual(['A', 'B'])
    expect(split.parts[0].paper.areaMm2).toBeCloseTo(900)
    expect(split.parts[1].paper.areaMm2).toBeCloseTo(1000)
  })

  it('leaves the part of an area outside every zone as (No zone)', () => {
    const doc = document()
    const area = measure(doc, 'measure-area', { loops: [square(80, 0, 40, 10)] })
    expect(shares(zoneSplit(doc, area, 's'))).toEqual({
      B: expect.closeTo(0.5, 9),
      [NO_ZONE_LABEL]: expect.closeTo(0.5, 9),
    })
  })

  it('splits counts by the zone holding each point, each part neat (ST-3)', () => {
    const doc = document()
    const count = measure(doc, 'measure-count', {
      points: [
        { x: 10, y: 10 },
        { x: 20, y: 10 },
        { x: 60, y: 10 },
        { x: 200, y: 10 },
      ],
    })
    count.overrides = { quantities: { wastePercent: 10 } }
    const split = zoneSplit(doc, count, 's')!
    expect(split.parts.map((p) => [p.name, p.paper.count])).toEqual([
      ['A', 2],
      ['B', 1],
      [null, 1],
    ])
    expect(zonePartQuantities(doc, count, split.parts[0])?.count).toBe(2)
  })

  it('gives a Linear on a shared border to one zone only', () => {
    const doc = document()
    const line = measure(doc, 'measure-polylength', {
      points: [
        { x: 50, y: 10 },
        { x: 50, y: 30 },
      ],
    })
    const split = zoneSplit(doc, line, 's')!
    expect(split.parts).toHaveLength(1)
    expect(split.parts[0]).toMatchObject({ name: 'A', share: 1 })
  })

  it('folds the slivers of an area traced a hair beyond its zones into them', () => {
    const doc = document()
    // A to B, y 0 to 50, traced 0.2 mm beyond the zones on three sides (100.4 × 50.2).
    const area = measure(doc, 'measure-area', { loops: [square(-0.2, -0.2, 100.4, 50.2)] })
    const split = zoneSplit(doc, area, 's')!
    expect(split.parts.map((p) => p.name)).toEqual(['A', 'B'])
    const sum = split.parts.reduce((total, part) => total + part.paper.areaMm2!, 0)
    expect(sum).toBeCloseTo(100.4 * 50.2, 6)
    // Near the corner where A and B meet, a sliver piece within reach of both goes to A (name order).
    expect(split.parts[0].share).toBeCloseTo(0.5, 3)
    // 2 mm beyond is no sliver: it stays (No value).
    const wide = measure(doc, 'measure-area', { loops: [square(-2, 0, 102, 50)] })
    expect(zoneSplit(doc, wide, 's')!.parts.map((p) => p.name)).toEqual(['A', 'B', null])
  })

  it('gives an edge a hair outside the zones’ border to the zones it follows', () => {
    const doc = document()
    // y -0.3 from x 10 to 90: along A's and B's bottom border, 0.3 mm outside both.
    const line = measure(doc, 'measure-polylength', {
      points: [
        { x: 10, y: -0.3 },
        { x: 90, y: -0.3 },
      ],
    })
    const split = zoneSplit(doc, line, 's')!
    expect(split.parts.map((p) => [p.name, p.paper.lengthMm])).toEqual([
      ['A', expect.closeTo(40, 9)],
      ['B', expect.closeTo(40, 9)],
    ])
    // The one segment counts in the zone along its halfway point (x 50: A, first in name order).
    expect(split.parts.map((p) => p.segments)).toEqual([1, 0])
    const far = measure(doc, 'measure-polylength', {
      points: [
        { x: 10, y: -3 },
        { x: 90, y: -3 },
      ],
    })
    expect(zoneSplit(doc, far, 's')!.parts.map((p) => p.name)).toEqual([null])
  })

  it('is (No zone) entirely with no zones of the set on the page, and null for other kinds', () => {
    const doc = document()
    const line = measure(doc, 'measure-polylength', {
      points: [
        { x: 0, y: 0 },
        { x: 10, y: 0 },
      ],
    })
    expect(zoneSplit(doc, line, 'other')!.parts).toEqual([
      {
        name: null,
        zoneId: null,
        origin: null,
        share: 1,
        paper: { lengthMm: 10, segmentCount: 1 },
        segments: 1,
      },
    ])
    const angle = measure(doc, 'measure-angle', {
      vertex: { x: 0, y: 0 },
      a: { x: 10, y: 0 },
      b: { x: 0, y: 10 },
      radiusMm: 5,
    } as PdfMeasurementGeometryMap['measure-angle'])
    expect(zoneSplit(doc, angle, 's')).toBeNull()
    // A14: a length dimension is not takeoff.
    const dimension = measure(doc, 'measure-length', {
      a: { x: 0, y: 0 },
      b: { x: 10, y: 0 },
      offsetMm: 0,
    })
    expect(zoneSplit(doc, dimension, 's')).toBeNull()
  })

  it('splits a perimeter by length, its holes by its Perimeter from', () => {
    const doc = document()
    const perimeter = measure(doc, 'measure-perimeter', {
      loops: [square(40, 40, 20), square(42, 42, 4)],
    })
    perimeter.overrides = { quantities: { perimeterFrom: 'outer' } }
    const split = zoneSplit(doc, perimeter, 's')!
    expect(shares(split).A).toBeCloseTo(0.5)
    expect(split.parts[0].paper.lengthMm).toBeCloseTo(40)
    perimeter.overrides = { quantities: { perimeterFrom: 'total' } }
    const withCutouts = zoneSplit(doc, perimeter, 's')!
    expect(withCutouts.parts[0].paper.lengthMm).toBeCloseTo(56)
    expect(withCutouts.parts[1].paper.lengthMm).toBeCloseTo(40)
  })

  it('reads zone markups of several outlines with holes (A5, A7); a zone itself is not split', () => {
    // Zone C: two outlines at y 200 to 250 (x 0 to 50 with a 10 × 10 hole, and x 100 to 150).
    const doc = document([
      testZone({
        id: 'c',
        setId: 's',
        name: 'C',
        loops: [square(0, 200, 50), square(20, 220, 10), square(100, 200, 50)],
      }),
    ])
    const area = measure(doc, 'measure-area', { loops: [square(0, 200, 150, 50)] })
    const split = zoneSplit(doc, area, 's')!
    // 2,500 − 100 + 2,500 inside C; the hole and the gap between the outlines (No zone).
    expect(split.parts.map((p) => p.name)).toEqual(['C', null])
    expect(split.parts[0].paper.areaMm2).toBeCloseTo(4900)
    expect(split.parts[1].paper.areaMm2).toBeCloseTo(7500 - 4900)
    const count = measure(doc, 'measure-count', {
      points: [
        { x: 25, y: 225 },
        { x: 10, y: 210 },
        { x: 120, y: 210 },
      ],
    })
    expect(zoneSplit(doc, count, 's')!.parts.map((p) => [p.name, p.paper.count])).toEqual([
      ['C', 2],
      [null, 1],
    ])
    const zone = doc.records.markups.find((markup) => markup.id === 'c')!
    expect(zoneSplit(doc, zone, 's')).toBeNull()
    expect(markupZoneNames(doc, zone, 's')).toEqual([])
  })
})

describe('zoneCellSplit (ZR-6)', () => {
  /**
   * Set `s` (A | B, x 0 to 50 and 50 to 100) and set `t`: Low, a square x 0 to 50, y 0 to 50 with a
   * 10 × 10 hole, and High, x 50 to 100, y 50 to 100 (the zones of `t` cover half of `s`'s).
   */
  function twoSets(): PdfDocument {
    const doc = document([
      testZone({
        id: 'low',
        setId: 't',
        name: 'Low',
        loops: [square(0, 0, 50), square(20, 20, 10)],
      }),
      testZone({ id: 'high', setId: 't', name: 'High', outline: square(50, 50, 50) }),
    ])
    return doc
  }
  const cells = (split: ReturnType<typeof zoneCellSplit>) =>
    (split?.parts ?? []).map((part) => [
      part.zones.map((zone) => zone.name ?? NO_ZONE_LABEL).join(' · '),
      part.paper.areaMm2 ?? part.paper.lengthMm ?? part.paper.count,
    ])

  it('clips an area by both sets exactly, cells in set order, shares adding up', () => {
    const doc = twoSets()
    // 100 × 120: A and B each hold 5,000, Low 2,400 of A, High 2,500 of B, 2,000 outside both.
    const area = measure(doc, 'measure-area', { loops: [square(0, 0, 100, 120)] })
    const split = zoneCellSplit(doc, area, ['s', 't'])!
    expect(split.setIds).toEqual(['s', 't'])
    expect(cells(split)).toEqual([
      ['A · Low', expect.closeTo(2400, 6)],
      ['A · (No value)', expect.closeTo(2600, 6)],
      ['B · High', expect.closeTo(2500, 6)],
      ['B · (No value)', expect.closeTo(2500, 6)],
      ['(No value) · (No value)', expect.closeTo(2000, 6)],
    ])
    expect(split.parts.reduce((sum, part) => sum + part.share, 0)).toBeCloseTo(1, 12)
    expect(split.parts[0].zones).toEqual([
      { setId: 's', name: 'A', zoneId: 'a', origin: 'zone' },
      { setId: 't', name: 'Low', zoneId: 'low', origin: 'zone' },
    ])
    // The other order of sets gives the same cells, grouped by `t` first.
    expect(cells(zoneCellSplit(doc, area, ['t', 's']))).toEqual([
      ['High · B', expect.closeTo(2500, 6)],
      ['Low · A', expect.closeTo(2400, 6)],
      ['(No value) · A', expect.closeTo(2600, 6)],
      ['(No value) · B', expect.closeTo(2500, 6)],
      ['(No value) · (No value)', expect.closeTo(2000, 6)],
    ])
  })

  it('cuts lengths at either set’s edges and counts points by the cell holding them', () => {
    const doc = twoSets()
    // y 25 from x 0 to 100: A · Low except the hole (20 to 30), then B · (No zone).
    const line = measure(doc, 'measure-polylength', {
      points: [
        { x: 0, y: 25 },
        { x: 100, y: 25 },
      ],
    })
    expect(cells(zoneCellSplit(doc, line, ['s', 't']))).toEqual([
      ['A · Low', expect.closeTo(40, 9)],
      ['A · (No value)', expect.closeTo(10, 9)],
      ['B · (No value)', expect.closeTo(50, 9)],
    ])
    const count = measure(doc, 'measure-count', {
      points: [
        { x: 10, y: 10 },
        { x: 25, y: 25 },
        { x: 75, y: 75 },
        { x: 75, y: 10 },
        { x: 200, y: 10 },
      ],
    })
    const split = zoneCellSplit(doc, count, ['s', 't'])!
    expect(cells(split)).toEqual([
      ['A · Low', 1],
      ['A · (No value)', 1],
      ['B · High', 1],
      ['B · (No value)', 1],
      ['(No value) · (No value)', 1],
    ])
    expect(zonePartQuantities(doc, count, split.parts[2])?.count).toBe(1)
  })

  it('folds slivers and snaps edges along a border in every set', () => {
    const doc = twoSets()
    // x -0.2 to 100.2, y -0.2 to 50: Low and its hole, and slivers beyond A, B and Low.
    const area = measure(doc, 'measure-area', { loops: [square(-0.2, -0.2, 100.4, 50.2)] })
    const split = zoneCellSplit(doc, area, ['s', 't'])!
    expect(cells(split).map(([name]) => name)).toEqual([
      'A · Low',
      'A · (No value)',
      'B · (No value)',
    ])
    const sum = split.parts.reduce((total, part) => total + part.paper.areaMm2!, 0)
    expect(sum).toBeCloseTo(100.4 * 50.2, 6)
    // The Low hole (10 × 10) stays A · (No value): no sliver.
    expect(cells(split)[1][1]).toBeCloseTo(100, 6)
    const line = measure(doc, 'measure-polylength', {
      points: [
        { x: 10, y: -0.3 },
        { x: 90, y: -0.3 },
      ],
    })
    expect(cells(zoneCellSplit(doc, line, ['s', 't']))).toEqual([
      ['A · Low', expect.closeTo(40, 9)],
      ['B · (No value)', expect.closeTo(40, 9)],
    ])
  })

  it('is zoneSplit for one set, and null for markups that are not takeoff', () => {
    const doc = twoSets()
    const area = measure(doc, 'measure-area', { loops: [square(25, 0, 50, 10)] })
    const split = zoneSplit(doc, area, 's')!
    expect(zoneCellSplit(doc, area, ['s', 's'])!.parts).toEqual(
      split.parts.map(({ name, zoneId, origin, ...part }) => ({
        ...part,
        zones: [{ setId: 's', name, zoneId, origin }],
      })),
    )
    const zone = doc.records.markups.find((markup) => markup.id === 'high')!
    expect(zoneCellSplit(doc, zone, ['s', 't'])).toBeNull()
    // Cached: the same object again is the same split.
    expect(zoneCellSplit(doc, area, ['s', 't'])).toBe(zoneCellSplit(doc, area, ['s', 't']))
  })
})
