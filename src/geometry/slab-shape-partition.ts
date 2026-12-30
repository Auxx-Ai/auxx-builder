/**
 * The triangulated reference surface of a shape (`SlabSurfaceInput.shape`): its plan part, shared
 * by every input spreading the same shape, and the partition with a height per point. Split from
 * `slab-surface.ts`, whose prepared slab it reads.
 */
import { constrainedDelaunay, ConstrainedDelaunayError } from './constrained-delaunay'
import { AREA_EPS, EPS } from './slab-plan-polygons'
import {
  covers,
  FLAT_GRADIENT,
  planeZ,
  prepare,
  type Partition,
  type PlaneDef,
  type Prepared,
  type SlabPlane,
  type SlabShapeInput,
  type SlabSurfaceInput,
} from './slab-surface'
import { distance, pointSegmentDistance, turn, type Point2 } from './vec2'

/** Cell size of the weld lookup (`pointWelder`); any size of at least `EPS` finds every partner. */
const WELD_CELL_MM = 1
/** Row stride of the weld lookup's numeric cell keys (a prime; shared keys only add candidates). */
const WELD_KEY_STRIDE = 1_048_573

/**
 * Finds the first point of `points` within the weld distance of a point, through a grid of the
 * points (a survey has 20,000). `add` must be called for each point pushed onto `points`, in order.
 */
function pointWelder(points: readonly Point2[]) {
  // Numeric cell keys; two cells may share one (each candidate's distance is checked).
  const cells = new Map<number, number[]>()
  const cellOf = (value: number) => Math.floor(value / WELD_CELL_MM)
  const keyOf = (cx: number, cy: number): number => cx * WELD_KEY_STRIDE + cy
  const add = (index: number): void => {
    const p = points[index],
      key = keyOf(cellOf(p.x), cellOf(p.y))
    const list = cells.get(key)
    if (list) list.push(index)
    else cells.set(key, [index])
  }
  points.forEach((_, index) => add(index))
  /** The lowest index within `EPS` of `p`, or -1 (as a scan of `points` in order). */
  const find = (p: Point2): number => {
    const cx = cellOf(p.x),
      cy = cellOf(p.y)
    // A neighbouring cell holds a partner only when `p` lies within `EPS` of its side.
    const fromX = p.x - cx * WELD_CELL_MM <= 2 * EPS ? -1 : 0,
      toX = (cx + 1) * WELD_CELL_MM - p.x <= 2 * EPS ? 1 : 0,
      fromY = p.y - cy * WELD_CELL_MM <= 2 * EPS ? -1 : 0,
      toY = (cy + 1) * WELD_CELL_MM - p.y <= 2 * EPS ? 1 : 0
    let best = -1
    for (let dx = fromX; dx <= toX; dx += 1)
      for (let dy = fromY; dy <= toY; dy += 1)
        for (const index of cells.get(keyOf(cx + dx, cy + dy)) ?? [])
          if ((best < 0 || index < best) && distance(points[index], p) <= EPS) best = index
    return best
  }
  return { add, find }
}

/** z = a·x + b·y + c through three points, or null for a degenerate triangle. */
export function planeThrough(p: Point2, q: Point2, r: Point2, zp: number, zq: number, zr: number) {
  const d = (q.x - p.x) * (r.y - p.y) - (r.x - p.x) * (q.y - p.y)
  if (Math.abs(d) <= AREA_EPS) return null
  const a = ((zq - zp) * (r.y - p.y) - (zr - zp) * (q.y - p.y)) / d
  const b = ((q.x - p.x) * (zr - zp) - (r.x - p.x) * (zq - zp)) / d
  return { a, b, c: zp - a * p.x - b * p.y }
}

/** A plane of a shape face, with its slope and directions (`s<n>`). */
export function shapePlane(plane: SlabPlane, id: string): PlaneDef {
  const gradient = Math.hypot(plane.a, plane.b)
  const flat = gradient < FLAT_GRADIENT
  const downSlope = flat ? null : { x: -plane.a / gradient + 0, y: -plane.b / gradient + 0 }
  return {
    a: flat ? 0 : plane.a,
    b: flat ? 0 : plane.b,
    c: plane.c,
    edge: 'shape',
    id,
    slopeRadians: flat ? 0 : Math.atan(gradient),
    downSlope,
    eaveDirection: downSlope ? { x: -downSlope.y + 0, y: downSlope.x + 0 } : null,
  }
}

/**
 * Whether the triangulation edge `a`–`b` lies on one of the slope lines `lines` (index pairs into
 * `points`; the triangulation splits a line at points lying on it). The lines are looked up through
 * a grid of their extents rather than scanned per edge (a traced survey has thousands).
 */
function creaseLookup(
  points: readonly Point2[],
  lines: readonly (readonly [number, number])[],
  toleranceMm = EPS,
): (a: number, b: number) => boolean {
  const count = points.length
  const byKey = new Set(lines.map(([p, q]) => (p < q ? p * count + q : q * count + p)))
  const unique = [...byKey].map((key): [number, number] => {
    const p = Math.floor(key / count)
    return [p, key - p * count]
  })
  if (!unique.length) return () => false
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity
  for (const [p, q] of unique)
    for (const point of [points[p], points[q]]) {
      minX = Math.min(minX, point.x)
      minY = Math.min(minY, point.y)
      maxX = Math.max(maxX, point.x)
      maxY = Math.max(maxY, point.y)
    }
  const side = Math.max(1, Math.ceil(Math.sqrt(unique.length)))
  const size = Math.max((maxX - minX) / side, (maxY - minY) / side, EPS * 16)
  const columns = Math.floor((maxX - minX) / size) + 1,
    rows = Math.floor((maxY - minY) / size) + 1
  const column = (x: number) => Math.min(columns - 1, Math.max(0, Math.floor((x - minX) / size)))
  const row = (y: number) => Math.min(rows - 1, Math.max(0, Math.floor((y - minY) / size)))
  const cells = new Map<number, number[]>()
  unique.forEach(([p, q], index) => {
    const a = points[p],
      b = points[q]
    for (let r = row(Math.min(a.y, b.y) - EPS); r <= row(Math.max(a.y, b.y) + EPS); r += 1)
      for (
        let c = column(Math.min(a.x, b.x) - EPS);
        c <= column(Math.max(a.x, b.x) + EPS);
        c += 1
      ) {
        const list = cells.get(r * columns + c)
        if (list) list.push(index)
        else cells.set(r * columns + c, [index])
      }
  })
  return (a, b) => {
    const pa = points[a],
      pb = points[b]
    const middle = { x: (pa.x + pb.x) / 2, y: (pa.y + pb.y) / 2 }
    if (
      middle.x < minX - EPS ||
      middle.x > maxX + EPS ||
      middle.y < minY - EPS ||
      middle.y > maxY + EPS
    )
      return false
    for (const index of cells.get(row(middle.y) * columns + column(middle.x)) ?? []) {
      const [p, q] = unique[index]
      if (
        (a === p || a === q || pointSegmentDistance(pa, points[p], points[q]) <= toleranceMm) &&
        (b === p || b === q || pointSegmentDistance(pb, points[p], points[q]) <= toleranceMm)
      )
        return true
    }
    return false
  }
}

/**
 * A triangulation of a shape made elsewhere (`primeSlabShape`): plan vertices and counterclockwise
 * index triples into them (a toposolid's TIN, `toposolid-tin.ts`).
 */
export interface SlabShapeMesh {
  xs: ArrayLike<number>
  ys: ArrayLike<number>
  tris: ArrayLike<number>
}

/** What a shape's plan part is made from, by identity (a saved shape's parts are shared). */
interface ShapeSource {
  outer: readonly Point2[]
  holes: SlabSurfaceInput['holes']
  /** The edges (an overhang would move the footprint the triangles are kept inside). */
  edges: SlabSurfaceInput['edges']
  points: SlabShapeInput['points']
  lines: SlabShapeInput['lines']
}

/**
 * The plan part of a shape's partition, which reads no height: its points (the oriented outline,
 * the holes, then the shape's points), its triangles (counterclockwise from the smallest index,
 * sorted, as `constrainedDelaunay` gives them) and its creases (the pieces of its slope lines, as
 * `u · points + v` with u < v).
 */
export interface ShapePlan {
  points: Point2[]
  triangles: [number, number, number][]
  creases: Set<number>
  /**
   * Per triangle corner `3t + c`: the earlier triangle sharing the edge from corner c to the next,
   * or -1 (the faces' union of `buildShapePartition`, read without a map per input). Made once.
   */
  earlier?: Int32Array
}

/** `ShapePlan.earlier`, made on first use. */
function earlierNeighbours(plan: ShapePlan): Int32Array {
  if (plan.earlier) return plan.earlier
  const { triangles } = plan,
    count = plan.points.length
  const earlier = new Int32Array(triangles.length * 3).fill(-1)
  const byEdge = new Map<number, number>()
  triangles.forEach((triangle, t) => {
    for (let corner = 0; corner < 3; corner += 1) {
      const u = triangle[corner],
        v = triangle[(corner + 1) % 3]
      const key = u < v ? u * count + v : v * count + u
      const other = byEdge.get(key)
      if (other === undefined) byEdge.set(key, t)
      else earlier[3 * t + corner] = other
    }
  })
  plan.earlier = earlier
  return earlier
}

/**
 * Plan parts by shape (keyed by the shape's points, else its outline): the inputs derived from one
 * shape (its layers, a variable layer, cut operations, another reference height) spread the same
 * outline, edges, points and lines, so the shape is welded and triangulated once. A string is why
 * it cannot be built.
 */
const shapePlans = new WeakMap<object, ShapeSource & { plan: ShapePlan | string }>()
/** Triangulations given by `primeSlabShape`, read instead of running the triangulation. */
const primedMeshes = new WeakMap<object, ShapeSource & { mesh: SlabShapeMesh }>()

const shapeKey = (input: SlabSurfaceInput): object => input.shape?.points ?? input.outer
const sourceOf = (input: SlabSurfaceInput): ShapeSource => ({
  outer: input.outer,
  holes: input.holes,
  edges: input.edges,
  points: input.shape?.points,
  lines: input.shape?.lines,
})
const sameSource = (known: ShapeSource, input: SlabSurfaceInput): boolean =>
  known.outer === input.outer &&
  known.holes === input.holes &&
  known.edges === input.edges &&
  known.points === input.shape?.points &&
  known.lines === input.shape?.lines

/**
 * Gives the triangulation of `input`'s shape, and of every input spreading the same outline, holes,
 * edges, points and lines: `mesh` must be the constrained Delaunay triangulation the shape makes
 * (a toposolid's TIN: the existing one is that triangulation, the proposed input names every TIN
 * edge as a line), so every result is the same, only without triangulating again. A mesh with a
 * vertex the shape lacks, or a clockwise triangle, is ignored (the shape is triangulated).
 */
export function primeSlabShape(input: SlabSurfaceInput, mesh: SlabShapeMesh): void {
  if (!input.shape) return
  const key = shapeKey(input)
  const known = shapePlans.get(key)
  if (known && sameSource(known, input)) return
  primedMeshes.set(key, { ...sourceOf(input), mesh })
}

/**
 * The plan part of a shape as structured-cloneable data (`slabShapePlanData`), for a worker to
 * build and the main thread to take (`primeSlabShapePlan`): points as x, y pairs, triangles as
 * index triples, creases as `u · points + v` keys; or why the shape cannot be built.
 */
export type SlabShapePlanData =
  | { problem: string }
  | { xy: Float64Array; triangles: Uint32Array; creases: Float64Array }

/** The plan part of `input`'s shape as data (building it if need be); null without a shape. */
export function slabShapePlanData(input: SlabSurfaceInput): SlabShapePlanData | null {
  if (!input.shape) return null
  prepare(input)
  const known = shapePlans.get(shapeKey(input))
  if (!known || !sameSource(known, input)) return null
  const plan = known.plan
  if (typeof plan === 'string') return { problem: plan }
  const xy = new Float64Array(plan.points.length * 2)
  plan.points.forEach((p, i) => {
    xy[2 * i] = p.x
    xy[2 * i + 1] = p.y
  })
  return {
    xy,
    triangles: Uint32Array.from(plan.triangles.flat()),
    creases: Float64Array.from(plan.creases),
  }
}

/**
 * Takes the plan part of `input`'s shape from `data` (`slabShapePlanData` of an input of the same
 * content, built elsewhere), so preparing `input` and every input derived from it here only reads
 * the heights. Does nothing when the shape is already built here.
 */
export function primeSlabShapePlan(input: SlabSurfaceInput, data: SlabShapePlanData): void {
  if (!input.shape) return
  const key = shapeKey(input)
  const known = shapePlans.get(key)
  if (known && sameSource(known, input)) return
  let plan: ShapePlan | string
  if ('problem' in data) plan = data.problem
  else {
    const points: Point2[] = []
    for (let i = 0; i + 1 < data.xy.length; i += 2)
      points.push({ x: data.xy[i], y: data.xy[i + 1] })
    const triangles: [number, number, number][] = []
    for (let t = 0; t + 2 < data.triangles.length; t += 3)
      triangles.push([data.triangles[t], data.triangles[t + 1], data.triangles[t + 2]])
    plan = { points, triangles, creases: new Set(data.creases) }
  }
  primedMeshes.delete(key)
  shapePlans.set(key, { ...sourceOf(input), plan })
}

/** A point this close to a segment lies on it (as `constrained-delaunay.ts` splits segments). */
const ON_SEGMENT_MM = 1e-7

/**
 * `mesh` as the constrained Delaunay triangulation of `points` and `segments` reports it: each
 * triangle counterclockwise from its smallest index, sorted; the constrained edges (mesh edges
 * along a segment) smaller index first, sorted. Null when a mesh vertex is none of `points` or a
 * triangle is not counterclockwise.
 */
function meshTriangulation(
  points: readonly Point2[],
  segments: readonly (readonly [number, number])[],
  mesh: SlabShapeMesh,
): { triangles: [number, number, number][]; constrained: [number, number][] } | null {
  const byPoint = new Map<string, number>()
  // The earliest of equal points (the triangulation welds onto the earliest).
  for (let index = points.length - 1; index >= 0; index -= 1)
    byPoint.set(`${points[index].x},${points[index].y}`, index)
  const ids = new Int32Array(mesh.xs.length)
  for (let v = 0; v < mesh.xs.length; v += 1)
    ids[v] = byPoint.get(`${mesh.xs[v]},${mesh.ys[v]}`) ?? -1
  const triangles: [number, number, number][] = []
  for (let t = 0; t + 2 < mesh.tris.length; t += 3) {
    const i0 = ids[mesh.tris[t]],
      i1 = ids[mesh.tris[t + 1]],
      i2 = ids[mesh.tris[t + 2]]
    if (i0 < 0 || i1 < 0 || i2 < 0) return null
    if (!(turn(points[i0], points[i1], points[i2]) > 0)) return null
    if (i0 < i1 && i0 < i2) triangles.push([i0, i1, i2])
    else if (i1 < i2) triangles.push([i1, i2, i0])
    else triangles.push([i2, i0, i1])
  }
  triangles.sort((p, q) => p[0] - q[0] || p[1] - q[1] || p[2] - q[2])
  // The constrained edges: a segment that is a mesh edge is one piece; a segment with points on
  // it (split by the triangulation) is found by its pieces lying along it.
  const count = points.length,
    edges = new Set<number>()
  for (const triangle of triangles)
    for (let corner = 0; corner < 3; corner += 1) {
      const u = triangle[corner],
        v = triangle[(corner + 1) % 3]
      edges.add(u < v ? u * count + v : v * count + u)
    }
  const pieces = new Set<number>(),
    split: [number, number][] = []
  for (const [p, q] of segments) {
    if (p === q) continue
    const key = p < q ? p * count + q : q * count + p
    if (edges.has(key)) pieces.add(key)
    else split.push([p, q])
  }
  if (split.length) {
    const onSegment = creaseLookup(points, split, ON_SEGMENT_MM)
    for (const key of edges) {
      const a = Math.floor(key / count)
      if (!pieces.has(key) && onSegment(a, key - a * count)) pieces.add(key)
    }
  }
  const constrained = [...pieces]
    .sort((p, q) => p - q)
    .map((key): [number, number] => {
      const a = Math.floor(key / count)
      return [a, key - a * count]
    })
  return { triangles, constrained }
}

/**
 * The plan part of a shape (`ShapePlan`) over the oriented outline and holes, kept per shape
 * (`shapePlans`): the points welded and checked, then `primeSlabShape`'s mesh when one is given,
 * else the constrained Delaunay triangulation. A string is why it cannot be built.
 */
function shapePlan(
  prepared: Prepared,
  input: SlabSurfaceInput,
  outer: { loop: Point2[] },
  holes: { loop: Point2[] }[],
): ShapePlan | string {
  const key = shapeKey(input)
  const known = shapePlans.get(key)
  if (known && sameSource(known, input)) return known.plan
  const plan = buildShapePlan(prepared, input, outer, holes)
  primedMeshes.delete(key)
  shapePlans.set(key, { ...sourceOf(input), plan })
  return plan
}

function buildShapePlan(
  prepared: Prepared,
  input: SlabSurfaceInput,
  outer: { loop: Point2[] },
  holes: { loop: Point2[] }[],
): ShapePlan | string {
  const shape = input.shape as SlabShapeInput
  const points: Point2[] = [outer.loop, ...holes.map((hole) => hole.loop)].flat()
  const segments: [number, number][] = []
  let start = 0
  for (const loop of [outer.loop, ...holes.map((hole) => hole.loop)]) {
    for (let index = 0; index < loop.length; index += 1)
      segments.push([start + index, start + ((index + 1) % loop.length)])
    start += loop.length
  }
  const welder = pointWelder(points)
  for (const point of shape.points ?? []) {
    if (!covers(prepared, point) || welder.find(point) >= 0)
      return 'A shape point lies outside the floor or on its outline.'
    points.push({ x: point.x, y: point.y })
    welder.add(points.length - 1)
  }
  const creaseEnds: [number, number][] = []
  for (const line of shape.lines ?? []) {
    const a = welder.find(line.a),
      b = welder.find(line.b)
    if (a < 0 || b < 0 || a === b) return 'A slope line must run between two points of the floor.'
    segments.push([a, b])
    creaseEnds.push([a, b])
  }
  const given = primedMeshes.get(shapeKey(input))
  let triangulation =
    given && sameSource(given, input) ? meshTriangulation(points, segments, given.mesh) : null
  if (!triangulation)
    try {
      triangulation = constrainedDelaunay({
        points,
        segments,
        inside: (centroid) => covers(prepared, centroid),
      })
    } catch (error) {
      if (!(error instanceof ConstrainedDelaunayError)) throw error
      return error.message
    }
  const { triangles, constrained } = triangulation
  if (!triangles.length) return 'The shape cannot be triangulated.'
  // Slope lines as kept by the triangulation (split at points on them).
  const count = points.length
  const creases = new Set<number>()
  const linePairs = new Set(creaseEnds.map(([a, b]) => (a < b ? a * count + b : b * count + a)))
  let onLine: ((a: number, b: number) => boolean) | undefined
  // A piece that is a whole line needs no lookup (`creaseLookup` would find it at once).
  for (const [a, b] of constrained)
    if (linePairs.has(a * count + b) || (onLine ??= creaseLookup(points, creaseEnds))(a, b))
      creases.add(a * count + b)
  return { points, triangles, creases }
}

/** Two shape faces are one when their heights differ by less than this at a shared corner (mm). */
const COPLANAR_MM = 1e-6

/**
 * The triangulated reference surface of a shape (`SlabSurfaceInput.shape`) over the oriented
 * outline and holes: one cell per triangle, one plane per face of coplanar neighbours. Sets
 * `prepared.shapeProblem` and returns null when it cannot be built.
 */
export function buildShapePartition(
  prepared: Prepared,
  input: SlabSurfaceInput,
  outer: { loop: Point2[]; reversed: boolean },
  holes: { loop: Point2[]; reversed: boolean; index: number }[],
): Partition | null {
  const shape = input.shape as SlabShapeInput
  const plan = shapePlan(prepared, input, outer, holes)
  if (typeof plan === 'string') {
    prepared.shapeProblem = plan
    return null
  }
  const { points, triangles, creases } = plan
  const offsets: number[] = []
  const take = (loop: Point2[], reversed: boolean, given: readonly number[] | undefined) => {
    const n = loop.length
    loop.forEach((_, index) => {
      const value = given?.[reversed ? n - 1 - index : index]
      offsets.push(Number.isFinite(value) ? (value as number) : 0)
    })
  }
  take(outer.loop, outer.reversed, shape.outerOffsetsMm)
  for (const hole of holes) take(hole.loop, hole.reversed, shape.holeOffsetsMm?.[hole.index])
  for (const point of shape.points ?? []) offsets.push(point.offsetMm)
  // A variable layer is never thinner than nothing: a height past its flat other side (a drain
  // deeper than the screed) is held there, so the solid, the sections and every reader stay one
  // closed, upright slab. The saved height is kept; the finding `floor-shape-depth` reports it.
  if (shape.variableLayer !== undefined) {
    const limit =
      Number.isFinite(input.thicknessMm) && input.thicknessMm > 0 ? input.thicknessMm : 0
    for (let index = 0; index < offsets.length; index += 1)
      offsets[index] =
        input.layers === 'above'
          ? Math.min(offsets[index], limit)
          : Math.max(offsets[index], -limit)
  }
  const heights = offsets.map((offset) => input.referenceMm + offset)
  // Faces: neighbouring triangles whose heights agree are joined (union by edge).
  const parent = new Int32Array(triangles.length)
  for (let t = 0; t < parent.length; t += 1) parent[t] = t
  const root = (index: number): number => {
    while (parent[index] !== index) index = parent[index] = parent[parent[index]]
    return index
  }
  const planes = triangles.map(([i, j, k]) =>
    planeThrough(points[i], points[j], points[k], heights[i], heights[j], heights[k]),
  )
  const earlier = earlierNeighbours(plan)
  triangles.forEach((triangle, t) => {
    for (let corner = 0; corner < 3; corner += 1) {
      const other = earlier[3 * t + corner]
      if (other < 0) continue
      const plane = planes[other],
        apex = triangle[(corner + 2) % 3]
      if (plane && Math.abs(planeZ(plane, points[apex]) - heights[apex]) <= COPLANAR_MM) {
        const a = root(t),
          b = root(other)
        parent[Math.max(a, b)] = Math.min(a, b)
      }
    }
  })
  // Face indices in order of their first triangle; each face's plane is its largest triangle's.
  const faceOfRoot = new Int32Array(triangles.length).fill(-1),
    faceOf = new Int32Array(triangles.length)
  const largestT: number[] = [],
    largestArea: number[] = []
  triangles.forEach(([i, j, k], t) => {
    const group = root(t),
      area = turn(points[i], points[j], points[k])
    let face = faceOfRoot[group]
    if (face < 0) {
      face = faceOfRoot[group] = largestT.length
      largestT.push(t)
      largestArea.push(area)
    } else if (area > largestArea[face]) {
      largestT[face] = t
      largestArea[face] = area
    }
    faceOf[t] = face
  })
  const facePlanes: PlaneDef[] = largestT.map((t, index) =>
    shapePlane(planes[t] ?? { a: 0, b: 0, c: heights[triangles[t][0]] }, `s${index}`),
  )
  return {
    planes: facePlanes,
    points,
    cells: triangles.map((ring, t) => ({ plane: faceOf[t], ring: [...ring] })),
    heights,
    creases,
    plan,
  }
}

/** The same triangulated surface moved vertically by `shiftMm`. */
export function shiftedPartition(partition: Partition, shiftMm: number): Partition {
  return {
    ...partition,
    planes: partition.planes.map((plane) => ({ ...plane, c: plane.c + shiftMm })),
    heights: partition.heights?.map((z) => z + shiftMm),
  }
}
