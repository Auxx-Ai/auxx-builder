/**
 * The ray-to-plane intersection of a sketch plane, apart from the plane adapters of `plane.ts`
 * (which read section geometry) so screen picking (`scene/interaction/screen-ray.ts`) loads no
 * design code (PDF editor plan, audit; PDF-2 brief, P2-e). Re-exported from `plane.ts`.
 */
import type { Point2 } from '../../geometry/vec2'
import type { SketchPlane, Vec3 } from './plane-types'

const dot3 = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]

/** Intersects a picking ray with the drawing plane; null when parallel or behind the origin. */
export function sketchPointFromRay(
  plane: SketchPlane,
  rayOrigin: Vec3,
  rayDirection: Vec3,
): Point2 | null {
  const denominator = dot3(plane.normal, rayDirection)
  if (Math.abs(denominator) < 1e-12) return null
  const offset: Vec3 = [
    plane.origin[0] - rayOrigin[0],
    plane.origin[1] - rayOrigin[1],
    plane.origin[2] - rayOrigin[2],
  ]
  const t = dot3(plane.normal, offset) / denominator
  if (!Number.isFinite(t)) return null
  return plane.fromWorld([
    rayOrigin[0] + rayDirection[0] * t,
    rayOrigin[1] + rayDirection[1] * t,
    rayOrigin[2] + rayDirection[2] * t,
  ])
}
