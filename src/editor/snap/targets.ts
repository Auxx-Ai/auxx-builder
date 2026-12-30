/**
 * Snap-target builders for consumer-provided sketch geometry. Physical model targets come from a
 * separate view adapter (`src/editor/sketch-view-targets.ts`) so the snap and sketch engines stay
 * free of model-record imports.
 */
import type { Point2 } from '../../geometry/vec2'
import type { SketchVertex } from '../../model/sketch'
import { chainSegments, type SketchChain } from '../../geometry/sketch'
import { curveSnapPoints, type SketchCurve } from '../../geometry/sketch/curves'
import type { SnapPointTarget, SnapSegmentTarget, SnapTargets } from './inference'

export const EMPTY_SNAP_TARGETS: SnapTargets = Object.freeze({
  points: [],
  segments: [],
}) as SnapTargets

export interface ChainTargetOptions {
  /** Key namespace, for example 'detail-line' or 'session'. Keys are `<prefix>:<chainId>:…`. */
  prefix: string
  /** Vertices to omit (for example the vertex being dragged). */
  excludeVertexIds?: ReadonlySet<string>
  /** Segments touching an excluded vertex are omitted too (default true). */
  excludeAdjacentSegments?: boolean
  /** Whether Pick lines may copy these segments (default true). */
  pickable?: boolean
  /** The points' tracking reach (`SnapPointTarget.reach`): `view` for the open sketch's own chains. */
  reach?: 'view'
}

/**
 * The point targets of a curved segment keyed `<key>:…`: its center (`center`, aligned) and its
 * quadrant points (`quadrant`; an arc's points at 0°, 90°, 180° and 270° within its sweep, a
 * half-ellipse's apex), and a spline's fit points (`endpoint`, aligned, keyed `…:f<n>`). Its midpoint and nearest point come from the segment target's `curve`.
 */
export function curvePointTargets(
  key: string,
  segment: { start: Point2; end: Point2; curve: SketchCurve },
  reach?: 'view',
): SnapPointTarget[] {
  const snap = curveSnapPoints(segment)
  const tracks = { align: true, ...(reach ? { reach } : {}) }
  return [
    ...(snap.center
      ? [
          {
            key: `${key}:center`,
            point: snap.center,
            kind: 'center' as const,
            ...tracks,
          },
        ]
      : []),
    ...snap.quadrants.map((point, index) => ({
      key: `${key}:q${index}`,
      point,
      kind: 'quadrant' as const,
    })),
    // A spline's fit points snap as its vertices do (endpoint class, aligned; SPL9).
    ...(snap.fitPoints ?? []).map((point, index) => ({
      key: `${key}:f${index}`,
      point,
      kind: 'endpoint' as const,
      ...tracks,
    })),
  ]
}

/**
 * Vertices (aligned point targets), segment midpoints and nearest points for sketch chains; a
 * curved segment also offers its center and quadrant points and carries its curve.
 */
export function chainSnapTargets(
  chains: readonly Pick<SketchChain, 'id' | 'vertices' | 'closed'>[],
  options: ChainTargetOptions,
): SnapTargets {
  const points: SnapPointTarget[] = []
  const segments: SnapSegmentTarget[] = []
  const excluded = options.excludeVertexIds ?? new Set<string>()
  for (const chain of chains) {
    for (const vertex of chain.vertices)
      if (!excluded.has(vertex.id))
        points.push({
          key: `${options.prefix}:${chain.id}:v:${vertex.id}`,
          point: { x: vertex.x, y: vertex.y },
          align: true,
          ...(options.reach ? { reach: options.reach } : {}),
        })
    for (const segment of chainSegments(chain)) {
      if (
        options.excludeAdjacentSegments !== false &&
        (excluded.has(segment.startVertexId) || excluded.has(segment.endVertexId))
      )
        continue
      const key = `${options.prefix}:${chain.id}:s:${segment.startVertexId}`
      const start = { x: segment.start.x, y: segment.start.y },
        end = { x: segment.end.x, y: segment.end.y }
      segments.push({
        key,
        sourceId: key,
        start,
        end,
        ...(segment.curve ? { curve: { ...segment.curve } } : {}),
        midpoint: true,
        projections: false,
        equalSpan: false,
        pickable: options.pickable !== false,
      })
      if (segment.curve)
        points.push(...curvePointTargets(key, { start, end, curve: segment.curve }, options.reach))
    }
  }
  return { points, segments }
}

/** Earlier vertices of the chain being drawn (not pickable; they attract, and align across the view). */
export function draftChainTargets(vertices: readonly SketchVertex[]): SnapTargets {
  return chainSnapTargets([{ id: 'draft', vertices: [...vertices], closed: false }], {
    prefix: 'current',
    pickable: false,
    reach: 'view',
  })
}

/**
 * Loose segments given as point pairs, for example consumer edges without vertex identity; a
 * curved edge (`curve`) also offers its center and quadrant points.
 */
export function edgeSnapTargets(
  edges: readonly {
    key: string
    start: Point2
    end: Point2
    pickable?: boolean
    curve?: SketchCurve
  }[],
): SnapTargets {
  return {
    points: edges.flatMap((edge) =>
      edge.curve
        ? curvePointTargets(edge.key, { start: edge.start, end: edge.end, curve: edge.curve })
        : [],
    ),
    segments: edges.map((edge) => ({
      key: edge.key,
      sourceId: edge.key,
      start: { ...edge.start },
      end: { ...edge.end },
      ...(edge.curve ? { curve: { ...edge.curve } } : {}),
      midpoint: true,
      projections: false,
      equalSpan: false,
      pickable: edge.pickable !== false,
    })),
  }
}

/**
 * `targets` with its nearby targets near `point` (`SnapTargets.nearby`, within `radiusMm`) added to
 * its lists, and no `nearby` left: what one inference at `point` reads. `targets` itself when it
 * has no `nearby`.
 */
export function withNearbyTargets(
  targets: SnapTargets,
  point: Point2,
  radiusMm: number,
): SnapTargets {
  if (!targets.nearby) return targets
  const { nearby, ...rest } = targets
  const found = nearby(point, radiusMm)
  if (!found.points.length && !found.segments.length) return rest
  const accepts = targets.acceptsPoint
  return {
    ...rest,
    points: [
      ...targets.points,
      ...(accepts ? found.points.filter((target) => accepts(target.point)) : found.points),
    ],
    segments: [...targets.segments, ...found.segments],
  }
}

export function mergeSnapTargets(...sets: (SnapTargets | null | undefined)[]): SnapTargets {
  const predicates = sets.flatMap((set) => (set?.acceptsPoint ? [set.acceptsPoint] : []))
  const queries = sets.flatMap((set) => (set?.nearby ? [set.nearby] : []))
  // The view of the first set that carries one; the widest prominence band.
  const view = sets.find((set) => set?.view)?.view
  const weightBandMm = Math.max(0, ...sets.map((set) => set?.weightBandMm ?? 0))
  return {
    ...(view ? { view } : {}),
    ...(weightBandMm ? { weightBandMm } : {}),
    ...(predicates.length
      ? { acceptsPoint: (point: Point2) => predicates.every((accepts) => accepts(point)) }
      : {}),
    ...(queries.length
      ? {
          nearby:
            queries.length === 1
              ? queries[0]
              : (point: Point2, radiusMm: number) => {
                  const found = queries.map((query) => query(point, radiusMm))
                  return {
                    points: found.flatMap((each) => each.points),
                    segments: found.flatMap((each) => each.segments),
                  }
                },
        }
      : {}),
    points: sets
      .flatMap((set) => set?.points ?? [])
      .filter((target) => predicates.every((accepts) => accepts(target.point))),
    segments: sets.flatMap((set) => set?.segments ?? []),
  }
}

/**
 * Drops point targets at the position of an earlier point target and segment targets with the
 * same ends as an earlier segment (either direction), keeping the first, so two providers of the
 * same geometry (for example DI model edges and section rectangles) offer each place once. A
 * tracking-only point (`alignOnly`) never takes the place of an ordinary one, whichever comes
 * first: the ordinary target is kept, and it sends the dropped point's tracking lines (`align`).
 * Of two that track, the kept one takes the wider `reach`.
 */
export function uniqueSnapTargets(targets: SnapTargets, toleranceMm = 1e-6): SnapTargets {
  const tracks = (target: SnapPointTarget) => !!(target.align || target.alignOnly)
  const cell = (p: Point2) => `${Math.round(p.x / toleranceMm)},${Math.round(p.y / toleranceMm)}`
  const kept = new Map<string, SnapPointTarget>()
  for (const target of targets.points) {
    const key = cell(target.point)
    const held = kept.get(key)
    if (!held) kept.set(key, target)
    else if (held.alignOnly && !target.alignOnly) kept.set(key, { ...target, align: true })
    else if (target.alignOnly && !held.alignOnly && !held.align)
      kept.set(key, { ...held, align: true })
    // The wider reach of either stays, with the tracking lines it is for.
    const wide = [held, target].some((each) => each?.reach === 'view' && tracks(each))
    const now = kept.get(key)!
    if (wide && !(now.reach === 'view' && tracks(now)))
      kept.set(key, {
        ...now,
        reach: 'view',
        ...(now.alignOnly ? {} : { align: true }),
      })
  }
  // In the order given, each kept target at the place of its own entry.
  const points = targets.points.flatMap((target) => {
    const held = kept.get(cell(target.point))
    return held?.key === target.key ? [held] : []
  })
  const seenSegments = new Set<string>()
  const segments = targets.segments.filter((target) => {
    const a = cell(target.start),
      b = cell(target.end)
    // A curve is the same geometry only with the same curve walked the same way (the two arcs of
    // a circle share both ends).
    const curve = target.curve
    const key = curve ? `${a}|${b}|${JSON.stringify(curve)}` : a < b ? `${a}|${b}` : `${b}|${a}`
    if (seenSegments.has(key)) return false
    seenSegments.add(key)
    return true
  })
  return {
    ...(targets.view ? { view: targets.view } : {}),
    ...(targets.weightBandMm ? { weightBandMm: targets.weightBandMm } : {}),
    ...(targets.acceptsPoint ? { acceptsPoint: targets.acceptsPoint } : {}),
    ...(targets.nearby ? { nearby: targets.nearby } : {}),
    points,
    segments,
  }
}
