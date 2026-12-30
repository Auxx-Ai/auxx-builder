/**
 * Fix *n* issues: the fixes a refused Accept offers for loops that do not close, shared by the
 * builder and the PDF app's sketch sessions. Pure functions on working chains.
 *
 * CONTRACT (written by the coordinator before the packages): the signatures and types below are
 * what the builder and PDF packages build against. Package `SLP-1` implements the bodies and may
 * add fields, but must not remove or rename these.
 *
 * One run applies the kinds in SLP17's order, each on the chains the kinds before it left:
 * - **duplicate** (SLP16): a straight segment whose both ends lie on another straight segment
 *   (within the session tolerance) is removed; of two equal ones the later drawn goes (later chain,
 *   then later segment). A partial overlap stays.
 * - **stray** (SLP13): a group of chains joined through coincident points, all open, of one or two
 *   segments, with exactly two loose ends, none within the merge distance of any other chain:
 *   deleted. Curved strays are deleted too.
 * - **overshoot** (SLP15): a loose end whose straight last segment crosses another straight segment
 *   within min(10 % of its length, 50 mm) before the end is trimmed back to the crossing.
 * - **t-join** (SLP14): a loose end within the merge distance of another straight segment's
 *   interior moves onto the foot of the perpendicular (a foot within the merge distance of that
 *   segment's end is left to the gap pairing).
 * - **gap**: SCM16's pairing (`sketchCloseGapsPlan`) on the loose ends left.
 *
 * Overshoots and T joins never leave a branch (SLP14): the point they join at must end up with
 * exactly two lines. So the crossed (or touched) segment must itself end in a loose end past the
 * point, no farther than the same min(10 %, 50 mm): that stub is trimmed too, and both ends meet
 * there as a corner (two traced lines that overshoot each other, or one stopping just short of
 * another that runs a little past). A crossing at a point where the other line runs on both sides
 * is a real branch and is left as an issue. Curved segments are never trimmed or moved by these two
 * kinds, and never count as duplicates: only straight segments are (curves are skipped safely).
 * Pinned points (`SketchMergeOptions.pinned`, plane binds) are never moved: an overshoot or T join
 * that would move one is skipped; a gap merge keeps it (SCM16).
 */
import { NUMERIC_TOLERANCE_MM, SKETCH_POINTS } from '../../../config/editor-policy'
import {
  type ChainSegment,
  chainSegments,
  closestPointOnCurve,
  deleteSegment,
  flattenChain,
  type IdGenerator,
  moveVertex,
  SketchEditError,
  type SketchChain,
} from '../../../geometry/sketch'
import type { SketchSegmentRef } from '../../../model/sketch'
import {
  distance,
  lineIntersection,
  pointSegmentDistance,
  projectPointOnSegment,
} from '../../../geometry/vec2'
import type { Point2 } from '../../../geometry/vec2'
import type { SketchPolicy, SketchValidation } from '../policy'
import {
  coincidentChainGroups,
  sketchCloseGaps,
  sketchCloseGapsPlan,
  sketchLooseEnds,
  type SketchMergeOptions,
  type SketchPointRef,
  sketchPointPinned,
} from './points'

/** The fix kinds, in the order one run applies them (SLP17). */
export const SKETCH_FIX_KINDS = ['duplicate', 'stray', 'overshoot', 't-join', 'gap'] as const
export type SketchFixKind = (typeof SKETCH_FIX_KINDS)[number]

/** One planned fix. `gap` keeps SCM16's merge or connect. */
export type SketchFix =
  | { kind: 'duplicate'; segment: SketchSegmentRef; line: [Point2, Point2] }
  | {
      kind: 'stray'
      chainId: string
      line: Point2[]
      /** Every chain of the stray group (one or two), `chainId` first. */
      chainIds: string[]
      /** Every chain's points, `line` first. */
      lines: Point2[][]
    }
  | {
      kind: 'overshoot'
      end: SketchPointRef
      /** Where the end is trimmed back to (the crossing). */
      at: Point2
      /** The part removed, end first. */
      trimmed: [Point2, Point2]
    }
  | {
      kind: 't-join'
      end: SketchPointRef
      /** The segment split at `at`. */
      segment: SketchSegmentRef
      at: Point2
      /** The split segment's short part past `at`, trimmed so the join is a corner: its loose end first. */
      trimmed: [Point2, Point2]
    }
  | { kind: 'gap'; gap: 'merge' | 'connect'; a: SketchPointRef; b: SketchPointRef }

/** The hover preview of a plan (SLP18). */
export interface SketchFixPreview {
  /** New lines, drawn dashed. */
  lines: [Point2, Point2][]
  /** Merges and joins, drawn as rings. */
  rings: Point2[]
  /** Removed lines (duplicates, strays), drawn struck in red. */
  removed: Point2[][]
  /** Trimmed parts, drawn dashed red. */
  trimmed: [Point2, Point2][]
}

export interface SketchFixPlan {
  fixes: SketchFix[]
  /** Fixes per kind (every kind present, 0 when none). */
  counts: Record<SketchFixKind, number>
  preview: SketchFixPreview
  /** The merge distance the plan used (`sketchApplyFixes` runs with it); absent: the default. */
  mergeMm?: number
  /** The kinds the plan was made for; absent: all. */
  kinds?: readonly SketchFixKind[]
}

export interface SketchApplyFixesOptions {
  newVertexId: IdGenerator
  newChainId: IdGenerator
  /** Points that stay where they are (wall-locked, plane-bound, PDF pinned nodes). */
  pinned?: SketchMergeOptions['pinned']
  /** Only these kinds (the ▾ entries); absent: all. */
  kinds?: readonly SketchFixKind[]
}

export interface SketchFixPlanOptions {
  /** Ends closer than this merge (gaps) or join a line's interior (T joins); default 1 mm. */
  mergeMm?: number
  kinds?: readonly SketchFixKind[]
  pinned?: SketchMergeOptions['pinned']
}

type FixPolicy = Pick<SketchPolicy, 'axis' | 'toleranceMm'>

const EMPTY_COUNTS = (): Record<SketchFixKind, number> => ({
  duplicate: 0,
  stray: 0,
  overshoot: 0,
  't-join': 0,
  gap: 0,
})

/** SLP15: an overshoot (or a trimmed stub) is at most this share of its segment… */
const OVERSHOOT_SHARE = 0.1
/** …and never longer than this, mm. */
const OVERSHOOT_MAX_MM = 50

const overshootLimit = (lengthMm: number) => Math.min(OVERSHOOT_SHARE * lengthMm, OVERSHOOT_MAX_MM)

const pointKey = (chainId: string, vertexId: string) => `${chainId}\u0000${vertexId}`
const xy = (point: Point2): Point2 => ({ x: point.x, y: point.y })

interface Run {
  chains: SketchChain[]
  fixes: SketchFix[]
  readonly policy: FixPolicy
  readonly tolerance: number
  readonly mergeMm: number
  readonly pinned: SketchMergeOptions['pinned']
  readonly newVertexId: IdGenerator
  readonly newChainId: IdGenerator
}

interface LocatedSegment {
  chainId: string
  segment: ChainSegment
}

/** Every segment of the run's chains except the axis line's, in drawing order. */
function segmentsOf(run: Run): LocatedSegment[] {
  const axisId = run.policy.axis?.chainId
  return run.chains.flatMap((chain) =>
    chain.id === axisId
      ? []
      : chainSegments(chain).map((segment) => ({ chainId: chain.id, segment })),
  )
}

const straight = (located: LocatedSegment) => !located.segment.curve

/** The chain holding a segment from `startId` to `endId` (`chainId` first: a split renames pieces). */
function chainIndexOfSegment(
  chains: readonly SketchChain[],
  chainId: string,
  startId: string,
  endId: string,
): number {
  const has = (chain: SketchChain) =>
    chainSegments(chain).some((s) => s.startVertexId === startId && s.endVertexId === endId)
  const own = chains.findIndex((chain) => chain.id === chainId && has(chain))
  return own >= 0 ? own : chains.findIndex(has)
}

function vertexOf(chains: readonly SketchChain[], chainId: string, vertexId: string) {
  return chains
    .find((chain) => chain.id === chainId)
    ?.vertices.find((vertex) => vertex.id === vertexId)
}

/** Duplicates (SLP16). */
function runDuplicates(run: Run): void {
  const tolerance = run.tolerance
  const segments = segmentsOf(run).filter(
    (located) =>
      straight(located) && distance(located.segment.start, located.segment.end) > tolerance,
  )
  const boxes = segments.map(({ segment: { start, end } }) => ({
    minX: Math.min(start.x, end.x) - tolerance,
    maxX: Math.max(start.x, end.x) + tolerance,
    minY: Math.min(start.y, end.y) - tolerance,
    maxY: Math.max(start.y, end.y) + tolerance,
  }))
  const removed = new Set<number>()
  // Latest first: of two equal segments the later one finds the earlier and goes; the earlier then
  // finds only a removed one and stays.
  for (let i = segments.length - 1; i >= 0; i -= 1) {
    const { start, end } = segments[i].segment
    const lies = segments.some((other, j) => {
      if (j === i || removed.has(j)) return false
      const box = boxes[j]
      for (const p of [start, end])
        if (p.x < box.minX || p.x > box.maxX || p.y < box.minY || p.y > box.maxY) return false
      return (
        pointSegmentDistance(start, other.segment.start, other.segment.end) <= tolerance &&
        pointSegmentDistance(end, other.segment.start, other.segment.end) <= tolerance
      )
    })
    if (lies) removed.add(i)
  }
  for (const index of [...removed].sort((a, b) => a - b)) {
    const { chainId, segment } = segments[index]
    const at = chainIndexOfSegment(run.chains, chainId, segment.startVertexId, segment.endVertexId)
    if (at < 0) continue
    const pieces = deleteSegment(run.chains[at], segment.startVertexId, run.newChainId)
    run.chains = [...run.chains.slice(0, at), ...pieces, ...run.chains.slice(at + 1)]
    run.fixes.push({
      kind: 'duplicate',
      segment: { chainId, startVertexId: segment.startVertexId },
      line: [xy(segment.start), xy(segment.end)],
    })
  }
}

/** Strays (SLP13). */
function runStrays(run: Run): void {
  const axisId = run.policy.axis?.chainId
  const candidates = run.chains.filter((chain) => chain.id !== axisId)
  const loose = sketchLooseEnds(run.chains, run.policy)
  const strays: SketchChain[][] = []
  for (const group of coincidentChainGroups(candidates, run.tolerance)) {
    const members = group.map((index) => candidates[index])
    if (members.some((chain) => chain.closed)) continue
    const count = members.reduce((sum, chain) => sum + chainSegments(chain).length, 0)
    if (count < 1 || count > 2) continue
    const ids = new Set(members.map((chain) => chain.id))
    const ends = loose.filter((end) => ids.has(end.chainId))
    if (ends.length !== 2) continue
    const others = candidates
      .filter((chain) => !ids.has(chain.id))
      .flatMap((chain) => chainSegments(chain))
    const near = ends.some((end) =>
      others.some((segment) => closestPointOnCurve(segment, end).distance <= run.mergeMm),
    )
    if (!near) strays.push(members)
  }
  if (!strays.length) return
  const gone = new Set(strays.flat().map((chain) => chain.id))
  run.chains = run.chains.filter((chain) => !gone.has(chain.id))
  for (const members of strays) {
    const lines = members.map((chain) => flattenChain(chain).map(xy))
    run.fixes.push({
      kind: 'stray',
      chainId: members[0].id,
      line: lines[0],
      chainIds: members.map((chain) => chain.id),
      lines,
    })
  }
}

/** A loose end's own segment: the far point, whether it is curved, and its start vertex. */
function endSegment(chains: readonly SketchChain[], end: SketchPointRef) {
  const chain = chains.find((candidate) => candidate.id === end.chainId)
  if (!chain || chain.closed || chain.vertices.length < 2) return null
  const n = chain.vertices.length
  const first = chain.vertices[0].id === end.vertexId
  const last = chain.vertices[n - 1].id === end.vertexId
  if (!first && !last) return null
  const start = first ? chain.vertices[0] : chain.vertices[n - 2]
  const far = first ? chain.vertices[1] : chain.vertices[n - 2]
  return { far: xy(far), startVertexId: start.id, curved: !!start.curve }
}

/**
 * The loose end of segment `located` lying past `at`, no farther than the stub limit, that may be
 * trimmed back to `at` (not `skip`, not pinned, not already used); the nearer one when both are.
 */
function stubEnd(
  run: Run,
  located: LocatedSegment,
  at: Point2,
  loose: ReadonlyMap<string, SketchPointRef>,
  skip: ReadonlySet<string>,
): SketchPointRef | null {
  const { segment, chainId } = located
  const limit = overshootLimit(distance(segment.start, segment.end))
  let best: SketchPointRef | null = null
  for (const vertex of [segment.start, segment.end]) {
    const key = pointKey(chainId, vertex.id)
    const ref = loose.get(key)
    if (!ref || skip.has(key)) continue
    const d = distance(vertex, at)
    if (d <= run.tolerance || d > limit) continue
    if (sketchPointPinned(run.chains, ref, run.pinned)) continue
    if (!best || d < distance(best, at)) best = ref
  }
  return best
}

/** Whether a point other than `except` already lies at `at` (the join would be a branch). */
function occupied(run: Run, at: Point2, except: ReadonlySet<string>): boolean {
  const axisId = run.policy.axis?.chainId
  return run.chains.some(
    (chain) =>
      chain.id !== axisId &&
      chain.vertices.some(
        (vertex) =>
          !except.has(pointKey(chain.id, vertex.id)) && distance(vertex, at) <= run.tolerance,
      ),
  )
}

/** The chains with each end moved to its place, or null when a move is refused (zero length). */
function moved(
  chains: readonly SketchChain[],
  moves: readonly { ref: SketchPointRef; to: Point2 }[],
  tolerance: number,
): SketchChain[] | null {
  let next = [...chains]
  try {
    for (const { ref, to } of moves) {
      const index = next.findIndex((chain) => chain.id === ref.chainId)
      if (index < 0) return null
      next = next.map((chain, i) =>
        i === index ? moveVertex(chain, ref.vertexId, xy(to), tolerance) : chain,
      )
    }
  } catch (error) {
    if (error instanceof SketchEditError) return null
    throw error
  }
  return next
}

const looseMap = (run: Run) =>
  new Map(
    sketchLooseEnds(run.chains, run.policy).map((end) => [
      pointKey(end.chainId, end.vertexId),
      end,
    ]),
  )

/** The current place of `ref` (an earlier fix of the same kind may have moved it). */
const placeOf = (run: Run, ref: SketchPointRef): SketchPointRef | null => {
  const vertex = vertexOf(run.chains, ref.chainId, ref.vertexId)
  return vertex ? { ...ref, x: vertex.x, y: vertex.y } : null
}

/** Overshoots (SLP15). */
function runOvershoots(run: Run): void {
  const loose = looseMap(run)
  const used = new Set<string>()
  for (const [key, original] of loose) {
    if (used.has(key)) continue
    const end = placeOf(run, original)
    if (!end || sketchPointPinned(run.chains, end, run.pinned)) continue
    const own = endSegment(run.chains, end)
    if (!own || own.curved) continue
    const length = distance(own.far, end)
    const limit = overshootLimit(length)
    let best: { at: Point2; located: LocatedSegment; d: number } | null = null
    for (const located of segmentsOf(run)) {
      if (!straight(located)) continue
      const { segment } = located
      if (located.chainId === end.chainId && segment.startVertexId === own.startVertexId) continue
      const hit = lineIntersection(own.far, end, segment.start, segment.end, run.tolerance)
      if (!hit || hit.t <= 0 || hit.t >= 1) continue
      if (pointSegmentDistance(hit.point, segment.start, segment.end) > run.tolerance) continue
      const d = distance(hit.point, end)
      if (d <= run.tolerance || d > limit || distance(hit.point, own.far) <= run.tolerance) continue
      if (!best || d < best.d) best = { at: hit.point, located, d }
    }
    if (!best) continue
    const { located } = best
    // The crossing at the other segment's own end: the end comes exactly onto that loose end.
    const atVertex = [located.segment.start, located.segment.end].find(
      (vertex) => distance(vertex, best.at) <= run.tolerance,
    )
    let at = best.at
    let partner: SketchPointRef | null = null
    let met: string | null = null
    const moves: { ref: SketchPointRef; to: Point2 }[] = []
    if (atVertex) {
      const ref = loose.get(pointKey(located.chainId, atVertex.id))
      if (!ref || used.has(pointKey(ref.chainId, ref.vertexId)) || ref.vertexId === end.vertexId)
        continue
      at = xy(atVertex)
      met = pointKey(ref.chainId, ref.vertexId)
      if (occupied(run, at, new Set([key, met]))) continue
      moves.push({ ref: end, to: at })
    } else {
      partner = stubEnd(run, located, at, loose, new Set([...used, key]))
      if (!partner) continue
      const partnerKey = pointKey(partner.chainId, partner.vertexId)
      if (occupied(run, at, new Set([key, partnerKey]))) continue
      moves.push({ ref: end, to: at }, { ref: partner, to: at })
    }
    const next = moved(run.chains, moves, run.tolerance)
    if (!next) continue
    run.chains = next
    used.add(key)
    if (met) used.add(met)
    run.fixes.push({ kind: 'overshoot', end, at: xy(at), trimmed: [xy(end), xy(at)] })
    if (partner) {
      used.add(pointKey(partner.chainId, partner.vertexId))
      run.fixes.push({
        kind: 'overshoot',
        end: partner,
        at: xy(at),
        trimmed: [xy(partner), xy(at)],
      })
    }
  }
}

/** T joins (SLP14). */
function runTJoins(run: Run): void {
  const loose = looseMap(run)
  const used = new Set<string>()
  for (const [key, original] of loose) {
    if (used.has(key)) continue
    const end = placeOf(run, original)
    if (!end || sketchPointPinned(run.chains, end, run.pinned)) continue
    const own = endSegment(run.chains, end)
    if (!own || own.curved) continue
    let best: { at: Point2; located: LocatedSegment; d: number } | null = null
    for (const located of segmentsOf(run)) {
      if (!straight(located)) continue
      const { segment } = located
      if (located.chainId === end.chainId && segment.startVertexId === own.startVertexId) continue
      const foot = projectPointOnSegment(end, segment.start, segment.end)
      if (foot.lineT <= 0 || foot.lineT >= 1 || foot.distance > run.mergeMm) continue
      // A foot this near the segment's end is a gap between ends (SCM16), not a T.
      if (
        distance(foot.point, segment.start) <= run.mergeMm ||
        distance(foot.point, segment.end) <= run.mergeMm
      )
        continue
      if (!best || foot.distance < best.d) best = { at: foot.point, located, d: foot.distance }
    }
    if (!best) continue
    const partner = stubEnd(run, best.located, best.at, loose, new Set([...used, key]))
    // No stub to trim: three lines would meet at the point (a branch), so the issue stays.
    if (!partner) continue
    const partnerKey = pointKey(partner.chainId, partner.vertexId)
    if (occupied(run, best.at, new Set([key, partnerKey]))) continue
    const next = moved(
      run.chains,
      [
        { ref: end, to: best.at },
        { ref: partner, to: best.at },
      ],
      run.tolerance,
    )
    if (!next) continue
    run.chains = next
    used.add(key)
    used.add(partnerKey)
    run.fixes.push({
      kind: 't-join',
      end,
      segment: { chainId: best.located.chainId, startVertexId: best.located.segment.startVertexId },
      at: xy(best.at),
      trimmed: [xy(partner), xy(best.at)],
    })
  }
}

/** Gaps (SCM16) on the loose ends left. */
function runGaps(run: Run): void {
  for (const gap of sketchCloseGapsPlan(run.chains, run.policy, run.mergeMm)) {
    const result = sketchCloseGaps(run.chains, [gap], run.policy, {
      newVertexId: run.newVertexId,
      newChainId: run.newChainId,
      ...(run.pinned ? { pinned: run.pinned } : {}),
    })
    if (!result.closed) continue
    run.chains = result.chains
    run.fixes.push({ kind: 'gap', gap: gap.kind, a: gap.a, b: gap.b })
  }
}

const STAGES: Record<SketchFixKind, (run: Run) => void> = {
  duplicate: runDuplicates,
  stray: runStrays,
  overshoot: runOvershoots,
  't-join': runTJoins,
  gap: runGaps,
}

export interface SketchRunFixesOptions extends SketchFixPlanOptions {
  newVertexId: IdGenerator
  newChainId: IdGenerator
}

/**
 * One run of the fixes (SLP17's order, `kinds` only): the fixed chains and the fixes made. What
 * `sketchFixPlan` plans and `sketchApplyFixes` applies; the machine calls it once.
 */
export function sketchRunFixes(
  chains: readonly SketchChain[],
  policy: FixPolicy,
  options: SketchRunFixesOptions,
): { chains: SketchChain[]; fixes: SketchFix[] } {
  const run: Run = {
    chains: [...chains],
    fixes: [],
    policy,
    tolerance: policy.toleranceMm ?? NUMERIC_TOLERANCE_MM,
    mergeMm: options.mergeMm ?? SKETCH_POINTS.gapMergeMm,
    pinned: options.pinned,
    newVertexId: options.newVertexId,
    newChainId: options.newChainId,
  }
  const kinds = options.kinds ?? SKETCH_FIX_KINDS
  for (const kind of SKETCH_FIX_KINDS) if (kinds.includes(kind)) STAGES[kind](run)
  return { chains: run.chains, fixes: run.fixes }
}

/** The counts and preview of `fixes` (SLP18). */
function planOf(
  fixes: SketchFix[],
  pinned: SketchMergeOptions['pinned'],
  chains: readonly SketchChain[],
) {
  const counts = EMPTY_COUNTS()
  const preview: SketchFixPreview = { lines: [], rings: [], removed: [], trimmed: [] }
  for (const fix of fixes) {
    counts[fix.kind] += 1
    switch (fix.kind) {
      case 'duplicate':
        preview.removed.push([...fix.line])
        break
      case 'stray':
        preview.removed.push(...fix.lines)
        break
      case 'overshoot':
        preview.trimmed.push(fix.trimmed)
        preview.rings.push(fix.at)
        break
      case 't-join':
        preview.trimmed.push(fix.trimmed)
        preview.rings.push(fix.at)
        break
      case 'gap':
        if (fix.gap === 'connect') preview.lines.push([xy(fix.a), xy(fix.b)])
        else {
          // The merged point: where the end that stays is (a pinned one stays, SCM16).
          const bStays =
            sketchPointPinned(chains, fix.b, pinned) && !sketchPointPinned(chains, fix.a, pinned)
          preview.rings.push(xy(bStays ? fix.b : fix.a))
        }
        break
    }
  }
  return { counts, preview }
}

/**
 * The plan for `chains` (SLP13 to SLP17). Empty when nothing can be fixed. A ▾ entry's exact count
 * is the plan made with that kind alone (`options.kinds`): run alone, a kind sees the chains as
 * they are, not as the kinds before it would leave them.
 */
export function sketchFixPlan(
  chains: readonly SketchChain[],
  policy: Pick<SketchPolicy, 'axis' | 'toleranceMm'>,
  options: SketchFixPlanOptions = {},
): SketchFixPlan {
  let n = 0
  const placeholder = () => `\u0000fix-plan-${++n}`
  const { fixes } = sketchRunFixes(chains, policy, {
    ...options,
    newVertexId: placeholder,
    newChainId: placeholder,
  })
  return {
    fixes,
    ...planOf(fixes, options.pinned, chains),
    ...(options.mergeMm !== undefined ? { mergeMm: options.mergeMm } : {}),
    ...(options.kinds ? { kinds: [...options.kinds] } : {}),
  }
}

/** `chains` with `plan`'s fixes applied (filtered by `options.kinds`); `applied` counts them. */
export function sketchApplyFixes(
  chains: readonly SketchChain[],
  plan: SketchFixPlan,
  policy: Pick<SketchPolicy, 'axis' | 'toleranceMm'>,
  options: SketchApplyFixesOptions,
): { chains: SketchChain[]; applied: number } {
  const kinds = SKETCH_FIX_KINDS.filter(
    (kind) =>
      (!options.kinds || options.kinds.includes(kind)) &&
      (!plan.kinds || plan.kinds.includes(kind)),
  )
  if (!kinds.some((kind) => plan.counts[kind] > 0)) return { chains: [...chains], applied: 0 }
  // The run is deterministic: the same chains, distance and kinds make the plan's fixes again.
  const result = sketchRunFixes(chains, policy, {
    newVertexId: options.newVertexId,
    newChainId: options.newChainId,
    kinds,
    ...(plan.mergeMm !== undefined ? { mergeMm: plan.mergeMm } : {}),
    ...(options.pinned ? { pinned: options.pinned } : {}),
  })
  return { chains: result.chains, applied: result.fixes.length }
}

/**
 * Accept's auto-close (SLP8): when every issue of `validation` is a loose end and every loose end
 * is closed by a gap under `mergeMm` (merge or connect), the chains with those gaps closed and the
 * count; otherwise null (Accept refuses as today).
 */
export function sketchAutoCloseOnAccept(
  chains: readonly SketchChain[],
  validation: Pick<SketchValidation, 'issues'>,
  policy: Pick<SketchPolicy, 'axis' | 'toleranceMm'>,
  options: Pick<SketchApplyFixesOptions, 'newVertexId' | 'newChainId' | 'pinned'> & {
    mergeMm?: number
  },
): { chains: SketchChain[]; closed: number } | null {
  const { issues } = validation
  if (!issues.length || issues.some((issue) => issue.kind !== 'open-chain')) return null
  const mergeMm = options.mergeMm ?? SKETCH_POINTS.gapMergeMm
  const ends = sketchLooseEnds(chains, policy)
  if (!ends.length) return null
  const gaps = sketchCloseGapsPlan(chains, policy, mergeMm)
  if (gaps.length * 2 !== ends.length || gaps.some((gap) => distance(gap.a, gap.b) >= mergeMm))
    return null
  const result = sketchCloseGaps(chains, gaps, policy, {
    newVertexId: options.newVertexId,
    newChainId: options.newChainId,
    ...(options.pinned ? { pinned: options.pinned } : {}),
  })
  return result.closed === gaps.length ? result : null
}

/** One problem Show issue *n* of *m* steps to (SLP3, SLP12). */
export interface SketchIssueTarget {
  kind: SketchValidation['issues'][number]['kind']
  /** The marker point (a loose end, a branch node, a crossing). */
  point: Point2
  /** The problem's neighborhood, sketch-plane mm: the camera frames this. */
  bounds: { min: Point2; max: Point2 }
  /** The segments to highlight while dimming the rest (SLP1). */
  focus: SketchSegmentRef[]
}

/** How near an issue point a segment must pass to be in its focus, mm (computed crossings). */
const FOCUS_REACH_MM = 1e-6
/** The neighborhood's half size: this share of the focus segments' mean length… */
const NEIGHBORHOOD_SHARE = 0.2
/** …within these bounds, mm. */
const NEIGHBORHOOD_MIN_MM = 10
const NEIGHBORHOOD_MAX_MM = 1000

/**
 * The targets of `validation` in SLP12's order: the check's issue order, then by distance from
 * `from` (the view center; absent: discovery order). Each issue point is one target. Its focus is
 * the issue's segments through the point (the segment ending at a loose end, the lines meeting at a
 * branch or crossing; the nearest one when none passes exactly); its bounds a square around the
 * point, half a fifth of the focus segments' mean length (10 mm to 1 m). An issue without points
 * (nested loops) is one target at the middle of its segments.
 */
export function sketchIssueTargets(
  chains: readonly SketchChain[],
  validation: Pick<SketchValidation, 'issues'>,
  from?: Point2,
): SketchIssueTarget[] {
  const segmentByKey = new Map<string, ChainSegment>()
  for (const chain of chains)
    for (const segment of chainSegments(chain))
      segmentByKey.set(pointKey(chain.id, segment.startVertexId), segment)
  const targets: SketchIssueTarget[] = []
  for (const issue of validation.issues) {
    const pool = issue.segments
      .map((ref) => ({ ref, segment: segmentByKey.get(pointKey(ref.chainId, ref.startVertexId)) }))
      .filter((entry): entry is { ref: SketchSegmentRef; segment: ChainSegment } => !!entry.segment)
    let points = issue.points.map(xy)
    if (!points.length) {
      if (!pool.length) continue
      const all = pool.flatMap(({ segment }) => [segment.start, segment.end])
      const xs = all.map((p) => p.x),
        ys = all.map((p) => p.y)
      points = [
        {
          x: (Math.min(...xs) + Math.max(...xs)) / 2,
          y: (Math.min(...ys) + Math.max(...ys)) / 2,
        },
      ]
    }
    const unique = points.filter(
      (point, index) =>
        points.findIndex((other) => distance(other, point) <= FOCUS_REACH_MM) === index,
    )
    const ordered = from
      ? unique
          .map((point, index) => ({ point, index, d: distance(point, from) }))
          .sort((a, b) => a.d - b.d || a.index - b.index)
          .map((entry) => entry.point)
      : unique
    for (const point of ordered) {
      const reach = pool.map((entry) => ({
        ...entry,
        d: closestPointOnCurve(entry.segment, point).distance,
      }))
      let focus = reach.filter((entry) => entry.d <= FOCUS_REACH_MM)
      if (!focus.length && reach.length)
        focus = [reach.reduce((best, entry) => (entry.d < best.d ? entry : best))]
      const lengths = focus.map(({ segment }) => distance(segment.start, segment.end))
      const mean = lengths.length ? lengths.reduce((a, b) => a + b, 0) / lengths.length : 0
      const half = Math.min(
        NEIGHBORHOOD_MAX_MM,
        Math.max(NEIGHBORHOOD_MIN_MM, NEIGHBORHOOD_SHARE * mean),
      )
      targets.push({
        kind: issue.kind,
        point,
        bounds: {
          min: { x: point.x - half, y: point.y - half },
          max: { x: point.x + half, y: point.y + half },
        },
        focus: focus.map(({ ref }) => ({ chainId: ref.chainId, startVertexId: ref.startVertexId })),
      })
    }
  }
  return targets
}

/**
 * SLP10: `point` moved exactly onto the nearest loose end of `chains` within `snapMm` (sketch-plane
 * mm, the endpoint snap distance at the current zoom); otherwise `point` unchanged. `ignoreChainId`:
 * the chain being drawn (its own ends do not attract, except its first point, which closes it).
 */
export function sketchLandOnLooseEnd(
  chains: readonly SketchChain[],
  point: Point2,
  snapMm: number,
  policy: Pick<SketchPolicy, 'axis' | 'toleranceMm'>,
  ignoreChainId?: string,
): Point2 {
  if (!(snapMm > 0)) return point
  const firstOfIgnored = chains.find((chain) => chain.id === ignoreChainId)?.vertices[0]?.id
  let best: SketchPointRef | null = null
  let bestDistance = snapMm
  for (const end of sketchLooseEnds(chains, policy)) {
    if (end.chainId === ignoreChainId && end.vertexId !== firstOfIgnored) continue
    const d = distance(end, point)
    if (d <= bestDistance) {
      best = end
      bestDistance = d
    }
  }
  return best ? { x: best.x, y: best.y } : point
}
