/**
 * Detect from drawing: the smallest closed circle or square-cornered quadrilateral of synthetic
 * linework containing a point.
 */
import { describe, expect, it } from 'vitest'
import type { Point2 } from '../../geometry/vec2'
import {
  LINEWORK_CURVE,
  LINEWORK_END_VERTEX,
  LINEWORK_START_VERTEX,
  type LineworkArc,
  noJoinedLines,
} from '../../integrations/pdf/linework'
import { analyzeLinework } from '../../integrations/pdf/linework-analysis'
import { createLineworkIndex } from '../view/linework-cache'
import { footprintMatch } from './count-footprint'
import { detectOutline } from './detect-footprint'

const DEG = Math.PI / 180
type Segment = [Point2, Point2]

interface Drawing {
  segments: Segment[]
  /** Circles drawn as four quarter arcs, each flattened into pieces. */
  circles?: { center: Point2; radius: number }[]
  /** Everything on a layer switched off. */
  hidden?: boolean
  /** Joined lines and hatch flags as the reader writes them (one path each). */
  analyze?: boolean
}

/** A page's linework index from straight segments and circles. */
function indexOf(drawing: Drawing) {
  const coords: number[] = []
  const flags: number[] = []
  const segmentArcs: number[] = []
  for (const [a, b] of drawing.segments) {
    coords.push(a.x, a.y, b.x, b.y)
    flags.push(LINEWORK_START_VERTEX | LINEWORK_END_VERTEX)
    segmentArcs.push(-1)
  }
  const arcs: LineworkArc[] = []
  for (const { center, radius } of drawing.circles ?? []) {
    for (let q = 0; q < 4; q++) {
      const first = flags.length
      const pieces = 8
      for (let i = 0; i < pieces; i++) {
        const t0 = (q + i / pieces) * 90 * DEG
        const t1 = (q + (i + 1) / pieces) * 90 * DEG
        coords.push(
          center.x + radius * Math.cos(t0),
          center.y + radius * Math.sin(t0),
          center.x + radius * Math.cos(t1),
          center.y + radius * Math.sin(t1),
        )
        flags.push(LINEWORK_CURVE)
        segmentArcs.push(arcs.length)
      }
      arcs.push({
        center,
        radiusMm: radius,
        startAngle: q * 90 * DEG,
        sweep: 90 * DEG,
        group: drawing.hidden ? 0 : -1,
        firstSegment: first,
        segmentCount: pieces,
      })
    }
  }
  const count = flags.length
  const segmentFlags = Uint8Array.from(flags)
  const segmentGroups = new Int32Array(count).fill(drawing.hidden ? 0 : -1)
  const coordArray = Float64Array.from(coords)
  const joined = drawing.analyze
    ? analyzeLinework({
        segmentCount: count,
        coords: coordArray,
        segmentGroups,
        segmentFlags,
        segmentPaths: Int32Array.from({ length: count }, (_, i) => i),
        pathStyles: new Int32Array(count),
        pathClips: new Int32Array(count).fill(-1),
        pathFlags: new Uint8Array(count),
      })
    : noJoinedLines(count)
  return createLineworkIndex(
    {
      pageIndex: 0,
      segmentCount: count,
      coords: coordArray,
      segmentGroups,
      segmentArcs: Int32Array.from(segmentArcs),
      segmentFlags,
      arcs,
      groups: drawing.hidden
        ? [{ conditions: [{ type: 'OCG', id: 'off' }], layerIds: ['off'] }]
        : [],
      tooDense: false,
      lineCount: joined.lineCount,
      lines: joined.lines,
      lineGroups: joined.lineGroups,
      lineFlags: joined.lineFlags,
      segmentLines: joined.segmentLines,
    },
    (id) => (id === 'off' ? false : undefined),
  )
}

/** A rectangle's corners: `w` along `deg`, `l` square to it, centered on `c`. */
function corners(c: Point2, w: number, l: number, deg = 0): Point2[] {
  const cos = Math.cos(deg * DEG)
  const sin = Math.sin(deg * DEG)
  const at = (u: number, v: number) => ({ x: c.x + u * cos - v * sin, y: c.y + u * sin + v * cos })
  return [at(-w / 2, -l / 2), at(w / 2, -l / 2), at(w / 2, l / 2), at(-w / 2, l / 2)]
}

const closed = (points: Point2[]): Segment[] =>
  points.map((p, i) => [p, points[(i + 1) % points.length]])

const detect = (drawing: Drawing, point: Point2, maxSizeMm = 50, joinToleranceMm = 0.1) =>
  detectOutline({ index: indexOf(drawing), point, maxSizeMm, joinToleranceMm })

describe('detectOutline (SZC-4)', () => {
  it('finds a circle drawn as recognized arcs and its center', () => {
    const found = detect(
      { segments: [], circles: [{ center: { x: 40, y: 30 }, radius: 5 }] },
      {
        x: 42,
        y: 31,
      },
    )
    expect(found?.shape).toBe('round')
    if (found?.shape !== 'round') return
    expect(found.center).toEqual({ x: 40, y: 30 })
    expect(found.radiusMm).toBeCloseTo(5, 9)
    // Outside it: nothing.
    expect(
      detect(
        { segments: [], circles: [{ center: { x: 40, y: 30 }, radius: 5 }] },
        { x: 46, y: 30 },
      ),
    ).toBeNull()
  })

  it('finds a rotated rectangle: center, angle of the width and its sides', () => {
    const found = detect(
      { segments: closed(corners({ x: 50, y: 50 }, 6, 12, 30)) },
      { x: 51, y: 52 },
    )
    expect(found?.shape).toBe('rectangular')
    if (found?.shape !== 'rectangular') return
    expect(found.center.x).toBeCloseTo(50, 9)
    expect(found.center.y).toBeCloseTo(50, 9)
    expect(found.rotationRad).toBeCloseTo(30 * DEG, 9)
    expect(found.widthMm).toBeCloseTo(6, 9)
    expect(found.lengthMm).toBeCloseTo(12, 9)
    // Drawn the other way round at 120°: the same rectangle, its width along 30°.
    const turned = detect(
      { segments: closed(corners({ x: 50, y: 50 }, 12, 6, 120)).reverse() },
      { x: 50, y: 50 },
    )
    if (turned?.shape !== 'rectangular') throw new Error('expected a rectangle')
    expect(turned.rotationRad).toBeCloseTo(30 * DEG, 9)
    expect(turned.widthMm).toBeCloseTo(6, 9)
  })

  it('ignores hatching, an X inside and sides drawn in pieces', () => {
    const box = corners({ x: 20, y: 20 }, 10, 10)
    const hatch: Segment[] = []
    for (let k = -8; k <= 8; k += 1) {
      // 45° lines clipped to the square, ends on its sides (not on its corners).
      const a = { x: Math.max(15, 15 + k), y: Math.max(15, 15 - k) }
      const b = { x: Math.min(25, 25 + k), y: Math.min(25, 25 - k) }
      if (b.x - a.x > 0.2) hatch.push([a, b])
    }
    const cross: Segment[] = [
      [box[0], box[2]],
      [box[1], box[3]],
    ]
    // The bottom side in three collinear pieces.
    const pieces: Segment[] = [
      [box[0], { x: 18, y: 15 }],
      [
        { x: 18, y: 15 },
        { x: 21, y: 15 },
      ],
      [{ x: 21, y: 15 }, box[1]],
      ...closed(box).slice(1),
    ]
    const drawings = [[...closed(box), ...hatch], [...closed(box), ...cross], pieces].flatMap(
      (segments) => [{ segments }, { segments, analyze: true }],
    )
    for (const drawing of drawings) {
      const found = detect(drawing, { x: 21.3, y: 18.2 })
      expect(found?.shape).toBe('rectangular')
      if (found?.shape !== 'rectangular') continue
      expect(found.widthMm).toBeCloseTo(10, 9)
      expect(found.lengthMm).toBeCloseTo(10, 9)
      expect(found.center.x).toBeCloseTo(20, 9)
    }
  })

  it('takes a dashed outline through the reader’s joined lines (LWS-2)', () => {
    const box = corners({ x: 20, y: 20 }, 10, 6)
    // Each side in three dashes with 1 mm gaps (wider than the join tolerance).
    const dashed: Segment[] = closed(box).flatMap(([a, b]) => {
      const at = (t: number) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t })
      const g = 1 / Math.hypot(b.x - a.x, b.y - a.y)
      const third = (1 - 2 * g) / 3
      return [0, 1, 2].map((k): Segment => [at(k * (third + g)), at(k * (third + g) + third)])
    })
    expect(detect({ segments: dashed }, { x: 20, y: 20 })).toBeNull()
    const found = detect({ segments: dashed, analyze: true }, { x: 20, y: 20 })
    expect(found?.shape).toBe('rectangular')
    if (found?.shape !== 'rectangular') return
    expect(found.widthMm).toBeCloseTo(10, 9)
    expect(found.lengthMm).toBeCloseTo(6, 9)
  })

  it('joins ends within the tolerance only', () => {
    const [a, b, c, d] = corners({ x: 20, y: 20 }, 10, 6)
    const gap = (g: number): Segment[] => [
      [a, b],
      [{ x: b.x, y: b.y + g }, c],
      [c, d],
      [d, { x: a.x, y: a.y + g }],
    ]
    expect(detect({ segments: gap(0.05) }, { x: 20, y: 20 })?.shape).toBe('rectangular')
    expect(detect({ segments: gap(1) }, { x: 20, y: 20 })).toBeNull()
  })

  it('takes nothing open, not square, too large or on a hidden layer', () => {
    const box = corners({ x: 20, y: 20 }, 10, 10)
    expect(detect({ segments: closed(box).slice(0, 3) }, { x: 20, y: 20 })).toBeNull()
    // A corner 3° off square.
    const skew = [box[0], box[1], { x: box[2].x + 0.5, y: box[2].y }, box[3]]
    expect(detect({ segments: closed(skew) }, { x: 20, y: 20 })).toBeNull()
    expect(detect({ segments: closed(box) }, { x: 20, y: 20 }, 8)).toBeNull()
    expect(
      detect(
        { segments: [], circles: [{ center: { x: 20, y: 20 }, radius: 5 }] },
        { x: 20, y: 20 },
        8,
      ),
    ).toBeNull()
    expect(
      detect(
        { segments: [], circles: [{ center: { x: 20, y: 20 }, radius: 5 }], hidden: true },
        {
          x: 20,
          y: 20,
        },
      ),
    ).toBeNull()
  })

  it('takes the smallest of nested outlines', () => {
    const outer = closed(corners({ x: 30, y: 30 }, 20, 20))
    const inner = closed(corners({ x: 31, y: 30 }, 8, 6, 10))
    const found = detect({ segments: [...outer, ...inner] }, { x: 31, y: 30.5 })
    if (found?.shape !== 'rectangular') throw new Error('expected a rectangle')
    expect(found.widthMm).toBeCloseTo(8, 9)
    // A circle inside the square wins over it; outside the circle, the square.
    const drawing = { segments: outer, circles: [{ center: { x: 30, y: 30 }, radius: 4 }] }
    expect(detect(drawing, { x: 31, y: 31 })?.shape).toBe('round')
    const square = detect(drawing, { x: 38, y: 38 })
    expect(square?.shape === 'rectangular' && square.widthMm).toBeCloseTo(20, 9)
  })
})

describe('footprintMatch (SC14)', () => {
  it('matches each size within the tolerance, a rectangle also turned', () => {
    const round = { shape: 'round', diameterMm: 457.2 } as const
    expect(footprintMatch({ shape: 'round', diameterMm: 462 }, round)).toBe('same')
    expect(footprintMatch({ shape: 'round', diameterMm: 464 }, round)).toBeNull()
    const rect = { shape: 'rectangular', widthMm: 304.8, lengthMm: 609.6 } as const
    expect(footprintMatch({ shape: 'rectangular', widthMm: 300, lengthMm: 612 }, rect)).toBe('same')
    expect(footprintMatch({ shape: 'rectangular', widthMm: 610, lengthMm: 305 }, rect)).toBe(
      'turned',
    )
    expect(footprintMatch({ shape: 'rectangular', widthMm: 304.8, lengthMm: 620 }, rect)).toBeNull()
    expect(footprintMatch(round, rect)).toBeNull()
  })
})
