import { describe, expect, it } from 'vitest'
import type { Point2 } from '../../../../geometry/vec2'
import { markupHistory } from '../../../commands/test-fixtures'
import { measureValue } from '../../../measure/scale'
import type { PdfDocument } from '../../../model/document'
import {
  createCalibration,
  createMeasurementMarkup,
  defaultMeasureFormat,
} from '../../../model/factory'
import type { PdfMarkup, PdfMarkupOfKind, PdfMeasurementMarkup } from '../../../model/markup'
import type { PdfMeasurementGeometryMap, PdfMeasurementKind } from '../../../model/measurement'
import {
  DIMENSION_VALUE_MESSAGES,
  dimensionMovingPoint,
  dimensionValue,
  dimensionValueEdit,
  flippedEnd,
} from './value-edit'

const FT = 304.8

const near = (a: Point2, b: Point2, digits = 6) => {
  expect(a.x).toBeCloseTo(b.x, digits)
  expect(a.y).toBeCloseTo(b.y, digits)
}

function documentWith(ratio: number | null = 48): PdfDocument {
  const document = markupHistory().document
  if (ratio !== null)
    document.records.calibrations.push(
      createCalibration(
        {
          pageId: 'page-1',
          ratio,
          source: { kind: 'preset', presetId: 'arch-1-4' },
          format: defaultMeasureFormat('imperial'),
        },
        () => 'cal-page',
      ),
    )
  return document
}

let n = 0
function add<K extends PdfMeasurementKind>(
  document: PdfDocument,
  kind: K,
  geometry: PdfMeasurementGeometryMap[K],
  extra: Partial<PdfMeasurementMarkup> = {},
): PdfMarkupOfKind<K> {
  const markup = {
    ...createMeasurementMarkup(
      document,
      { kind, pageId: 'page-1', geometry, author: 'Ann' },
      () => `d${++n}`,
    ),
    ...extra,
  } as PdfMarkupOfKind<K>
  document.records.markups.push(markup as PdfMarkup)
  return markup
}

/** The document with the edit's markups in place of their originals. */
function applied(document: PdfDocument, markups: PdfMarkup[]): PdfDocument {
  const byId = new Map(markups.map((m) => [m.id, m]))
  return {
    ...document,
    records: {
      ...document.records,
      markups: document.records.markups.map((m) => byId.get(m.id) ?? m),
    },
  }
}

function edited(document: PdfDocument, id: string, value: number, moving: 'end' | 'start') {
  const edit = dimensionValueEdit(document, id, value, moving)
  if ('refusal' in edit) throw new Error(edit.refusal)
  return edit.markups as PdfMarkupOfKind<'measure-length'>[]
}

describe('dimension value: Linear (DE-1)', () => {
  it('moves the second end by default and the first end after Tab', () => {
    const document = documentWith()
    // 30 paper mm at 1/4" = 1'-0": 30 × 48 mm real.
    const m = add(document, 'measure-length', {
      a: { x: 10, y: 20 },
      b: { x: 40, y: 20 },
      offsetMm: 5,
    })
    expect(dimensionValue(document, m)).toMatchObject({
      kind: 'length',
      value: expect.closeTo(1440, 6),
    })
    // 12'-6" typed: 150 in real, 150 × 25.4 / 48 paper.
    const paper = (150 * 25.4) / 48
    const [end] = edited(document, m.id, 150 * 25.4, 'end')
    near(end.geometry.a, { x: 10, y: 20 })
    near(end.geometry.b, { x: 10 + paper, y: 20 })
    expect(end.geometry.offsetMm).toBe(5)
    const [start] = edited(document, m.id, 150 * 25.4, 'start')
    near(start.geometry.a, { x: 40 - paper, y: 20 })
    near(start.geometry.b, { x: 40, y: 20 })
    // Shorter as well, along a slanted line.
    const slanted = add(document, 'measure-length', {
      a: { x: 0, y: 0 },
      b: { x: 30, y: 40 },
      offsetMm: 0,
    })
    const [short] = edited(document, slanted.id, 25 * 48, 'end')
    near(short.geometry.b, { x: 15, y: 20 })
    expect(dimensionMovingPoint(m, 'end')).toEqual(m.geometry.b)
    expect(dimensionMovingPoint(m, 'start')).toEqual(m.geometry.a)
    expect(flippedEnd('end')).toBe('start')
  })

  it('reads back exactly as typed (12\'-6")', () => {
    const document = documentWith()
    const m = add(document, 'measure-length', {
      a: { x: 10, y: 20 },
      b: { x: 40, y: 20 },
      offsetMm: 5,
    })
    const after = applied(document, edited(document, m.id, 150 * 25.4, 'end'))
    const value = measureValue(
      after,
      after.records.markups.find((x) => x.id === m.id) as PdfMeasurementMarkup,
    )
    expect(value.text.main).toBe('12′-6″')
  })

  /** A string of three segments 10 → 30 → 60 → 70 along x, drawn left to right. */
  function stringDocument() {
    const document = documentWith(1)
    const g = (a: number, b: number) => ({
      a: { x: a, y: 0 },
      b: { x: b, y: 0 },
      offsetMm: 10,
      stringId: 's1',
    })
    const ms = [
      add(document, 'measure-length', g(10, 30)),
      add(document, 'measure-length', g(30, 60)),
      add(document, 'measure-length', g(60, 70)),
    ]
    return { document, ms }
  }

  it('shifts the points after the edited segment of a string (DE4)', () => {
    const { document, ms } = stringDocument()
    // The middle segment 30 → 40 mm: the last two witnesses move 10 mm on.
    const out = edited(document, ms[1].id, 40, 'end')
    expect(out.map((m) => m.id)).toEqual([ms[1].id, ms[2].id])
    near(out[0].geometry.a, { x: 30, y: 0 })
    near(out[0].geometry.b, { x: 70, y: 0 })
    near(out[1].geometry.a, { x: 70, y: 0 })
    near(out[1].geometry.b, { x: 80, y: 0 })
    // The others keep their lengths; the total changes.
    const after = applied(document, out)
    const lengths = after.records.markups.map(
      (m) => measureValue(after, m as PdfMeasurementMarkup).quantities!.lengthMm,
    )
    expect(lengths).toEqual([20, 40, 10].map((v) => expect.closeTo(v, 6)))
  })

  it('shifts the points before it with the first end moving', () => {
    const { document, ms } = stringDocument()
    const out = edited(document, ms[1].id, 20, 'start')
    expect(out.map((m) => m.id).sort()).toEqual([ms[0].id, ms[1].id].sort())
    const byId = new Map(out.map((m) => [m.id, m]))
    near(byId.get(ms[0].id)!.geometry.a, { x: 20, y: 0 })
    near(byId.get(ms[0].id)!.geometry.b, { x: 40, y: 0 })
    near(byId.get(ms[1].id)!.geometry.a, { x: 40, y: 0 })
    near(byId.get(ms[1].id)!.geometry.b, { x: 60, y: 0 })
  })

  it('follows the markup’s own ends on a segment drawn against the string', () => {
    const document = documentWith(1)
    // The second segment's a/b run right to left: its `b` (the second end) is the string's earlier point.
    add(document, 'measure-length', {
      a: { x: 0, y: 0 },
      b: { x: 10, y: 0 },
      offsetMm: 5,
      stringId: 's',
    })
    const reversed = add(document, 'measure-length', {
      a: { x: 30, y: 0 },
      b: { x: 10, y: 0 },
      offsetMm: -5,
      stringId: 's',
    })
    const out = edited(document, reversed.id, 25, 'end')
    const after = applied(document, out)
    const m = after.records.markups.find(
      (x) => x.id === reversed.id,
    ) as PdfMarkupOfKind<'measure-length'>
    // The point that moved is its `b`, so the first segment moved with it.
    near(m.geometry.a, { x: 30, y: 0 })
    near(m.geometry.b, { x: 5, y: 0 })
    expect(out).toHaveLength(2)
  })

  it('converts through a scale region, an own scale and slope', () => {
    const document = documentWith(48)
    document.records.calibrations.push(
      createCalibration(
        {
          pageId: 'page-1',
          region: {
            name: 'Detail',
            outline: [
              { x: 100, y: 100 },
              { x: 200, y: 100 },
              { x: 200, y: 200 },
              { x: 100, y: 200 },
            ],
          },
          ratio: 12,
          source: { kind: 'preset', presetId: 'arch-1' },
          format: defaultMeasureFormat('imperial'),
        },
        () => 'cal-region',
      ),
    )
    const roundTrip = (m: PdfMarkupOfKind<'measure-length'>, value: number) => {
      const after = applied(document, edited(document, m.id, value, 'end'))
      const out = after.records.markups.find((x) => x.id === m.id) as PdfMeasurementMarkup
      return measureValue(after, out).quantities!.lengthMm!
    }
    const inRegion = add(document, 'measure-length', {
      a: { x: 120, y: 150 },
      b: { x: 150, y: 150 },
      offsetMm: 5,
    })
    expect(dimensionValue(document, inRegion).value).toBeCloseTo(30 * 12, 6)
    expect(roundTrip(inRegion, 10 * FT)).toBeCloseTo(10 * FT, 6)
    const own = add(
      document,
      'measure-length',
      { a: { x: 10, y: 10 }, b: { x: 20, y: 10 }, offsetMm: 5 },
      {
        ownScale: {
          ratio: 96,
          source: { kind: 'preset', presetId: 'arch-1-8' },
          format: defaultMeasureFormat('imperial'),
        },
      },
    )
    expect(dimensionValue(document, own).value).toBeCloseTo(960, 6)
    expect(roundTrip(own, 7 * FT)).toBeCloseTo(7 * FT, 6)
    const sloped = add(
      document,
      'measure-length',
      { a: { x: 10, y: 50 }, b: { x: 40, y: 50 }, offsetMm: 5 },
      { overrides: { quantities: { slopeRad: Math.PI / 6 } } },
    )
    expect(dimensionValue(document, sloped).factor).toBeCloseTo(48 / Math.cos(Math.PI / 6), 9)
    expect(roundTrip(sloped, 20 * FT)).toBeCloseTo(20 * FT, 6)
  })

  it('refuses no scale, values ≤ 0, a locked markup and a missing one', () => {
    const bare = documentWith(null)
    const m = add(bare, 'measure-length', { a: { x: 0, y: 0 }, b: { x: 10, y: 0 }, offsetMm: 5 })
    expect(dimensionValue(bare, m)).toMatchObject({ text: 'Not calibrated', format: null })
    expect(dimensionValueEdit(bare, m.id, 100, 'end')).toEqual({
      refusal: DIMENSION_VALUE_MESSAGES.notCalibrated,
    })
    const document = documentWith()
    const k = add(document, 'measure-length', {
      a: { x: 0, y: 0 },
      b: { x: 10, y: 0 },
      offsetMm: 5,
    })
    for (const value of [0, -5, Number.NaN])
      expect(dimensionValueEdit(document, k.id, value, 'end')).toEqual({
        refusal: DIMENSION_VALUE_MESSAGES.positive,
      })
    const locked = add(
      document,
      'measure-length',
      { a: { x: 0, y: 0 }, b: { x: 10, y: 0 }, offsetMm: 5 },
      { locked: true },
    )
    expect(dimensionValueEdit(document, locked.id, 100, 'end')).toEqual({
      refusal: DIMENSION_VALUE_MESSAGES.locked,
    })
    expect(dimensionValueEdit(document, 'nope', 100, 'end')).toEqual({
      refusal: DIMENSION_VALUE_MESSAGES.unavailable,
    })
  })

  it('never folds a string: the rest shift with the segment, only a vanishing length is refused', () => {
    // Two segments 0 → 10 → 20 with a third that overlaps them: shifting folds its order.
    const document = documentWith(1)
    add(document, 'measure-length', {
      a: { x: 0, y: 0 },
      b: { x: 10, y: 0 },
      offsetMm: 5,
      stringId: 'f',
    })
    const second = add(document, 'measure-length', {
      a: { x: 10, y: 0 },
      b: { x: 20, y: 0 },
      offsetMm: 5,
      stringId: 'f',
    })
    // A tiny value is no fold (the rest shift with it), so only ≤ 0 lengths can fold a string.
    expect('markups' in dimensionValueEdit(document, second.id, 0.01, 'end')).toBe(true)
    expect(dimensionValueEdit(document, second.id, 1e-6, 'end')).toEqual({
      refusal: DIMENSION_VALUE_MESSAGES.positive,
    })
  })
})

describe('dimension value: Angle, Radius, Diameter, Arc length (DE-2)', () => {
  const only = <K extends PdfMeasurementKind>(
    document: PdfDocument,
    id: string,
    value: number,
    moving: 'end' | 'start' = 'end',
  ) => {
    const edit = dimensionValueEdit(document, id, value, moving)
    if ('refusal' in edit) throw new Error(edit.refusal)
    expect(edit.markups).toHaveLength(1)
    return edit.markups[0] as PdfMarkupOfKind<K>
  }

  it('turns an Angle’s second ray about the vertex, the first with Tab, without a scale', () => {
    const document = documentWith(null)
    const angle = add(document, 'measure-angle', {
      vertex: { x: 0, y: 0 },
      a: { x: 10, y: 0 },
      b: { x: 0, y: 20 },
      radiusMm: 8,
    })
    expect(dimensionValue(document, angle)).toMatchObject({
      kind: 'angle',
      value: expect.closeTo(90, 9),
      text: '90.0°',
    })
    const end = only<'measure-angle'>(document, angle.id, 45)
    near(end.geometry.a, { x: 10, y: 0 })
    near(end.geometry.b, { x: 20 * Math.SQRT1_2, y: 20 * Math.SQRT1_2 })
    expect(end.geometry.radiusMm).toBe(8)
    const start = only<'measure-angle'>(document, angle.id, 30, 'start')
    near(start.geometry.b, { x: 0, y: 20 })
    near(start.geometry.a, { x: 10 * Math.cos(Math.PI / 3), y: 10 * Math.sin(Math.PI / 3) })
    // Clockwise from the first ray: the turn keeps its side.
    const clockwise = add(document, 'measure-angle', {
      vertex: { x: 0, y: 0 },
      a: { x: 10, y: 0 },
      b: { x: 0, y: -10 },
      radiusMm: 5,
    })
    near(only<'measure-angle'>(document, clockwise.id, 135).geometry.b, {
      x: -10 * Math.SQRT1_2,
      y: -10 * Math.SQRT1_2,
    })
    const after = applied(document, [end])
    expect(measureValue(after, end as PdfMeasurementMarkup).text.main).toBe('45.0°')
    for (const value of [0, 180, 200, -10])
      expect(dimensionValueEdit(document, angle.id, value, 'end')).toEqual({
        refusal: DIMENSION_VALUE_MESSAGES.angle,
      })
  })

  it('changes a Radius or a Diameter about its center', () => {
    const document = documentWith(48)
    const radius = add(document, 'measure-radius', {
      center: { x: 100, y: 100 },
      radiusMm: 20,
      angleDeg: 30,
    })
    expect(dimensionValue(document, radius).value).toBeCloseTo(960, 6)
    const r = only<'measure-radius'>(document, radius.id, 5 * FT)
    expect(r.geometry).toMatchObject({
      center: { x: 100, y: 100 },
      radiusMm: expect.closeTo((5 * FT) / 48, 6),
      angleDeg: expect.closeTo(30, 6),
    })
    const diameter = add(document, 'measure-diameter', {
      center: { x: 50, y: 50 },
      radiusMm: 10,
      angleDeg: 0,
    })
    expect(dimensionValue(document, diameter).value).toBeCloseTo(960, 6)
    const d = only<'measure-diameter'>(document, diameter.id, 4 * FT, 'start')
    expect(d.geometry.radiusMm).toBeCloseTo((2 * FT) / 48, 6)
    const after = applied(document, [r, d])
    expect(measureValue(after, r as PdfMeasurementMarkup).text.main).toBe('R 5′-0″')
    expect(measureValue(after, d as PdfMeasurementMarkup).text.main).toBe('⌀ 4′-0″')
    expect(dimensionMovingPoint(radius, 'start')).toEqual(dimensionMovingPoint(radius, 'end'))
    const bare = documentWith(null)
    const loose = add(bare, 'measure-radius', { center: { x: 0, y: 0 }, radiusMm: 5, angleDeg: 0 })
    expect(dimensionValueEdit(bare, loose.id, 100, 'end')).toEqual({
      refusal: DIMENSION_VALUE_MESSAGES.notCalibrated,
    })
  })

  it('slides an Arc length’s end along its circle, the start with Tab, up to the full circle', () => {
    const document = documentWith(1)
    // Radius 10, 0° to 90°: 5π mm.
    const arc = add(document, 'measure-arc-length', {
      center: { x: 0, y: 0 },
      radiusMm: 10,
      startDeg: 0,
      sweepDeg: 90,
      offsetMm: 4,
    })
    expect(dimensionValue(document, arc).value).toBeCloseTo(5 * Math.PI, 9)
    // 10π: a half circle.
    const end = only<'measure-arc-length'>(document, arc.id, 10 * Math.PI)
    expect(end.geometry).toMatchObject({
      center: { x: 0, y: 0 },
      radiusMm: 10,
      startDeg: 0,
      sweepDeg: expect.closeTo(180, 9),
      offsetMm: 4,
    })
    // Tab: the end (90°) stays, the start slides back to 315°.
    const start = only<'measure-arc-length'>(document, arc.id, 7.5 * Math.PI, 'start')
    expect(start.geometry.startDeg).toBeCloseTo(315, 9)
    expect(start.geometry.sweepDeg).toBeCloseTo(135, 9)
    near(dimensionMovingPoint(start, 'start'), { x: 10 * Math.SQRT1_2, y: -10 * Math.SQRT1_2 })
    // The full circle is the longest an arc can be.
    expect(
      only<'measure-arc-length'>(document, arc.id, 20 * Math.PI).geometry.sweepDeg,
    ).toBeCloseTo(360, 9)
    expect(dimensionValueEdit(document, arc.id, 21 * Math.PI, 'end')).toEqual({
      refusal: DIMENSION_VALUE_MESSAGES.fullCircle,
    })
    const after = applied(document, [end])
    expect(measureValue(after, end as PdfMeasurementMarkup).quantities!.lengthMm).toBeCloseTo(
      10 * Math.PI,
      9,
    )
  })

  it('refuses a locked Angle', () => {
    const document = documentWith(null)
    const angle = add(
      document,
      'measure-angle',
      { vertex: { x: 0, y: 0 }, a: { x: 10, y: 0 }, b: { x: 0, y: 10 }, radiusMm: 5 },
      { locked: true },
    )
    expect(dimensionValueEdit(document, angle.id, 45, 'end')).toEqual({
      refusal: DIMENSION_VALUE_MESSAGES.locked,
    })
  })
})
