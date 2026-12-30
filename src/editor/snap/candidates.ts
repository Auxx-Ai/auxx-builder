/**
 * The reference edges every point-picking tool reads (`SnapEdge`) and the candidates' labels and
 * kinds. The point picker (`point-picker.ts`) ranks them through the snap engine;
 * `rankSnapCandidates` below is the earlier pixel ranking, kept for Rotate's rays (`rotation.ts`)
 * and the tests that read it, and no longer read by any point picker.
 *
 * Ranked reference candidates for picking a point:
 * endpoints, object/lift centers, finite intersections, midpoints and the nearest point on an edge,
 * each with its kind and label. Proximity is measured after projection (screen pixels), so picking
 * stays consistent across zoom and camera turns; every edge carries an elevation, so Isometric can
 * offer the same footprint on its bottom and top planes. Record-independent: the edges come from
 * the reference providers through a tool adapter (`moveEdges`).
 *
 * Ranking (lower first, then projected distance, then key): 0 endpoints, centers and
 * intersections; 1 midpoints; 2 nearest on edge. Points equal within 1e-6 mm on the same elevation
 * with the same label are offered once. The list is the Tab-cycling order.
 */
import { cross, distance as pointDistance, type Point2 } from '../../geometry/vec2'
import {
  closestPointOnCurve,
  curveMidpoint,
  curveSnapPoints,
  flattenCurve,
  type SketchCurve,
} from '../../geometry/sketch/curves'
import type { SnapKind } from './settings'

/** A finite authored reference segment; `center` marks a point (start = end) reference. */
export interface SnapEdge {
  key: string
  start: Point2
  end: Point2
  z: number
  /** Actual end elevation of a straight spatial edge; absent uses the start elevation. */
  endZ?: number
  /** True exposes only authored ends when the curved edge cannot be represented in this XY adapter. */
  endpointsOnly?: boolean
  center?: boolean
  /**
   * A guide line (for example a section level datum): offers only the nearest point and
   * intersections, never its endpoints or midpoint, which are not geometry.
   */
  guide?: boolean
  /**
   * The edge stands for its whole infinite line (a reference line of the family editor; `start`
   * and `end` are only its drawn ends): like a `guide` it offers no endpoint or midpoint, its
   * nearest point is the foot on the line past the ends too, and it crosses other edges anywhere
   * along itself.
   */
  infinite?: boolean
  /**
   * The edge's curve (a curved detail-line, region, floor or joist-system segment; `start` and
   * `end` are its chord's ends): its midpoint, nearest point and centre lie on the curve, and it
   * makes no intersection candidates.
   */
  curve?: SketchCurve
  /** False leaves out the midpoint only (a gridline's line: its ends are geometry, its middle is not). */
  midpoint?: boolean
  /**
   * The label of a crossing with another edge carrying the same value (gridlines: "Gridline
   * intersection"); other crossings read "Intersection".
   */
  intersectionLabel?: string
  /**
   * Edges carrying the same value make no crossing with each other (a lift's two centerlines cross
   * in its center, which is offered as "Center").
   */
  crossingGroup?: string
  /**
   * The element the edge belongs to (`SnapSegmentTarget.crossingOwner`): an edge of a
   * `crossingGroup` crosses no edge of its own element either (R6). Read by the point picker.
   */
  crossingOwner?: string
  /** A Weak family reference (`SnapSegmentTarget.weak`): wins only when nothing stronger is near. */
  weak?: boolean
}

/** The reference edge a candidate lies on: its chord's ends, and its curve when it is curved. */
export interface SnapCandidateEdge {
  start: Point2
  end: Point2
  curve?: SketchCurve
}

export type SnapCandidateKind = Extract<
  SnapKind,
  'endpoint' | 'center' | 'intersection' | 'midpoint' | 'nearest'
>

export const SNAP_CANDIDATE_LABELS: Readonly<Record<SnapCandidateKind, string>> = Object.freeze({
  endpoint: 'Endpoint',
  center: 'Center',
  intersection: 'Intersection',
  midpoint: 'Midpoint',
  nearest: 'On edge',
})

export const SNAP_CANDIDATE_RANKS: Readonly<Record<SnapCandidateKind, number>> = Object.freeze({
  endpoint: 0,
  center: 0,
  intersection: 0,
  midpoint: 1,
  nearest: 2,
})

/** Pick radius in projected pixels. */
export const SNAP_CANDIDATE_TOLERANCE_PX = 12

export interface SnapCandidate {
  point: Point2
  z: number
  key: string
  label: string
  kind: SnapCandidateKind
  /** The reference edge (absent for centers and intersections). */
  edge?: SnapCandidateEdge
  rank: number
  /** Projected distance from the cursor. */
  distance: number
}

/** Plane point and elevation to the projected (screen) plane of the cursor. */
export type SnapProjection = (point: Point2, z: number) => Point2

export interface SnapCandidateOptions {
  /** Pick radius in projected units (default `SNAP_CANDIDATE_TOLERANCE_PX`). */
  tolerancePx?: number
  /** Master switch; false offers no candidate (default true). */
  master?: boolean
  /** Candidate families switched off by the user; omitted or missing kinds are on. */
  kinds?: Partial<Record<SnapKind, boolean>>
}

const DUPLICATE_MM = 1e-6

/**
 * Candidates within the pick radius of `cursor`, ranked. Intersections are offered only between
 * edges that already supply a candidate near the cursor, on the same elevation and strictly inside
 * both edges (anywhere along an `infinite` one). Switching a kind off removes its candidates without changing which edges count as
 * near.
 */
export function rankSnapCandidates(
  edges: readonly SnapEdge[],
  cursor: Point2,
  project: SnapProjection,
  options: SnapCandidateOptions = {},
): SnapCandidate[] {
  if (options.master === false) return []
  const tolerance = options.tolerancePx ?? SNAP_CANDIDATE_TOLERANCE_PX
  const found: SnapCandidate[] = []
  const push = (
    kind: SnapCandidateKind,
    point: Point2,
    z: number,
    key: string,
    edge?: SnapCandidateEdge,
    label: string = SNAP_CANDIDATE_LABELS[kind],
  ) => {
    const s = project(point, z),
      distance = pointDistance(s, cursor)
    if (distance <= tolerance)
      found.push({
        point,
        z,
        key,
        label,
        kind,
        ...(edge ? { edge } : {}),
        rank: SNAP_CANDIDATE_RANKS[kind],
        distance,
      })
  }
  for (const edge of edges) {
    const { start: a, end: b, z, key } = edge
    if (edge.center) {
      push('center', a, z, key)
      continue
    }
    if (edge.curve) {
      curveCandidates(edge, edge.curve, cursor, project, push)
      continue
    }
    const endZ = edge.endZ ?? z
    const reference = edge.endpointsOnly ? undefined : { start: a, end: b }
    if (!edge.guide && !edge.infinite) {
      push('endpoint', a, z, key + ':start', reference)
      push('endpoint', b, endZ, key + ':end', reference)
      if (!edge.endpointsOnly && edge.midpoint !== false)
        push(
          'midpoint',
          { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
          (z + endZ) / 2,
          key + ':mid',
          reference,
        )
    }
    if (edge.endpointsOnly) continue
    const sa = project(a, z),
      sb = project(b, endZ),
      dx = sb.x - sa.x,
      dy = sb.y - sa.y
    const along = ((cursor.x - sa.x) * dx + (cursor.y - sa.y) * dy) / (dx * dx + dy * dy || 1)
    const t = edge.infinite ? along : Math.max(0, Math.min(1, along))
    push(
      'nearest',
      { x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) },
      z + t * (endZ - z),
      key + ':edge',
      reference,
    )
  }
  // Only nearby straight segments can supply a cursor intersection.
  const nearby = edges.filter(
    (e) =>
      !e.curve &&
      !e.endpointsOnly &&
      (e.endZ ?? e.z) === e.z &&
      found.some((p) => p.key.startsWith(e.key + ':')),
  )
  for (let i = 0; i < nearby.length; i++)
    for (let j = i + 1; j < nearby.length; j++) {
      const a = nearby[i],
        b = nearby[j]
      if (a.z !== b.z) continue
      if (a.crossingGroup !== undefined && a.crossingGroup === b.crossingGroup) continue
      const u = { x: a.end.x - a.start.x, y: a.end.y - a.start.y },
        v = { x: b.end.x - b.start.x, y: b.end.y - b.start.y }
      const denominator = cross(u, v)
      if (Math.abs(denominator) < 1e-9) continue
      const offset = { x: b.start.x - a.start.x, y: b.start.y - a.start.y }
      const t = cross(offset, v) / denominator,
        s = cross(offset, u) / denominator
      if ((a.infinite || (t > 0 && t < 1)) && (b.infinite || (s > 0 && s < 1)))
        push(
          'intersection',
          { x: a.start.x + t * u.x, y: a.start.y + t * u.y },
          a.z,
          a.key + ':' + b.key,
          undefined,
          a.intersectionLabel !== undefined && a.intersectionLabel === b.intersectionLabel
            ? a.intersectionLabel
            : undefined,
        )
    }
  const kinds = options.kinds
  return found
    .filter((p) => kinds?.[p.kind] !== false)
    .sort((a, b) => a.rank - b.rank || a.distance - b.distance || a.key.localeCompare(b.key))
    .filter(
      (p, i, all) =>
        !all
          .slice(0, i)
          .some(
            (q) =>
              pointDistance(p.point, q.point) < DUPLICATE_MM && p.z === q.z && p.label === q.label,
          ),
    )
}

/**
 * The candidates of a curved edge: its ends, its midpoint on the curve, its centre (`center`) and
 * the nearest point on the curve. The nearest point is found on the curve's flattened pieces in
 * projected space, then moved onto the curve (`closestPointOnCurve`).
 */
function curveCandidates(
  edge: SnapEdge,
  curve: SketchCurve,
  cursor: Point2,
  project: SnapProjection,
  push: (
    kind: SnapCandidateKind,
    point: Point2,
    z: number,
    key: string,
    edge?: SnapCandidateEdge,
  ) => void,
) {
  const { start, end, z, key } = edge
  const segment = { start, end, curve }
  const reference: SnapCandidateEdge = { start, end, curve }
  push('endpoint', start, z, key + ':start', reference)
  push('endpoint', end, z, key + ':end', reference)
  push('midpoint', curveMidpoint(segment), z, key + ':mid', reference)
  const center = curveSnapPoints(segment).center
  if (center) push('center', center, z, key + ':center')
  const points = [start, ...flattenCurve(segment)]
  let best: { point: Point2; distance: number } | null = null
  for (let index = 1; index < points.length; index += 1) {
    const a = points[index - 1],
      b = points[index]
    const sa = project(a, z),
      sb = project(b, z),
      dx = sb.x - sa.x,
      dy = sb.y - sa.y
    const t = Math.max(
      0,
      Math.min(1, ((cursor.x - sa.x) * dx + (cursor.y - sa.y) * dy) / (dx * dx + dy * dy || 1)),
    )
    const at = { x: sa.x + t * dx, y: sa.y + t * dy }
    const distance = pointDistance(at, cursor)
    if (!best || distance < best.distance)
      best = { point: { x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) }, distance }
  }
  if (best)
    push('nearest', closestPointOnCurve(segment, best.point).point, z, key + ':edge', reference)
}

/**
 * Elevations a physical reference is offered on: its top only in plan-like views, bottom and top
 * in Isometric so either face of a footprint can be picked.
 */
export const snapElevations = (
  extent: { bottomMm: number; topMm: number },
  bothPlanes: boolean,
): number[] => (bothPlanes ? [extent.bottomMm, extent.topMm] : [extent.topMm])

/**
 * The planes of a reference whose height changes along it (a sloped beam's edge): `snapElevations`
 * at its start and at its end, paired plane by plane, so each offered edge runs from `z` to `endZ`
 * on the sloped face.
 */
export const snapElevationSpans = (
  start: { bottomMm: number; topMm: number },
  end: { bottomMm: number; topMm: number },
  bothPlanes: boolean,
): { z: number; endZ: number }[] => {
  const ends = snapElevations(end, bothPlanes)
  return snapElevations(start, bothPlanes).map((z, index) => ({ z, endZ: ends[index] }))
}
