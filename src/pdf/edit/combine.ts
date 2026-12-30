/**
 * Combine shapes, the pure core: Merge, Subtract and Intersect on closed markups of one page, over
 * the exact region boolean of `KN-0` (`addLoops`, `subtractLoops`, `intersectLoops`), the markups
 * read and written through `region-markups.ts` (shared with the Knife). The command is
 * `commands/combine.ts`.
 *
 * - **Kinds (CB2, CB6):** rectangles, ellipses, polygons, clouds, Areas, Perimeters and zones. When
 *   the first combinable markup is a zone, only zones of its zone set take part; otherwise zones do
 *   not. A locked markup takes no part (CB11).
 * - **The keeper (CB3, CB4):** the first selected measurement (Area, Perimeter or zone), else the
 *   first selected markup; `keeperId` picks another when it names a selected markup of those
 *   kinds. A plain shape never wins over a measurement.
 * - **Operations:** Merge folds `addLoops` over the others (`noContact: 'union'`, so a shape apart
 *   becomes another part and a shape inside a filled part is absorbed, not a hole); with
 *   `closeGapsMm > 0` (A6, Merge only) it goes through `unionRegionLoops` instead (jsts: gaps up to
 *   that closed, arcs flattened where rebuilt). Subtract folds `subtractLoops`: a markup that
 *   removes nothing (`no-overlap`) and a cut that empties the keeper (A3) are refused. Intersect
 *   folds `intersectLoops` (A2); an empty result is refused.
 * - **Data:** each edge keeps the edge tags and field values of the input edge it is part of (any
 *   input's; a new edge has none; by place on the gap-closing path); a hole keeps the kind of the
 *   input hole it comes from, a new hole takes `opening` (CB8).
 * - **Pieces (CB7, CB8, CB10):** a region keeper takes the whole result (several parts, holes);
 *   a plain shape keeper takes the largest part and each other part is a copy of it
 *   (`copiedMarkup`), and a hole is refused. The kind follows the keeper by the Knife's rule
 *   (`writeRegionResult`); the scale by `withOriginalScale` (CB11).
 *
 * Pure; page mm.
 */
import type { PdfZoneMarkup } from '../model/markup'
import {
  addLoops,
  intersectLoops,
  isInputSource,
  type RegionBooleanOutcome,
  type RegionBooleanRefusalKey,
  type SketchChain,
  subtractLoops,
} from '../../geometry/sketch'
import { chainBulges } from './line-kinds'
import { copiedMarkup, LOCKED_MARKUP_MESSAGE, type MarkupCommandOptions } from '../commands/markups'
import type { PdfDocument } from '../model/document'
import {
  edgeValuesOf,
  loopsWithEdgeTagsByPlace,
  type PdfEdgeValues,
  withEdgeValues,
} from '../model/edge-tags'
import { withoutImported } from '../model/imported'
import type { PdfMarkup, Point2 } from '../model/markup'
import type { PdfFieldValues } from '../model/field'
import type { PdfMeasureVertex } from '../model/measurement'
import { cleanGeneratedLoop } from '../model/generated-outline'
import { flattenVertices, pointInPolygon } from '../model/polygon'
import { regionFilledArea } from '../model/region'
import { unionRegionLoops } from '../model/region-repair'
import {
  isMultiRegionKind,
  isRegionMarkupKind,
  loopDepths,
  markupRegionInput,
  markupRegionLoops,
  type PdfRegionMarkup,
  regionChains,
  withOriginalScale,
  writeRegionResult,
} from './region-markups'

export const PDF_COMBINE_OPERATIONS = ['merge', 'subtract', 'intersect'] as const
export type PdfCombineOperation = (typeof PDF_COMBINE_OPERATIONS)[number]

/** Combine's sentences: refusals for the menus, the bar and the agent. */
export const COMBINE_MESSAGES = Object.freeze({
  nothing: 'Select markups first.',
  two: 'Select two or more closed shapes to combine.',
  onePage: 'Select markups on one page.',
  kinds: 'Combine works on rectangles, ellipses, polygons, clouds, Areas, Perimeters and zones.',
  zones: 'Zones combine only with zones of the same zone set.',
  locked: LOCKED_MARKUP_MESSAGE,
  missing: 'A selected markup no longer exists.',
  polygonHole: 'A polygon cannot have a hole. Convert to an Area first.',
  noCommon: 'The selected markups have no area in common.',
  covers: 'The cut covers the whole markup; use Delete.',
  failed: 'The shapes could not be combined with gaps closed. Try a smaller gap.',
  refusals: {
    'invalid-loops': 'An outline crosses or touches itself, so it cannot be combined.',
    'invalid-shape': 'An outline crosses or touches itself, so it cannot be combined.',
    'half-ellipse': 'Convert the ellipse to arcs first.',
    'no-overlap': 'A selected markup does not overlap the one it is subtracted from.',
    'too-small': 'The result would be too small.',
    'invalid-result': 'The result would touch itself at a point.',
  } satisfies Record<RegionBooleanRefusalKey, string>,
})

const M = COMBINE_MESSAGES

// ── Candidates and the keeper ─────────────────────────────────────────────────────────────────

/** Which markups take part, in the given order, and why the others do not. */
export interface PdfCombineCandidates {
  candidates: PdfRegionMarkup[]
  refused: { markup: PdfMarkup; reason: string }[]
}

/**
 * The markups of `markups` (in selection order) that take part (CB2, CB6, CB11): closed kinds,
 * unlocked, and zones only of the first combinable markup's zone set (none when it is no zone).
 */
export function combineCandidates(markups: readonly PdfMarkup[]): PdfCombineCandidates {
  const out: PdfCombineCandidates = { candidates: [], refused: [] }
  const first = markups.find((markup) => isRegionMarkupKind(markup.kind))
  // Zones combine with zones of the same fields (a zone may set several).
  const setsOf = (zone: PdfZoneMarkup) =>
    Object.keys(zone.zoneFields ?? {})
      .sort()
      .join('\n')
  const zoneSet = first?.kind === 'zone' ? setsOf(first) : null
  for (const markup of markups) {
    let reason: string | null = null
    if (!isRegionMarkupKind(markup.kind)) reason = M.kinds
    else if ((markup.kind === 'zone') !== (zoneSet !== null)) reason = M.zones
    else if (markup.kind === 'zone' && setsOf(markup) !== zoneSet) reason = M.zones
    else if (markup.locked) reason = M.locked
    if (reason) out.refused.push({ markup, reason })
    else out.candidates.push(markup as PdfRegionMarkup)
  }
  return out
}

/**
 * The keeper of `selection` (combine candidates in selection order; CB3, CB4): `keeperId` when it
 * names one of them of the allowed kinds, else the first measurement (Area, Perimeter, zone), else
 * the first. Null for an empty selection.
 */
export function combineKeeper(
  selection: readonly PdfRegionMarkup[],
  keeperId?: string,
): PdfRegionMarkup | null {
  const measured = selection.some((markup) => isMultiRegionKind(markup.kind))
  const allowed = (markup: PdfRegionMarkup) => !measured || isMultiRegionKind(markup.kind)
  const picked = keeperId
    ? selection.find((markup) => markup.id === keeperId && allowed(markup))
    : undefined
  return picked ?? selection.find(allowed) ?? null
}

// ── Regions ───────────────────────────────────────────────────────────────────────────────────

export interface PdfCombineRegionsInput {
  operation: PdfCombineOperation
  keeper: PdfRegionMarkup
  /** In selection order: added, subtracted or intersected one after another. */
  others: readonly PdfRegionMarkup[]
  /** Merge only (A6): gaps up to this closed, page mm; 0 or absent: exact. */
  closeGapsMm?: number
}

/** The combined region: loops with their edge tags, which are holes, and an area's hole values. */
export interface PdfCombineRegions {
  ok: true
  loops: PdfMeasureVertex[][]
  /** By loop: whether it bounds a hole (odd depth). */
  holes: boolean[]
  /** By loop: a hole's values of holes fields (an input hole's; HF6), null for none. */
  holeFields: (PdfFieldValues | null)[]
  /** Net filled area, page mm². */
  area: number
}

export type PdfCombineRefusal = { ok: false; message: string; points: Point2[] }

/** What a loop was: an outline, or a hole with its values. */
interface LoopRole {
  hole: boolean
  /** A hole's values of holes fields (HF6), null for none. */
  fields: PdfFieldValues | null
}

/**
 * A loop set on the way through the fold: chains, each segment's edge values (its tags and field
 * values, F10), each loop's role.
 */
interface Tracked {
  chains: SketchChain[]
  /** By the id of the vertex a segment starts at. */
  tags: Map<string, PdfEdgeValues | undefined>
  roles: LoopRole[]
}

/** A markup's region as tracked input; its ids prefixed so no two inputs share one. */
function tracked(markup: PdfRegionMarkup, prefix: string): Tracked {
  const loops = markupRegionLoops(markup)
  const chains = markupRegionInput(markup).map((chain) => ({
    ...chain,
    id: prefix + chain.id,
    vertices: chain.vertices.map((vertex) => ({ ...vertex, id: prefix + vertex.id })),
  }))
  const tags = new Map<string, PdfEdgeValues | undefined>()
  chains.forEach((chain, loop) =>
    chain.vertices.forEach((vertex, index) =>
      tags.set(vertex.id, edgeValuesOf(loops[loop][index])),
    ),
  )
  const values = markup.kind === 'measure-area' ? markup.geometry.holeFields : undefined
  const depths = loopDepths(chains)
  const roles = depths.map((depth, loop) => ({
    hole: depth % 2 === 1,
    fields: depth % 2 === 1 ? (values?.[loop] ?? null) : null,
  }))
  return { chains, tags, roles }
}

/** The result of one boolean step, its tags and loop roles carried from both inputs. */
function step(
  current: Tracked,
  shape: Tracked,
  outcome: Extract<RegionBooleanOutcome, { ok: true }>,
): Tracked {
  const tags = new Map<string, PdfEdgeValues | undefined>()
  const depths = loopDepths(outcome.loops)
  const roles = outcome.loops.map((chain, loop): LoopRole => {
    const counts = new Map<string, { role: LoopRole; count: number }>()
    for (const vertex of chain.vertices) {
      const from = outcome.segmentSources[vertex.id]
      if (!from) continue
      let key: string | null = null
      let role: LoopRole | undefined
      if (isInputSource(from)) {
        tags.set(vertex.id, current.tags.get(from.startVertexId))
        key = `a${from.loopIndex}`
        role = current.roles[from.loopIndex]
      } else if (from.shapeIndex !== undefined) {
        const start = shape.chains[from.shapeIndex]?.vertices[from.segmentIndex]
        if (start) tags.set(vertex.id, shape.tags.get(start.id))
        key = `b${from.shapeIndex}`
        role = shape.roles[from.shapeIndex]
      }
      if (key && role) {
        const entry = counts.get(key) ?? { role, count: 0 }
        entry.count++
        counts.set(key, entry)
      }
    }
    let source: LoopRole | null = null
    let most = 0
    for (const { role, count } of counts.values())
      if (count > most) {
        source = role
        most = count
      }
    const hole = depths[loop] % 2 === 1
    // A hole made of an input hole keeps its values; a new one holds none (CB8).
    return {
      hole,
      fields: hole && source?.hole ? source.fields : null,
    }
  })
  return { chains: outcome.loops, tags, roles }
}

const refusal = (message: string, points: readonly Point2[] = []): PdfCombineRefusal => ({
  ok: false,
  message,
  points: points.map(({ x, y }) => ({ x, y })),
})

/** The region of `operation` over the keeper and the others (see the module notes), or a refusal. */
export function combineRegions(
  input: PdfCombineRegionsInput,
): PdfCombineRegions | PdfCombineRefusal {
  const { operation, keeper, others } = input
  if (operation === 'merge' && (input.closeGapsMm ?? 0) > 0)
    return closedGapUnion(keeper, others, input.closeGapsMm!)
  let current = tracked(keeper, '')
  let area = 0
  for (const [index, other] of others.entries()) {
    const shape = tracked(other, `o${index}`)
    const outcome =
      operation === 'merge'
        ? addLoops(current.chains, shape.chains, { noContact: 'union' })
        : operation === 'subtract'
          ? subtractLoops(current.chains, shape.chains)
          : intersectLoops(current.chains, shape.chains)
    if (!outcome.ok) return refusal(M.refusals[outcome.key], outcome.points)
    current = step(current, shape, outcome)
    area = outcome.area
    if (!current.chains.length || area <= 0)
      return refusal(operation === 'subtract' ? M.covers : M.noCommon)
  }
  // Generated outlines come clean: doubled nodes and nodes on a straight line go, where the two
  // edges carry the same tags and fields.
  const loops = current.chains.map((chain) =>
    cleanGeneratedLoop(
      chainBulges(chain).map((vertex, index) =>
        withEdgeValues(vertex, current.tags.get(chain.vertices[index].id)),
      ),
    ),
  )
  return {
    ok: true,
    loops,
    holes: current.roles.map((role) => role.hole),
    holeFields: current.roles.map((role) => (role.hole ? role.fields : null)),
    area,
  }
}

/**
 * Merge with gaps closed (`unionRegionLoops`): edge tags by place (an edge on an input edge keeps
 * its tags), a hole's values from the input hole around its middle, else none.
 */
function closedGapUnion(
  keeper: PdfRegionMarkup,
  others: readonly PdfRegionMarkup[],
  closeGapsMm: number,
): PdfCombineRegions | PdfCombineRefusal {
  const inputs = [keeper, ...others].map((markup) => markupRegionLoops(markup))
  const union = unionRegionLoops(inputs, closeGapsMm)
  if (!union) return refusal(M.failed)
  const loops = loopsWithEdgeTagsByPlace(union, inputs.flat())
  const depths = loopDepths(regionChains(loops))
  const sourceHoles = [keeper, ...others].flatMap((markup, at) => {
    const values = markup.kind === 'measure-area' ? markup.geometry.holeFields : undefined
    const inputDepths = loopDepths(regionChains(inputs[at]))
    return inputs[at].flatMap((loop, index) =>
      inputDepths[index] % 2 === 1
        ? [
            {
              polygon: flattenVertices(loop, true),
              fields: values?.[index] ?? null,
            },
          ]
        : [],
    )
  })
  const holes = depths.map((depth) => depth % 2 === 1)
  const aroundOf = (loop: readonly PdfMeasureVertex[]) => {
    const middle = {
      x: loop.reduce((sum, vertex) => sum + vertex.x, 0) / loop.length,
      y: loop.reduce((sum, vertex) => sum + vertex.y, 0) / loop.length,
    }
    return sourceHoles.find((hole) => pointInPolygon(middle, hole.polygon) === 'inside')
  }
  const holeFields = loops.map((loop, index) =>
    holes[index] ? (aroundOf(loop)?.fields ?? null) : null,
  )
  return { ok: true, loops, holes, holeFields, area: regionFilledArea(loops) }
}

// ── Pieces ────────────────────────────────────────────────────────────────────────────────────

/** The markups a combine writes: the keeper with its new geometry, and copies of it (CB7). */
export interface PdfCombinePieces {
  ok: true
  /** The keeper (its id), with the result or its largest part. */
  kept: PdfMarkup
  /** Plain shapes only: one copy of the keeper per other part, largest first. */
  copies: PdfMarkup[]
}

/**
 * The markups to write for `result` (CB7, CB8, CB10, CB11): a region keeper takes it whole (an
 * area with its hole values when it has any); a plain shape keeper takes its largest part and
 * copies of it the others (`copiedMarkup`, new ids from `options`), a hole refused. The keeper
 * loses its imported link and Auto-setup mark (an edit); its comments stay as they are.
 */
export function combinePieces(
  result: PdfCombineRegions,
  keeper: PdfRegionMarkup,
  document: PdfDocument,
  options?: MarkupCommandOptions,
): PdfCombinePieces | PdfCombineRefusal {
  const base = withoutImported(structuredClone(keeper)) as PdfRegionMarkup
  delete base.autoSetup
  if (isMultiRegionKind(keeper.kind)) {
    const values =
      keeper.kind === 'measure-area' && result.holeFields.some((entry) => entry !== null)
        ? structuredClone(result.holeFields)
        : undefined
    const kept = withOriginalScale(document, keeper, writeRegionResult(base, result.loops, values))
    return { ok: true, kept, copies: [] }
  }
  if (result.holes.some(Boolean)) return refusal(M.polygonHole)
  const parts = result.loops
    .map((loop) => ({ loop, area: regionFilledArea([loop]) }))
    .sort((a, b) => b.area - a.area)
  const [largest, ...rest] = parts
  return {
    ok: true,
    kept: writeRegionResult(base, [largest.loop]),
    copies: rest.map(({ loop }) =>
      writeRegionResult(copiedMarkup(keeper, options) as PdfRegionMarkup, [loop]),
    ),
  }
}
