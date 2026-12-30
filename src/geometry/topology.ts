import Coordinate from 'jsts/org/locationtech/jts/geom/Coordinate.js'
import GeometryFactory, { type Polygon } from 'jsts/org/locationtech/jts/geom/GeometryFactory.js'
import Polygonizer from 'jsts/org/locationtech/jts/operation/polygonize/Polygonizer.js'
import IsValidOp from 'jsts/org/locationtech/jts/operation/valid/IsValidOp.js'
import RelateOp from 'jsts/org/locationtech/jts/operation/relate/RelateOp.js'
import { NUMERIC_TOLERANCE_MM } from '../config/tolerances'
import { isOctilinear } from './predicates'
import { classifySegments, distance, dot, pointSegmentDistance, sub } from './vec2'
import { faceFootprint, type FaceOffsets } from './footprints'

/** Planar wall topology in millimetres. Noding merges points within the numeric tolerance. */
export interface Point2 {
  x: number
  y: number
}
export interface TrialWall {
  id: string
  start: Point2
  end: Point2
  level?: string
  kind?: 'line' | 'arc'
}
export interface NodedEdge {
  start: Point2
  end: Point2
  sourceWallIds: string[]
  level: string
}
export interface Region {
  shell: Point2[]
  holes: Point2[][]
  areaMm2: number
  sourceWallIds?: string[]
  level?: string
}
class TopologyInputError extends Error {}

/**
 * Noding options. `level` is the level of walls that carry none. Walls of different levels are
 * never noded together and never overlap; building callers give every wall its level. `toleranceMm`
 * is the node distance: endpoints, crossings and touches closer than it are one node. It is the
 * junction-merge tolerance of `building/walls.ts`, so the noder never keeps apart two points that
 * normalisation would merge. Walls are free-angle (D7), so `directions` defaults to `'any'`;
 * `'octilinear'` keeps the former eight-direction check for callers that want it (no wall path
 * does).
 */
export interface NodingOptions {
  level?: string
  toleranceMm?: number
  directions?: 'octilinear' | 'any'
}
export const DEFAULT_LEVEL = 'floor'

/**
 * Whether two straight walls overlap lengthwise: their lines are collinear within `toleranceMm` and
 * share more than it along them. Levels are not compared: callers pair walls of one level.
 * Overlapping walls are allowed and never noded together (OW1, OW2, OW6).
 */
export function wallsOverlapLengthwise(
  a: Pick<TrialWall, 'start' | 'end'>,
  b: Pick<TrialWall, 'start' | 'end'>,
  toleranceMm = NUMERIC_TOLERANCE_MM,
): boolean {
  return classifySegments(a.start, a.end, b.start, b.end, toleranceMm).kind === 'overlap'
}
const factory = new GeometryFactory()
const pointKey = (p: Point2) => `${p.x === 0 ? 0 : p.x},${p.y === 0 ? 0 : p.y}`

export function validateTrialWall(w: TrialWall, options: NodingOptions = {}): void {
  if (w.kind && w.kind !== 'line')
    throw new TopologyInputError(`Wall ${w.id}: curved geometry is unsupported`)
  if (![w.start.x, w.start.y, w.end.x, w.end.y].every(Number.isFinite))
    throw new TopologyInputError(`Wall ${w.id}: non-finite coordinate`)
  const d = sub(w.end, w.start)
  if (d.x === 0 && d.y === 0) throw new TopologyInputError(`Wall ${w.id}: zero length`)
  if (
    (options.directions ?? 'any') === 'octilinear' &&
    !isOctilinear(d, options.toleranceMm ?? NUMERIC_TOLERANCE_MM)
  )
    throw new TopologyInputError(`Wall ${w.id}: unsupported direction`)
}

/** Union-find over candidate node points, bucketed on a grid one tolerance wide. */
class NodeClusters {
  readonly points: Point2[] = []
  readonly endpoint: boolean[] = []
  private readonly parent: number[] = []
  private readonly buckets = new Map<number, Map<number, number[]>>()
  constructor(private readonly tolerance: number) {}
  add(point: Point2, endpoint: boolean): number {
    const index = this.points.length,
      cx = Math.floor(point.x / this.tolerance),
      cy = Math.floor(point.y / this.tolerance)
    this.points.push(point)
    this.endpoint.push(endpoint)
    this.parent.push(index)
    for (let x = cx - 1; x <= cx + 1; x++) {
      const column = this.buckets.get(x)
      if (column)
        for (let y = cy - 1; y <= cy + 1; y++)
          for (const other of column.get(y) ?? [])
            if (distance(this.points[other], point) <= this.tolerance) this.union(other, index)
    }
    let column = this.buckets.get(cx)
    if (!column) this.buckets.set(cx, (column = new Map()))
    const bucket = column.get(cy)
    if (bucket) bucket.push(index)
    else column.set(cy, [index])
    return index
  }
  find(index: number): number {
    while (this.parent[index] !== index) {
      this.parent[index] = this.parent[this.parent[index]]
      index = this.parent[index]
    }
    return index
  }
  private union(a: number, b: number): void {
    const ra = this.find(a),
      rb = this.find(b)
    if (ra !== rb) this.parent[Math.max(ra, rb)] = Math.min(ra, rb)
  }
  /**
   * One shared coordinate per cluster. Wall endpoints (saved junction positions) win over computed
   * crossings; among several, the lowest x then y, so the choice does not depend on input order.
   */
  canonical(): Map<number, Point2> {
    const best = new Map<number, number>()
    const better = (a: number, b: number) =>
      this.endpoint[a] !== this.endpoint[b]
        ? this.endpoint[a]
        : this.points[a].x !== this.points[b].x
          ? this.points[a].x < this.points[b].x
          : this.points[a].y < this.points[b].y
    for (let i = 0; i < this.points.length; i++) {
      const root = this.find(i),
        current = best.get(root)
      if (current === undefined || better(i, current)) best.set(root, i)
    }
    return new Map([...best].map(([root, i]) => [root, this.points[i]]))
  }
}

/**
 * Tolerance-based noding. Each wall is split at every point where another wall's endpoint lies on
 * it or where the two cross, all within `toleranceMm`; nodes closer than the tolerance are merged
 * and every wall uses the merged node's single coordinate, so the polygonizer sees exactly shared
 * vertices. Candidate pairs come from a sweep over x-extents, so the cost follows the number of
 * nearby pairs, not all pairs.
 *
 * Two walls of one level whose lines overlap lengthwise (collinear contact longer than the
 * tolerance, `wallsOverlapLengthwise`) are allowed. With `'skip'`, the default, such a pair is left
 * out as walls of different levels are: no node between them and no error, while each still nodes
 * with every other wall (OW2, OW6). Two overlapping walls whose nodes coincide may still yield one
 * edge with both walls in `sourceWallIds`. `'normalize'` nodes the pair into shared edges instead,
 * so an overlapped line is one noded line: rooms (`polygonizeWalls`, OW8) and the prepared G04
 * fixture.
 */
export function nodeWalls(
  walls: readonly TrialWall[],
  overlap: 'skip' | 'normalize' = 'skip',
  options: NodingOptions = {},
): NodedEdge[] {
  const tolerance = options.toleranceMm ?? NUMERIC_TOLERANCE_MM,
    defaultLevel = options.level ?? DEFAULT_LEVEL
  for (const w of walls) validateTrialWall(w, options)
  if (new Set(walls.map((w) => w.id)).size !== walls.length)
    throw new TopologyInputError('Duplicate source wall identity')
  const levelOf = (w: TrialWall) => w.level ?? defaultLevel
  const clusters = new NodeClusters(tolerance)
  const nodes = walls.map((w) => [
    clusters.add({ ...w.start }, true),
    clusters.add({ ...w.end }, true),
  ])
  const bounds = walls.map((w) => ({
    minX: Math.min(w.start.x, w.end.x) - tolerance,
    maxX: Math.max(w.start.x, w.end.x) + tolerance,
    minY: Math.min(w.start.y, w.end.y) - tolerance,
    maxY: Math.max(w.start.y, w.end.y) + tolerance,
  }))
  const order = walls.map((_, i) => i).sort((a, b) => bounds[a].minX - bounds[b].minX)
  let active: number[] = []
  for (const j of order) {
    active = active.filter((i) => bounds[i].maxX >= bounds[j].minX)
    for (const other of active) {
      // Pairs in identity order, so computed crossings do not depend on the input order.
      const [i, k] = walls[other].id < walls[j].id ? [other, j] : [j, other]
      const a = walls[i],
        b = walls[k]
      if (
        levelOf(a) !== levelOf(b) ||
        bounds[i].maxY < bounds[k].minY ||
        bounds[k].maxY < bounds[i].minY
      )
        continue
      const relation = classifySegments(a.start, a.end, b.start, b.end, tolerance)
      if (relation.kind === 'disjoint') continue
      if (relation.kind === 'overlap' && overlap === 'skip') continue
      if (relation.kind === 'crossing') {
        const point = { ...relation.point }
        // Exact axis coordinates win, as before tolerance noding.
        if (a.start.x === a.end.x) point.x = a.start.x
        if (b.start.x === b.end.x) point.x = b.start.x
        if (a.start.y === a.end.y) point.y = a.start.y
        if (b.start.y === b.end.y) point.y = b.start.y
        const node = clusters.add(point, false)
        nodes[i].push(node)
        nodes[k].push(node)
        continue
      }
      // Touching or (normalized) overlap: every endpoint lying on the other wall is a node of it.
      for (const [host, guest, guestNodes] of [
        [i, b, nodes[k]],
        [k, a, nodes[i]],
      ] as const) {
        const line = walls[host]
        if (pointSegmentDistance(guest.start, line.start, line.end) <= tolerance)
          nodes[host].push(guestNodes[0])
        if (pointSegmentDistance(guest.end, line.start, line.end) <= tolerance)
          nodes[host].push(guestNodes[1])
      }
    }
    active.push(j)
  }
  const canonical = clusters.canonical()
  const edges = new Map<string, NodedEdge>()
  walls.forEach((w, i) => {
    const level = levelOf(w),
      axis = sub(w.end, w.start)
    if (clusters.find(nodes[i][0]) === clusters.find(nodes[i][1]))
      throw new TopologyInputError(`Wall ${w.id}: zero length`)
    const along = [...new Set(nodes[i].map((n) => clusters.find(n)))]
      .map((root) => ({ root, t: dot(sub(canonical.get(root)!, w.start), axis) }))
      .sort((p, q) => p.t - q.t)
    for (let k = 1; k < along.length; k++) {
      const from = along[k - 1].root,
        to = along[k].root
      const key = `${level}\0${Math.min(from, to)}\0${Math.max(from, to)}`
      const old = edges.get(key)
      if (old) old.sourceWallIds.push(w.id)
      else
        edges.set(key, {
          start: { ...canonical.get(from)! },
          end: { ...canonical.get(to)! },
          sourceWallIds: [w.id],
          level,
        })
    }
  })
  return [...edges.values()].map((e) => ({ ...e, sourceWallIds: e.sourceWallIds.sort() }))
}

const coordinates = (ring: readonly Point2[]) => {
  if (ring.length < 3) throw new TopologyInputError('Ring needs at least three vertices')
  if (!ring.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y)))
    throw new TopologyInputError('Non-finite ring coordinate')
  const points = ring.map((p) => new Coordinate(p.x, p.y))
  if (pointKey(ring[0]) !== pointKey(ring[ring.length - 1]))
    points.push(new Coordinate(ring[0].x, ring[0].y))
  return points
}
const plain = (p: Polygon): Region => ({
  shell: p
    .getExteriorRing()
    .getCoordinates()
    .map((c) => ({ x: c.x, y: c.y })),
  holes: Array.from({ length: p.getNumInteriorRing() }, (_, i) =>
    p
      .getInteriorRingN(i)
      .getCoordinates()
      .map((c) => ({ x: c.x, y: c.y })),
  ),
  areaMm2: p.getArea(),
})
const polygon = (region: Pick<Region, 'shell' | 'holes'>): Polygon => {
  const p = factory.createPolygon(
    factory.createLinearRing(coordinates(region.shell)),
    region.holes.map((h) => factory.createLinearRing(coordinates(h))),
  )
  if (!IsValidOp.isValid(p)) throw new TopologyInputError('Invalid polygon shell/hole relationship')
  return p
}

/** Explicit holes remain holes; no room identity or triangulation claims. */
export function normalizeRegion(region: Pick<Region, 'shell' | 'holes'>): Region {
  return plain(polygon(region))
}
export function containsPoint(region: Pick<Region, 'shell' | 'holes'>, point: Point2): boolean {
  return RelateOp.covers(polygon(region), factory.createPoint(new Coordinate(point.x, point.y)))
}
/**
 * `containsPoint` for many points of one region: the polygon is built and checked on the first
 * test (throwing as `containsPoint` does) and kept for the next ones. The region must not change
 * while the test is in use.
 */
export function pointContainment(
  region: Pick<Region, 'shell' | 'holes'>,
): (point: Point2) => boolean {
  let built: Polygon | undefined
  return (point) =>
    RelateOp.covers(
      (built ??= polygon(region)),
      factory.createPoint(new Coordinate(point.x, point.y)),
    )
}

/**
 * The regions enclosed by the walls, per level, with the walls bounding each. Walls overlapping
 * lengthwise are noded together (`'normalize'`), so an overlapped line counts once, whichever walls
 * stand on it.
 */
export function polygonizeWalls(
  walls: readonly TrialWall[],
  options: NodingOptions = {},
): {
  regions: Region[]
  edges: NodedEdge[]
  dangleCount: number
  cutEdgeCount: number
  invalidRingCount: number
} {
  const edges = nodeWalls(walls, 'normalize', options),
    regions: Region[] = []
  // Noded edges share exact coordinates, so ring segments map back to them by coordinate key.
  const segmentKey = (a: Point2, b: Point2) => [pointKey(a), pointKey(b)].sort().join('|')
  let dangleCount = 0,
    cutEdgeCount = 0,
    invalidRingCount = 0
  for (const level of new Set(edges.map((e) => e.level))) {
    const polygonizer = new Polygonizer(),
      bySegment = new Map<string, NodedEdge>()
    for (const e of edges.filter((e) => e.level === level)) {
      if (!bySegment.has(segmentKey(e.start, e.end))) bySegment.set(segmentKey(e.start, e.end), e)
      polygonizer.add(
        factory.createLineString([
          new Coordinate(e.start.x, e.start.y),
          new Coordinate(e.end.x, e.end.y),
        ]),
      )
    }
    for (const polygon of polygonizer.getPolygons().toArray()) {
      const region = plain(polygon),
        sourceIds = new Set<string>()
      for (const ring of [region.shell, ...region.holes])
        for (let i = 1; i < ring.length; i++) {
          const edge = bySegment.get(segmentKey(ring[i - 1], ring[i]))
          if (!edge) throw new TopologyInputError('Polygon boundary lost source correspondence')
          edge.sourceWallIds.forEach((id) => sourceIds.add(id))
        }
      regions.push({ ...region, level, sourceWallIds: [...sourceIds].sort() })
    }
    dangleCount += polygonizer.getDangles().size()
    cutEdgeCount += polygonizer.getCutEdges().size()
    invalidRingCount += polygonizer.getInvalidRingLines().size()
  }
  return { regions, edges, dangleCount, cutEdgeCount, invalidRingCount }
}

/**
 * Analytic butt-cap footprint: preserves physical footprint on traversal reversal. `faces` is the
 * wall thickness (centred on the line) or the offsets of its two faces from the line.
 */
export function wallFootprint(w: TrialWall, faces: number | FaceOffsets): Point2[] {
  validateTrialWall(w)
  const offsets = typeof faces === 'number' ? { leftMm: faces / 2, rightMm: faces / 2 } : faces
  const thicknessMm = offsets.leftMm + offsets.rightMm
  if (
    !Number.isFinite(thicknessMm) ||
    thicknessMm <= 0 ||
    !(offsets.leftMm >= 0) ||
    !(offsets.rightMm >= 0)
  )
    throw new TopologyInputError('Thickness must be positive')
  return faceFootprint(w.start, w.end, offsets)
}
