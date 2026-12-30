/**
 * Acquired tracking points (AutoCAD OTRACK): the cursor rests on a snap point for
 * `SNAP_TRACKING.acquireDwellMs` to acquire it, and rests on it again to release it. A pure reducer
 * with no timers; the caller's hook schedules one timer from `acquisitionDueInMs` and steps again
 * when it fires. Nothing here is saved: acquired points live for one tool run, and each point is a
 * copy, so a later edit of its source does not move it.
 */
import { NUMERIC_TOLERANCE_MM as EPS, SNAP_TRACKING } from '../../config/editor-policy'
import { arcGeometry } from '../../geometry/sketch/curves'
import { distance, length, sub, type Point2 } from '../../geometry/vec2'
import type { CorePointInference, SnapSegmentTarget, SnapTargets } from './inference'
import type { SnapGlyph } from './settings'
import { withNearbyTargets } from './targets'

/**
 * The Extension snap of an acquired segment end: past a straight end along the unit `direction`
 * pointing outward; past an arc end along its circle from the end's angle `startAngle` about
 * `center`, counterclockwise when `ccw`, at most `SNAP_TRACKING.extensionArcMaxDeg` and never
 * across `gap`, the part of the circle the arc leaves open (radians).
 */
export type SnapExtension =
  | { direction: Point2 }
  | { center: Point2; radiusMm: number; startAngle: number; ccw: boolean; gap: number }

export interface AcquiredPoint {
  /** The snapped target key (a point target key, a segment midpoint key or a crossing key). */
  key: string
  point: Point2
  /** Increasing; the smallest is dropped first. */
  order: number
  /** The extension past the end of the one segment ending here (Extension snap); absent: none. */
  extension?: SnapExtension
}

export interface AcquisitionState {
  acquired: readonly AcquiredPoint[]
  /** The point the cursor holds now, since when; null when it holds none or has just toggled. */
  pending: { key: string; point: Point2; sinceMs: number; extension?: SnapExtension } | null
  /**
   * The key toggled during the current stay: holding it longer does not toggle it again until the
   * cursor leaves it (or holds nothing) and comes back.
   */
  settledKey: string | null
  nextOrder: number
}

/** The tuning `stepAcquisition` reads; `SNAP_TRACKING` by default. */
export interface AcquisitionLimits {
  acquireDwellMs: number
  maxAcquired: number
  /** The hold that releases an acquired point; absent: `acquireDwellMs`. */
  releaseDwellMs?: number
  /** A point closer than this to another acquired point is not acquired, mm; absent: no limit. */
  minSpacingMm?: number
}

export const EMPTY_ACQUISITION: AcquisitionState = Object.freeze({
  acquired: Object.freeze([]) as readonly AcquiredPoint[],
  pending: null,
  settledKey: null,
  nextOrder: 0,
})

/** What the cursor holds now. */
export interface AcquireCandidate {
  key: string
  point: Point2
  /** The segment end's extension, when the point ends exactly one segment (see `acquireCandidate`). */
  extension?: SnapExtension
}

/** Glyphs of points that stay put under the cursor; nearest, tangent and perpendicular move with it. */
const ACQUIRABLE_GLYPHS: ReadonlySet<SnapGlyph> = new Set<SnapGlyph>([
  'endpoint',
  'midpoint',
  'center',
  'quadrant',
  'intersection',
])

/** Prefix of the keys of crossings with acquired lines; mirrors `ACQUIRED_CROSSING_KEY_PREFIX`. */
const TRACKING_CROSSING_PREFIX = 'acquired-x:'

/** Key prefix of the chain being drawn in a sketch tool (`draftChainTargets`, prefix `current`). */
const DRAWING_SEGMENT_PREFIX = 'current:'

/** Segments of the chain being drawn (`draftChainTargets`); skipped at a shared end. */
const isDrawingSegment = (segment: SnapSegmentTarget) =>
  segment.key.startsWith(DRAWING_SEGMENT_PREFIX)

/**
 * The snapped point of the last inference when it has a glyph that can be acquired, else null.
 * Construction snaps have no glyph, and a crossing of acquired lines is derived from points already
 * held, so neither can be acquired. With `targets`, an endpoint that ends exactly one segment also
 * carries that segment's extension (`segmentEndExtension`); without them it carries none.
 */
export function acquireCandidate(
  inference: CorePointInference,
  targets?: SnapTargets | null,
): AcquireCandidate | null {
  const { glyph, targetKey } = inference
  if (!glyph || !targetKey || !ACQUIRABLE_GLYPHS.has(glyph)) return null
  if (targetKey.startsWith(TRACKING_CROSSING_PREFIX)) return null
  const point = { ...inference.point }
  // Nearby targets (a linked design's) ending at the point count as the lists' do.
  const extension =
    glyph === 'endpoint' && targets
      ? segmentEndExtension(point, withNearbyTargets(targets, point, EPS))
      : null
  return extension ? { key: targetKey, point, extension } : { key: targetKey, point }
}

/**
 * The extension past `point` when it ends exactly one segment target that offers a nearest point
 * (real geometry): straight segments give their outward direction, arcs their circle, half-ellipses
 * nothing. An end shared by two segments (a chain vertex, a corner) is ambiguous and gives nothing,
 * unless one of the two belongs to the chain being drawn: that one is skipped. Two providers of the
 * same segment count once.
 */
export function segmentEndExtension(point: Point2, targets: SnapTargets): SnapExtension | null {
  const ending: SnapSegmentTarget[] = []
  for (const segment of targets.segments) {
    if (segment.nearest === false || distance(segment.start, segment.end) <= EPS) continue
    if (distance(segment.start, point) > EPS && distance(segment.end, point) > EPS) continue
    const same = ending.some(
      (other) =>
        JSON.stringify(other.curve ?? null) === JSON.stringify(segment.curve ?? null) &&
        ((distance(other.start, segment.start) <= EPS && distance(other.end, segment.end) <= EPS) ||
          (!other.curve &&
            distance(other.start, segment.end) <= EPS &&
            distance(other.end, segment.start) <= EPS)),
    )
    if (!same) ending.push(segment)
  }
  let chosen = ending.length === 1 ? ending[0] : null
  if (ending.length === 2) {
    const others = ending.filter((segment) => !isDrawingSegment(segment))
    if (others.length === 1) chosen = others[0]
  }
  return chosen ? extensionOf(chosen, distance(chosen.end, point) <= EPS) : null
}

/** The extension past one end of `segment` (`atEnd`: past `end`, else past `start`). */
function extensionOf(segment: SnapSegmentTarget, atEnd: boolean): SnapExtension | null {
  const { start, end, curve } = segment
  if (!curve) {
    const outward = atEnd ? sub(end, start) : sub(start, end)
    const size = length(outward)
    return size > EPS ? { direction: { x: outward.x / size, y: outward.y / size } } : null
  }
  if (curve.kind !== 'arc') return null
  const arc = arcGeometry(start, end, curve.bulge)
  if (!arc) return null
  return {
    center: arc.center,
    radiusMm: arc.radius,
    startAngle: atEnd ? arc.endAngle : arc.startAngle,
    // Past the end the arc runs on in its own sense; past the start, in the opposite one.
    ccw: atEnd === arc.sweep > 0,
    gap: Math.max(0, 2 * Math.PI - Math.abs(arc.sweep)),
  }
}

/** How long a point is held to toggle it: an acquired one is released, another one acquired. */
const dwellOf = (
  held: boolean,
  limits: Pick<AcquisitionLimits, 'acquireDwellMs' | 'releaseDwellMs'>,
): number => (held ? (limits.releaseDwellMs ?? limits.acquireDwellMs) : limits.acquireDwellMs)

/**
 * One step: a new key starts `pending`; the same key held for its dwell toggles it (acquire, or
 * release if already acquired) and clears `pending`; null, or a point too close to another acquired
 * one (`minSpacingMm`), clears `pending`. Returns `state` itself when nothing changes, so a caller's
 * state setter can skip the render.
 */
export function stepAcquisition(
  state: AcquisitionState,
  hovered: AcquireCandidate | null,
  nowMs: number,
  limits: AcquisitionLimits = SNAP_TRACKING,
): AcquisitionState {
  if (!hovered)
    return state.pending || state.settledKey ? { ...state, pending: null, settledKey: null } : state
  if (hovered.key === state.settledKey) return state
  const held = state.acquired.some((point) => point.key === hovered.key)
  const { minSpacingMm } = limits
  if (
    !held &&
    minSpacingMm !== undefined &&
    state.acquired.some((point) => distance(point.point, hovered.point) < minSpacingMm)
  )
    return state.pending || state.settledKey ? { ...state, pending: null, settledKey: null } : state
  if (state.pending?.key !== hovered.key)
    return {
      ...state,
      pending: {
        key: hovered.key,
        point: { ...hovered.point },
        sinceMs: nowMs,
        ...(hovered.extension ? { extension: hovered.extension } : {}),
      },
      settledKey: null,
    }
  if (nowMs - state.pending.sinceMs < dwellOf(held, limits)) return state
  let acquired: readonly AcquiredPoint[]
  let nextOrder = state.nextOrder
  if (held) acquired = state.acquired.filter((point) => point.key !== hovered.key)
  else {
    const added = [
      ...state.acquired,
      {
        key: hovered.key,
        point: { ...hovered.point },
        order: nextOrder++,
        ...(hovered.extension ? { extension: hovered.extension } : {}),
      },
    ]
    const limit = Math.max(1, Math.floor(limits.maxAcquired))
    acquired = [...added].sort((a, b) => a.order - b.order).slice(-limit)
  }
  return { acquired, pending: null, settledKey: hovered.key, nextOrder }
}

/** Milliseconds until `pending` completes, or null; the hook schedules its timer from this. */
export function acquisitionDueInMs(
  state: AcquisitionState,
  nowMs: number,
  limits: Pick<AcquisitionLimits, 'acquireDwellMs' | 'releaseDwellMs'> = SNAP_TRACKING,
): number | null {
  const { pending } = state
  if (!pending) return null
  const held = state.acquired.some((point) => point.key === pending.key)
  return Math.max(0, pending.sinceMs + dwellOf(held, limits) - nowMs)
}

/** No acquired points: tool or session end, a view or plane change, Escape. */
export function clearAcquisition(): AcquisitionState {
  return EMPTY_ACQUISITION
}
