import Coordinate from 'jsts/org/locationtech/jts/geom/Coordinate.js'
import GeometryFactory, { type Polygon } from 'jsts/org/locationtech/jts/geom/GeometryFactory.js'
import IsValidOp from 'jsts/org/locationtech/jts/operation/valid/IsValidOp.js'
import OverlayOp from 'jsts/org/locationtech/jts/operation/overlay/OverlayOp.js'
import BufferOp from 'jsts/org/locationtech/jts/operation/buffer/BufferOp.js'
import BufferParameters from 'jsts/org/locationtech/jts/operation/buffer/BufferParameters.js'
import RelateOp from 'jsts/org/locationtech/jts/operation/relate/RelateOp.js'
import { containsPoint, type Region } from './topology'
import { NUMERIC_TOLERANCE_MM, SEAM_TOLERANCE_MM } from '../config/tolerances'
import { cross, distance, dot, pointSegmentDistance, sub, type Point2 } from './vec2'

const factory = new GeometryFactory()
interface Collection extends Polygon {
  getNumGeometries(): number
  getGeometryN(index: number): Collection
  getGeometryType(): string
  isEmpty(): boolean
}
const withoutRepeats = (points: Point2[]) => {
  const clean = points.filter((p, i, a) => i === 0 || p.x !== a[i - 1].x || p.y !== a[i - 1].y)
  if (clean.length > 1 && clean[0].x === clean.at(-1)!.x && clean[0].y === clean.at(-1)!.y)
    clean.pop()
  return clean
}
/**
 * Whether the open ring `points` turns back over itself at vertex `i`: one of its two edges lies on
 * the other within the seam tolerance, so the vertex ends a spike of no area.
 */
const isSpike = (points: readonly Point2[], i: number) => {
  const n = points.length,
    p = points[(i + n - 1) % n],
    q = points[i],
    r = points[(i + 1) % n]
  const ax = p.x - q.x,
    ay = p.y - q.y,
    bx = r.x - q.x,
    by = r.y - q.y
  if (!(ax * bx + ay * by > 0)) return false
  const twiceArea = ax * by - ay * bx
  return (
    twiceArea * twiceArea <=
    SEAM_TOLERANCE_MM * SEAM_TOLERANCE_MM * Math.max(ax * ax + ay * ay, bx * bx + by * by)
  )
}
/**
 * The open ring `points` without its spikes; the same array where it has none. Taking a cell that
 * shares a slanted edge out of a wall layer's band leaves such spikes: the two edges are equal but for
 * the rounding of their ends (1e-7 mm), so the overlay keeps the sliver between them as a run out
 * and back past the band's corner. The next overlay then reads two edges it cannot node and throws,
 * and an outline draws the run as a hairline. Fewer than three points are left of a ring that is
 * nothing but spikes.
 */
const withoutSpikes = (points: Point2[]): Point2[] => {
  if (!points.some((_, i) => isSpike(points, i))) return points
  const clean = [...points]
  // Dropping a vertex can make spikes of its two neighbors: step back to the one before it.
  for (let i = 0; i < clean.length && clean.length > 2; ) {
    const next = clean[(i + 1) % clean.length]
    const repeat = clean[i].x === next.x && clean[i].y === next.y
    if (!repeat && !isSpike(clean, i)) {
      i += 1
      continue
    }
    clean.splice(i, 1)
    i = Math.max(0, i - 2)
  }
  // The first vertices can have become spikes by what was dropped at the end.
  return clean.length > 2 ? withoutSpikes(clean) : clean
}
const cleanRing = (points: Point2[]) => {
  // Independently clipped triangles can disagree by a few ulps at a shared edge.
  // Snap derived overlay coordinates to the geometry tolerance, never saved dimensions.
  const snap = (v: number) => {
    const scaled = v / NUMERIC_TOLERANCE_MM
    return Number.isFinite(scaled) ? Math.round(scaled) * NUMERIC_TOLERANCE_MM : v
  }
  const clean = withoutSpikes(withoutRepeats(points.map((p) => ({ x: snap(p.x), y: snap(p.y) }))))
  // Snapping can collapse positive saved dimensions to a point or line. Such
  // derived geometry has no material area; omit it without rewriting the source.
  if (clean.length < 3) return null
  const origin = clean[0]
  const twiceArea = clean.reduce((sum, p, i) => {
    const q = clean[(i + 1) % clean.length]
    return sum + (p.x - origin.x) * (q.y - origin.y) - (q.x - origin.x) * (p.y - origin.y)
  }, 0)
  if (Math.abs(twiceArea) <= 2 * NUMERIC_TOLERANCE_MM ** 2) return null
  return clean
}
const linearRing = (clean: Point2[]) =>
  factory.createLinearRing([...clean, clean[0]].map((p) => new Coordinate(p.x, p.y)))
const ring = (points: Point2[]) => {
  const clean = cleanRing(points)
  return clean && linearRing(clean)
}
const polygon = (region: Pick<Region, 'shell' | 'holes'>) => {
  const shell = ring(region.shell)
  if (!shell) return factory.createPolygon(factory.createLinearRing([]), [])
  return factory.createPolygon(
    shell,
    region.holes.map(ring).filter((hole) => hole !== null),
  )
}
/** Mean width (area over half the perimeter) of a closed coordinate ring, origin-independent. */
const meanWidth = (ring: Point2[]) => {
  let twiceArea = 0,
    perimeter = 0
  for (let i = 1; i < ring.length; i++) {
    twiceArea += cross(sub(ring[i - 1], ring[0]), sub(ring[i], ring[0]))
    perimeter += distance(ring[i - 1], ring[i])
  }
  return perimeter ? Math.abs(twiceArea) / perimeter : 0
}
// A hole no wider than the seam tolerance is overlay noise where two inputs meet along an
// edge (intersection nodes computed a few ulps apart), not a void. Expects a closed ring.
export const keepRegionHole = (hole: Point2[]) => meanWidth(hole) > SEAM_TOLERANCE_MM

/** An overlay's closed ring as plain points, without spikes; empty where nothing else is left. */
const plainRing = (coordinates: readonly Coordinate[]): Point2[] => {
  const closed = coordinates.map((p) => ({ x: p.x, y: p.y }))
  const open = closed.slice(0, -1),
    clean = withoutSpikes(open)
  if (clean === open) return closed
  return clean.length < 3 ? [] : [...clean, { ...clean[0] }]
}

function collect(value: unknown): Region[] {
  const regions: Region[] = []
  const visit = (g: Collection) => {
    if (g.isEmpty()) return
    if (g.getGeometryType() === 'Polygon') {
      if (g.getArea() <= NUMERIC_TOLERANCE_MM ** 2) return
      const shell = plainRing(g.getExteriorRing().getCoordinates())
      if (!shell.length) return
      regions.push({
        shell,
        holes: Array.from({ length: g.getNumInteriorRing() }, (_, i) =>
          plainRing(g.getInteriorRingN(i).getCoordinates()),
        ).filter(keepRegionHole),
        areaMm2: g.getArea(),
      })
    } else if (
      g.getGeometryType().includes('Polygon') ||
      g.getGeometryType() === 'GeometryCollection'
    )
      for (let i = 0; i < g.getNumGeometries(); i++) visit(g.getGeometryN(i))
  }
  visit(value as Collection)
  return regions
}
/**
 * Makes footprints that meet edge to edge share exact vertices before the overlay. A vertex within
 * `tolerance` of another footprint's vertex takes that vertex's coordinate; one within `tolerance`
 * of another footprint's edge is inserted into that edge. Without this, a filler whose corner lies
 * on a slanted wall's end face (never exactly representable) stays a separate region or leaves a
 * zero-width hole along the face, which outlines draw as a hairline. Footprints are compared only
 * when their tolerance-expanded bounds overlap.
 */
function joinSeams(shells: Point2[][], tolerance: number): Point2[][] {
  const bounds = shells.map((shell) => ({
    minX: Math.min(...shell.map((p) => p.x)) - tolerance,
    maxX: Math.max(...shell.map((p) => p.x)) + tolerance,
    minY: Math.min(...shell.map((p) => p.y)) - tolerance,
    maxY: Math.max(...shell.map((p) => p.y)) + tolerance,
  }))
  const near = (i: number, j: number) =>
    bounds[i].minX <= bounds[j].maxX &&
    bounds[j].minX <= bounds[i].maxX &&
    bounds[i].minY <= bounds[j].maxY &&
    bounds[j].minY <= bounds[i].maxY
  const pairs: [number, number][] = []
  const order = shells.map((_, i) => i).sort((a, b) => bounds[a].minX - bounds[b].minX)
  let active: number[] = []
  for (const j of order) {
    active = active.filter((i) => bounds[i].maxX >= bounds[j].minX)
    for (const i of active) if (near(i, j)) pairs.push(i < j ? [i, j] : [j, i])
    active.push(j)
  }
  pairs.sort((a, b) => a[0] - b[0] || a[1] - b[1])
  const result = shells.map((shell) => shell.map((p) => ({ ...p })))
  // Distances are measured only for points inside the box they could match in, a little wider than
  // the tolerance so rounding never leaves one out: most vertices are far from the neighbour.
  const reach = tolerance + BOX_SLACK_MM
  // Later footprints adopt the vertices of earlier ones. The pairs are sorted by the earlier one,
  // whose own vertices are final by then.
  let earlier = -1
  let box: Box | undefined
  for (const [i, j] of pairs) {
    if (earlier !== i) {
      earlier = i
      box = ringBounds(result[i], reach)
    }
    for (const p of result[j]) {
      if (outside(p, box!)) continue
      const match = result[i].find(
        (q) =>
          !(Math.abs(p.x - q.x) > reach) &&
          !(Math.abs(p.y - q.y) > reach) &&
          distance(p, q) <= tolerance,
      )
      if (match) Object.assign(p, match)
    }
  }
  const others = shells.map(() => [] as number[])
  for (const [i, j] of pairs) {
    others[i].push(j)
    others[j].push(i)
  }
  return result.map((shell, i) => {
    const around = ringBounds(shell, reach)
    const candidates: Point2[] = []
    for (const j of others[i])
      for (const point of result[j]) if (!outside(point, around)) candidates.push(point)
    const joined: Point2[] = []
    shell.forEach((a, k) => {
      const b = shell[(k + 1) % shell.length],
        axis = sub(b, a),
        edge = ringBounds([a, b], reach),
        inserted: { point: Point2; t: number }[] = []
      joined.push(a)
      for (const point of candidates)
        if (
          !outside(point, edge) &&
          pointSegmentDistance(point, a, b) <= tolerance &&
          distance(point, a) > tolerance &&
          distance(point, b) > tolerance &&
          !inserted.some((q) => q.point.x === point.x && q.point.y === point.y)
        )
          inserted.push({ point, t: dot(sub(point, a), axis) })
      joined.push(...inserted.sort((p, q) => p.t - q.t).map(({ point }) => ({ ...point })))
    })
    return withoutRepeats(joined)
  })
}
/**
 * Up to this many footprints are unioned one after the other, which is what every union did before
 * and so keeps the ring order (start vertex, order of the regions) of the small unions.
 */
const UNION_FOLD_LIMIT = 32
/**
 * The union of `polygons[from..to)`. Folding one footprint after the other overlays the whole
 * accumulated result again at every step, quadratic in the number of footprints; a longer range is
 * halved instead (in input order, which keeps most rings as the fold made them), so every footprint
 * is overlaid a logarithmic number of times.
 */
function unionRange(polygons: readonly unknown[], from: number, to: number): unknown {
  if (to - from > UNION_FOLD_LIMIT) {
    const middle = (from + to) >> 1
    return OverlayOp.union(unionRange(polygons, from, middle), unionRange(polygons, middle, to))
  }
  let result = polygons[from]
  for (let i = from + 1; i < to; i++) result = OverlayOp.union(result, polygons[i])
  return result
}
function cleanShells(footprints: Point2[][]) {
  return footprints
    .filter((p) => p.length >= 3)
    .map(cleanRing)
    .filter((shell) => shell !== null)
}

/** The footprints `unionRegions` overlays: cleaned, with their seams joined. */
function seamedShells(footprints: Point2[][], seamToleranceMm: number) {
  const shells = cleanShells(footprints)
  if (!shells.length) return []
  return joinSeams(shells, seamToleranceMm).filter((shell) => shell.length >= 3)
}
const shellPolygon = (shell: Point2[]) => factory.createPolygon(linearRing(shell), [])

/**
 * For dense projected triangles only. Even a zero seam tolerance enumerates all overlapping
 * pairs in joinSeams. Go directly to the divide-and-conquer overlay instead.
 */
export function unionRegionsWithoutSeams(footprints: Point2[][]): Region[] {
  const rings = cleanShells(footprints).map(shellPolygon)
  return rings.length ? collect(unionRange(rings, 0, rings.length)) : []
}

export function unionRegions(
  footprints: Point2[][],
  seamToleranceMm = SEAM_TOLERANCE_MM,
  /** A lone footprint still goes through the overlay, so its ring has the overlay's orientation. */
  overlayAlone = false,
): Region[] {
  const rings = seamedShells(footprints, seamToleranceMm).map(shellPolygon)
  if (!rings.length) return []
  if (overlayAlone && rings.length === 1) return collect(OverlayOp.union(rings[0], rings[0]))
  return collect(unionRange(rings, 0, rings.length))
}
/**
 * `unionRegions`, falling back to the overlay without seam joining (tolerance 0) where the
 * seam-joined footprints cannot be noded: the seam join moves vertices by up to the tolerance,
 * which on intricate patterns of footprints sharing exact edges (layer bands with the cells of
 * layer joins) can make the overlay throw. Footprints that already share exact edges union cleanly
 * without it. With a tolerance of 0 the error is thrown as it is.
 */
export function unionRegionsWithSeamFallback(
  footprints: Point2[][],
  seamToleranceMm = SEAM_TOLERANCE_MM,
  overlayAlone = false,
): Region[] {
  try {
    return unionRegions(footprints, seamToleranceMm, overlayAlone)
  } catch (error) {
    if (!seamToleranceMm) throw error
    return unionRegions(footprints, 0, overlayAlone)
  }
}
/**
 * `unionRegions` cluster by cluster (each with `unionRegionsWithSeamFallback`): footprints whose bounds, grown past the seam tolerance, touch
 * no other footprint's can neither merge with it nor join a seam to it, so each cluster is unioned
 * on its own and kept by its exact numbers (treat the regions as read-only). An edit that moves one
 * wall re-unions only that wall's cluster. Clusters keep the order of their first footprint, and
 * footprints keep their order within a cluster (the seam join adopts earlier vertices).
 */
export function unionRegionsByCluster(
  footprints: Point2[][],
  seamToleranceMm = SEAM_TOLERANCE_MM,
): Region[] {
  const margin = 2 * seamToleranceMm + NUMERIC_TOLERANCE_MM
  const bounds = footprints.map((shell) => {
    let minX = Infinity,
      maxX = -Infinity,
      minY = Infinity,
      maxY = -Infinity
    for (const p of shell) {
      minX = Math.min(minX, p.x)
      maxX = Math.max(maxX, p.x)
      minY = Math.min(minY, p.y)
      maxY = Math.max(maxY, p.y)
    }
    return { minX: minX - margin, maxX: maxX + margin, minY: minY - margin, maxY: maxY + margin }
  })
  const parent = footprints.map((_, i) => i)
  const root = (i: number): number => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]]
    return i
  }
  const order = footprints.map((_, i) => i).sort((a, b) => bounds[a].minX - bounds[b].minX)
  let active: number[] = []
  for (const j of order) {
    active = active.filter((i) => bounds[i].maxX >= bounds[j].minX)
    for (const i of active)
      if (bounds[i].minY <= bounds[j].maxY && bounds[j].minY <= bounds[i].maxY) {
        const a = root(i),
          b = root(j)
        if (a !== b) parent[Math.max(a, b)] = Math.min(a, b)
      }
    active.push(j)
  }
  const clusters = new Map<number, Point2[][]>()
  footprints.forEach((shell, i) => {
    const r = root(i)
    const cluster = clusters.get(r)
    if (cluster) cluster.push(shell)
    else clusters.set(r, [shell])
  })
  return [...clusters.values()].flatMap((cluster) => {
    const key = `${seamToleranceMm}:${footprintDigest(cluster)}`
    const known = clusterUnions.get(key)
    if (known && sameFootprints(known.footprints, cluster)) {
      clusterUnions.delete(key)
      clusterUnions.set(key, known)
      return known.regions
    }
    const regions = unionRegionsWithSeamFallback(cluster, seamToleranceMm, true)
    clusterUnions.set(key, {
      footprints: cluster.map((shell) => shell.map((p) => ({ x: p.x, y: p.y }))),
      regions,
    })
    while (clusterUnions.size > MAX_CLUSTER_UNIONS)
      clusterUnions.delete(clusterUnions.keys().next().value!)
    return regions
  })
}
const clusterUnions = new Map<string, { footprints: Point2[][]; regions: Region[] }>()
const sameFootprints = (a: Point2[][], b: Point2[][]) =>
  a.length === b.length &&
  a.every(
    (shell, i) =>
      shell.length === b[i].length && shell.every((p, j) => p.x === b[i][j].x && p.y === b[i][j].y),
  )
const MAX_CLUSTER_UNIONS = 1024
const digestFloat = new Float64Array(1),
  digestWords = new Uint32Array(digestFloat.buffer)
/** A 64-bit digest of the footprints' exact coordinates and ring lengths. */
function footprintDigest(footprints: Point2[][]): string {
  let h1 = 0xdeadbeef ^ footprints.length,
    h2 = 0x41c6ce57 ^ footprints.length
  const feed = (v: number) => {
    digestFloat[0] = v || 0
    h1 = Math.imul(Math.imul(h1 ^ digestWords[0], 2654435761) ^ digestWords[1], 2654435761)
    h2 = Math.imul(Math.imul(h2 ^ digestWords[0], 1597334677) ^ digestWords[1], 1597334677)
  }
  for (const shell of footprints) {
    feed(shell.length + 0.5)
    for (const p of shell) {
      feed(p.x)
      feed(p.y)
    }
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  return `${(h2 >>> 0).toString(16)}${(h1 >>> 0).toString(16)}`
}
/**
 * Whether `unionRegions` makes one region of two footprints, without building the union: they
 * overlap or, after the same seam join, share a length of edge. Footprints that only meet at points
 * stay two regions. A footprint without area after cleaning adds nothing, so the other one alone is
 * one region.
 */
export function footprintsUnionToOne(
  a: Point2[],
  b: Point2[],
  seamToleranceMm = SEAM_TOLERANCE_MM,
): boolean {
  const shells = seamedShells([a, b], seamToleranceMm)
  if (shells.length < 2) return shells.length === 1
  const [first, second] = shells
  const same = (p: Point2, q: Point2) => p.x === q.x && p.y === q.y
  // The seam join gives footprints that meet along an edge the same two vertices there. An edge the
  // ring runs straight back along (a vertex inserted on both sides of a corner) bounds no area.
  const edges = (shell: Point2[]) =>
    shell
      .map((p, i) => ({ p, q: shell[(i + 1) % shell.length] }))
      .filter(
        ({ p, q }, i) => !same(shell.at(i - 1)!, q) && !same(shell[(i + 2) % shell.length], p),
      )
  const secondEdges = edges(second)
  const sharedEdge = edges(first).some(({ p, q }) =>
    secondEdges.some((e) => (same(p, e.p) && same(q, e.q)) || (same(p, e.q) && same(q, e.p))),
  )
  if (sharedEdge) return true
  const polygons = shells.map(shellPolygon)
  try {
    const matrix = (
      RelateOp as unknown as {
        relate(a: unknown, b: unknown): { matches(pattern: string): boolean }
      }
    ).relate(polygons[0], polygons[1])
    // Interiors that intersect, or boundaries that intersect along a line.
    return matrix.matches('2********') || matrix.matches('****1****')
  } catch {
    // Relate has no snapping retry for footprints a hair apart; the overlay has.
    return collect(OverlayOp.union(polygons[0], polygons[1])).length === 1
  }
}
/**
 * Picking, plan outlines, slab faces and planar meshes can all ask for the same sequence
 * of differences. Limit reuse to one live caller scope (the openings collection for slabs).
 * Identity controls lifetime only. Neither the inputs nor the returned regions need be frozen.
 */
const differences = new WeakMap<
  object,
  {
    entries: Map<string, { input: Float64Array; output: Float64Array; size: number }>
    size: number
  }
>()
const MAX_DIFFERENCES = 256
const MAX_DIFFERENCE_SIZE = 4 * 1024 * 1024

// String keys and object graphs can evict a whole pass of large floors before the next
// reader. Pack both sides losslessly. Only the output needs area: polygon() and
// subtractSeamed() read the ordered shell/hole coordinates alone.
function packRegions(regions: Region[], output: boolean): Float64Array | null {
  let length = 0
  for (const region of regions) {
    length += output ? 2 : 1
    for (const ring of [region.shell, ...region.holes]) length += 1 + 2 * ring.length
  }
  if (length * Float64Array.BYTES_PER_ELEMENT > MAX_DIFFERENCE_SIZE) return null
  const values = new Float64Array(length)
  let at = 0
  for (const region of regions) {
    if (output) values[at++] = region.areaMm2
    values[at++] = region.holes.length
    for (const ring of [region.shell, ...region.holes]) {
      values[at++] = ring.length
      for (const { x, y } of ring) {
        if (!Number.isFinite(x) || !Number.isFinite(y)) return null
        values[at++] = x
        values[at++] = y
      }
    }
  }
  return values
}

function unpackRegions(values: Float64Array): Region[] {
  let at = 0
  const ring = () => {
    const points: Point2[] = []
    for (let count = values[at++]; count > 0; count--)
      points.push({ x: values[at++], y: values[at++] })
    return points
  }
  const result: Region[] = []
  while (at < values.length) {
    const areaMm2 = values[at++]
    const count = values[at++]
    result.push({ shell: ring(), holes: Array.from({ length: count }, ring), areaMm2 })
  }
  return result
}

function repeatedDifference(scope: object, region: Region, removals: Region[]): Region[] {
  const inputs = [region, ...removals]
  const input = packRegions(inputs, false)
  if (!input) return difference(region, removals)
  // The digest only selects a candidate. Check every coordinate (including signed zero),
  // ring length and hole count before reusing its result.
  const key = footprintDigest(inputs.flatMap((r) => [r.shell, ...r.holes]))
  let cache = differences.get(scope)
  if (!cache) differences.set(scope, (cache = { entries: new Map(), size: 0 }))
  const hit = cache.entries.get(key)
  if (
    hit &&
    hit.input.length === input.length &&
    hit.input.every((v, i) => Object.is(v, input[i]))
  ) {
    cache.entries.delete(key)
    cache.entries.set(key, hit)
    return unpackRegions(hit.output)
  }
  const regions = difference(region, removals, true)
  const output = packRegions(regions, true)
  if (!output) return regions
  const size = input.byteLength + output.byteLength + 256
  if (size > MAX_DIFFERENCE_SIZE) return regions
  if (hit) {
    cache.entries.delete(key)
    cache.size -= hit.size
  }
  while (cache.entries.size >= MAX_DIFFERENCES || cache.size + size > MAX_DIFFERENCE_SIZE) {
    const [old, entry] = cache.entries.entries().next().value!
    cache.entries.delete(old)
    cache.size -= entry.size
  }
  cache.entries.set(key, { input, output, size })
  cache.size += size
  return regions
}

/**
 * A large floor can have hundreds of circular shafts. Serial difference rebuilds all the
 * preceding holes for each new one. If the snapped cutters are simple, separate interior
 * rings of the current polygon, a single ordered MultiPolygon gives JSTS the same edges:
 * no noding, splitting, merging or reordering. Validate the proposed holes together with
 * the actual shell and existing holes, before any filtering by collect(). A valid polygon
 * can still have point contacts, so also reject touching or near-touching rings.
 */
function interiorDifference(source: Collection, cutters: Polygon[]): unknown | null {
  if (source.getGeometryType() !== 'Polygon' || source.isEmpty()) return null
  try {
    const shell = source.getExteriorRing()
    const holes = Array.from({ length: source.getNumInteriorRing() }, (_, i) =>
      source.getInteriorRingN(i),
    )
    for (const cutter of cutters) {
      if (cutter.getNumInteriorRing() || !cutter.getExteriorRing().getCoordinates().length)
        return null
      holes.push(cutter.getExteriorRing())
    }
    if (!IsValidOp.isValid(factory.createPolygon(shell, holes))) return null
    if (
      ringsTouch(
        [
          {
            shell: shell.getCoordinates(),
            holes: holes.map((r) => r.getCoordinates()),
            areaMm2: 0,
          },
        ],
        SEAM_TOLERANCE_MM,
      )
    )
      return null
    return OverlayOp.difference(source, factory.createMultiPolygon(cutters))
  } catch {
    // Invalid input or an overlay failure takes the usual serial path, including repair.
    return null
  }
}

function difference(region: Region, removals: Region[], batch = false): Region[] {
  let result: unknown = polygon(region)
  if (batch && removals.length >= 8) {
    const cutters = removals.map(polygon)
    const subtract = (start: number, end: number) => {
      if (end - start >= 8) {
        const combined = interiorDifference(result as Collection, cutters.slice(start, end))
        if (combined !== null) {
          result = combined
          return
        }
        // A notch, an overlap or a cut outside the shell need not prevent separate
        // interior runs on either side of it. Preserve their input order.
        const middle = start + Math.floor((end - start) / 2)
        subtract(start, middle)
        subtract(middle, end)
        return
      }
      for (let i = start; i < end; i++)
        result = cleanedOverlay(OverlayOp.difference, result, cutters[i])
    }
    subtract(0, cutters.length)
  } else {
    for (const removal of removals)
      result = cleanedOverlay(OverlayOp.difference, result, polygon(removal))
  }
  const regions = collect(result)
  return ringsTouch(regions, SEAM_TOLERANCE_MM)
    ? collect(subtractSeamed(region, removals))
    : regions
}

export function subtractRegions(source: Region[], removals: Region[], scope?: object): Region[] {
  if (!removals.length) return source
  const bounds = (region: Region) => ({
    minX: Math.min(...region.shell.map((p) => p.x)),
    maxX: Math.max(...region.shell.map((p) => p.x)),
    minY: Math.min(...region.shell.map((p) => p.y)),
    maxY: Math.max(...region.shell.map((p) => p.y)),
  })
  const cuts = removals.map((region) => ({ region, bounds: bounds(region) }))
  return source.flatMap((region) => {
    const b = bounds(region)
    const overlapping: Region[] = []
    for (const { bounds: c, region: removal } of cuts)
      if (
        Math.min(b.maxX, c.maxX) - Math.max(b.minX, c.minX) > NUMERIC_TOLERANCE_MM &&
        Math.min(b.maxY, c.maxY) - Math.max(b.minY, c.minY) > NUMERIC_TOLERANCE_MM
      )
        overlapping.push(removal)
    if (!overlapping.length) return [region]
    // Skip key construction and retention for small, inexpensive differences.
    return scope && overlapping.length >= 4
      ? repeatedDifference(scope, region, overlapping)
      : difference(region, overlapping)
  })
}
/**
 * Whether a vertex of one ring of a region lies within `tolerance` of another ring's edge: a hole
 * touching the shell or another hole. The overlay leaves such a polygon (invalid: its interior is
 * not connected the way its rings say) where a cut's edge lies on the host's edge, or on another
 * cut's, without being noded with it, as a shaft whose side runs exactly along a sloped floor edge
 * does (the two edges' grid-snapped vertices are a few 1e-8 mm off each other's line). Extruded, its
 * side walls coincide with the outline's and the solid is not closed. Regions without holes, the
 * common case, are not looked at.
 */
function ringsTouch(regions: Region[], tolerance: number): boolean {
  for (const { shell, holes } of regions) {
    if (!holes.length) continue
    const rings = [shell, ...holes],
      boxes = rings.map((ring) => ringBounds(ring, tolerance))
    for (let i = 1; i < rings.length; i++)
      for (let j = 0; j < i; j++)
        if (
          boxesOverlap(boxes[i], boxes[j]) &&
          (vertexNearEdge(rings[i], boxes[i], rings[j], tolerance) ||
            vertexNearEdge(rings[j], boxes[j], rings[i], tolerance))
        )
          return true
  }
  return false
}
interface Box {
  minX: number
  maxX: number
  minY: number
  maxY: number
}
function ringBounds(ring: Point2[], margin: number): Box {
  let minX = Infinity,
    maxX = -Infinity,
    minY = Infinity,
    maxY = -Infinity
  for (const p of ring) {
    minX = Math.min(minX, p.x)
    maxX = Math.max(maxX, p.x)
    minY = Math.min(minY, p.y)
    maxY = Math.max(maxY, p.y)
  }
  return { minX: minX - margin, maxX: maxX + margin, minY: minY - margin, maxY: maxY + margin }
}
/** Wider than any rounding of a distance test, so a box test in front of one never decides it. */
const BOX_SLACK_MM = 1e-3
const outside = (p: Point2, box: Box) =>
  p.x < box.minX || p.x > box.maxX || p.y < box.minY || p.y > box.maxY
const boxesOverlap = (a: Box, b: Box) =>
  a.minX <= b.maxX && b.minX <= a.maxX && a.minY <= b.maxY && b.minY <= a.maxY
/** Whether a vertex of `points` (inside `box`) lies within `tolerance` of an edge of the closed `ring`. */
function vertexNearEdge(points: Point2[], box: Box, ring: Point2[], tolerance: number): boolean {
  for (let k = 1; k < ring.length; k++) {
    const a = ring[k - 1],
      b = ring[k]
    if (
      Math.max(a.x, b.x) < box.minX ||
      Math.min(a.x, b.x) > box.maxX ||
      Math.max(a.y, b.y) < box.minY ||
      Math.min(a.y, b.y) > box.maxY
    )
      continue
    for (const p of points) if (pointSegmentDistance(p, a, b) <= tolerance) return true
  }
  return false
}
/**
 * `region` minus `removals` with every ring's seams joined first (`joinSeams`, the host's rings
 * first so cuts adopt its vertices): a cut vertex on a host edge becomes a vertex of that edge, so the
 * two edges are noded as one and a cut along the outline leaves a notch rather than a hole touching
 * the shell. Only the rare result `ringsTouch` flags is computed again this way.
 */
function subtractSeamed(region: Region, removals: Region[]): unknown {
  const polygons: Point2[][][] = []
  for (const [i, { shell, holes }] of [region, ...removals].entries()) {
    const cleanShell = cleanRing(shell)
    if (!cleanShell) {
      if (i === 0) return factory.createPolygon(factory.createLinearRing([]), [])
      continue
    }
    polygons.push([cleanShell, ...holes.map(cleanRing).filter((hole) => hole !== null)])
  }
  const joined = joinSeams(polygons.flat(), SEAM_TOLERANCE_MM)
  let next = 0
  const [host, ...cuts] = polygons.map((rings) => {
    const [shell, ...holes] = joined.slice(next, (next += rings.length))
    return shell.length < 3
      ? null
      : factory.createPolygon(
          linearRing(shell),
          holes.filter((hole) => hole.length >= 3).map(linearRing),
        )
  })
  let result: unknown = host ?? factory.createPolygon(factory.createLinearRing([]), [])
  for (const cut of cuts) if (cut) result = cleanedOverlay(OverlayOp.difference, result, cut)
  return result
}
/**
 * The overlay `op` of `a` and `b`, once more with both cleaned by a zero-width buffer where the
 * overlay cannot node them: a ring that runs back over itself (a spike of no area, as a wall layer's
 * band can have where joins meet) or edges a few ulps apart make jsts throw a TopologyException,
 * which would otherwise take the whole scene down (the 3D preview's error boundary). The buffer
 * keeps the area of a valid polygon and drops what bounds none. A second failure is thrown.
 */
function cleanedOverlay(op: (a: unknown, b: unknown) => unknown, a: unknown, b: unknown): unknown {
  try {
    return op(a, b)
  } catch {
    return op(BufferOp.bufferOp(a, 0), BufferOp.bufferOp(b, 0))
  }
}
/** `region` with its outline moved out (and its holes in) by `marginMm`, corners mitered. */
export function grownRegion(region: Region, marginMm: number): Region {
  const params = new BufferParameters(1, BufferParameters.CAP_FLAT, BufferParameters.JOIN_MITRE, 5)
  return collect(BufferOp.bufferOp(polygon(region), marginMm, params))[0] ?? region
}
export function intersectRegion(region: Region, boundary: Point2[]): Region[] {
  // Most callers clip a whole view's regions to one place: apart, their overlay is empty.
  if (!boxesOverlap(ringBounds(region.shell, 0), ringBounds(boundary, 0))) return []
  return collect(
    cleanedOverlay(
      OverlayOp.intersection,
      polygon(region),
      polygon({ shell: boundary, holes: [] }),
    ),
  )
}

/** Check every boundary-separated interval, including off-center holes/concavities. */
export function spanInsideRegion(region: Region, a: Point2, b: Point2): boolean {
  if (!containsPoint(region, a) || !containsPoint(region, b)) return false
  const dx = b.x - a.x,
    dy = b.y - a.y,
    cuts = [0, 1]
  for (const ring of [region.shell, ...region.holes])
    for (let i = 1; i < ring.length; i++) {
      const p = ring[i - 1],
        q = ring[i],
        ex = q.x - p.x,
        ey = q.y - p.y
      const denominator = dx * ey - dy * ex
      if (denominator === 0) continue
      const px = p.x - a.x,
        py = p.y - a.y
      const t = (px * ey - py * ex) / denominator,
        u = (px * dy - py * dx) / denominator
      if (t > 0 && t < 1 && u >= 0 && u <= 1) cuts.push(t)
    }
  cuts.sort((x, y) => x - y)
  return cuts.slice(1).every((t, i) => {
    const midpoint = (t + cuts[i]) / 2
    return containsPoint(region, { x: a.x + midpoint * dx, y: a.y + midpoint * dy })
  })
}
