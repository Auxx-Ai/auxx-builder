import { describe, expect, it } from 'vitest'
import { NUMERIC_TOLERANCE_MM as TOL } from '../config/tolerances'
import { isOctilinear, isParallel, parallelModulo180, samePoint } from './predicates'
import { lineIntersection, samePoint as vec2SamePoint } from './vec2'

const p = (x: number, y: number) => ({ x, y })
const shift = (v: { x: number; y: number }, y: number) => p(v.x, v.y + y)

describe('isParallel', () => {
  it('accepts exact parallels and antiparallels, rejects perpendiculars', () => {
    expect(isParallel(p(10, 0), p(3, 0))).toBe(true)
    expect(isParallel(p(10, 10), p(-2, -2))).toBe(true)
    expect(isParallel(p(10, 0), p(0, 10))).toBe(false)
  })

  it('scales with length: the shorter tip may deviate by the tolerance', () => {
    // Two 1 m walls: tip offset of half / twice the tolerance.
    expect(isParallel(p(1000, 0), p(1000, TOL / 2))).toBe(true)
    expect(isParallel(p(1000, 0), p(1000, TOL * 2))).toBe(false)
    // Long (1 km) against short (10 mm): the 10 mm vector's tip decides.
    expect(isParallel(p(1e6, 0), p(10, TOL / 2))).toBe(true)
    expect(isParallel(p(1e6, 0), p(10, TOL * 2))).toBe(false)
  })

  it('treats sub-millimeter vectors as 1 mm long', () => {
    expect(isParallel(p(1e-3, 0), p(0, 1e-3))).toBe(false)
    expect(isParallel(p(1e-3, 0), p(0, 1e-5))).toBe(true)
    expect(isParallel(p(0, 0), p(5, 7))).toBe(true)
  })

  it('agrees with lineIntersection on near-parallel lines', () => {
    for (const drift of [1e-9, 1e-8, 5e-8, 2e-7, 1e-6, 1e-3])
      for (const span of [1, 100, 1e4, 1e6]) {
        const u = p(span, 0),
          v = p(span, drift)
        expect(isParallel(u, v)).toBe(lineIntersection(p(0, 0), u, p(0, 10), shift(v, 10)) === null)
      }
  })

  it('accepts an explicit tolerance', () => {
    expect(isParallel(p(100, 0), p(100, 0.5), 1)).toBe(true)
    expect(isParallel(p(100, 0), p(100, TOL / 2), 0)).toBe(false)
  })
})

describe('parallelModulo180', () => {
  it('matches the joist rule |sin Δθ| ≤ 1e-7', () => {
    expect(parallelModulo180(0, Math.PI)).toBe(true)
    expect(parallelModulo180(Math.PI / 4, (5 * Math.PI) / 4)).toBe(true)
    expect(parallelModulo180(0, 2 * Math.PI)).toBe(true)
    expect(parallelModulo180(0, Math.PI / 2)).toBe(false)
    expect(parallelModulo180(0, 5e-8)).toBe(true)
    expect(parallelModulo180(0, Math.PI + 5e-8)).toBe(true)
    expect(parallelModulo180(0, 2e-7)).toBe(false)
    expect(parallelModulo180(0, 0.01, 0.1)).toBe(true)
  })
})

describe('samePoint', () => {
  it('is the vec2 predicate', () => {
    expect(samePoint).toBe(vec2SamePoint)
  })
})

describe('isOctilinear', () => {
  it('accepts the eight directions within the absolute tolerance, as the saved-format validator does', () => {
    for (const d of [p(1000, 0), p(0, -1000), p(1000, 1000), p(-1000, 1000), p(TOL / 2, 5000)])
      expect(isOctilinear(d)).toBe(true)
    expect(isOctilinear(p(1000, 1000 + TOL / 2))).toBe(true)
    expect(isOctilinear(p(1000, 1000 + TOL * 2))).toBe(false)
    expect(isOctilinear(p(3000, 1000))).toBe(false)
  })

  it('accepts exact 45° differences on an inch grid that differ by a few ulps', () => {
    // 535 of 1,000 such walls were refused by the exact |dx| === |dy| test.
    const start = p(-400 * 25.4, 211 * 25.4),
      end = p((-400 + 1) * 25.4, (211 - 1) * 25.4),
      d = p(end.x - start.x, end.y - start.y)
    expect(Math.abs(d.x)).not.toBe(Math.abs(d.y))
    expect(isOctilinear(d)).toBe(true)
  })
})
