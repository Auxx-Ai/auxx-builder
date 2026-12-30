/**
 * Shared transient point inference for drawing tools (walls, sketch chains, rectangles, grips).
 * Extracted from wall drawing's `inferWallPoint`; it is record-independent and works in any 2D
 * plane (physical XY or section u/Z). It creates no saved relationship or lock. Settings-aware
 * callers go through `inferSnapPoint` (`./point-inference`); `kinds` switches candidate families.
 *
 * Candidate priorities (lower wins, then the previously held target, then distance, then key): 0
 *   point targets (endpoints, corners, vertices, intersections, centers, midpoints) 1 nearest point
 *   on a segment target 2 construction/alignment lines intersected with the drawing ray 3
 *   equal-span/equal-length points along the drawing ray Scores for priorities 0–1 use the raw
 *   input; 2–3 use the direction-constrained input. A Weak target's point and nearest-point
 *   candidates rank after priorities 0–1 and before 2 (`SnapSegmentTarget.weak`). At one priority
 *   and an equal score an acquired tracking line (`acquired:`) wins, even over the held key.
 *   Acquired points add tracking lines at the angle increment and their crossings with each other,
 *   with automatic lines and with straight segments. An acquired segment end adds its extension
 *   (Extension snap, priority 2) and the extension's crossings.
 */
import { addScaled, cross, distance, dot, length, sub, type Point2 } from '../../geometry/vec2'
import {
  EDGE_LOCK_TOLERANCE_MM,
  NUMERIC_TOLERANCE_MM as EPS,
  SNAP_TRACKING,
} from '../../config/editor-policy'
import { SNAP_VIEW_RANKING, type SnapGlyph, type SnapKind } from './settings'
import type { AcquiredPoint, SnapExtension } from './acquisition'
import {
  closestPointOnCurve,
  curveMidpoint,
  curveTangentPoints,
  type SketchCurve,
} from '../../geometry/sketch/curves'
import {
  ACQUIRED_CROSSING_KEY_PREFIX,
  type Candidate,
  chooseCandidate,
  coincideMm,
  inViewport,
  isShortEdge,
  SEGMENT_CROSSING_KEY_PREFIX,
  viewScopedTargets,
  weakRank,
} from './inference-ranking'

export { ACQUIRED_CROSSING_KEY_PREFIX, SEGMENT_CROSSING_KEY_PREFIX } from './inference-ranking'

/**
 * Relevance class of a target: `high` the active level's model elements, gridlines and reference
 * planes; `normal` links, CAD underlays and other levels' elements the view shows; `low` the beyond
 * band. A class snaps only when no target of a higher class lies within the radius (fallback, never
 * removed); Tab still reaches every candidate. Absent: `high`.
 */
export type SnapRelevance = 'high' | 'normal' | 'low'

/**
 * What the canvas shows: the visible plan rectangle in the targets' frame and the scale. Automatic
 * tracking reads only sources inside `viewport` and within `trackingReachPx` of the cursor; short
 * edges are judged in pixels. Absent: no view (every source tracks, no pixel floors), as before.
 */
export interface SnapViewScope {
  viewport: { min: Point2; max: Point2 }
  mmPerPx: number
}

export interface SnapPointTarget {
  /** Relevance class (`SnapRelevance`). Absent: `high`. */
  relevance?: SnapRelevance
  /** Stable, unique key; used for release hysteresis. */
  key: string
  point: Point2
  /**
   * What the point is, which picks its snap kind switch and glyph (default 'endpoint').
   * `perpendicular`: the foot of a perpendicular from the drawing start (the PDF provider).
   */
  kind?: Extract<
    SnapKind,
    'endpoint' | 'midpoint' | 'intersection' | 'center' | 'quadrant' | 'perpendicular'
  >
  /** Offer horizontal/vertical alignment through this point (sketch-plane axes). */
  align?: boolean
  /**
   * `view`: its tracking lines reach any distance inside the viewport, not only `trackingReachPx`
   * (the open sketch's own nodes). Absent: the ordinary reach.
   */
  reach?: 'view'
  /**
   * A tracking-only point (TU-SNAP-3, TU-SNAP-5): it never attracts by itself (no priority 0
   * candidate, no glyph, and `kind` is not read), it only sends its horizontal and vertical tracking
   * lines, with or without `align`. Those lines are ordinary automatic lines: keys
   * `align:<key>:h|v`, priority 2, switched by the `alignment` kind, the master switch (radius
   * zero) and `automatic`, and they stay horizontal and vertical under every angle rule (only
   * acquired lines follow the increment). Where both lines of one such point are the nearest of
   * their axis, their crossing (the point itself) is offered as the construction point
   * `align:<key>:v+<key>:h` with both guides, which then have no length; an ordinary point offers
   * no such crossing because it attracts as a point.
   *
   * Acquired points (snap tracking): such a point cannot be acquired, since acquiring needs a
   * snapped point with a glyph (`acquireCandidate`). Its lines cross acquired lines and acquired
   * extensions (Extension snap) like every automatic line (`acquired-x:` crossings, `intersection`
   * glyph); it carries no extension of its own. It does not own its position: a crossing of
   * segments, acquired lines or extensions that falls on it is still offered, and an ordinary
   * point target at the same position attracts as usual. `uniqueSnapTargets` keeps the ordinary
   * target of such a position, which then sends the tracking lines as well.
   */
  alignOnly?: boolean
  /**
   * Prominence for the tie-break (`SnapTargets.weightBandMm`; the PDF provider's snap relevance):
   * higher wins among candidates of one priority within the band. Absent: 0.
   */
  weight?: number
  /** A Weak family reference: it attracts only when nothing stronger is near (`SnapSegmentTarget.weak`). */
  weak?: boolean
}

export interface SnapSegmentTarget {
  /** Relevance class (`SnapRelevance`) of every candidate on it. Absent: `high`. */
  relevance?: SnapRelevance
  /** Stable, unique key of the nearest-point candidate. */
  key: string
  /** Source identity used in derived keys and guides (`projection:<sourceId>:…`, `span:<sourceId>`). */
  sourceId: string
  start: Point2
  end: Point2
  /**
   * A curved sketch segment from `start` to `end` (sketch curves). Its nearest point and midpoint
   * lie on the curve, an arc offers its tangent points from a fixed drawing start (`tangent`), and
   * the straight-line candidates (construction lines, equal spans, the parallel guide) are not
   * offered. Absent: straight.
   */
  curve?: SketchCurve
  /**
   * The segment stands for its whole infinite line (a reference line of the family editor, whose
   * `start` and `end` are only its drawn ends): the nearest point is the foot on the line, past
   * the ends too, and crossings with other segment targets are taken anywhere along it. Its ends
   * and midpoint are not geometry: leave `midpoint` and `projections` off.
   */
  infinite?: boolean
  /** Offer the nearest point on the segment (default true). */
  nearest?: boolean
  /** Offer the midpoint as a point target (default false). */
  midpoint?: boolean
  /** Offer construction lines through both ends, parallel/perpendicular to the segment (default true). */
  projections?: boolean
  /**
   * Equal-length points along the drawing ray: 'aligned' only when the ray is parallel or
   * perpendicular to the segment (wall behavior), 'any' in every direction (default 'aligned').
   */
  equalSpan?: 'aligned' | 'any' | false
  /** Contributes the "parallel to the current ray" helper guide (default true). */
  parallelGuide?: boolean
  /** Pick lines may copy this edge (ignored by inference). */
  pickable?: boolean
  /**
   * Pick walls may copy this segment (a wall's exterior face) as an edge locked to this wall (ignored by
   * inference; the engine treats the id as opaque).
   */
  lockWallId?: string
  /**
   * Pick walls: the wall body's reach left and right of the segment's start → end direction (the
   * wall's face offsets), so the cursor anywhere over the wall picks it (ignored by inference).
   */
  lockReach?: { leftMm: number; rightMm: number }
  /**
   * Pick walls: a part of the wall's face, between two neighbouring junctions, that its whole face
   * also covers. Tab offers it by itself; a chain of walls joins whole faces only (ignored by
   * inference).
   */
  lockSpan?: true
  /**
   * Offer crossings with other segments, acquired lines and extensions (default true; false: a
   * short stroke of the PDF's drawing, which offers its nearest point only).
   */
  crossings?: boolean
  /** Tie-break weight of its nearest point, midpoint and tangents (`SnapPointTarget.weight`). */
  weight?: number
  /**
   * Segments of one group offer no crossing with each other (an element's own family references,
   * `<id>:ref`). Absent: crosses every other segment.
   */
  crossingGroup?: string
  /**
   * The element the segment belongs to: a segment of a `crossingGroup` does not cross another
   * segment of its own element either, its geometry included (R6: a family reference crosses
   * other elements only; the element's corners come from its geometry). Absent: no element.
   */
  crossingOwner?: string
  /**
   * A Weak family reference (tier 3): its candidates (its nearest point, midpoint and tangents, and
   * every crossing with it) rank after every other point and nearest-point candidate (priorities 0
   * and 1), so it wins only when nothing stronger lies within the radius; it still ranks before
   * construction candidates (priorities 2 and 3).
   */
  weak?: boolean
}

export interface SnapTargets {
  /** The view the targets were read for (`SnapViewScope`); absent: no view scope. */
  view?: SnapViewScope
  /** View-local candidate visibility (for example an annotation crop); never saved. */
  acceptsPoint?: (point: Point2) => boolean
  points: SnapPointTarget[]
  segments: SnapSegmentTarget[]
  /**
   * The prominence tie-break: among candidates of the winner's priority whose score lies within
   * this of the winner's, the one of the highest `weight` wins (a crossing weighs as the lighter of
   * its two segments; construction candidates 0), unless the winner is the held target. Absent or
   * 0: no tie-break (the builder).
   */
  weightBandMm?: number
  /**
   * Targets found by a spatial query near the cursor (a linked design's points and edges, from its
   * package's grid): asked once per inference with the cursor and the release radius, and only the
   * few it returns take part in that inference (`withNearbyTargets`). Kept out of `points` and
   * `segments`, so a whole linked design never joins the linear edge scan. Absent: none.
   */
  nearby?: (point: Point2, radiusMm: number) => Pick<SnapTargets, 'points' | 'segments'>
}

export type InferenceGuideKind =
  | 'parallel'
  | 'perpendicular'
  | 'endpoint'
  | 'equal-span'
  | 'alignment'
  | 'direction'
  /** Extension snap: from an acquired segment end to the snapped point past it (drawn like `alignment`). */
  | 'extension'

export interface InferenceGuide {
  start: Point2
  end: Point2
  kind: InferenceGuideKind
  sourceId: string
}

export type InferenceProvenance =
  | 'endpoint'
  | 'midpoint'
  | 'segment'
  | 'alignment'
  | 'direction'
  | 'none'

export interface CorePointInference {
  point: Point2
  /** True for point and nearest-segment snaps (priority < 2). */
  connection: boolean
  guides: InferenceGuide[]
  targetKey: string | null
  provenance: InferenceProvenance
  /** Glyph drawn around the snapped point; null for construction snaps, which show their guides. */
  glyph: SnapGlyph | null
  /**
   * Every candidate within the radius in rank order, the winner first (Tab cycles them; demoted
   * relevance classes included). Each has no `alternatives` of its own. Absent when snapping found
   * nothing.
   */
  alternatives?: readonly Omit<CorePointInference, 'alternatives'>[]
}

export interface CoreInferenceInput {
  input: Point2
  radiusMm: number
  start: Point2 | null
  /** Drawing direction from `start` (any length), or null when the direction is free. */
  ray: Point2 | null
  /** `input` constrained to the ray (or `input` itself when free). */
  directed: Point2
  previousTargetKey: string | null
  /** Radius multiplier for the previously held target (`SNAP_RELEASE_FACTOR` for every tool). */
  releaseFactor: number
  /** The held target yields to one nearer by more than this; absent: to none in the radius. */
  holdMarginMm?: number
  /** Extra acceptance test applied to candidates when `start` is set. */
  accepts: (point: Point2) => boolean
  targets: SnapTargets
  /** Candidate families switched off by the user; omitted or missing kinds are on. */
  kinds?: Partial<Record<SnapKind, boolean>>
  /** Acquired tracking points of this tool run (none when omitted). */
  acquired?: readonly AcquiredPoint[]
  /**
   * Unit directions of the lines through each acquired point, in the sketch plane: the tool's angle
   * increment rays, or +X and +Y (the default) without one. Opposite rays give one line.
   */
  acquiredDirections?: readonly Point2[]
  /** Horizontal/vertical tracking through every `align` point (default true); acquired lines stay. */
  automatic?: boolean
  /** Extension snap: the longest arc extension, degrees (default `SNAP_TRACKING.extensionArcMaxDeg`). */
  extensionArcMaxDeg?: number
  /**
   * Construction candidates (priorities 2 and 3, scored against `directed`) must also lie within
   * this of the raw `input` (from a start with an attract angle, `directed` can lie far from the
   * cursor). Absent: no such limit.
   */
  constructionReachMm?: number
  /**
   * Keep an attracted `ray`: an edge's nearest point off the ray is not offered, so an edge the line
   * only passes near cannot turn it. Points still win, as does an edge that `start` lies on (tracing
   * it). Default false.
   */
  keepRay?: boolean
}

/** Adds one candidate (the core's collector, handed to each kind of candidate below). */
type CandidateSink = (
  point: Point2,
  key: string,
  priority: number,
  provenance: InferenceProvenance,
  guides?: InferenceGuide[],
  fixedScore?: number,
  glyph?: SnapGlyph | null,
) => void

/** `String.prototype.localeCompare` without arguments, built once (the same order). */
const KEY_ORDER = new Intl.Collator()

/** The record-independent inference core; `inferWallPoint` is a thin wall adapter over it. */
export function inferPointCore(args: CoreInferenceInput): CorePointInference {
  // The view's short-edge floors (S5); the same targets without a view.
  const scoped = viewScopedTargets(args.targets)
  if (scoped !== args.targets) args = { ...args, targets: scoped }
  const { input, start, ray, directed, previousTargetKey, targets } = args
  const on = (kind: SnapKind) => args.kinds?.[kind] !== false
  const candidates: Candidate[] = []
  const radius = Number.isFinite(args.radiusMm) ? Math.max(0, args.radiusMm) : 0
  function candidate(
    point: Point2,
    key: string,
    priority: number,
    provenance: InferenceProvenance,
    guides: InferenceGuide[] = [],
    fixedScore?: number,
    glyph: SnapGlyph | null = null,
  ) {
    if (args.targets.acceptsPoint && !args.targets.acceptsPoint(point)) return
    if (start && (!args.accepts(point) || distance(start, point) <= EPS)) return
    if (
      priority >= 2 &&
      args.constructionReachMm !== undefined &&
      distance(point, input) > args.constructionReachMm
    )
      return
    const score = distance(point, priority < 2 ? input : directed)
    const limit = radius * (key === previousTargetKey ? args.releaseFactor : 1)
    // A fixed score marks a candidate whose caller already checked each constituent limit.
    if (radius > 0 && (fixedScore !== undefined || score <= limit))
      candidates.push({
        point,
        key,
        priority,
        provenance,
        glyph,
        guides,
        score: fixedScore ?? score,
      })
  }
  // `keepRay`: whether an edge's nearest point would turn the line off its ray.
  const turnsOff = (point: Point2, startOffEdgeMm: () => number) =>
    !!args.keepRay &&
    !!start &&
    !!ray &&
    Math.abs(cross(ray, sub(point, start))) > EDGE_LOCK_TOLERANCE_MM * length(ray) &&
    startOffEdgeMm() > EDGE_LOCK_TOLERANCE_MM
  for (const target of targets.points) {
    // A tracking-only point offers its lines (`alignmentCandidates`), never itself.
    if (target.alignOnly) continue
    const kind = target.kind ?? 'endpoint'
    if (on(kind)) candidate(target.point, target.key, 0, 'endpoint', [], undefined, kind)
  }
  for (const segment of targets.segments) {
    const a = segment.start,
      b = segment.end
    const axis = sub(b, a),
      size = length(axis),
      relative = sub(input, a)
    if (size <= EPS) continue
    if (segment.curve) {
      // A short edge offers no tangents (S5).
      curveCandidates(
        segment,
        segment.curve,
        input,
        isShortEdge(segment) ? null : start,
        on,
        (point, key, priority, ...rest) => {
          const curve = { start: a, end: b, curve: segment.curve }
          if (
            priority === 1 &&
            turnsOff(point, () => distance(start!, closestPointOnCurve(curve, start!).point))
          )
            return
          candidate(point, key, priority, ...rest)
        },
      )
      continue
    }
    if (segment.midpoint && on('midpoint'))
      candidate(
        { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
        `${segment.key}:mid`,
        0,
        'midpoint',
        [],
        undefined,
        'midpoint',
      )
    if (segment.nearest !== false && on('nearest')) {
      const t = alongSegment(segment, (relative.x * axis.x + relative.y * axis.y) / (size * size))
      let projected = { x: a.x + t * axis.x, y: a.y + t * axis.y }
      if (start && ray) {
        // The nearest point projection can carry tiny perpendicular rounding.
        // Intersect the exact supported drawing ray with the receiving span so
        // the point handed to strict topology has the same physical direction.
        const den = cross(ray, axis)
        if (Math.abs(den) > EPS) {
          const along = cross(sub(a, start), axis) / den
          const receiving = cross(sub(a, start), ray) / den
          if (along > EPS && (segment.infinite || (receiving >= 0 && receiving <= 1))) {
            projected = addScaled(start, ray, along)
          }
        }
      }
      const startOffEdge = () => {
        const from = sub(start!, a)
        const at = alongSegment(segment, (from.x * axis.x + from.y * axis.y) / (size * size))
        return distance(start!, addScaled(a, axis, at))
      }
      if (!turnsOff(projected, startOffEdge))
        candidate(projected, segment.key, 1, 'segment', [], undefined, 'nearest')
    }
    if (!start) continue
    if (!ray) {
      // Free direction: equal length along the current cursor direction.
      if (segment.equalSpan === 'any' && on('equal-length')) {
        const toward = sub(input, start),
          reach = length(toward)
        if (reach > EPS) {
          const point = {
            x: start.x + (toward.x * size) / reach,
            y: start.y + (toward.y * size) / reach,
          }
          candidate(point, `span:${segment.sourceId}`, 3, 'alignment', [
            { start: { ...a }, end: { ...b }, kind: 'equal-span', sourceId: segment.sourceId },
            { start: { ...start }, end: point, kind: 'equal-span', sourceId: segment.sourceId },
          ])
        }
      }
      continue
    }
    // Endpoint construction lines meet the current supported drawing ray.
    if (segment.projections !== false)
      for (const [index, p] of [a, b].entries())
        for (const kind of ['parallel', 'perpendicular'] as const) {
          if (!on(kind)) continue
          const helper = kind === 'parallel' ? axis : { x: -axis.y, y: axis.x },
            den = cross(ray, helper)
          if (Math.abs(den) <= EPS) continue
          const along = cross(sub(p, start), helper) / den
          if (along <= EPS) continue
          const point = addScaled(start, ray, along)
          candidate(point, `projection:${segment.sourceId}:${index}:${kind}`, 2, 'alignment', [
            { start: { ...p }, end: point, kind, sourceId: segment.sourceId },
          ])
        }
    // Equal spans help complete rectangles, including diagonal rectangles.
    const equal = on('equal-length') ? (segment.equalSpan ?? 'aligned') : false
    if (
      equal === 'any' ||
      (equal === 'aligned' &&
        (Math.abs(cross(ray, axis)) <= EPS * size ||
          Math.abs(ray.x * axis.x + ray.y * axis.y) <= EPS * size))
    ) {
      const norm = length(ray),
        point = { x: start.x + (ray.x * size) / norm, y: start.y + (ray.y * size) / norm }
      candidate(point, `span:${segment.sourceId}`, 3, 'alignment', [
        { start: { ...a }, end: { ...b }, kind: 'equal-span', sourceId: segment.sourceId },
        { start: { ...start }, end: point, kind: 'equal-span', sourceId: segment.sourceId },
      ])
    }
  }
  if (on('intersection')) crossingCandidates(args, radius, candidate)
  if (on('alignment')) alignmentCandidates(args, candidate)
  if (on('alignment') && on('intersection')) acquiredCrossingCandidates(args, radius, candidate)
  if (on('extension')) {
    extensionCandidates(args, candidate)
    if (on('intersection')) extensionCrossingCandidates(args, radius, on('alignment'), candidate)
  }
  const acquiredLine = (key: string) => Number(key.startsWith(ACQUIRED_LINE_KEY_PREFIX))
  // Each candidate's rank read once: the sort asks it per comparison.
  const weakRankOf = weakRank(targets)
  const ranks = new Map<Candidate, number>()
  const rank = (chosen: Candidate) => {
    let value = ranks.get(chosen)
    if (value === undefined) ranks.set(chosen, (value = weakRankOf(chosen)))
    return value
  }
  // At one score a segment's geometry wins over a family reference lying on it.
  const references = new Set(
    targets.segments.flatMap((segment) =>
      segment.crossingGroup !== undefined ? [segment.key] : [],
    ),
  )
  const reference = (key: string) => Number(references.has(key))
  // Held only against near equals: with a finger's reach another corner may lie under it.
  const held = candidates.find((candidate) => candidate.key === previousTargetKey)
  const margin = args.holdMarginMm
  const yields =
    !!held &&
    margin !== undefined &&
    candidates.some((c) => rank(c) === rank(held) && c.score < held.score - margin)
  const heldKey = yields ? null : previousTargetKey
  candidates.sort(
    (a, b) =>
      rank(a) - rank(b) ||
      (Math.abs(a.score - b.score) <= EPS ? acquiredLine(b.key) - acquiredLine(a.key) : 0) ||
      (Math.abs(a.score - b.score) <= EPS ? reference(a.key) - reference(b.key) : 0) ||
      Number(b.key === heldKey) - Number(a.key === heldKey) ||
      a.score - b.score ||
      KEY_ORDER.compare(a.key, b.key),
  )
  const { winner, alternatives } = chooseCandidate(candidates, targets, radius, heldKey, rank)
  const parallel: InferenceGuide[] = []
  if (start && ray && on('parallel'))
    for (const segment of targets.segments) {
      if (segment.parallelGuide === false || segment.curve) continue
      const a = segment.start,
        b = segment.end
      if (Math.abs(cross(ray, sub(b, a))) <= EPS * Math.max(1, distance(a, b))) {
        parallel.push({
          start: { ...a },
          end: { ...b },
          kind: 'parallel',
          sourceId: segment.sourceId,
        })
        break
      }
    }
  const result = (chosen: Candidate): Omit<CorePointInference, 'alternatives'> => ({
    point: { ...chosen.point },
    // A crossing with an acquired line connects to nothing: it may lie in empty space, and a
    // segment it meets may be a face or member that a wall must not join.
    connection: chosen.priority < 2 && !chosen.key.startsWith(ACQUIRED_CROSSING_KEY_PREFIX),
    guides: [...chosen.guides, ...parallel],
    targetKey: chosen.key,
    provenance: chosen.provenance,
    glyph: chosen.glyph,
  })
  if (winner) return { ...result(winner), alternatives: alternatives.map(result) }
  return {
    point: directed,
    connection: false,
    guides: parallel,
    targetKey: null,
    provenance: start ? 'direction' : 'none',
    glyph: null,
  }
}

/**
 * The candidates of a curved segment: its midpoint on the curve, the nearest point on the curve and,
 * from a fixed drawing start, the tangent points of an arc (priority 0, as point targets).
 */
function curveCandidates(
  target: SnapSegmentTarget,
  curve: SketchCurve,
  input: Point2,
  start: Point2 | null,
  on: (kind: SnapKind) => boolean,
  candidate: CandidateSink,
) {
  const segment = { start: target.start, end: target.end, curve }
  if (target.midpoint && on('midpoint'))
    candidate(curveMidpoint(segment), `${target.key}:mid`, 0, 'midpoint', [], undefined, 'midpoint')
  if (start && on('tangent'))
    curveTangentPoints(segment, start).forEach((tangent, index) =>
      candidate(
        tangent.point,
        `${target.key}:tan${index}`,
        0,
        'endpoint',
        [],
        undefined,
        'tangent',
      ),
    )
  if (target.nearest !== false && on('nearest'))
    candidate(
      closestPointOnCurve(segment, input).point,
      target.key,
      1,
      'segment',
      [],
      undefined,
      'nearest',
    )
}

/** A station along a segment target as a fraction of it: within its ends, unless it is infinite. */
const alongSegment = (segment: SnapSegmentTarget, t: number) =>
  segment.infinite ? t : Math.max(0, Math.min(1, t))

/** Whether a point target that attracts lies at `point`; a tracking-only point owns no position. */
const owned = (targets: SnapTargets, point: Point2) => ownedTest(targets)(point)

/** Cell of the `owned` index (at least `EPS`, so a lookup reads at most 2 × 2 cells). */
const OWNED_CELL = Math.max(EPS, 1e-3)
const ownedTests = new WeakMap<SnapTargets, (point: Point2) => boolean>()

/**
 * `owned` for `targets`, its attracting points hashed once per targets object (a crossing scan
 * asks once per pair of nearby segments): the same answer as a scan of every point.
 */
function ownedTest(targets: SnapTargets): (point: Point2) => boolean {
  const kept = ownedTests.get(targets)
  if (kept) return kept
  const test = ownershipTest(targets, null)
  ownedTests.set(targets, test)
  return test
}

/**
 * Whether an attracting point of `targets` lies within `EPS` of a point; with `near`, asked only of
 * points within `near.reach` of `near.center` (only the targets that may lie there are hashed).
 */
function ownershipTest(
  targets: SnapTargets,
  near: { center: Point2; reach: number } | null,
): (point: Point2) => boolean {
  const cells = new Map<string, Point2[]>()
  // A box around the disk the asked points lie in, widened by the tolerance and a margin.
  const box = near ? near.reach + EPS + OWNED_CELL : Infinity
  const cx = near?.center.x ?? 0,
    cy = near?.center.y ?? 0
  for (const target of targets.points) {
    if (target.alignOnly) continue
    const { x, y } = target.point
    // A point off the finite plane is at no finite point's distance.
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue
    if (near && !(Math.abs(x - cx) <= box && Math.abs(y - cy) <= box)) continue
    const key = `${Math.floor(x / OWNED_CELL)},${Math.floor(y / OWNED_CELL)}`
    const list = cells.get(key)
    if (list) list.push(target.point)
    else cells.set(key, [target.point])
  }
  return (point: Point2) => {
    if (!cells.size || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return false
    const i0 = Math.floor((point.x - EPS) / OWNED_CELL),
      i1 = Math.floor((point.x + EPS) / OWNED_CELL)
    const j0 = Math.floor((point.y - EPS) / OWNED_CELL),
      j1 = Math.floor((point.y + EPS) / OWNED_CELL)
    for (let i = i0; i <= i1; i++)
      for (let j = j0; j <= j1; j++) {
        const list = cells.get(`${i},${j}`)
        if (list && list.some((other) => distance(other, point) <= EPS)) return true
      }
    return false
  }
}

/** Fewer segments near the cursor than this: every pair is asked, without `crossingPartners`. */
const PARTNER_GRID_MIN = 48
/** Cells across the box around the cursor, and the most a segment may cover before spilling. */
const PARTNER_CELLS = 32
const PARTNER_MAX_CELLS = PARTNER_CELLS * 4

/**
 * For the `n` segments near `center` (`numbers`: start, direction and length of each), which later
 * ones each may cross within `reach` of it, in order: those whose clipped parts inside a somewhat
 * wider circle (inflated by `margin`) share a grid cell. Traversing each clipped segment along its
 * major axis keeps diagonal 30° isometric edges in the grid instead of filling their AABB and
 * spilling into `wide`. A crossing within `reach` lies on both parts, so none is left out. Null
 * when a segment is not finite.
 */
function crossingPartners(
  numbers: Float64Array,
  infinite: readonly boolean[],
  center: Point2,
  reach: number,
): ((i: number) => ArrayLike<number>) | null {
  const n = infinite.length
  const circle = reach * 1.25
  const margin = reach * 0.01
  const cell = (2 * circle) / PARTNER_CELLS
  if (!(cell > 0) || !Number.isFinite(cell)) return null
  const pad = Math.max(margin / cell, 1e-6)
  const clampCell = (value: number) => Math.max(0, Math.min(PARTNER_CELLS - 1, value))
  const cells: number[][] = Array.from({ length: PARTNER_CELLS * PARTNER_CELLS }, () => [])
  /** Segments covering too many cells (extreme cases): partners of every other. */
  const wide: number[] = []
  const isWide = new Uint8Array(n)
  /** Each segment's visited grid cell indices, packed as `[segStart[i]..segStart[i + 1])`. */
  const segCells: number[] = []
  const segStart = new Int32Array(n + 1)
  const visited: number[] = []
  for (let i = 0; i < n; i++) {
    segStart[i] = segCells.length
    const size = numbers[i * 5 + 4]
    const dx = numbers[i * 5 + 2] / size,
      dy = numbers[i * 5 + 3] / size
    const x = numbers[i * 5] - center.x,
      y = numbers[i * 5 + 1] - center.y
    // The distance along the segment nearest the center, and to the circle on either side of it.
    const middle = -(x * dx + y * dy)
    const offX = x + middle * dx,
      offY = y + middle * dy
    const half = Math.sqrt(circle * circle - offX * offX - offY * offY)
    const from = infinite[i] ? middle - half : Math.max(0, middle - half),
      to = infinite[i] ? middle + half : Math.min(size, middle + half)
    const x0 = x + from * dx,
      y0 = y + from * dy,
      x1 = x + to * dx,
      y1 = y + to * dy
    if (!Number.isFinite(x0 + y0 + x1 + y1)) return null
    const gx0 = (x0 + circle) / cell,
      gy0 = (y0 + circle) / cell,
      gx1 = (x1 + circle) / cell,
      gy1 = (y1 + circle) / cell
    const gdx = gx1 - gx0,
      gdy = gy1 - gy0
    visited.length = 0
    let overflow = false
    if (Math.abs(gdx) >= Math.abs(gdy)) {
      const sx0 = gdx >= 0 ? gx0 : gx1,
        sy0 = gdx >= 0 ? gy0 : gy1
      const sx1 = gdx >= 0 ? gx1 : gx0,
        sy1 = gdx >= 0 ? gy1 : gy0
      const sdx = sx1 - sx0,
        sdy = sy1 - sy0
      const cMin = clampCell(Math.floor(sx0 - pad)),
        cMax = clampCell(Math.floor(sx1 + pad))
      for (let c = cMin; c <= cMax && !overflow; c++) {
        const tLo = sdx > 0 ? Math.min(1, Math.max(0, (c - pad - sx0) / sdx)) : 0
        const tHi = sdx > 0 ? Math.max(0, Math.min(1, (c + 1 + pad - sx0) / sdx)) : 1
        const ya = sy0 + tLo * sdy,
          yb = sy0 + tHi * sdy
        const r0 = clampCell(Math.floor(Math.min(ya, yb) - pad)),
          r1 = clampCell(Math.floor(Math.max(ya, yb) + pad))
        for (let r = r0; r <= r1; r++) {
          visited.push(r * PARTNER_CELLS + c)
          if (visited.length > PARTNER_MAX_CELLS) {
            overflow = true
            break
          }
        }
      }
    } else {
      const sx0 = gdy >= 0 ? gx0 : gx1,
        sy0 = gdy >= 0 ? gy0 : gy1
      const sx1 = gdy >= 0 ? gx1 : gx0,
        sy1 = gdy >= 0 ? gy1 : gy0
      const sdx = sx1 - sx0,
        sdy = sy1 - sy0
      const rMin = clampCell(Math.floor(sy0 - pad)),
        rMax = clampCell(Math.floor(sy1 + pad))
      for (let r = rMin; r <= rMax && !overflow; r++) {
        const tLo = sdy > 0 ? Math.min(1, Math.max(0, (r - pad - sy0) / sdy)) : 0
        const tHi = sdy > 0 ? Math.max(0, Math.min(1, (r + 1 + pad - sy0) / sdy)) : 1
        const xa = sx0 + tLo * sdx,
          xb = sx0 + tHi * sdx
        const c0 = clampCell(Math.floor(Math.min(xa, xb) - pad)),
          c1 = clampCell(Math.floor(Math.max(xa, xb) + pad))
        for (let c = c0; c <= c1; c++) {
          visited.push(r * PARTNER_CELLS + c)
          if (visited.length > PARTNER_MAX_CELLS) {
            overflow = true
            break
          }
        }
      }
    }
    if (overflow) {
      wide.push(i)
      isWide[i] = 1
      continue
    }
    for (let k = 0; k < visited.length; k++) {
      const idx = visited[k]
      cells[idx].push(i)
      segCells.push(idx)
    }
  }
  segStart[n] = segCells.length
  const all = wide.length ? Int32Array.from({ length: n }, (_, i) => i) : null
  const seen = new Int32Array(n).fill(-1)
  const scratch: number[] = []
  let wideCursor = 0
  let lastI = -1
  return (i) => {
    if (isWide[i]) return all!.subarray(i + 1)
    if (i <= lastI) wideCursor = 0
    lastI = i
    while (wideCursor < wide.length && wide[wideCursor] <= i) wideCursor++
    scratch.length = 0
    for (let k = wideCursor; k < wide.length; k++) {
      const j = wide[k]
      seen[j] = i
      scratch.push(j)
    }
    const end = segStart[i + 1]
    for (let p = segStart[i]; p < end; p++)
      for (const j of cells[segCells[p]])
        if (j > i && seen[j] !== i) {
          seen[j] = i
          scratch.push(j)
        }
    return scratch.sort((a, b) => a - b)
  }
}

/**
 * The crossings of two straight segment targets near the input (priority 0, `intersection` glyph):
 * only segments that offer a nearest point (construction-only segments such as the previous
 * segment are left out), each within the snap radius of the input (the release factor for the
 * held crossing's segments), crossing strictly inside both (anywhere along an `infinite` one). A
 * crossing where a point target
 * already lies is left to that target (gridline intersections, corners). Two segments of one
 * `crossingGroup` (an element's own family references) do not cross.
 */
function crossingCandidates(args: CoreInferenceInput, radius: number, candidate: CandidateSink) {
  if (radius <= 0) return
  const { input, targets } = args
  const held = args.previousTargetKey?.startsWith(SEGMENT_CROSSING_KEY_PREFIX)
    ? args.previousTargetKey.slice(SEGMENT_CROSSING_KEY_PREFIX.length).split('|')
    : []
  const reach = (key: string) => radius * (held.includes(key) ? args.releaseFactor : 1)
  // The farthest a crossing may lie from the input and still be offered (`candidate` takes a
  // priority-0 candidate within the radius, the release radius for the held one): a crossing
  // beyond it is skipped before the ownership test, as `candidate` would drop it.
  const farthest = radius * Math.max(1, args.releaseFactor)
  // Each nearby segment's start, direction and length, read once into flat arrays rather than
  // once per pair (a dense Isometric view has a thousand segments near the cursor).
  const near: SnapSegmentTarget[] = []
  const axes: Point2[] = []
  const numbers: number[] = []
  for (const segment of targets.segments) {
    if (segment.curve || segment.nearest === false || segment.crossings === false) continue
    const axis = sub(segment.end, segment.start),
      size = length(axis)
    if (size <= EPS) continue
    const relative = sub(input, segment.start)
    const t = alongSegment(segment, (relative.x * axis.x + relative.y * axis.y) / (size * size))
    if (distance(input, addScaled(segment.start, axis, t)) > reach(segment.key)) continue
    near.push(segment)
    axes.push(axis)
    numbers.push(segment.start.x, segment.start.y, axis.x, axis.y, size)
  }
  const n = near.length
  const eps = EPS
  let ownedHere: ((point: Point2) => boolean) | undefined
  const at = Float64Array.from(numbers)
  const infinite = near.map((segment) => !!segment.infinite)
  const partners = n >= PARTNER_GRID_MIN ? crossingPartners(at, infinite, input, farthest) : null
  // Strictly inside a segment of length `size` (`value * size > EPS && (1 - value) * size > EPS`).
  for (let i = 0; i < n; i++) {
    const ax = at[i * 5],
      ay = at[i * 5 + 1],
      ux = at[i * 5 + 2],
      uy = at[i * 5 + 3],
      lu = at[i * 5 + 4]
    const aInfinite = infinite[i]
    const later = partners?.(i)
    const count = later ? later.length : n - i - 1
    for (let index = 0; index < count; index++) {
      const j = later ? later[index] : i + 1 + index
      const k = j * 5
      const vx = at[k + 2],
        vy = at[k + 3],
        lv = at[k + 4]
      // `cross(u, v)`: parallel segments do not cross.
      const denominator = ux * vy - uy * vx
      if (Math.abs(denominator) <= eps * lu * lv) continue
      const ox = at[k] - ax,
        oy = at[k + 1] - ay
      // `cross(b.start - a.start, v | u) / denominator`.
      const t = (ox * vy - oy * vx) / denominator
      // An infinite line is crossed anywhere along it; the other segment still strictly inside.
      if (!aInfinite && !(t * lu > eps && (1 - t) * lu > eps)) continue
      const s = (ox * uy - oy * ux) / denominator
      if (!infinite[j] && !(s * lv > eps && (1 - s) * lv > eps)) continue
      const a = near[i],
        b = near[j]
      // One element's own family references do not cross each other (R6).
      if (a.crossingGroup !== undefined && a.crossingGroup === b.crossingGroup) continue
      // Nor their element's geometry: a family reference crosses other elements only (R6).
      if (
        (a.crossingGroup !== undefined || b.crossingGroup !== undefined) &&
        a.crossingOwner !== undefined &&
        a.crossingOwner === b.crossingOwner
      )
        continue
      const point = addScaled(a.start, axes[i], t)
      const from = distance(point, input)
      if (!(from <= farthest)) continue
      // Beyond the radius only the held crossing is offered (`candidate`).
      if (!(from <= radius) && held.length <= 2 && !(held.includes(a.key) && held.includes(b.key)))
        continue
      // Within `farthest` of the input: only the point targets near it can lie there.
      ownedHere ??= ownershipTest(targets, { center: input, reach: farthest })
      if (ownedHere(point)) continue
      const [first, second] = a.key < b.key ? [a.key, b.key] : [b.key, a.key]
      candidate(
        point,
        `${SEGMENT_CROSSING_KEY_PREFIX}${first}|${second}`,
        0,
        'endpoint',
        [],
        undefined,
        'intersection',
      )
    }
  }
}

/** Prefix of the key of a tracking line through an acquired point (`acquired:<key>:<deg>`). */
export const ACQUIRED_LINE_KEY_PREFIX = 'acquired:'

/** A tracking line: through `point` along the unit `direction`; `key` names it in crossing keys. */
interface TrackingLine {
  key: string
  point: Point2
  direction: Point2
  /** Guide source of a guide drawn from `point` (`acquired:<key>` or the aligned target's key). */
  sourceId: string
  /** `point` attracts as a point (an acquired point or an ordinary target, not a tracking-only one). */
  ownsPoint: boolean
}

/**
 * Whether the crossing at `point` of lines through `sources` is left to one of them (S2): a line
 * does not cross within `coincideMm` of its own point when that point attracts by itself.
 */
const nearOwnPoint = (
  point: Point2,
  coincide: number,
  ...sources: { point: Point2; ownsPoint: boolean }[]
) => sources.some((source) => source.ownsPoint && distance(source.point, point) <= coincide)

const AXES: readonly Point2[] = [
  { x: 1, y: 0 },
  { x: 0, y: 1 },
]

/**
 * The lines through each acquired point: one per direction, opposite directions giving one line,
 * keyed by the line's angle in [0°, 180°).
 */
function acquiredLines(args: CoreInferenceInput): TrackingLine[] {
  const acquired = args.acquired ?? []
  if (!acquired.length) return []
  const directions: { direction: Point2; degrees: number }[] = []
  for (const raw of args.acquiredDirections?.length ? args.acquiredDirections : AXES) {
    const size = length(raw)
    if (!(size > EPS)) continue
    const direction = { x: raw.x / size, y: raw.y / size }
    if (directions.some((other) => Math.abs(cross(other.direction, direction)) <= EPS)) continue
    let degrees = (Math.atan2(direction.y, direction.x) * 180) / Math.PI
    degrees = ((degrees % 180) + 180) % 180
    // Round away float noise so a key stays stable between pointer events.
    degrees = Math.round(degrees * 1e6) / 1e6
    directions.push({ direction, degrees: degrees === 180 ? 0 : degrees })
  }
  return acquired.flatMap((source) =>
    directions.map(({ direction, degrees }) => ({
      key: `${ACQUIRED_LINE_KEY_PREFIX}${source.key}:${degrees}`,
      point: source.point,
      direction,
      sourceId: `${ACQUIRED_LINE_KEY_PREFIX}${source.key}`,
      ownsPoint: true,
    })),
  )
}

/**
 * Point targets that send automatic horizontal/vertical tracking lines (none with
 * `automatic: false`): `align` points and tracking-only (`alignOnly`) points. With a view (S1),
 * only those inside its viewport and within `trackingReachPx` of the cursor (`inTrackingReach`).
 */
function automaticSources(args: CoreInferenceInput): SnapPointTarget[] {
  if (args.automatic === false) return []
  const sources = args.targets.points.filter((target) => target.align || target.alignOnly)
  const { view } = args.targets
  return view ? sources.filter((target) => inTrackingReach(target, view, args.input)) : sources
}

/**
 * Whether a tracking source lies where its lines reach the cursor at `input`: inside the view's
 * viewport, and within `trackingReachPx` unless its `reach` is the whole view. Always without a view.
 */
export const inTrackingReach = (
  source: Pick<SnapPointTarget, 'point' | 'reach'>,
  view: SnapViewScope | undefined,
  input: Point2,
): boolean =>
  !view ||
  (inViewport(view.viewport, source.point) &&
    (source.reach === 'view' ||
      distance(source.point, input) <= SNAP_VIEW_RANKING.trackingReachPx * view.mmPerPx))

/**
 * The automatic tracking lines (`align:<key>:h|v`) of `automaticSources`. With a view, lines of one
 * axis that coincide are one line, through the source nearest the cursor (S1).
 */
function automaticLines(args: CoreInferenceInput): TrackingLine[] {
  const lines = automaticSources(args).flatMap((target) =>
    AXES.map((direction, index) => ({
      key: `align:${target.key}:${index ? 'v' : 'h'}`,
      point: target.point,
      direction,
      sourceId: target.key,
      ownsPoint: !target.alignOnly,
    })),
  )
  if (!args.targets.view) return lines
  const nearest = new Map<string, TrackingLine>()
  for (const line of lines) {
    const offset = line.direction.x ? line.point.y : line.point.x
    const slot = `${line.direction.x ? 'h' : 'v'}:${Math.round(offset / EPS)}`
    const held = nearest.get(slot)
    if (!held || distance(line.point, args.input) < distance(held.point, args.input))
      nearest.set(slot, line)
  }
  return [...nearest.values()]
}

/**
 * Horizontal/vertical alignment through point targets flagged `align` (sketch tools only), and the
 * lines through acquired points at the angle increment.
 */
function alignmentCandidates(args: CoreInferenceInput, candidate: CandidateSink) {
  const { start, ray, directed } = args
  const aligned = automaticSources(args)
  const acquired = acquiredLines(args)
  if (!aligned.length && !acquired.length) return
  const view = args.targets.view
  const coincide = coincideMm(
    args.targets,
    Number.isFinite(args.radiusMm) ? Math.max(0, args.radiusMm) : 0,
  )
  const radius = Number.isFinite(args.radiusMm) ? Math.max(0, args.radiusMm) : 0
  const limit = (key: string) => radius * (key === args.previousTargetKey ? args.releaseFactor : 1)
  const guide = (from: Point2, to: Point2, key: string): InferenceGuide => ({
    start: { ...from },
    end: { ...to },
    kind: 'alignment',
    sourceId: key,
  })
  if (start && ray) {
    for (const line of acquired) {
      const den = cross(ray, line.direction)
      if (Math.abs(den) <= EPS) continue
      const along = cross(sub(line.point, start), line.direction) / den
      if (along <= EPS) continue
      const point = addScaled(start, ray, along)
      candidate(point, line.key, 2, 'alignment', [guide(line.point, point, line.sourceId)])
    }
    for (const line of automaticLines(args)) {
      const den = cross(ray, line.direction)
      if (Math.abs(den) <= EPS) continue
      const along = cross(sub(line.point, start), line.direction) / den
      if (along <= EPS) continue
      const point = addScaled(start, ray, along)
      candidate(point, line.key, 2, 'alignment', [guide(line.point, point, line.sourceId)])
    }
    return
  }
  // Free direction: project onto every acquired line in reach.
  for (const line of acquired) {
    const along =
      (directed.x - line.point.x) * line.direction.x +
      (directed.y - line.point.y) * line.direction.y
    const point = addScaled(line.point, line.direction, along)
    candidate(point, line.key, 2, 'alignment', [guide(line.point, point, line.sourceId)])
  }
  // Free direction: project onto horizontal/vertical lines; combine the best of each axis.
  let bestH: { target: SnapPointTarget; offset: number } | null = null
  let bestV: { target: SnapPointTarget; offset: number } | null = null
  // With a view, of lines equally near the nearer source wins (S1); without, the first.
  const closer = (
    offset: number,
    target: SnapPointTarget,
    best: { target: SnapPointTarget; offset: number } | null,
  ) =>
    !best ||
    (view
      ? offset < best.offset - EPS ||
        (offset <= best.offset + EPS &&
          distance(target.point, args.input) < distance(best.target.point, args.input))
      : offset < best.offset)
  for (const target of aligned) {
    const dy = Math.abs(directed.y - target.point.y),
      dx = Math.abs(directed.x - target.point.x)
    if (dy <= limit(`align:${target.key}:h`) && closer(dy, target, bestH))
      bestH = { target, offset: dy }
    if (dx <= limit(`align:${target.key}:v`) && closer(dx, target, bestV))
      bestV = { target, offset: dx }
  }
  if (bestH) {
    const point = { x: directed.x, y: bestH.target.point.y }
    candidate(point, `align:${bestH.target.key}:h`, 2, 'alignment', [
      guide(bestH.target.point, point, bestH.target.key),
    ])
  }
  if (bestV) {
    const point = { x: bestV.target.point.x, y: directed.y }
    candidate(point, `align:${bestV.target.key}:v`, 2, 'alignment', [
      guide(bestV.target.point, point, bestV.target.key),
    ])
  }
  // Both lines of one point meet at that point: an ordinary point attracts there by itself, a
  // tracking-only point is offered here.
  const crossing = bestH && bestV && { x: bestV.target.point.x, y: bestH.target.point.y }
  if (
    bestH &&
    bestV &&
    crossing &&
    (bestH.target.key !== bestV.target.key || bestH.target.alignOnly) &&
    // Not within `coincideMm` of either point, which attracts there by itself (S2).
    (bestH.target.key === bestV.target.key ||
      !nearOwnPoint(
        crossing,
        coincide,
        { point: bestH.target.point, ownsPoint: !bestH.target.alignOnly },
        { point: bestV.target.point, ownsPoint: !bestV.target.alignOnly },
      ))
  ) {
    const point = crossing
    // Satisfying both alignments is the most specific construction point.
    candidate(
      point,
      `align:${bestV.target.key}:v+${bestH.target.key}:h`,
      2,
      'alignment',
      [
        guide(bestV.target.point, point, bestV.target.key),
        guide(bestH.target.point, point, bestH.target.key),
      ],
      -1,
    )
  }
}

/**
 * The straight segment targets that offer a nearest point and crossings (construction-only
 * segments such as the previous segment are left out) within `reach` of `input` (anywhere along an
 * `infinite` one, which acquired lines and extensions then cross anywhere along it too). Acquired
 * lines and extensions belong to no `crossingGroup`: they cross every such segment.
 */
function crossableSegmentsNear(targets: SnapTargets, input: Point2, reach: number) {
  return targets.segments.filter((segment) => {
    if (segment.curve || segment.nearest === false || segment.crossings === false) return false
    const axis = sub(segment.end, segment.start),
      size = length(axis)
    if (size <= EPS) return false
    const t = alongSegment(segment, dot(sub(input, segment.start), axis) / (size * size))
    return distance(input, addScaled(segment.start, axis, t)) <= reach
  })
}

/**
 * Offers the crossing of the lines keyed `a` and `b` at `point` (priority 0, key
 * `ACQUIRED_CROSSING_KEY_PREFIX<a>|<b>` in sorted order, `intersection` glyph), unless a point
 * target or an acquired point already lies there.
 */
function acquiredCrossingOffer(args: CoreInferenceInput, candidate: CandidateSink) {
  const sources = (args.acquired ?? []).map((point) => point.point)
  const taken = (point: Point2) =>
    owned(args.targets, point) || sources.some((source) => distance(source, point) <= EPS)
  return (point: Point2, a: string, b: string, guides: InferenceGuide[]) => {
    if (taken(point)) return
    const [first, second] = [a, b].sort()
    candidate(
      point,
      `${ACQUIRED_CROSSING_KEY_PREFIX}${first}|${second}`,
      0,
      'alignment',
      guides,
      undefined,
      'intersection',
    )
  }
}

/**
 * The crossings of acquired lines near the input (priority 0, `intersection` glyph): with each other,
 * with automatic horizontal/vertical lines and with straight segments that offer a nearest point,
 * each within the snap radius of the input (the release factor for the held crossing). Lines of one
 * acquired point meet at that point, and a crossing where a point target or an acquired point
 * already lies is left to it.
 */
function acquiredCrossingCandidates(
  args: CoreInferenceInput,
  radius: number,
  candidate: CandidateSink,
) {
  if (radius <= 0) return
  const { input, targets } = args
  // Only lines within the widest reach can cross within it.
  const reach = radius * Math.max(1, args.releaseFactor)
  const offLine = (line: TrackingLine) => Math.abs(cross(line.direction, sub(input, line.point)))
  const acquired = acquiredLines(args).filter((line) => offLine(line) <= reach)
  if (!acquired.length) return
  const automatic = automaticLines(args).filter((line) => offLine(line) <= reach)
  const coincide = coincideMm(targets, radius)
  const segments = crossableSegmentsNear(targets, input, reach)
  const guide = (line: TrackingLine, point: Point2): InferenceGuide => ({
    start: { ...line.point },
    end: { ...point },
    kind: 'alignment',
    sourceId: line.sourceId,
  })
  const offer = acquiredCrossingOffer(args, candidate)
  // `line` meets the line through `point` along `other` at `line.point + direction * t`, or null.
  const meet = (line: TrackingLine, point: Point2, other: Point2) => {
    const den = cross(line.direction, other)
    if (Math.abs(den) <= EPS * length(other)) return null
    return cross(sub(point, line.point), other) / den
  }
  for (const [index, line] of acquired.entries()) {
    for (const other of [...acquired.slice(index + 1), ...automatic]) {
      if (other.sourceId === line.sourceId) continue
      const t = meet(line, other.point, other.direction)
      if (t === null) continue
      const point = addScaled(line.point, line.direction, t)
      if (nearOwnPoint(point, coincide, line, other)) continue
      offer(point, line.key, other.key, [guide(line, point), guide(other, point)])
    }
    for (const segment of segments) {
      const axis = sub(segment.end, segment.start),
        size = length(axis)
      const t = meet(line, segment.start, axis)
      if (t === null) continue
      const point = addScaled(line.point, line.direction, t)
      const along = dot(sub(point, segment.start), axis) / size
      if (!segment.infinite && (along < -EPS || along > size + EPS)) continue
      if (nearOwnPoint(point, coincide, line)) continue
      offer(point, line.key, segment.key, [guide(line, point)])
    }
  }
}

/** Prefix of the key of an Extension snap past an acquired segment end (`extension:<key>`). */
export const EXTENSION_KEY_PREFIX = 'extension:'

/** One acquired segment end's extension: `kind` straight or arc, `end` the acquired point. */
type ExtensionTrack = {
  key: string
  end: Point2
  /** Guide source: `acquired:<key>`, so the display starts the guide at the `+`. */
  sourceId: string
} & (
  | { kind: 'ray'; direction: Point2 }
  | {
      kind: 'arc'
      center: Point2
      radius: number
      startAngle: number
      /** +1 counterclockwise, −1 clockwise. */
      sense: 1 | -1
      /** The longest sweep past the end, radians. */
      maxSweep: number
    }
)

const TAU = 2 * Math.PI

function extensionTracks(args: CoreInferenceInput): ExtensionTrack[] {
  const maxDeg = args.extensionArcMaxDeg ?? SNAP_TRACKING.extensionArcMaxDeg
  const tracks: ExtensionTrack[] = []
  for (const source of args.acquired ?? []) {
    const extension: SnapExtension | undefined = source.extension
    if (!extension) continue
    const base = {
      key: `${EXTENSION_KEY_PREFIX}${source.key}`,
      end: source.point,
      sourceId: `${ACQUIRED_LINE_KEY_PREFIX}${source.key}`,
    }
    if ('direction' in extension) {
      const size = length(extension.direction)
      if (size > EPS)
        tracks.push({
          ...base,
          kind: 'ray',
          direction: { x: extension.direction.x / size, y: extension.direction.y / size },
        })
      continue
    }
    if (!(extension.radiusMm > EPS)) continue
    // Never as far as the arc's other end: the extension does not close the circle.
    const maxSweep = Math.min(
      (Math.max(0, maxDeg) * Math.PI) / 180,
      extension.gap - EPS / extension.radiusMm,
    )
    if (maxSweep * extension.radiusMm <= EPS) continue
    tracks.push({
      ...base,
      kind: 'arc',
      center: extension.center,
      radius: extension.radiusMm,
      startAngle: extension.startAngle,
      sense: extension.ccw ? 1 : -1,
      maxSweep,
    })
  }
  return tracks
}

/** Whether `point` (on the track's line or circle) lies past the track's end, within its reach. */
function pastEnd(track: ExtensionTrack, point: Point2): boolean {
  if (track.kind === 'ray') return dot(sub(point, track.end), track.direction) > EPS
  const angle = Math.atan2(point.y - track.center.y, point.x - track.center.x)
  const swept = (((track.sense * (angle - track.startAngle)) % TAU) + TAU) % TAU
  return swept * track.radius > EPS && swept <= track.maxSweep + EPS / track.radius
}

/** Parameters `s` where the line `point + direction · s` meets the track's line or circle. */
function trackLineParameters(track: ExtensionTrack, point: Point2, direction: Point2): number[] {
  if (track.kind === 'ray') {
    const den = cross(direction, track.direction)
    if (Math.abs(den) <= EPS * length(direction)) return []
    return [cross(sub(track.end, point), track.direction) / den]
  }
  const offset = sub(point, track.center)
  const a = dot(direction, direction),
    b = 2 * dot(direction, offset),
    c = dot(offset, offset) - track.radius * track.radius
  const discriminant = b * b - 4 * a * c
  if (!(a > 0) || discriminant < 0) return []
  const root = Math.sqrt(discriminant)
  return root === 0 ? [-b / (2 * a)] : [(-b - root) / (2 * a), (-b + root) / (2 * a)]
}

/** Points where two tracks meet (either may still lie before an end; callers check `pastEnd`). */
function trackCrossings(a: ExtensionTrack, b: ExtensionTrack): Point2[] {
  if (a.kind === 'ray')
    return trackLineParameters(b, a.end, a.direction).map((s) => addScaled(a.end, a.direction, s))
  if (b.kind === 'ray') return trackCrossings(b, a)
  const between = sub(b.center, a.center),
    gap = length(between)
  if (gap <= EPS || gap > a.radius + b.radius || gap < Math.abs(a.radius - b.radius)) return []
  const along = (gap * gap + a.radius * a.radius - b.radius * b.radius) / (2 * gap)
  const half = Math.sqrt(Math.max(0, a.radius * a.radius - along * along))
  const foot = addScaled(a.center, between, along / gap)
  const normal = { x: -between.y / gap, y: between.x / gap }
  return half <= EPS ? [foot] : [addScaled(foot, normal, half), addScaled(foot, normal, -half)]
}

/** The point of the track nearest `input` past its end, or null (before the end, outside the sweep). */
function nearestOnTrack(track: ExtensionTrack, input: Point2): Point2 | null {
  if (track.kind === 'ray') {
    const point = addScaled(track.end, track.direction, dot(sub(input, track.end), track.direction))
    return pastEnd(track, point) ? point : null
  }
  const offset = sub(input, track.center),
    size = length(offset)
  if (size <= EPS) return null
  const point = addScaled(track.center, offset, track.radius / size)
  return pastEnd(track, point) ? point : null
}

/**
 * Extension snap (priority 2, key `extension:<key>`, an `extension` guide from the end): the cursor
 * projected onto each acquired end's extension past the end, within the snap radius of it; from a
 * start along a drawing ray, the extension's crossing with the ray.
 */
function extensionCandidates(
  args: CoreInferenceInput,
  candidate: (
    point: Point2,
    key: string,
    priority: number,
    provenance: InferenceProvenance,
    guides?: InferenceGuide[],
  ) => void,
) {
  const { start, ray, directed } = args
  for (const track of extensionTracks(args)) {
    const offer = (point: Point2) =>
      candidate(point, track.key, 2, 'alignment', [
        { start: { ...track.end }, end: { ...point }, kind: 'extension', sourceId: track.sourceId },
      ])
    if (start && ray) {
      for (const s of trackLineParameters(track, start, ray)) {
        const point = addScaled(start, ray, s)
        if (s * length(ray) > EPS && pastEnd(track, point)) offer(point)
      }
      continue
    }
    const point = nearestOnTrack(track, directed)
    if (point) offer(point)
  }
}

/**
 * The crossings of acquired extensions near the input (priority 0, `intersection` glyph, keys
 * `acquired-x:<a>|<b>` like the crossings of acquired lines): with each other, with acquired and
 * automatic tracking lines (when `tracking`, the `alignment` kind) and with straight segments that
 * offer a nearest point, each past the extension's end and within the snap radius of the input. A
 * crossing where a point target or an acquired point already lies is left to it.
 */
function extensionCrossingCandidates(
  args: CoreInferenceInput,
  radius: number,
  tracking: boolean,
  candidate: CandidateSink,
) {
  if (radius <= 0) return
  const { input, targets } = args
  const reach = radius * Math.max(1, args.releaseFactor)
  const tracks = extensionTracks(args).filter((track) => {
    if (track.kind === 'ray') {
      const along = dot(sub(input, track.end), track.direction)
      return along > 0
        ? Math.abs(cross(track.direction, sub(input, track.end))) <= reach
        : distance(input, track.end) <= reach
    }
    return Math.abs(distance(input, track.center) - track.radius) <= reach
  })
  if (!tracks.length) return
  const offLine = (line: TrackingLine) => Math.abs(cross(line.direction, sub(input, line.point)))
  const lines: TrackingLine[] = tracking
    ? [...acquiredLines(args), ...automaticLines(args)].filter((line) => offLine(line) <= reach)
    : []
  const segments = crossableSegmentsNear(targets, input, reach)
  const coincide = coincideMm(targets, radius)
  // The acquired end of a track attracts as a point.
  const own = (track: ExtensionTrack) => ({ point: track.end, ownsPoint: true })
  const guide = (track: ExtensionTrack, point: Point2): InferenceGuide => ({
    start: { ...track.end },
    end: { ...point },
    kind: 'extension',
    sourceId: track.sourceId,
  })
  const offer = acquiredCrossingOffer(args, candidate)
  for (const [index, track] of tracks.entries()) {
    for (const other of tracks.slice(index + 1))
      for (const point of trackCrossings(track, other))
        if (
          pastEnd(track, point) &&
          pastEnd(other, point) &&
          !nearOwnPoint(point, coincide, own(track), own(other))
        )
          offer(point, track.key, other.key, [guide(track, point), guide(other, point)])
    for (const line of lines)
      for (const s of trackLineParameters(track, line.point, line.direction)) {
        const point = addScaled(line.point, line.direction, s)
        if (!pastEnd(track, point) || nearOwnPoint(point, coincide, own(track), line)) continue
        offer(point, track.key, line.key, [
          guide(track, point),
          {
            start: { ...line.point },
            end: { ...point },
            kind: 'alignment',
            sourceId: line.sourceId,
          },
        ])
      }
    for (const segment of segments) {
      const axis = sub(segment.end, segment.start),
        size = length(axis)
      for (const s of trackLineParameters(track, segment.start, axis)) {
        if (!segment.infinite && (s * size < -EPS || (s - 1) * size > EPS)) continue
        const point = addScaled(segment.start, axis, s)
        if (pastEnd(track, point) && !nearOwnPoint(point, coincide, own(track)))
          offer(point, track.key, segment.key, [guide(track, point)])
      }
    }
  }
}
