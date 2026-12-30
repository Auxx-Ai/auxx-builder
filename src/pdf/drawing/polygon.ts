/**
 * Polygons of a drawing (improvement plan IM-6, `get_page_geometry`): an outline in page
 * millimetres with its paper area, box, and its sides when it is a rectangle. Shared by the fills
 * and single-path outlines of `./geometry.ts` and the outlines closed across styles of
 * `./outlines.ts`.
 */
import type { Point2 } from '../../geometry/vec2'
import type { PdfBox } from '../../integrations/pdf/page-geometry'
import { boxOfPoints } from './frame'

/** A polygon of the drawing, page mm. */
export interface DrawnPolygon {
  /** The outline (closed: the last point joins the first), at most `MAX_VERTICES` points. */
  points: Point2[]
  /** The outline had more points than were kept. */
  simplified: boolean
  /** Paper area, mm² (holes taken out for filled shapes). */
  areaMm2: number
  box: PdfBox
  /**
   * For a four-cornered shape with right angles: its sides, its turn (radians, [0, π/2)) and the
   * direction of its long side (radians, [0, π); the turn for a square; IL-61).
   */
  rectangle: {
    widthMm: number
    lengthMm: number
    rotationRad: number
    directionRad: number
  } | null
  holes: number
}

/** Points kept per polygon at most. */
export const MAX_VERTICES = 64

/** Points closer than this are one, page mm. */
export const SAME_POINT = 1e-3

/** A polygon of `points` with its paper area and number of holes. */
export function drawnPolygon(
  points: readonly Point2[],
  areaMm2: number,
  holes: number,
): DrawnPolygon {
  const corners = cornersOf(points)
  const simplified = points.length > MAX_VERTICES
  const step = simplified ? points.length / MAX_VERTICES : 1
  const kept = simplified
    ? Array.from({ length: MAX_VERTICES }, (_, k) => points[Math.floor(k * step)])
    : [...points]
  return {
    points: kept,
    simplified,
    areaMm2,
    box: boxOfPoints(points) ?? {
      minX: Number.POSITIVE_INFINITY,
      minY: Number.POSITIVE_INFINITY,
      maxX: Number.NEGATIVE_INFINITY,
      maxY: Number.NEGATIVE_INFINITY,
    },
    rectangle: corners.length === 4 ? rectangleOf(corners) : null,
    holes,
  }
}

/** The points where the outline turns (straight runs and repeats dropped). */
export function cornersOf(points: readonly Point2[]): Point2[] {
  const out: Point2[] = []
  const n = points.length
  for (let i = 0; i < n; i++) {
    const prev = points[(i + n - 1) % n]
    const p = points[i]
    const next = points[(i + 1) % n]
    const ax = p.x - prev.x
    const ay = p.y - prev.y
    const bx = next.x - p.x
    const by = next.y - p.y
    const la = Math.hypot(ax, ay)
    const lb = Math.hypot(bx, by)
    if (la < SAME_POINT || lb < SAME_POINT) continue
    if (Math.abs(ax * by - ay * bx) / (la * lb) > 0.02) out.push(p)
  }
  return out
}

/** Four corners with right angles as sides and a turn; null otherwise. */
export function rectangleOf(corners: readonly Point2[]): DrawnPolygon['rectangle'] {
  const sides = corners.map((p, i) => {
    const q = corners[(i + 1) % 4]
    return { x: q.x - p.x, y: q.y - p.y }
  })
  for (let i = 0; i < 4; i++) {
    const a = sides[i]
    const b = sides[(i + 1) % 4]
    if (Math.abs(a.x * b.x + a.y * b.y) > 0.02 * Math.hypot(a.x, a.y) * Math.hypot(b.x, b.y))
      return null
  }
  const s0 = (Math.hypot(sides[0].x, sides[0].y) + Math.hypot(sides[2].x, sides[2].y)) / 2
  const s1 = (Math.hypot(sides[1].x, sides[1].y) + Math.hypot(sides[3].x, sides[3].y)) / 2
  let turn = Math.atan2(sides[0].y, sides[0].x) % (Math.PI / 2)
  if (turn < 0) turn += Math.PI / 2
  if (turn > Math.PI / 2 - 1e-9) turn = 0
  // The long side's direction tells a column standing north from one lying east. A square (sides
  // within 0.5 %) has no long side: its turn stands for it.
  const square = Math.abs(s0 - s1) <= 0.005 * Math.max(s0, s1)
  const long = s1 > s0 ? sides[1] : sides[0]
  let direction = square ? turn : Math.atan2(long.y, long.x)
  direction %= Math.PI
  if (direction < 0) direction += Math.PI
  if (direction > Math.PI - 1e-9) direction = 0
  return {
    widthMm: Math.min(s0, s1),
    lengthMm: Math.max(s0, s1),
    rotationRad: turn,
    directionRad: direction,
  }
}

/** Whether two polygons are the same shape (boxes within `tolerance`, areas within 2 %). */
export function samePolygon(a: DrawnPolygon, b: DrawnPolygon, tolerance = 0.2): boolean {
  return (
    Math.abs(a.box.minX - b.box.minX) <= tolerance &&
    Math.abs(a.box.minY - b.box.minY) <= tolerance &&
    Math.abs(a.box.maxX - b.box.maxX) <= tolerance &&
    Math.abs(a.box.maxY - b.box.maxY) <= tolerance &&
    Math.abs(a.areaMm2 - b.areaMm2) <= 0.02 * Math.max(a.areaMm2, b.areaMm2)
  )
}
