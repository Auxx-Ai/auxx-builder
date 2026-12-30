/**
 * The planes of a sloped slab's edges (`slab-surface.ts`): one per slope, two on an edge of a roof
 * that goes on at a second slope above a break.
 */
import type {
  BoundarySegment,
  PlaneDef,
  SlabEdgeInput,
  SlabPlane,
  SlabSurfaceInput,
} from './slab-surface'
import { dot, perpendicular, type Point2 } from './vec2'

/** Ends the id of a face above a roof's break, and of what is kept per face (`slabFaceKey`). */
export const ABOVE_MARK = '^'

export const isSlope = (value: number | undefined): value is number =>
  typeof value === 'number' && value > 0 && value < Math.PI / 2

export const planeZ = (plane: SlabPlane, p: Point2): number =>
  plane.a * p.x + plane.b * p.y + plane.c

export const faceId = (plane: PlaneDef): string =>
  plane.id ?? (plane.edge === 'flat' ? 'flat' : `e${plane.edge}${plane.above ? ABOVE_MARK : ''}`)

export const flatPlane = (c: number): PlaneDef => ({
  a: 0,
  b: 0,
  c,
  edge: 'flat',
  slopeRadians: 0,
  downSlope: null,
  eaveDirection: null,
})

/** Whether an edge of the outline or a hole has a second slope above a break. */
export const hasSlopeAbove = (input: Pick<SlabSurfaceInput, 'edges' | 'holeEdges' | 'layers'>) =>
  input.layers === 'above' &&
  [input.edges, ...(input.holeEdges ?? [])].some((loop) => loop?.some((edge) => edge?.above))

/** The height at which the two slopes of one edge meet, from a point `at` on a line along the edge. */
export function breakHeightMm(below: SlabPlane, above: SlabPlane, at: Point2): number {
  const low = Math.hypot(below.a, below.b),
    high = Math.hypot(above.a, above.b),
    z = planeZ(below, at)
  return z + (low * (planeZ(above, at) - z)) / (low - high)
}

/**
 * The plane that starts at the eave of a boundary segment, or undefined where its edge has no slope:
 * the edge's own, or the one above the break where the break lies outside the eave or the edge has no
 * other.
 */
export function eavePlane(
  planes: readonly PlaneDef[],
  { a, loop, edge }: Pick<BoundarySegment, 'a' | 'loop' | 'edge'>,
): PlaneDef | undefined {
  const own = planes.filter((plane) => plane.edge === edge && (plane.hole ?? 'outer') === loop)
  const below = own.find((plane) => !plane.above),
    above = own.find((plane) => plane.above)
  if (!below || !above) return below ?? above
  return breakHeightMm(below, above, a) <= planeZ(below, a) ? above : below
}

/** The two slopes of one edge as planes: `below` absent on an edge that slopes above a break only. */
export interface EdgePlanes {
  below?: PlanePair
  above?: PlanePair
}
export interface PlanePair {
  reference: PlaneDef
  other: PlaneDef
}

/**
 * The planes of an edge whose line runs through `at`, the slab on its left. `shiftMm`: the thickness,
 * signed toward the other side.
 */
export function edgePlanes(
  input: Pick<SlabSurfaceInput, 'referenceMm' | 'layers'>,
  edge: SlabEdgeInput,
  at: Point2,
  direction: Point2,
  shiftMm: number,
  named: Pick<PlaneDef, 'edge' | 'hole' | 'eaveDirection'>,
): EdgePlanes {
  const inward = perpendicular(direction)
  /** The plane rising at `slopeRadians` from height `heightMm` at `runMm` inside the edge's line. */
  const pair = (slopeRadians: number, heightMm: number, runMm: number, above?: true): PlanePair => {
    const tangent = Math.tan(slopeRadians),
      mark = above ? ABOVE_MARK : ''
    const reference: PlaneDef = {
      a: tangent * inward.x,
      b: tangent * inward.y,
      c: input.referenceMm + heightMm - tangent * (dot(at, inward) + runMm),
      ...named,
      ...(named.hole !== undefined ? { id: `h${named.hole}.${named.edge}${mark}` } : {}),
      ...(above ? { above } : {}),
      slopeRadians,
      downSlope: { x: -inward.x + 0, y: -inward.y + 0 },
    }
    return {
      reference,
      other: { ...reference, c: reference.c + shiftMm / Math.cos(slopeRadians) },
    }
  }
  const offset = Number.isFinite(edge.offsetMm) ? (edge.offsetMm as number) : 0
  const result: EdgePlanes = {}
  if (isSlope(edge.slopeRadians)) result.below = pair(edge.slopeRadians, offset, 0)
  const second = input.layers === 'above' ? edge.above : undefined
  const bends =
    !result.below ||
    Math.abs(Math.tan(second?.slopeRadians ?? 0) - Math.tan(edge.slopeRadians as number)) > 1e-9
  if (second && bends && isSlope(second.slopeRadians) && Number.isFinite(second.atMm))
    result.above = pair(
      second.slopeRadians,
      second.atMm,
      result.below ? (second.atMm - offset) / Math.tan(edge.slopeRadians as number) : 0,
      true,
    )
  return result
}
