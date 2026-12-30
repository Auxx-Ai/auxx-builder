/**
 * The depth of a floor's soffit regions below its nominal underside, as convex plan pieces each
 * with a linear depth. Pure and renderer-free; millimetres and radians. `slab-surface.ts` lowers
 * the underside by these depths; the deepest wins.
 *
 * Model. A region's depth is its drop inside its loop (the flat bottom). Outside, every sloped edge
 * has a face falling outward at its angle from the drop at the edge to 0 over a run of
 * drop / tan(angle). Neighbouring faces are mitered: on a convex loop the depth is the least of
 * every face (the intersection of the half-spaces under them, so different angles give hips off
 * the bisector); on a loop that is not convex a face is cut by its neighbour's face at a convex
 * corner and by its neighbour's line at a reflex one, where the faces of both edges overlap and the
 * deeper counts. A vertical edge (π/2) is a face over `VERTICAL_RUN_MM`: a step a surface of
 * heights can hold.
 */
import { cross, dot, perpendicular, signedArea, sub, turn, unit } from './vec2'
import type { Point2 } from './vec2'

/**
 * Whether the closed ring `points` is convex, either winding; collinear and repeated points are
 * allowed. The turn of each corner is compared as the sine of its angle, so the test does not
 * depend on the ring's size.
 */
export function isConvexRing(points: readonly Point2[]): boolean {
  let sign = 0
  const count = points.length
  if (count < 3) return false
  for (let i = 0; i < count; i++) {
    const a = points[i],
      b = points[(i + 1) % count],
      c = points[(i + 2) % count]
    const ux = b.x - a.x,
      uy = b.y - a.y,
      vx = c.x - b.x,
      vy = c.y - b.y
    const lengths = Math.hypot(ux, uy) * Math.hypot(vx, vy)
    if (!lengths) continue
    const turn = (ux * vy - uy * vx) / lengths
    if (Math.abs(turn) < 1e-9) continue
    if (sign && Math.sign(turn) !== sign) return false
    sign = Math.sign(turn)
  }
  return sign !== 0
}

export interface SlabSoffitRegionInput {
  /** The flat bottom's outline, world XY, either winding. */
  loop: readonly Point2[]
  /** Depth of the flat bottom below the nominal underside (mm, > 0). */
  dropMm: number
  /** Per edge of `loop` as given (from `loop[i]` to `loop[i + 1]`): the transition angle. */
  edgeRadians: readonly number[]
}

/** Depth = a·x + b·y + c (mm below the nominal underside). */
export interface SoffitDepth {
  a: number
  b: number
  c: number
}

/** A convex plan piece, counterclockwise, with its depth. */
export interface SoffitPiece {
  polygon: Point2[]
  depth: SoffitDepth
}

/** The run of a vertical transition (mm): steep enough to read as vertical, wide enough to weld. */
export const VERTICAL_RUN_MM = 0.1

/** Two points closer than this are one; a piece thinner than this has no area. */
const EPS = 1e-6

const depthAt = (depth: SoffitDepth, p: Point2): number => depth.a * p.x + depth.b * p.y + depth.c

/** The part of a convex polygon where `value(p) ≤ 0` (Sutherland–Hodgman against one half plane). */
export function clipHalfPlane(polygon: readonly Point2[], value: (p: Point2) => number): Point2[] {
  const result: Point2[] = []
  for (let index = 0; index < polygon.length; index += 1) {
    const p = polygon[index],
      q = polygon[(index + 1) % polygon.length]
    const vp = value(p),
      vq = value(q)
    if (vp <= EPS) result.push(p)
    if ((vp < -EPS && vq > EPS) || (vp > EPS && vq < -EPS)) {
      const t = vp / (vp - vq)
      result.push({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t })
    }
  }
  return result.length >= 3 && signedArea(result) > EPS ? result : []
}

/** Ear clipping of a simple counterclockwise loop into counterclockwise triangles. */
function earClip(loop: readonly Point2[]): Point2[][] {
  const live = [...loop]
  const triangles: Point2[][] = []
  const inside = (p: Point2, a: Point2, b: Point2, c: Point2) =>
    turn(a, b, p) >= -EPS && turn(b, c, p) >= -EPS && turn(c, a, p) >= -EPS
  let guard = live.length * live.length + 8
  while (live.length > 3 && guard-- > 0) {
    let cut = -1
    for (let i = 0; i < live.length; i += 1) {
      const a = live[(i - 1 + live.length) % live.length],
        b = live[i],
        c = live[(i + 1) % live.length]
      const area = turn(a, b, c)
      if (Math.abs(area) <= EPS) {
        cut = i
        break
      }
      if (area < 0) continue
      if (live.some((p) => p !== a && p !== b && p !== c && inside(p, a, b, c))) continue
      triangles.push([a, b, c])
      cut = i
      break
    }
    if (cut < 0) break
    live.splice(cut, 1)
  }
  if (live.length === 3 && turn(live[0], live[1], live[2]) > EPS) triangles.push([...live])
  return triangles
}

/** The loop without repeated points, counterclockwise, with its angles in the same order. */
function oriented(region: SlabSoffitRegionInput): { loop: Point2[]; radians: number[] } | null {
  const n = region.loop.length
  let loop = region.loop.map((p) => ({ x: p.x, y: p.y }))
  let radians = loop.map((_, i) => region.edgeRadians[i] ?? Math.PI / 2)
  if (signedArea(loop) < 0) {
    // Reversed: edge i (loop[i] → loop[i+1]) becomes the edge from the reversed point n-2-i.
    loop = loop.reverse()
    radians = loop.map((_, i) => region.edgeRadians[(2 * n - 2 - i) % n] ?? Math.PI / 2)
  }
  const keepLoop: Point2[] = [],
    keepRadians: number[] = []
  loop.forEach((p, i) => {
    const next = loop[(i + 1) % loop.length]
    if (Math.hypot(next.x - p.x, next.y - p.y) <= EPS) return
    keepLoop.push(p)
    keepRadians.push(radians[i])
  })
  return keepLoop.length >= 3 && signedArea(keepLoop) > EPS
    ? { loop: keepLoop, radians: keepRadians }
    : null
}

/**
 * The pieces of one region: its flat bottom (convex parts at the drop) and one piece per edge for
 * its transition. Empty for a region without area or drop.
 */
export function soffitRegionPieces(region: SlabSoffitRegionInput): SoffitPiece[] {
  const drop = region.dropMm
  if (!(drop > 0) || !Number.isFinite(drop)) return []
  const prepared = oriented(region)
  if (!prepared) return []
  const { loop, radians } = prepared
  const n = loop.length
  const flat: SoffitDepth = { a: 0, b: 0, c: drop }
  const convex = isConvexRing(loop)
  const pieces: SoffitPiece[] = (convex ? [loop] : earClip(loop)).map((polygon) => ({
    polygon,
    depth: flat,
  }))
  // Per edge: its outward normal, start point, slope (tan) and run.
  const edges = loop.map((a, i) => {
    const b = loop[(i + 1) % n]
    const direction = unit(sub(b, a)) ?? { x: 1, y: 0 }
    const outward = { x: -perpendicular(direction).x, y: -perpendicular(direction).y }
    const angle = Math.min(Math.max(radians[i], 1e-6), Math.PI / 2)
    const run = angle >= Math.PI / 2 - 1e-9 ? VERTICAL_RUN_MM : drop / Math.tan(angle)
    return { a, b, direction, outward, tangent: drop / run, run }
  })
  /** Outward distance of `p` from edge `i`'s line. */
  const s = (i: number, p: Point2): number => dot(sub(p, edges[i].a), edges[i].outward)
  let reach = 0
  for (const edge of edges) reach = Math.max(reach, edge.run)
  const xs = loop.map((p) => p.x),
    ys = loop.map((p) => p.y)
  const pad = reach + 1
  const box: Point2[] = [
    { x: Math.min(...xs) - pad, y: Math.min(...ys) - pad },
    { x: Math.max(...xs) + pad, y: Math.min(...ys) - pad },
    { x: Math.max(...xs) + pad, y: Math.max(...ys) + pad },
    { x: Math.min(...xs) - pad, y: Math.max(...ys) + pad },
  ]
  for (let i = 0; i < n; i += 1) {
    const edge = edges[i]
    let polygon: Point2[] = box
    const clip = (value: (p: Point2) => number) => {
      if (polygon.length) polygon = clipHalfPlane(polygon, value)
    }
    clip((p) => -s(i, p))
    clip((p) => s(i, p) - edge.run)
    // This face is where it is the shallowest of its neighbours (miter): t_e·s_e ≥ t_f·s_f.
    const shallower = (f: number) => (p: Point2) =>
      edges[f].tangent * s(f, p) - edge.tangent * s(i, p)
    if (convex) {
      for (let f = 0; f < n; f += 1) if (f !== i) clip(shallower(f))
    } else
      for (const [f, corner, sign] of [
        [(i - 1 + n) % n, edge.a, -1],
        [(i + 1) % n, edge.b, 1],
      ] as const) {
        const before = sign < 0 ? edges[f].direction : edge.direction,
          after = sign < 0 ? edge.direction : edges[f].direction
        const bend = cross(before, after)
        if (Math.abs(bend) <= 1e-9)
          // Collinear neighbours: the faces part square to the edge at the shared corner.
          clip((p) => sign * dot(sub(p, corner), edge.direction))
        else if (bend > 0) clip(shallower(f))
        else clip((p) => -s(f, p))
      }
    if (polygon.length)
      pieces.push({
        polygon,
        depth: {
          a: -edge.tangent * edge.outward.x,
          b: -edge.tangent * edge.outward.y,
          c: drop + edge.tangent * dot(edge.a, edge.outward),
        },
      })
  }
  return pieces
}

/** The pieces of every region, in region order. */
export function soffitPieces(regions: readonly SlabSoffitRegionInput[]): SoffitPiece[] {
  return regions.flatMap(soffitRegionPieces)
}

/** Whether `p` lies in a convex counterclockwise polygon (boundary included). */
const inConvex = (polygon: readonly Point2[], p: Point2): boolean =>
  polygon.every((a, i) => turn(a, polygon[(i + 1) % polygon.length], p) >= -1e-6)

/** The depth at `p`: the deepest piece covering it, 0 where none does. */
export function soffitDepthAt(pieces: readonly SoffitPiece[], p: Point2): number {
  let best = 0
  for (const piece of pieces)
    if (inConvex(piece.polygon, p)) best = Math.max(best, depthAt(piece.depth, p))
  return best
}

/** A convex cell of a partition being lowered: its polygon and the depth it has so far. */
export interface SoffitCell<T> {
  polygon: Point2[]
  depth: SoffitDepth
  data: T
}

/**
 * `cells` (convex, counterclockwise, a partition) split so each part has one depth, the deepest of
 * the pieces over it (0 outside every piece). `data` is carried to every part.
 */
export function deepenCells<T>(
  cells: readonly SoffitCell<T>[],
  pieces: readonly SoffitPiece[],
): SoffitCell<T>[] {
  let current = [...cells]
  for (const piece of pieces) {
    const px = piece.polygon.map((p) => p.x),
      py = piece.polygon.map((p) => p.y)
    const minX = Math.min(...px),
      maxX = Math.max(...px),
      minY = Math.min(...py),
      maxY = Math.max(...py)
    const next: SoffitCell<T>[] = []
    for (const cell of current) {
      if (
        cell.polygon.every((p) => p.x < minX - EPS) ||
        cell.polygon.every((p) => p.x > maxX + EPS) ||
        cell.polygon.every((p) => p.y < minY - EPS) ||
        cell.polygon.every((p) => p.y > maxY + EPS)
      ) {
        next.push(cell)
        continue
      }
      // The piece's edges as half planes: inside is `value ≤ 0`.
      const sides = piece.polygon.map((a, i) => {
        const b = piece.polygon[(i + 1) % piece.polygon.length]
        const direction = unit(sub(b, a))
        return (p: Point2) => (direction ? -cross(direction, sub(p, a)) : -1)
      })
      let inside: Point2[] = cell.polygon
      for (const side of sides) if (inside.length) inside = clipHalfPlane(inside, side)
      if (!inside.length) {
        next.push(cell)
        continue
      }
      // The rest of the cell: outside edge k and inside the edges before it.
      let rest: Point2[] = cell.polygon
      for (const side of sides) {
        if (!rest.length) break
        const outside = clipHalfPlane(rest, (p) => -side(p))
        if (outside.length) next.push({ ...cell, polygon: outside })
        rest = clipHalfPlane(rest, side)
      }
      // Inside the piece: the deeper of the two, split along the line where they are equal.
      const difference = (p: Point2) => depthAt(cell.depth, p) - depthAt(piece.depth, p)
      const deeper = clipHalfPlane(inside, difference)
      const kept = clipHalfPlane(inside, (p) => -difference(p))
      if (deeper.length) next.push({ ...cell, polygon: deeper, depth: piece.depth })
      if (kept.length) next.push({ ...cell, polygon: kept })
    }
    current = next
  }
  return current
}
