/**
 * Repairing and subtracting filled regions (improvement log IL-89 and IL-90), as pure functions over
 * `PdfMeasureRegionGeometry.loops` (page mm), with the `jsts` overlay the zone split and
 * `src/geometry/regions.ts` already use.
 *
 * **Repair.** The region rule (A5, `regionIssues`) refuses loops that touch, share a segment or
 * meet another loop's edge. Where the meaning is still clear, `repairRegionLoops` turns such loops
 * into the region they describe by the even-odd rule:
 *
 * - holes that touch or share an edge are merged into one hole;
 * - a hole that reaches or runs along its outline becomes a notch of the outline;
 * - outlines that touch (an island touching its hole, two outlines sharing an edge) are joined.
 *
 * Only loops that touch another are rebuilt (their arcs flattened into chords); every other loop is
 * kept exactly, arcs included. A loop that crosses itself, or two loops whose insides partly overlap
 * (neither inside the other: a real crossing) cannot be repaired, and neither can a result the rule
 * still refuses (holes meeting at a single corner): the original issues stand.
 *
 * **Subtraction.** `subtractRegionLoops` cuts one region out of another, so regions of one floor
 * never overlap: the loops that do not reach the cut are kept exactly, the rest are rebuilt.
 */
import Coordinate from 'jsts/org/locationtech/jts/geom/Coordinate.js'
import GeometryFactory, {
  type Polygon as JstsPolygon,
} from 'jsts/org/locationtech/jts/geom/GeometryFactory.js'
import OverlayOp from 'jsts/org/locationtech/jts/operation/overlay/OverlayOp.js'
import BufferOp from 'jsts/org/locationtech/jts/operation/buffer/BufferOp.js'
import BufferParameters from 'jsts/org/locationtech/jts/operation/buffer/BufferParameters.js'
import DistanceOp from 'jsts/org/locationtech/jts/operation/distance/DistanceOp.js'
import InteriorPointArea from 'jsts/org/locationtech/jts/algorithm/InteriorPointArea.js'
import { PDF_ZONES } from '../../config/pdf-policy'
import type { Point2 } from '../../geometry/vec2'
import type { PdfMeasureVertex } from './measurement'
import { cleanGeneratedLoop } from './generated-outline'
import { flattenVertices, isSimplePolygon, pointInPolygon } from './polygon'
import { copyLoops, REGION_TOLERANCE_MM, regionFilledArea, regionIssues } from './region'

type Loops = readonly (readonly PdfMeasureVertex[])[]

/** Overlay areas below this share of the smaller region are noise, page mm² per mm². */
const RELATIVE_AREA_EPSILON = 1e-9
/** Overlay areas below this are noise whatever the size, page mm². */
const ABSOLUTE_AREA_EPSILON = 1e-9

/** What `repairRegionLoops` said it did, one sentence each (agent results, the app's notes). */
export const MERGED_HOLES_REPAIR = (count: number) => `Merged ${count} touching holes into one.`
export const NOTCH_REPAIR = (count: number) =>
  count === 1
    ? 'Turned a hole touching the outline into a notch.'
    : `Turned ${count} holes touching the outline into notches.`
export const JOINED_OUTLINES_REPAIR = (count: number) =>
  `Joined ${count} touching outlines into one.`
export const ISLAND_REPAIR = (count: number) =>
  count === 1
    ? 'Joined an island touching its hole to the outline around it.'
    : `Joined ${count} islands touching their holes to the outlines around them.`

export type PdfRegionRepair =
  /** The loops were a valid region already (returned as given). */
  | { status: 'valid'; loops: PdfMeasureVertex[][]; repairs: [] }
  /** The repaired loops (a valid region) and what was repaired. */
  | { status: 'repaired'; loops: PdfMeasureVertex[][]; repairs: string[] }
  /** Not repairable: the region rule's issues. */
  | { status: 'invalid'; issues: string[] }

// ── jsts plumbing ───────────────────────────────────────────────────────────────────────────

interface Geometry extends JstsPolygon {
  getNumGeometries(): number
  getGeometryN(index: number): Geometry
  getGeometryType(): string
  isEmpty(): boolean
  getLength(): number
}

const factory = new GeometryFactory()

const ringOf = (points: readonly Point2[]) =>
  factory.createLinearRing([...points, points[0]].map((p) => new Coordinate(p.x, p.y)))

const polygonOf = (points: readonly Point2[]) => factory.createPolygon(ringOf(points), [])

const lineOf = (points: readonly Point2[]) =>
  factory.createLineString([...points, points[0]].map((p) => new Coordinate(p.x, p.y)))

const flat = (loop: readonly PdfMeasureVertex[]): Point2[] => flattenVertices(loop, true)

const area = (geometry: unknown): number => (geometry as JstsPolygon).getArea()

const areaEpsilon = (a: number, b: number) =>
  Math.max(ABSOLUTE_AREA_EPSILON, RELATIVE_AREA_EPSILON * Math.min(Math.abs(a), Math.abs(b)))

/** The even-odd region of rings: their symmetric difference, folded. */
function evenOdd(rings: readonly Point2[][]): Geometry {
  let region = polygonOf(rings[0]) as unknown
  for (let i = 1; i < rings.length; i++)
    region = OverlayOp.symDifference(region, polygonOf(rings[i]))
  return region as Geometry
}

/** The rings of an overlay result (every polygon's shell and holes), first point not repeated. */
function ringsOf(geometry: Geometry): PdfMeasureVertex[][] {
  const out: PdfMeasureVertex[][] = []
  const pushRing = (ring: { getCoordinates(): Coordinate[] }) => {
    const points = ring.getCoordinates().map((c) => ({ x: c.x, y: c.y }))
    const clean = points.filter(
      (p, i) => i === 0 || p.x !== points[i - 1].x || p.y !== points[i - 1].y,
    )
    if (clean.length > 1 && clean[0].x === clean.at(-1)!.x && clean[0].y === clean.at(-1)!.y)
      clean.pop()
    if (clean.length >= 3) out.push(withoutCollinear(clean))
  }
  for (let i = 0; i < geometry.getNumGeometries(); i++) {
    const part = geometry.getGeometryN(i)
    if (part.getGeometryType() !== 'Polygon' || part.isEmpty()) continue
    pushRing(part.getExteriorRing())
    for (let h = 0; h < part.getNumInteriorRing(); h++) pushRing(part.getInteriorRingN(h))
  }
  return out
}

/**
 * A ring without the points the overlay left on a straight edge (a node where two rings met) or
 * doubled: the generated-outline cleanup at the safe tolerances.
 */
const withoutCollinear = (ring: PdfMeasureVertex[]): PdfMeasureVertex[] => cleanGeneratedLoop(ring)

/** A point strictly inside a simple ring. */
function insidePoint(ring: readonly Point2[]): Point2 {
  const point = InteriorPointArea.getInteriorPoint(polygonOf(ring)) as Coordinate
  return { x: point.x, y: point.y }
}

// ── Repair ──────────────────────────────────────────────────────────────────────────────────

/**
 * The region the loops describe, with touching loops merged, or why it cannot be one. A valid
 * region comes back unchanged (`status: 'valid'`).
 */
export function repairRegionLoops(loops: Loops): PdfRegionRepair {
  const issues = regionIssues(loops)
  if (!issues.length) return { status: 'valid', loops: copyLoops(loops), repairs: [] }
  const refused: PdfRegionRepair = { status: 'invalid', issues }
  if (!loops.length || loops.some((loop) => loop.length < 2)) return refused
  const rings = loops.map(flat)
  if (rings.some((ring) => ring.length < 3 || !isSimplePolygon(ring))) return refused
  try {
    const repaired = repairSimpleLoops(loops, rings)
    if (!repaired) return refused
    if (regionIssues(repaired.loops).length) return refused
    return { status: 'repaired', loops: repaired.loops, repairs: repaired.repairs }
  } catch {
    // An overlay jsts cannot node: not repairable.
    return refused
  }
}

function repairSimpleLoops(
  loops: Loops,
  rings: Point2[][],
): { loops: PdfMeasureVertex[][]; repairs: string[] } | null {
  const n = rings.length
  const polygons = rings.map(polygonOf)
  const lines = rings.map(lineOf)
  const areas = polygons.map(area)
  // Touching pairs: boundaries within the tolerance. Each must be one inside the other or apart.
  const parent = Array.from({ length: n }, (_, i) => i)
  const root = (i: number): number => (parent[i] === i ? i : (parent[i] = root(parent[i])))
  const touching: [number, number][] = []
  for (let i = 0; i < n; i++)
    for (let j = i + 1; j < n; j++) {
      if (DistanceOp.distance(lines[i], lines[j]) > REGION_TOLERANCE_MM) continue
      const shared = area(OverlayOp.intersection(polygons[i], polygons[j]))
      const eps = areaEpsilon(areas[i], areas[j])
      const apart = shared <= eps
      const iInJ = Math.abs(shared - areas[i]) <= eps
      const jInI = Math.abs(shared - areas[j]) <= eps
      if (!apart && !iInJ && !jInI) return null
      touching.push([i, j])
      parent[root(i)] = root(j)
    }
  if (!touching.length) return null
  // Depth of each loop (how many loops lie around it), from a point strictly inside it.
  const inside = rings.map(insidePoint)
  const depth = rings.map((_, i) =>
    rings.reduce(
      (count, ring, j) =>
        j !== i && areas[j] > areas[i] && pointInPolygon(inside[i], ring) === 'inside'
          ? count + 1
          : count,
      0,
    ),
  )
  // What each touching group is: siblings merged, or a child joined to its parent.
  let mergedHoles = 0
  let joinedOutlines = 0
  let notches = 0
  let islands = 0
  const groups = new Map<number, number[]>()
  for (let i = 0; i < n; i++) {
    const key = root(i)
    groups.set(key, [...(groups.get(key) ?? []), i])
  }
  const counted = new Set<number>()
  for (const [i, j] of touching) {
    if (depth[i] === depth[j]) continue
    const child = depth[i] > depth[j] ? i : j
    if (counted.has(child)) continue
    counted.add(child)
    if (depth[child] % 2 === 1) notches += 1
    else islands += 1
  }
  for (const members of groups.values()) {
    if (members.length < 2) continue
    const byDepth = new Map<number, Set<number>>()
    for (const [i, j] of touching)
      if (root(i) === root(members[0]) && depth[i] === depth[j]) {
        const set = byDepth.get(depth[i]) ?? new Set<number>()
        set.add(i).add(j)
        byDepth.set(depth[i], set)
      }
    for (const [level, set] of byDepth) {
      if (level % 2 === 1) mergedHoles += set.size
      else joinedOutlines += set.size
    }
  }
  // The rebuilt groups: their even-odd overlay; untouched loops kept exactly.
  const out: PdfMeasureVertex[][] = []
  for (const members of groups.values()) {
    if (members.length === 1) {
      out.push(loops[members[0]].map((v) => ({ ...v })))
      continue
    }
    out.push(...ringsOf(evenOdd(members.map((i) => rings[i]))))
  }
  const repairs: string[] = []
  if (mergedHoles) repairs.push(MERGED_HOLES_REPAIR(mergedHoles))
  if (notches) repairs.push(NOTCH_REPAIR(notches))
  if (joinedOutlines) repairs.push(JOINED_OUTLINES_REPAIR(joinedOutlines))
  if (islands) repairs.push(ISLAND_REPAIR(islands))
  return { loops: out, repairs }
}

// ── Overlap and subtraction ─────────────────────────────────────────────────────────────────

const boundsOf = (loops: Loops) => {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const loop of loops)
    for (const p of flat(loop)) {
      minX = Math.min(minX, p.x)
      minY = Math.min(minY, p.y)
      maxX = Math.max(maxX, p.x)
      maxY = Math.max(maxY, p.y)
    }
  return { minX, minY, maxX, maxY }
}

const boundsApart = (a: Loops, b: Loops) => {
  const p = boundsOf(a)
  const q = boundsOf(b)
  return p.maxX <= q.minX || q.maxX <= p.minX || p.maxY <= q.minY || q.maxY <= p.minY
}

/** The filled area two valid regions share, page mm² (0 when apart or only touching). */
export function regionOverlapArea(a: Loops, b: Loops): number {
  if (!a.length || !b.length || boundsApart(a, b)) return 0
  try {
    const shared = area(OverlayOp.intersection(evenOdd(a.map(flat)), evenOdd(b.map(flat))))
    return shared > areaEpsilon(regionFilledArea(a), regionFilledArea(b)) ? shared : 0
  } catch {
    return 0
  }
}

/** One connected piece of the area two regions share: its area (page mm²) and mean width (mm). */
export interface PdfRegionOverlapPiece {
  areaMm2: number
  /** Twice its area over its perimeter: a strip's width, a square's half side. */
  widthMm: number
}

/**
 * The pieces of the filled area two valid regions share (none when apart or only touching; noise
 * dropped as `regionOverlapArea` drops it); `null` when the overlay fails.
 */
export function regionOverlapPieces(a: Loops, b: Loops): PdfRegionOverlapPiece[] | null {
  if (!a.length || !b.length || boundsApart(a, b)) return []
  try {
    const shared = OverlayOp.intersection(evenOdd(a.map(flat)), evenOdd(b.map(flat))) as Geometry
    const noise = areaEpsilon(regionFilledArea(a), regionFilledArea(b))
    const out: PdfRegionOverlapPiece[] = []
    for (let i = 0; i < shared.getNumGeometries(); i++) {
      const piece = shared.getGeometryN(i)
      if (piece.getGeometryType() !== 'Polygon' || piece.isEmpty()) continue
      const pieceArea = piece.getArea()
      if (pieceArea <= noise) continue
      out.push({ areaMm2: pieceArea, widthMm: (2 * pieceArea) / piece.getLength() })
    }
    return out
  } catch {
    return null
  }
}

/**
 * The pieces of `regionOverlapPieces` that count as an overlap: over `PDF_ZONES.overlapAreaMm2` and
 * wider than `PDF_ZONES.borderSnapMm`. Borders traced over one line leave a hair's sliver, which is
 * none. `null` when the overlay fails; each caller decides what that means.
 */
export function regionOverlapsThatCount(a: Loops, b: Loops): PdfRegionOverlapPiece[] | null {
  return (
    regionOverlapPieces(a, b)?.filter(
      (piece) => piece.areaMm2 > PDF_ZONES.overlapAreaMm2 && piece.widthMm > PDF_ZONES.borderSnapMm,
    ) ?? null
  )
}

export type PdfRegionSubtraction =
  /** The cut does not reach the region: unchanged. */
  | { status: 'unchanged' }
  /** The region minus the cut (a valid region). */
  | { status: 'subtracted'; loops: PdfMeasureVertex[][] }
  /** The cut covers the whole region. */
  | { status: 'empty' }
  /** The overlay failed, or its result is no valid region. */
  | { status: 'failed' }

/**
 * `region` minus `cut` (both valid regions). Loops of `region` that stay clear of the cut are kept
 * exactly (arcs included); the others are rebuilt from the overlay.
 */
export function subtractRegionLoops(region: Loops, cut: Loops): PdfRegionSubtraction {
  if (!regionOverlapArea(region, cut)) return { status: 'unchanged' }
  try {
    const cutRegion = evenOdd(cut.map(flat))
    const kept: PdfMeasureVertex[][] = []
    const changed: Point2[][] = []
    for (const loop of region) {
      const ring = flat(loop)
      if (DistanceOp.distance(polygonOf(ring), cutRegion) > REGION_TOLERANCE_MM)
        kept.push(loop.map((v) => ({ ...v })))
      else changed.push(ring)
    }
    const rest = changed.length
      ? ringsOf(OverlayOp.difference(evenOdd(changed), cutRegion) as Geometry)
      : []
    const loops = [...kept, ...rest]
    if (!loops.length) return { status: 'empty' }
    if (!regionIssues(loops).length) return { status: 'subtracted', loops }
    // A notch left touching at a corner, or pieces meeting: repaired as IL-89 does, else refused.
    const repaired = repairRegionLoops(loops)
    return repaired.status === 'invalid'
      ? { status: 'failed' }
      : { status: 'subtracted', loops: repaired.loops }
  } catch {
    return { status: 'failed' }
  }
}

/**
 * Several valid regions as one (Merge of detected rooms: the review strip's and `take_off_rooms`'
 * through `unionRegion` in `drawing-index/room-review.ts`): their union, with gaps and slivers up
 * to `closeMm` between them closed (each grown by half of it with square corners, joined, and
 * shrunk back), so rooms traced either side of a door's jamb line or a shared wall centerline
 * become one loop. Regions apart stay parts of one region. Null when the overlay fails or its
 * result is no valid region.
 */
export function unionRegionLoops(
  regions: readonly Loops[],
  closeMm: number,
): PdfMeasureVertex[][] | null {
  if (!regions.length) return null
  try {
    const half = Math.max(0, closeMm) / 2
    const params = new BufferParameters(
      8,
      BufferParameters.CAP_FLAT,
      BufferParameters.JOIN_MITRE,
      10,
    )
    let joined: Geometry | null = null
    for (const region of regions) {
      const each = evenOdd(region.map(flat))
      const grown = (half > 0 ? BufferOp.bufferOp(each, half, params) : each) as Geometry
      joined = joined ? (OverlayOp.union(joined, grown) as Geometry) : grown
    }
    const shrunk = (half > 0 ? BufferOp.bufferOp(joined, -half, params) : joined) as Geometry
    const loops = ringsOf(shrunk)
    if (!loops.length) return null
    if (!regionIssues(loops).length) return loops
    const repaired = repairRegionLoops(loops)
    return repaired.status === 'invalid' ? null : repaired.loops
  } catch {
    return null
  }
}
