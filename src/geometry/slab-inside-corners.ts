/**
 * The surface of a slab whose outline has inside corners and several sloped edges: the wavefront's
 * cells (`roof-wavefront.ts`) joined to faces, cut to the outline and its holes and triangulated,
 * as a partition with a height per point. Every accessor of `slab-surface.ts` reads it cell by
 * cell, as it reads a shape. A result is checked before use and refused, with the drawn edge at
 * fault, when it is no roof.
 */
import { constrainedDelaunay, ConstrainedDelaunayError } from './constrained-delaunay'
import { roofWavefront, type WavefrontEdge, type WavefrontProblem } from './roof-wavefront'
import { boxOf, EPS, ON_SEGMENT } from './slab-plan-polygons'
import { breakHeightMm, eavePlane, planeZ } from './slab-edge-planes'
import { type Partition, type PlaneDef, type Prepared } from './slab-surface'
import {
  cross,
  distance,
  length,
  lerp,
  locatePointInPolygon,
  orientation,
  pointSegmentDistance,
  projectPointOnSegment,
  samePoint,
  signedArea,
  sub,
  turn,
  type Point2,
} from './vec2'

export interface InsideCornerProblem {
  /**
   * Why there is no surface: the wavefront's reasons, 'gable' for an edge without a slope at an
   * inside corner (ICR6), 'jump' where two faces do not meet.
   */
  reason: WavefrontProblem['reason'] | 'gable' | 'jump'
  /** Index of the edge at fault in the loop given (outer loop when `hole` is absent). */
  edge: number
  /** Index of the hole loop (0-based) when the edge at fault belongs to a hole. */
  hole?: number
}

/**
 * What a user reads for a roof that cannot be built: the edge at fault by its number along its
 * loop, as the Edges list names it ("Eave 4" or "Courtyard eave 4"), and the way out.
 */
export function insideCornerMessage(
  reason: InsideCornerProblem['reason'],
  number: number,
  hole?: number,
): string {
  const eave = hole === undefined ? `Eave ${number}` : `Courtyard eave ${number}`
  if (reason === 'gable')
    return `Gable end ${number} meets an inside corner. Give it a slope, or draw two overlapping roofs.`
  if (reason === 'vanishes' || reason === 'covered')
    return `${eave} is cut off by the slopes beside it. Make their slopes, offsets or overhangs more alike, or draw two overlapping roofs.`
  return `The slopes around ${eave.toLowerCase()} do not meet in one roof. Make their slopes, offsets or overhangs more alike, or draw two overlapping roofs.`
}

/**
 * Points closer than this are one, and a point this close to a side lies on it, in millimeters. Wide
 * enough to bring together the events of an outline that was turned and rounded. A width at which
 * the lines do not come out clean is followed by the next one.
 */
const NODE_MM = [0.02, 0.005, 0.05] as const
/** Faces may differ by this much where they meet, per unit of the steepest rise. */
const JUMP_MM = 0.1
/** Two planes closer than this along a line are one slope there. */
export const ONE_SLOPE_MM = 0.1
/** A shorter line, or stretch of an eave, is left over from events that nearly coincide. */
export const LEAST_LINE_MM = 1
/** A line that rises less than this per millimeter is level: a ridge. */
const LEVEL_RISE = 1e-3
/** A triangle narrower than this may lie between two faces, or on a line run over twice. */
const THIN_MM = 0.05

/**
 * An edge without a slope that ends in an inside corner, or -1. `outer` in either winding;
 * `slopes(i)` tells whether edge `i` has a slope.
 */
export function gableAtInsideCorner(
  outer: readonly Point2[],
  slopes: (edge: number) => boolean,
): number {
  const count = outer.length,
    winding = Math.sign(signedArea(outer))
  for (let index = 0; index < count; index += 1) {
    const before = (index + count - 1) % count
    const side = orientation(outer[before], outer[index], outer[(index + 1) % count], EPS)
    if (side * winding >= 0) continue
    if (!slopes(index)) return index
    if (!slopes(before)) return before
  }
  return -1
}

/**
 * Whether two faces that meet from `p` to `q` are one slope: their planes differ by less than an
 * outline turned and rounded leaves between edges drawn on one line.
 */
const oneSlope = (first: PlaneDef, second: PlaneDef, p: Point2, q: Point2): boolean =>
  Math.hypot(first.a - second.a, first.b - second.b) <= 1e-6 &&
  Math.abs(planeZ(first, p) - planeZ(second, p)) <= ONE_SLOPE_MM &&
  Math.abs(planeZ(first, q) - planeZ(second, q)) <= ONE_SLOPE_MM

/**
 * What the line `u → v` between two faces is, the first plane on its left: a valley where the faces
 * rise away from it, else a hip, or a ridge where it is level; the flat strip's sides are flat edges,
 * and a level line between the slopes below and above a roof's break is a break, whichever way it folds.
 * Read from the planes, so a short piece of a line is what the whole line is.
 */
export function insideCornerLineKind(
  { planes, points }: Partition,
  { u, v, planes: [left, right] }: { u: number; v: number; planes: number[] },
): 'ridge' | 'hip' | 'valley' | 'flat-edge' | 'break' {
  const own = planes[left],
    beyond = planes[right]
  if (own.edge === 'flat' || beyond.edge === 'flat') return 'flat-edge'
  const fold = { x: beyond.a - own.a, y: beyond.b - own.b }
  const along = { x: -fold.y, y: fold.x }
  const level = Math.abs(own.a * along.x + own.b * along.y) <= LEVEL_RISE * length(fold)
  if (level && own.above !== beyond.above) return 'break'
  // Left of the line the plane beyond lies higher on a convex fold, where the roof is the lower one.
  if (cross(sub(points[v], points[u]), fold) < 0) return 'valley'
  return level ? 'ridge' : 'hip'
}

/** Points numbered by place. */
class Nodes {
  constructor(readonly reachMm: number) {}
  readonly points: Point2[] = []
  private readonly known = new Map<Point2, number>()
  id(p: Point2): number {
    let id = this.known.get(p)
    if (id === undefined) {
      id = this.points.findIndex(
        (point) => Math.abs(point.x - p.x) <= this.reachMm && samePoint(point, p, this.reachMm),
      )
      if (id < 0) id = this.points.push(p) - 1
      this.known.set(p, id)
    }
    return id
  }
  /** Puts every node that lies on one of `sides` exactly on the nearest one, their ends aside. */
  onto(sides: readonly [number, number][]): void {
    const { points } = this
    const ends = new Set(sides.flat())
    points.forEach((p, id) => {
      if (ends.has(id)) return
      let least = this.reachMm,
        nearest: [number, number] | null = null
      for (const side of sides) {
        const off = pointSegmentDistance(p, points[side[0]], points[side[1]])
        if (off > least || (nearest && off === least)) continue
        least = off
        nearest = side
      }
      if (nearest && least > 0)
        points[id] = projectPointOnSegment(p, points[nearest[0]], points[nearest[1]]).point
    })
  }
}

interface Face {
  plane: number
  /** Directed sides with the face on their left. */
  sides: [number, number][]
}

/**
 * The wavefront's cells joined to faces along the sides they share. Cells that touch on one slope
 * are one face, named by its lowest edge, as the lower envelope of a convex outline names it: the
 * two eaves beside a wing are one slope once the wing's ridge ends.
 */
function facesOf(
  cells: readonly { plane: number; polygon: Point2[] }[],
  planes: PlaneDef[],
  nodes: Nodes,
): Face[] {
  const parent = cells.map((_, index) => index)
  const root = (index: number): number => {
    while (parent[index] !== index) index = parent[index] = parent[parent[index]]
    return index
  }
  const { points } = nodes
  // Union all flat-top rings into one face: on a courtyard with a break the flat top is an
  // annulus whose outer CCW ring and inner CW ring share no edge.
  let firstFlat = -1
  cells.forEach(({ plane }, cell) => {
    if (planes[plane].edge === 'flat') {
      if (firstFlat < 0) firstFlat = cell
      else parent[root(cell)] = root(firstFlat)
    }
  })
  const open = new Map<string, number>()
  const sides = cells.map(({ polygon, plane }, cell) => {
    const ring = polygon.map((p) => nodes.id(p))
    return ring.flatMap((from, at): [number, number][] => {
      const to = ring[(at + 1) % ring.length]
      if (from === to) return []
      const other = open.get(`${to}:${from}`)
      open.set(`${from}:${to}`, cell)
      if (other !== undefined) {
        const beside = cells[other].plane
        if (plane === beside || oneSlope(planes[plane], planes[beside], points[from], points[to]))
          parent[root(cell)] = root(other)
      }
      return [[from, to]]
    })
  })
  const faces = new Map<number, { plane: number; sides: Map<string, [number, number][]> }>()
  cells.forEach(({ plane }, index) => {
    let face = faces.get(root(index))
    if (!face) faces.set(root(index), (face = { plane, sides: new Map() }))
    face.plane = Math.min(face.plane, plane)
    for (const side of sides[index]) {
      const [from, to] = side,
        twins = face.sides.get(`${to}:${from}`)
      if (twins?.length) twins.pop()
      else {
        const same = face.sides.get(`${from}:${to}`)
        if (same) same.push(side)
        else face.sides.set(`${from}:${to}`, [side])
      }
    }
  })
  return [...faces.values()].map((face) => ({
    plane: face.plane,
    sides: [...face.sides.values()].flat(),
  }))
}

/** A node wherever two of `sides` cross. */
function addCrossings(nodes: Nodes, sides: readonly [number, number][]): void {
  const { points } = nodes
  const boxes = sides.map(([u, v]) => boxOf([points[u], points[v]]))
  const count = sides.length
  for (let i = 0; i < count; i += 1) {
    const [u, v] = sides[i],
      box = boxes[i]
    for (let j = i + 1; j < count; j += 1) {
      const other = boxes[j]
      if (box[0] > other[2] || other[0] > box[2] || box[1] > other[3] || other[1] > box[3]) continue
      const [s, t] = sides[j]
      if (u === s || u === t || v === s || v === t) continue
      const a = points[u],
        b = points[v],
        c = points[s],
        d = points[t]
      if (turn(a, b, c) > 0 === turn(a, b, d) > 0) continue
      const ca = turn(c, d, a),
        cb = turn(c, d, b)
      if (ca > 0 !== cb > 0) nodes.id(lerp(a, b, ca / (ca - cb)))
    }
  }
}

/** The side `u → v` as the sides between the nodes that lie on it. */
function splitAtNodes({ points, reachMm }: Nodes, u: number, v: number): [number, number][] {
  const a = points[u],
    b = points[v],
    dx = b.x - a.x,
    dy = b.y - a.y,
    squared = dx * dx + dy * dy,
    off = reachMm * Math.sqrt(squared)
  const on: { id: number; station: number }[] = []
  for (let id = 0; id < points.length; id += 1) {
    const px = points[id].x - a.x,
      py = points[id].y - a.y
    if (Math.abs(dx * py - dy * px) > off || id === u || id === v) continue
    const station = dx * px + dy * py
    if (station > 0 && station < squared) on.push({ id, station })
  }
  if (!on.length) return [[u, v]]
  on.sort((p, q) => p.station - q.station)
  const stops = [u, ...on.map(({ id }) => id), v]
  return stops.slice(1).map((to, at) => [stops[at], to])
}

/**
 * The sides split wherever a node lies on them or two of them cross (an eave's line cuts through the
 * faces where eaves lie at different heights, and a hole does), each once. Nodes on the border are
 * put exactly on it.
 */
function splitSides(
  nodes: Nodes,
  border: readonly [number, number][],
  sides: readonly [number, number][],
): [number, number][] {
  const { points } = nodes
  const keep = (list: readonly [number, number][]): [number, number][] => {
    const seen = new Set<string>()
    return list.filter(([u, v]) => {
      const key = u < v ? `${u}:${v}` : `${v}:${u}`
      return u !== v && !seen.has(key) && seen.add(key)
    })
  }
  let result = keep([...border, ...sides])
  // A side bent to a node beside it may pass another one, so it is repeated until nothing changes.
  for (let round = 0; round < 8; round += 1) {
    const before = points.length + result.length
    addCrossings(nodes, result)
    nodes.onto(border)
    result = keep(result.flatMap(([u, v]) => splitAtNodes(nodes, u, v)))
    if (points.length + result.length === before) break
  }
  return result
}

/** Whether `p` lies in a face: an upward ray crosses its sides an odd number of times. */
function inFace(p: Point2, { sides }: Face, points: readonly Point2[]): boolean {
  let inside = false
  for (const [u, v] of sides) {
    const a = points[u],
      b = points[v]
    if (a.x > p.x === b.x > p.x) continue
    if (a.y + ((p.x - a.x) / (b.x - a.x)) * (b.y - a.y) > p.y) inside = !inside
  }
  return inside
}

const planeKey = (loop: 'outer' | number, edge: number): string => `${loop}:${edge}`

const problemForPlane = (
  reason: InsideCornerProblem['reason'],
  planes: readonly PlaneDef[],
  planeIndex: number,
): InsideCornerProblem => {
  const plane = planes[planeIndex]
  if (plane && typeof plane.edge === 'number')
    return { reason, edge: plane.edge, ...(plane.hole !== undefined ? { hole: plane.hole } : {}) }
  const first = planes.find((candidate) => typeof candidate.edge === 'number')
  return {
    reason,
    edge: (first?.edge as number) ?? 0,
    ...(first?.hole !== undefined ? { hole: first.hole } : {}),
  }
}

/**
 * Why the triangles are no roof, or null: their heights must agree wherever they touch and they must
 * reach the outline all the way round. `heights` is filled, and `reached` with the length of each
 * sloped edge of the outline or a hole its own plane lies on.
 */
function surfaceProblem(
  { boundary }: Prepared,
  { cells, points, planes }: Partition,
  heights: number[],
  reached: Map<string, number>,
): InsideCornerProblem | null {
  const steepest = Math.max(1, ...planes.map(({ a, b }) => Math.hypot(a, b)))
  const owner: number[] = [],
    open = new Map<string, [number, number, number]>()
  for (const { ring, plane } of cells)
    for (let at = 0; at < 3; at += 1) {
      const u = ring[at],
        v = ring[(at + 1) % 3],
        z = planeZ(planes[plane], points[u])
      heights[u] ??= z
      owner[u] ??= plane
      // The higher face is the one that ends in the air.
      if (Math.abs(heights[u] - z) > JUMP_MM * steepest)
        return problemForPlane('jump', planes, heights[u] > z ? owner[u] : plane)
      if (!open.delete(`${v}:${u}`)) open.set(`${u}:${v}`, [u, v, plane])
    }
  const left = boundary.map(({ a, b }) => distance(a, b))
  for (const [u, v, plane] of open.values()) {
    const p = points[u],
      q = points[v]
    const at = boundary.findIndex(
      ({ a, b }) =>
        pointSegmentDistance(p, a, b) <= ON_SEGMENT && pointSegmentDistance(q, a, b) <= ON_SEGMENT,
    )
    if (at < 0) return problemForPlane('unresolved', planes, plane)
    left[at] -= distance(p, q)
    const { loop, edge } = boundary[at]
    const own = edge < 0 ? undefined : eavePlane(planes, boundary[at])
    if (own && oneSlope(own, planes[plane], p, q)) {
      const key = planeKey(loop, edge)
      reached.set(key, (reached.get(key) ?? 0) + distance(p, q))
    }
  }
  return left.some((mm) => Math.abs(mm) > 1e-3) ? problemForPlane('unresolved', planes, 0) : null
}

export interface InsideCornerSurface {
  partition: Partition
  /**
   * A sloped edge with no stretch of its own eave: a neighbor covers it. Such a roof is refused, but
   * a layer of a sound roof may lose a short edge and is drawn without its face.
   */
  coveredEdge?: number
  /** Index of the hole loop (0-based) when `coveredEdge` belongs to a hole. */
  coveredHole?: number
}

/**
 * The surface of `planes` (one per sloped outer or hole edge, then the flat strip's) over the
 * prepared outline, or why there is none.
 */
export function insideCornerSurface(
  prepared: Prepared,
  planes: PlaneDef[],
): InsideCornerSurface | InsideCornerProblem {
  const byKey = new Map<string, number>(),
    aboveByKey = new Map<string, number>()
  let flat: number | undefined
  planes.forEach((plane, index) => {
    if (plane.edge === 'flat') flat = index
    else if (typeof plane.edge === 'number')
      (plane.above ? aboveByKey : byKey).set(planeKey(plane.hole ?? 'outer', plane.edge), index)
  })
  // An edge its neighbors close over in the overhang has no eave.
  for (const { edge, hole } of planes) {
    if (typeof edge !== 'number') continue
    const loop = hole ?? 'outer'
    if (!prepared.boundary.some((segment) => segment.loop === loop && segment.edge === edge))
      return { reason: 'vanishes', edge, ...(hole !== undefined ? { hole } : {}) }
  }
  const slopeOf = (index: number, at: Point2) => ({
    plane: index,
    eaveMm: planeZ(planes[index], at),
    rise: Math.hypot(planes[index].a, planes[index].b),
  })
  const lowestEaveMm = Math.min(
    ...prepared.boundary.flatMap(({ a, edge, loop }) => {
      const index = edge < 0 ? undefined : byKey.get(planeKey(loop, edge))
      return index === undefined ? [] : [planeZ(planes[index], a)]
    }),
  )
  const toWavefront = (loop: 'outer' | number): WavefrontEdge[] =>
    prepared.boundary
      .filter((segment) => segment.loop === loop)
      .map(({ a, b, edge }): WavefrontEdge => {
        const index = edge < 0 ? undefined : byKey.get(planeKey(loop, edge)),
          above = edge < 0 ? undefined : aboveByKey.get(planeKey(loop, edge))
        if (above === undefined)
          return index === undefined ? { a, b, edge } : { a, b, edge, slope: slopeOf(index, a) }
        const { plane, eaveMm, rise } = slopeOf(above, a)
        // Upright up to the break; an eave of its own where no other starts lower.
        if (index === undefined)
          return eaveMm > lowestEaveMm
            ? { a, b, edge, above: { plane, breakMm: eaveMm, rise } }
            : { a, b, edge, slope: { plane, eaveMm, rise } }
        const slope = slopeOf(index, a),
          breakMm = breakHeightMm(planes[index], planes[above], a)
        // The break lies outside the eave: only the slope above it is left of this edge.
        return breakMm <= slope.eaveMm
          ? { a, b, edge, slope: { plane, eaveMm, rise } }
          : { a, b, edge, slope, above: { plane, breakMm, rise } }
      })
  const slopedHoles = [
    ...new Set(planes.flatMap((plane) => (plane.hole !== undefined ? [plane.hole] : []))),
  ].sort((a, b) => a - b)
  const wavefrontLoops: ('outer' | number)[] = ['outer', ...slopedHoles]
  const input = slopedHoles.length > 0 ? wavefrontLoops.map(toWavefront) : toWavefront('outer')
  const cells = roofWavefront(input, flat === undefined ? undefined : planes[flat].c)
  if (!Array.isArray(cells)) {
    const hole = cells.loop !== undefined ? wavefrontLoops[cells.loop] : undefined
    return {
      reason: cells.reason,
      edge: cells.edge,
      ...(typeof hole === 'number' ? { hole } : {}),
    }
  }
  const onPlanes = cells.map(({ plane, polygon }) => ({
    plane: plane ?? (flat as number),
    polygon,
  }))
  let result: InsideCornerSurface | InsideCornerProblem | undefined
  for (const nodeMm of NODE_MM) {
    const next = triangulated(prepared, planes, onPlanes, nodeMm)
    if (!('reason' in next)) return next
    result ??= next
  }
  return result as InsideCornerProblem
}

/** The wavefront's cells joined to faces, cut to the outline and its holes and triangulated. */
function triangulated(
  prepared: Prepared,
  planes: PlaneDef[],
  cells: readonly { plane: number; polygon: Point2[] }[],
  nodeMm: number,
): InsideCornerSurface | InsideCornerProblem {
  const { boundary, footprint, holes } = prepared
  const unresolved = problemForPlane('unresolved', planes, 0)
  // The outline's own corners come first, so they keep their exact place.
  const nodes = new Nodes(nodeMm)
  const border = boundary.map(({ a, b }): [number, number] => [nodes.id(a), nodes.id(b)])
  const faces = facesOf(cells, planes, nodes)
  const segments = splitSides(
    nodes,
    border,
    faces.flatMap(({ sides }) => sides),
  )
  const { points } = nodes
  let triangles: [number, number, number][]
  try {
    triangles = constrainedDelaunay({
      points,
      segments,
      inside: (p) =>
        locatePointInPolygon(p, footprint) !== 'outside' &&
        holes.every((hole) => locatePointInPolygon(p, hole) !== 'inside'),
    }).triangles
  } catch (error) {
    if (!(error instanceof ConstrainedDelaunayError)) throw error
    return unresolved
  }
  const partition: Partition = { planes, points, cells: [], heights: [], creases: new Set() }
  /** The plane left of each directed side of a triangle that has one. */
  const beside = new Map<string, number>()
  const thin: { ring: [number, number, number]; across: string[] }[] = []
  const label = (ring: [number, number, number], plane: number) => {
    partition.cells.push({ plane, ring })
    ring.forEach((id, at) => beside.set(`${id}:${ring[(at + 1) % 3]}`, plane))
  }
  for (const ring of triangles) {
    const [a, b, c] = ring.map((id) => points[id])
    const sides = ring
      .map((u, at) => ({ u, v: ring[(at + 1) % 3] }))
      .map(({ u, v }) => ({ twin: `${v}:${u}`, mm: distance(points[u], points[v]) }))
      .sort((p, q) => q.mm - p.mm)
    if (turn(a, b, c) <= THIN_MM * sides[0].mm) {
      // Its plane is that of the triangle across a long side, which it can hardly leave.
      const long = sides.filter(({ mm }, at) => at < 2 && mm >= sides[0].mm / 2)
      thin.push({ ring, across: long.map(({ twin }) => twin) })
      continue
    }
    const center = { x: (a.x + b.x + c.x) / 3, y: (a.y + b.y + c.y) / 3 }
    const on = faces.filter((face) => inFace(center, face, points))
    if (on.length !== 1) return unresolved
    label(ring, on[0].plane)
  }
  while (thin.length) {
    const at = thin.findIndex(({ across }) => across.some((side) => beside.has(side)))
    if (at < 0) return unresolved
    const [{ ring, across }] = thin.splice(at, 1)
    label(ring, beside.get(across.find((side) => beside.has(side)) as string) as number)
  }
  const reached = new Map<string, number>()
  const problem = surfaceProblem(prepared, partition, partition.heights as number[], reached)
  if (problem) return problem
  const covered = planes.find(
    ({ edge, hole, above }) =>
      typeof edge === 'number' &&
      !above &&
      !((reached.get(planeKey(hole ?? 'outer', edge)) ?? 0) >= LEAST_LINE_MM),
  )
  return {
    partition,
    ...(covered
      ? {
          coveredEdge: covered.edge as number,
          ...(covered.hole !== undefined ? { coveredHole: covered.hole } : {}),
        }
      : {}),
  }
}
