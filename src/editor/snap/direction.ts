/**
 * Angle snapping for any increment and base: a hard constraint (the direction is rounded) and
 * attraction (the direction is pulled only within the snap radius). 45° and 90° from the absolute
 * axis delegate to `geometry/direction-snap` so walls and sections keep their exact rays.
 */
import {
  INTERACTION_DEFAULTS,
  NUMERIC_TOLERANCE_MM as EPS,
  SNAP_RELEASE_FACTOR,
} from '../../config/editor-policy'
import { snapDirection, supportsDirection } from '../../geometry/direction-snap'
import { addScaled, length, sub, unit, type Point2 } from '../../geometry/vec2'
import { degToRad, normalizeDegrees, radToDeg } from '../../units/angle'
import type { InferenceGuide } from './inference'
import { angleIncrementDeg, type SnapAngleSettings, type SnapKind } from './settings'

export interface DirectionChoice {
  key: string
  direction: Point2
  directed: Point2
  guides: InferenceGuide[]
}

export interface AttractDirectionOptions {
  previousSegment?: { start: Point2; end: Point2 } | null
  /** Legacy switch for the 45° rays when `angle` is not given (default true). */
  octilinear?: boolean
  previousKey?: string | null
  /** Angle increments to attract; overrides `octilinear`. */
  angle?: SnapAngleSettings
  /** Reference direction for the 'picked-reference' base. */
  reference?: Point2 | null
  /** Parallel/perpendicular to the previous segment follow these kinds (default on). */
  kinds?: Partial<Record<SnapKind, boolean>>
  /**
   * Further unit directions offered beside the increments, ahead of them where both are equally
   * near (the eave above a lift, for Rotate).
   */
  extraRays?: readonly { key: string; direction: Point2 }[]
}

const LEGACY_OCTILINEAR: SnapAngleSettings = Object.freeze({
  mode: 'increment',
  incrementDeg: 45,
  base: 'absolute',
  strength: 'attract',
})

const EXACT_45: Point2[] = [
  { x: 1, y: 0 },
  { x: Math.SQRT1_2, y: Math.SQRT1_2 },
  { x: 0, y: 1 },
  { x: -Math.SQRT1_2, y: Math.SQRT1_2 },
  { x: -1, y: 0 },
  { x: -Math.SQRT1_2, y: -Math.SQRT1_2 },
  { x: 0, y: -1 },
  { x: Math.SQRT1_2, y: -Math.SQRT1_2 },
]

/** Unit vector at an angle, exact at multiples of 45°. */
function unitAtDegrees(degrees: number): Point2 {
  const normalized = normalizeDegrees(degrees)
  const octant = normalized / 45
  if (Number.isInteger(octant)) return { ...EXACT_45[octant % 8] }
  const radians = degToRad(normalized)
  return { x: Math.cos(radians), y: Math.sin(radians) }
}

/** `base` rotated counterclockwise by `degrees` (exact at multiples of 45° for the +X base). */
function rotate(base: Point2, degrees: number): Point2 {
  const { x: c, y: s } = unitAtDegrees(degrees)
  return { x: base.x * c - base.y * s, y: base.x * s + base.y * c }
}

/** The unit direction increments are measured from; +X for 'absolute' or a missing reference. */
export function angleBaseDirection(
  settings: SnapAngleSettings,
  previousSegment?: { start: Point2; end: Point2 } | null,
  reference?: Point2 | null,
): Point2 {
  const from =
    settings.base === 'previous-segment'
      ? previousSegment && sub(previousSegment.end, previousSegment.start)
      : settings.base === 'picked-reference'
        ? reference
        : null
  return (from && unit(from, EPS)) ?? { x: 1, y: 0 }
}

/** Every ray of an increment around its base, counterclockwise from the base. */
export function angleRays(settings: SnapAngleSettings, base: Point2): Point2[] {
  const increment = angleIncrementDeg(settings)
  if (increment === null || !(increment > 0)) return []
  const count = Math.max(1, Math.ceil(360 / increment - 1e-9))
  return Array.from({ length: count }, (_, index) => rotate(base, index * increment))
}

const isExactLegacy = (settings: SnapAngleSettings, base: Point2) => {
  const increment = angleIncrementDeg(settings)
  return (increment === 90 || increment === 45) && base.x === 1 && base.y === 0
}

/** Hard angle constraint: the input projected onto the nearest allowed ray (null ray when off). */
export function constrainDirection(
  start: Point2,
  input: Point2,
  settings: SnapAngleSettings,
  base: Point2 = { x: 1, y: 0 },
): { point: Point2; ray: Point2 | null } {
  const increment = angleIncrementDeg(settings)
  if (increment === null) return { point: { ...input }, ray: null }
  if (isExactLegacy(settings, base))
    return snapDirection(start, input, increment === 90 ? 'orthogonal' : 'octilinear')
  const delta = { x: input.x - start.x, y: input.y - start.y }
  const relative = Math.atan2(
    base.x * delta.y - base.y * delta.x,
    base.x * delta.x + base.y * delta.y,
  )
  const ray = rotate(base, Math.round(radToDeg(relative) / increment) * increment)
  const amount = delta.x * ray.x + delta.y * ray.y
  return { point: addScaled(start, ray, amount), ray }
}

/** Whether a segment from `start` to `end` lies on an allowed ray (always true when off). */
export function supportsAngle(
  start: Point2,
  end: Point2,
  settings: SnapAngleSettings,
  base: Point2 = { x: 1, y: 0 },
): boolean {
  const increment = angleIncrementDeg(settings)
  if (increment === null) return true
  if (isExactLegacy(settings, base))
    return supportsDirection(start, end, increment === 90 ? 'orthogonal' : 'octilinear')
  const delta = { x: end.x - start.x, y: end.y - start.y }
  if (length(delta) < EPS) return true
  const { ray } = constrainDirection(start, end, settings, base)
  return !ray || Math.abs(ray.x * delta.y - ray.y * delta.x) < EPS
}

/** Attraction to supported directions within the snap radius, measured perpendicular to the ray. */
export function attractDirection(
  start: Point2,
  input: Point2,
  radiusMm: number,
  options: AttractDirectionOptions = {},
): DirectionChoice | null {
  const relative = { x: input.x - start.x, y: input.y - start.y }
  const rays: { key: string; direction: Point2; rank: number; guide?: InferenceGuide['kind'] }[] =
    []
  const previous = options.previousSegment
  const on = (kind: SnapKind) => options.kinds?.[kind] !== false
  if (previous) {
    const dx = previous.end.x - previous.start.x,
      dy = previous.end.y - previous.start.y,
      size = Math.hypot(dx, dy)
    if (size > EPS) {
      const u = { x: dx / size, y: dy / size }
      if (on('parallel'))
        rays.push(
          { key: 'parallel:+', direction: u, rank: 0, guide: 'parallel' },
          { key: 'parallel:-', direction: { x: -u.x, y: -u.y }, rank: 0, guide: 'parallel' },
        )
      if (on('perpendicular'))
        rays.push(
          {
            key: 'perpendicular:+',
            direction: { x: -u.y, y: u.x },
            rank: 0,
            guide: 'perpendicular',
          },
          {
            key: 'perpendicular:-',
            direction: { x: u.y, y: -u.x },
            rank: 0,
            guide: 'perpendicular',
          },
        )
    }
  }
  const angle = options.angle ?? (options.octilinear === false ? null : LEGACY_OCTILINEAR)
  if (angle) {
    const base = angleBaseDirection(angle, previous, options.reference)
    angleRays(angle, base).forEach((direction, index) => {
      rays.push({ key: `angle:${angle.base}:${index}`, direction, rank: 1 })
    })
  }
  for (const extra of options.extraRays ?? [])
    rays.push({ key: extra.key, direction: extra.direction, rank: 0 })
  const increment = angle ? angleIncrementDeg(angle) : null
  const attractDeg =
    increment !== null && increment > 0
      ? Math.min(INTERACTION_DEFAULTS.angleAttractDeg, increment * 0.4)
      : INTERACTION_DEFAULTS.angleAttractDeg
  const releaseDeg =
    increment !== null && increment > 0
      ? Math.min(INTERACTION_DEFAULTS.angleReleaseDeg, increment * 0.45)
      : INTERACTION_DEFAULTS.angleReleaseDeg
  const attractTan = Math.tan(degToRad(attractDeg))
  const releaseTan = Math.tan(degToRad(releaseDeg))

  let best: { ray: (typeof rays)[number]; off: number; along: number } | null = null
  for (const ray of rays) {
    const along = relative.x * ray.direction.x + relative.y * ray.direction.y
    if (along <= EPS) continue
    const off = Math.abs(ray.direction.x * relative.y - ray.direction.y * relative.x)
    const isHeld = ray.key === options.previousKey
    const pxLimit = radiusMm * (isHeld ? SNAP_RELEASE_FACTOR : 1)
    const angleLimit = along * (isHeld ? releaseTan : attractTan)
    const limit = Math.max(pxLimit, angleLimit)
    if (radiusMm <= 0 || off > limit) continue
    const held = (key: string) => Number(key === options.previousKey)
    if (
      !best ||
      held(ray.key) > held(best.ray.key) ||
      (held(ray.key) === held(best.ray.key) &&
        (off < best.off - EPS || (Math.abs(off - best.off) <= EPS && ray.rank < best.ray.rank)))
    )
      best = { ray, off, along }
  }
  if (!best) return null
  const { direction } = best.ray
  const directed = addScaled(start, direction, best.along)
  const guides: InferenceGuide[] = [
    {
      start: { ...start },
      end: directed,
      kind: best.ray.guide ?? 'direction',
      sourceId: 'direction',
    },
  ]
  if (best.ray.guide && previous)
    guides.push({
      start: { ...previous.start },
      end: { ...previous.end },
      kind: best.ray.guide,
      sourceId: 'previous-segment',
    })
  return { key: best.ray.key, direction, directed, guides }
}
