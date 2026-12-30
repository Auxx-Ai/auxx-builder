import { describe, expect, it } from 'vitest'
import {
  angleSectorAt,
  arcLengthDimensionArc,
  arcLengthOffsetAt,
  bulgeForArcLength,
  isArcMeasure,
  isCircleChain,
  measureArc,
  measureSectorAngle,
  radialLeader,
  radialLeaderAngle,
  radialValueMm,
  type ArcMeasure,
} from './measures'
import { curveLength } from './sketch/curves'

const deg = (radians: number) => (radians * 180) / Math.PI
const start = { x: 0, y: 0 },
  end = { x: 1000, y: 0 }

function arc(bulge: number, circle = false): ArcMeasure {
  const m = measureArc({ start, end, curve: { kind: 'arc', bulge } }, circle)
  if (!isArcMeasure(m)) throw new Error('no arc')
  return m
}

describe('shared curve measures', () => {
  it('reads radius, diameter and arc length of an arc as curveLength does (DT06)', () => {
    const m = arc(0.5)
    const length = curveLength({ start, end, curve: { kind: 'arc', bulge: 0.5 } })
    expect(m.arcLengthMm).toBeCloseTo(length, 9)
    // bulge 0.5: radius = c (1 + b²) / 4b = 1000 · 1.25 / 2.
    expect(m.radiusMm).toBeCloseTo(625, 9)
    expect(radialValueMm(m, 'radius')).toBeCloseTo(625, 9)
    expect(radialValueMm(m, 'diameter')).toBeCloseTo(1250, 9)
    expect(m.circle).toBe(false)
  })

  it('measures a circle whole: circumference from one of its two halves', () => {
    const m = arc(1, true)
    expect(m.radiusMm).toBeCloseTo(500, 9)
    expect(m.arcLengthMm).toBeCloseTo(1000 * Math.PI, 9)
    expect(
      isCircleChain({
        closed: true,
        vertices: [{ curve: { kind: 'arc', bulge: 1 } }, { curve: { kind: 'arc', bulge: 1 } }],
      }),
    ).toBe(true)
    expect(
      isCircleChain({
        closed: true,
        vertices: [{ curve: { kind: 'arc', bulge: 1 } }, { curve: { kind: 'arc', bulge: -1 } }],
      }),
    ).toBe(false)
  })

  it('refuses a half-ellipse and a straight segment', () => {
    expect(
      measureArc({ start, end, curve: { kind: 'half-ellipse', ratio: 0.5, side: 1 } }, false),
    ).toEqual({ failure: 'half-ellipse' })
    expect(measureArc({ start, end }, false)).toEqual({ failure: 'straight' })
  })

  it('places a radial leader within an arc and all round a circle', () => {
    const m = arc(0.5)
    const at = radialLeader(m, 10)
    expect(at.angle).toBeCloseTo(m.halfSweep, 12)
    expect(radialLeaderAngle(m, at.point)).toBeCloseTo(m.halfSweep, 9)
    const circle = arc(1, true)
    const back = radialLeader(circle, 3)
    expect(back.angle).toBe(3)
    expect(radialLeaderAngle(circle, back.point)).toBeCloseTo(3, 9)
  })

  it('offsets the arc-length dimension arc, positive away from the centre', () => {
    const m = arc(0.5)
    const out = { x: m.center.x, y: m.center.y - m.radiusMm - 200 }
    expect(arcLengthOffsetAt(m, out)).toBeCloseTo(200, 9)
    const drawn = arcLengthDimensionArc(m, 200)!
    expect(drawn.radiusMm).toBeCloseTo(m.radiusMm + 200, 9)
    expect(drawn.sweep).toBe(m.sweep)
    expect(arcLengthDimensionArc(m, -m.radiusMm)).toBeNull()
    expect(Math.abs(arcLengthDimensionArc(arc(1, true), 0)!.sweep)).toBeCloseTo(2 * Math.PI, 12)
  })

  it('solves the bulge for a typed arc length between the chord and a half circle (DT08)', () => {
    const length = curveLength({ start, end, curve: { kind: 'arc', bulge: 0.3 } })
    expect(bulgeForArcLength(start, end, length, 1)).toBeCloseTo(0.3, 9)
    expect(bulgeForArcLength(start, end, length, -1)).toBeCloseTo(-0.3, 9)
    expect(bulgeForArcLength(start, end, 500 * Math.PI, 1)).toBe(1)
    for (const bad of [1000, 900, 500 * Math.PI + 1, Number.NaN])
      expect(bulgeForArcLength(start, end, bad, 1)).toBeNull()
  })
})

describe('shared angular measure', () => {
  const a = { start: { x: 0, y: 0 }, end: { x: 4000, y: 0 } }
  const b = {
    start: { x: 0, y: 0 },
    end: { x: 4000 * Math.cos(Math.PI / 6), y: 4000 * Math.sin(Math.PI / 6) },
  }

  it('gives θ in a sector and 180° − θ in its neighbour (DT03)', () => {
    expect(deg(measureSectorAngle(a, b, { first: 1, second: 1 })!.valueRad)).toBeCloseTo(30, 9)
    expect(deg(measureSectorAngle(a, b, { first: -1, second: 1 })!.valueRad)).toBeCloseTo(150, 9)
    expect(deg(measureSectorAngle(a, b, { first: -1, second: -1 })!.valueRad)).toBeCloseTo(30, 9)
  })

  it('finds the sector the cursor is in', () => {
    expect(angleSectorAt(a, b, { x: 1000, y: 200 })).toEqual({ first: 1, second: 1 })
    expect(angleSectorAt(a, b, { x: 0, y: 1000 })).toEqual({ first: -1, second: 1 })
    expect(angleSectorAt(a, b, { x: -1000, y: -200 })).toEqual({ first: -1, second: -1 })
    expect(angleSectorAt(a, b, { x: 1000, y: -200 })).toEqual({ first: 1, second: -1 })
  })

  it('refuses parallel lines and lines without length', () => {
    const parallel = { start: { x: 0, y: 500 }, end: { x: 100, y: 500 } }
    expect(measureSectorAngle(a, parallel, { first: 1, second: 1 })).toBeNull()
    expect(angleSectorAt(a, parallel, { x: 0, y: 0 })).toBeNull()
    expect(measureSectorAngle(a, { start: b.start, end: b.start }, { first: 1, second: 1 })).toBe(
      null,
    )
  })

  it('crosses lines that meet only when extended', () => {
    const c = { start: { x: 1000, y: 1000 }, end: { x: 1000, y: 3000 } }
    const m = measureSectorAngle(a, c, { first: 1, second: 1 })!
    expect(m.center.x).toBeCloseTo(1000, 9)
    expect(m.center.y).toBeCloseTo(0, 9)
    expect(deg(m.valueRad)).toBeCloseTo(90, 9)
  })
})
