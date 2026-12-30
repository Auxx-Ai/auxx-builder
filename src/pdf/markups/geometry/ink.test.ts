import { describe, expect, it } from 'vitest'
import { PDF_FREEHAND } from '../../../config/pdf-policy'
import { distance, type Point2 } from '../../../geometry/vec2'
import {
  freehandStringPx,
  INK_MM_PER_PIXEL,
  inkDrawn,
  inkGeometryWithSmoothing,
  mappedInkGeometry,
  resampleStroke,
  simplifyDrawnStroke,
  simplifyStroke,
  smoothInk,
} from './ink'
import { MARKUP_GEOMETRY } from './policy'

/** Page mm per CSS px of the samples. */
const MM = 0.1

/** A circle of `radiusPx` sampled every CSS px, page mm, closed. */
function sampledCircle(radiusPx: number): Point2[] {
  const r = radiusPx * MM
  const count = Math.ceil(2 * Math.PI * radiusPx)
  return Array.from({ length: count + 1 }, (_, i) => {
    const a = (2 * Math.PI * i) / count
    return { x: 50 + r * Math.cos(a), y: 50 + r * Math.sin(a) }
  })
}

const longestSegment = (points: readonly Point2[]) =>
  Math.max(...points.slice(1).map((p, i) => distance(points[i], p)))

describe('smoothInk (pdf-pen-smoothing.md, PS4 to PS6, PS14, PS18)', () => {
  it('is the plain simplify at 0', () => {
    const circle = sampledCircle(40)
    expect(smoothInk(circle, 0, MM)).toEqual(
      simplifyStroke(circle, MARKUP_GEOMETRY.inkSimplifyPx * MM),
    )
  })

  it('keeps a sampled circle round: on the circle within 1.5 px, shorter facets than today', () => {
    const circle = sampledCircle(40)
    const today = smoothInk(circle, 0, MM)
    for (const smoothing of [25, 50, 100]) {
      const smoothed = smoothInk(circle, smoothing, MM)
      // Averaging over 20 px pulls a 40 px circle in by about a pixel at 100.
      for (const p of smoothed)
        expect(Math.abs(distance(p, { x: 50, y: 50 }) - 40 * MM)).toBeLessThan(1.5 * MM)
      expect(longestSegment(smoothed)).toBeLessThan(longestSegment(today))
    }
    // Today's facets on this circle are about 15 px long.
    expect(longestSegment(today)).toBeGreaterThan(14 * MM)
    expect(longestSegment(smoothInk(circle, 100, MM))).toBeLessThan(12 * MM)
  })

  it('keeps the first and last points where they were drawn', () => {
    const wave = Array.from({ length: 200 }, (_, i) => ({ x: i * MM, y: Math.sin(i / 15) * 2 }))
    const smoothed = smoothInk(wave, 80, MM)
    expect(smoothed[0]).toEqual(wave[0])
    expect(smoothed.at(-1)).toEqual(wave.at(-1))
  })

  it("keeps a check mark's corner at every value", () => {
    // Down-right 20 px, then up-right 60 px: a turn of about 108° at (20, 20) px.
    const tip = { x: 20 * MM, y: 20 * MM }
    const check: Point2[] = []
    for (let i = 0; i <= 20; i++) check.push({ x: i * MM, y: i * MM })
    for (let i = 1; i <= 60; i++) check.push({ x: (20 + i * 0.5) * MM, y: (20 - i) * MM })
    for (const smoothing of [10, 50, 100]) {
      const smoothed = smoothInk(check, smoothing, MM)
      expect(smoothed.some((p) => distance(p, tip) < 1e-9)).toBe(true)
    }
  })

  it('rounds a gentle bend off', () => {
    // A turn of 60° stays under the corner limit: its point is cut away.
    const bend = { x: 30 * MM, y: 0 }
    const points: Point2[] = []
    for (let i = 0; i <= 30; i++) points.push({ x: i * MM, y: 0 })
    for (let i = 1; i <= 30; i++)
      points.push({ x: (30 + i * Math.cos(Math.PI / 3)) * MM, y: i * Math.sin(Math.PI / 3) * MM })
    const smoothed = smoothInk(points, 100, MM)
    expect(Math.min(...smoothed.map((p) => distance(p, bend)))).toBeGreaterThan(0.5 * MM)
  })

  it('is continuous in the slider: a little smoothing changes little', () => {
    const circle = sampledCircle(40)
    const at1 = smoothInk(circle, 1, MM)
    for (const p of at1)
      expect(Math.abs(distance(p, { x: 50, y: 50 }) - 40 * MM)).toBeLessThan(0.75 * MM)
  })
})

describe('smoothing by distance: a visible difference (PS14, PS19)', () => {
  /**
   * A mouse circle of `radiusPx`: sampled every CSS px with a wobble of ±3 px every 25 px or so
   * and a pixel staircase, page mm.
   */
  function wobblyCircle(radiusPx: number, mm = MM): Point2[] {
    const count = Math.ceil(2 * Math.PI * radiusPx)
    return Array.from({ length: count + 1 }, (_, i) => {
      const a = (2 * Math.PI * i) / count
      const r = radiusPx + 3 * Math.sin(25 * a) + 1.5 * Math.sin(61 * a + 1)
      return {
        x: (100 + Math.round(r * Math.cos(a))) * mm,
        y: (100 + Math.round(r * Math.sin(a))) * mm,
      }
    })
  }
  /**
   * How far from round the stroke's line is: the mean distance from its mean radius, sampled every
   * half px along it 40 px away from its ends, CSS px (averaging pulls a circle in a little, which
   * this leaves out).
   */
  function meanDeviation(points: readonly Point2[], mm = MM): number {
    // Away from the ends, which stay where they were drawn.
    const along = resampleStroke(points, 0.5 * mm).slice(80, -80)
    const center = { x: 100 * mm, y: 100 * mm }
    const radii = along.map((p) => distance(p, center) / mm)
    const mean = radii.reduce((sum, r) => sum + r, 0) / radii.length
    return radii.reduce((sum, r) => sum + Math.abs(r - mean), 0) / radii.length
  }

  it('takes out most of a wobble at 100 and some at 50', () => {
    const drawn = wobblyCircle(100)
    const at0 = meanDeviation(smoothInk(drawn, 0, MM))
    const at50 = meanDeviation(smoothInk(drawn, 50, MM))
    const at100 = meanDeviation(smoothInk(drawn, 100, MM))
    expect(at0).toBeGreaterThan(1.5)
    // About 2 px as drawn, 1.2 px at 50, 0.3 px at 100.
    expect(at50).toBeLessThan(at0 * 0.7)
    expect(at100).toBeLessThan(at0 / 5)
  })

  it('measures the radius in screen px at the zoom drawn', () => {
    // The same stroke drawn zoomed in 4× (a quarter of the mm per px): the same look.
    const mm = MM / 4
    const drawn = wobblyCircle(100, mm)
    const at0 = meanDeviation(smoothInk(drawn, 0, mm), mm)
    expect(meanDeviation(smoothInk(drawn, 100, mm), mm)).toBeLessThan(at0 / 5)
  })

  it('keeps straight segments exactly and pins their ends', () => {
    // A wobbly run, a straight segment from point 40 to 41, a wobbly run.
    const points: Point2[] = []
    for (let i = 0; i <= 40; i++) points.push({ x: i * MM, y: (i % 2) * 0.8 * MM })
    points.push({ x: 140 * MM, y: 50 * MM })
    for (let i = 1; i <= 40; i++) points.push({ x: (140 + i) * MM, y: (50 + (i % 2) * 0.8) * MM })
    for (const value of [0, 50, 100]) {
      const smoothed = smoothInk(points, value, MM, [40])
      const a = smoothed.findIndex((p) => p.x === points[40].x && p.y === points[40].y)
      expect(a).toBeGreaterThan(0)
      expect(smoothed[a + 1]).toEqual(points[41])
      expect(smoothed[0]).toEqual(points[0])
      expect(smoothed.at(-1)).toEqual(points.at(-1))
    }
  })
})

describe('strokes as drawn (PS13, PS19)', () => {
  const stroke = Array.from({ length: 50 }, (_, i) => ({ x: i * 0.3, y: Math.sin(i / 3) * 2 }))

  it('reads strokes without drawn points as drawn at 0 and 100 % zoom', () => {
    expect(inkDrawn({ strokes: [stroke] })).toEqual({
      strokes: [stroke],
      straight: [[]],
      smoothing: 0,
      mmPerPixel: INK_MM_PER_PIXEL,
    })
  })

  it('derives the shown strokes from the drawn ones, never from the smoothed ones', () => {
    const geometry = inkGeometryWithSmoothing({ strokes: [stroke] }, 80)
    expect(geometry.drawn).toMatchObject({ strokes: [stroke], smoothing: 80 })
    expect(geometry.strokes[0]).toEqual(smoothInk(stroke, 80, INK_MM_PER_PIXEL))
    const back = inkGeometryWithSmoothing(geometry, 20)
    expect(back.strokes[0]).toEqual(smoothInk(stroke, 20, INK_MM_PER_PIXEL))
    expect(back.drawn!.strokes).toEqual([stroke])
  })

  it('maps the drawn points with the shown ones and scales the mm per px', () => {
    const geometry = inkGeometryWithSmoothing({ strokes: [stroke] }, 50)
    const moved = mappedInkGeometry(geometry, (p) => ({ x: p.x * 2 + 1, y: p.y * 2 }), 2)
    expect(moved.drawn!.strokes[0][3]).toEqual({ x: stroke[3].x * 2 + 1, y: stroke[3].y * 2 })
    expect(moved.drawn!.mmPerPixel).toBeCloseTo(INK_MM_PER_PIXEL * 2)
    expect(moved.strokes[0][0]).toEqual({
      x: geometry.strokes[0][0].x * 2 + 1,
      y: geometry.strokes[0][0].y * 2,
    })
  })

  it('keeps the straight segments when the drawn points are simplified', () => {
    const points = [
      { x: 0, y: 0 },
      { x: 1, y: 0.001 },
      { x: 2, y: 0 },
      { x: 10, y: 5 },
      { x: 11, y: 5.001 },
      { x: 12, y: 5 },
    ]
    expect(simplifyDrawnStroke(points, [2], 0.01)).toEqual({
      points: [points[0], points[2], points[3], points[5]],
      straight: [1],
    })
  })
})

describe('freehandStringPx (PS4, PS7, PS10)', () => {
  it('has no string up to stabilizerFrom and the longest at 100', () => {
    expect(freehandStringPx(0)).toBe(0)
    expect(freehandStringPx(PDF_FREEHAND.stabilizerFrom)).toBe(0)
    expect(freehandStringPx(65)).toBeCloseTo(PDF_FREEHAND.maxStringPx / 2)
    expect(freehandStringPx(100)).toBe(PDF_FREEHAND.maxStringPx)
    expect(freehandStringPx(400)).toBe(PDF_FREEHAND.maxStringPx)
  })

  it('is halved for a stylus or finger', () => {
    expect(freehandStringPx(100, 'pen')).toBe(PDF_FREEHAND.maxStringPx / 2)
    expect(freehandStringPx(100, 'touch')).toBe(PDF_FREEHAND.maxStringPx / 2)
    expect(freehandStringPx(100, 'mouse')).toBe(PDF_FREEHAND.maxStringPx)
  })
})
