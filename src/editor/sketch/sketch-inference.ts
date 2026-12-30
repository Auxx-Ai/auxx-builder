/**
 * Sketch-tool point inference: the shared snap engine (`src/editor/snap`) with the sketch tool's
 * settings. By default directions attract at 45° and parallel/perpendicular to the previous
 * segment; unlike walls, sketch directions are free and only attract within the snap radius.
 * Nothing here is saved.
 */
import { snapRadius } from '../../config/editor-policy'
import type { Point2 } from '../../geometry/vec2'
import {
  type AcquiredPoint,
  EMPTY_SNAP_HOLD as EMPTY_HOLD,
  inferSnapPoint,
  type ResolvedSnapSettings,
  resolveSnapSettings,
  type SnapHold,
  type SnapPointInference,
  type SnapTargets,
} from '../snap'

export { attractDirection } from '../snap/direction'

/** Transient release-hysteresis memory carried between pointer events. */
export type SketchSnapHold = SnapHold
export const EMPTY_SNAP_HOLD: SketchSnapHold = EMPTY_HOLD

/**
 * The snap hold kept while typed values decide the point: the held direction stays (its release
 * hysteresis), so a typed length after Tab, a blur or a small pointer move keeps the angle the
 * preview showed instead of dropping back to the attraction band; the held target goes, as the
 * typed point has none.
 */
export function typedSnapHold(hold: SketchSnapHold): SketchSnapHold {
  return hold.directionKey ? { targetKey: null, directionKey: hold.directionKey } : EMPTY_SNAP_HOLD
}

export interface SketchInferenceRequest {
  /** Raw cursor in sketch coordinates. */
  input: Point2
  /** Current screen scale; snap radii come from the shared pixel constants. */
  mmPerPixel: number
  /** Previous placed point; enables direction snapping. */
  start?: Point2 | null
  /** Previous segment (ending at `start`) for parallel/perpendicular/equal-length guides. */
  previousSegment?: { start: Point2; end: Point2 } | null
  targets: SnapTargets
  hold?: SketchSnapHold
  /**
   * Acquired tracking points of the tool run (snap tracking; carried on the pointer sample, never
   * in a tool's state): tracking lines through them at the angle increment. Absent: none.
   */
  acquired?: readonly AcquiredPoint[]
  /** Snap settings; default `resolveSnapSettings('sketch')`. */
  settings?: ResolvedSnapSettings
  /** False turns the angle rays off (the previous-segment relations remain). Default true. */
  octilinear?: boolean
  /** Bypass all snapping (for example a future snap-suspend modifier). */
  disabled?: boolean
}

export type SketchPointInference = SnapPointInference

const SKETCH_SETTINGS = resolveSnapSettings('sketch')

/** Full sketch inference: direction attraction, then the shared target core. */
export function inferSketchPoint(request: SketchInferenceRequest): SketchPointInference {
  let settings = request.settings ?? SKETCH_SETTINGS
  if (request.octilinear === false)
    settings = { ...settings, angle: { ...settings.angle, mode: 'off' } }
  if (request.disabled) settings = { ...settings, master: false }
  return inferSnapPoint({
    input: request.input,
    radiusMm: snapRadius(request.mmPerPixel),
    settings,
    start: request.start,
    previousSegment: request.previousSegment,
    targets: request.targets,
    hold: request.hold,
    acquired: request.acquired,
  })
}
