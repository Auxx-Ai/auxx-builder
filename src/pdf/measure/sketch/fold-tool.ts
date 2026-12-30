/**
 * Fold lines in Edit sketch, the session's own part. A session holds an area's folds by the ids of
 * the vertices they end on, so they follow a dragged point and go with a deleted one; a varying
 * area's point values are held the same way, as a sketch vertex has no place for them. Finish puts
 * both back on the geometry (`withSketchSurface`). Pure.
 *
 * The Fold tool picks an existing point or a place on a straight edge; a place on an edge adds a point
 * there, with the values the surface already has at it (`varyingAtPlace`).
 */
import type { SketchPointInference } from '../../../editor/sketch/sketch-inference'
import type { SketchSnapHold } from '../../../editor/sketch/sketch-inference'
import {
  chainSegments,
  insertVertex,
  type SketchChain,
  SketchEditError,
} from '../../../geometry/sketch'
import type { SketchGripHit } from '../../../editor/sketch/grip-edit'
import type { Point2 } from '../../../geometry/vec2'
import type { PdfMarkup, PdfMarkupGeometry } from '../../model/markup'
import type {
  PdfFoldLine,
  PdfMeasureAreaGeometry,
  PdfMeasureVertex,
  PdfVaryingArrow,
  PdfVaryingValue,
} from '../../model/measurement'
import { withoutVaryingArrow, withVaryingArrow } from '../varying-arrow-edits'
import { FOLD_TEXTS, foldProblem, varyingAtPlace } from '../varying-folds'
import { measureVerticesOfChain, withEllipsesAsChords } from './chains'

/** The Draw field's value of the Fold tool. */
export const SKETCH_FOLD_MODE = 'fold'

/** A fold in a session: the vertices it ends on. */
export interface PdfSketchFold {
  a: string
  b: string
}

/** What a session holds of a varying area, beside its chains. */
export interface PdfSketchSurface {
  /**
   * The points' values by vertex id: saved as the session began, and from the Inspector's rows.
   * `{}`: none, on purpose; absent: what its place gives (`sketchValuesReader`).
   */
  points: Readonly<Record<string, Readonly<Record<string, PdfVaryingValue>>>>
  /** The fields the Slope arrow tool offers (`arrowFieldIdsOf`, VF38); absent: none. */
  fieldIds?: readonly string[]
  /** The area has no varying field or fold yet, and the session offers only the arrow: no Fold. */
  arrowsOnly?: boolean
  /** Fields the Inspector turned to Varies in the session, held until Finish (SI8). */
  varyingFieldIds?: readonly string[]
}

/** Where a fold's end was picked. */
export type PdfSketchFoldPick =
  | { kind: 'vertex'; vertexId: string; point: Point2 }
  | { kind: 'edge'; chainId: string; startVertexId: string; point: Point2 }

/** The Fold tool while it runs. */
export interface PdfSketchFoldTool {
  from: PdfSketchFoldPick | null
  live: Point2 | null
  inference: SketchPointInference | null
  hold?: SketchSnapHold
  /** A press under way that became a drag: `placed` the start, or came with it already `pressed`. */
  drag?: 'placed' | 'pressed'
}

export const newFoldTool = (): PdfSketchFoldTool => ({ from: null, live: null, inference: null })

/** The session's part of an area with varying fields or folds; null for anything else. */
export function pdfSketchSurfaceOf(
  markup: PdfMarkup,
  chains: readonly SketchChain[],
): { surface: PdfSketchSurface; folds: PdfSketchFold[] } | null {
  if (markup.kind !== 'measure-area') return null
  const { loops, folds, varyingFieldIds } = markup.geometry
  if (!varyingFieldIds?.length && !folds?.length) return null
  const points: Record<string, Record<string, PdfVaryingValue>> = {}
  chains.forEach((chain, l) =>
    chain.vertices.forEach((vertex, i) => {
      const varying = loops[l]?.[i]?.varying
      if (varying) points[vertex.id] = varying
    }),
  )
  const idAt = (end: Point2) =>
    chains
      .flatMap((chain) => chain.vertices)
      .find((vertex) => Math.hypot(vertex.x - end.x, vertex.y - end.y) <= 1e-3)?.id
  return {
    surface: { points },
    folds: (folds ?? []).flatMap((fold) => {
      const a = idAt(fold.a)
      const b = idAt(fold.b)
      return a && b ? [{ a, b }] : []
    }),
  }
}

/** The session's folds as lines, on `chains`; a fold whose vertex went is left out. */
export function sketchFoldLines(
  chains: readonly SketchChain[],
  folds: readonly PdfSketchFold[] | undefined,
): PdfFoldLine[] {
  const at = new Map(chains.flatMap((chain) => chain.vertices).map((v) => [v.id, v]))
  return (folds ?? []).flatMap((fold) => {
    const a = at.get(fold.a)
    const b = at.get(fold.b)
    return a && b ? [{ a: { x: a.x, y: a.y }, b: { x: b.x, y: b.y } }] : []
  })
}

/** What a press at `point` picks, through the session's hit test; null over nothing or an arc. */
export function foldPickOf(
  hit: SketchGripHit | null,
  chains: readonly SketchChain[],
): PdfSketchFoldPick | { error: string } {
  if (!hit) return { error: FOLD_TEXTS.pick }
  if (hit.kind === 'vertex') return { kind: 'vertex', vertexId: hit.vertexId, point: hit.point }
  const chain = chains.find((candidate) => candidate.id === hit.chainId)
  const segment = chain && chainSegments(chain).find((s) => s.startVertexId === hit.startVertexId)
  if (!segment || segment.curve) return { error: FOLD_TEXTS.arc }
  return { kind: 'edge', chainId: hit.chainId, startVertexId: hit.startVertexId, point: hit.point }
}

/**
 * `chains` and `folds` with the fold from `from` to `to`: a pick on an edge adds a point there.
 * `{ error }` when it cannot be a fold.
 */
export function withSketchFold(
  chains: readonly SketchChain[],
  folds: readonly PdfSketchFold[] | undefined,
  from: PdfSketchFoldPick,
  to: PdfSketchFoldPick,
  newId: () => string,
): { chains: SketchChain[]; folds: PdfSketchFold[] } | { error: string } {
  const sameEdge =
    from.kind === 'edge' &&
    to.kind === 'edge' &&
    from.chainId === to.chainId &&
    from.startVertexId === to.startVertexId
  if (sameEdge) return { error: FOLD_TEXTS.inside }
  let next = [...chains]
  const place = (pick: PdfSketchFoldPick): string => {
    if (pick.kind === 'vertex') return pick.vertexId
    const id = newId()
    next = next.map((chain) =>
      chain.id === pick.chainId ? insertVertex(chain, pick.startVertexId, pick.point, id) : chain,
    )
    return id
  }
  let fold: PdfSketchFold
  try {
    fold = { a: place(from), b: place(to) }
  } catch (error) {
    if (error instanceof SketchEditError) return { error: error.message }
    throw error
  }
  const loops = next.map(measureVerticesOfChain)
  const others = sketchFoldLines(next, folds)
  const [line] = sketchFoldLines(next, [fold])
  const problem = line ? foldProblem(loops, line, others) : FOLD_TEXTS.ends
  return problem ? { error: problem } : { chains: next, folds: [...(folds ?? []), fold] }
}

const SAME_PLACE_MM = 1e-3
const samePlace = (a: Point2, b: Point2) => Math.hypot(a.x - b.x, a.y - b.y) <= SAME_PLACE_MM

type PointValues = Readonly<Record<string, PdfVaryingValue>>

/** The straight runs between the vertices of `chains` that hold values, each as a loop of two. */
function heldRuns(chains: readonly SketchChain[], surface: PdfSketchSurface): PdfMeasureVertex[][] {
  return chains.flatMap((chain) => {
    const ids = withEllipsesAsChords(chain)
    const held = measureVerticesOfChain(chain).flatMap((vertex, index) => {
      const varying = surface.points[ids[index]?.id]
      return varying ? [{ ...vertex, varying: { ...varying } }] : []
    })
    return held.flatMap((vertex, index) => {
      const next = held[index + 1] ?? (chain.closed ? held[0] : undefined)
      return next && next !== vertex && !vertex.bulge ? [[vertex, next]] : []
    })
  })
}

/**
 * What a place of the outline holds now: a session vertex there that holds values, wherever it
 * began; else a saved point there, whose own values stay, blank too; else the surface as it is now
 * along a straight run; else the surface as it began. By place, not by index, so it holds where
 * Finish rebuilds the loops or joins the chains (`withSketchLoopSides` likewise).
 */
function sketchValuesReader(
  chains: readonly SketchChain[],
  surface: PdfSketchSurface,
  original: PdfMeasureAreaGeometry['loops'],
): (place: Point2) => PointValues | undefined {
  const vertices = chains.flatMap((chain) => chain.vertices)
  const runs = heldRuns(chains, surface)
  return (place) => {
    const holder = vertices.find((vertex) => surface.points[vertex.id] && samePlace(vertex, place))
    if (holder) return surface.points[holder.id]
    if (original.some((loop) => loop.some((vertex) => samePlace(vertex, place))))
      return varyingAtPlace(original, place)
    return varyingAtPlace(runs, place) ?? varyingAtPlace(original, place)
  }
}

const liesOn = (point: Point2, start: Point2, end: Point2): boolean => {
  const run = Math.hypot(end.x - start.x, end.y - start.y)
  if (run <= SAME_PLACE_MM) return false
  const along = (point.x - start.x) * (end.x - start.x) + (point.y - start.y) * (end.y - start.y)
  const off = (end.x - start.x) * (point.y - start.y) - (end.y - start.y) * (point.x - start.x)
  return along > 0 && along < run ** 2 && Math.abs(off) / run <= SAME_PLACE_MM
}

/**
 * `loops` with each session vertex that holds values and is not on them put back on the straight edge
 * it lies on, which it splits, keeping that edge's values: a loop the region repair rebuilt drops
 * points on a straight line (`withoutCollinear`), which would take a value with them. The outline's
 * shape stays. A point on an arc the repair flattened, or swallowed by the region, is gone.
 */
function withHeldPoints(
  loops: readonly (readonly PdfMeasureVertex[])[],
  chains: readonly SketchChain[],
  surface: PdfSketchSurface,
): PdfMeasureVertex[][] {
  const out = loops.map((loop) => [...loop])
  for (const vertex of chains.flatMap((chain) => chain.vertices)) {
    const varying = surface.points[vertex.id]
    if (!varying || !Object.keys(varying).length) continue
    if (out.some((loop) => loop.some((point) => samePlace(point, vertex)))) continue
    for (const loop of out) {
      const at = loop.findIndex(
        (start, index) => !start.bulge && liesOn(vertex, start, loop[(index + 1) % loop.length]),
      )
      if (at < 0) continue
      const { x, y } = vertex
      loop.splice(at + 1, 0, { ...loop[at], x, y, varying: structuredClone(varying) })
      break
    }
  }
  return out
}

/**
 * `surface` with `fieldId` set on the vertices `vertexIds`, and on any other vertex at their places (a
 * line drawn from an existing vertex is a second vertex there); `null` unsets it. Null when nothing
 * changes. It starts from one entry per current vertex with what it carries now, none for a vertex gone
 * (`settledSides`, as for edges): a new point's worked-out value would otherwise change under it when a
 * neighbour was typed, and a blank would fall back to what its place gives.
 */
export function withSketchPointValues(
  surface: PdfSketchSurface,
  chains: readonly SketchChain[],
  original: PdfMeasureAreaGeometry['loops'],
  vertexIds: readonly string[],
  fieldId: string,
  value: PdfVaryingValue | null,
): PdfSketchSurface | null {
  const valuesAt = sketchValuesReader(chains, surface, original)
  const vertices = chains.flatMap((chain) => chain.vertices)
  const named = vertices.filter((vertex) => vertexIds.includes(vertex.id))
  let changed = false
  const points: Record<string, PointValues> = {}
  for (const vertex of vertices) {
    const now = valuesAt(vertex) ?? {}
    points[vertex.id] = now
    if (!named.some((each) => samePlace(each, vertex))) continue
    const { [fieldId]: old, ...others } = now
    if ((old ?? null) === value) continue
    points[vertex.id] = value === null ? others : { ...others, [fieldId]: value }
    changed = true
  }
  return changed ? { ...surface, points } : null
}

/**
 * `geometry`, the loops Finish makes of `chains` (the chains it was made of: a running drag's, for a
 * preview), with the varying area's parts back: the varying fields, each point's values by its place
 * now (`sketchValuesReader`) and the folds that still fit.
 */
export function withSketchSurface<G extends PdfMarkupGeometry>(
  geometry: G,
  original: PdfMarkupGeometry | null,
  chains: readonly SketchChain[],
  surface: PdfSketchSurface,
  folds: readonly PdfSketchFold[] | undefined,
  arrows?: Readonly<Record<string, PdfVaryingArrow>>,
): G {
  if (!original || !('loops' in geometry) || !('loops' in original)) return geometry
  const before = original as PdfMeasureAreaGeometry
  const valuesAt = sketchValuesReader(chains, surface, before.loops)
  const loops = withHeldPoints(
    geometry.loops.map((loop) =>
      loop.map((vertex) => {
        const varying = valuesAt(vertex)
        return varying && Object.keys(varying).length
          ? { ...vertex, varying: structuredClone(varying) as Record<string, PdfVaryingValue> }
          : vertex
      }),
    ),
    chains,
    surface,
  )
  const kept: PdfFoldLine[] = []
  for (const line of sketchFoldLines(chains, folds))
    if (!foldProblem(loops, line, kept)) kept.push(line)
  const {
    folds: _none,
    varyingArrows: _arrows,
    ...rest
  } = geometry as unknown as PdfMeasureAreaGeometry
  // Arrows the session kept stand as saved until replaced; one drawn here clears its field's points.
  const saved = Object.entries(before.varyingArrows ?? {})
  const stayed = saved.filter(([id]) => arrows?.[id])
  const varyingFieldIds = [
    ...new Set([...(before.varyingFieldIds ?? []), ...(surface.varyingFieldIds ?? [])]),
  ]
  let out: PdfMeasureAreaGeometry = {
    ...rest,
    loops,
    ...(varyingFieldIds.length ? { varyingFieldIds } : {}),
    ...(kept.length ? { folds: kept } : {}),
    ...(stayed.length ? { varyingArrows: Object.fromEntries(stayed) } : {}),
  }
  for (const [id, arrow] of Object.entries(arrows ?? {}))
    out = withVaryingArrow(out, id, arrow).geometry
  // One removed in the session leaves its plane's values on the points of the outline Finish makes,
  // but for a value typed on a point after it went.
  for (const [id, arrow] of saved)
    if (!arrows?.[id]) {
      const typed = out.loops
      const planed = withoutVaryingArrow(
        { ...out, varyingArrows: { ...out.varyingArrows, [id]: arrow } },
        id,
      )
      out = {
        ...planed,
        loops: planed.loops.map((loop, l) =>
          loop.map((vertex, i) => {
            const own = typed[l]?.[i]?.varying?.[id]
            return own === undefined
              ? vertex
              : { ...vertex, varying: { ...vertex.varying, [id]: own } }
          }),
        ),
      }
    }
  return out as unknown as G
}
