/**
 * Snapping for a rotation about a picked origin (Rotate). The origin is picked like a Move point
 * (`rankSnapCandidates` over the Move reference edges, `moveEdges`). The reference ray and the
 * angle ray are picked from the origin toward a reference: through a snapped point (endpoint,
 * center, intersection, midpoint), or parallel to an edge under the cursor (wall faces, item sides,
 * sketch segments), so an item edge can be aligned to a wall in two clicks. The angle between the
 * reference ray and the pointer ray then snaps to the tool's increments measured from the reference
 * ray (default 15°, attract). Record-independent; nothing here is saved.
 */
import { NUMERIC_TOLERANCE_MM as EPS } from '../../config/editor-policy'
import type { Point2 } from '../../geometry/vec2'
import { projectPointOnSegment, sub, unit } from '../../geometry/vec2'
import {
  rankSnapCandidates,
  SNAP_CANDIDATE_TOLERANCE_PX,
  type SnapCandidateKind,
  type SnapCandidateOptions,
  type SnapEdge,
  type SnapProjection,
} from './candidates'
import { angleBaseDirection, attractDirection, constrainDirection } from './direction'
import type { InferenceGuide } from './inference'
import { resolveSnapSettings, type ResolvedSnapSettings } from './settings'

export interface RayCandidate {
  key: string
  /** Point kinds give a ray through the point; 'parallel' a ray along the edge. */
  kind: Exclude<SnapCandidateKind, 'nearest'> | 'parallel'
  label: string
  /** Unit direction from the origin in the plane. */
  direction: Point2
  /** The snapped point, or the nearest point on the edge for 'parallel'. */
  point: Point2
  z: number
  edge?: { start: Point2; end: Point2 }
  rank: number
  /** Projected distance from the cursor. */
  distance: number
}

export const PARALLEL_RAY_LABEL = 'Along edge'
/** Rank of edge directions, after point references (they replace the on-edge point). */
const PARALLEL_RANK = 2

/**
 * Ranked ray references from `origin` near the cursor: ray through each point candidate (except
 * points on the origin), then rays along each edge within the pick radius, oriented toward the
 * cursor side of the origin. Ties break by projected distance, then key. Tab cycles this list.
 */
export function referenceRayCandidates(
  edges: readonly SnapEdge[],
  origin: Point2,
  cursor: Point2,
  project: SnapProjection,
  options: SnapCandidateOptions & { pointer?: Point2 } = {},
): RayCandidate[] {
  if (options.master === false) return []
  const tolerance = options.tolerancePx ?? SNAP_CANDIDATE_TOLERANCE_PX
  const rays: RayCandidate[] = []
  for (const candidate of rankSnapCandidates(edges, cursor, project, options)) {
    if (candidate.kind === 'nearest') continue
    const direction = unit(sub(candidate.point, origin), EPS)
    if (!direction) continue
    rays.push({ ...candidate, kind: candidate.kind, direction })
  }
  if (options.kinds?.parallel !== false)
    for (const edge of edges) {
      if (edge.center) continue
      const axis = unit(sub(edge.end, edge.start), EPS)
      if (!axis) continue
      const { t, distance } = projectPointOnSegment(
        cursor,
        project(edge.start, edge.z),
        project(edge.end, edge.z),
      )
      if (distance > tolerance) continue
      const point = {
        x: edge.start.x + t * (edge.end.x - edge.start.x),
        y: edge.start.y + t * (edge.end.y - edge.start.y),
      }
      // Orient along the edge toward the side of the pointer (the picked point when none is given).
      const toward = options.pointer ?? point
      const sign = (toward.x - origin.x) * axis.x + (toward.y - origin.y) * axis.y < 0 ? -1 : 1
      rays.push({
        key: `${edge.key}:parallel`,
        kind: 'parallel',
        label: PARALLEL_RAY_LABEL,
        direction: { x: axis.x * sign, y: axis.y * sign },
        point,
        z: edge.z,
        edge: { start: edge.start, end: edge.end },
        rank: PARALLEL_RANK,
        distance,
      })
    }
  return rays.sort(
    (a, b) => a.rank - b.rank || a.distance - b.distance || a.key.localeCompare(b.key),
  )
}

export interface RotationAngleRequest {
  origin: Point2
  /** Reference ray direction (any length); +X when absent or degenerate. */
  reference?: Point2 | null
  /** Pointer in the plane. */
  pointer: Point2
  /** Attraction radius in millimeters (`snapRadius(mmPerPixel)`), measured across the ray. */
  radiusMm: number
  /** Default `resolveSnapSettings('rotate')`: 15° attract from the reference ray. */
  settings?: ResolvedSnapSettings
  /** Ray key held from the previous pointer event (release hysteresis). */
  previousKey?: string | null
  /**
   * Further angle rays offered while angle snapping is on, attracting within the radius whatever
   * the strength (the eave above a rotated lift, `liftEaveRays`).
   */
  extraRays?: readonly { key: string; direction: Point2 }[]
}

export interface RotationAngle {
  /** Counterclockwise angle from the reference ray to `direction`, in (−π, π]. */
  angleRadians: number
  /** Unit direction of the angle ray. */
  direction: Point2
  /** Snapped ray key (hold it for the next event), or null when free. */
  key: string | null
  guides: InferenceGuide[]
}

/** Counterclockwise angle from `from` to `to` in (−π, π]. */
export function signedAngle(from: Point2, to: Point2): number {
  const angle = Math.atan2(from.x * to.y - from.y * to.x, from.x * to.x + from.y * to.y)
  return angle === -Math.PI ? Math.PI : angle
}

/**
 * The rotation angle for a pointer: the pointer ray from the origin, snapped to the angle
 * increments around the reference ray (base 'picked-reference'; 'absolute' measures from +X
 * instead) with hard or attract strength. Master off, or angle mode off, leaves the pointer ray
 * free. A pointer on the origin gives 0.
 */
export function resolveRotationAngle(request: RotationAngleRequest): RotationAngle {
  const settings = request.settings ?? resolveSnapSettings('rotate')
  const { origin, pointer } = request
  const reference = (request.reference && unit(request.reference, EPS)) ?? { x: 1, y: 0 }
  const free = unit(sub(pointer, origin), EPS)
  if (!free) return { angleRadians: 0, direction: reference, key: null, guides: [] }
  const result = (direction: Point2, key: string | null, guides: InferenceGuide[] = []) => ({
    angleRadians: signedAngle(reference, direction),
    direction,
    key,
    guides,
  })
  const angle = settings.angle
  if (!settings.master || angle.mode === 'off') return result(free, null)
  const base = angleBaseDirection(angle, null, reference)
  const extraRays = request.extraRays?.length ? request.extraRays : undefined
  if (angle.strength === 'hard') {
    // The extra rays are no increment: they attract first, then the constraint rounds the rest.
    const extra =
      extraRays &&
      attractDirection(origin, pointer, request.radiusMm, {
        octilinear: false,
        extraRays,
        previousKey: request.previousKey ?? null,
      })
    if (extra) return result(extra.direction, extra.key, extra.guides)
    const { ray } = constrainDirection(origin, pointer, angle, base)
    const direction = ray && unit(ray, EPS)
    return direction ? result(direction, null) : result(free, null)
  }
  const choice = attractDirection(origin, pointer, request.radiusMm, {
    angle,
    reference,
    previousKey: request.previousKey ?? null,
    extraRays,
  })
  return choice ? result(choice.direction, choice.key, choice.guides) : result(free, null)
}
