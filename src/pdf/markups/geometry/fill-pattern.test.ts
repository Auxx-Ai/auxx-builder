import { describe, expect, it } from 'vitest'
import type { Point2 } from '../../../geometry/vec2'
import { fillPatternGeometry } from './fill-pattern'

const rect = (x0: number, y0: number, x1: number, y1: number): Point2[] => [
  { x: x0, y: y0 },
  { x: x1, y: y0 },
  { x: x1, y: y1 },
  { x: x0, y: y1 },
]
const segments = (pairs: Point2[]) => {
  const out: [Point2, Point2][] = []
  for (let i = 0; i + 1 < pairs.length; i += 2) out.push([pairs[i], pairs[i + 1]])
  return out
}
const round = (v: number) => Math.round(v * 1e6) / 1e6

describe('fill pattern geometry (FP-1)', () => {
  it('clips a hatch to the outline', () => {
    const geometry = fillPatternGeometry([rect(10, 10, 30, 20)], {
      pattern: 'vertical',
      spacingMm: 5,
      angleDeg: 0,
    })
    expect(geometry.kind).toBe('hatch')
    if (geometry.kind !== 'hatch') return
    const lines = segments(geometry.pairs).map(([a, b]) => [round(a.x), round(a.y), round(b.y)])
    for (const x of [15, 20, 25]) expect(lines).toContainEqual([x, 10, 20])
    // Nothing outside; a line lying on the outline may or may not draw (the stroke covers it).
    expect(lines.some(([x, y0, y1]) => x < 10 || x > 30 || y0 < 10 || y1 > 20)).toBe(false)
  })

  it('leaves holes open and hatches islands (even-odd)', () => {
    const outer = rect(0, 0, 30, 30)
    const hole = rect(10, 10, 20, 20).reverse()
    const geometry = fillPatternGeometry([outer, hole], {
      pattern: 'horizontal',
      spacingMm: 5,
      angleDeg: 0,
    })
    if (geometry.kind !== 'hatch') throw new Error('expected a hatch')
    const atY15 = segments(geometry.pairs).filter(([a]) => a.y === 15)
    expect(atY15.map(([a, b]) => [round(a.x), round(b.x)])).toEqual([
      [0, 10],
      [20, 30],
    ])
  })

  it('anchors at the page origin: two adjacent outlines continue each other’s lines', () => {
    const pattern = { pattern: 'diagonal' as const, spacingMm: 4, angleDeg: 45 }
    const left = fillPatternGeometry([rect(0, 0, 50, 40)], pattern)
    const right = fillPatternGeometry([rect(50, 0, 100, 40)], pattern)
    const whole = fillPatternGeometry([rect(0, 0, 100, 40)], pattern)
    if (left.kind !== 'hatch' || right.kind !== 'hatch' || whole.kind !== 'hatch')
      throw new Error('expected hatches')
    // Every line ending on the shared edge in the left one starts there in the right one.
    const key = (p: Point2) => `${round(p.x)},${round(p.y)}`
    const leftEnds = new Set(
      segments(left.pairs)
        .flat()
        .filter((p) => Math.abs(p.x - 50) < 1e-9)
        .map(key),
    )
    const rightEnds = new Set(
      segments(right.pairs)
        .flat()
        .filter((p) => Math.abs(p.x - 50) < 1e-9)
        .map(key),
    )
    expect(leftEnds.size).toBeGreaterThan(0)
    expect([...leftEnds].sort()).toEqual([...rightEnds].sort())
    // Together they cover the same total length as the hatch of the whole outline.
    const length = (pairs: Point2[]) =>
      segments(pairs).reduce((sum, [a, b]) => sum + Math.hypot(b.x - a.x, b.y - a.y), 0)
    expect(length(left.pairs) + length(right.pairs)).toBeCloseTo(length(whole.pairs), 6)
  })

  it('keeps dots whose center is inside, and gives a tint past the element limit', () => {
    const dots = fillPatternGeometry([rect(1, 1, 10, 10)], {
      pattern: 'dots',
      spacingMm: 4,
      angleDeg: 0,
    })
    if (dots.kind !== 'hatch') throw new Error('expected dots')
    expect(dots.pairs).toEqual([])
    expect(dots.dots).toEqual([
      { x: 4, y: 4 },
      { x: 4, y: 8 },
      { x: 8, y: 4 },
      { x: 8, y: 8 },
    ])
    expect(dots.dotRadiusMm).toBeGreaterThan(0)
    expect(
      fillPatternGeometry([rect(0, 0, 1000, 1000)], {
        pattern: 'dots',
        spacingMm: 0.5,
        angleDeg: 0,
      }).kind,
    ).toBe('tint')
    expect(fillPatternGeometry([], { pattern: 'grid', spacingMm: 1, angleDeg: 0 })).toEqual({
      kind: 'none',
    })
  })

  it('clips motif strokes to the outline', () => {
    const geometry = fillPatternGeometry([rect(3, 3, 17, 13)], {
      pattern: 'brick',
      spacingMm: 2,
      angleDeg: 30,
    })
    if (geometry.kind !== 'hatch') throw new Error('expected a hatch')
    expect(geometry.pairs.length).toBeGreaterThan(0)
    for (const p of geometry.pairs) {
      expect(p.x).toBeGreaterThanOrEqual(3 - 1e-9)
      expect(p.x).toBeLessThanOrEqual(17 + 1e-9)
      expect(p.y).toBeGreaterThanOrEqual(3 - 1e-9)
      expect(p.y).toBeLessThanOrEqual(13 + 1e-9)
    }
  })
})
