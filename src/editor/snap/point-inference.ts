/**
 * Settings-driven point inference over the shared core: the angle (hard or attract, any increment
 * and base), then point and segment targets, alignment and equal length with the previous segment.
 * The master switch turns every snap off. Nothing here is saved.
 */
import { length, type Point2 } from '../../geometry/vec2'
import { livePointerType, SNAP_RELEASE_FACTOR, SNAP_TRACKING } from '../../config/editor-policy'
import {
  angleBaseDirection,
  angleRays,
  attractDirection,
  constrainDirection,
  type DirectionChoice,
  supportsAngle,
} from './direction'
import {
  type CorePointInference,
  inferPointCore,
  type SnapSegmentTarget,
  type SnapTargets,
} from './inference'
import type { ResolvedSnapSettings, SnapAngleSettings } from './settings'
import { withNearbyTargets } from './targets'
import type { AcquiredPoint } from './acquisition'

/** Transient release-hysteresis memory carried between pointer events. */
export interface SnapHold {
  targetKey: string | null
  directionKey: string | null
}
export const EMPTY_SNAP_HOLD: SnapHold = Object.freeze({
  targetKey: null,
  directionKey: null,
})

export interface SnapInferenceRequest {
  /** Raw cursor in plane coordinates. */
  input: Point2
  /** Attraction radius in millimeters (`snapRadius(mmPerPixel)`). */
  radiusMm: number
  settings: ResolvedSnapSettings
  /** Previous placed point; enables the angle snap. */
  start?: Point2 | null
  /** Previous segment (ending at `start`): angle base, parallel/perpendicular and equal length. */
  previousSegment?: { start: Point2; end: Point2 } | null
  /** Reference direction for the 'picked-reference' angle base. */
  reference?: Point2 | null
  targets: SnapTargets
  hold?: SnapHold
  /** Acquired tracking points of this tool run; their lines follow the angle increment. */
  acquired?: readonly AcquiredPoint[]
  /** An attracted angle holds against edges the line only passes near (`CoreInferenceInput.keepRay`). */
  keepAngle?: boolean
}

export interface SnapPointInference extends CorePointInference {
  hold: SnapHold
  /** Unit drawing direction chosen by the angle snap, or null when free or connected. */
  direction: Point2 | null
}

const ANGLE_OFF: SnapAngleSettings = Object.freeze({
  mode: 'off',
  incrementDeg: 45,
  base: 'absolute',
  strength: 'attract',
})

/** With a finger a held target yields to one this share of the radius nearer. */
const TOUCH_HOLD_MARGIN = 0.3

export function inferSnapPoint(request: SnapInferenceRequest): SnapPointInference {
  const { settings } = request
  const input = { ...request.input }
  const radius = settings.master ? request.radiusMm : 0
  // Nearby targets (a linked design's, DLK24) within the release radius, so a held one stays.
  request = {
    ...request,
    targets: withNearbyTargets(request.targets, input, radius * SNAP_RELEASE_FACTOR),
  }
  const angle = settings.master ? settings.angle : ANGLE_OFF
  const hold = request.hold ?? EMPTY_SNAP_HOLD
  const holding = livePointerType() === 'touch' ? { holdMarginMm: radius * TOUCH_HOLD_MARGIN } : {}
  const start = request.start ?? null
  const previous = request.previousSegment ?? null
  const base = angleBaseDirection(angle, previous, request.reference)
  const segments: SnapSegmentTarget[] = [...request.targets.segments]
  if (start && previous)
    segments.push({
      key: 'previous-segment',
      sourceId: 'previous-segment',
      start: previous.start,
      end: previous.end,
      nearest: false,
      projections: false,
      equalSpan: 'any',
      parallelGuide: false,
    })
  const targets = {
    points: request.targets.points,
    segments,
    ...(request.targets.weightBandMm ? { weightBandMm: request.targets.weightBandMm } : {}),
    ...(request.targets.view ? { view: request.targets.view } : {}),
    ...(request.targets.acceptsPoint ? { acceptsPoint: request.targets.acceptsPoint } : {}),
  }
  // Acquired lines run along every increment ray from the angle base (horizontal and vertical when
  // the angle snap is off); automatic lines stay horizontal and vertical.
  const acquired = request.acquired?.length ? request.acquired : undefined
  const tracking = {
    acquired,
    acquiredDirections: acquired ? angleRays(angle, base) : undefined,
    automatic: SNAP_TRACKING.automatic,
  }

  if (angle.strength === 'hard') {
    const constrained = start ? constrainDirection(start, input, angle, base) : null
    const core = inferPointCore({
      input,
      radiusMm: radius,
      start,
      ray: constrained?.ray ?? null,
      directed: constrained?.point ?? input,
      previousTargetKey: hold.targetKey,
      releaseFactor: SNAP_RELEASE_FACTOR,
      ...holding,
      accepts: (point) => !start || supportsAngle(start, point, angle, base),
      targets,
      kinds: settings.kinds,
      ...tracking,
    })
    const ray = constrained?.ray
    const size = ray ? length(ray) : 0
    return {
      ...core,
      hold: { targetKey: core.targetKey, directionKey: null },
      direction:
        core.connection || !ray || size === 0 ? null : { x: ray.x / size, y: ray.y / size },
    }
  }

  const choice: DirectionChoice | null = start
    ? attractDirection(start, input, radius, {
        previousSegment: previous,
        previousKey: hold.directionKey,
        angle,
        reference: request.reference,
        kinds: settings.kinds,
      })
    : null
  const core = inferPointCore({
    input,
    radiusMm: radius,
    start,
    ray: choice?.direction ?? null,
    directed: choice?.directed ?? input,
    previousTargetKey: hold.targetKey,
    releaseFactor: SNAP_RELEASE_FACTOR,
    ...holding,
    accepts: () => true,
    targets,
    kinds: settings.kinds,
    ...tracking,
    keepRay: request.keepAngle,
    // With a view, a construction on the attracted ray stays near the cursor itself (S6).
    ...(choice && targets.view ? { constructionReachMm: radius * SNAP_RELEASE_FACTOR } : {}),
  })
  const viaTarget = core.targetKey !== null
  // A target on the attracted ray keeps the direction guide; a free target replaces it.
  const directionGuides = (result: Omit<CorePointInference, 'alternatives'>) =>
    result.targetKey !== null
      ? result.connection
        ? result.guides
        : [...result.guides, ...(choice?.guides ?? [])]
      : [...(choice?.guides ?? []), ...result.guides]
  return {
    ...core,
    guides: directionGuides(core),
    ...(core.alternatives
      ? {
          alternatives: core.alternatives.map((each) => ({
            ...each,
            guides: directionGuides(each),
          })),
        }
      : {}),
    provenance: viaTarget ? core.provenance : choice ? 'direction' : 'none',
    hold: {
      targetKey: core.targetKey,
      directionKey: core.connection ? null : (choice?.key ?? null),
    },
    direction: core.connection ? null : (choice?.direction ?? null),
  }
}
