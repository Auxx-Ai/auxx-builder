/** Saved splines in the chord frame. */
import { describe, expect, it } from 'vitest'
import {
  isSplineData,
  mirrorSplineData,
  reverseSplineData,
  type SplineData,
  splineDataErrors,
} from './spline'

/** A five-point spline with one interior knot, two fit points and a start tangent. */
const spline = (): SplineData => ({
  knots: [0, 0, 0, 0, 0.3, 1, 1, 1, 1],
  controlPoints: [
    { x: 0, y: 0 },
    { x: 0.1, y: 0.4 },
    { x: 0.5, y: -0.2 },
    { x: 0.85, y: 0.1 },
    { x: 1, y: 0 },
  ],
  fitPoints: [
    { x: 0.3, y: 0.15 },
    { x: 0.7, y: -0.05 },
  ],
  startTangent: true,
})
/** Every number of `data`, in order (the round trips are exact up to float rounding). */
const numbers = (data: SplineData) => [
  ...data.knots,
  ...[...data.controlPoints, ...(data.fitPoints ?? [])].flatMap((p) => [p.x, p.y]),
]
const errorsOf = (change: Record<string, unknown>) =>
  splineDataErrors({ ...spline(), ...change }, 'Line')

describe('splineDataErrors', () => {
  it('accepts a clamped cubic with or without fit points and tangent flags', () => {
    expect(splineDataErrors({ ...spline() }, 'Line')).toEqual([])
    const { fitPoints: _, startTangent: __, ...bare } = spline()
    expect(splineDataErrors(bare, 'Line')).toEqual([])
    expect(errorsOf({ endTangent: true })).toEqual([])
  })

  it('refuses knots that are not clamped, ordered, strictly interior or of the right count', () => {
    for (const knots of [
      [0, 0, 0, 0, 1, 1, 1, 1], // one short for five control points
      [0, 0, 0, 0, 0.3, 0.6, 1, 1, 1, 1], // one too many
      [0, 0, 0, 0.1, 0.3, 1, 1, 1, 1], // start not clamped
      [0, 0, 0, 0, 0.3, 0.9, 1, 1, 1], // end not clamped
      [0, 0, 0, 0, 0, 1, 1, 1, 1], // an interior knot on an end: an empty span
      [0, 0, 0, 0, 1.2, 1, 1, 1, 1], // decreasing
      [0, 0, 0, 0, Number.NaN, 1, 1, 1, 1],
      [-1, -1, -1, -1, 0.3, 1, 1, 1, 1], // not from 0
    ])
      expect(errorsOf({ knots }), JSON.stringify(knots)).toEqual(['Invalid Line spline knots'])
    expect(errorsOf({ knots: 'uniform' })).toEqual(['Invalid Line spline knots'])
  })

  it('refuses ends away from (0, 0) and (1, 0) in the chord frame', () => {
    const points = spline().controlPoints
    expect(errorsOf({ controlPoints: [{ x: 0, y: 0.01 }, ...points.slice(1)] })).toEqual([
      'Invalid Line spline ends',
    ])
    expect(errorsOf({ controlPoints: [...points.slice(0, -1), { x: 0.99, y: 0 }] })).toEqual([
      'Invalid Line spline ends',
    ])
  })

  it('refuses fewer than four control points or a malformed one, alone', () => {
    const points = spline().controlPoints
    const message = ['Invalid Line spline control points']
    expect(
      splineDataErrors(
        { knots: [0, 0, 0, 1, 1, 1], controlPoints: [points[0], points[2], points[4]] },
        'Line',
      ),
    ).toEqual(message)
    expect(
      errorsOf({ controlPoints: [...points.slice(0, 2), { x: 0.5 }, ...points.slice(3)] }),
    ).toEqual(message)
    expect(
      errorsOf({
        controlPoints: [...points.slice(0, 2), { x: 0.5, y: 0, z: 1 }, ...points.slice(3)],
      }),
    ).toEqual(message)
    expect(errorsOf({ controlPoints: undefined })).toEqual(message)
  })

  it('refuses empty or malformed fit points', () => {
    for (const fitPoints of [[], [{ x: 0.5, y: Number.POSITIVE_INFINITY }], [[0.5, 0]], 'none'])
      expect(errorsOf({ fitPoints }), JSON.stringify(fitPoints)).toEqual([
        'Invalid Line spline fit points',
      ])
  })

  it('refuses tangent flags other than true', () => {
    expect(errorsOf({ startTangent: false })).toEqual(['Invalid Line spline startTangent'])
    expect(errorsOf({ endTangent: 1 })).toEqual(['Invalid Line spline endTangent'])
  })

  it('isSplineData also refuses fields a spline does not have', () => {
    expect(isSplineData({ ...spline(), kind: 'spline' })).toBe(true)
    expect(isSplineData({ ...spline(), degree: 3 })).toBe(false)
  })
})

describe('mirrorSplineData', () => {
  it('negates every y, keeps knots and flags, and stays valid; twice is the original', () => {
    const s = spline()
    const mirrored = mirrorSplineData(s)
    expect(splineDataErrors({ ...mirrored }, 'Line')).toEqual([])
    expect(mirrored.knots).toEqual(s.knots)
    expect(mirrored.startTangent).toBe(true)
    expect(mirrored.controlPoints.map((p) => p.y)).toEqual(s.controlPoints.map((p) => -p.y || 0))
    expect(mirrored.fitPoints!.map((p) => p.x)).toEqual(s.fitPoints!.map((p) => p.x))
    expect(mirrorSplineData(mirrored)).toEqual(s)
    // No -0 enters saved data.
    expect(Object.is(mirrored.controlPoints[0].y, -0)).toBe(false)
  })
})

describe('reverseSplineData', () => {
  it('keeps the data valid and reversing twice gives the original', () => {
    const s = spline()
    const reversed = reverseSplineData(s)
    expect(splineDataErrors({ ...reversed }, 'Line')).toEqual([])
    expect(reversed).not.toEqual(s)
    const twice = reverseSplineData(reversed)
    expect({ ...twice, knots: [], controlPoints: [], fitPoints: [] }).toEqual({
      ...s,
      knots: [],
      controlPoints: [],
      fitPoints: [],
    })
    const expected = numbers(s)
    numbers(twice).forEach((value, index) => expect(value).toBeCloseTo(expected[index], 12))
    expect(numbers(twice)).toHaveLength(expected.length)
  })

  it('runs the same points from the other end and swaps the tangent flags', () => {
    const s = spline()
    const reversed = reverseSplineData(s)
    // The point i from the start is the point i from the end, seen from the other end of the chord.
    const n = s.controlPoints.length
    for (let i = 0; i < n; i++) {
      expect(reversed.controlPoints[i].x).toBeCloseTo(1 - s.controlPoints[n - 1 - i].x, 12)
      expect(reversed.controlPoints[i].y).toBeCloseTo(-s.controlPoints[n - 1 - i].y, 12)
    }
    expect(reversed.knots[4]).toBeCloseTo(1 - s.knots[4], 12)
    expect(reversed.fitPoints![0].x).toBeCloseTo(1 - s.fitPoints![1].x, 12)
    expect(reversed.endTangent).toBe(true)
    expect(reversed).not.toHaveProperty('startTangent')
  })
})
