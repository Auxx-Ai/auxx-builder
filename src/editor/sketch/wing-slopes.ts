/**
 * Wing slope assignment and courtyard auto-slope on draw (RSL10).
 *
 * Pure: no React, no Three.js, no `src/scene/` imports.
 */
import { chainSegments, type SketchChain } from '../../geometry/sketch'
import { pointSegmentDistance, type Point2 } from '../../geometry/vec2'
import { definesSlope } from '../../model/slope'
import type { SlopeEdge } from '../../model/slab-shape'
import { CLOSED_LOOP_POLICY, validateSketch } from './policy'
import { defaultSlopeRadians, outerChain, sharedSlope, type SlopeEdgeIntents } from './slope-edges'

/** Geometric tolerance (mm) for whether a new wing vertex lies on an old outline edge. */
const OUTLINE_TOUCH_TOLERANCE_MM = 1e-2

/** Reference to a segment on a working sketch chain (for selection after a wing join). */
export interface SketchEdgeRef {
  readonly chainId: string
  readonly startVertexId: string
}

/** Result of classifying and assigning slopes to a wing joined onto a roof outline (RSL4). */
export interface WingSlopesResult {
  /** Full updated edge map (carried edges + newly assigned wing slopes). */
  readonly edges: SlopeEdgeIntents
  /** Newly created wing-side edges (start vertex ids on the new outer loop). */
  readonly sideVertexIds: readonly string[]
  /** Newly created wing-end edges (selected after join so Defines slope is at hand). */
  readonly endEdges: readonly SketchEdgeRef[]
}

interface ChainSegmentInfo {
  readonly startVertexId: string
  readonly endVertexId: string
  readonly start: Point2
  readonly end: Point2
  readonly curved: boolean
}

function segmentsOf(chain: Pick<SketchChain, 'vertices' | 'closed'>): ChainSegmentInfo[] {
  return chainSegments(chain).map((seg) => ({
    startVertexId: seg.startVertexId,
    endVertexId: seg.endVertexId,
    start: seg.start,
    end: seg.end,
    curved: seg.curve !== undefined,
  }))
}

/** Copies the eave fields (slopes, `offsetMm`, `overhangMm`, `birdsmouth`) from `source`. */
function copyEaveValues(source: SlopeEdge): SlopeEdge {
  const result: SlopeEdge = {}
  if (source.slopeRadians !== undefined) result.slopeRadians = source.slopeRadians
  if (source.aboveSlopeRadians !== undefined) result.aboveSlopeRadians = source.aboveSlopeRadians
  if (source.offsetMm !== undefined) result.offsetMm = source.offsetMm
  if (source.overhangMm !== undefined) result.overhangMm = source.overhangMm
  if (source.birdsmouth !== undefined) result.birdsmouth = { ...source.birdsmouth }
  return result
}

/**
 * What is keyed by start vertex (slope edges, lock intents) after a region boolean step: entries of
 * chains the step left alone stay, those of the outlines it read go by `carried` (result start
 * vertex → start vertex of the segment it comes from).
 */
export function carryRegionEntries<T>(
  entries: Readonly<Record<string, T>>,
  oldChains: readonly SketchChain[],
  newChains: readonly SketchChain[],
  carried: Readonly<Record<string, string>>,
): Record<string, T> {
  const kept = new Set(newChains)
  const read = new Set(
    oldChains.flatMap((chain) =>
      kept.has(chain) ? [] : chain.vertices.map((vertex) => vertex.id),
    ),
  )
  const next: Record<string, T> = {}
  for (const [vertexId, value] of Object.entries(entries))
    if (!read.has(vertexId)) next[vertexId] = value
  for (const [start, source] of Object.entries(carried))
    if (Object.hasOwn(entries, source)) next[start] = entries[source]
  return next
}

/** Returns the segment in `candidates` closest to `point`. */
function nearestSegment(
  point: Point2,
  candidates: readonly ChainSegmentInfo[],
): ChainSegmentInfo | null {
  let best: ChainSegmentInfo | null = null
  let bestDist = Infinity
  for (const seg of candidates) {
    const dist = pointSegmentDistance(point, seg.start, seg.end)
    if (dist < bestDist) {
      bestDist = dist
      best = seg
    }
  }
  return best
}

const midpoint = (seg: Pick<ChainSegmentInfo, 'start' | 'end'>): Point2 => ({
  x: (seg.start.x + seg.end.x) / 2,
  y: (seg.start.y + seg.end.y) / 2,
})

/**
 * Classifies newly created outer-loop edges after a closed shape joins a roof's outline and
 * assigns slopes (RSL4):
 * - **Side**: a new edge that meets the old outline (either endpoint lies on an edge of the old
 *   outline). Inherits both slopes, `offsetMm`, `overhangMm`, and `birdsmouth` from the eave it
 *   stands on, or from the nearest eave on the old outline if it stands on an unsloped edge.
 * - **End**: any other new edge. Follows the old roof's other ends: gable (unsloped) if the old
 *   outer outline had any unsloped edge, else an eave with the same values as the sides.
 * - A flat roof (no sloped edge on the old outline) stays flat.
 * - Carried edges keep their existing values through `carried`.
 */
export function assignWingSlopes(
  oldChains: readonly SketchChain[],
  newChains: readonly SketchChain[],
  carried: Readonly<Record<string, string>>,
  oldEdges: SlopeEdgeIntents,
): WingSlopesResult {
  const next = carryRegionEntries(oldEdges, oldChains, newChains, carried)
  const oldOuter = outerChain(oldChains)
  const newOuter = outerChain(newChains)
  if (!oldOuter || !newOuter) {
    return { edges: next, sideVertexIds: [], endEdges: [] }
  }

  const oldSegments = segmentsOf(oldOuter)
  const newSegments = segmentsOf(newOuter)
  const oldEaves = oldSegments.filter(
    (seg) => !seg.curved && definesSlope(oldEdges[seg.startVertexId]),
  )
  const newCreated = newSegments.filter(
    (seg) => !seg.curved && !Object.hasOwn(carried, seg.startVertexId),
  )
  if (!newCreated.length) {
    return { edges: next, sideVertexIds: [], endEdges: [] }
  }

  const sides: { seg: ChainSegmentInfo; template: SlopeEdge | null }[] = []
  const ends: ChainSegmentInfo[] = []

  for (const seg of newCreated) {
    let touchedEave: ChainSegmentInfo | null = null
    let touchedPoint: Point2 | null = null

    for (const pt of [seg.start, seg.end]) {
      for (const oldSeg of oldSegments) {
        if (pointSegmentDistance(pt, oldSeg.start, oldSeg.end) <= OUTLINE_TOUCH_TOLERANCE_MM) {
          if (!touchedPoint) touchedPoint = pt
          if (!oldSeg.curved && definesSlope(oldEdges[oldSeg.startVertexId]) && !touchedEave) {
            touchedEave = oldSeg
          }
        }
      }
    }

    if (touchedPoint) {
      let template: SlopeEdge | null = null
      if (oldEaves.length > 0) {
        const source = touchedEave ?? nearestSegment(touchedPoint, oldEaves)
        if (source) template = copyEaveValues(oldEdges[source.startVertexId])
      }
      sides.push({ seg, template })
    } else {
      ends.push(seg)
    }
  }

  const sideVertexIds = sides.map((entry) => entry.seg.startVertexId)
  const endEdges: SketchEdgeRef[] = ends.map((seg) => ({
    chainId: newOuter.id,
    startVertexId: seg.startVertexId,
  }))

  // A flat roof stays flat (no slopes added).
  if (oldEaves.length === 0) {
    return { edges: next, sideVertexIds, endEdges }
  }

  // Assign eave values to every wing side.
  const sideTemplateByVertex = new Map<string, SlopeEdge>()
  for (const { seg, template } of sides) {
    if (!template) continue
    next[seg.startVertexId] = copyEaveValues(template)
    sideTemplateByVertex.set(seg.startVertexId, template)
    sideTemplateByVertex.set(seg.endVertexId, template)
  }

  // Ends follow the roof's other ends: gable if the old outer outline has any unsloped edge,
  // else an eave with the same values as the sides.
  const oldHasUnsloped = oldSegments.some(
    (seg) => !seg.curved && !definesSlope(oldEdges[seg.startVertexId]),
  )
  if (!oldHasUnsloped) {
    const sideSegments = sides.filter((s) => s.template !== null)
    for (const endSeg of ends) {
      let template =
        sideTemplateByVertex.get(endSeg.startVertexId) ??
        sideTemplateByVertex.get(endSeg.endVertexId) ??
        null
      if (!template && sideSegments.length > 0) {
        const mid = midpoint(endSeg)
        const nearestSide = nearestSegment(
          mid,
          sideSegments.map((s) => s.seg),
        )
        template =
          sideSegments.find((s) => s.seg === nearestSide)?.template ?? sideSegments[0]!.template
      }
      if (!template) {
        const nearest = nearestSegment(midpoint(endSeg), oldEaves)
        if (nearest) template = copyEaveValues(oldEdges[nearest.startVertexId])
      }
      if (template) {
        next[endSeg.startVertexId] = copyEaveValues(template)
      }
    }
  }

  return { edges: next, sideVertexIds, endEdges }
}

/** The values every edge of a courtyard takes (RSL10): the roof's shared slope and overhang. */
function courtyardEaveValues(
  chains: readonly SketchChain[],
  edges: SlopeEdgeIntents,
): SlopeEdge & { slopeRadians: number } {
  // From the roof's existing eaves, the outline's before a courtyard's.
  const outer = outerChain(chains)
  const outerEaves = (outer ? segmentsOf(outer) : []).flatMap((seg) =>
    !seg.curved && definesSlope(edges[seg.startVertexId]) ? [edges[seg.startVertexId]!] : [],
  )
  const eaves = outerEaves.length ? outerEaves : Object.values(edges).filter(definesSlope)
  const overhangMm = eaves.find((edge) => (edge.overhangMm ?? 0) > 0)?.overhangMm
  return {
    slopeRadians: sharedSlope(edges) ?? eaves[0]?.slopeRadians ?? defaultSlopeRadians('roof'),
    ...(overhangMm !== undefined ? { overhangMm } : {}),
  }
}

/**
 * Gives all newly created inner-loop edges of a drawn Courtyard the roof's slope and overhang
 * (RSL10). `loopEdges`: every new edge of the courtyard, the selection after it is drawn.
 */
export function assignCourtyardSlopes(
  oldChains: readonly SketchChain[],
  newChains: readonly SketchChain[],
  carried: Readonly<Record<string, string>>,
  oldEdges: SlopeEdgeIntents,
): { edges: SlopeEdgeIntents; loopEdges: readonly SketchEdgeRef[] } {
  const next = carryRegionEntries(oldEdges, oldChains, newChains, carried)
  const loopEdges: SketchEdgeRef[] = []
  const analysis = validateSketch(CLOSED_LOOP_POLICY, newChains).analysis
  if (!analysis) return { edges: next, loopEdges }
  const eave = courtyardEaveValues(oldChains, oldEdges)
  const chainById = new Map(newChains.map((chain) => [chain.id, chain]))
  for (const { loop, depth } of analysis.loops) {
    if (depth !== 1) continue
    for (const vertex of loop.vertices) {
      const source = analysis.segmentSources[loop.id]?.[vertex.id]
      const startVertexId = source?.startVertexId ?? vertex.id
      if (Object.hasOwn(carried, startVertexId)) continue
      const chainId = source?.chainId ?? loop.id
      loopEdges.push({ chainId, startVertexId })
      const chainVertex = chainById.get(chainId)?.vertices.find((v) => v.id === startVertexId)
      if (!chainVertex?.curve) next[startVertexId] = { ...eave }
    }
  }
  return { edges: next, loopEdges }
}

/**
 * Switches the inner loop whose edges start at `vertexIds` between Opening (no slopes) and
 * Courtyard (every straight edge sloped as a drawn courtyard's; an edge keeps the values it has).
 */
export function switchInnerLoopKind(
  chains: readonly SketchChain[],
  edges: SlopeEdgeIntents,
  vertexIds: readonly string[],
  target: 'opening' | 'courtyard',
): SlopeEdgeIntents {
  const loop = new Set(vertexIds)
  const next: Record<string, SlopeEdge> = {}
  for (const [vertexId, edge] of Object.entries(edges))
    if (target === 'courtyard' || !loop.has(vertexId)) next[vertexId] = edge
  if (target === 'opening') return next
  const eave = courtyardEaveValues(chains, edges)
  for (const seg of chains.flatMap(segmentsOf))
    if (loop.has(seg.startVertexId) && !seg.curved)
      next[seg.startVertexId] = { ...eave, ...edges[seg.startVertexId] }
  return next
}
