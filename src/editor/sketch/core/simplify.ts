/**
 * Simplify in sketch sessions: the shared core's safe cleanup (`simplifyChain`) over a session's
 * chains, for both apps (the builder's sessions and the PDF's Edit sketch run this core).
 * Record-free: what a consumer keeps beside the chains (the builder's lock intents and slope edges,
 * the PDF's edge tags) comes in as rules.
 *
 * What it acts on: the chains of the selected vertices and segments, or every chain when nothing is
 * selected. The result is one step of the session (`coreSessionApply`), so the session's Undo takes
 * it back and Cancel restores the chains the session opened on.
 *
 * Keep rules (keep the node when the edge data differ):
 * - the chain's own per-edge data: `segmentStyles` and a soffit chain's `edgeTransitions`, both
 *   keyed by start vertex; a consumer's own (`SketchSimplifyRules.canMerge`);
 * - pinned: a vertex a sketch dimension refers to (a vertex reference, or either end of a segment
 *   reference), a vertex bound to a plane (a family profile's `bind`), and the consumer's own;
 * - refused: a removal that would break the session's loop checking (`validateSketch` finds an
 *   issue it did not find before) or that the consumer's `check` refuses (a lock): that node stays,
 *   reported as `refused`, and the rest go.
 *
 * Removing a vertex goes through `deleteVertex`, as the session's Delete does: the merged segment
 * keeps the first segment's style, the removed vertex's own style key is dropped; its soffit
 * transition key is dropped too. Arcs are never touched (the core keeps the nodes next to them).
 */
import {
  deleteVertex,
  runSimplifyTool,
  type SketchChain,
  type SimplifyKeptReason,
  type SimplifyToolRun,
} from '../../../geometry/sketch'
import type { SketchDimension, SketchDimensionRef } from '../../../model/sketch'
import { type SketchPolicy, type SketchValidation, validateSketch } from '../policy'

import {
  SIMPLIFY_NO_SPIKES_MESSAGE,
  type SimplifyToolKey,
  type SimplifyToolSummary,
  simplifyChangeParts,
  simplifySpikesToast,
  simplifyToolLead,
} from './simplify-meta'

export { SKETCH_SIMPLIFY_CHORD, SKETCH_SIMPLIFY_NOTHING_MESSAGE } from './simplify-meta'

/** The safe cleanup's tolerances, in the session's units (model mm, or page mm on a PDF). */
export interface SketchSimplifyTolerances {
  safeDeviationMm: number
  mergeDistanceMm: number
}

/** A session selection item (`SketchSelection` of the grips): what decides the chains acted on. */
export type SketchSimplifySelectionItem = { readonly chainId: string }

/** A consumer's own keep rules, by vertex id within `chain`. */
export interface SketchSimplifyRules {
  /** Whether the edges starting at `beforeId` and `nodeId` may become one (with `beforeId`'s data). */
  canMerge?(chain: SketchChain, beforeId: string, nodeId: string): boolean
  /** Whether a vertex must stay where it is. */
  pinned?(chain: SketchChain, vertexId: string): boolean
  /**
   * The segments the consumer would refuse the step for (a constrained edge moved off its wall),
   * as their start vertices in the chains before the step. The node removed right after each stays,
   * reported as `refused`. Absent or empty: none.
   */
  check?(after: readonly SketchChain[]): readonly string[]
}

export interface SketchSimplifyOptions {
  tolerances: SketchSimplifyTolerances
  /** The chains acted on; null or absent: every chain. */
  targets?: ReadonlySet<string> | null
  /** The session's sketch dimensions: the vertices they refer to stay. */
  dimensions?: readonly SketchDimension[]
  /** The session's policy: a removal its loop checking would newly refuse is not taken. */
  policy?: SketchPolicy
  rules?: SketchSimplifyRules
  /**
   * A special tool with its value in session units (Straighten steps, Sharpen corners, Square
   * corners, Fewer nodes, Remove spikes); absent: the safe cleanup.
   */
  tool?: SimplifyToolRun | null
}

/** A node of the input, in session coordinates. */
export interface SketchSimplifyNode {
  chainId: string
  vertexId: string
  x: number
  y: number
}

/** The safe cleanup of a session's chains: what the count, the hover preview and the click read. */
export interface SketchSimplifyPlan {
  /** The chains after the cleanup (the input array itself when nothing changes). */
  chains: readonly SketchChain[]
  /** Ids of the chains that change. */
  changed: string[]
  /** The nodes that go. */
  removed: SketchSimplifyNode[]
  /** How many of `removed` were doubled nodes (within the merge distance of a neighbour). */
  doubled: number
  /** Nodes that would have gone but stay, with why (G4). */
  kept: (SketchSimplifyNode & { reason: SimplifyKeptReason })[]
  /** Nodes a special tool moves, with where to (`to`). */
  moved: (SketchSimplifyNode & { to: { x: number; y: number } })[]
  /** A special tool's own count (steps, corners, spikes: `SimplifyReport.changes`). */
  changes: number
  /** Nodes of the chains acted on before. */
  nodes: number
  /** Enclosed area of the closed chains acted on and length of every chain acted on, before and after. */
  areaBefore: number
  areaAfter: number
  lengthBefore: number
  lengthAfter: number
  /** Whether a closed chain is acted on (area and perimeter) or only open ones (length). */
  outlines: boolean
}

/** The chains a session's selection acts on: those of its items; with none, null (every chain). */
export function sketchSimplifyTargets(
  chains: readonly SketchChain[],
  selection: readonly SketchSimplifySelectionItem[],
): Set<string> | null {
  const ids = new Set(chains.map((chain) => chain.id))
  const picked = new Set(selection.map((item) => item.chainId).filter((id) => ids.has(id)))
  return picked.size ? picked : null
}

const key = (chainId: string, vertexId: string) => `${chainId}\u0000${vertexId}`

/** Vertex keys a sketch dimension refers to: vertices, and both ends of a segment it measures. */
function dimensionPins(
  chains: readonly SketchChain[],
  dimensions: readonly SketchDimension[],
): Set<string> {
  const pins = new Set<string>()
  const byId = new Map(chains.map((chain) => [chain.id, chain]))
  const pin = (ref: SketchDimensionRef | undefined) => {
    if (!ref || ref.kind === 'external') return
    if (ref.kind === 'vertex') {
      pins.add(key(ref.chainId, ref.vertexId))
      return
    }
    pins.add(key(ref.chainId, ref.startVertexId))
    const chain = byId.get(ref.chainId)
    const index = chain?.vertices.findIndex((vertex) => vertex.id === ref.startVertexId) ?? -1
    if (!chain || index < 0) return
    const end = chain.vertices[(index + 1) % chain.vertices.length]
    if (end) pins.add(key(chain.id, end.id))
  }
  for (const dimension of dimensions) {
    pin(dimension.a)
    pin(dimension.b)
  }
  return pins
}

const sameJson = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)

/** The chain's own per-edge data of the edge starting at `vertexId`. */
const ownEdgeData = (chain: SketchChain, vertexId: string) => [
  chain.segmentStyles?.[vertexId],
  chain.soffit?.edgeTransitions?.[vertexId],
]

/**
 * `chain` without the vertices `vertexIds`, each through `deleteVertex` (styles carried, curves
 * kept: a removed vertex is never next to a curve), and without their soffit transition keys. Null
 * when a deletion is refused (below the chain's minimum).
 */
export function withoutSketchVertices<T extends SketchChain>(
  chain: T,
  vertexIds: readonly string[],
): T | null {
  if (!vertexIds.length) return chain
  let next: T = chain
  for (const id of vertexIds) {
    // A tolerance below zero: the chain may hold a zero-length segment the cleanup removes later.
    const after = deleteVertex(next, id, -1)
    if (!after) return null
    next = after
  }
  const transitions = next.soffit?.edgeTransitions
  if (next.soffit && transitions) {
    const gone = new Set(vertexIds)
    const kept = Object.entries(transitions).filter(([id]) => !gone.has(id))
    if (kept.length !== Object.keys(transitions).length) {
      const { edgeTransitions: _old, ...rest } = next.soffit
      next = {
        ...next,
        soffit: { ...rest, ...(kept.length ? { edgeTransitions: Object.fromEntries(kept) } : {}) },
      }
    }
  }
  return next
}

/** The issues of a validation as comparable counts per kind. */
const issueCounts = (validation: SketchValidation) => {
  const counts = new Map<string, number>()
  for (const issue of validation.issues) counts.set(issue.kind, (counts.get(issue.kind) ?? 0) + 1)
  return counts
}

/** Whether `after` has an issue kind more often than `before` (the step breaks loop checking). */
function worse(before: Map<string, number>, after: Map<string, number>): boolean {
  for (const [kind, count] of after) if (count > (before.get(kind) ?? 0)) return true
  return false
}

const polygonArea = (points: readonly { x: number; y: number }[]) => {
  let sum = 0
  for (let i = 0; i < points.length; i++) {
    const a = points[i],
      b = points[(i + 1) % points.length]
    sum += a.x * b.y - b.x * a.y
  }
  return Math.abs(sum) / 2
}

const pathLength = (points: readonly { x: number; y: number }[], closed: boolean) => {
  let sum = 0
  const count = closed ? points.length : points.length - 1
  for (let i = 0; i < count; i++) {
    const a = points[i],
      b = points[(i + 1) % points.length]
    sum += Math.hypot(b.x - a.x, b.y - a.y)
  }
  return sum
}

/** One pass of the cleanup with the nodes in `refused` kept. */
function planOnce(
  chains: readonly SketchChain[],
  options: SketchSimplifyOptions,
  pins: ReadonlySet<string>,
  refused: ReadonlySet<string>,
): SketchSimplifyPlan {
  const { tolerances, targets, rules } = options
  const removed: SketchSimplifyNode[] = []
  const kept: SketchSimplifyPlan['kept'] = []
  const moved: SketchSimplifyPlan['moved'] = []
  const changed: string[] = []
  let doubled = 0
  let changes = 0
  let nodes = 0
  let areaBefore = 0,
    areaAfter = 0,
    lengthBefore = 0,
    lengthAfter = 0
  let outlines = false
  const next = chains.map((chain) => {
    if (targets && !targets.has(chain.id)) return chain
    const { vertices, closed } = chain
    if (closed) outlines = true
    nodes += vertices.length
    const result = runSimplifyTool(
      options.tool,
      { vertices, closed },
      {
        deviationMm: tolerances.safeDeviationMm,
        mergeDistanceMm: tolerances.mergeDistanceMm,
        canMerge: (before, node) => {
          const a = vertices[before].id,
            b = vertices[node].id
          return (
            sameJson(ownEdgeData(chain, a), ownEdgeData(chain, b)) &&
            (rules?.canMerge?.(chain, a, b) ?? true)
          )
        },
        pinned: (node) => {
          const vertex = vertices[node]
          return (
            pins.has(key(chain.id, vertex.id)) ||
            refused.has(key(chain.id, vertex.id)) ||
            (vertex as { bind?: unknown }).bind != null ||
            (rules?.pinned?.(chain, vertex.id) ?? false)
          )
        },
        isCurved: (vertex) => vertex.curve != null,
      },
    )
    const { report } = result
    areaBefore += closed ? polygonArea(vertices) : 0
    lengthBefore += pathLength(vertices, closed)
    const removedAfter = report.removed.length
      ? withoutSketchVertices(
          chain,
          report.removed.map((index) => vertices[index].id),
        )
      : chain
    const after =
      removedAfter && report.moved.length
        ? withMovedVertices(removedAfter, result.chain.vertices)
        : removedAfter
    const shown = after ?? chain
    areaAfter += closed ? polygonArea(shown.vertices) : 0
    lengthAfter += pathLength(shown.vertices, closed)
    for (const { index, reason } of report.kept) {
      const vertex = vertices[index]
      const isRefused = refused.has(key(chain.id, vertex.id))
      kept.push({
        chainId: chain.id,
        vertexId: vertex.id,
        x: vertex.x,
        y: vertex.y,
        reason: isRefused ? 'refused' : reason,
      })
    }
    if (!after || after === chain) return chain
    changed.push(chain.id)
    changes += report.changes
    const placed = new Map(result.chain.vertices.map((vertex) => [vertex.id, vertex]))
    for (const index of report.moved) {
      const vertex = vertices[index]
      const to = placed.get(vertex.id)
      if (to)
        moved.push({
          chainId: chain.id,
          vertexId: vertex.id,
          x: vertex.x,
          y: vertex.y,
          to: { x: to.x, y: to.y },
        })
    }
    const count = vertices.length
    for (const index of report.removed) {
      const vertex = vertices[index]
      removed.push({ chainId: chain.id, vertexId: vertex.id, x: vertex.x, y: vertex.y })
      const near = [index - 1, index + 1]
        .map((at) => (closed ? (at + count) % count : at))
        .filter((at) => at >= 0 && at < count)
        .some(
          (at) =>
            Math.hypot(vertices[at].x - vertex.x, vertices[at].y - vertex.y) <=
            tolerances.mergeDistanceMm,
        )
      if (near) doubled += 1
    }
    return after
  })
  return {
    chains: changed.length ? next : chains,
    changed,
    removed,
    doubled,
    kept,
    moved,
    changes,
    nodes,
    areaBefore,
    areaAfter,
    lengthBefore,
    lengthAfter,
    outlines,
  }
}

/** `chain` with each vertex at the place `placed` gives it (by id); the rest as they are. */
function withMovedVertices<T extends SketchChain>(
  chain: T,
  placed: readonly { id: string; x: number; y: number }[],
): T {
  const byId = new Map(placed.map((vertex) => [vertex.id, vertex]))
  return {
    ...chain,
    vertices: chain.vertices.map((vertex) => {
      const to = byId.get(vertex.id)
      return to && (to.x !== vertex.x || to.y !== vertex.y)
        ? { ...vertex, x: to.x, y: to.y }
        : vertex
    }),
  }
}

/** The vertex removed right after segment start `startId` of its chain in `plan` (a refusal's node). */
function removedAfter(
  chains: readonly SketchChain[],
  plan: SketchSimplifyPlan,
  startId: string,
): string | null {
  const gone = new Set(plan.removed.map((node) => key(node.chainId, node.vertexId)))
  for (const chain of chains) {
    const index = chain.vertices.findIndex((vertex) => vertex.id === startId)
    if (index < 0) continue
    const next = chain.vertices[(index + 1) % chain.vertices.length]
    if (next && gone.has(key(chain.id, next.id))) return key(chain.id, next.id)
  }
  return null
}

/**
 * The safe cleanup of `chains` (G2, G4, G8): the plan the bar counts and previews and the click
 * applies. A removal the session would refuse stays (`refused`): first the consumer's `check` (a
 * lock), then the loop checking of `policy`, node by node.
 */
export function planSketchSimplify(
  chains: readonly SketchChain[],
  options: SketchSimplifyOptions,
): SketchSimplifyPlan {
  const pins = dimensionPins(chains, options.dimensions ?? [])
  const refused = new Set<string>()
  const baseline = options.policy ? issueCounts(validateSketch(options.policy, chains)) : null
  let plan = planOnce(chains, options, pins, refused)
  for (let pass = 0; pass < 8 && (plan.removed.length || plan.moved.length); pass++) {
    // The consumer's refusal: the node after each refused segment's start stays.
    const refusedStarts = options.rules?.check?.(plan.chains) ?? []
    const blocked = refusedStarts.flatMap((start) => removedAfter(chains, plan, start) ?? [])
    if (blocked.some((node) => !refused.has(node))) {
      for (const node of blocked) refused.add(node)
      plan = planOnce(chains, options, pins, refused)
      continue
    }
    if (!baseline || !options.policy) break
    if (!worse(baseline, issueCounts(validateSketch(options.policy, plan.chains)))) break
    // Loop checking: try the removals one by one; one that adds an issue stays.
    const byChain = new Map<string, string[]>()
    let current = chains
    for (const node of plan.removed) {
      const taken = [...(byChain.get(node.chainId) ?? []), node.vertexId]
      const chain = chains.find((candidate) => candidate.id === node.chainId)!
      const trial = withoutSketchVertices(chain, taken)
      const tried = trial
        ? current.map((candidate) => (candidate.id === chain.id ? trial : candidate))
        : null
      if (tried && !worse(baseline, issueCounts(validateSketch(options.policy, tried)))) {
        byChain.set(node.chainId, taken)
        current = tried
      } else refused.add(key(node.chainId, node.vertexId))
    }
    plan = planOnce(chains, options, pins, refused)
  }
  // Still refused after every pass: nothing changes, every node it would remove is kept.
  if ((plan.removed.length || plan.moved.length) && options.policy && baseline) {
    const broken = worse(baseline, issueCounts(validateSketch(options.policy, plan.chains)))
    const locked = (options.rules?.check?.(plan.chains) ?? []).length > 0
    if (broken || locked)
      return {
        ...plan,
        chains,
        changed: [],
        removed: [],
        moved: [],
        changes: 0,
        doubled: 0,
        kept: [
          ...plan.kept,
          ...plan.removed.map((node) => ({ ...node, reason: 'refused' as const })),
          ...plan.moved.map(({ to: _to, ...node }) => ({ ...node, reason: 'refused' as const })),
        ],
        areaAfter: plan.areaBefore,
        lengthAfter: plan.lengthBefore,
      }
  }
  return plan
}

const nodes = (count: number) => `${count} ${count === 1 ? 'node' : 'nodes'}`

/** How an app writes the plan's area and length (its units and rounding). */
export interface SketchSimplifyFormat {
  area(value: number): string
  length(value: number): string
}

/** The texts of the toast and the hover card (G5, G6). */
export interface SketchSimplifyTexts {
  /** "Simplified: removed 10 nodes · area unchanged" (· "1 node kept"). */
  toast: string
  /** "7 nodes on straight edges", "3 doubled nodes" (only those not zero). */
  counts: string[]
  /** "Area and perimeter unchanged", or the change ("Area −0.40 ft² · perimeter …"). */
  change: string
  /** Why nodes stay ("1 node kept: its edges carry different data"), or null. */
  kept: string | null
}

const MINUS = '−'

/**
 * The plan's texts. "Unchanged" only when the area and length write the same before and after in
 * the app's format (G5). `edgeData` names what differs on two edges ("different data", "different
 * tags").
 */
export function sketchSimplifyTexts(
  plan: SketchSimplifyPlan,
  format: SketchSimplifyFormat,
  edgeData = 'different data',
): SketchSimplifyTexts {
  const areaChanged = format.area(plan.areaBefore) !== format.area(plan.areaAfter)
  const lengthChanged = format.length(plan.lengthBefore) !== format.length(plan.lengthAfter)
  const lengthName = plan.outlines ? 'perimeter' : 'length'
  const signed = (delta: number, written: (value: number) => string) =>
    `${delta < 0 ? MINUS : '+'}${written(Math.abs(delta))}`
  const change =
    !areaChanged && !lengthChanged
      ? plan.outlines
        ? 'area unchanged'
        : 'length unchanged'
      : [
          ...(areaChanged ? [`area ${signed(plan.areaAfter - plan.areaBefore, format.area)}`] : []),
          ...(lengthChanged
            ? [`${lengthName} ${signed(plan.lengthAfter - plan.lengthBefore, format.length)}`]
            : []),
        ].join(' · ')
  const count = (reason: SimplifyKeptReason) =>
    plan.kept.filter((node) => node.reason === reason).length
  const why: Record<SimplifyKeptReason, [string, string]> = {
    'edge-data': [`its edges carry ${edgeData}`, `their edges carry ${edgeData}`],
    pinned: ['a dimension or relation holds it', 'dimensions or relations hold them'],
    refused: [
      'removing it would break the sketch or a lock',
      'removing them would break the sketch or a lock',
    ],
  }
  const keptParts = (['edge-data', 'pinned', 'refused'] as const).flatMap((reason) => {
    const n = count(reason)
    return n ? [`${nodes(n)} kept: ${why[reason][n === 1 ? 0 : 1]}`] : []
  })
  const straight = plan.removed.length - plan.doubled
  const keptCount = plan.kept.length
  return {
    toast: `Simplified: removed ${nodes(plan.removed.length)} · ${change}${keptCount ? ` · ${nodes(keptCount)} kept` : ''}`,
    counts: [
      ...(straight ? [`${nodes(straight)} on straight edges`] : []),
      ...(plan.doubled ? [`${plan.doubled} doubled ${plan.doubled === 1 ? 'node' : 'nodes'}`] : []),
    ],
    change:
      !areaChanged && !lengthChanged
        ? plan.outlines
          ? 'Area and perimeter unchanged'
          : 'Length unchanged'
        : change.charAt(0).toUpperCase() + change.slice(1),
    kept: keptParts.length ? keptParts.join('; ') : null,
  }
}

/**
 * The hover preview's points (session coordinates): the nodes that go and those kept; with a
 * special tool also the nodes' new places (`moved`) and the changed chains as they would be
 * (`outlines`).
 */
export interface SketchSimplifyPreview {
  removed: { x: number; y: number }[]
  kept: { x: number; y: number }[]
  moved?: { x: number; y: number }[]
  outlines?: { points: { x: number; y: number }[]; closed: boolean }[]
}

export const sketchSimplifyPreviewOf = (plan: SketchSimplifyPlan): SketchSimplifyPreview | null =>
  plan.removed.length || plan.kept.length || plan.moved.length
    ? {
        removed: plan.removed.map(({ x, y }) => ({ x, y })),
        kept: plan.kept.map(({ x, y }) => ({ x, y })),
        ...(plan.moved.length ? { moved: plan.moved.map(({ to }) => ({ ...to })) } : {}),
        ...(plan.moved.length || plan.changes
          ? {
              outlines: plan.chains
                .filter((chain) => plan.changed.includes(chain.id))
                .map((chain) => ({
                  points: chain.vertices.map(({ x, y }) => ({ x, y })),
                  closed: chain.closed,
                })),
            }
          : {}),
      }
    : null

/** A special tool's bar texts from a session plan (`format`: the app's lengths and areas). */
export function sketchSimplifyToolSummary(
  tool: SimplifyToolKey,
  plan: SketchSimplifyPlan,
  format: SketchSimplifyFormat,
  edgeData = 'different data',
): SimplifyToolSummary {
  const parts = simplifyChangeParts([
    ...(plan.outlines
      ? [{ name: 'Area', before: plan.areaBefore, after: plan.areaAfter, written: format.area }]
      : []),
    {
      name: plan.outlines ? 'Perimeter' : 'Length',
      before: plan.lengthBefore,
      after: plan.lengthAfter,
      written: format.length,
    },
  ])
  // The kept note names the keep rules (G4); a step the geometry refuses is not a kept node.
  const texts = sketchSimplifyTexts(
    { ...plan, kept: plan.kept.filter((node) => node.reason !== 'refused') },
    format,
    edgeData,
  )
  return {
    lead: simplifyToolLead(tool, {
      changes: plan.changes,
      removed: plan.removed.length,
      moved: plan.moved.length,
      nodes: plan.nodes,
    }),
    parts,
    kept: texts.kept,
    count: plan.removed.length + plan.moved.length,
  }
}

/** Remove spikes' toast from a session plan. */
export function sketchSimplifySpikesToast(
  plan: SketchSimplifyPlan,
  format: SketchSimplifyFormat,
): string {
  if (!plan.changed.length) return SIMPLIFY_NO_SPIKES_MESSAGE
  const { change } = sketchSimplifyTexts(plan, format)
  const counts = {
    changes: plan.changes,
    removed: plan.removed.length,
    moved: plan.moved.length,
    nodes: plan.nodes,
  }
  return simplifySpikesToast(counts, change.charAt(0).toLowerCase() + change.slice(1))
}
