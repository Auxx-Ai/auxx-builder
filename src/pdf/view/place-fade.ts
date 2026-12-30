/**
 * Fade drawing: the part of a page outside a place (a zone's loops, even-odd, or an Isolate
 * window's rectangle) as triangles in page mm. The page view lays them over the page's tiles in the
 * paper colour at the fade's strength: a mask over the rendered page, never a re-render (the tiles
 * and their cache are untouched; the mesh is built once per place and page and moves with the
 * camera like every other mesh).
 *
 * The faded region is the page minus the place's filled region: the page with the outermost loops
 * as holes, and every loop at odd depth (a hole of the place) with its children cut out.
 */
import { clamp } from '../../units/numbers'
import { ShapeUtils, Vector2 } from 'three'
import type { Point2 } from '../../geometry/vec2'

/** Whether `point` lies inside `ring` (even-odd). */
function inRing(point: Point2, ring: readonly Point2[]): boolean {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]
    const b = ring[j]
    if (a.y > point.y !== b.y > point.y) {
      const x = ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y) + a.x
      if (point.x < x) inside = !inside
    }
  }
  return inside
}

/** Twice the signed area of `ring`. */
function doubleArea(ring: readonly Point2[]): number {
  let sum = 0
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++)
    sum += (ring[j].x - ring[i].x) * (ring[j].y + ring[i].y)
  return sum
}

/**
 * The triangles (three points each, page mm) that cover the page of `widthMm` × `heightMm` outside
 * the place bounded by `loops` (even-odd; loops do not cross, as a zone's and a window's). Loop
 * points are kept on the page. No loop: the whole page.
 */
export function placeFadeTriangles(
  page: { widthMm: number; heightMm: number },
  loops: readonly (readonly Point2[])[],
): Point2[][] {
  const rings = loops
    .map((loop) =>
      loop.map((p) => ({ x: clamp(p.x, 0, page.widthMm), y: clamp(p.y, 0, page.heightMm) })),
    )
    .filter((ring) => ring.length >= 3 && Math.abs(doubleArea(ring)) > 1e-9)
  // Each ring's depth: how many other rings hold it (loops do not cross: one point decides).
  const depths = rings.map(
    (ring, i) => rings.filter((other, j) => j !== i && inRing(ring[0], other)).length,
  )
  /** The rings directly inside ring `parent` (depth one more and held by it); -1: the page. */
  const childrenOf = (parent: number) =>
    rings.filter((ring, i) =>
      parent < 0
        ? depths[i] === 0
        : depths[i] === depths[parent] + 1 && inRing(ring[0], rings[parent]),
    )
  const pageRing: Point2[] = [
    { x: 0, y: 0 },
    { x: page.widthMm, y: 0 },
    { x: page.widthMm, y: page.heightMm },
    { x: 0, y: page.heightMm },
  ]
  const out: Point2[][] = []
  const cover = (contour: readonly Point2[], holes: readonly (readonly Point2[])[]) => {
    const v = (p: Point2) => new Vector2(p.x, p.y)
    const contourV = contour.map(v)
    const holesV = holes.map((hole) => hole.map(v))
    // Earcut (three's `ShapeUtils`) wants the contour counter-clockwise and holes clockwise.
    if (ShapeUtils.isClockWise(contourV)) contourV.reverse()
    for (const hole of holesV) if (!ShapeUtils.isClockWise(hole)) hole.reverse()
    const all = [...contourV, ...holesV.flat()]
    for (const [a, b, c] of ShapeUtils.triangulateShape(contourV, holesV))
      out.push([all[a], all[b], all[c]].map((p) => ({ x: p.x, y: p.y })))
  }
  cover(pageRing, childrenOf(-1))
  rings.forEach((ring, i) => {
    if (depths[i] % 2 === 1) cover(ring, childrenOf(i))
  })
  return out
}
