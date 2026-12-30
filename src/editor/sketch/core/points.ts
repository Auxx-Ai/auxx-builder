/**
 * Connect, Merge points, Select chain and Close gaps in sketch sessions, for both apps: the
 * builder's sessions and the PDF's Edit sketch run this core through the machine (`./machine.ts`).
 * Record-free and pure: what a consumer keeps beside the chains (the builder's lock intents) comes
 * in as a `pinned` rule, and its layer may still refuse the step the machine applies (Release
 * constraints and continue).
 *
 * - **Connect** (`J`, SCM1, SCM9 to SCM11): exactly two selected points get a straight line, added
 *   as the Line tool's output from the first to the second, so the session joins it onto open
 *   chain ends and closes a chain whose own ends it meets exactly as a drawn line
 *   (`coreSessionAddOutput`). The plan here only checks the selection.
 * - **Merge points** (`⇧J`, SCM7, SCM14): two selected points become one vertex, at the first one
 *   selected or at their center; a pinned point stays and the other comes to it.
 * - **Select chain** (SCM6, SCM15): every segment of the chains connected to one through
 *   coincident points.
 * - **Close gaps** (SCM8, SCM16): the loose ends the loop check reports (open-chain ends no other
 *   open-chain end meets, as `assembleLoops`), paired nearest first; a pair closer than
 *   `SKETCH_POINTS.gapMergeMm` is merged, any other pair connected with a line.
 */
import { NUMERIC_TOLERANCE_MM, SKETCH_POINTS } from '../../../config/editor-policy'
import {
  chainSegments,
  deleteVertex,
  type IdGenerator,
  joinChains,
  moveVertex,
  reverseChain,
  setChainClosed,
  SketchEditError,
  type SketchChain,
} from '../../../geometry/sketch'
import { distance } from '../../../geometry/vec2'
import type { Point2 } from '../../../geometry/vec2'
import type { SketchSelection } from '../grip-edit'
import type { SketchPolicy } from '../policy'

/** What the messages call a sketch point: "point" in the builder, "node" in the PDF app (SCM18). */
export type SketchPointNoun = 'point' | 'node'

/** Why Connect, Merge points or Close gaps cannot run (SCM10, SCM14), in the app's noun. */
export function sketchPointsMessages(noun: SketchPointNoun = 'point') {
  const many = `${noun}s`
  return {
    selectTwo: `Select two ${many}`,
    samePlace: `The ${many} are at the same place. Use Merge points (⇧J)`,
    connected: `The ${many} are already connected`,
    axis: `Select ${many} of the sketch, not its axis`,
    vanish: `Merging these ${many} would leave no line`,
    noGaps: 'No gaps to close',
  }
}

/** A selected point of the session: its chain, vertex and position. */
export interface SketchPointRef {
  readonly chainId: string
  readonly vertexId: string
  readonly x: number
  readonly y: number
}

/** A refusal with its reason, or the data to go on with. */
export type SketchPointsResult<T> = ({ ok: true } & T) | { ok: false; reason: string }

/** The session's point tolerance (`SketchPolicy.toleranceMm`, else the numeric tolerance). */
const toleranceOf = (policy: Pick<SketchPolicy, 'toleranceMm'>) =>
  policy.toleranceMm ?? NUMERIC_TOLERANCE_MM

/**
 * The two selected points in pick order, or why there are not exactly two (a selected segment
 * counts against it). Points of the session's axis line (a revolve's axis, a floor's slope arrow)
 * are refused.
 */
export function selectedSketchPoints(
  chains: readonly SketchChain[],
  selection: readonly SketchSelection[],
  policy: Pick<SketchPolicy, 'axis'>,
  noun: SketchPointNoun = 'point',
): SketchPointsResult<{ points: readonly [SketchPointRef, SketchPointRef] }> {
  const messages = sketchPointsMessages(noun)
  if (selection.length !== 2) return { ok: false, reason: messages.selectTwo }
  const points: SketchPointRef[] = []
  for (const item of selection) {
    if (item.kind !== 'vertex') return { ok: false, reason: messages.selectTwo }
    const chain = chains.find((candidate) => candidate.id === item.chainId)
    const vertex = chain?.vertices.find((candidate) => candidate.id === item.vertexId)
    if (!chain || !vertex) return { ok: false, reason: messages.selectTwo }
    if (chain.id === policy.axis?.chainId) return { ok: false, reason: messages.axis }
    points.push({ chainId: chain.id, vertexId: vertex.id, x: vertex.x, y: vertex.y })
  }
  const [a, b] = points
  if (a.chainId === b.chainId && a.vertexId === b.vertexId)
    return { ok: false, reason: messages.selectTwo }
  return { ok: true, points: [a, b] }
}

/** Whether a straight segment of `chains` runs between `a` and `b` (either way). */
function straightSegmentBetween(
  chains: readonly SketchChain[],
  a: Point2,
  b: Point2,
  tolerance: number,
): boolean {
  const near = (p: Point2, q: Point2) => distance(p, q) <= tolerance
  return chains.some((chain) =>
    chainSegments(chain).some(
      (segment) =>
        !segment.curve &&
        ((near(segment.start, a) && near(segment.end, b)) ||
          (near(segment.start, b) && near(segment.end, a))),
    ),
  )
}

/**
 * Connect's check (SCM10): the two selected points, from the first picked to the second, or why
 * Connect is greyed: not exactly two points, both at the same place, or already joined by a
 * straight segment.
 */
export function sketchConnectPlan(
  chains: readonly SketchChain[],
  selection: readonly SketchSelection[],
  policy: Pick<SketchPolicy, 'axis' | 'toleranceMm'>,
  noun: SketchPointNoun = 'point',
): SketchPointsResult<{ from: SketchPointRef; to: SketchPointRef }> {
  const selected = selectedSketchPoints(chains, selection, policy, noun)
  if (!selected.ok) return selected
  const [from, to] = selected.points
  const messages = sketchPointsMessages(noun)
  const tolerance = toleranceOf(policy)
  if (distance(from, to) <= tolerance) return { ok: false, reason: messages.samePlace }
  if (straightSegmentBetween(chains, from, to, tolerance))
    return { ok: false, reason: messages.connected }
  return { ok: true, from, to }
}

/**
 * The straight segment of `chains` between `a` and `b` as a selection item (the new line after
 * Connect), or null.
 */
export function sketchSegmentBetween(
  chains: readonly SketchChain[],
  a: Point2,
  b: Point2,
  tolerance = NUMERIC_TOLERANCE_MM,
): SketchSelection | null {
  const near = (p: Point2, q: Point2) => distance(p, q) <= tolerance
  for (let index = chains.length - 1; index >= 0; index--) {
    const chain = chains[index]
    for (const segment of chainSegments(chain))
      if (
        !segment.curve &&
        ((near(segment.start, a) && near(segment.end, b)) ||
          (near(segment.start, b) && near(segment.end, a)))
      )
        return { kind: 'segment', chainId: chain.id, startVertexId: segment.startVertexId }
  }
  return null
}

/** Where Merge points puts the merged vertex (SCM14): the first one selected, or the center. */
export type SketchMergeAt = 'first' | 'center'

export interface SketchMergeOptions {
  at?: SketchMergeAt
  /**
   * A point that must stay where it is (the builder: an end of an edge locked to a wall); a vertex
   * bound to a plane (a family profile's `bind`) always is.
   */
  pinned?: (chainId: string, vertexId: string) => boolean
  /** Replacement ids when two joined chains share a vertex id. */
  newVertexId?: IdGenerator
}

/** Whether `ref` stays where it is: bound to a plane, or the consumer's rule. */
export function sketchPointPinned(
  chains: readonly SketchChain[],
  ref: SketchPointRef,
  pinned: SketchMergeOptions['pinned'],
): boolean {
  const vertex = chains
    .find((chain) => chain.id === ref.chainId)
    ?.vertices.find((candidate) => candidate.id === ref.vertexId)
  return !!(vertex && 'bind' in vertex && vertex.bind) || !!pinned?.(ref.chainId, ref.vertexId)
}

const isEnd = (chain: SketchChain, vertexId: string) =>
  !chain.closed && (chain.vertices[0]?.id === vertexId || chain.vertices.at(-1)?.id === vertexId)

/**
 * Merge points (SCM14): the chains with the two selected points made one vertex, and the merged
 * vertex selected. The first point selected stays (with `at: 'center'` both go to their center); a
 * pinned point stays and the other comes to it. Neighbours on one chain lose the segment between
 * them (refused when the chain would vanish); both ends of one open chain close it; ends of two
 * open chains join them; any other pair meets at the point and stays as it is (the loop check
 * shows a branch or a touch).
 */
export function sketchMergePoints(
  chains: readonly SketchChain[],
  selection: readonly SketchSelection[],
  policy: Pick<SketchPolicy, 'axis' | 'toleranceMm'>,
  options: SketchMergeOptions = {},
  noun: SketchPointNoun = 'point',
): SketchPointsResult<{ chains: SketchChain[]; selection: SketchSelection[] }> {
  const selected = selectedSketchPoints(chains, selection, policy, noun)
  if (!selected.ok) return selected
  const messages = sketchPointsMessages(noun)
  const tolerance = toleranceOf(policy)
  let [keep, move] = selected.points
  const keepPinned = sketchPointPinned(chains, keep, options.pinned)
  const movePinned = sketchPointPinned(chains, move, options.pinned)
  if (movePinned && !keepPinned) [keep, move] = [move, keep]
  const pinnedOne = keepPinned !== movePinned
  const target: Point2 =
    options.at === 'center' && !pinnedOne
      ? { x: (keep.x + move.x) / 2, y: (keep.y + move.y) / 2 }
      : { x: keep.x, y: keep.y }
  const chainOf = (id: string) => chains.find((chain) => chain.id === id)!
  const replace = (next: ReadonlyMap<string, SketchChain | null>) =>
    chains.flatMap((chain) => {
      if (!next.has(chain.id)) return [chain]
      const replaced = next.get(chain.id)
      return replaced ? [replaced] : []
    })
  const keptSelection = (chainId: string): SketchSelection[] => [
    { kind: 'vertex', chainId, vertexId: keep.vertexId },
  ]
  const placed = (chain: SketchChain, ref: SketchPointRef) =>
    distance(ref, target) <= 0 ? chain : moveVertex(chain, ref.vertexId, target, tolerance)
  try {
    if (keep.chainId === move.chainId) {
      let chain = chainOf(keep.chainId)
      const n = chain.vertices.length
      const i = chain.vertices.findIndex((vertex) => vertex.id === keep.vertexId)
      const j = chain.vertices.findIndex((vertex) => vertex.id === move.vertexId)
      const adjacent = Math.abs(i - j) === 1 || (chain.closed && Math.abs(i - j) === n - 1 && n > 2)
      if (adjacent) {
        const without = deleteVertex(chain, move.vertexId, tolerance)
        if (!without) return { ok: false, reason: messages.vanish }
        const next = placed(without, keep)
        return {
          ok: true,
          chains: replace(new Map([[chain.id, next]])),
          selection: keptSelection(chain.id),
        }
      }
      if (isEnd(chain, keep.vertexId) && isEnd(chain, move.vertexId)) {
        // The kept point first: closing keeps the first vertex where the ends meet.
        if (chain.vertices[0].id !== keep.vertexId) chain = reverseChain(chain)
        const met = placed(placed(chain, keep), move)
        const closed = setChainClosed(met, true, tolerance)
        return {
          ok: true,
          chains: replace(new Map([[chain.id, closed]])),
          selection: keptSelection(chain.id),
        }
      }
      const next = placed(placed(chain, keep), move)
      return {
        ok: true,
        chains: replace(new Map([[chain.id, next]])),
        selection: keptSelection(chain.id),
      }
    }
    const keepChain = placed(chainOf(keep.chainId), keep)
    const moveChain = placed(chainOf(move.chainId), move)
    if (isEnd(keepChain, keep.vertexId) && isEnd(moveChain, move.vertexId)) {
      const joined = joinChains(keepChain, moveChain, options.newVertexId, tolerance).chain
      return {
        ok: true,
        chains: replace(
          new Map([
            [keepChain.id, joined],
            [moveChain.id, null],
          ]),
        ),
        selection: keptSelection(keepChain.id),
      }
    }
    return {
      ok: true,
      chains: replace(
        new Map([
          [keepChain.id, keepChain],
          [moveChain.id, moveChain],
        ]),
      ),
      selection: keptSelection(keepChain.id),
    }
  } catch (error) {
    if (error instanceof SketchEditError) return { ok: false, reason: error.message }
    throw error
  }
}

/** Chains whose points coincide, as groups of chain indexes (union-find over an x sweep). */
export function coincidentChainGroups(
  chains: readonly SketchChain[],
  tolerance: number,
): number[][] {
  const parent = chains.map((_, index) => index)
  const find = (index: number): number => {
    while (parent[index] !== index) {
      parent[index] = parent[parent[index]]
      index = parent[index]
    }
    return index
  }
  const points = chains
    .flatMap((chain, index) =>
      chain.vertices.map((vertex) => ({ index, x: vertex.x, y: vertex.y })),
    )
    .sort((a, b) => a.x - b.x)
  for (let i = 0; i < points.length; i += 1)
    for (let j = i + 1; j < points.length; j += 1) {
      if (points[j].x - points[i].x > tolerance) break
      if (points[i].index === points[j].index || distance(points[i], points[j]) > tolerance)
        continue
      const a = find(points[i].index),
        b = find(points[j].index)
      if (a !== b) parent[Math.max(a, b)] = Math.min(a, b)
    }
  const groups = new Map<number, number[]>()
  chains.forEach((_, index) => groups.set(find(index), [...(groups.get(find(index)) ?? []), index]))
  return [...groups.values()]
}

/**
 * Select chain (SCM15): every segment of chain `chainId` and of the chains connected to it through
 * coincident points (lines drawn separately and joined end to end, a loop of several chains), the
 * chain itself first. The axis line joins only when it is the one double-clicked.
 */
export function sketchChainSelection(
  chains: readonly SketchChain[],
  chainId: string,
  policy: Pick<SketchPolicy, 'axis' | 'toleranceMm'>,
): SketchSelection[] {
  const start = chains.findIndex((chain) => chain.id === chainId)
  if (start < 0) return []
  const axisId = policy.axis?.chainId
  const candidates = chainId === axisId ? [chains[start]] : chains.filter((c) => c.id !== axisId)
  const group = coincidentChainGroups(candidates, toleranceOf(policy)).find((members) =>
    members.some((index) => candidates[index].id === chainId),
  )
  const members = (group ?? []).map((index) => candidates[index])
  const ordered = [
    ...members.filter((chain) => chain.id === chainId),
    ...members.filter((chain) => chain.id !== chainId),
  ]
  return ordered.flatMap((chain) =>
    chainSegments(chain).map((segment) => ({
      kind: 'segment' as const,
      chainId: chain.id,
      startVertexId: segment.startVertexId,
    })),
  )
}

/**
 * The loose ends of `chains` as the loop check finds them (`assembleLoops`): an end of an open
 * chain that no other open-chain end meets within the tolerance. The axis line has none.
 */
export function sketchLooseEnds(
  chains: readonly SketchChain[],
  policy: Pick<SketchPolicy, 'axis' | 'toleranceMm'>,
): SketchPointRef[] {
  const tolerance = toleranceOf(policy)
  const ends = chains.flatMap((chain) => {
    if (chain.closed || chain.vertices.length < 2 || chain.id === policy.axis?.chainId) return []
    const first = chain.vertices[0],
      last = chain.vertices.at(-1)!
    return [first, last].map((vertex) => ({
      chainId: chain.id,
      vertexId: vertex.id,
      x: vertex.x,
      y: vertex.y,
    }))
  })
  return ends.filter(
    (end, index) =>
      !ends.some((other, otherIndex) => otherIndex !== index && distance(end, other) <= tolerance),
  )
}

/** One gap Close gaps closes: merged when closer than the merge distance, else connected. */
export interface SketchGap {
  readonly kind: 'merge' | 'connect'
  readonly a: SketchPointRef
  readonly b: SketchPointRef
}

/**
 * Close gaps' plan (SCM16): the loose ends paired nearest first, each end in at most one pair; two
 * ends of one chain of two points never pair (that line would double itself). A pair closer than
 * `mergeMm` is merged, any other connected. Empty with no pair to close.
 */
export function sketchCloseGapsPlan(
  chains: readonly SketchChain[],
  policy: Pick<SketchPolicy, 'axis' | 'toleranceMm'>,
  mergeMm: number = SKETCH_POINTS.gapMergeMm,
): SketchGap[] {
  const ends = sketchLooseEnds(chains, policy)
  const sizeOf = new Map(chains.map((chain) => [chain.id, chain.vertices.length]))
  const pairs: { a: number; b: number; d: number }[] = []
  for (let a = 0; a < ends.length; a += 1)
    for (let b = a + 1; b < ends.length; b += 1) {
      if (ends[a].chainId === ends[b].chainId && (sizeOf.get(ends[a].chainId) ?? 0) < 3) continue
      pairs.push({ a, b, d: distance(ends[a], ends[b]) })
    }
  pairs.sort((p, q) => p.d - q.d)
  const used = new Set<number>()
  const gaps: SketchGap[] = []
  for (const pair of pairs) {
    if (used.has(pair.a) || used.has(pair.b)) continue
    used.add(pair.a)
    used.add(pair.b)
    gaps.push({ kind: pair.d < mergeMm ? 'merge' : 'connect', a: ends[pair.a], b: ends[pair.b] })
  }
  return gaps
}

export interface SketchCloseGapsOptions {
  newVertexId: IdGenerator
  newChainId: IdGenerator
  pinned?: SketchMergeOptions['pinned']
}

/**
 * The chains with `gaps` closed: a merged pair moves one end onto the other (a pinned end stays),
 * so the loop check joins them; a connected pair gets a chain of one straight line between them.
 * A merge that would make a zero-length segment is skipped. The count is the gaps closed.
 */
export function sketchCloseGaps(
  chains: readonly SketchChain[],
  gaps: readonly SketchGap[],
  policy: Pick<SketchPolicy, 'toleranceMm'>,
  options: SketchCloseGapsOptions,
): { chains: SketchChain[]; closed: number } {
  const tolerance = toleranceOf(policy)
  const byId = new Map(chains.map((chain) => [chain.id, chain]))
  const added: SketchChain[] = []
  let closed = 0
  for (const gap of gaps) {
    if (gap.kind === 'connect') {
      added.push({
        id: options.newChainId(),
        vertices: [
          { id: options.newVertexId(), x: gap.a.x, y: gap.a.y },
          { id: options.newVertexId(), x: gap.b.x, y: gap.b.y },
        ],
        closed: false,
      })
      closed += 1
      continue
    }
    const [stay, go] =
      sketchPointPinned([...byId.values()], gap.b, options.pinned) &&
      !sketchPointPinned([...byId.values()], gap.a, options.pinned)
        ? [gap.b, gap.a]
        : [gap.a, gap.b]
    const chain = byId.get(go.chainId)
    if (!chain) continue
    try {
      byId.set(chain.id, moveVertex(chain, go.vertexId, { x: stay.x, y: stay.y }, tolerance))
      closed += 1
    } catch (error) {
      if (!(error instanceof SketchEditError)) throw error
    }
  }
  return { chains: [...chains.map((chain) => byId.get(chain.id)!), ...added], closed }
}
