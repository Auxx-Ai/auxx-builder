/**
 * The inference core's choice among its sorted candidates: coinciding constructions yield to real
 * points, relevance classes fall back, Weak targets rank after stronger ones, the prominence
 * tie-break, and the ranked alternatives (Tab). Also the view's short-edge floors, applied to the
 * targets before candidates are made.
 */
import { distance, length, sub, type Point2 } from '../../geometry/vec2'
import { NUMERIC_TOLERANCE_MM as EPS } from '../../config/editor-policy'
import { SNAP_VIEW_RANKING, type SnapGlyph } from './settings'
import type {
  InferenceGuide,
  InferenceProvenance,
  SnapRelevance,
  SnapSegmentTarget,
  SnapTargets,
} from './inference'

/** Prefix of the key of a crossing of two segment targets (`intersection:<keyA>|<keyB>`). */
export const SEGMENT_CROSSING_KEY_PREFIX = 'intersection:'
/** Prefix of the key of a crossing with an acquired line (`acquired-x:<lineA>|<lineB>`, sorted). */
export const ACQUIRED_CROSSING_KEY_PREFIX = 'acquired-x:'

export type Candidate = {
  point: Point2
  key: string
  priority: number
  provenance: InferenceProvenance
  glyph: SnapGlyph | null
  guides: InferenceGuide[]
  score: number
}

/**
 * A construction candidate: tracking lines, extensions, projections and equal spans (priority 2
 * and 3) and crossings with acquired lines or extensions.
 */
export const isConstruction = (candidate: Candidate) =>
  candidate.priority >= 2 || candidate.key.startsWith(ACQUIRED_CROSSING_KEY_PREFIX)

/** `coincidePx` in millimeters: through the view's scale, or half the snap radius without one. */
export const coincideMm = (targets: SnapTargets, radius: number) =>
  targets.view ? SNAP_VIEW_RANKING.coincidePx * targets.view.mmPerPx : radius / 2

/** Short segments (`SNAP_VIEW_RANKING.shortEdgePx`) of the targets: they offer only their nearest point. */
const shortEdges = new WeakSet<SnapSegmentTarget>()

/** Whether `segment` is a short edge of the view (`viewScopedTargets`): no tangents, nothing else. */
export const isShortEdge = (segment: SnapSegmentTarget) => shortEdges.has(segment)

/**
 * The targets with the view's short-edge floors (S5): a segment shorter than `tinyEdgePx` on screen
 * is left out, one shorter than `shortEdgePx` offers only its nearest point (no midpoint, tangents,
 * projections, equal spans or crossings). Construction-only segments (`nearest: false`, the
 * previous segment of a chain) are the tool's own and stay. Without a view: `targets` itself.
 */
export function viewScopedTargets(targets: SnapTargets): SnapTargets {
  const view = targets.view
  if (!view || !(view.mmPerPx > 0)) return targets
  const tiny = SNAP_VIEW_RANKING.tinyEdgePx * view.mmPerPx,
    short = SNAP_VIEW_RANKING.shortEdgePx * view.mmPerPx
  let changed = false
  const segments: SnapSegmentTarget[] = []
  for (const segment of targets.segments) {
    const size = length(sub(segment.end, segment.start))
    if (segment.nearest === false || segment.infinite || size >= short) {
      segments.push(segment)
      continue
    }
    changed = true
    if (size < tiny) continue
    const scoped: SnapSegmentTarget = {
      ...segment,
      midpoint: false,
      projections: false,
      equalSpan: false,
      crossings: false,
    }
    shortEdges.add(scoped)
    segments.push(scoped)
  }
  return changed ? { ...targets, segments } : targets
}

const CLASS: Record<SnapRelevance, number> = { high: 0, normal: 1, low: 2 }

/**
 * The relevance class of a candidate (0 high, 1 normal, 2 low) by its key: its target's, a derived
 * key's source (`<key>:mid`, `:tan<n>`, `align:<key>:h|v`, `projection:<sourceId>:…`,
 * `span:<sourceId>`), the least relevant part of a crossing; acquired lines and extensions are
 * high. Null when every target is high (nothing to fall back from).
 */
function relevanceClass(targets: SnapTargets): ((key: string) => number) | null {
  const keys = new Map<string, number>()
  const sources = new Map<string, number>()
  for (const target of targets.points)
    if (target.relevance && target.relevance !== 'high')
      keys.set(target.key, CLASS[target.relevance])
  for (const segment of targets.segments)
    if (segment.relevance && segment.relevance !== 'high') {
      keys.set(segment.key, CLASS[segment.relevance])
      sources.set(segment.sourceId, CLASS[segment.relevance])
    }
  if (!keys.size) return null
  const classOf = (key: string): number => {
    const own = keys.get(key)
    if (own !== undefined) return own
    for (const prefix of [SEGMENT_CROSSING_KEY_PREFIX, ACQUIRED_CROSSING_KEY_PREFIX])
      if (key.startsWith(prefix))
        return Math.max(...key.slice(prefix.length).split('|').map(classOf))
    const both = /^align:(.*):v\+(.*):h$/.exec(key)
    if (both) return Math.max(keys.get(both[1]) ?? 0, keys.get(both[2]) ?? 0)
    const derived = /^align:(.*):[hv]$/.exec(key) ?? /^(.*):(?:mid|tan\d+)$/.exec(key) ?? null
    if (derived) return keys.get(derived[1]) ?? 0
    const source =
      /^projection:(.*):\d+:(?:parallel|perpendicular)$/.exec(key) ?? /^span:(.*)$/.exec(key)
    return source ? (sources.get(source[1]) ?? 0) : 0
  }
  return classOf
}

/**
 * The winner and the ranked alternatives of the sorted candidates. A construction candidate within
 * `coincideMm` of a real candidate (a point, a crossing of segments or a nearest point; not the
 * nearest point of a segment the construction crosses) yields to it (S2); of the rest, only the most relevant class present takes part (S5, fallback); then the
 * prominence tie-break. The alternatives are every candidate, the winner first, then the others
 * that took part, then the yielded and demoted ones, each in sorted order, once per key.
 */
export function chooseCandidate(
  sorted: readonly Candidate[],
  targets: SnapTargets,
  radius: number,
  previousTargetKey: string | null,
  rank: (candidate: Candidate) => number,
): { winner: Candidate | undefined; alternatives: Candidate[] } {
  if (!sorted.length) return { winner: undefined, alternatives: [] }
  const coincide = coincideMm(targets, radius)
  const real = sorted.filter((candidate) => !isConstruction(candidate))
  // A crossing with a segment is a point of that segment: it does not yield to its nearest point.
  const parts = (key: string) =>
    key.startsWith(ACQUIRED_CROSSING_KEY_PREFIX)
      ? key.slice(ACQUIRED_CROSSING_KEY_PREFIX.length).split('|')
      : []
  // A real point (a corner, an end, a centre, a midpoint, a crossing of segments: priority 0) in
  // the radius beats every construction, however near it lies (O4: a corner beats tracking; an
  // acquired line's crossing a few px nearer must not take a column's corner).
  const point = real.some((candidate) => candidate.priority === 0)
  let pool = real.length
    ? sorted.filter((candidate) => {
        if (!isConstruction(candidate)) return true
        if (point) return false
        const own = parts(candidate.key)
        return !real.some(
          (point) => !own.includes(point.key) && distance(point.point, candidate.point) <= coincide,
        )
      })
    : [...sorted]
  const classOf = relevanceClass(targets)
  if (classOf) {
    const best = Math.min(...pool.map((candidate) => classOf(candidate.key)))
    pool = pool.filter((candidate) => classOf(candidate.key) === best)
  }
  const winner = tieBreak(pool, targets, previousTargetKey, rank)
  const seen = new Set<string>()
  const alternatives: Candidate[] = []
  for (const candidate of [...(winner ? [winner] : []), ...pool, ...sorted])
    if (!seen.has(candidate.key)) {
      seen.add(candidate.key)
      alternatives.push(candidate)
    }
  return { winner, alternatives }
}

/**
 * The winner of the sorted candidates with the prominence tie-break (`SnapTargets.weightBandMm`,
 * or `weightBandPx` of the view when unset): the first candidate, or the heaviest of its priority
 * within the band (the earliest of equal weight). The held target keeps winning (release hysteresis).
 */
function tieBreak(
  candidates: readonly Candidate[],
  targets: SnapTargets,
  previousTargetKey: string | null,
  rank: (candidate: Candidate) => number,
): Candidate | undefined {
  const first = candidates[0]
  const band =
    targets.weightBandMm ??
    (targets.view ? SNAP_VIEW_RANKING.weightBandPx * targets.view.mmPerPx : 0)
  if (!first || !(band > 0) || first.key === previousTargetKey) return first
  const weights = new Map<string, number>()
  for (const target of targets.points) if (target.weight) weights.set(target.key, target.weight)
  for (const segment of targets.segments)
    if (segment.weight) weights.set(segment.key, segment.weight)
  if (!weights.size) return first
  const weightOf = (key: string): number => {
    const own = weights.get(key)
    if (own !== undefined) return own
    if (key.startsWith(SEGMENT_CROSSING_KEY_PREFIX)) {
      const [a, b] = key.slice(SEGMENT_CROSSING_KEY_PREFIX.length).split('|')
      return Math.min(weights.get(a) ?? 0, weights.get(b) ?? 0)
    }
    const derived = /^(.*):(mid|tan\d+)$/.exec(key)
    return derived ? (weights.get(derived[1]) ?? 0) : 0
  }
  let best = first
  let bestWeight = weightOf(first.key)
  for (let i = 1; i < candidates.length; i++) {
    const candidate = candidates[i]
    if (rank(candidate) !== rank(first) || candidate.score > first.score + band) break
    const weight = weightOf(candidate.key)
    if (weight > bestWeight) {
      best = candidate
      bestWeight = weight
    }
  }
  return best
}

/** The rank of a demoted Weak candidate: after priorities 0 and 1, before construction (2, 3). */
const WEAK_RANK = 1.5

/**
 * The sort rank of a candidate (R3, `SnapSegmentTarget.weak`): its priority, or `WEAK_RANK` for a
 * point or nearest-point candidate of a Weak target (its own key, a key derived from it, `:mid` or
 * `:tan<n>`, or a crossing with it), so a Weak reference wins only when nothing stronger is near.
 */
export function weakRank(targets: SnapTargets): (candidate: Candidate) => number {
  const weak = new Set<string>()
  for (const target of targets.points) if (target.weak) weak.add(target.key)
  for (const segment of targets.segments) if (segment.weak) weak.add(segment.key)
  if (!weak.size) return (candidate) => candidate.priority
  const isWeak = (key: string): boolean => {
    if (weak.has(key)) return true
    for (const prefix of [SEGMENT_CROSSING_KEY_PREFIX, ACQUIRED_CROSSING_KEY_PREFIX])
      if (key.startsWith(prefix))
        return key
          .slice(prefix.length)
          .split('|')
          .some((part) => weak.has(part))
    const derived = /^(.*):(mid|tan\d+)$/.exec(key)
    return derived !== null && weak.has(derived[1])
  }
  return (candidate) =>
    candidate.priority < 2 && isWeak(candidate.key) ? WEAK_RANK : candidate.priority
}

/** Whether `point` lies within the view's viewport (with the numeric tolerance). */
export const inViewport = (viewport: { min: Point2; max: Point2 }, point: Point2) =>
  point.x >= viewport.min.x - EPS &&
  point.x <= viewport.max.x + EPS &&
  point.y >= viewport.min.y - EPS &&
  point.y <= viewport.max.y + EPS
