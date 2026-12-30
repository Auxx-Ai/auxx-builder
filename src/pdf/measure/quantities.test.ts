import { describe, expect, it } from 'vitest'
import {
  bulgedSegmentLength,
  countWithWaste,
  loopSignedArea,
  realQuantities,
  withWaste,
} from './quantities'

const square = [
  { x: 0, y: 0 },
  { x: 10, y: 0 },
  { x: 10, y: 10 },
  { x: 0, y: 10 },
]

describe('quantities', () => {
  it('measures bulged segments and loops in either direction', () => {
    expect(bulgedSegmentLength({ x: 0, y: 0 }, { x: 10, y: 0 })).toBe(10)
    // A quarter arc (bulge tan(π/8)) on a 10 mm chord: r = 10 / √2.
    const quarter = bulgedSegmentLength({ x: 0, y: 0 }, { x: 10, y: 0 }, Math.tan(Math.PI / 8))
    expect(quarter).toBeCloseTo((10 / Math.SQRT2) * (Math.PI / 2), 9)
    expect(loopSignedArea(square)).toBeCloseTo(100, 9)
    expect(loopSignedArea([...square].reverse())).toBeCloseTo(-100, 9)
    // A semicircle bulging out of the square's bottom edge (counterclockwise loop, bulge > 0
    // bows to the right of a → b, outward): 100 + π·25 / 2.
    const bowed = [{ ...square[0], bulge: 1 }, ...square.slice(1)]
    expect(loopSignedArea(bowed)).toBeCloseTo(100 + (Math.PI * 25) / 2, 9)
    // A clockwise loop with the arc bowing outward (bulge < 0): the same area, negative.
    const cw = [
      { x: 10, y: 0, bulge: -1 },
      { x: 0, y: 0 },
      { x: 0, y: 10 },
      { x: 10, y: 10 },
    ]
    expect(Math.abs(loopSignedArea(cw))).toBeCloseTo(100 + (Math.PI * 25) / 2, 9)
  })

  it('rounds a count with waste up, without float noise', () => {
    expect(countWithWaste(10, 10)).toBe(11)
    expect(countWithWaste(7, 10)).toBe(8)
    expect(countWithWaste(7, 0)).toBe(7)
    expect(withWaste(7, true, 10)).toBe(8)
    expect(withWaste(100, false, 5)).toBeCloseTo(105, 9)
  })

  it('takes a Deduct off the Height for wall area and volume, never below 0 (ST-4)', () => {
    const band = { thicknessMm: 600 }
    const q = realQuantities(
      'measure-polylength',
      { lengthMm: 1000 },
      1,
      { heightMm: 900, deductMm: 200 },
      band,
    )
    expect(q.wallAreaMm2).toBeCloseTo(1000 * 700, 6)
    expect(q.volumeMm3).toBeCloseTo(1000 * 600 * 700, 3)
    expect(q.planAreaMm2).toBeCloseTo(1000 * 600, 6)
    const over = realQuantities(
      'measure-polylength',
      { lengthMm: 1000 },
      1,
      { heightMm: 100, deductMm: 200 },
      band,
    )
    expect(over.wallAreaMm2).toBe(0)
    // Without a Height a Deduct gives nothing.
    expect(
      realQuantities('measure-polylength', { lengthMm: 1000 }, 1, { deductMm: 200 }, band),
    ).not.toHaveProperty('wallAreaMm2')
  })

  it('applies the ratio, slope, height and depth; neat, without waste (ST-3)', () => {
    const q = realQuantities('measure-length', { lengthMm: 10 }, 48, {
      slopeRad: Math.PI / 3,
      heightMm: 1000,
      wastePercent: 50,
    })
    expect(q.lengthMm).toBeCloseTo(10 * 48 * 2, 9)
    expect(q.wallAreaMm2).toBeCloseTo(10 * 48 * 2 * 1000, 6)
    // Depth does not apply to a length, height not to an area.
    const a = realQuantities('measure-area', { areaMm2: 1 }, 10, { depthMm: 5, heightMm: 3 })
    expect(a).toEqual({
      areaMm2: 100,
      volumeMm3: 500,
      solidAreaMm2: 100,
      bottomAreaMm2: 100,
      drawnAreaMm2: expect.any(Number),
    })
    // Angles ignore the ratio, slope and waste.
    expect(realQuantities('measure-angle', { angleRad: 1 }, 48, { wastePercent: 10 })).toEqual({
      angleRad: 1,
    })
  })
})
