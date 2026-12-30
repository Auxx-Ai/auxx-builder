/**
 * Triangles of closed rings filled together by the nonzero winding rule (a glyph outline with its
 * counters: `MarkupFillArea.otherRings`, a typed signature), for the fill batches. Pure.
 *
 * Each ring is classified by the winding number on its two sides, taken where its first edge with a
 * length starts: a ring with ink inside and none outside bounds an area, one with ink outside and
 * none inside is a hole of the smallest area around it, and each area is cut into triangles with its
 * holes (three's `ShapeUtils.triangulateShape`, earcut). A ring with ink on both sides (it overlaps
 * another wound the same way) is cut as an area of its own, so no ink is lost; where such rings
 * overlap, a fill that is not opaque draws twice.
 *
 * The classification assumes the rings of one shape do not cross each other, as a font's outlines
 * of one glyph (overlapping glyphs are separate shapes, drawn one over another).
 */
// Three's own modules, not the package entry: only the triangulation loads (H10, headless).
import { ShapeUtils } from 'three/src/extras/ShapeUtils.js'
import { Vector2 } from 'three/src/math/Vector2.js'
import type { Point2 } from '../../../geometry/vec2'

/** Triangles of a filled shape: `points` are its vertices, `index` three per triangle. */
export interface FillTriangles {
  points: Point2[]
  index: number[]
}

/** Twice the signed area of a ring: positive when counterclockwise. */
function signedArea2(ring: readonly Point2[]): number {
  let sum = 0
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]
    const b = ring[(i + 1) % ring.length]
    sum += a.x * b.y - b.x * a.y
  }
  return sum
}

/** How often `ring` winds around `p`: +1 per counterclockwise turn. */
export function windingNumber(p: Point2, ring: readonly Point2[]): number {
  let winding = 0
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]
    const b = ring[(i + 1) % ring.length]
    const side = (b.x - a.x) * (p.y - a.y) - (p.x - a.x) * (b.y - a.y)
    if (a.y <= p.y) {
      if (b.y > p.y && side > 0) winding += 1
    } else if (b.y <= p.y && side < 0) winding -= 1
  }
  return winding
}

/** The middle of the ring's first edge that has a length (a point on its boundary). */
function boundaryPoint(ring: readonly Point2[]): Point2 {
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]
    const b = ring[(i + 1) % ring.length]
    if (a.x !== b.x || a.y !== b.y) return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
  }
  return ring[0]
}

interface ClassifiedRing {
  points: Point2[]
  /** Absolute, twice the area. */
  area2: number
  at: Point2
}

/** The triangles that cover what `rings` fill together by the nonzero rule. */
export function triangulateNonzero(rings: readonly (readonly Point2[])[]): FillTriangles {
  const kept = rings
    .map((ring) => {
      // A repeated closing point would give earcut a zero-length edge.
      const last = ring[ring.length - 1]
      const closed = ring.length > 1 && ring[0].x === last.x && ring[0].y === last.y
      return closed ? ring.slice(0, -1) : [...ring]
    })
    .filter((ring) => ring.length >= 3)
    .map((points) => ({ points, signed: signedArea2(points), at: boundaryPoint(points) }))
    .filter((ring) => ring.signed !== 0)
  const areas: (ClassifiedRing & { holes: Point2[][] })[] = []
  const holes: ClassifiedRing[] = []
  kept.forEach((ring, index) => {
    let outside = 0
    kept.forEach((other, otherIndex) => {
      if (otherIndex !== index) outside += windingNumber(ring.at, other.points)
    })
    const inside = outside + (ring.signed > 0 ? 1 : -1)
    const classified = { points: ring.points, area2: Math.abs(ring.signed), at: ring.at }
    if (inside !== 0) areas.push({ ...classified, holes: [] })
    else if (outside !== 0) holes.push(classified)
  })
  // Smallest first: a hole belongs to the innermost area around it.
  const bySize = [...areas].sort((a, b) => a.area2 - b.area2)
  for (const hole of holes) {
    const owner = bySize.find(
      (area) => area.area2 > hole.area2 && windingNumber(hole.at, area.points) !== 0,
    )
    owner?.holes.push(hole.points)
  }
  const points: Point2[] = []
  const index: number[] = []
  for (const area of areas) {
    const contour = area.points.map((p) => new Vector2(p.x, p.y))
    // Counterclockwise (front-facing), as `ShapeGeometry` orders a shape; its holes clockwise.
    if (ShapeUtils.isClockWise(contour)) contour.reverse()
    const cut = area.holes.map((hole) => {
      const ring = hole.map((p) => new Vector2(p.x, p.y))
      if (!ShapeUtils.isClockWise(ring)) ring.reverse()
      return ring
    })
    const first = points.length
    for (const p of [contour, ...cut].flat()) points.push({ x: p.x, y: p.y })
    for (const [i, j, k] of ShapeUtils.triangulateShape(contour, cut))
      index.push(first + i, first + j, first + k)
  }
  return { points, index }
}
