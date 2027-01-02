/**
 * The edge model of floor and roof sketch sessions: what each edge says about the surface while the
 * user edits. An entry rides on the segment starting at a vertex (start vertex id → `SlopeEdge`: a
 * slope when the edge defines one, an offset, and on roofs an overhang), beside the chains and the
 * lock intents and in the same session undo steps; Accept re-keys the entries to the assembled
 * loops and they become the record's `edges`.
 *
 * Pure: the presets (Gable, Gambrel, Hip, Mansard, Shed, Flat), the per-edge edits, how entries follow an edit of
 * the chains, and the slope marks. The live ridges and hips are built by the app from the same
 * entries (`src/app/slope-session-overlay-model.ts`), as the engine knows no building geometry.
 */
import { SLOPE_DEFAULTS } from '../../config/editor-policy'
import {
  arcGeometry,
  assembleLoops,
  chainSegments,
  flattenChain,
  type SketchChain,
} from '../../geometry/sketch'
import { signedArea, type Point2 } from '../../geometry/vec2'
import type { SketchCurve, SketchLoop, SketchSegmentRef } from '../../model/sketch'
import {
  definesSlope,
  isSlopeRadians,
  isValidRoundSides,
  onSameCircle,
  secondSlopeOf,
  slopeAboveBreak,
  type SlopedRecordKind,
} from '../../model/slope'
import type {
  EdgeBirdsmouth,
  RoofBreak,
  SlopeEdge,
  SlopeEdgeReturns,
  SlopeEdges,
} from '../../model/slab-shape'
import { wingEndEdges } from '../../model/wing-ends'
import { SLOPE_ARROW_CHAIN_ID } from './slope-arrow'

/** Start vertex id → what the segment starting there says about the surface. */
export type SlopeEdgeIntents = Readonly<Record<string, SlopeEdge>>

export const NO_SLOPE_EDGES: SlopeEdgeIntents = Object.freeze({})

/**
 * The presets of a session's bar. They set which edges define a slope and nothing else, but
 * `gambrel` and `mansard`: a gable and a hip whose break has a flatter second slope, which also set
 * the slopes below and above it.
 */
export type SlopePreset = 'gable' | 'gambrel' | 'shed' | 'hip' | 'mansard' | 'flat'

/** The presets a record kind offers: a floor is flat or has one slope; a roof has them all. */
export const SLOPE_PRESETS: Readonly<Record<SlopedRecordKind, readonly SlopePreset[]>> = {
  roof: ['gable', 'gambrel', 'hip', 'mansard', 'shed', 'flat'],
  floor: ['shed', 'flat'],
}

export const SLOPE_PRESET_LABELS: Readonly<
  Record<SlopedRecordKind, Readonly<Record<SlopePreset, string>>>
> = {
  roof: {
    gable: 'Gable',
    gambrel: 'Gambrel',
    shed: 'Shed',
    hip: 'Hip',
    mansard: 'Mansard',
    flat: 'Flat',
  },
  floor: {
    gable: 'Gable',
    gambrel: 'Gambrel',
    shed: 'One slope',
    hip: 'Hip',
    mansard: 'Mansard',
    flat: 'Flat',
  },
}

type PlainPreset = Exclude<SlopePreset, 'gambrel' | 'mansard'>

/** The preset whose edges `preset` slopes: a gambrel's are a gable's, a mansard's a hip's. */
const plainPreset = (preset: SlopePreset): PlainPreset =>
  preset === 'gambrel' ? 'gable' : preset === 'mansard' ? 'hip' : preset

/** Whether `preset` is a Gambrel or a Mansard: two slopes, the flatter one above the break. */
export const isTwoSlopePreset = (
  preset: SlopePreset | null | undefined,
): preset is 'gambrel' | 'mansard' => preset === 'gambrel' || preset === 'mansard'

/** What the bar says while a preset waits for its edge (the next click on an edge applies it). */
export const SLOPE_PRESET_PICK_PROMPTS: Readonly<Partial<Record<SlopePreset, string>>> = {
  gable: 'Gable: click an edge along the ridge direction to turn the ridge.',
  gambrel: 'Gambrel: click an edge along the ridge direction to turn the ridge.',
  shed: 'Click the low edge.',
}

export const SLOPE_PRESET_NO_OUTLINE = 'Draw the outline first.'

/** The default slope of a newly slope-defining edge of `kind`; below a break, see `slopePresetEdges`. */
export const defaultSlopeRadians = (kind: SlopedRecordKind): number =>
  kind === 'roof' ? SLOPE_DEFAULTS.roofRadians : SLOPE_DEFAULTS.floorRadians

interface Segment {
  startId: string
  endId: string
  start: Point2
  end: Point2
  curved: boolean
  curve?: SketchCurve
}

const segmentsOf = (chain: Pick<SketchChain, 'vertices' | 'closed'>): Segment[] =>
  chainSegments(chain).map((segment) => ({
    startId: segment.startVertexId,
    endId: segment.endVertexId,
    start: segment.start,
    end: segment.end,
    curved: segment.curve !== undefined,
    ...(segment.curve ? { curve: segment.curve } : {}),
  }))

/** Whether two circular arc segments lie on the same circle and sweep the same way. */
function sameCircleArcs(a: Segment, b: Segment): boolean {
  if (a.curve?.kind !== 'arc' || b.curve?.kind !== 'arc') return false
  const ga = arcGeometry(a.start, a.end, a.curve.bulge)
  const gb = arcGeometry(b.start, b.end, b.curve.bulge)
  if (!ga || !gb) return false
  return onSameCircle(ga, gb)
}

/**
 * Consecutive circular arcs of the same circle act as one eave in lists, selection, and edits
 * (RSL11: e.g. the Circle shape saves two 180° arcs). Returns the start vertex ids of the whole
 * group containing `vertexId`, in chain order, or `[vertexId]` for a non-arc or isolated segment.
 */
export function sameCircleArcGroup(chains: readonly SketchChain[], vertexId: string): string[] {
  for (const chain of [...chains, ...assembledOutlines(chains)]) {
    const segs = segmentsOf(chain)
    const idx = segs.findIndex((s) => s.startId === vertexId)
    if (idx < 0) continue
    const target = segs[idx]!
    if (target.curve?.kind !== 'arc') return [vertexId]
    const n = segs.length
    const group = new Set<number>([idx])
    // Walk forward
    for (let step = 1; step < n; step++) {
      const nextIdx = chain.closed ? (idx + step) % n : idx + step
      if (nextIdx >= n || group.has(nextIdx)) break
      if (!sameCircleArcs(target, segs[nextIdx]!)) break
      group.add(nextIdx)
    }
    // Walk backward
    for (let step = 1; step < n; step++) {
      const prevIdx = chain.closed ? (idx - step + n) % n : idx - step
      if (prevIdx < 0 || group.has(prevIdx)) break
      if (!sameCircleArcs(target, segs[prevIdx]!)) break
      group.add(prevIdx)
    }
    return [...group].sort((a, b) => a - b).map((i) => segs[i]!.startId)
  }
  return [vertexId]
}

/** Expands `vertexIds` so any circular arc pulls in its consecutive same-circle siblings (RSL11). */
export function expandCircleArcGroups(
  chains: readonly SketchChain[],
  vertexIds: readonly string[],
): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const id of vertexIds) {
    for (const member of sameCircleArcGroup(chains, id)) {
      if (!seen.has(member)) {
        seen.add(member)
        out.push(member)
      }
    }
  }
  return out
}

/** Whether `segment` of closed `outer` can define a slope (straight, or outward-bulging circular arc). */
function slopableSegments(outer: SketchChain): Segment[] {
  const segs = segmentsOf(outer)
  const areaSign = Math.sign(signedArea(flattenChain(outer)))
  return segs.filter((segment) => {
    if (!segment.curved) return true
    if (segment.curve?.kind !== 'arc' || areaSign === 0) return false
    return segment.curve.bulge * areaSign > 0
  })
}

const allSegments = (chains: readonly SketchChain[]): Segment[] => chains.flatMap(segmentsOf)

const ringArea = (points: readonly Point2[]): number => {
  let sum = 0
  for (let i = 0; i < points.length; i++) {
    const a = points[i]
    const b = points[(i + 1) % points.length]
    sum += a.x * b.y - b.x * a.y
  }
  return Math.abs(sum) / 2
}

/**
 * The closed outlines the open chains make: several that touch end to end (walls picked in any
 * order), or one whose own two ends coincide, as Accept assembles them. Each vertex has the id its segment starts with in its own chain, the
 * key of the segment's entry, also where the outline walks that chain backwards.
 */
function assembledOutlines(chains: readonly SketchChain[]): SketchChain[] {
  const open = chains.filter((chain) => !chain.closed && chain.id !== SLOPE_ARROW_CHAIN_ID)
  if (!open.length) return []
  const { loops, segmentSources } = assembleLoops(open)
  return loops.map((loop) => ({
    id: loop.id,
    closed: true,
    vertices: loop.vertices.map((vertex) => ({
      ...vertex,
      id: segmentSources[loop.id]?.[vertex.id]?.startVertexId ?? vertex.id,
    })),
  }))
}

/**
 * The outline the presets act on: the closed chain with the largest area, or the one that open
 * chains make (`assembledOutlines`); null without one.
 */
export function outerChain(chains: readonly SketchChain[]): SketchChain | null {
  let best: SketchChain | null = null
  let bestArea = 0
  for (const chain of [...chains, ...assembledOutlines(chains)]) {
    if (!chain.closed || chain.vertices.length < 2) continue
    const area = ringArea(flattenChain(chain))
    if (area > bestArea) {
      best = chain
      bestArea = area
    }
  }
  return best
}

/** The straight edges of the outline (the edges that can define a slope), by start vertex id. */
export function outlineEdgeIds(chains: readonly SketchChain[]): string[] {
  const outer = outerChain(chains)
  return outer
    ? segmentsOf(outer)
        .filter((segment) => !segment.curved)
        .map((segment) => segment.startId)
    : []
}

/** The entries whose vertex still starts a segment of `chains` (the same object when all do). */
export function heldSlopeEdges(
  edges: SlopeEdgeIntents,
  chains: readonly SketchChain[],
): SlopeEdgeIntents {
  const starts = new Set(allSegments(chains).map((segment) => segment.startId))
  const entries = Object.entries(edges)
  if (entries.every(([vertexId]) => starts.has(vertexId))) return edges
  return Object.fromEntries(entries.filter(([vertexId]) => starts.has(vertexId)))
}

/**
 * The entries after an edit of the chains. An entry stays with its segment: where the segment still
 * starts at the same vertex it is kept (a moved, stretched or split edge keeps its slope, unlike a
 * wall lock); where the chain was reversed, so the same two vertices are walked the other way, it
 * moves to the segment's new start vertex; where its vertex starts no segment any more it is
 * dropped.
 */
export function followSlopeEdges(
  edges: SlopeEdgeIntents,
  before: readonly SketchChain[],
  after: readonly SketchChain[],
): SlopeEdgeIntents {
  const entries = Object.entries(edges)
  if (!entries.length || before === after) return heldSlopeEdges(edges, after)
  const old = new Map(allSegments(before).map((segment) => [segment.startId, segment]))
  const now = allSegments(after)
  const starts = new Map(now.map((segment) => [segment.startId, segment]))
  const result: Record<string, SlopeEdge> = {}
  for (const [vertexId, edge] of entries) {
    const was = old.get(vertexId)
    const same = starts.get(vertexId)
    if (same && (!was || same.endId === was.endId)) {
      result[vertexId] = edge
      continue
    }
    // Walked the other way: the segment between the same two vertices now starts at the other.
    const reversed = was ? starts.get(was.endId) : undefined
    if (reversed && reversed.endId === vertexId) result[reversed.startId] = edge
    // Split, or its end vertex replaced: the piece that still starts here keeps the entry.
    else if (same) result[vertexId] = edge
  }
  return result
}

/**
 * Session entries (keyed by chain vertices) re-keyed to the assembled loops, as the lock intents
 * are: a loop segment takes the entry of its originating chain segment, also when it is walked
 * against the chain's direction or starts at a vertex merged from another chain.
 */
export function loopSlopeEdges(
  edges: SlopeEdgeIntents,
  loops: readonly SketchLoop[],
  sources: Record<string, Record<string, SketchSegmentRef>>,
): SlopeEdges {
  const result: SlopeEdges = {}
  for (const loop of loops)
    for (const vertex of loop.vertices) {
      const source = sources[loop.id]?.[vertex.id]?.startVertexId ?? vertex.id
      if (Object.hasOwn(edges, source)) result[vertex.id] = { ...edges[source] }
    }
  return result
}

/** The entries of a saved record's `edges` (a copy). */
export function slopeEdgeIntentsFromEdges(edges: SlopeEdges | undefined): SlopeEdgeIntents {
  return Object.fromEntries(Object.entries(edges ?? {}).map(([id, edge]) => [id, { ...edge }]))
}

/** The ids of the slope-defining entries. */
export const slopeDefiningIntents = (edges: SlopeEdgeIntents): string[] =>
  Object.keys(edges).filter((vertexId) => definesSlope(edges[vertexId]))

/** The slope the slope-defining entries share, else null (none, or they differ). */
export function sharedSlope(edges: SlopeEdgeIntents): number | null {
  const slopes = slopeDefiningIntents(edges).map((id) => edges[id].slopeRadians!)
  return slopes.length && slopes.every((slope) => Math.abs(slope - slopes[0]) < 1e-9)
    ? slopes[0]
    : null
}

/** The start vertices of the curved segments of `chains`. */
const curvedSegmentIds = (chains: readonly SketchChain[]): ReadonlySet<string> =>
  new Set(allSegments(chains).flatMap((segment) => (segment.curved ? [segment.startId] : [])))

/**
 * `edges` with exactly `defining` defining a slope; every other value of an entry is kept, but the
 * slope above a break of a curve that no longer slopes (`SLOPE_EDGE_MESSAGES.curvedAbove`).
 */
function withDefining(
  chains: readonly SketchChain[],
  edges: SlopeEdgeIntents,
  defining: ReadonlySet<string>,
  slopeRadians: number,
): SlopeEdgeIntents {
  const curved = curvedSegmentIds(chains)
  const result: Record<string, SlopeEdge> = {}
  for (const [vertexId, edge] of Object.entries(edges)) {
    if (defining.has(vertexId)) continue
    const { slopeRadians: _slope, ...rest } = edge
    if (curved.has(vertexId)) delete rest.aboveSlopeRadians
    if (Object.keys(rest).length) result[vertexId] = rest
  }
  for (const vertexId of defining) {
    const current = Object.hasOwn(edges, vertexId) ? edges[vertexId] : {}
    result[vertexId] = definesSlope(current) ? current : { ...current, slopeRadians }
  }
  return result
}

const direction = (segment: Segment): number =>
  Math.atan2(segment.end.y - segment.start.y, segment.end.x - segment.start.x)

/** Whether two segments are parallel (either way round) within the Gable tolerance. */
function parallel(a: Segment, b: Segment): boolean {
  let turn = Math.abs(direction(a) - direction(b)) % Math.PI
  if (turn > Math.PI / 2) turn = Math.PI - turn
  return turn <= SLOPE_DEFAULTS.parallelToleranceRadians
}

const lengthOf = (segment: Segment): number =>
  Math.hypot(segment.end.x - segment.start.x, segment.end.y - segment.start.y)

/**
 * The edge a preset that needs one starts from when none is picked: the longest straight edge of
 * the outline (a gable's ridge runs along the long side; a shed falls to it).
 */
export function defaultPresetEdgeId(chains: readonly SketchChain[]): string | null {
  const outer = outerChain(chains)
  if (!outer) return null
  let best: Segment | null = null
  for (const segment of segmentsOf(outer))
    if (!segment.curved && (!best || lengthOf(segment) > lengthOf(best) + 1e-6)) best = segment
  return best?.startId ?? null
}

/**
 * Whether Gable leaves the wing ends of the outline unsloped (`wingEndEdges`) instead of following a
 * ridge direction: it has inside corners. An edge clicked after it is switched on its own.
 */
export function gableByWings(chains: readonly SketchChain[]): boolean {
  const outer = outerChain(chains)
  return !!outer && wingEndEdges(outer.vertices) !== null
}

/** What a preset waiting for its edge asks for, or undefined for one that needs none. */
export const slopePresetPickPrompt = (
  preset: SlopePreset,
  chains: readonly SketchChain[],
): string | undefined =>
  plainPreset(preset) === 'gable' && gableByWings(chains)
    ? `${SLOPE_PRESET_LABELS.roof[preset]}: click an edge to switch it between eave and gable end.`
    : SLOPE_PRESET_PICK_PROMPTS[preset]

/** What a preset picked before the outline is closed says while it waits for it. */
export const slopePresetWaitingPrompt = (kind: SlopedRecordKind, preset: SlopePreset): string =>
  `${SLOPE_PRESET_LABELS[kind][preset]} applies when the outline is closed.`

/** Why `preset` cannot describe the drawn outline (a circle has no straight eave), or null. */
export function slopePresetRefusal(
  preset: SlopePreset,
  chains: readonly SketchChain[],
): string | null {
  const outer = outerChain(chains)
  const plain = plainPreset(preset)
  if (!outer || plain === 'flat' || plain === 'hip') return null
  return segmentsOf(outer).some((segment) => !segment.curved)
    ? null
    : `${SLOPE_PRESET_LABELS.roof[preset]} is not available for a round outline.`
}

/** What a preset makes of the edges (`slopePresetEdges`). */
export interface SlopePresetEdges {
  edges: SlopeEdgeIntents
  /** The edge it was applied from; null for a preset that needs none. */
  edgeId: string | null
  /**
   * What the roof's break becomes with these edges: a second slope of this angle, or none (null).
   * Absent: it stays as it is.
   */
  upperSlopeRadians?: number | null
}

/** The edges of a roof that stops being a gambrel or mansard: each goes on at its upper slope. */
const withUpperSlopesOnly = (edges: SlopeEdgeIntents, upperSlopeRadians: number) =>
  Object.fromEntries(
    Object.entries(edges).map(([vertexId, edge]) => {
      if (!definesSlope(edge)) return [vertexId, edge]
      const { aboveSlopeRadians, ...rest } = edge
      return [vertexId, { ...rest, slopeRadians: aboveSlopeRadians ?? upperSlopeRadians }]
    }),
  )

/**
 * The edges `after` a Gambrel or Mansard took them from `before`. On a roof that was neither
 * (`!kept`) the flat ones become steep, and no side keeps an upper slope of its own; on one that
 * was, an edge keeps both while it stays sloped.
 */
function withLowerSlopes(
  before: SlopeEdgeIntents,
  after: SlopeEdgeIntents,
  kept: boolean,
): SlopeEdgeIntents {
  const sloped = new Set(slopeDefiningIntents(before))
  const result: Record<string, SlopeEdge> = {}
  for (const [vertexId, edge] of Object.entries(after)) {
    const next = { ...edge }
    const defines = definesSlope(edge)
    if (!kept && defines && edge.slopeRadians < SLOPE_DEFAULTS.steepEnoughRadians - 1e-9)
      next.slopeRadians = SLOPE_DEFAULTS.belowBreakRadians
    if ((defines || sloped.has(vertexId)) && !(kept && defines && sloped.has(vertexId)))
      delete next.aboveSlopeRadians
    if (Object.keys(next).length) result[vertexId] = next
  }
  return result
}

/**
 * A preset applied to the working outline: which of its straight edges define a slope.
 * - `flat`: none.
 * - `hip`: every straight edge.
 * - `shed`: `edgeId` alone, the low edge.
 * - `gable`: the edges parallel to `edgeId`, the ridge direction (on a rectangle the picked edge
 *   and the one opposite are the eaves; the two others are the gable ends and define no slope).
 *   On an outline with inside corners every edge but the wing ends, whatever `edgeId` (ICR7).
 * - `gambrel`, `mansard`: the edges of `gable` and `hip`, steep below a break with a flatter slope
 *   above it (`upperSlopeRadians`, `withLowerSlopes`).
 * `edgeId` defaults to the longest edge. An edge that already defined a slope keeps its slope,
 * offset and overhang; a newly defining edge takes the slope the defining edges shared, else
 * `slopeRadians`. Nothing else changes, unless the roof with `roofBreak` is a gambrel or mansard, or
 * would be one now, and the preset is a plain one: the break goes and its upper slopes stay. `{ error }` without a closed
 * outline or for an edge that is not a straight edge of it.
 */
export function slopePresetEdges(
  preset: SlopePreset,
  chains: readonly SketchChain[],
  edges: SlopeEdgeIntents,
  options: { slopeRadians: number; edgeId?: string | null; roofBreak?: RoofBreak | null },
): SlopePresetEdges | { error: string } {
  const refusal = slopePresetRefusal(preset, chains)
  if (refusal) return { error: refusal }
  const second = secondSlopeOf({ break: options.roofBreak })
  const upper = isTwoSlopePreset(currentSlopePreset(chains, edges, options.roofBreak))
    ? second!.slopeRadians
    : null
  if (isTwoSlopePreset(preset)) {
    const next = plainPresetEdges(plainPreset(preset), chains, edges, {
      ...options,
      slopeRadians: SLOPE_DEFAULTS.belowBreakRadians,
    })
    return 'error' in next
      ? next
      : {
          ...next,
          edges: withLowerSlopes(edges, next.edges, upper !== null),
          upperSlopeRadians: upper ?? options.slopeRadians,
        }
  }
  if (upper === null) {
    // One made from another set of edges (a gambrel with an edge switched, a shed of two slopes)
    // would read as a gambrel or mansard now: it becomes plain too.
    const plain = plainPresetEdges(plainPreset(preset), chains, edges, options)
    if (
      'error' in plain ||
      !isTwoSlopePreset(currentSlopePreset(chains, plain.edges, options.roofBreak))
    )
      return plain
  }
  const next = plainPresetEdges(
    plainPreset(preset),
    chains,
    withUpperSlopesOnly(edges, second!.slopeRadians),
    options,
  )
  return 'error' in next ? next : { ...next, upperSlopeRadians: null }
}

function plainPresetEdges(
  preset: PlainPreset,
  chains: readonly SketchChain[],
  edges: SlopeEdgeIntents,
  options: { slopeRadians: number; edgeId?: string | null },
): SlopePresetEdges | { error: string } {
  const outer = outerChain(chains)
  if (!outer) return { error: SLOPE_PRESET_NO_OUTLINE }
  const straight = segmentsOf(outer).filter((segment) => !segment.curved)
  const slopable = slopableSegments(outer)
  const slope = sharedSlope(edges) ?? options.slopeRadians
  if (preset === 'flat')
    return { edges: withDefining(chains, edges, new Set(), slope), edgeId: null }
  if (preset === 'hip')
    return {
      edges: withDefining(
        chains,
        edges,
        new Set(slopable.map((segment) => segment.startId)),
        slope,
      ),
      edgeId: null,
    }
  const ends = preset === 'gable' ? wingEndEdges(outer.vertices) : null
  if (ends) {
    const eaves = straight.map((segment) => segment.startId).filter((id) => !ends.has(id))
    return { edges: withDefining(chains, edges, new Set(eaves), slope), edgeId: null }
  }
  const edgeId = options.edgeId ?? defaultPresetEdgeId(chains)
  const picked = straight.find((segment) => segment.startId === edgeId)
  if (!picked) return { error: 'Click a straight edge of the outline.' }
  const defining =
    preset === 'shed'
      ? [picked]
      : straight.filter((segment) => segment === picked || parallel(segment, picked))
  return {
    edges: withDefining(chains, edges, new Set(defining.map((segment) => segment.startId)), slope),
    edgeId: picked.startId,
  }
}

/**
 * The preset the working outline's slope-defining edges amount to, whatever their values: `flat`
 * with none, `hip` with every slopable edge (straight and outward circular arcs), `shed` with one
 * straight edge, `gable` with all the edges of one direction, or all but the wing ends of an
 * outline with inside corners. A gable or hip that goes on flatter above `roofBreak` on every sloped
 * edge is a `gambrel` or `mansard`; steeper (flared) or with a flat top it stays what it is. Null
 * without a closed outline or for any other set.
 */
export function currentSlopePreset(
  chains: readonly SketchChain[],
  edges: SlopeEdgeIntents,
  roofBreak?: RoofBreak | null,
): SlopePreset | null {
  const plain = currentPlainPreset(chains, edges)
  const second = secondSlopeOf({ break: roofBreak })
  if (!second || (plain !== 'gable' && plain !== 'hip')) return plain
  const flatter = slopableSegments(outerChain(chains)!).every(({ startId }) => {
    const edge = Object.hasOwn(edges, startId) ? edges[startId] : undefined
    if (!definesSlope(edge)) return true
    const above = slopeAboveBreak(edge, second)
    return above !== undefined && above < edge.slopeRadians
  })
  if (!flatter) return plain
  return plain === 'gable' ? 'gambrel' : 'mansard'
}

function currentPlainPreset(
  chains: readonly SketchChain[],
  edges: SlopeEdgeIntents,
): PlainPreset | null {
  const outer = outerChain(chains)
  if (!outer) return null
  const slopable = slopableSegments(outer)
  const definingAll = slopable.filter(
    (segment) => Object.hasOwn(edges, segment.startId) && definesSlope(edges[segment.startId]),
  )
  if (!definingAll.length) return 'flat'
  if (definingAll.length === slopable.length) return 'hip'
  const straight = segmentsOf(outer).filter((segment) => !segment.curved)
  if (definingAll.some((segment) => segment.curved)) return null
  const definingIds = new Set(definingAll.map((segment) => segment.startId))
  if (definingIds.size === 1) return 'shed'
  const ends = wingEndEdges(outer.vertices)
  const first = definingAll[0]!
  return straight.every(
    (segment) =>
      definingIds.has(segment.startId) ===
      (ends ? !ends.has(segment.startId) : parallel(segment, first)),
  )
    ? 'gable'
    : null
}

/** One per-edge edit of the session's selection bar. */
export type SlopeEdgeChange =
  | { type: 'defines'; value: boolean; slopeRadians: number }
  | { type: 'slope'; slopeRadians: number }
  | { type: 'offset'; offsetMm: number }
  | { type: 'overhang'; overhangMm: number }
  | { type: 'birdsmouth'; birdsmouth?: EdgeBirdsmouth }
  /** `returns`: what changes on each edge (absent: none); `added`: an edge's returns when it has none. */
  | { type: 'returns'; returns?: Partial<SlopeEdgeReturns>; added?: SlopeEdgeReturns }
  | { type: 'sides'; sides?: number }
  /** The edge's own slope above the roof's break; absent: as the roof, upright without a slope. */
  | { type: 'above'; aboveSlopeRadians?: number }
  /** The edge's face: square to the slope, or absent plumb. Straight edges only. */
  | { type: 'cut'; cut?: 'square' }

/** Refusal of a typed slope that is no slope, of an edge or of a break. */
export const SLOPE_RANGE_REFUSAL = 'Enter a slope greater than 0 and less than 90°.'

/**
 * `edges` with `change` applied to the segments starting at `vertexIds` (expanded across sibling
 * arcs of the same circle when `chains` is given): "Defines slope" on gives an edge its default
 * slope (or keeps the one it has) and off removes the slope, keeping its other values (so a roof
 * edge switched between eave and gable keeps its overhang); Slope also makes the edge
 * slope-defining; Overhang is set with or without a slope; Sides sets flat sides (3..64) or clears
 * to Smooth; Above sets or clears the edge's own slope above the break, also on a straight edge
 * without a slope (a half-hip), which "Defines slope" off clears too, as it makes a gable end; Cut
 * makes a straight edge square to the slope or plumb; an
 * offset or overhang of 0 removes the value.
 * `{ error }` for a value out of range.
 */
export function withSlopeEdgeChange(
  edges: SlopeEdgeIntents,
  vertexIds: readonly string[],
  change: SlopeEdgeChange,
  chains?: readonly SketchChain[],
): { edges: SlopeEdgeIntents } | { error: string } {
  if (
    (change.type === 'slope' || (change.type === 'defines' && change.value)) &&
    !isSlopeRadians(change.slopeRadians)
  )
    return { error: SLOPE_RANGE_REFUSAL }
  if (
    change.type === 'above' &&
    change.aboveSlopeRadians !== undefined &&
    !isSlopeRadians(change.aboveSlopeRadians)
  )
    return { error: SLOPE_RANGE_REFUSAL }
  if (change.type === 'offset' && !Number.isFinite(change.offsetMm))
    return { error: 'Enter a finite edge offset.' }
  if (change.type === 'overhang' && !(Number.isFinite(change.overhangMm) && change.overhangMm >= 0))
    return { error: 'Enter an overhang of 0 or more.' }
  if (
    change.type === 'birdsmouth' &&
    change.birdsmouth !== undefined &&
    !(Number.isFinite(change.birdsmouth.mm) && change.birdsmouth.mm > 0)
  )
    return {
      error:
        change.birdsmouth.mode === 'hap'
          ? 'Enter a HAP greater than 0.'
          : 'Enter a seat cut greater than 0.',
    }
  if (change.type === 'sides' && change.sides !== undefined && !isValidRoundSides(change.sides))
    return { error: 'Enter a whole number of sides from 3 to 64.' }
  const targetIds = chains ? expandCircleArcGroups(chains, vertexIds) : vertexIds
  const curved =
    chains && (change.type === 'above' || change.type === 'cut')
      ? curvedSegmentIds(chains)
      : undefined
  const result: Record<string, SlopeEdge> = { ...edges }
  for (const vertexId of targetIds) {
    const next: SlopeEdge = { ...(Object.hasOwn(edges, vertexId) ? edges[vertexId] : {}) }
    if (change.type === 'defines') {
      if (!change.value) {
        delete next.slopeRadians
        delete next.birdsmouth
        delete next.sides
        delete next.aboveSlopeRadians
      } else {
        if (next.slopeRadians === undefined) next.slopeRadians = change.slopeRadians
        delete next.returns
      }
    } else if (change.type === 'slope') {
      next.slopeRadians = change.slopeRadians
      delete next.returns
    } else if (change.type === 'offset') {
      if (change.offsetMm === 0) delete next.offsetMm
      else next.offsetMm = change.offsetMm
    } else if (change.type === 'overhang') {
      if (change.overhangMm === 0) delete next.overhangMm
      else next.overhangMm = change.overhangMm
    } else if (change.type === 'birdsmouth') {
      if (change.birdsmouth === undefined) delete next.birdsmouth
      else if (next.slopeRadians !== undefined) next.birdsmouth = change.birdsmouth
    } else if (change.type === 'returns') {
      if (change.returns === undefined) delete next.returns
      else if (next.slopeRadians === undefined) {
        const base = next.returns ?? change.added
        if (base) next.returns = { ...base, ...change.returns }
      }
    } else if (change.type === 'sides') {
      if (change.sides === undefined) delete next.sides
      else if (next.slopeRadians !== undefined) next.sides = change.sides
    } else if (change.type === 'above') {
      if (change.aboveSlopeRadians === undefined) delete next.aboveSlopeRadians
      else if (next.slopeRadians !== undefined || !curved?.has(vertexId))
        next.aboveSlopeRadians = change.aboveSlopeRadians
    } else if (change.type === 'cut') {
      if (change.cut === undefined || curved?.has(vertexId)) delete next.cut
      else next.cut = change.cut
    }
    if (Object.keys(next).length) result[vertexId] = next
    else delete result[vertexId]
  }
  return { edges: result }
}

export const sameSlopeEdges = (a: SlopeEdgeIntents, b: SlopeEdgeIntents): boolean =>
  JSON.stringify(Object.entries(a).sort(([x], [y]) => x.localeCompare(y))) ===
  JSON.stringify(Object.entries(b).sort(([x], [y]) => x.localeCompare(y)))

/** Whether the outline makes one sloped plane, by its arrow or its only sloped edge. */
export const isOneSlopedPlane = (
  chains: readonly SketchChain[],
  edges: SlopeEdgeIntents,
): boolean =>
  chains.some((chain) => chain.id === SLOPE_ARROW_CHAIN_ID) ||
  Object.values(edges).filter(definesSlope).length === 1

/** A slope-defining edge of the working outline with what its mark shows. */
export interface SlopeMark {
  /** The start vertex of the edge (the key of its entry). */
  vertexId: string
  start: Point2
  end: Point2
  slopeRadians: number
}

/**
 * The slope marks of a session: one per slope-defining straight segment, and one per sloped
 * same-circle arc group (RSL11: a circle saved as two arcs gets one mark).
 */
export function slopeMarks(chains: readonly SketchChain[], edges: SlopeEdgeIntents): SlopeMark[] {
  const marks: SlopeMark[] = []
  const seenArcIds = new Set<string>()
  for (const segment of allSegments(chains)) {
    const edge = Object.hasOwn(edges, segment.startId) ? edges[segment.startId] : undefined
    if (!edge || !definesSlope(edge)) continue
    if (!segment.curved) {
      marks.push({
        vertexId: segment.startId,
        start: { x: segment.start.x, y: segment.start.y },
        end: { x: segment.end.x, y: segment.end.y },
        slopeRadians: edge.slopeRadians,
      })
      continue
    }
    if (segment.curve?.kind !== 'arc' || seenArcIds.has(segment.startId)) continue
    for (const id of sameCircleArcGroup(chains, segment.startId)) seenArcIds.add(id)
    marks.push({
      vertexId: segment.startId,
      start: { x: segment.start.x, y: segment.start.y },
      end: { x: segment.end.x, y: segment.end.y },
      slopeRadians: edge.slopeRadians,
    })
  }
  return marks
}
