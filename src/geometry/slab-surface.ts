/**
 * The surfaces of a floor or a roof with a slope per edge. Pure and renderer-free; millimetres and
 * radians, X/Y plan, Z up. The input is structural, so this module knows no saved record: an
 * adapter builds a `SlabSurfaceInput` from a floor or a roof.
 *
 * Model. Every slope-defining edge gives a plane through the edge's line at `referenceMm + offsetMm`
 * rising inward at its angle. The reference surface at a plan point is the lowest of those planes
 * (and of the flat-above plane); with no slope-defining edge it is flat at `referenceMm`. The other
 * surface is the same lower envelope with every plane moved along its normal by the thickness. A
 * lower envelope is concave, so such a slab has ridges and hips and never a valley; valleys appear
 * where several slabs are joined (`joinedValleyLines`), and in one slab at inside corners.
 *
 * Inside corners. On an outline that is not convex with two or more slope-defining edges the lowest
 * plane at a point may be another wing's, so each edge owns only the part that drains to it
 * (`slab-inside-corners.ts`). Faces, heights and lines are read from the cell a point lies in, as a
 * shape's are. Its faces keep the ids `e<edge index>` and `flat`; a face may be concave, and two
 * faces may meet in several pieces of one line.
 *
 * Conventions.
 * - Loops may have either winding. Edge `i` runs from `outer[i]` to `outer[i + 1]` in the order
 *   given; results name edges by that index whatever the winding.
 * - Overhang: the line of each slope-defining edge moves outward by its overhang (horizontally) and
 *   neighbouring lines are intersected again, so a gable end grows along the eave's overhang and two
 *   overhanging eaves meet in a corner where the hip continues. An edge that defines no slope (a
 *   gable, a shed's high edge) moves outward by its own overhang too. Two collinear neighbours with
 *   different overhangs get a step between them. On a concave loop (one slope-defining edge) a large
 *   overhang next to a reflex corner can make the outline cross itself; that is not repaired. Holes
 *   never move.
 * - The footprint includes its boundary: a point on the outline or on a hole's outline is covered.
 * - Ties: where two planes are equally low the edge with the smaller index owns the point, and the
 *   flat-above plane comes last. A plane that is nowhere strictly lowest has no face.
 * - Results are cached per input object. Treat an input as an immutable value.
 *
 * Shape. An input with `shape` has no edge planes: its reference surface is a triangulated height
 * surface (TIN) through the outline's vertices, interior points and slope lines, from a constrained
 * Delaunay triangulation (`constrained-delaunay.ts`). Each triangle is a cell of the partition;
 * coplanar neighbouring triangles form one face (ids `s0`, `s1`, … in triangle order), so `SL`
 * reads one slope per face. Heights inside a triangle are interpolated from its corners, so the
 * surface is continuous and exact at every point and vertex. The other surface is the reference
 * moved vertically by the thickness (no variable layer) or flat at the nominal other side
 * (`shape.variableLayer`). Every accessor below reads the TIN the same way it reads the envelope,
 * so readers need no branch.
 */
import type { Region } from './topology'
import { boxBuckets, boxCandidates, type BoxBuckets } from './box-buckets'
import {
  boxOf,
  clipConvex,
  EPS,
  lineInConvex,
  mergeCollinear,
  ON_SEGMENT,
  type PlanBox,
  REJECT_MM,
  ringPerimeter,
  ringPoints,
  splitConvex,
  triangulate,
} from './slab-plan-polygons'
import {
  addScaled,
  classifySegments,
  cross,
  distance,
  dot,
  lerp,
  lineIntersection,
  locatePointInPolygon,
  orientation,
  perpendicular,
  pointInPolygon,
  pointSegmentDistance,
  samePoint,
  signedArea,
  sub,
  unit,
} from './vec2'
import type { Vec3 } from './vec3'
import type { SmoothSeams } from './smooth-seams'
import type { Point2 } from './vec2'
import {
  deepenCells,
  type SlabSoffitRegionInput,
  type SoffitCell,
  soffitDepthAt,
  soffitPieces,
} from './slab-soffit'
import { tinCellAt } from './slab-cell-grid'
import {
  activeEaveCuts,
  cutFaceOf,
  type EaveCut,
  eaveCuts,
  solidPartition,
  weldMesh,
} from './slab-surface-rafter-cut'
import { weldCells } from './slab-cell-weld'
import { expandedOutline } from './slab-outline'
import {
  eavePlane,
  edgePlanes,
  faceId,
  flatPlane,
  hasSlopeAbove,
  isSlope,
  planeZ,
  type PlanePair,
} from './slab-edge-planes'
import {
  gableAtInsideCorner,
  insideCornerLineKind,
  insideCornerMessage,
  insideCornerSurface,
  LEAST_LINE_MM,
  ONE_SLOPE_MM,
  type InsideCornerProblem,
} from './slab-inside-corners'
import {
  buildShapePartition,
  planeThrough,
  shapePlane,
  shiftedPartition,
  type ShapePlan,
} from './slab-shape-partition'

export { weldCells } from './slab-cell-weld'
export { ABOVE_MARK, planeZ } from './slab-edge-planes'
export type { InsideCornerProblem } from './slab-inside-corners'
export {
  joinedFaceAt,
  joinedSurfaceAt,
  joinedValleyLines,
  type JoinedFace,
  type JoinedValleyLine,
} from './slab-joined-surfaces'
export {
  primeSlabShape,
  primeSlabShapePlan,
  slabShapePlanData,
  type SlabShapeMesh,
  type SlabShapePlanData,
} from './slab-shape-partition'

export interface SlabEdgeInput {
  /** Present and inside (0, π/2) = the edge defines a slope, rising inward at this angle. */
  slopeRadians?: number
  /** Height of the edge's line above `referenceMm`; absent = 0. */
  offsetMm?: number
  /**
   * Horizontal overhang beyond the edge; absent = 0. The edge's line moves outward and the planes
   * carry on over it: a slope edge's own plane falls to the eave, a gable's rake (or a shed's high
   * edge) lies further out. Not read on a slab with a `plane` or a `shape`.
   */
  overhangMm?: number
  /**
   * Roofs: a second slope above a break. From the height `atMm` above `referenceMm` the edge rises
   * at this angle instead, starting where its own slope reaches that height; an edge without
   * `slopeRadians` is upright up to there. Not read on a floor.
   */
  above?: { slopeRadians: number; atMm: number }
}

import type { SlabCutOperations } from './slab-cut-operations'

export type { SlabCutOperations }
/**
 * A triangulated reference surface: heights above `referenceMm` at the outline's points, at
 * interior points, and slope lines the triangulation keeps as edges. Built from a floor's saved
 * `shape` by its adapter (curved edges already tessellated, their heights interpolated).
 */
export interface SlabShapeInput {
  /** Height above `referenceMm` at each point of `outer`, in the order given; missing = 0. */
  outerOffsetsMm: readonly number[]
  /** Per hole, the height at each of its points, in the order given; missing = 0. */
  holeOffsetsMm?: readonly (readonly number[])[]
  /** Interior points with their height above `referenceMm`. */
  points?: readonly { x: number; y: number; offsetMm: number }[]
  /** Slope lines: plan segments whose ends are outline points or interior points. */
  lines?: readonly { a: Point2; b: Point2 }[]
  /**
   * The index of the variable layer among the layers this input spans (top to bottom for a
   * floor): the other surface is flat at `referenceMm` ∓ `thicknessMm` and that layer takes up
   * the heights. Absent: the other surface follows the reference surface, the thickness measured
   * vertically.
   */
  variableLayer?: number
}

export interface SlabSurfaceInput {
  cuts?: SlabCutOperations
  /** Outer loop in world XY, either winding. */
  outer: Point2[]
  /** Holes, either winding. */
  holes?: Point2[][]
  /** Per outer-loop edge `i` (from `outer[i]` to `outer[i + 1]`); missing = not slope-defining. */
  edges?: (SlabEdgeInput | undefined)[]
  /**
   * Per hole `h`, per edge `i` (from `holes[h][i]` to `holes[h][i + 1]`); missing = not
   * slope-defining. Roofs only (courtyards, RSL10).
   */
  holeEdges?: ((SlabEdgeInput | undefined)[] | undefined)[]
  /** Elevation of the reference surface at the edge lines (floor: top; roof: underside). */
  referenceMm: number
  /** Total layer thickness, measured perpendicular to each plane. */
  thicknessMm: number
  /** The side of the reference surface the layers lie on: 'below' for a floor, 'above' for a roof. */
  layers: 'below' | 'above'
  /** Flat above `referenceMm` + this value (roofs). */
  flatAboveMm?: number
  /** A triangulated reference surface instead of edge planes (shape-edited floors). */
  shape?: SlabShapeInput
  /**
   * One reference plane instead of edge planes (a floor's or roof's slope arrow, which overrides
   * slope edges): face `arrow`, the other surface parallel at the thickness.
   */
  plane?: SlabPlane
  /**
   * Soffit regions (floors only): the underside lies deeper by their depth (`slab-soffit.ts`), so
   * it becomes a surface of heights like a shape's.
   */
  soffit?: SlabSoffitInput
  /**
   * Slabs this one ends against (Extend to roof: the targets a roof's extended edges reach): its
   * solid leaves out the volume under their tops, overhangs included, so nothing of it lies inside
   * or under them (`roofSolidMesh`). Surfaces, faces and lines do not read it.
   */
  endsAgainst?: readonly SlabSurfaceInput[]
  /**
   * A dormer's roof (RSL16): it stands on the roof it ends against, whose own opening is under it, so
   * the space below it (its overhang's too) takes nothing from the other roofs of its group.
   */
  standsOnEnd?: true
  /**
   * A roof's rafter cut at its eaves: absent or 'plumb', a vertical face through the thickness;
   * 'two-cut-plumb', a vertical face `fasciaDepthMm` deep from the top, then a level soffit back to
   * the underside; 'two-cut-square', a face square to the roof, `fasciaDepthMm` long, then the
   * level soffit. Gable and rake edges keep their vertical face. Only the solid (`slabMesh`,
   * `slabVolumeBelow`) and the eave lines' `cutFace` read it: surfaces, faces and point queries
   * keep the uncut underside.
   */
  rafterCut?: SlabRafterCut
  /**
   * The fascia depth of a two-cut rafter cut, along its cut face; absent = the roof's thickness;
   * clamped to the face's full length (the plumb height, or the thickness on a square cut).
   */
  fasciaDepthMm?: number
  /**
   * A layer of a roof with a rafter cut (`slabLayerInputs`): the thickness of the roof's layers
   * above and below this slab (perpendicular to the planes), so the layer is cut by the whole
   * roof's cut. Absent = 0.
   */
  rafterCutAboveMm?: number
  rafterCutBelowMm?: number
  /**
   * The face pairs that meet at a smooth seam of a round eave (`smoothFacePairs`, RSL11): no line is
   * drawn there and the solid shades on (`SlabMesh.smooth`). Surfaces and faces do not read it.
   */
  smoothPairs?: ReadonlySet<string>
}

/** The rafter cuts of a roof's eaves (`SlabSurfaceInput.rafterCut`), as `ROOF_RAFTER_CUTS`. */
export type SlabRafterCut = 'plumb' | 'two-cut-plumb' | 'two-cut-square'

/** The soffit regions of a floor's slab, or of one of its layers (`slabLayerSoffit`). */
export interface SlabSoffitInput {
  regions: readonly SlabSoffitRegionInput[]
  /** Index, among the layers this input spans (top to bottom), of the layer the regions thicken. */
  layer: number
  /** The top is lowered too: a layer below the soffit layer follows the soffit. */
  follow?: true
}

/** 'reference' is the top of a 'below' slab and the underside of an 'above' slab. */
export type SlabSurface = 'top' | 'underside' | 'reference'

/** z = a·x + b·y + c. */
export interface SlabPlane {
  a: number
  b: number
  c: number
}

export interface SlabFace {
  /**
   * `e<edge index>`, `h<hole>.<edge index>`, `flat`, or `s<n>` for a face of a shape. The face above a
   * roof's break ends in `ABOVE_MARK`: `e3^`.
   */
  id: string
  /**
   * Index of the defining edge (in `outer` when `hole` is absent, else in `holes[hole]`), 'flat'
   * (a flat slab, or the flat-above strip), 'shape' (a face of a triangulated shape, defined by
   * its points rather than by an edge) or 'arrow' (the one plane of a floor's slope arrow).
   */
  edge: number | 'flat' | 'shape' | 'arrow'
  /** Index of the hole loop (0-based) when this face is defined by a courtyard eave. */
  hole?: number
  /** The edge's second slope, above the roof's break. The flat top has `edge: 'flat'` instead. */
  above?: true
  plane: SlabPlane
  /** Unit normal of the plane, pointing up. */
  normal: Vec3
  /** Angle from horizontal; 0 on a flat face. */
  slopeRadians: number
  /** Unit plan direction of steepest descent (towards the eave); null on a flat face. */
  downSlope: Point2 | null
  /** Unit plan direction of the level lines, along the defining edge as given; null on a flat face. */
  eaveDirection: Point2 | null
  /** The parts of the footprint where this plane is lowest: shells counterclockwise, holes clockwise. */
  regions: Region[]
  /** Shell of the largest region; the whole face on a convex footprint without holes. */
  polygon: Point2[]
  /** Plan area of all regions. */
  areaMm2: number
}

/** Whether a face lies above its roof's break: on the second slope, or the flat top. */
export const isAboveBreak = (face: Pick<SlabFace, 'edge' | 'above'>): boolean =>
  face.above === true || face.edge === 'flat'

export type SlabLineKind = 'ridge' | 'hip' | 'valley' | 'eave' | 'gable' | 'flat-edge' | 'break'

export interface SlabFaceLine {
  /**
   * Stable for a given set of slope-defining edges: `<face>|<face>` for a line between two faces,
   * `<face>@o<outer edge>` or `<face>@h<hole>.<edge>` for a boundary line (`o-` for an overhang
   * step). A second and later separate piece of the same line ends in `#1`, `#2`, …
   */
  id: string
  kind: SlabLineKind
  a: Vec3
  b: Vec3
  /** Ids of the one or two faces the line bounds. */
  faces: string[]
  /** Boundary lines on the outer loop: the index of the outer edge. */
  edge?: number
  /**
   * Eaves: the face the rafter cut leaves at the eave (`SlabSurfaceInput.rafterCut`), the face a
   * fascia sits on, as its top and bottom lines, both running like `a → b`. The top lies on the top
   * surface over `a` and `b`. The bottom: on a plumb cut the underside under them; on Two cut -
   * plumb `fasciaDepthMm` under the top (the soffit's outer edge); on Two cut - square
   * `fasciaDepthMm` from the top square to the roof, so it lies inward of `a` and `b`.
   */
  cutFace?: { top: SlabSegment3; bottom: SlabSegment3 }
}

export interface SlabRange {
  minMm: number
  maxMm: number
}

export interface SlabProfilePoint {
  /** Distance from `a` along `a → b`. */
  stationMm: number
  elevationMm: number
}

export interface SlabSegment3 {
  a: Vec3
  b: Vec3
}

export interface SlabContourSegment extends SlabSegment3 {
  /** Id of the face the segment lies on. */
  face: string
}

/** Positions are x, y, z triples; indices are triangles, counterclockwise seen from outside. */
export interface SlabMesh {
  positions: number[]
  indices: number[]
  /** The smooth seams of a roof's round eaves (`roofSolidMesh`): drawn with no edge, shaded on. */
  smooth?: SmoothSeams
}

/** Two planes closer in gradient than this never cross inside a building. */
export const FLAT_GRADIENT = 1e-12
export const HEIGHT_EPS = 1e-9

export interface PlaneDef extends SlabPlane {
  edge: number | 'flat' | 'shape' | 'arrow'
  /** The face id when it is not derived from `edge` (a shape's `s<n>`, or a hole's `h<hole>.<edge>`). */
  id?: string
  /** Index of the hole loop (0-based) when this plane comes from an inner loop's edge. */
  hole?: number
  /** The edge's slope above a break (`SlabEdgeInput.above`). */
  above?: true
  slopeRadians: number
  downSlope: Point2 | null
  eaveDirection: Point2 | null
}

export interface BoundarySegment {
  a: Point2
  b: Point2
  /** 'outer' or the hole's index. */
  loop: 'outer' | number
  /** Index of the edge in the loop as given; -1 for an overhang step. */
  edge: number
}

export interface Cell {
  plane: number
  ring: number[]
}

/** Convex cells, counterclockwise, sharing welded vertices with no vertex inside another's edge. */
export interface Partition {
  planes: PlaneDef[]
  points: Point2[]
  cells: Cell[]
  /**
   * A triangulated surface: the elevation of every point, read inside a cell by interpolation
   * (the cells are triangles) instead of from the lower envelope of `planes`.
   */
  heights?: number[]
  /** Triangulated: the slope lines' pieces, as `u · points + v` with u < v (`ShapePlan`). */
  creases?: Set<number>
  /** Triangulated from a shape: its plan part (points and triangles shared, `ShapePlan`). */
  plan?: ShapePlan
}

export type Side = 'reference' | 'other'

export interface Prepared {
  usable: boolean
  layers: 'below' | 'above'
  /** Outer loop including overhang, counterclockwise. */
  footprint: Point2[]
  /** Clockwise. */
  holes: Point2[][]
  /** Every boundary edge with the slab on its left. */
  boundary: BoundarySegment[]
  planes: Record<Side, PlaneDef[]>
  pieces?: Point2[][]
  partitions: Partial<Record<Side, Partition>>
  faces: Partial<Record<Side, SlabFace[]>>
  /** Why the shape could not be triangulated. */
  shapeProblem?: string
  /** Whether the surface is read by cell for its inside corners (`slab-inside-corners.ts`). */
  insideCorners?: true
  /**
   * Why an outline with inside corners and several sloped edges makes no roof. Still `usable` when
   * only an edge is 'covered' (a layer of a roof may lose a short edge).
   */
  insideCornerProblem?: InsideCornerProblem
  /** Plan boxes and the boundary lookup, built on first use (`planIndex`). */
  index?: PlanIndex
  /** `slabVolumeBelow` results by side and floor, the last few (`slabVolumeBelow`). */
  volumes?: Map<string, SlabMesh>
  /** Per sloped outer edge, its eave's rafter cut (`eaveCuts`), built on first use. */
  eaves?: Map<number, EaveCut>
  /** The partitions the solid reads where a rafter cut changes a side (`solidPartition`). */
  cutPartitions?: Partial<Record<Side, Partition>>
}

/** Derived plan data of a prepared slab, reused by every query. */
interface PlanIndex {
  /** The footprint's box (overhang included); holes lie inside it. */
  box: PlanBox
  /** Per hole, its box. */
  holeBoxes: PlanBox[]
  /** Per boundary segment, its unit direction (`unit`, null when it has no length). */
  alongs: (Point2 | null)[]
  /** Boundary segments by box grown by `ON_SEGMENT` (`boundaryIndex`); null for few segments. */
  buckets: BoxBuckets | null
}

function envelopeZ(planes: PlaneDef[], p: Point2): number {
  let z = Infinity
  for (const plane of planes) z = Math.min(z, planeZ(plane, p))
  return z
}

/** The loop in the wanted winding and, per edge of the result, the edge's index in the loop given. */
function orientLoop(
  points: readonly Point2[],
  counterclockwise: boolean,
): { loop: Point2[]; source: number[]; reversed: boolean } {
  const n = points.length
  if (signedArea(points) >= 0 === counterclockwise)
    return { loop: [...points], source: points.map((_, index) => index), reversed: false }
  return {
    loop: points.map((_, index) => points[n - 1 - index]),
    source: points.map((_, index) => (2 * n - 2 - index) % n),
    reversed: true,
  }
}

/**
 * Whether a simple loop is convex, in either winding. Collinear vertices are allowed; fewer than
 * three points or no area is not convex.
 */
export function isConvexLoop(points: readonly Point2[], toleranceMm = EPS): boolean {
  const n = points.length
  if (n < 3 || Math.abs(signedArea(points)) <= toleranceMm) return false
  let sign = 0
  for (let index = 0; index < n; index += 1) {
    const side = orientation(
      points[index],
      points[(index + 1) % n],
      points[(index + 2) % n],
      toleranceMm,
    )
    if (side === 0) continue
    if (sign === 0) sign = side
    else if (side !== sign) return false
  }
  return sign !== 0
}

const finitePoints = (points: readonly Point2[]): boolean =>
  points.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y))

/**
 * Why an outline with inside corners or sloped/overhanging courtyard holes has no surface, with
 * the edge at fault; null when it has one, and for every other input.
 */
export function slabInsideCornerProblem(input: SlabSurfaceInput): InsideCornerProblem | null {
  const edges = input.edges ?? []
  const slopes = (edge: number) => isSlope(edges[edge]?.slopeRadians)
  const outerSlopes = input.outer.filter((_, edge) => slopes(edge)).length
  const hasSlopedHole = (input.holeEdges ?? []).some((loop) =>
    (loop ?? []).some((edge) => isSlope(edge?.slopeRadians)),
  )
  const hasHoleOverhang = (input.holeEdges ?? []).some((loop) =>
    (loop ?? []).some((edge) => (edge?.overhangMm ?? 0) > 0),
  )
  const hasAbove = hasSlopeAbove(input)
  if (input.shape || input.plane) return null
  if (outerSlopes < 2 && !hasSlopedHole && !hasHoleOverhang && !hasAbove) return null
  if (!isConvexLoop(input.outer) && (outerSlopes >= 2 || hasSlopedHole)) {
    const gable = gableAtInsideCorner(input.outer, slopes)
    if (gable >= 0) return { reason: 'gable', edge: gable }
  }
  return prepare(input).insideCornerProblem ?? null
}

/**
 * Why the input cannot be built, or null. With two or more slope-defining edges a floor needs a
 * convex outline without holes (ICR10); a roof is refused where its slopes make none.
 */
export function slabSurfaceProblem(input: SlabSurfaceInput): string | null {
  const outline = 'The outline needs at least three corners that enclose an area.'
  if (
    input.outer.length < 3 ||
    !finitePoints(input.outer) ||
    Math.abs(signedArea(input.outer)) <= EPS
  )
    return outline
  for (const hole of input.holes ?? [])
    if (hole.length < 3 || !finitePoints(hole) || Math.abs(signedArea(hole)) <= EPS)
      return 'A hole needs at least three corners that enclose an area.'
  if (!Number.isFinite(input.referenceMm)) return 'The reference elevation is not a number.'
  if (!Number.isFinite(input.thicknessMm) || input.thicknessMm < 0)
    return 'The thickness cannot be negative.'
  let slopes = 0,
    holeSlopes = 0,
    holeOverhangs = 0
  const checkEdge = (edge: SlabEdgeInput | undefined, onHole: boolean): string | null => {
    if (!edge) return null
    if (edge.slopeRadians !== undefined) {
      if (!isSlope(edge.slopeRadians)) return 'A slope must be more than 0° and less than 90°.'
      if (onHole) holeSlopes += 1
      else slopes += 1
    }
    if (edge.offsetMm !== undefined && !Number.isFinite(edge.offsetMm))
      return 'An edge offset is not a number.'
    if (edge.above && !isSlope(edge.above.slopeRadians))
      return 'A slope must be more than 0° and less than 90°.'
    if (edge.overhangMm !== undefined) {
      if (!(edge.overhangMm >= 0 && Number.isFinite(edge.overhangMm)))
        return 'An overhang cannot be negative.'
      if (onHole && edge.overhangMm > 0) holeOverhangs += 1
    }
    return null
  }
  for (const edge of (input.edges ?? []).slice(0, input.outer.length)) {
    const err = checkEdge(edge, false)
    if (err) return err
  }
  const holes = input.holes ?? []
  for (let h = 0; h < holes.length; h += 1) {
    for (const edge of (input.holeEdges?.[h] ?? []).slice(0, holes[h].length)) {
      const err = checkEdge(edge, true)
      if (err) return err
    }
  }
  if (
    input.flatAboveMm !== undefined &&
    !(input.flatAboveMm > 0 && Number.isFinite(input.flatAboveMm))
  )
    return 'Flat above must be more than 0.'
  if (input.shape) {
    if (slopes + holeSlopes > 0) return 'A floor with a shape has no sloped edge.'
    const shape = input.shape
    const heights = [
      ...shape.outerOffsetsMm,
      ...(shape.holeOffsetsMm ?? []).flat(),
      ...(shape.points ?? []).map((point) => point.offsetMm),
    ]
    if (heights.some((value) => !Number.isFinite(value))) return 'A shape height is not a number.'
    if ((shape.points ?? []).some((point) => !finitePoints([point])))
      return 'A shape point is not a number.'
    return prepare(input).shapeProblem ?? null
  }
  if (input.layers === 'below') {
    if (holeSlopes > 0 || (slopes >= 2 && (holes.length > 0 || !isConvexLoop(input.outer))))
      return 'Several sloped edges need a convex outline without holes.'
    return null
  }
  const plain = !holes.length && isConvexLoop(input.outer)
  if ((slopes < 2 || plain) && holeSlopes === 0 && holeOverhangs === 0 && !hasSlopeAbove(input))
    return null
  const problem = slabInsideCornerProblem(input)
  return problem && insideCornerMessage(problem.reason, problem.edge + 1, problem.hole)
}

const cache = new WeakMap<SlabSurfaceInput, Prepared>()

export function prepare(input: SlabSurfaceInput): Prepared {
  const cached = cache.get(input)
  if (cached) return cached
  const usable =
    input.outer.length >= 3 &&
    finitePoints(input.outer) &&
    Math.abs(signedArea(input.outer)) > EPS &&
    Number.isFinite(input.referenceMm)
  const prepared: Prepared = {
    usable,
    layers: input.layers,
    footprint: [],
    holes: [],
    boundary: [],
    planes: { reference: [], other: [] },
    partitions: {},
    faces: {},
  }
  cache.set(input, prepared)
  if (!usable) return prepared

  const { loop, source, reversed } = orientLoop(input.outer, true)
  const n = loop.length
  const side = input.layers === 'above' ? 1 : -1
  const thickness =
    Number.isFinite(input.thicknessMm) && input.thicknessMm > 0 ? input.thicknessMm : 0
  const directions: (Point2 | null)[] = [],
    overhangs: number[] = []
  const slopes: PlanePair[] = [],
    /** The slopes above a break, after all others so the planes below keep their order. */
    aboveSlopes: PlanePair[] = []
  for (let j = 0; j < n; j += 1) {
    const direction = unit(sub(loop[(j + 1) % n], loop[j]), EPS)
    directions.push(direction)
    overhangs.push(0)
    const edge = input.edges?.[source[j]]
    if (!direction || !edge || input.plane) continue
    const overhang = edge.overhangMm
    if (overhang !== undefined && Number.isFinite(overhang) && overhang > 0 && !input.shape)
      overhangs[j] = overhang
    const { below, above } = edgePlanes(input, edge, loop[j], direction, side * thickness, {
      edge: source[j],
      eaveDirection: reversed ? { x: -direction.x + 0, y: -direction.y + 0 } : direction,
    })
    if (below) slopes.push(below)
    if (above) aboveSlopes.push(above)
  }
  slopes.sort((p, q) => (p.reference.edge as number) - (q.reference.edge as number))

  // The outline with overhang (`expandedOutline`).
  const expanded: Point2[] = [],
    expandedSource: number[] = []
  if (overhangs.every((value) => value === 0)) {
    expanded.push(...loop)
    expandedSource.push(...source)
  } else
    for (const { point, edge } of expandedOutline(loop, directions, overhangs)) {
      expanded.push(point)
      expandedSource.push(edge < 0 ? -1 : source[edge])
    }
  prepared.footprint = expanded
  expanded.forEach((a, index) => {
    prepared.boundary.push({
      a,
      b: expanded[(index + 1) % expanded.length],
      loop: 'outer',
      edge: expandedSource[index],
    })
  })
  const orientedHoles: { loop: Point2[]; reversed: boolean; index: number }[] = []
  const holeSlopes: PlanePair[] = []
  let holeOverhangProblem: InsideCornerProblem | undefined
  ;(input.holes ?? []).forEach((hole, holeIndex) => {
    if (hole.length < 3 || !finitePoints(hole) || Math.abs(signedArea(hole)) <= EPS) return
    const oriented = orientLoop(hole, false)
    const hn = oriented.loop.length
    const holeDirections: (Point2 | null)[] = [],
      holeOverhangs: number[] = []
    const holeEdgeList = input.layers !== 'below' ? input.holeEdges?.[holeIndex] : undefined
    for (let j = 0; j < hn; j += 1) {
      const direction = unit(sub(oriented.loop[(j + 1) % hn], oriented.loop[j]), EPS)
      holeDirections.push(direction)
      holeOverhangs.push(0)
      const edge = holeEdgeList?.[oriented.source[j]]
      if (!direction || !edge || input.plane) continue
      const overhang = edge.overhangMm
      if (overhang !== undefined && Number.isFinite(overhang) && overhang > 0 && !input.shape)
        holeOverhangs[j] = overhang
      // On a CW hole loop, `perpendicular(direction)` points left = into the roof.
      const { below, above } = edgePlanes(
        input,
        edge,
        oriented.loop[j],
        direction,
        side * thickness,
        {
          edge: oriented.source[j],
          hole: holeIndex,
          eaveDirection: oriented.reversed
            ? { x: -direction.x + 0, y: -direction.y + 0 }
            : direction,
        },
      )
      if (below) holeSlopes.push(below)
      if (above) aboveSlopes.push(above)
    }
    const expandedHole: Point2[] = [],
      expandedHoleSource: number[] = []
    if (holeOverhangs.every((value) => value === 0)) {
      expandedHole.push(...oriented.loop)
      expandedHoleSource.push(...oriented.source)
    } else {
      for (const { point, edge } of expandedOutline(oriented.loop, holeDirections, holeOverhangs)) {
        expandedHole.push(point)
        expandedHoleSource.push(edge < 0 ? -1 : oriented.source[edge])
      }
      if (!holeOverhangProblem) {
        if (expandedHole.length < 3 || signedArea(expandedHole) >= -EPS) {
          const first = holeOverhangs.findIndex((value) => value > 0)
          holeOverhangProblem = {
            reason: 'vanishes',
            edge: first >= 0 ? oriented.source[first] : 0,
            hole: holeIndex,
          }
        } else {
          for (let i = 0; i < expandedHole.length && !holeOverhangProblem; i += 1)
            for (let j = i + 2; j < expandedHole.length && !holeOverhangProblem; j += 1) {
              if (i === 0 && j === expandedHole.length - 1) continue
              const a = expandedHole[i],
                b = expandedHole[(i + 1) % expandedHole.length],
                c = expandedHole[j],
                d = expandedHole[(j + 1) % expandedHole.length]
              if (classifySegments(a, b, c, d, EPS).kind !== 'disjoint') {
                const edge = Math.max(expandedHoleSource[i], expandedHoleSource[j])
                holeOverhangProblem = {
                  reason: 'crosses',
                  edge: edge >= 0 ? edge : 0,
                  hole: holeIndex,
                }
              }
            }
        }
      }
    }
    prepared.holes.push(expandedHole)
    orientedHoles.push({ loop: expandedHole, reversed: oriented.reversed, index: holeIndex })
    expandedHole.forEach((a, index) => {
      prepared.boundary.push({
        a,
        b: expandedHole[(index + 1) % expandedHole.length],
        loop: holeIndex,
        edge: expandedHoleSource[index],
      })
    })
  })
  holeSlopes.sort(
    (p, q) =>
      (p.reference.hole as number) - (q.reference.hole as number) ||
      (p.reference.edge as number) - (q.reference.edge as number),
  )
  aboveSlopes.sort(
    (p, q) =>
      (p.reference.hole ?? -1) - (q.reference.hole ?? -1) ||
      (p.reference.edge as number) - (q.reference.edge as number),
  )
  const allSlopes = [...slopes, ...holeSlopes, ...aboveSlopes]
  const flat = (c: number): PlaneDef => ({
    a: 0,
    b: 0,
    c,
    edge: 'flat',
    slopeRadians: 0,
    downSlope: null,
    eaveDirection: null,
  })
  prepared.planes.reference = allSlopes.map((slope) => slope.reference)
  prepared.planes.other = allSlopes.map((slope) => slope.other)
  if (input.plane && allSlopes.length === 0) {
    // A slope arrow: one plane over the whole outline; validation keeps it free of slope edges.
    const reference: PlaneDef = { ...shapePlane(input.plane, 'arrow'), edge: 'arrow' }
    prepared.planes.reference = [reference]
    prepared.planes.other = [
      { ...reference, c: reference.c + (side * thickness) / Math.cos(reference.slopeRadians) },
    ]
  }
  const flatAbove =
    input.flatAboveMm !== undefined && Number.isFinite(input.flatAboveMm) && input.flatAboveMm > 0
      ? input.flatAboveMm
      : null
  const flatMm =
    input.plane && allSlopes.length === 0
      ? null
      : allSlopes.length === 0
        ? input.referenceMm
        : flatAbove !== null
          ? input.referenceMm + flatAbove
          : null
  if (flatMm !== null) {
    prepared.planes.reference.push(flat(flatMm))
    prepared.planes.other.push(flat(flatMm + side * thickness))
  }
  if (holeOverhangProblem) {
    prepared.usable = false
    prepared.insideCornerProblem = holeOverhangProblem
    return prepared
  }
  if (input.shape) {
    // A shape replaces the edge planes; validation keeps a shaped slab free of slope edges.
    const tin = buildShapePartition(prepared, input, { loop, reversed }, orientedHoles)
    if (!tin) {
      prepared.usable = false
      return prepared
    }
    prepared.planes.reference = tin.planes
    prepared.partitions.reference = tin
    if (input.shape.variableLayer !== undefined)
      prepared.planes.other = [flat(input.referenceMm + side * thickness)]
    else {
      const other = shiftedPartition(tin, side * thickness)
      prepared.planes.other = other.planes
      prepared.partitions.other = other
    }
  }
  if (
    !input.shape &&
    !input.plane &&
    ((allSlopes.length >= 2 && !isConvexLoop(loop)) ||
      holeSlopes.length > 0 ||
      aboveSlopes.length > 0)
  ) {
    // Inside corners or courtyard holes: the lowest plane at a point may be another wing's, so the
    // surface is read from the cell the point lies in. So it is with a second slope: one steeper
    // than the first lies above its plane (RSS6).
    prepared.insideCorners = true
    const { reference, other } = prepared.planes
    const shiftMm = other[0].c - reference[0].c,
      parallel = other.every(
        (plane, i) => Math.abs(plane.c - reference[i].c - shiftMm) <= HEIGHT_EPS,
      )
    const own = insideCornerSurface(prepared, reference),
      moved =
        'reason' in own
          ? own
          : parallel
            ? { partition: shiftedPartition(own.partition, shiftMm) }
            : insideCornerSurface(prepared, other)
    if ('reason' in own || 'reason' in moved) {
      prepared.usable = false
      prepared.insideCornerProblem = ('reason' in own ? own : moved) as InsideCornerProblem
      return prepared
    }
    if (own.coveredEdge !== undefined)
      prepared.insideCornerProblem = {
        reason: 'covered',
        edge: own.coveredEdge,
        ...(own.coveredHole !== undefined ? { hole: own.coveredHole } : {}),
      }
    prepared.partitions = { reference: own.partition, other: moved.partition }
  }
  if (input.soffit?.regions.length && input.layers === 'below') {
    // Soffit regions: the underside (and, for a layer below the soffit layer, the top) is lowered
    // by their depth, the deepest winning; the result is a surface of heights.
    const pieces = soffitPieces(input.soffit.regions)
    if (pieces.length)
      for (const side of (input.soffit.follow ? ['other', 'reference'] : ['other']) as Side[]) {
        const base = prepared.partitions[side] ?? buildPartition(prepared, prepared.planes[side])
        const lowered = loweredPartition(prepared, base, pieces, side === 'other' ? 'b' : 'f')
        prepared.partitions[side] = lowered
        prepared.planes[side] = lowered.planes
      }
  }
  return prepared
}

export function sideOf(prepared: Prepared, surface: SlabSurface): Side {
  if (surface === 'reference') return 'reference'
  return (surface === 'top') === (prepared.layers === 'below') ? 'reference' : 'other'
}

/** Fewer boundary segments than this are scanned; more are looked up in buckets. */
const BOUNDARY_BUCKETS_MIN = 16

/** The prepared slab's plan index (`PlanIndex`), built once; the prepared slab never changes. */
function planIndex(prepared: Prepared): PlanIndex {
  if (prepared.index) return prepared.index
  const boundary = prepared.boundary
  let buckets: BoxBuckets | null = null
  if (boundary.length >= BOUNDARY_BUCKETS_MIN) {
    const reach = ON_SEGMENT + REJECT_MM,
      boxes = new Float64Array(4 * boundary.length)
    boundary.forEach(({ a, b }, index) => {
      boxes[4 * index] = Math.min(a.x, b.x) - reach
      boxes[4 * index + 1] = Math.min(a.y, b.y) - reach
      boxes[4 * index + 2] = Math.max(a.x, b.x) + reach
      boxes[4 * index + 3] = Math.max(a.y, b.y) + reach
    })
    buckets = boxBuckets(boxes)
  }
  prepared.index = {
    box: boxOf(prepared.footprint),
    holeBoxes: prepared.holes.map(boxOf),
    alongs: boundary.map((segment) => unit(sub(segment.b, segment.a))),
    buckets,
  }
  return prepared.index
}

/** Whether `p` lies more than `REJECT_MM` outside `box`. */
const outsideBox = (box: PlanBox, p: Point2): boolean =>
  p.x < box[0] - REJECT_MM ||
  p.y < box[1] - REJECT_MM ||
  p.x > box[2] + REJECT_MM ||
  p.y > box[3] + REJECT_MM

export function covers(prepared: Prepared, p: Point2): boolean {
  if (!prepared.usable) return false
  // A point clear of the footprint's box (or of a hole's) is outside it: the exact test says so too.
  const index = planIndex(prepared)
  if (outsideBox(index.box, p) || locatePointInPolygon(p, prepared.footprint) === 'outside')
    return false
  return prepared.holes.every(
    (hole, i) => outsideBox(index.holeBoxes[i], p) || locatePointInPolygon(p, hole) !== 'inside',
  )
}

/** The elevation of a partition's surface at `p` (envelope, or interpolated in its triangle). */
function partitionZ(partition: Partition, p: Point2): number {
  if (!partition.heights) return envelopeZ(partition.planes, p)
  const hit = tinCellAt(partition, p)
  if (!hit) return envelopeZ(partition.planes, p)
  const [i, j, k] = hit.cell.ring,
    h = partition.heights
  return hit.weights[0] * h[i] + hit.weights[1] * h[j] + hit.weights[2] * h[k]
}

/** The elevation of point `id` of a partition. */
const pointZ = (partition: Partition, id: number): number =>
  partition.heights ? partition.heights[id] : envelopeZ(partition.planes, partition.points[id])

/** Whether a side is a triangulated surface (read by cell, not by envelope). */
const triangulated = (prepared: Prepared, side: Side): boolean =>
  prepared.partitions[side]?.heights !== undefined

/** The elevation of a side at `p`: the envelope of its planes, or its triangulated surface. */
function sideZ(prepared: Prepared, side: Side, p: Point2): number {
  return triangulated(prepared, side)
    ? partitionZ(prepared.partitions[side] as Partition, p)
    : envelopeZ(prepared.planes[side], p)
}

// ---------------------------------------------------------------------------------------------
// Convex pieces, splitting and the conforming partition
// ---------------------------------------------------------------------------------------------

function convexPieces(prepared: Prepared): Point2[][] {
  if (!prepared.pieces)
    prepared.pieces =
      prepared.holes.length === 0 && isConvexLoop(prepared.footprint)
        ? [prepared.footprint]
        : triangulate(prepared.footprint, prepared.holes)
  return prepared.pieces
}

/** The lower envelope of the planes over the footprint as conforming convex cells. */
function buildPartition(prepared: Prepared, planes: PlaneDef[]): Partition {
  let cells = convexPieces(prepared).map((polygon) => ({ plane: 0, polygon }))
  for (let j = 1; j < planes.length; j += 1) {
    const next: typeof cells = []
    for (const cell of cells) {
      const current = planes[cell.plane],
        a = planes[j].a - current.a,
        b = planes[j].b - current.b,
        c = planes[j].c - current.c,
        gradient = Math.hypot(a, b)
      if (gradient < FLAT_GRADIENT) {
        next.push(c < -HEIGHT_EPS ? { plane: j, polygon: cell.polygon } : cell)
        continue
      }
      const [lower, rest] = splitConvex(cell.polygon, (p) => (a * p.x + b * p.y + c) / gradient)
      if (lower.length >= 3) next.push({ plane: j, polygon: lower })
      if (rest.length >= 3) next.push({ plane: cell.plane, polygon: rest })
    }
    cells = next
  }
  return weldCells(prepared, cells, planes)
}

/** z = a·x + b·y + c of a cell of a partition: its triangle's own plane on a triangulated one. */
function cellPlane(partition: Partition, cell: Cell): SlabPlane {
  const own = partition.planes[cell.plane]
  if (!partition.heights || cell.ring.length !== 3) return own
  const [i, j, k] = cell.ring,
    h = partition.heights
  const [p, q, r] = [partition.points[i], partition.points[j], partition.points[k]]
  return planeThrough(p, q, r, h[i], h[j], h[k]) ?? own
}

/**
 * `base` lowered by the soffit pieces (the deepest wins, `deepenCells`) as a triangulated
 * partition: one plane per distinct lowered plane (ids `<prefix><n>`), triangles fanned from each
 * conforming cell, the height of every point read on its cell's plane.
 */
function loweredPartition(
  prepared: Prepared,
  base: Partition,
  pieces: ReturnType<typeof soffitPieces>,
  prefix: string,
): Partition {
  const cells: SoffitCell<SlabPlane>[] = base.cells.map((cell) => ({
    polygon: ringPoints(base.points, cell.ring),
    depth: { a: 0, b: 0, c: 0 },
    data: cellPlane(base, cell),
  }))
  const planes: PlaneDef[] = [],
    planeIndex = new Map<string, number>()
  const indexOf = (plane: SlabPlane): number => {
    const key = [plane.a, plane.b, plane.c].map((value) => Math.round(value * 1e9) / 1e9).join(',')
    let index = planeIndex.get(key)
    if (index === undefined) {
      index = planes.length
      planes.push(shapePlane(plane, `${prefix}${index}`))
      planeIndex.set(key, index)
    }
    return index
  }
  const deepened = deepenCells(cells, pieces).map((cell) => ({
    polygon: cell.polygon,
    plane: indexOf({
      a: cell.data.a - cell.depth.a,
      b: cell.data.b - cell.depth.b,
      c: cell.data.c - cell.depth.c,
    }),
  }))
  return fannedPartition(weldCells(prepared, deepened, planes), planes)
}

/**
 * A welded partition as a triangulated one: every cell fanned into triangles on its own plane
 * (from the centre where a vertex lies inside a straight side), the height of every point read on
 * the plane of the first cell that has it. For surfaces that are continuous but no lower envelope.
 */
export function fannedPartition(welded: Partition, planes: PlaneDef[]): Partition {
  const points = [...welded.points],
    heights: number[] = [],
    triangles: Cell[] = []
  for (const cell of welded.cells) {
    const plane = planes[cell.plane],
      ring = cell.ring,
      n = ring.length,
      polygon = ringPoints(points, ring)
    for (const id of ring) heights[id] ??= planeZ(plane, points[id])
    const strict = polygon.every(
      (p, index) => orientation(polygon[(index - 1 + n) % n], p, polygon[(index + 1) % n], EPS) > 0,
    )
    if (strict) {
      for (let index = 1; index + 1 < n; index += 1)
        triangles.push({ plane: cell.plane, ring: [ring[0], ring[index], ring[index + 1]] })
      continue
    }
    // A vertex inside a straight side would give a fan triangle without area: fan from the centre.
    const centre = {
      x: polygon.reduce((sum, p) => sum + p.x, 0) / n,
      y: polygon.reduce((sum, p) => sum + p.y, 0) / n,
    }
    const hub = points.push(centre) - 1
    heights[hub] = planeZ(plane, centre)
    for (let index = 0; index < n; index += 1)
      triangles.push({ plane: cell.plane, ring: [hub, ring[index], ring[(index + 1) % n]] })
  }
  return { planes, points, cells: triangles, heights, creases: new Set() }
}

export function partitionOf(prepared: Prepared, side: Side): Partition {
  let partition = prepared.partitions[side]
  if (!partition) {
    partition = buildPartition(prepared, prepared.planes[side])
    prepared.partitions[side] = partition
  }
  return partition
}

interface PartitionEdge {
  u: number
  v: number
  /** The plane of the cell left of `u → v`, and of the cell on the other side when there is one. */
  planes: number[]
}

/** Edges between cells of different planes, and boundary edges with the slab on their left. */
function partitionEdges(partition: Partition): {
  creases: PartitionEdge[]
  boundary: PartitionEdge[]
} {
  const open = new Map<string, PartitionEdge>(),
    creases: PartitionEdge[] = []
  for (const cell of partition.cells)
    for (let index = 0; index < cell.ring.length; index += 1) {
      const u = cell.ring[index],
        v = cell.ring[(index + 1) % cell.ring.length],
        key = u < v ? `${u}:${v}` : `${v}:${u}`,
        twin = open.get(key)
      if (!twin) {
        open.set(key, { u, v, planes: [cell.plane] })
        continue
      }
      open.delete(key)
      if (twin.planes[0] !== cell.plane)
        creases.push({ u: twin.u, v: twin.v, planes: [twin.planes[0], cell.plane] })
    }
  return { creases, boundary: [...open.values()] }
}

function boundaryIndex(prepared: Prepared, p: Point2, q: Point2): number {
  const middle = { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 },
    direction = unit(sub(q, p))
  if (!direction) return -1
  const { alongs, buckets } = planIndex(prepared)
  const test = (index: number): boolean => {
    const segment = prepared.boundary[index],
      along = alongs[index]
    if (!along || Math.abs(cross(direction, along)) > 1e-6) return false
    return pointSegmentDistance(middle, segment.a, segment.b) <= ON_SEGMENT
  }
  // The first match in boundary order: the buckets list every segment whose grown box holds the
  // middle (none further can match) in that order.
  if (buckets) {
    for (const index of boxCandidates(buckets, middle.x, middle.y)) if (test(index)) return index
    return -1
  }
  for (let index = 0; index < prepared.boundary.length; index += 1) if (test(index)) return index
  return -1
}

// ---------------------------------------------------------------------------------------------
// Point queries
// ---------------------------------------------------------------------------------------------

const soffitPieceCache = new WeakMap<SlabSoffitInput, ReturnType<typeof soffitPieces>>()

/**
 * How far the soffit regions lower the underside at a plan point: the deepest region there, 0
 * outside every region or without soffit regions. Not clipped to the footprint.
 */
export function slabSoffitDepthAt(input: SlabSurfaceInput, p: Point2): number {
  const soffit = input.soffit
  if (!soffit?.regions.length) return 0
  let pieces = soffitPieceCache.get(soffit)
  if (!pieces) soffitPieceCache.set(soffit, (pieces = soffitPieces(soffit.regions)))
  return soffitDepthAt(pieces, p)
}

/** Whether the plan point lies in the footprint (overhang included, boundary included). */
export function slabCovers(input: SlabSurfaceInput, p: Point2): boolean {
  return covers(prepare(input), p)
}

/** The plan the slab covers, overhangs included and cuts left out; null when it has none. */
export function slabFootprint(input: SlabSurfaceInput): Region | null {
  const { usable, footprint, holes } = prepare(input)
  if (!usable) return null
  const areaMm2 = [footprint, ...holes].reduce((sum, ring) => sum + signedArea(ring), 0)
  return { shell: footprint, holes, areaMm2 }
}

/** Elevation of a surface at a plan point; null outside the footprint. */
export function slabSurfaceAt(
  input: SlabSurfaceInput,
  surface: SlabSurface,
  p: Point2,
): number | null {
  const prepared = prepare(input)
  if (!covers(prepared, p)) return null
  const z = sideZ(prepared, sideOf(prepared, surface), p)
  return input.cuts?.removes(p, z) ? null : z
}

export const slabReferenceAt = (input: SlabSurfaceInput, p: Point2): number | null =>
  slabSurfaceAt(input, 'reference', p)
export const slabTopAt = (input: SlabSurfaceInput, p: Point2): number | null =>
  slabSurfaceAt(input, 'top', p)
export const slabUndersideAt = (input: SlabSurfaceInput, p: Point2): number | null =>
  slabSurfaceAt(input, 'underside', p)

// ---------------------------------------------------------------------------------------------
// Faces
// ---------------------------------------------------------------------------------------------

function dropCollinear(points: Point2[]): Point2[] {
  const result = [...points]
  for (let index = 0; result.length > 3 && index < result.length; ) {
    const n = result.length
    if (
      orientation(result[(index - 1 + n) % n], result[(index + 1) % n], result[index], EPS) === 0
    ) {
      result.splice(index, 1)
      index = Math.max(0, index - 1)
    } else index += 1
  }
  return result
}

/** The outline of a set of cells: shells counterclockwise with their holes clockwise. */
function traceRegions(points: Point2[], rings: number[][]): Region[] {
  if (rings.length === 1 && rings[0].length === 3) {
    // One triangle (most faces of a TIN): its own outline, as the trace below finds it.
    const shell = ringPoints(points, rings[0])
    const areaMm2 = signedArea(shell)
    return areaMm2 > 0 ? [{ shell, holes: [], areaMm2 }] : []
  }
  const directed = new Map<string, [number, number]>()
  for (const ring of rings)
    for (let index = 0; index < ring.length; index += 1) {
      const u = ring[index],
        v = ring[(index + 1) % ring.length]
      if (!directed.delete(`${v}:${u}`)) directed.set(`${u}:${v}`, [u, v])
    }
  const leaving = new Map<number, number[]>()
  for (const [u, v] of directed.values()) {
    const list = leaving.get(u)
    if (list) list.push(v)
    else leaving.set(u, [v])
  }
  const shells: Point2[][] = [],
    holes: Point2[][] = []
  for (const [start, ends] of leaving)
    while (ends.length) {
      const loop = [start]
      let current = ends.pop() as number
      while (current !== start) {
        loop.push(current)
        const next = leaving.get(current)?.pop()
        if (next === undefined) break
        current = next
      }
      const outline = dropCollinear(ringPoints(points, loop))
      if (outline.length < 3) continue
      if (signedArea(outline) > 0) shells.push(outline)
      else holes.push(outline)
    }
  const regions: Region[] = shells.map((shell) => ({
    shell,
    holes: [],
    areaMm2: signedArea(shell),
  }))
  for (const hole of holes) {
    const probe = { x: (hole[0].x + hole[1].x) / 2, y: (hole[0].y + hole[1].y) / 2 }
    const owner =
      regions.find((region) => locatePointInPolygon(probe, region.shell, EPS) === 'inside') ??
      regions.find((region) => pointInPolygon(hole[0], region.shell))
    if (!owner) continue
    owner.holes.push(hole)
    owner.areaMm2 += signedArea(hole)
  }
  return regions.sort((p, q) => q.areaMm2 - p.areaMm2)
}

function facesOf(prepared: Prepared, side: Side): SlabFace[] {
  const cached = prepared.faces[side]
  if (cached) return cached
  const planes = prepared.planes[side],
    faces: SlabFace[] = []
  const make = (plane: PlaneDef, regions: Region[]): void => {
    if (!regions.length) return
    const scale = Math.hypot(plane.a, plane.b, 1)
    faces.push({
      id: faceId(plane),
      edge: plane.edge,
      ...(plane.hole !== undefined ? { hole: plane.hole } : {}),
      ...(plane.above ? { above: plane.above } : {}),
      plane: { a: plane.a, b: plane.b, c: plane.c },
      normal: [-plane.a / scale + 0, -plane.b / scale + 0, 1 / scale],
      slopeRadians: plane.slopeRadians,
      downSlope: plane.downSlope,
      eaveDirection: plane.eaveDirection,
      regions,
      polygon: regions[0].shell,
      areaMm2: regions.reduce((sum, region) => sum + region.areaMm2, 0),
    })
  }
  if (prepared.usable && planes.length === 1) {
    const areaMm2 =
      signedArea(prepared.footprint) +
      prepared.holes.reduce((sum, hole) => sum + signedArea(hole), 0)
    make(planes[0], [{ shell: prepared.footprint, holes: prepared.holes, areaMm2 }])
  } else if (prepared.usable) {
    const partition = partitionOf(prepared, side)
    // Each plane's cells in cell order (one pass: a TIN has a plane per few triangles).
    const byPlane: number[][][] = planes.map(() => [])
    for (const cell of partition.cells) byPlane[cell.plane]?.push(cell.ring)
    planes.forEach((plane, index) => make(plane, traceRegions(partition.points, byPlane[index])))
  }
  prepared.faces[side] = faces
  return faces
}

/**
 * The faces of a surface (the reference surface unless another is named): the parts of the footprint
 * where one plane is lowest. They partition the footprint; a plane that is lowest nowhere has none.
 */
export function slabFaces(input: SlabSurfaceInput, surface: SlabSurface = 'reference'): SlabFace[] {
  const prepared = prepare(input)
  const side = sideOf(prepared, surface)
  const faces = facesOf(prepared, side)
  if (!input.cuts) return faces
  const material = (side === 'reference') === (prepared.layers === 'below') ? 'below' : 'above'
  return faces.flatMap((face) => {
    const regions = face.regions.flatMap((region) =>
      input.cuts!.remaining(region, face.plane, material),
    )
    if (!regions.length) return []
    return [
      {
        ...face,
        regions,
        polygon: regions.reduce((a, b) => (a.areaMm2 > b.areaMm2 ? a : b)).shell,
        areaMm2: regions.reduce((n, r) => n + r.areaMm2, 0),
      },
    ]
  })
}

function faceAt(prepared: Prepared, side: Side, p: Point2): SlabFace | null {
  if (!covers(prepared, p)) return null
  if (triangulated(prepared, side)) {
    const partition = prepared.partitions[side] as Partition
    const hit = tinCellAt(partition, p)
    if (!hit) return null
    const id = faceId(partition.planes[hit.cell.plane])
    return facesOf(prepared, side).find((face) => face.id === id) ?? null
  }
  let best: SlabFace | null = null,
    bestZ = Infinity
  for (const face of facesOf(prepared, side)) {
    const z = planeZ(face.plane, p)
    if (z < bestZ - HEIGHT_EPS) {
      best = face
      bestZ = z
    }
  }
  return best
}

/** The face above or below a plan point; null outside the footprint. */
export function slabFaceAt(
  input: SlabSurfaceInput,
  p: Point2,
  surface: SlabSurface = 'reference',
): SlabFace | null {
  const prepared = prepare(input)
  const side = sideOf(prepared, surface)
  const face = faceAt(prepared, side, p)
  if (!face) return null
  const z = sideZ(prepared, side, p)
  return input.cuts?.removes(p, z) ? null : face
}

// ---------------------------------------------------------------------------------------------
// Derived lines
// ---------------------------------------------------------------------------------------------

/**
 * The edges of the faces as 3D segments. Between two sloped faces a level line is a 'ridge' and any
 * other a 'hip'; a level line between the slopes below and above a roof's break is a 'break'; a line between a sloped face and the flat-above strip, and the boundary of a flat
 * face, is a 'flat-edge'. On the boundary a sloped face's own defining edge is its 'eave'; any
 * other boundary of a sloped face (a rake, a shed's high edge, a hole, an overhang step) is a
 * 'gable'. At an inside corner two sloped faces meet in a 'valley'. Each eave carries the face its rafter cut leaves
 * (`cutFace`), whichever surface is asked for.
 */
export function slabFaceLines(
  input: SlabSurfaceInput,
  surface: SlabSurface = 'reference',
): SlabFaceLine[] {
  const prepared = prepare(input)
  if (!prepared.usable) return []
  const side = sideOf(prepared, surface),
    planes = prepared.planes[side],
    partition = partitionOf(prepared, side),
    points = partition.points
  const { creases, boundary } = partitionEdges(partition)
  interface Group {
    id: string
    kind: SlabLineKind
    faces: string[]
    edge?: number
    order: number[]
    segments: { a: Point2; b: Point2 }[]
  }
  const groups = new Map<string, Group>()
  const collect = (group: Omit<Group, 'segments'>, a: Point2, b: Point2): void => {
    // With inside corners two faces may meet as a hip in one place and as a valley in another.
    const key = prepared.insideCorners ? `${group.id} ${group.kind}` : group.id
    const existing = groups.get(key)
    if (existing) existing.segments.push({ a, b })
    else groups.set(key, { ...group, segments: [{ a, b }] })
  }
  for (const crease of creases) {
    const [i, j] = [...crease.planes].sort((p, q) => p - q),
      first = planes[i],
      second = planes[j]
    let kind: SlabLineKind = 'flat-edge'
    if (prepared.insideCorners) kind = insideCornerLineKind(partition, crease)
    else if (partition.heights) {
      // A triangulated surface folds either way: a valley where the face beyond the line, carried
      // on, would pass under this side.
      const p = points[crease.u],
        q = points[crease.v],
        left = perpendicular(unit(sub(q, p)) ?? { x: 1, y: 0 })
      const probe = addScaled({ x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 }, left, 1)
      const own = planes[crease.planes[0]],
        beyond = planes[crease.planes[1]]
      const convex = planeZ(beyond, probe) > planeZ(own, probe)
      const along = unit(sub(q, p))
      const level = along && Math.abs(own.a * along.x + own.b * along.y) <= 1e-9
      kind = !convex ? 'valley' : level ? 'ridge' : 'hip'
    } else if (first.edge !== 'flat' && second.edge !== 'flat') {
      // The line runs across the difference of the two gradients; it is level when either plane is.
      const along = unit({ x: -(second.b - first.b), y: second.a - first.a })
      kind = along && Math.abs(first.a * along.x + first.b * along.y) <= 1e-9 ? 'ridge' : 'hip'
    }
    collect(
      {
        id: `${faceId(first)}|${faceId(second)}`,
        kind,
        faces: [faceId(first), faceId(second)],
        order: [0, i, j],
      },
      points[crease.u],
      points[crease.v],
    )
  }
  for (const edge of boundary) {
    const plane = planes[edge.planes[0]],
      p = points[edge.u],
      q = points[edge.v],
      index = boundaryIndex(prepared, p, q),
      segment = index < 0 ? null : prepared.boundary[index]
    let kind: SlabLineKind =
      plane.edge === 'flat' ||
      ((plane.edge === 'shape' || plane.edge === 'arrow') && plane.slopeRadians === 0)
        ? 'flat-edge'
        : 'gable'
    if (kind === 'gable' && segment && segment.edge >= 0) {
      const own = eavePlane(planes, segment)
      const toleranceMm = prepared.insideCorners ? ONE_SLOPE_MM : EPS
      if (
        own &&
        Math.abs(planeZ(own, p) - planeZ(plane, p)) <= toleranceMm &&
        Math.abs(planeZ(own, q) - planeZ(plane, q)) <= toleranceMm
      )
        kind = 'eave'
    }
    const where = !segment
      ? '?'
      : segment.loop === 'outer'
        ? segment.edge < 0
          ? 'o-'
          : `o${segment.edge}`
        : `h${segment.loop}.${segment.edge}`
    collect(
      {
        id: `${faceId(plane)}@${where}`,
        kind,
        faces: [faceId(plane)],
        edge: segment && segment.loop === 'outer' && segment.edge >= 0 ? segment.edge : undefined,
        order: [1, index, edge.planes[0]],
      },
      p,
      q,
    )
  }
  const lines: SlabFaceLine[] = []
  const eaves = [...groups.values()].some((group) => group.kind === 'eave')
    ? eaveCuts(prepared, input)
    : null
  const sorted = [...groups.values()].sort(
    (p, q) => p.order[0] - q.order[0] || p.order[1] - q.order[1] || p.order[2] - q.order[2],
  )
  const pieces = new Map<string, number>()
  for (const group of sorted)
    mergeCollinear(group.segments).forEach((segment) => {
      if (prepared.insideCorners && distance(segment.a, segment.b) < LEAST_LINE_MM) return
      const piece = pieces.get(group.id) ?? 0
      pieces.set(group.id, piece + 1)
      const line: SlabFaceLine = {
        id: piece === 0 ? group.id : `${group.id}#${piece}`,
        kind: group.kind,
        a: [segment.a.x, segment.a.y, sideZ(prepared, side, segment.a)],
        b: [segment.b.x, segment.b.y, sideZ(prepared, side, segment.b)],
        faces: group.faces,
      }
      if (group.edge !== undefined) line.edge = group.edge
      const eave = group.kind === 'eave' && group.edge !== undefined ? eaves?.get(group.edge) : null
      if (eave) line.cutFace = cutFaceOf(eave, segment.a, segment.b)
      lines.push(line)
    })
  return lines
}

/** The interior lines of a shape's reference surface. */
export interface SlabShapeLines {
  /** The slope lines (saved creases), split where points lie on them. */
  slopeLines: SlabSegment3[]
  /**
   * Fold lines: triangle edges that are no slope line and where the surface bends (the triangles
   * either side are not coplanar). Derived, never saved; drawn only in Shape mode.
   */
  foldLines: SlabSegment3[]
}

/**
 * The slope lines and fold lines of a shape (`SlabSurfaceInput.shape`) on its reference surface, in
 * triangle order; both empty without a shape or when it cannot be built.
 */
export function slabShapeLines(input: SlabSurfaceInput): SlabShapeLines {
  const prepared = prepare(input)
  const partition = prepared.partitions.reference
  if (!prepared.usable || !partition?.heights || prepared.insideCorners)
    return { slopeLines: [], foldLines: [] }
  const heights = partition.heights,
    points = partition.points
  const at = (id: number): Vec3 => [points[id].x, points[id].y, heights[id]]
  const owner = new Map<number, number>(),
    count = points.length
  const slopeLines: SlabSegment3[] = [],
    foldLines: SlabSegment3[] = []
  for (const cell of partition.cells)
    for (let index = 0; index < 3; index += 1) {
      const u = cell.ring[index],
        v = cell.ring[(index + 1) % 3],
        key = u < v ? u * count + v : v * count + u
      const other = owner.get(key)
      if (other === undefined) {
        owner.set(key, cell.plane)
        continue
      }
      const [p, q] = u < v ? [u, v] : [v, u]
      if (partition.creases?.has(key)) slopeLines.push({ a: at(p), b: at(q) })
      else if (other !== cell.plane) foldLines.push({ a: at(p), b: at(q) })
    }
  return { slopeLines, foldLines }
}

/**
 * The triangles of a shape's reference surface as corner triples (x, y, z), counterclockwise in
 * plan, in their canonical order: the same document always gives the same list (acceptance 13).
 * Empty without a shape or when it cannot be built.
 */
export function slabShapeTriangles(input: SlabSurfaceInput): [Vec3, Vec3, Vec3][] {
  const prepared = prepare(input)
  const partition = prepared.partitions.reference
  if (!prepared.usable || !partition?.heights || prepared.insideCorners) return []
  const heights = partition.heights
  const corner = (id: number): Vec3 => [partition.points[id].x, partition.points[id].y, heights[id]]
  return partition.cells.map((cell) => [
    corner(cell.ring[0]),
    corner(cell.ring[1]),
    corner(cell.ring[2]),
  ])
}

// ---------------------------------------------------------------------------------------------
// Ranges
// ---------------------------------------------------------------------------------------------

function surfaceRange(prepared: Prepared, side: Side): SlabRange {
  const planes = prepared.planes[side]
  let minMm = Infinity,
    maxMm = -Infinity
  const take = (p: Point2): void => {
    const z = envelopeZ(planes, p)
    minMm = Math.min(minMm, z)
    maxMm = Math.max(maxMm, z)
  }
  // One plane is extreme at the outline's corners; an envelope also at the corners of its faces,
  // a triangulated surface at its points.
  if (triangulated(prepared, side)) {
    const partition = prepared.partitions[side] as Partition
    for (const cell of partition.cells)
      for (const id of cell.ring) {
        const z = pointZ(partition, id)
        minMm = Math.min(minMm, z)
        maxMm = Math.max(maxMm, z)
      }
  } else if (planes.length === 1) prepared.footprint.forEach(take)
  else {
    const partition = partitionOf(prepared, side)
    for (const cell of partition.cells) for (const id of cell.ring) take(partition.points[id])
  }
  return { minMm, maxMm }
}

/** Lowest and highest elevation of the top and of the underside over the footprint. */
export function slabHeightRange(
  input: SlabSurfaceInput,
): { top: SlabRange; underside: SlabRange } | null {
  const prepared = prepare(input)
  if (!prepared.usable) return null
  return {
    top: surfaceRange(prepared, sideOf(prepared, 'top')),
    underside: surfaceRange(prepared, sideOf(prepared, 'underside')),
  }
}

/**
 * Lowest and highest elevation of a surface over a convex plan polygon (either winding), exact:
 * the planes are read at the corners of the polygon cut to each face. Null when the polygon and the
 * footprint share no area.
 */
export function slabRangeOver(
  input: SlabSurfaceInput,
  surface: SlabSurface,
  polygon: readonly Point2[],
): SlabRange | null {
  const prepared = prepare(input)
  if (!prepared.usable || polygon.length < 3) return null
  const clip = orientLoop(polygon, true).loop,
    side = sideOf(prepared, surface),
    partition = partitionOf(prepared, side)
  let minMm = Infinity,
    maxMm = -Infinity
  for (const cell of partition.cells) {
    const part = clipConvex(ringPoints(partition.points, cell.ring), clip)
    if (part.length < 3 || signedArea(part) <= (EPS * ringPerimeter(part)) / 2) continue
    for (const p of part) {
      const z = planeZ(partition.planes[cell.plane], p)
      minMm = Math.min(minMm, z)
      maxMm = Math.max(maxMm, z)
    }
  }
  return minMm === Infinity ? null : { minMm, maxMm }
}

// ---------------------------------------------------------------------------------------------
// Along a segment, and contours
// ---------------------------------------------------------------------------------------------

/**
 * The surface along `a → b` as runs of breakpoints, one run per stretch of the segment inside the
 * footprint; between two breakpoints of a run the surface is a straight line. A run starts and ends
 * where the segment enters and leaves the footprint (or at `a` and `b`), and has a breakpoint
 * wherever the segment crosses from one face to another.
 */
export function slabProfileAlong(
  input: SlabSurfaceInput,
  a: Point2,
  b: Point2,
  surface: SlabSurface,
): SlabProfilePoint[][] {
  const prepared = prepare(input)
  if (!prepared.usable) return []
  // A segment clear of the footprint's box has no run: every point of it is outside (`covers`).
  const [x0, y0, x1, y1] = planIndex(prepared).box
  if (
    Math.max(a.x, b.x) < x0 - REJECT_MM ||
    Math.max(a.y, b.y) < y0 - REJECT_MM ||
    Math.min(a.x, b.x) > x1 + REJECT_MM ||
    Math.min(a.y, b.y) > y1 + REJECT_MM
  )
    return []
  const side = sideOf(prepared, surface),
    planes = prepared.planes[side],
    length = distance(a, b)
  const zAt = (p: Point2): number => sideZ(prepared, side, p)
  if (length <= EPS) return covers(prepared, a) ? [[{ stationMm: 0, elevationMm: zAt(a) }]] : []
  const stations = [0, length, ...(input.cuts?.stations(a, b) ?? [])]
  const add = (station: number): void => {
    if (station > EPS && station < length - EPS) stations.push(station)
  }
  for (const segment of prepared.boundary) {
    const hit = lineIntersection(a, b, segment.a, segment.b)
    if (hit) {
      const reach = distance(segment.a, segment.b)
      if (hit.u * reach >= -EPS && (1 - hit.u) * reach >= -EPS) add(hit.t * length)
    } else if (pointSegmentDistance(segment.a, a, b) <= EPS)
      add(dot(sub(segment.a, a), sub(b, a)) / length)
  }
  if (triangulated(prepared, side)) {
    // A triangulated surface bends only on its triangles' edges.
    const partition = prepared.partitions[side] as Partition,
      seen = new Set<number>(),
      count = partition.points.length
    // An edge adds a station only where it comes within `EPS` of the segment: edges whose box
    // lies clear of the segment's box are skipped unread (a TIN has 120,000).
    const reach = 2 * EPS,
      lowX = Math.min(a.x, b.x) - reach,
      highX = Math.max(a.x, b.x) + reach,
      lowY = Math.min(a.y, b.y) - reach,
      highY = Math.max(a.y, b.y) + reach
    for (const cell of partition.cells)
      for (let index = 0; index < 3; index += 1) {
        const u = cell.ring[index],
          v = cell.ring[(index + 1) % 3]
        const p = partition.points[u],
          q = partition.points[v]
        if (
          Math.max(p.x, q.x) < lowX ||
          Math.min(p.x, q.x) > highX ||
          Math.max(p.y, q.y) < lowY ||
          Math.min(p.y, q.y) > highY
        )
          continue
        const key = u < v ? u * count + v : v * count + u
        if (seen.has(key)) continue
        seen.add(key)
        const hit = lineIntersection(a, b, p, q)
        if (hit) {
          const reach = distance(p, q)
          if (hit.u * reach >= -EPS && (1 - hit.u) * reach >= -EPS) add(hit.t * length)
        } else
          for (const end of [p, q])
            if (pointSegmentDistance(end, a, b) <= EPS) add(dot(sub(end, a), sub(b, a)) / length)
      }
  } else
    for (let i = 0; i < planes.length; i += 1)
      for (let j = i + 1; j < planes.length; j += 1) {
        const atA = planeZ(planes[i], a) - planeZ(planes[j], a),
          atB = planeZ(planes[i], b) - planeZ(planes[j], b)
        if (atA * atB < 0) add((atA / (atA - atB)) * length)
      }
  stations.sort((p, q) => p - q)
  const at = (station: number): Point2 => lerp(a, b, station / length)
  const point = (station: number): SlabProfilePoint => ({
    stationMm: station,
    elevationMm: zAt(at(station)),
  })
  const runs: SlabProfilePoint[][] = []
  let run: SlabProfilePoint[] | null = null
  for (let index = 0; index + 1 < stations.length; index += 1) {
    const from = stations[index],
      to = stations[index + 1]
    if (to - from <= EPS) continue
    const middle = at((from + to) / 2)
    if (!covers(prepared, middle) || input.cuts?.removes(middle, zAt(middle))) {
      run = null
      continue
    }
    if (!run) {
      run = [point(from)]
      runs.push(run)
    }
    run.push(point(to))
  }
  // Drop breakpoints where the line does not bend.
  return runs.map((points) =>
    points.filter((current, index) => {
      if (index === 0 || index === points.length - 1) return true
      const before = points[index - 1],
        after = points[index + 1]
      const rise = (p: SlabProfilePoint, q: SlabProfilePoint) =>
        (q.elevationMm - p.elevationMm) / (q.stationMm - p.stationMm)
      return Math.abs(rise(before, current) - rise(current, after)) > 1e-9
    }),
  )
}

/**
 * Where a surface is at an elevation: 3D segments, one per face the level crosses (several where a
 * hole or a concave outline interrupts it). A flat face lying exactly at the elevation gives none.
 */
export function slabContour(
  input: SlabSurfaceInput,
  surface: SlabSurface,
  elevationMm: number,
): SlabContourSegment[] {
  const prepared = prepare(input)
  if (!prepared.usable) return []
  const partition = partitionOf(prepared, sideOf(prepared, surface)),
    result: SlabContourSegment[] = [],
    kept: { a: Point2; b: Point2 }[] = []
  partition.planes.forEach((plane, index) => {
    const gradient = Math.hypot(plane.a, plane.b)
    if (gradient < FLAT_GRADIENT) return
    const segments: { a: Point2; b: Point2 }[] = []
    for (const cell of partition.cells) {
      if (cell.plane !== index) continue
      const hit = lineInConvex(
        ringPoints(partition.points, cell.ring),
        (p) => (planeZ(plane, p) - elevationMm) / gradient,
      )
      if (hit) segments.push({ a: hit[0], b: hit[1] })
    }
    for (const segment of mergeCollinear(segments)) {
      // A level ridge at exactly this elevation belongs to two faces; report it once.
      const twin = kept.some(
        (other) =>
          (samePoint(other.a, segment.a, ON_SEGMENT) &&
            samePoint(other.b, segment.b, ON_SEGMENT)) ||
          (samePoint(other.a, segment.b, ON_SEGMENT) && samePoint(other.b, segment.a, ON_SEGMENT)),
      )
      if (twin) continue
      kept.push(segment)
      result.push({
        a: [segment.a.x, segment.a.y, elevationMm],
        b: [segment.b.x, segment.b.y, elevationMm],
        face: faceId(plane),
      })
    }
  })
  return result
}

// ---------------------------------------------------------------------------------------------
// Layers of a shape
// ---------------------------------------------------------------------------------------------

/**
 * The `shape` of layer `index` when a shaped input is split into its layers (each a slab of its
 * own, its reference moved by the layers before it): the layers before the variable one follow
 * the reference surface, the variable layer's other surface is flat, the layers after it are
 * flat. Without a variable layer every layer follows. `{}` for an input without a shape.
 */
export function slabLayerShape(
  input: SlabSurfaceInput,
  index: number,
): Pick<SlabSurfaceInput, 'shape'> {
  const shape = input.shape
  if (!shape) return {}
  const variable = shape.variableLayer
  const { variableLayer: _, ...follow } = shape
  if (variable === undefined || index < variable) return { shape: follow }
  if (index === variable) return { shape: { ...follow, variableLayer: 0 } }
  return {}
}

/**
 * The `soffit` of layer `index` when an input with soffit regions is split into its layers: the
 * layers above the soffit layer have none, the soffit layer thickens (its underside is lowered),
 * the layers below it follow the soffit (both their surfaces are lowered, so they keep their
 * thickness). `{}` for an input without soffit regions.
 */
export function slabLayerSoffit(
  input: SlabSurfaceInput,
  index: number,
): Pick<SlabSurfaceInput, 'soffit'> {
  const soffit = input.soffit
  if (!soffit?.regions.length || index < soffit.layer) return {}
  return {
    soffit: {
      regions: soffit.regions,
      layer: 0,
      ...(index > soffit.layer || soffit.follow ? { follow: true as const } : {}),
    },
  }
}

// ---------------------------------------------------------------------------------------------
// Meshes
// ---------------------------------------------------------------------------------------------

/** A closed mesh of the solid between an upper and a lower partition of the same footprint. */
function solidBetween(prepared: Prepared, upper: Partition, lower: Partition): SlabMesh {
  const positions: number[] = [],
    indices: number[] = []
  const vertex = (p: Point2, z: number): number => {
    positions.push(p.x, p.y, z)
    return positions.length / 3 - 1
  }
  const surface = (partition: Partition, up: boolean): number[] => {
    const ids = partition.points.map(() => -1)
    const meshId = (id: number): number => {
      if (ids[id] < 0) ids[id] = vertex(partition.points[id], pointZ(partition, id))
      return ids[id]
    }
    const triangle = (i: number, j: number, k: number): void => {
      if (up) indices.push(i, j, k)
      else indices.push(i, k, j)
    }
    for (const cell of partition.cells) {
      const ring = cell.ring,
        n = ring.length,
        polygon = ringPoints(partition.points, ring)
      const strict = polygon.every(
        (p, index) =>
          orientation(polygon[(index - 1 + n) % n], p, polygon[(index + 1) % n], EPS) > 0,
      )
      if (strict) {
        for (let index = 1; index + 1 < n; index += 1)
          triangle(meshId(ring[0]), meshId(ring[index]), meshId(ring[index + 1]))
        continue
      }
      // A vertex inside a straight side would give a fan triangle without area: fan from the centre.
      const centre = {
        x: polygon.reduce((sum, p) => sum + p.x, 0) / n,
        y: polygon.reduce((sum, p) => sum + p.y, 0) / n,
      }
      const hub = vertex(centre, planeZ(partition.planes[cell.plane], centre))
      for (let index = 0; index < n; index += 1)
        triangle(hub, meshId(ring[index]), meshId(ring[(index + 1) % n]))
    }
    return ids
  }
  const upperIds = surface(upper, true),
    lowerIds = surface(lower, false)
  // Per boundary edge, the vertices each surface has on it, in order along the edge.
  const chains = (partition: Partition, ids: number[]): Map<number, number[]>[] => {
    const onSegment = prepared.boundary.map(() => new Map<number, number[]>())
    for (const edge of partitionEdges(partition).boundary) {
      const index = boundaryIndex(prepared, partition.points[edge.u], partition.points[edge.v])
      if (index < 0) continue
      const segment = prepared.boundary[index],
        along = sub(segment.b, segment.a)
      for (const id of [edge.u, edge.v])
        onSegment[index].set(id, [dot(sub(partition.points[id], segment.a), along), ids[id]])
    }
    return onSegment
  }
  const upperChains = chains(upper, upperIds),
    lowerChains = chains(lower, lowerIds)
  prepared.boundary.forEach((_, index) => {
    const order = (chain: Map<number, number[]>) => [...chain.values()].sort((p, q) => p[0] - q[0])
    const above = order(upperChains[index]),
      below = order(lowerChains[index])
    if (above.length < 2 || below.length < 2) return
    let i = 0,
      j = 0
    while (i < above.length - 1 || j < below.length - 1) {
      const advanceUpper =
        j === below.length - 1 || (i < above.length - 1 && above[i + 1][0] <= below[j + 1][0])
      if (advanceUpper) {
        indices.push(below[j][1], above[i + 1][1], above[i][1])
        i += 1
      } else {
        indices.push(below[j][1], below[j + 1][1], above[i][1])
        j += 1
      }
    }
  })
  return { positions, indices }
}

/**
 * The solid between the top and the underside as a closed triangle mesh, with vertical sides on the
 * outline (overhang included) and around holes. Every edge is shared by exactly two triangles, which
 * face outward. Empty when the input is unusable or has no thickness. A two-cut rafter cut
 * (`SlabSurfaceInput.rafterCut`) cuts each eave: the side there is the cut face (no side at all on
 * a square cut, which meets the top at the outline) and a level soffit runs in to the underside.
 */
export function slabMesh(input: SlabSurfaceInput): SlabMesh {
  const prepared = prepare(input)
  if (!prepared.usable || !(input.thicknessMm > 0)) return { positions: [], indices: [] }
  // `solidPartition` is the side itself unless a rafter cut changes it.
  const solid = solidBetween(
    prepared,
    solidPartition(prepared, input, sideOf(prepared, 'top')),
    solidPartition(prepared, input, sideOf(prepared, 'underside')),
  )
  const mesh = activeEaveCuts(prepared, input).length ? weldMesh(solid) : solid
  return input.cuts ? input.cuts.subtractMesh(mesh) : mesh
}

/** Enclosed volume of a closed mesh whose triangles face outward (divergence theorem). */
export function closedMeshVolumeMm3(mesh: SlabMesh): number {
  const p = mesh.positions
  let sum = 0
  for (let t = 0; t + 2 < mesh.indices.length; t += 3) {
    const i = 3 * mesh.indices[t],
      j = 3 * mesh.indices[t + 1],
      k = 3 * mesh.indices[t + 2]
    sum +=
      p[i] * (p[j + 1] * p[k + 2] - p[j + 2] * p[k + 1]) -
      p[i + 1] * (p[j] * p[k + 2] - p[j + 2] * p[k]) +
      p[i + 2] * (p[j] * p[k + 1] - p[j + 1] * p[k])
  }
  return sum / 6
}

/**
 * The volume under a surface down to the horizontal plane `floorMm` as a closed mesh, for building a
 * join in a solid kernel: the union of the volumes under the tops minus the union of the volumes
 * under the undersides. `floorMm` must lie below the surface everywhere; otherwise the mesh is empty.
 * The underside's volume takes in what a rafter cut removes at the eaves (`slabMesh`).
 */
export function slabVolumeBelow(
  input: SlabSurfaceInput,
  surface: SlabSurface,
  floorMm: number,
): SlabMesh {
  const prepared = prepare(input)
  if (!prepared.usable) return { positions: [], indices: [] }
  const side = sideOf(prepared, surface)
  // Every roof of a join group reads the volumes of all the others at the group's floor: built
  // once per slab, side and floor (the prepared slab never changes), handed out as copies.
  const key = `${side}:${floorMm}`
  let mesh = prepared.volumes?.get(key)
  if (!mesh) {
    mesh = !(floorMm < surfaceRange(prepared, side).minMm)
      ? { positions: [], indices: [] }
      : solidBetween(
          prepared,
          solidPartition(prepared, input, side),
          buildPartition(prepared, [flatPlane(floorMm)]),
        )
    prepared.volumes ??= new Map()
    if (prepared.volumes.size >= VOLUMES_KEPT) prepared.volumes.clear()
    prepared.volumes.set(key, mesh)
  }
  return { positions: mesh.positions.slice(), indices: mesh.indices.slice() }
}

/** How many `slabVolumeBelow` results a slab keeps (its floors in a few groups). */
const VOLUMES_KEPT = 4
