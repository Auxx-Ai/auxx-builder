import { describe, expect, it } from 'vitest'
import { NUMERIC_TOLERANCE_MM as TOL } from '../config/tolerances'
import { trimCorner, trimRetained } from './trim-extend-core'

const h = { start: { x: 0, y: 0 }, end: { x: 80, y: 0 } }
const v = { start: { x: 100, y: -50 }, end: { x: 100, y: 120 } }

describe('trimCorner', () => {
  it('intersects the supporting lines, beyond either segment', () => {
    expect(trimCorner(h, v)).toEqual({ corner: { x: 100, y: 0 } })
    expect(trimCorner(v, h)).toEqual({ corner: { x: 100, y: 0 } })
  })
  it('refuses parallel and collinear lines with a length-scaled tolerance', () => {
    expect(trimCorner(h, { start: { x: 0, y: 10 }, end: { x: 80, y: 10 } })).toEqual({
      refusal: 'parallel',
    })
    expect(trimCorner(h, { start: { x: 200, y: 0 }, end: { x: 300, y: 0 } })).toEqual({
      refusal: 'parallel',
    })
    // |u × v| = 1000 · 1e-8 is within 1e-7 · 1000: still parallel.
    expect(
      trimCorner(
        { start: { x: 0, y: 0 }, end: { x: 1000, y: 0 } },
        {
          start: { x: 0, y: 1 },
          end: { x: 1000, y: 1 + 1e-8 },
        },
      ),
    ).toEqual({ refusal: 'parallel' })
    expect(TOL).toBe(1e-7)
  })
  it('reports an overflowing corner', () => {
    expect(
      trimCorner(
        { start: { x: 0, y: 0 }, end: { x: 1e300, y: 0 } },
        { start: { x: 0, y: 1e300 }, end: { x: 1e300, y: 1e300 + 1e290 } },
      ),
    ).toEqual({ refusal: 'non-finite' })
  })
})

describe('trimRetained', () => {
  const corner = { x: 100, y: 0 }
  it('moves the end on the far side of the corner from the pick', () => {
    expect(trimRetained(h, { x: 10, y: 0 }, corner)).toMatchObject({ moving: 'end' })
    expect(trimRetained(v, { x: 100, y: 60 }, corner)).toMatchObject({ moving: 'start' })
    expect(trimRetained(v, { x: 100, y: -20 }, corner)).toMatchObject({ moving: 'end' })
    expect(trimRetained(h, { x: 10, y: 0 }, corner)).toMatchObject({ picked: 0.125, meeting: 1.25 })
  })
  it('refuses non-finite picks, picks off the segment and picks at the corner, in that order', () => {
    expect(trimRetained(h, { x: Number.NaN, y: 0 }, corner)).toEqual({ refusal: 'non-finite' })
    expect(trimRetained(h, { x: 90, y: 0 }, corner)).toEqual({ refusal: 'off-segment' })
    expect(trimRetained(h, { x: 80 + TOL / 2, y: 0 }, corner)).toMatchObject({ moving: 'end' })
    expect(trimRetained(v, { x: 100, y: 0 }, corner)).toEqual({ refusal: 'at-corner' })
  })
})
