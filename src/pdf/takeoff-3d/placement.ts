/**
 * Which area a solid set Under or On sits against, and at what height: geometry only, one pass, no
 * solver. Pure, on the contract's real millimetres.
 *
 * A candidate is an area solid in the region shown whose Placement is At plane, hidden or not; the
 * caller hands them over in sheet order. Under and On objects are never candidates, so nothing chains
 * and an object can never host itself. The host is the candidate with the largest overlap of the
 * object's footprint (a Linear's is its band, a count point's its own), the earlier on a tie.
 *
 * Bounding boxes first, then a `jsts` overlay as `takeoff/zone-split.ts` does. Plan shapes are kept per
 * solid object, which the scene's cache holds while its markup is the same.
 */
import InteriorPointArea from 'jsts/org/locationtech/jts/algorithm/InteriorPointArea.js'
import Coordinate from 'jsts/org/locationtech/jts/geom/Coordinate.js'
import GeometryFactory from 'jsts/org/locationtech/jts/geom/GeometryFactory.js'
import BufferOp from 'jsts/org/locationtech/jts/operation/buffer/BufferOp.js'
import BufferParameters from 'jsts/org/locationtech/jts/operation/buffer/BufferParameters.js'
import OverlayOp from 'jsts/org/locationtech/jts/operation/overlay/OverlayOp.js'
import type { Point2 } from '../../geometry/vec2'
import type {
  Takeoff3dAreaSolid,
  Takeoff3dBandSolid,
  Takeoff3dColumnSolid,
  Takeoff3dPathPoint,
  Takeoff3dSolid,
} from '../../takeoff/contract/takeoff-3d'

/** Real mm²: less than this shared is touching edges with float noise, and no overlap or no lead. */
const TOUCHING_MM2 = 1
/** Sides of the polygon standing for a round count's footprint. */
const ROUND_SIDES = 24

const factory = new GeometryFactory()
/** A wall's corners, as a wall draws: flat ends and mitred joins. */
const BAND_ENDS = new BufferParameters(8, BufferParameters.CAP_FLAT, BufferParameters.JOIN_MITRE, 5)

/** What `jsts` gives and is read here. */
interface PlanGeometry {
  getArea(): number
  getCoordinates(): Coordinate[]
}

/** One filled plan shape with its bounding box. */
interface PlanShape {
  geometry: PlanGeometry
  minX: number
  minY: number
  maxX: number
  maxY: number
}

/** An area solid a placed object can sit against; `solid.referenceZMm` is the candidate's Offset. */
export interface HostCandidate {
  solid: Takeoff3dAreaSolid
  /** The underside of a varying host at a plan point (`slabUndersideAt`); null: not there. */
  undersideAt?: (point: Point2) => number | null
}

/** A host's two faces under one object, in real mm: its Offset counts, a varying one has one height. */
export interface HostHeights {
  topMm: number
  undersideMm: number
}

function planShape(geometry: PlanGeometry): PlanShape | null {
  const points = geometry.getCoordinates()
  if (!points.length) return null
  const xs = points.map((point) => point.x)
  const ys = points.map((point) => point.y)
  return {
    geometry,
    minX: Math.min(...xs),
    minY: Math.min(...ys),
    maxX: Math.max(...xs),
    maxY: Math.max(...ys),
  }
}

const ringOf = (points: readonly Takeoff3dPathPoint[]) =>
  factory.createLinearRing([...points, points[0]].map((p) => new Coordinate(p.x, p.y)))

const polygonOf = (rings: readonly (readonly Takeoff3dPathPoint[])[]) =>
  factory.createPolygon(
    ringOf(rings[0]),
    rings
      .slice(1)
      .filter((hole) => hole.length >= 3)
      .map(ringOf),
  ) as unknown as PlanGeometry

const areaShape = (solid: Takeoff3dAreaSolid): PlanShape | null =>
  solid.loops[0]?.length >= 3 ? planShape(polygonOf(solid.loops)) : null

function bandShape(solid: Takeoff3dBandSolid): PlanShape | null {
  if (solid.path.length < 2 || !(solid.thicknessMm > 0)) return null
  const path = solid.closed ? [...solid.path, solid.path[0]] : solid.path
  const line = factory.createLineString(path.map((p) => new Coordinate(p.x, p.y)))
  return planShape(BufferOp.bufferOp(line, solid.thicknessMm / 2, BAND_ENDS) as PlanGeometry)
}

/** A count point's footprint, turned as its column draws: width across its X, length across its Y. */
function pointShape(
  solid: Takeoff3dColumnSolid,
  point: Takeoff3dColumnSolid['points'][number],
): PlanShape | null {
  const { shape } = solid
  const corners: Point2[] =
    shape.kind === 'round'
      ? Array.from({ length: ROUND_SIDES }, (_, at) => {
          const angle = (at * 2 * Math.PI) / ROUND_SIDES
          const radius = shape.diameterMm / 2
          return { x: radius * Math.cos(angle), y: radius * Math.sin(angle) }
        })
      : [
          { x: -shape.widthMm / 2, y: -shape.lengthMm / 2 },
          { x: shape.widthMm / 2, y: -shape.lengthMm / 2 },
          { x: shape.widthMm / 2, y: shape.lengthMm / 2 },
          { x: -shape.widthMm / 2, y: shape.lengthMm / 2 },
        ]
  const cos = Math.cos(point.rotationRad)
  const sin = Math.sin(point.rotationRad)
  return planShape(
    polygonOf([
      corners.map(({ x, y }) => ({
        x: point.x + x * cos - y * sin,
        y: point.y + x * sin + y * cos,
      })),
    ]),
  )
}

/** Plan shapes by the solid or point they are of: those objects stay while their markup does. */
const shapes = new WeakMap<object, PlanShape | null>()
function keptShape(key: object, make: () => PlanShape | null): PlanShape | null {
  let shape = shapes.get(key)
  if (shape === undefined) {
    try {
      shape = make()
    } catch {
      // A loop `jsts` refuses (too few distinct points): nothing to overlap.
      shape = null
    }
    shapes.set(key, shape)
  }
  return shape
}

/**
 * What two plan shapes share, kept while both are: a held grip on one mat overlays only that mat
 * again, and the pass costs next to nothing when no shape changed.
 */
interface Shared {
  area: number
  geometry: PlanGeometry
}
const overlaps = new WeakMap<PlanShape, WeakMap<PlanShape, Shared | null>>()
function sharedOf(part: PlanShape, shape: PlanShape): Shared | null {
  let row = overlaps.get(part)
  if (!row) overlaps.set(part, (row = new WeakMap()))
  let held = row.get(shape)
  if (held === undefined) {
    try {
      const geometry = OverlayOp.intersection(part.geometry, shape.geometry) as PlanGeometry
      held = { area: geometry.getArea(), geometry }
    } catch {
      // An overlay `jsts` cannot node, as a self-crossing loop gives: no overlap read.
      held = null
    }
    row.set(shape, held)
  }
  return held
}

/** The candidate with the largest overlap of `footprint`, and an interior point of that overlap. */
function largestOverlap(
  footprint: readonly PlanShape[],
  candidates: readonly HostCandidate[],
): { candidate: HostCandidate; overlap: PlanGeometry } | null {
  let best: { candidate: HostCandidate; overlap: PlanGeometry } | null = null
  let bestArea = TOUCHING_MM2
  for (const candidate of candidates) {
    const shape = keptShape(candidate.solid, () => areaShape(candidate.solid))
    if (!shape) continue
    let area = 0
    let overlap: PlanGeometry | null = null
    let largest = 0
    for (const part of footprint) {
      if (
        part.minX >= shape.maxX ||
        part.maxX <= shape.minX ||
        part.minY >= shape.maxY ||
        part.maxY <= shape.minY
      )
        continue
      const held = sharedOf(part, shape)
      if (!held) continue
      area += held.area
      if (held.area > largest) {
        largest = held.area
        overlap = held.geometry
      }
    }
    // Later and not clearly larger is a tie, which the earlier in sheet order keeps.
    if (overlap && area >= bestArea + (best ? TOUCHING_MM2 : 0)) {
      best = { candidate, overlap }
      bestArea = area
    }
  }
  return best
}

/** The heights of the host of `footprint`; null: it overlaps no candidate. */
export function hostHeightsOf(
  footprint: readonly PlanShape[],
  candidates: readonly HostCandidate[],
): HostHeights | null {
  const found = largestOverlap(footprint, candidates)
  if (!found) return null
  const { solid, undersideAt } = found.candidate
  const topMm = solid.referenceZMm ?? 0
  let underside: number | null = null
  if (undersideAt) {
    try {
      underside = undersideAt(InteriorPointArea.getInteriorPoint(found.overlap) as Point2)
    } catch {
      // A surface the engine refuses: the host's one depth below.
    }
  }
  return { topMm, undersideMm: underside ?? topMm - solid.depthMm }
}

const footprintOf = (solids: readonly Takeoff3dSolid[]): PlanShape[] =>
  solids.flatMap((solid) => {
    const shape =
      solid.kind === 'area'
        ? keptShape(solid, () => areaShape(solid))
        : solid.kind === 'band'
          ? keptShape(solid, () => bandShape(solid))
          : null
    return shape ? [shape] : []
  })

/**
 * One object's solids placed Under or On, over the Offset they already carry (`referenceZMm`). One
 * host for the object (TP3), each count point its own. With no host a solid or point goes from the
 * plane, and `noHost` says so: for a count, when any point has none.
 */
export function placedSolids(
  solids: readonly Takeoff3dSolid[],
  placement: 'under' | 'on',
  candidates: readonly HostCandidate[],
): { solids: Takeoff3dSolid[]; noHost: boolean } {
  const goes = placement === 'under' ? 'down' : 'up'
  const face = (host: HostHeights | null): number =>
    host ? (placement === 'under' ? host.undersideMm : host.topMm) : 0
  let noHost = false
  const wholeHost = solids.some((solid) => solid.kind !== 'column')
    ? hostHeightsOf(footprintOf(solids), candidates)
    : null
  const placed = solids.map((solid): Takeoff3dSolid => {
    if (solid.kind !== 'column') {
      if (!wholeHost) noHost = true
      return { ...solid, extends: goes, referenceZMm: (solid.referenceZMm ?? 0) + face(wholeHost) }
    }
    return {
      ...solid,
      extends: goes,
      points: solid.points.map((point) => {
        const shape = keptShape(point, () => pointShape(solid, point))
        const host = shape ? hostHeightsOf([shape], candidates) : null
        if (!host) noHost = true
        return { ...point, referenceZMm: (point.referenceZMm ?? 0) + face(host) }
      }),
    }
  })
  return { solids: placed, noHost }
}
