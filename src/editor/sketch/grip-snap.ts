/**
 * Snapping of the sketch grips beyond the plain point inference: which targets a moving item may
 * use (never its own), and the snap of a move kept to one direction (a Normal, X or Y move),
 * through the shared one-dimensional snap (`snapScalar`).
 */
import {
  NUMERIC_TOLERANCE_MM as EPS,
  snapRadius,
  SNAP_RELEASE_FACTOR,
} from '../../config/editor-policy'
import { chainSegments, closestPointOnCurve, type SketchChain } from '../../geometry/sketch'
import { curveSnapPoints } from '../../geometry/sketch/curves'
import {
  addScaled,
  cross,
  distance,
  dot,
  length,
  midpoint,
  type Point2,
  pointSegmentDistance,
  sub,
} from '../../geometry/vec2'
import {
  type InferenceGuide,
  inTrackingReach,
  type ResolvedSnapSettings,
  type ScalarSnapCandidate,
  snapScalar,
  type SnapGlyph,
  type SnapPointTarget,
  type SnapSegmentTarget,
  type SnapTargets,
  withNearbyTargets,
} from '../snap'
import type { SnapSketchPointer } from './chain-tool'
import type { SketchPointInference, SketchSnapHold } from './sketch-inference'

/** `targets` with only the points and segments kept, its view and nearby query included. */
function filterTargets(
  targets: SnapTargets,
  point: (target: SnapPointTarget) => boolean,
  segment: (target: SnapSegmentTarget) => boolean,
): SnapTargets {
  const { nearby } = targets
  return {
    ...targets,
    points: targets.points.filter(point),
    segments: targets.segments.filter(segment),
    ...(nearby
      ? {
          nearby: (at: Point2, radiusMm: number) => {
            const found = nearby(at, radiusMm)
            return {
              points: found.points.filter(point),
              segments: found.segments.filter(segment),
            }
          },
        }
      : {}),
  }
}

/**
 * Consumer targets may include the edited chains themselves; a grip must not attract to its own
 * starting position or to segments through it (adjacent or, for midpoints, the split or bent one).
 */
export const awayFromGrip = (targets: SnapTargets, origin: Point2): SnapTargets =>
  filterTargets(
    targets,
    (target) => distance(target.point, origin) > EPS,
    (target) =>
      target.curve
        ? closestPointOnCurve({ start: target.start, end: target.end, curve: target.curve }, origin)
            .distance > EPS
        : pointSegmentDistance(origin, target.start, target.end) > EPS,
  )

/** `targets` without those of the moving vertices (chain id → vertex ids) and their segments. */
export function stillTargets(
  targets: SnapTargets,
  chains: readonly SketchChain[],
  moving: ReadonlyMap<string, ReadonlySet<string>>,
): SnapTargets {
  const ends: Point2[] = []
  // A curve with a moving end changes: its center, quadrants and fit points are no targets.
  const curvePoints: Point2[] = []
  for (const chain of chains) {
    const ids = moving.get(chain.id)
    if (!ids) continue
    ends.push(...chain.vertices.filter((vertex) => ids.has(vertex.id)))
    for (const segment of chainSegments(chain)) {
      if (!segment.curve || (!ids.has(segment.startVertexId) && !ids.has(segment.endVertexId)))
        continue
      const { center, quadrants, fitPoints } = curveSnapPoints(segment)
      curvePoints.push(...(center ? [center] : []), ...quadrants, ...(fitPoints ?? []))
    }
  }
  const off = (point: Point2, taken: readonly Point2[]) =>
    taken.every((other) => distance(point, other) > EPS)
  return filterTargets(
    targets,
    (target) => off(target.point, ends) && off(target.point, curvePoints),
    (target) => off(target.start, ends) && off(target.end, ends),
  )
}

/** What a snapped one-direction move holds on to. */
interface AlongTarget {
  at: Point2
  guide: InferenceGuide['kind'] | null
  glyph: SnapGlyph | null
  provenance: SketchPointInference['provenance']
}

export interface AlongSnap {
  inference: SketchPointInference
  /** The signed travel along the direction. */
  value: number
  /** The target the move runs through, null when nothing snapped. */
  on: Point2 | null
}

/**
 * The travel of a move from `origin` kept to the unit `direction`, snapped: a point near the
 * pointer first, then tracking points (ordinary ones within the tracking reach, the sketch's own
 * anywhere on screen) and segments the move lands on. `line`: a line perpendicular to `direction`
 * moves, so it lands on parallel segments; otherwise a point moves and lands where its path crosses
 * a segment. `pointer.input` is where the origin would be without the lock.
 */
export function snapAlong(args: {
  origin: Point2
  direction: Point2
  line: boolean
  pointer: SnapSketchPointer
  targets: SnapTargets
  settings: ResolvedSnapSettings
  hold: SketchSnapHold
}): AlongSnap {
  const { origin, direction, pointer, settings } = args
  const { input } = pointer
  const raw = dot(sub(input, origin), direction)
  const radiusMm = settings.master ? snapRadius(pointer.mmPerPixel) : 0
  const targets = withNearbyTargets(args.targets, input, radiusMm * SNAP_RELEASE_FACTOR)
  const previousKey = args.hold.targetKey
  const near: ScalarSnapCandidate<AlongTarget>[] = []
  const far: ScalarSnapCandidate<AlongTarget>[] = []
  const offer = (
    list: typeof near,
    candidate: Omit<ScalarSnapCandidate<AlongTarget>, 'value' | 'data'>,
    data: AlongTarget,
  ) => {
    const value = dot(sub(data.at, origin), direction)
    if (Math.abs(value) > EPS) list.push({ ...candidate, value, data })
  }
  const underPointer = (
    key: string,
    at: Point2,
    glyph: SnapGlyph,
    relevance: SnapPointTarget['relevance'],
  ) => {
    const gap = distance(at, input)
    if (gap <= radiusMm * (key === previousKey ? SNAP_RELEASE_FACTOR : 1))
      offer(
        near,
        { key, kind: glyph, rank: gap, relevance },
        { at, guide: 'alignment', glyph, provenance: 'endpoint' },
      )
  }
  for (const target of targets.points) {
    if (!target.alignOnly)
      underPointer(target.key, target.point, target.kind ?? 'endpoint', target.relevance)
    if ((target.align || target.alignOnly) && inTrackingReach(target, targets.view, input))
      offer(
        far,
        {
          key: `align:${target.key}`,
          kind: 'alignment',
          rank: distance(target.point, input),
          relevance: target.relevance,
        },
        {
          at: target.point,
          guide: 'alignment',
          glyph: null,
          provenance: 'alignment',
        },
      )
  }
  for (const source of pointer.acquired ?? [])
    offer(
      far,
      {
        key: `acquired:${source.key}`,
        kind: 'alignment',
        rank: distance(source.point, input),
      },
      {
        at: source.point,
        guide: 'alignment',
        glyph: null,
        provenance: 'alignment',
      },
    )
  for (const segment of targets.segments) {
    if (segment.curve || segment.nearest === false) continue
    const axis = sub(segment.end, segment.start),
      size = length(axis)
    if (size <= EPS) continue
    if (segment.midpoint)
      underPointer(
        `${segment.key}:mid`,
        midpoint(segment.start, segment.end),
        'midpoint',
        segment.relevance,
      )
    // The sine of the segment against the direction: 1 square to it, 0 along it.
    const across = cross(direction, axis) / size
    let at: Point2
    if (args.line) {
      if (Math.abs(dot(direction, axis)) > 1e-9 * size) continue
      at =
        distance(segment.start, input) <= distance(segment.end, input) ? segment.start : segment.end
      if (
        !segment.infinite &&
        !inTrackingReach({ point: nearestOn(segment, axis, size, input) }, targets.view, input)
      )
        continue
    } else {
      if (Math.abs(across) <= 1e-9) continue
      const along = cross(direction, sub(origin, segment.start)) / (across * size)
      if (!segment.infinite && (along < -EPS / size || along > 1 + EPS / size)) continue
      at = addScaled(segment.start, axis, along)
      if (!inTrackingReach({ point: at }, targets.view, input)) continue
    }
    offer(
      far,
      {
        key: segment.key,
        kind: 'nearest',
        rank: distance(at, input),
        relevance: segment.relevance,
      },
      {
        at,
        guide: args.line ? 'alignment' : null,
        glyph: args.line ? null : 'nearest',
        provenance: 'segment',
      },
    )
  }
  const snapOf = (candidates: typeof near) =>
    snapScalar({ value: raw, radiusMm, candidates, settings, previousKey })
  const real = snapOf(near)
  const { value, candidate } = real.candidate ? real : snapOf(far)
  const target = candidate?.data ?? null
  const point = addScaled(origin, direction, value)
  // A move along X or Y takes its target's coordinate without rounding.
  if (target && direction.y === 0) point.x = target.at.x
  if (target && direction.x === 0) point.y = target.at.y
  const there = !!target && distance(target.at, point) <= EPS
  return {
    value,
    on: target?.at ?? null,
    inference: {
      point,
      connection: there && target.provenance !== 'alignment',
      guides:
        candidate && target?.guide && !there
          ? [
              {
                start: { ...target.at },
                end: { ...point },
                kind: target.guide,
                sourceId: candidate.key,
              },
            ]
          : [],
      targetKey: candidate?.key ?? null,
      provenance: target?.provenance ?? 'none',
      glyph: there ? target.glyph : null,
      hold: { targetKey: candidate?.key ?? null, directionKey: null },
      direction: null,
    },
  }
}

const nearestOn = (segment: SnapSegmentTarget, axis: Point2, size: number, point: Point2) =>
  addScaled(
    segment.start,
    axis,
    Math.max(0, Math.min(1, dot(sub(point, segment.start), axis) / (size * size))),
  )

/**
 * A release at the last inferred location can accept the exact proposal shown
 * to the user. Dynamic providers may change even when the cursor stands still.
 */
export function sameGripSample(previous: SnapSketchPointer | undefined, next: SnapSketchPointer) {
  if (!previous || previous.ownInView || next.ownInView) return false
  const a = previous.targets,
    b = next.targets
  if (a.nearby || b.nearby || a.acceptsPoint || b.acceptsPoint) return false
  return (
    previous.input.x === next.input.x &&
    previous.input.y === next.input.y &&
    previous.mmPerPixel === next.mmPerPixel &&
    previous.snap === next.snap &&
    previous.acquired === next.acquired &&
    a.points === b.points &&
    a.segments === b.segments &&
    a.weightBandMm === b.weightBandMm &&
    a.view?.mmPerPx === b.view?.mmPerPx &&
    a.view?.viewport.min.x === b.view?.viewport.min.x &&
    a.view?.viewport.min.y === b.view?.viewport.min.y &&
    a.view?.viewport.max.x === b.view?.viewport.max.x &&
    a.view?.viewport.max.y === b.view?.viewport.max.y
  )
}
