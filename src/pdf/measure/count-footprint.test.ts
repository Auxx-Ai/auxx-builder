/**
 * Sized counts: the footprint helpers, the real quantities of Round and Rectangular counts and the
 * condition columns.
 */
import { describe, expect, it } from 'vitest'
import { defaultMeasurementType, type PdfMeasurementType } from '../model/measurement-type'
import { conditionQuantityDefs } from './condition-quantities'
import {
  countFootprintMeasure,
  countFootprintOf,
  countPointMark,
  countPointRotation,
  countSlotQuantities,
  footprintOutline,
  footprintPerimeter,
  footprintPlanArea,
} from './count-footprint'
import { paperMeasure, realQuantities } from './quantities'

const count = (extra: Partial<PdfMeasurementType> = {}): PdfMeasurementType => ({
  ...defaultMeasurementType('measure-count'),
  ...extra,
})
const round = (extra: Partial<PdfMeasurementType> = {}) =>
  count({ countShape: 'round', countDiameterMm: 400, ...extra })
const rectangular = (extra: Partial<PdfMeasurementType> = {}) =>
  count({ countShape: 'rectangular', countWidthMm: 300, countLengthMm: 600, ...extra })

const points = (n: number) => ({
  kind: 'measure-count' as const,
  geometry: { points: Array.from({ length: n }, (_, i) => ({ x: i * 10, y: 0 })) },
})

describe('count footprints (SC2, SC5)', () => {
  it('reads the footprint of a sized type and none of a Symbol count', () => {
    expect(countFootprintOf(count())).toBeNull()
    expect(countFootprintOf(round())).toEqual({ shape: 'round', diameterMm: 400 })
    expect(countFootprintOf(rectangular())).toEqual({
      shape: 'rectangular',
      widthMm: 300,
      lengthMm: 600,
    })
    // An incomplete size (never valid when saved) is no footprint.
    expect(countFootprintOf(count({ countShape: 'round' }))).toBeNull()
    expect(countFootprintOf({ ...round(), kind: 'measure-area' })).toBeNull()
  })

  it('gives π d² / 4 and π d for Round, w × l and 2 (w + l) for Rectangular', () => {
    expect(footprintPlanArea({ shape: 'round', diameterMm: 400 })).toBeCloseTo(Math.PI * 40_000, 6)
    expect(footprintPerimeter({ shape: 'round', diameterMm: 400 })).toBeCloseTo(Math.PI * 400, 9)
    expect(countFootprintMeasure(rectangular())).toEqual({ areaMm2: 180_000, perimeterMm: 1800 })
    expect(countFootprintMeasure(count())).toBeNull()
  })

  it('draws a rectangle with its width along the rotation (SC13) and a circle at the scale', () => {
    const fp = { shape: 'rectangular' as const, widthMm: 400, lengthMm: 200 }
    const outline = footprintOutline(fp, { x: 10, y: 20 }, Math.PI / 2, 100)
    expect(outline.kind).toBe('polygon')
    if (outline.kind !== 'polygon') return
    // Width 4 paper mm along +Y, length 2 along -X.
    const xs = outline.points.map((p) => p.x)
    const ys = outline.points.map((p) => p.y)
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(2, 9)
    expect(Math.max(...ys) - Math.min(...ys)).toBeCloseTo(4, 9)
    expect(footprintOutline({ shape: 'round', diameterMm: 600 }, { x: 0, y: 0 }, 1, 50)).toEqual({
      kind: 'circle',
      center: { x: 0, y: 0 },
      radiusMm: 6,
    })
  })

  it('reads per-point rotations and marks with their defaults', () => {
    const geometry = {
      points: [
        { x: 0, y: 0 },
        { x: 1, y: 1 },
      ],
      rotations: [0.5, 1],
      marks: ['A', ''],
    }
    expect(countPointRotation(geometry, 0)).toBe(0.5)
    expect(countPointMark(geometry, 0)).toBe('A')
    expect(countPointRotation({ points: geometry.points }, 1)).toBe(0)
    expect(countPointMark({ points: geometry.points }, 1)).toBe('')
  })
})

describe('quantities of sized counts (SC5, SC12)', () => {
  it('multiplies the per-point footprint by the count, with no scale', () => {
    const fp = countFootprintMeasure(rectangular())!
    const q = realQuantities('measure-count', paperMeasure(points(3)), 1, {}, null, fp)
    expect(q.count).toBe(3)
    expect(q.footprintAreaMm2).toBeCloseTo(3 * 180_000, 6)
    expect(q.footprintPerimeterMm).toBeCloseTo(3 * 1800, 9)
    // No Height: no contact area or volume.
    expect(q.contactAreaMm2).toBeUndefined()
    expect(q.volumeMm3).toBeUndefined()
    // The ratio never applies to real sizes.
    expect(realQuantities('measure-count', paperMeasure(points(3)), 48, {}, null, fp)).toEqual(q)
  })

  it('adds contact area and volume with a Height, neat (waste only in the with-waste sums, ST-3)', () => {
    const fp = countFootprintMeasure(round())!
    const q = realQuantities(
      'measure-count',
      paperMeasure(points(3)),
      1,
      { heightMm: 3000, wastePercent: 10 },
      null,
      fp,
    )
    expect(q.count).toBe(3)
    expect(q.footprintAreaMm2).toBeCloseTo(3 * Math.PI * 40_000, 4)
    expect(q.contactAreaMm2).toBeCloseTo(3 * Math.PI * 400 * 3000, 3)
    expect(q.volumeMm3).toBeCloseTo(3 * Math.PI * 40_000 * 3000, 0)
  })

  it('leaves a Symbol count as before', () => {
    const q = realQuantities('measure-count', paperMeasure(points(2)), 1, { heightMm: 3000 })
    expect(q).toEqual({ count: 2 })
  })
})

describe('the columns of sized count conditions (SC6)', () => {
  const labels = (type: PdfMeasurementType) =>
    conditionQuantityDefs(type).map((def) => `${def.number}:${def.label}:${def.scaled}`)

  it('keeps Count only for a Symbol count', () => {
    expect(labels(count())).toEqual(['1:Count:false'])
    expect(countSlotQuantities(count())).toBeNull()
  })

  it('defaults to Footprint area and Perimeter, or Contact area and Volume with a Height', () => {
    expect(labels(round())).toEqual([
      '1:Count:false',
      '2:Footprint area:false',
      '3:Perimeter:false',
    ])
    expect(labels(rectangular({ quantities: { heightMm: 3000 } }))).toEqual([
      '1:Count:false',
      '2:Contact area:false',
      '3:Volume:false',
    ])
  })

  it('shows the condition’s own choice in slots 2 and 3', () => {
    const type = round({ countQuantities: ['volume', 'footprint-area'] })
    expect(labels(type)).toEqual(['1:Count:false', '2:Volume:false', '3:Footprint area:false'])
    const [, two, three] = conditionQuantityDefs(type)
    const q = { count: 2, footprintAreaMm2: 5, volumeMm3: 7 }
    expect(two.pick(q)).toBe(7)
    expect(three.pick(q)).toBe(5)
    expect(two.quantity).toBe('volume')
    expect(three.quantity).toBe('area')
  })
})
