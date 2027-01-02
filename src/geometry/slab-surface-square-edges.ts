/**
 * Edges square to the slope (`SlabEdgeInput.cut`): the solid of a slab with one sloped plane whose
 * edge faces stand square to it, and the section of such a solid. The edge line is the top one: the
 * face runs from it down into the slab, uphill, so a high edge's underside reaches past its line
 * and a low edge's stays behind it. An eave between several slopes is cut by
 * `slab-surface-rafter-cut.ts` instead. Split from `slab-surface.ts`.
 */
import { isSlope, planeZ } from './slab-edge-planes'
import { EPS, triangulate } from './slab-plan-polygons'
import {
  sideOf,
  type PlaneDef,
  type Prepared,
  type SlabMesh,
  type SlabSegment3,
  type SlabSurfaceInput,
} from './slab-surface'
import { eaveCuts, weldMesh } from './slab-surface-rafter-cut'
import {
  addScaled,
  classifySegments,
  distance,
  dot,
  lineIntersection,
  perpendicular,
  pointInPolygon,
  pointSegmentDistance,
  signedArea,
  sub,
  unit,
  type Point2,
} from './vec2'

/** Whether edge `index` of the outline is cut square to the slope. */
export const isSquareEdge = (input: SlabSurfaceInput, index: number): boolean =>
  input.edges?.[index]?.cut === 'square'

/** Whether any edge asks for a square cut the slab can have (a shape and a soffit have none). */
export const hasSquareEdges = (input: SlabSurfaceInput): boolean =>
  !input.shape && !input.soffit && (input.edges?.some((edge) => edge?.cut === 'square') ?? false)

/** A slab with one sloped plane and square edges. */
export interface SquareSlab {
  mesh: SlabMesh
  /** By edge of the outline: how far its face runs outward (inward: negative) per depth, not 0. */
  shifts: ReadonlyMap<number, number>
  /** The whole slab's top and its thickness (a layer's input carries the layers around it). */
  top: PlaneDef
  topAboveMm: number
  depthMm: number
}

const LEAST_SHIFT = 1e-9

/** The solid of `input` where its square edges need one of their own, or null; kept per slab. */
export function squareSlab(prepared: Prepared, input: SlabSurfaceInput): SquareSlab | null {
  if (prepared.square === undefined) prepared.square = buildSquareSlab(prepared, input)
  return prepared.square
}

function buildSquareSlab(prepared: Prepared, input: SlabSurfaceInput): SquareSlab | null {
  const { reference } = prepared.planes
  if (
    !hasSquareEdges(input) ||
    !prepared.usable ||
    prepared.insideCorners ||
    reference.length !== 1 ||
    !isSlope(reference[0].slopeRadians) ||
    !(input.thicknessMm > 0)
  )
    return null
  const top = prepared.planes[sideOf(prepared, 'top')][0],
    under = prepared.planes[sideOf(prepared, 'underside')][0],
    cos = Math.cos(top.slopeRadians)
  const above = input.rafterCutAboveMm ?? 0,
    depthMm = above + input.thicknessMm + (input.rafterCutBelowMm ?? 0)
  const eaves = eaveCuts(prepared, input)
  const outline = prepared.boundary.filter(({ loop }) => loop === 'outer')
  const shifts = new Map<number, number>()
  const edges = outline.map(({ a, b, edge }) => {
    const along = unit(sub(b, a)) ?? { x: 1, y: 0 },
      outward = perpendicular({ x: -along.x, y: -along.y })
    const square = isSquareEdge(input, edge) || eaves.get(edge)?.kind === 'two-cut-square'
    const shift = square ? (top.a * outward.x + top.b * outward.y) * cos : 0
    if (Math.abs(shift) > LEAST_SHIFT) shifts.set(edge, shift)
    return { a, along, outward, shift }
  })
  if (!shifts.size) return null

  /** The outline at a depth below the whole slab's top, with every edge's first point. */
  const ringAt = (depth: number): { points: Point2[]; starts: number[] } => {
    const points: Point2[] = [],
      starts: number[] = []
    edges.forEach((edge, k) => {
      const before = edges[(k + edges.length - 1) % edges.length]
      const onBefore = addScaled(edge.a, before.outward, before.shift * depth),
        onAfter = addScaled(edge.a, edge.outward, edge.shift * depth)
      const hit = lineIntersection(
        onBefore,
        addScaled(onBefore, before.along, 1),
        onAfter,
        addScaled(onAfter, edge.along, 1),
      )
      if (hit) points.push(hit.point)
      else if (Math.abs(before.shift - edge.shift) <= LEAST_SHIFT) points.push(onAfter)
      // Two edges on one line, one square and one plumb: a step between them.
      else points.push(onBefore, onAfter)
      starts.push(points.length - 1)
    })
    return { points, starts }
  }
  const deepest = ringAt(depthMm)
  // An edge its neighbors close over at the bottom has no face: the slab keeps its plumb edges.
  if (
    edges.some(({ along }, k) => {
      const from = deepest.points[deepest.starts[k]],
        to = deepest.points[(deepest.starts[k] + 1) % deepest.points.length]
      return dot(sub(to, from), along) <= EPS
    }) ||
    crossesItself(deepest.points, prepared.holes)
  )
    return null

  const upper = ringAt(above).points,
    lower = ringAt(above + input.thicknessMm).points
  const solid = weldMesh(loft(upper, top, lower, under, prepared.holes))
  let soffitMm = -Infinity
  for (const eave of eaves.values())
    if (eave.kind !== 'plumb' && !isSquareEdge(input, eave.edge))
      soffitMm = Math.max(soffitMm, eave.soffitMm)
  return {
    mesh: soffitMm > lowest(solid) + EPS ? weldMesh(cutBelow(solid, soffitMm)) : solid,
    shifts,
    top,
    topAboveMm: above / cos,
    depthMm,
  }
}

function crossesItself(ring: readonly Point2[], holes: readonly Point2[][]): boolean {
  const n = ring.length
  for (let i = 0; i < n; i += 1) {
    const a = ring[i],
      b = ring[(i + 1) % n]
    for (let j = i + 2; j < n; j += 1)
      if (
        (i > 0 || j < n - 1) &&
        classifySegments(a, b, ring[j], ring[(j + 1) % n], EPS).kind !== 'disjoint'
      )
        return true
    for (const hole of holes)
      for (let j = 0; j < hole.length; j += 1)
        if (classifySegments(a, b, hole[j], hole[(j + 1) % hole.length], EPS).kind !== 'disjoint')
          return true
  }
  return false
}

const lowest = (mesh: SlabMesh): number => {
  let z = Infinity
  for (let i = 2; i < mesh.positions.length; i += 3) z = Math.min(z, mesh.positions[i])
  return z
}

/** A mesh as it is built: every vertex on its own, made one by `weldMesh`. */
class Triangles {
  readonly positions: number[] = []
  readonly indices: number[] = []
  add(...points: readonly (readonly [number, number, number])[]): void {
    for (const point of points) this.indices.push(this.positions.push(...point) / 3 - 1)
  }
  /** The level or sloped polygon `rings` (counterclockwise, holes clockwise) facing up or down. */
  face(rings: readonly (readonly Point2[])[], zOf: (p: Point2) => number, up: boolean): void {
    const [outer, ...holes] = rings
    const at = (p: Point2) => [p.x, p.y, zOf(p)] as const
    for (const [a, b, c] of conforming(
      triangulate(
        outer,
        holes.map((h) => [...h]),
      ),
      rings.flat(),
    ))
      if (up) this.add(at(a), at(b), at(c))
      else this.add(at(a), at(c), at(b))
  }
}

/**
 * `triangles` split where one of `points` lies inside an edge, so both sides of every edge have the
 * same vertices (the triangulation leaves out points on a straight run).
 */
function conforming(triangles: readonly Point2[][], points: readonly Point2[]): Point2[][] {
  return triangles.flatMap((triangle) => {
    const ring = triangle.flatMap((a, i) => {
      const b = triangle[(i + 1) % 3],
        along = sub(b, a)
      const inside = points
        .filter(
          (p) =>
            distance(p, a) > EPS && distance(p, b) > EPS && pointSegmentDistance(p, a, b) <= EPS,
        )
        .sort((p, q) => dot(sub(p, a), along) - dot(sub(q, a), along))
      return [a, ...inside]
    })
    if (ring.length === 3) return [triangle]
    const hub = {
      x: (triangle[0].x + triangle[1].x + triangle[2].x) / 3,
      y: (triangle[0].y + triangle[1].y + triangle[2].y) / 3,
    }
    return ring.map((a, i) => [hub, a, ring[(i + 1) % ring.length]])
  })
}

/** The closed solid between two outlines of as many points on two planes; holes stay plumb. */
function loft(
  upper: Point2[],
  top: PlaneDef,
  lower: Point2[],
  under: PlaneDef,
  holes: readonly Point2[][],
): SlabMesh {
  const solid = new Triangles()
  const high = (p: Point2) => planeZ(top, p),
    low = (p: Point2) => planeZ(under, p)
  solid.face([upper, ...holes], high, true)
  solid.face([lower, ...holes], low, false)
  const sides = (from: readonly Point2[], to: readonly Point2[]) =>
    from.forEach((p, i) => {
      const j = (i + 1) % from.length
      const bottom = [p.x, p.y, low(p)] as const,
        nextBottom = [from[j].x, from[j].y, low(from[j])] as const,
        above = [to[i].x, to[i].y, high(to[i])] as const,
        nextAbove = [to[j].x, to[j].y, high(to[j])] as const
      solid.add(bottom, nextBottom, nextAbove)
      solid.add(bottom, nextAbove, above)
    })
  sides(lower, upper)
  for (const hole of holes) sides(hole, hole)
  return solid
}

/** A closed mesh without its part below `zMm`, closed there by a level face (a two-cut's soffit). */
function cutBelow(mesh: SlabMesh, zMm: number): SlabMesh {
  const kept = new Triangles()
  const p = mesh.positions
  const at = (i: number) => [p[3 * i], p[3 * i + 1], p[3 * i + 2]] as const
  const height = (i: number) => {
    const h = p[3 * i + 2] - zMm
    return Math.abs(h) <= EPS ? 0 : h
  }
  /** The crossing of an edge with the level, from the same end whichever triangle asks. */
  const crossing = (i: number, j: number) => {
    const [from, to] = i < j ? [i, j] : [j, i]
    const a = at(from),
      b = at(to),
      t = height(from) / (height(from) - height(to))
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, zMm] as const
  }
  const level = (i: number) => (height(i) === 0 ? ([p[3 * i], p[3 * i + 1], zMm] as const) : at(i))
  for (let t = 0; t + 2 < mesh.indices.length; t += 3) {
    const corners = [mesh.indices[t], mesh.indices[t + 1], mesh.indices[t + 2]]
    if (corners.every((i) => height(i) <= 0)) continue
    const polygon: (readonly [number, number, number])[] = []
    corners.forEach((i, k) => {
      const j = corners[(k + 1) % 3]
      if (height(i) >= 0) polygon.push(level(i))
      if (height(i) * height(j) < 0) polygon.push(crossing(i, j))
    })
    for (let k = 1; k + 1 < polygon.length; k += 1) kept.add(polygon[0], polygon[k], polygon[k + 1])
  }
  const open = weldMesh(kept)
  // The soffit lies on the open edges, run the other way: counterclockwise from above as they are.
  const rings = openRings(open.indices).map((ring) =>
    ring.map((i) => ({ x: open.positions[3 * i], y: open.positions[3 * i + 1] })),
  )
  const closed = new Triangles()
  closed.positions.push(...open.positions)
  closed.indices.push(...open.indices)
  const holes = rings.filter((ring) => signedArea(ring) < 0)
  for (const shell of rings.filter((ring) => signedArea(ring) > 0))
    closed.face(
      [shell, ...holes.filter((hole) => pointInPolygon(hole[0], shell))],
      () => zMm,
      false,
    )
  return closed
}

/** The edges of `indices` without a twin running the other way, chained into rings. */
function openRings(indices: readonly number[]): number[][] {
  const next = new Map<number, number[]>()
  for (const [u, v] of openEdges(indices)) next.set(u, [...(next.get(u) ?? []), v])
  const rings: number[][] = []
  for (const start of next.keys())
    while (next.get(start)?.length) {
      const ring = [start]
      let at = next.get(start)!.pop()
      while (at !== undefined && at !== start) {
        ring.push(at)
        at = next.get(at)?.pop()
      }
      if (ring.length > 2) rings.push(ring)
    }
  return rings
}

function openEdges(indices: readonly number[]): [number, number][] {
  const directed = new Map<string, [number, number]>()
  for (let t = 0; t + 2 < indices.length; t += 3)
    for (let k = 0; k < 3; k += 1) {
      const u = indices[t + k],
        v = indices[t + ((k + 1) % 3)]
      if (!directed.delete(`${v}:${u}`)) directed.set(`${u}:${v}`, [u, v])
    }
  return [...directed.values()]
}

/**
 * The volume under the solid's faces that look up (`top`) or down, to the level `floorMm`: the
 * first less the second is the solid, as `slabVolumeBelow` gives a joined roof.
 */
export function squareVolumeBelow({ mesh }: SquareSlab, top: boolean, floorMm: number): SlabMesh {
  const p = mesh.positions
  const faces: number[] = []
  for (let t = 0; t + 2 < mesh.indices.length; t += 3) {
    const [i, j, k] = [mesh.indices[t], mesh.indices[t + 1], mesh.indices[t + 2]]
    const up =
      (p[3 * j] - p[3 * i]) * (p[3 * k + 1] - p[3 * i + 1]) -
      (p[3 * j + 1] - p[3 * i + 1]) * (p[3 * k] - p[3 * i])
    // An upright face has no plan area beyond rounding.
    if (Math.abs(up) <= EPS) continue
    if (up > 0 && top) faces.push(i, j, k)
    else if (up < 0 && !top) faces.push(i, k, j)
  }
  const n = p.length / 3
  const positions = p.slice()
  for (let i = 0; i < n; i += 1) positions.push(p[3 * i], p[3 * i + 1], floorMm)
  const indices = [...faces]
  for (let t = 0; t < faces.length; t += 3)
    indices.push(faces[t] + n, faces[t + 2] + n, faces[t + 1] + n)
  for (const [u, v] of openEdges(faces)) indices.push(u + n, v + n, v, u + n, v, u)
  return { positions, indices }
}

/** The square face over the outline from `a` to `b` of an edge that has one (`SlabFaceLine.cutFace`). */
export function squareFaceOf(
  { shifts, top, topAboveMm, depthMm }: SquareSlab,
  edge: number,
  a: Point2,
  b: Point2,
): { top: SlabSegment3; bottom: SlabSegment3 } | null {
  const shift = shifts.get(edge),
    along = unit(sub(b, a))
  if (shift === undefined || !along) return null
  // The face runs along the plane's gradient, whichever way the line does.
  const across = perpendicular(along)
  const side = Math.sign(top.a * across.x + top.b * across.y) * Math.abs(shift) * depthMm
  const fall = depthMm / Math.cos(top.slopeRadians)
  const topOf = (p: Point2) => [p.x, p.y, planeZ(top, p) + topAboveMm] as const
  const bottomOf = (p: Point2) => {
    const q = addScaled(p, across, side)
    return [q.x, q.y, planeZ(top, q) + topAboveMm - fall] as const
  }
  return {
    top: { a: [...topOf(a)], b: [...topOf(b)] },
    bottom: { a: [...bottomOf(a)], b: [...bottomOf(b)] },
  }
}

/**
 * The closed mesh `mesh` cut by the upright plane through `a` and `b`: rings of the distance along
 * `a` to `b` and the elevation, solids counterclockwise and voids clockwise.
 */
export function closedMeshSection(
  mesh: SlabMesh,
  a: Point2,
  b: Point2,
): { u: number; z: number }[][] {
  const along = unit(sub(b, a))
  if (!along) return []
  const across = perpendicular(along),
    p = mesh.positions
  const planOf = (i: number): Point2 => sub({ x: p[3 * i], y: p[3 * i + 1] }, a)
  // A vertex on the plane counts as beyond it, so every ring closes.
  const beyond = (i: number) => dot(planOf(i), across) >= 0
  const next = new Map<string, string>(),
    points = new Map<string, { u: number; z: number }>()
  const point = (i: number, j: number): string => {
    const key = i < j ? `${i}:${j}` : `${j}:${i}`
    if (!points.has(key)) {
      const [from, to] = i < j ? [i, j] : [j, i]
      const d = dot(planOf(from), across),
        t = d / (d - dot(planOf(to), across))
      const u = dot(planOf(from), along),
        z = p[3 * from + 2]
      points.set(key, {
        u: u + (dot(planOf(to), along) - u) * t,
        z: z + (p[3 * to + 2] - z) * t,
      })
    }
    return key
  }
  for (let t = 0; t + 2 < mesh.indices.length; t += 3) {
    let from = '',
      to = ''
    for (let k = 0; k < 3; k += 1) {
      const i = mesh.indices[t + k],
        j = mesh.indices[t + ((k + 1) % 3)]
      if (beyond(i) === beyond(j)) continue
      if (beyond(i)) from = point(i, j)
      else to = point(i, j)
    }
    if (to) next.set(to, from)
  }
  const rings: { u: number; z: number }[][] = []
  for (const start of [...next.keys()]) {
    const ring: { u: number; z: number }[] = []
    let at: string | undefined = start
    while (at !== undefined && next.has(at)) {
      const here = points.get(at)!,
        last = ring.at(-1)
      if (!last || Math.hypot(here.u - last.u, here.z - last.z) > EPS) ring.push(here)
      const after: string | undefined = next.get(at)
      next.delete(at)
      at = after
    }
    if (ring.length > 2) rings.push(ring)
  }
  return rings
}
