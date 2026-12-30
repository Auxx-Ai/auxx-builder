/** Guide line model helpers. */
import { describe, expect, it } from 'vitest'
import {
  createGuideLine,
  flippedGuideLine,
  guideLineAtPosition,
  guideLineFoot,
  guideLineOffset,
  guideLinePosition,
  guideLineSegment,
  guideLinesCopiedToPages,
  movedGuideLine,
  normalizedGuideLine,
  type PdfGuideLine,
  sameGuideLine,
  turnedGuideLine,
} from './guide-line'

const PAGE = { widthMm: 200, heightMm: 100 }
const horizontal = (y: number, extra: Partial<PdfGuideLine> = {}) => ({
  ...createGuideLine({ id: 'h', pageId: 'p1', direction: 'horizontal', point: { x: 33, y } }),
  ...extra,
})
const vertical = (x: number, extra: Partial<PdfGuideLine> = {}) => ({
  ...createGuideLine({ id: 'v', pageId: 'p1', direction: 'vertical', point: { x, y: 7 } }),
  ...extra,
})

describe('guide line model', () => {
  it('creates normalized lines: the other coordinate 0, quarter-turn angles named', () => {
    expect(horizontal(40)).toEqual({
      id: 'h',
      pageId: 'p1',
      point: { x: 0, y: 40 },
      direction: 'horizontal',
      locked: false,
      name: null,
      color: null,
    })
    expect(vertical(12).point).toEqual({ x: 12, y: 0 })
    const angled = (angle: number) =>
      normalizedGuideLine({ ...horizontal(0), direction: { angle } }).direction
    expect(angled(180)).toBe('horizontal')
    expect(angled(-90)).toBe('vertical')
    expect(angled(210)).toEqual({ angle: 30 })
  })

  it('reads positions, offsets and feet along the normal', () => {
    expect(guideLinePosition(horizontal(40))).toBe(40)
    expect(guideLinePosition(vertical(12))).toBe(12)
    expect(guideLineOffset(horizontal(40), { x: 5, y: 55 })).toBe(15)
    expect(guideLineOffset(vertical(12), { x: 2, y: 55 })).toBe(-10)
    expect(guideLineFoot(vertical(12), { x: 2, y: 55 })).toEqual({ x: 12, y: 55 })
    const diagonal = normalizedGuideLine({ ...horizontal(0), direction: { angle: 45 } })
    expect(guideLineOffset(diagonal, { x: 0, y: Math.SQRT2 })).toBeCloseTo(1)
  })

  it('clips the line to the page box', () => {
    expect(guideLineSegment(horizontal(40), PAGE)).toEqual({
      a: { x: 0, y: 40 },
      b: { x: 200, y: 40 },
    })
    expect(guideLineSegment(vertical(12), PAGE)).toEqual({
      a: { x: 12, y: 0 },
      b: { x: 12, y: 100 },
    })
    expect(guideLineSegment(horizontal(100), PAGE)).not.toBeNull()
    expect(guideLineSegment(horizontal(120), PAGE)).toBeNull()
    expect(guideLineSegment(vertical(-1), PAGE)).toBeNull()
    const diagonal = normalizedGuideLine({ ...horizontal(0), direction: { angle: 45 } })
    const segment = guideLineSegment(diagonal, PAGE)!
    expect(segment.a.x).toBeCloseTo(0)
    expect(segment.b.x).toBeCloseTo(100)
    expect(segment.b.y).toBeCloseTo(100)
  })

  it('moves by a delta and to a position', () => {
    expect(movedGuideLine(horizontal(40), { x: 50, y: -5 }).point).toEqual({ x: 0, y: 35 })
    expect(movedGuideLine(vertical(12), { x: 3, y: 9 }).point).toEqual({ x: 15, y: 0 })
    expect(guideLineAtPosition(vertical(12), 80).point).toEqual({ x: 80, y: 0 })
  })

  it('turns in quarter turns and flips about the nearest point', () => {
    const turned = turnedGuideLine(horizontal(40), { x: 10, y: 10 }, 1)
    expect(turned.direction).toBe('vertical')
    // (0, 40) about (10, 10) by 90°: (-20, 0) → x = -20.
    expect(turned.point).toEqual({ x: -20, y: 0 })
    expect(turnedGuideLine(horizontal(40), { x: 10, y: 10 }, 2)).toMatchObject({
      direction: 'horizontal',
      point: { x: 0, y: -20 },
    })
    expect(flippedGuideLine(horizontal(40), { x: 70, y: 0 })).toMatchObject({
      direction: 'vertical',
      point: { x: 70, y: 0 },
    })
    expect(flippedGuideLine(vertical(12), { x: 0, y: 30 })).toMatchObject({
      direction: 'horizontal',
      point: { x: 0, y: 30 },
    })
  })

  it('tells the same line and copies to other pages without doubling', () => {
    expect(sameGuideLine(horizontal(40), horizontal(40.001))).toBe(true)
    expect(sameGuideLine(horizontal(40), horizontal(41))).toBe(false)
    expect(sameGuideLine(horizontal(40), vertical(40))).toBe(false)
    let n = 0
    const lines = [horizontal(40, { locked: true, name: 'A' }), vertical(12)]
    const existing = [horizontal(40, { id: 'x', pageId: 'p3' })]
    const copies = guideLinesCopiedToPages(
      lines,
      ['p1', 'p2', 'p3', 'p2'],
      () => `c${++n}`,
      existing,
    )
    expect(copies.map((line) => [line.pageId, line.direction])).toEqual([
      ['p2', 'horizontal'],
      ['p2', 'vertical'],
      ['p3', 'vertical'],
    ])
    expect(copies[0]).toMatchObject({ id: 'c1', locked: false, name: 'A', point: { x: 0, y: 40 } })
  })
})
