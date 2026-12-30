import { describe, expect, it } from 'vitest'
import { NUMERIC_TOLERANCE_MM as TOL } from '../config/tolerances'
import * as sketch from './sketch'
import {
  add,
  boundsOf,
  addScaled,
  classifySegments,
  cross,
  distance,
  dot,
  length,
  lerp,
  lineIntersection,
  locatePointInPolygon,
  midpoint,
  orientation,
  perpendicular,
  pointInPolygon,
  pointLineDistance,
  pointPolylineDistance,
  pointSegmentDistance,
  polygonPerimeter,
  projectPointOnSegment,
  quantize,
  samePoint,
  scale,
  signedArea,
  sub,
  turn,
  unit,
} from './vec2'

const p = (x: number, y: number) => ({ x, y })
const LONG = 1e6 // 1 km, well beyond any garage
const SHORT = 1e-3 // 1 µm, above the 1e-7 mm tolerance

describe('vec2 vector operations', () => {
  it('basic arithmetic', () => {
    expect(sub(p(5, 7), p(2, 3))).toEqual(p(3, 4))
    expect(add(p(5, 7), p(2, 3))).toEqual(p(7, 10))
    expect(scale(p(2, -3), 2.5)).toEqual(p(5, -7.5))
    expect(dot(p(1, 2), p(3, 4))).toBe(11)
    expect(cross(p(1, 0), p(0, 1))).toBe(1)
    expect(cross(p(0, 1), p(1, 0))).toBe(-1)
    expect(length(p(3, 4))).toBe(5)
    expect(distance(p(1, 1), p(4, 5))).toBe(5)
    expect(perpendicular(p(3, 4))).toEqual(p(-4, 3))
    expect(cross(p(3, 4), perpendicular(p(3, 4)))).toBe(25)
  })

  it('samePoint uses an absolute millimeter tolerance', () => {
    expect(samePoint(p(0, 0), p(TOL, 0))).toBe(true)
    expect(samePoint(p(0, 0), p(TOL * 2, 0))).toBe(false)
    expect(samePoint(p(LONG, LONG), p(LONG + TOL / 2, LONG))).toBe(true)
    expect(samePoint(p(0, 0), p(0.5, 0), 1)).toBe(true)
  })

  it('is the implementation re-exported by the sketch module', () => {
    expect(sketch.sub).toBe(sub)
    expect(sketch.classifySegments).toBe(classifySegments)
    expect(sketch.samePoint).toBe(samePoint)
    expect(sketch.SKETCH_TOLERANCE_MM).toBe(TOL)
  })
})

describe('vec2 midpoint and unit', () => {
  it('returns the midpoint of two points', () => {
    expect(midpoint(p(0, 0), p(4, -2))).toEqual(p(2, -1))
  })

  it('normalises a vector and has no direction for the zero vector', () => {
    expect(unit(p(3, 4))).toEqual(p(0.6, 0.8))
    expect(unit(p(0, 0))).toBeNull()
  })

  it('compares the length with the caller threshold using greater-than', () => {
    expect(unit(p(1e-7, 0), 1e-7)).toBeNull()
    expect(unit(p(2e-7, 0), 1e-7)).toEqual(p(1, 0))
  })
})

describe('vec2 line and segment primitives', () => {
  it('orientation on long, short and degenerate bases', () => {
    expect(orientation(p(0, 0), p(LONG, 0), p(LONG / 2, 1e-3))).toBe(1)
    expect(orientation(p(0, 0), p(LONG, 0), p(LONG / 2, -1e-3))).toBe(-1)
    expect(orientation(p(0, 0), p(LONG, 0), p(LONG / 2, TOL / 2))).toBe(0)
    expect(orientation(p(0, 0), p(SHORT, 0), p(SHORT / 2, SHORT))).toBe(1)
    expect(orientation(p(0, 0), p(TOL / 2, 0), p(0, 100))).toBe(0)
  })

  it('point-line distance, including a zero-length base', () => {
    expect(pointLineDistance(p(5, 3), p(0, 0), p(10, 0))).toBe(3)
    expect(pointLineDistance(p(50, 3), p(0, 0), p(10, 0))).toBe(3)
    expect(pointLineDistance(p(3, 4), p(0, 0), p(0, 0))).toBe(5)
  })

  it('projection clamps to the segment and reports the line parameter', () => {
    expect(projectPointOnSegment(p(-5, 2), p(0, 0), p(10, 0))).toEqual({
      point: p(0, 0),
      t: 0,
      lineT: -0.5,
      distance: Math.hypot(5, 2),
    })
    expect(projectPointOnSegment(p(1, 1), p(2, 2), p(2, 2))).toMatchObject({ t: 0, lineT: 0 })
    expect(pointSegmentDistance(p(LONG / 2, 7), p(0, 0), p(LONG, 0))).toBe(7)
    expect(pointSegmentDistance(p(SHORT * 2, 0), p(0, 0), p(SHORT, 0))).toBeCloseTo(SHORT, 12)
  })

  it('line intersection for long, short and near-parallel lines', () => {
    expect(lineIntersection(p(0, 0), p(LONG, 0), p(LONG / 2, -LONG), p(LONG / 2, LONG))).toEqual({
      point: p(LONG / 2, 0),
      t: 0.5,
      u: 0.5,
    })
    const short = lineIntersection(p(0, 0), p(SHORT, 0), p(5, -SHORT), p(5, SHORT))
    expect(short?.point.x).toBeCloseTo(5, 9)
    expect(short?.point.y).toBe(0)
    // Lateral drift of 1e-8 mm over 1 m is within tolerance: parallel.
    expect(lineIntersection(p(0, 0), p(1000, 0), p(0, 10), p(1000, 10 + 1e-8))).toBeNull()
    // 1e-3 mm over 1 m is not: the lines meet far away.
    const far = lineIntersection(p(0, 0), p(1000, 0), p(0, 10), p(1000, 10 - 1e-3))
    expect(far?.point.x).toBeCloseTo(1e7, -1)
    expect(lineIntersection(p(0, 0), p(10, 0), p(20, 0), p(30, 0))).toBeNull()
    // A zero tolerance only rejects exact parallels.
    expect(lineIntersection(p(0, 0), p(1000, 0), p(0, 10), p(1000, 10 + 1e-8), 0)).not.toBeNull()
  })

  it('classifies crossing, touching, overlap and disjoint segments', () => {
    expect(classifySegments(p(0, 0), p(10, 10), p(0, 10), p(10, 0))).toEqual({
      kind: 'crossing',
      point: p(5, 5),
    })
    expect(classifySegments(p(0, 0), p(10, 0), p(10, 0), p(10, 10))).toEqual({
      kind: 'touching',
      points: [p(10, 0)],
    })
    // Long, almost collinear: overlap ends are measured on the longer segment's axis.
    const overlap = classifySegments(p(0, 0), p(LONG, 0), p(LONG / 4, 0), p(LONG * 2, TOL / 2))
    expect(overlap.kind).toBe('overlap')
    if (overlap.kind === 'overlap') {
      expect(samePoint(overlap.points[0], p(LONG / 4, 0))).toBe(true)
      expect(samePoint(overlap.points[1], p(LONG, 0))).toBe(true)
    }
    expect(classifySegments(p(0, 0), p(10, 0), p(0, 1), p(10, 1))).toEqual({ kind: 'disjoint' })
    expect(classifySegments(p(0, 0), p(10, 0), p(5, 0), p(5, TOL / 2))).toEqual({
      kind: 'touching',
      points: [p(5, 0)],
    })
    expect(
      classifySegments(p(0, 0), p(SHORT, 0), p(SHORT / 2, -SHORT), p(SHORT / 2, SHORT)),
    ).toMatchObject({ kind: 'crossing' })
  })

  it('polygon area, perimeter and point location', () => {
    const square = [p(0, 0), p(LONG, 0), p(LONG, LONG), p(0, LONG)]
    expect(signedArea(square)).toBe(LONG * LONG)
    expect(signedArea([...square].reverse())).toBe(-LONG * LONG)
    expect(polygonPerimeter(square)).toBe(4 * LONG)
    expect(pointInPolygon(p(LONG / 2, LONG / 2), square)).toBe(true)
    expect(pointInPolygon(p(-1, LONG / 2), square)).toBe(false)
    expect(locatePointInPolygon(p(LONG, LONG / 2 + 1), square)).toBe('boundary')
    expect(locatePointInPolygon(p(LONG - SHORT, LONG / 2), square)).toBe('inside')
    expect(locatePointInPolygon(p(LONG + SHORT, LONG / 2), square)).toBe('outside')
  })
})

describe('quantize', () => {
  it('matches the placement grid formula and leaves clean decimals unchanged', () => {
    for (const v of [0, 6075, -678.25, 1234.5, 0.000001, 98765.4321, 1e6 + 0.5])
      expect(quantize(v)).toBe(Math.round(v * 1e6) / 1e6)
    for (const v of [6075, -678.25, 98765.4321, 25.4]) expect(quantize(v)).toBe(v)
  })

  it('removes drift below half a grid step and normalises negative zero', () => {
    expect(3 * 25.4).not.toBe(76.2)
    expect(quantize(3 * 25.4)).toBe(76.2)
    expect(quantize(1234.5 + 1e-11)).toBe(1234.5)
    expect(Object.is(quantize(-1e-9), 0)).toBe(true)
    expect(quantize(0.04, 0.1)).toBe(0)
    expect(quantize(1.26, 0.1)).toBe(1.3)
  })
})

describe('turn, lerp and addScaled', () => {
  const samples = [
    p(0, 0),
    p(1, 0),
    p(0.1, 0.2),
    p(-678.25, 1234.5),
    p(98765.4321, -0.000001),
    p(LONG, LONG / 3),
    p(1 / 3, 2 / 7),
  ]

  it("turn is the three-point cross product in the local copies' operation order", () => {
    for (const a of samples)
      for (const b of samples)
        for (const c of samples) {
          expect(Object.is(turn(a, b, c), cross(sub(b, a), sub(c, a)))).toBe(true)
          expect(
            Object.is(turn(a, b, c), (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)),
          ).toBe(true)
        }
    expect(turn(p(0, 0), p(1, 0), p(0, 1))).toBe(1)
    expect(turn(p(0, 0), p(1, 0), p(0, -1))).toBe(-1)
    expect(turn(p(0, 0), p(1, 0), p(5, 0))).toBe(0)
  })

  it('lerp is a + (b - a) * t, unclamped', () => {
    for (const a of samples)
      for (const b of samples)
        for (const t of [0, 1, 0.5, 0.1, 1 / 3, -0.25, 1.75]) {
          const r = lerp(a, b, t)
          expect(Object.is(r.x, a.x + (b.x - a.x) * t)).toBe(true)
          expect(Object.is(r.y, a.y + (b.y - a.y) * t)).toBe(true)
        }
    expect(lerp(p(1, 2), p(3, 6), 0.5)).toEqual(p(2, 4))
    expect(lerp(p(1, 2), p(3, 6), 2)).toEqual(p(5, 10))
  })

  it('addScaled is a + u * t, the same as add(a, scale(u, t))', () => {
    for (const a of samples)
      for (const u of samples)
        for (const t of [0, 1, 0.1, 1 / 3, -2.5, 1234.5]) {
          const r = addScaled(a, u, t)
          expect(Object.is(r.x, a.x + u.x * t)).toBe(true)
          expect(Object.is(r.y, a.y + u.y * t)).toBe(true)
          expect(r).toEqual(add(a, scale(u, t)))
        }
  })
})

describe('polyline distance and bounds', () => {
  it('measures to the nearest segment of an open polyline', () => {
    const line = [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 10 },
    ]
    expect(pointPolylineDistance({ x: 5, y: 3 }, line)).toBe(3)
    expect(pointPolylineDistance({ x: 13, y: 5 }, line)).toBe(3)
    expect(pointPolylineDistance({ x: 3, y: 4 }, [{ x: 0, y: 0 }])).toBe(5)
    expect(pointPolylineDistance({ x: 0, y: 0 }, [])).toBe(Infinity)
  })

  it('bounds points', () => {
    expect(
      boundsOf([
        { x: 2, y: -1 },
        { x: -3, y: 4 },
      ]),
    ).toEqual({ x: -3, y: -1, width: 5, height: 5 })
    expect(boundsOf([])).toEqual({ x: 0, y: 0, width: 0, height: 0 })
  })
})
