import { describe, expect, it } from 'vitest'
import { splineDataErrors, type SplineData } from '../../model/spline'
import { propertySeeds } from '../../test-support/property-seeds'
import { distance, type Point2 } from '../vec2'
import {
  closestPointOnCurve,
  type CurveSegment,
  curveBounds,
  curvedLoopSignedArea,
  curveLength,
  curveMidpoint,
  curvePointAt,
  flattenCurve,
  intersectCurves,
  mirrorCurve,
  offsetCurveChain,
  reverseCurve,
  splitCurve,
} from './curves'
import {
  splineArcPieceDistance,
  splineClosestPoint,
  splineCurvatureAt,
  splineFromFitPoints,
  splineLength,
  splineMinimumRadius,
  fitWorldSpline,
  splineParameterAtLength,
  splinePointAt,
  splineSegmentIntersections,
  splineSplineIntersections,
  splitSpline,
  splitSplineData,
  worldSpline,
  type WorldSpline,
} from './spline'

const p = (x: number, y: number): Point2 => ({ x, y })

/** A deterministic generator for a seed (mulberry32). */
function random(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Picks along x with random heights: a wavy run of `count` points, 10 m long. */
function randomPicks(seed: number, count = 6): Point2[] {
  const next = random(seed)
  return Array.from({ length: count }, (_, i) =>
    p((i * 10000) / (count - 1) + next() * 400, next() * 3000),
  )
}

/** A sketch spline segment through `points` (ends included). */
function splineSegment(
  points: readonly Point2[],
): CurveSegment & { curve: { kind: 'spline' } & SplineData } {
  return {
    start: points[0],
    end: points[points.length - 1],
    curve: { kind: 'spline', ...splineFromFitPoints(points) },
  }
}

const worldOf = (segment: ReturnType<typeof splineSegment>): WorldSpline =>
  worldSpline(segment.start, segment.end, segment.curve)

const dense = (spline: WorldSpline, count = 4000): Point2[] =>
  Array.from({ length: count + 1 }, (_, i) => splinePointAt(spline, i / count))

const polylineLength = (points: readonly Point2[]) =>
  points.slice(1).reduce((sum, q, i) => sum + distance(points[i], q), 0)

/** The 12 m S-curve of the exploration lab (5 picks). */
const S_CURVE = [p(0, 0), p(3000, 2000), p(6000, 0), p(9000, -2000), p(12000, 0)]

describe('spline fit (SPL3)', () => {
  it('passes through every pick and keeps valid saved data (seed %i)', () => {
    for (const seed of propertySeeds()) {
      const picks = randomPicks(seed)
      const segment = splineSegment(picks)
      expect(splineDataErrors({ ...segment.curve }, 'spline')).toEqual([])
      const world = worldOf(segment)
      for (const pick of picks) expect(splineClosestPoint(world, pick).distance).toBeLessThan(1e-6)
    }
  })
})

describe('splitSpline (knot insertion)', () => {
  it('gives two halves that meet and draw the original (seed %i)', () => {
    for (const seed of propertySeeds()) {
      const next = random(seed + 100)
      const world = worldOf(splineSegment(randomPicks(seed)))
      const u = 0.05 + next() * 0.9
      const [left, right] = splitSpline(world, u)!
      const cut = splinePointAt(world, u)
      expect(distance(splinePointAt(left, 1), cut)).toBeLessThan(1e-9)
      expect(distance(splinePointAt(right, 0), cut)).toBeLessThan(1e-9)
      for (let i = 0; i <= 20; i += 1) {
        const v = i / 20
        expect(distance(splinePointAt(left, v), splinePointAt(world, v * u))).toBeLessThan(1e-6)
        expect(
          distance(splinePointAt(right, v), splinePointAt(world, u + v * (1 - u))),
        ).toBeLessThan(1e-6)
      }
      expect(splineLength(left) + splineLength(right)).toBeCloseTo(splineLength(world), 6)
    }
  })

  it('splits saved data into valid halves in their own chord frames, with fit points shared out', () => {
    const segment = splineSegment(S_CURVE)
    const world = worldOf(segment)
    const u = splineClosestPoint(world, p(4500, 1000)).u
    const split = splitSplineData(segment.start, segment.end, segment.curve, u)!
    for (const half of [split.first, split.second])
      expect(splineDataErrors({ ...half }, 'spline')).toEqual([])
    const first = worldSpline(segment.start, split.point, split.first)
    const second = worldSpline(split.point, segment.end, split.second)
    expect(distance(splinePointAt(first, 0.5), splinePointAt(world, u / 2))).toBeLessThan(1e-6)
    expect(distance(splinePointAt(second, 0.5), splinePointAt(world, (1 + u) / 2))).toBeLessThan(
      1e-6,
    )
    // Fit points 3000,2000 before the cut; 6000,0 and 9000,-2000 after it.
    expect(split.first.fitPoints).toHaveLength(1)
    expect(split.second.fitPoints).toHaveLength(2)
    expect([split.first.endTangent, split.second.startTangent]).toEqual([true, true])
    expect(split.first.startTangent).toBeUndefined()
  })

  it('splitCurve keeps a spline a spline, and refuses outside (0, 1)', () => {
    const segment = splineSegment(S_CURVE)
    const pieces = splitCurve(segment, 0.3)!
    expect(pieces.map((piece) => piece.curve?.kind)).toEqual(['spline', 'spline'])
    expect(distance(pieces[0].end, pieces[1].start)).toBe(0)
    expect(curveLength(pieces[0]) + curveLength(pieces[1])).toBeCloseTo(curveLength(segment), 6)
    expect(splitCurve(segment, 0)).toBeNull()
    expect(splitCurve(segment, 1)).toBeNull()
  })
})

describe('spline measures', () => {
  it('length matches a dense polyline (seed %i)', () => {
    for (const seed of propertySeeds()) {
      const world = worldOf(splineSegment(randomPicks(seed)))
      expect(Math.abs(splineLength(world) - polylineLength(dense(world, 20000)))).toBeLessThan(1e-3)
    }
  })

  it('puts the midpoint halfway by length, not at half the parameter', () => {
    const picks = [p(0, 0), p(300, 200), p(600, 0), p(6000, 0)]
    const segment = splineSegment(picks)
    const world = worldOf(segment)
    const mid = curveMidpoint(segment)
    const u = splineClosestPoint(world, mid).u
    expect(splineLength(world, 0, u)).toBeCloseTo(splineLength(world) / 2, 4)
  })

  it('finds the closest point at least as well as dense sampling (seed %i)', () => {
    for (const seed of propertySeeds()) {
      const next = random(seed + 7)
      const world = worldOf(splineSegment(randomPicks(seed)))
      const samples = dense(world, 20000)
      for (let k = 0; k < 10; k += 1) {
        const q = p(-1000 + next() * 12000, -2000 + next() * 7000)
        const brute = Math.min(...samples.map((s) => distance(s, q)))
        const found = splineClosestPoint(world, q)
        expect(found.distance).toBeLessThanOrEqual(brute + 1e-9)
        expect(found.distance).toBeGreaterThan(brute - 1e-2)
        expect(distance(found.point, splinePointAt(world, found.u))).toBeLessThan(1e-9)
      }
    }
  })

  it('has exact bounds containing every sample and touched by them (seed %i)', () => {
    for (const seed of propertySeeds()) {
      const segment = splineSegment(randomPicks(seed))
      const bounds = curveBounds(segment)
      const samples = dense(worldOf(segment), 20000)
      const xs = samples.map((s) => s.x),
        ys = samples.map((s) => s.y)
      expect(Math.min(...xs)).toBeGreaterThanOrEqual(bounds.minX - 1e-9)
      expect(Math.max(...xs)).toBeLessThanOrEqual(bounds.maxX + 1e-9)
      expect(Math.min(...ys) - bounds.minY).toBeLessThan(1e-3)
      expect(bounds.maxY - Math.max(...ys)).toBeLessThan(1e-3)
    }
  })

  it('gives a closed loop of two splines the area of its fine polygon', () => {
    const a = splineSegment([p(0, 0), p(2000, -800), p(5000, 300), p(8000, 0)])
    const b = splineSegment([p(8000, 0), p(6000, 3000), p(2500, 2000), p(0, 0)])
    const exact = curvedLoopSignedArea([a, b])
    const ring = [a.start, ...flattenCurve(a, 1e-3, 1e6), ...flattenCurve(b, 1e-3, 1e6)]
    let shoelace = 0
    for (let i = 0; i < ring.length - 1; i += 1)
      shoelace += (ring[i].x * ring[i + 1].y - ring[i + 1].x * ring[i].y) / 2
    expect(exact).toBeGreaterThan(0)
    expect(Math.abs(exact - shoelace) / exact).toBeLessThan(1e-6)
  })

  it('finds the tightest radius that dense sampling finds (seed %i)', () => {
    for (const seed of propertySeeds()) {
      const world = worldOf(splineSegment(randomPicks(seed)))
      let brute = Infinity
      for (let i = 0; i <= 20000; i += 1)
        brute = Math.min(brute, 1 / Math.abs(splineCurvatureAt(world, i / 20000)))
      const tightest = splineMinimumRadius(world)!
      expect(tightest.radiusMm).toBeLessThanOrEqual(brute * (1 + 1e-9))
      // A real radius of the curve (dense sampling can step over a sharp peak at a knot).
      expect(tightest.radiusMm).toBeCloseTo(1 / Math.abs(splineCurvatureAt(world, tightest.u)), 6)
      expect(tightest.radiusMm).toBeGreaterThan(brute * (1 - 1e-3))
      expect(distance(tightest.point, splinePointAt(world, tightest.u))).toBeLessThan(1e-9)
    }
  })

  it('finds the tightest point at a wiggle', () => {
    // A tighter wiggle somewhere makes a tighter radius.
    const wiggle = splineMinimumRadius(
      worldOf(splineSegment([p(0, 0), p(1200, 0), p(1450, 250), p(1700, 0), p(3000, 0)])),
    )!
    expect(wiggle.radiusMm).toBeLessThan(250)
    expect(wiggle.point.x).toBeGreaterThan(1200)
    expect(wiggle.point.x).toBeLessThan(1700)
  })
})

/** Crossings of two polylines (brute force). */
function polylineCrossings(a: readonly Point2[], b: readonly Point2[]): number {
  let count = 0
  const side = (o: Point2, q: Point2, r: Point2) =>
    (q.x - o.x) * (r.y - o.y) - (q.y - o.y) * (r.x - o.x)
  for (let i = 0; i < a.length - 1; i += 1)
    for (let j = 0; j < b.length - 1; j += 1) {
      const d1 = side(a[i], a[i + 1], b[j]),
        d2 = side(a[i], a[i + 1], b[j + 1]),
        d3 = side(b[j], b[j + 1], a[i]),
        d4 = side(b[j], b[j + 1], a[i + 1])
      if (d1 * d2 < 0 && d3 * d4 < 0) count += 1
    }
  return count
}

describe('spline intersections', () => {
  it('meets a line where the curve crosses it (seed %i)', () => {
    for (const seed of propertySeeds()) {
      const world = worldOf(splineSegment(randomPicks(seed)))
      const from = p(-500, 1500),
        to = p(10900, 1400)
      const hits = splineSegmentIntersections(world, from, to, 1e-7)
      expect(hits.length).toBe(polylineCrossings(dense(world, 4000), [from, to]))
      for (const hit of hits) {
        expect(distance(splinePointAt(world, hit.t), hit.point)).toBeLessThan(1e-6)
        expect(
          distance(
            { x: from.x + (to.x - from.x) * hit.u, y: from.y + (to.y - from.y) * hit.u },
            hit.point,
          ),
        ).toBeLessThan(1e-6)
      }
    }
  })

  it('meets another spline where they cross (seed %i)', () => {
    for (const seed of propertySeeds()) {
      const a = worldOf(splineSegment(randomPicks(seed)))
      const b = worldOf(splineSegment(randomPicks(seed + 50).map((q) => p(q.x, 3000 - q.y))))
      const hits = splineSplineIntersections(a, b, 1e-7)
      expect(hits.length).toBe(polylineCrossings(dense(a, 3000), dense(b, 3000)))
      for (const hit of hits) {
        expect(distance(splinePointAt(a, hit.t), hit.point)).toBeLessThan(1e-6)
        expect(distance(splinePointAt(b, hit.u), hit.point)).toBeLessThan(1e-6)
      }
    }
  })

  it('reports spline crossings with an arc and the shared end of two joined splines', () => {
    const spline = splineSegment(S_CURVE)
    const arc: CurveSegment = {
      start: p(6000, -3000),
      end: p(6000, 3000),
      curve: { kind: 'arc', bulge: 0.4 },
    }
    const result = intersectCurves(spline, arc)
    expect(result.overlap).toBe(false)
    expect(result.hits.length).toBeGreaterThan(0)
    for (const hit of result.hits) {
      expect(closestPointOnCurve(spline, hit.point).distance).toBeLessThan(1e-6)
      expect(closestPointOnCurve(arc, hit.point).distance).toBeLessThan(1e-6)
    }
    const [first, second] = splitCurve(spline, 0.4)!
    const joined = intersectCurves(first, second)
    expect(joined.overlap).toBe(false)
    expect(joined.hits).toHaveLength(1)
    expect(distance(joined.hits[0].point, first.end)).toBeLessThan(1e-6)
    // A spline against itself overlaps.
    expect(intersectCurves(spline, { ...spline }).overlap).toBe(true)
  })
})

describe('offsetCurveChain (SPL7, SPL-Q11)', () => {
  it('offsets the S-curve by %i mm as arcs within 0.1 mm', () => {
    for (const offset of [100, -100, 250, -250]) {
      const segment = splineSegment(S_CURVE)
      const world = worldOf(segment)
      const pieces = offsetCurveChain(segment, offset)!
      expect(pieces.every((piece) => piece.curve === undefined || piece.curve.kind === 'arc')).toBe(
        true,
      )
      for (let i = 1; i < pieces.length; i += 1) expect(pieces[i].start).toEqual(pieces[i - 1].end)
      const gap = (q: Point2) =>
        Math.min(
          ...pieces.map((piece) =>
            splineArcPieceDistance(
              {
                start: piece.start,
                end: piece.end,
                bulge: piece.curve?.kind === 'arc' ? piece.curve.bulge : 0,
              },
              q,
            ),
          ),
        )
      // Every point of the true offset lies within the tolerance of the arcs…
      for (let i = 0; i <= 2000; i += 1) {
        const u = i / 2000
        const point = splinePointAt(world, u)
        const ahead = splinePointAt(world, Math.min(1, u + 1e-7)),
          behind = splinePointAt(world, Math.max(0, u - 1e-7))
        const size = distance(ahead, behind)
        const target = p(
          point.x - ((ahead.y - behind.y) / size) * offset,
          point.y + ((ahead.x - behind.x) / size) * offset,
        )
        expect(gap(target)).toBeLessThan(0.1)
      }
      // …and every point of the arcs lies at the distance from the spline.
      for (const piece of pieces)
        for (const t of [0.25, 0.5, 0.75])
          expect(
            Math.abs(splineClosestPoint(world, curvePointAt(piece, t)).distance - Math.abs(offset)),
          ).toBeLessThan(0.1)
    }
  })

  it('refuses where the spline is tighter than the distance', () => {
    const bend = splineSegment([p(0, 0), p(1200, 0), p(1450, 250), p(1700, 0), p(3000, 0)])
    const tightest = splineMinimumRadius(worldOf(bend))!.radiusMm
    expect(tightest).toBeLessThan(300)
    // Over the hump (turning clockwise) the inside is to the right of the direction.
    expect(offsetCurveChain(bend, -300)).toBeNull()
    expect(offsetCurveChain(bend, 20)).not.toBeNull()
  })

  it('offsets a line or an arc as one piece', () => {
    expect(offsetCurveChain({ start: p(0, 0), end: p(1000, 0) }, 10)).toEqual([
      { start: p(0, 10), end: p(1000, 10) },
    ])
    expect(
      offsetCurveChain({ start: p(0, 0), end: p(1000, 0), curve: { kind: 'arc', bulge: 0.5 } }, 10),
    ).toHaveLength(1)
  })
})

describe('spline reverse and mirror (SPL6)', () => {
  const segment = splineSegment([p(0, 0), p(1000, 900), p(1800, -200), p(4000, 300)])

  it('reverses to the same points walked backward, and back again', () => {
    const backward = { start: segment.end, end: segment.start, curve: reverseCurve(segment.curve) }
    for (const t of [0, 0.13, 0.5, 0.77, 1])
      expect(distance(curvePointAt(backward, 1 - t), curvePointAt(segment, t))).toBeLessThan(1e-9)
    const twice = reverseCurve(reverseCurve(segment.curve))
    twice.knots.forEach((k, i) => expect(k).toBeCloseTo(segment.curve.knots[i], 12))
    twice.controlPoints.forEach((q, i) =>
      expect(distance(q, segment.curve.controlPoints[i])).toBeLessThan(1e-12),
    )
  })

  it('mirrors to the reflected points in the same order, unlike a reversal', () => {
    const reflect = (q: Point2) => p(q.x, -q.y)
    const mirrored = {
      start: reflect(segment.start),
      end: reflect(segment.end),
      curve: mirrorCurve(segment.curve),
    }
    for (const t of [0, 0.2, 0.5, 0.9])
      expect(distance(curvePointAt(mirrored, t), reflect(curvePointAt(segment, t)))).toBeLessThan(
        1e-9,
      )
    expect(mirrorCurve(mirrorCurve(segment.curve))).toEqual(segment.curve)
    expect(mirrorCurve(segment.curve)).not.toEqual(reverseCurve(segment.curve))
  })
})

describe('splineParameterAtLength at an interior knot', () => {
  it('returns the knot, not the end, when the length ends exactly at a span join', () => {
    const spline = fitWorldSpline([
      { x: 0, y: 0 },
      { x: 1000, y: 600 },
      { x: 2000, y: 0 },
    ])
    const half = splineLength(spline) / 2
    const u = splineParameterAtLength(spline, half)
    const p = splinePointAt(spline, u)
    expect(p.x).toBeCloseTo(1000, 6)
    expect(p.y).toBeCloseTo(600, 6)
  })
})
