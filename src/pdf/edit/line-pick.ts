/**
 * What a line tool on markups picks under the cursor: the nearest segment of a markup of the
 * line-tool table (`./line-kinds`) within the snap radius, or a straight line of the drawing or a
 * page edge (`PdfPointSnap.axis`, the `edge` snap plan of Mirror) as a fixed line, whichever is
 * nearer. Markup edges win a tie. Markups of hidden layers are no picks. Overlapping picks under
 * the cursor are reached by Tab (`createPdfLinePickCycle`).
 */
import { distance } from '../../geometry/vec2'
import { beyondCursorStability, cycleByKey } from '../../editor/snap/cycling'
import { chainSegments, closestPointOnCurve } from '../../geometry/sketch'
import type { SketchCurve } from '../../model/sketch'
import type { PdfDocument } from '../model/document'
import type { Point2 } from '../model/markup'
import type { PdfAxisPick } from '../snap/provider'
import { markupLineChains, pdfLineKind } from './line-kinds'

/** A segment of a markup: its chain (loop) and segment, the point on it nearest the cursor. */
export interface PdfMarkupLinePick {
  kind: 'markup'
  pageId: string
  markupId: string
  chainId: string
  startVertexId: string
  start: Point2
  end: Point2
  /** The segment's curve (an arc of a measurement); absent: straight. */
  curve?: SketchCurve
  /** The point on the segment nearest the cursor (Trim/Extend: on the part to keep). */
  point: Point2
  /** The vertex id of a free end of an open chain the cursor is at (Align moves that end). */
  freeEnd?: string
}

/** A straight line that never changes: a line of the drawing or an edge of the page. */
export interface PdfFixedLinePick {
  kind: 'fixed'
  pageId: string
  start: Point2
  end: Point2
  point: Point2
  /** What it is, for the status bar ("Drawing line", "Page edge", "Guide line"). */
  label: string
  /** The guide line it is (RG11: Offset copies it, Align moves it); absent: not a guide line. */
  guideLineId?: string
}

export type PdfLinePick = PdfMarkupLinePick | PdfFixedLinePick

export interface PdfLinePickQuery {
  document: PdfDocument
  pageId: string
  point: Point2
  /** The pick radius, mm (the snap radius). */
  radiusMm: number
  hiddenLayerIds?: ReadonlySet<string>
}

/**
 * Every markup segment of the table within the radius, nearest first; on a tie the segment found
 * later (a markup drawn above, the next segment at a shared corner) first.
 */
export function pdfMarkupLinePicksAt(query: PdfLinePickQuery): PdfMarkupLinePick[] {
  const found: { pick: PdfMarkupLinePick; distance: number; order: number }[] = []
  for (const markup of query.document.records.markups) {
    if (markup.pageId !== query.pageId || query.hiddenLayerIds?.has(markup.layerId)) continue
    if (!pdfLineKind(markup)) continue
    for (const chain of markupLineChains(markup)) {
      const segments = chainSegments(chain)
      const firstId = chain.vertices[0]?.id
      const lastId = chain.vertices.at(-1)?.id
      for (const segment of segments) {
        const closest = closestPointOnCurve(segment, query.point)
        if (closest.distance > query.radiusMm) continue
        const start = { x: segment.start.x, y: segment.start.y }
        const end = { x: segment.end.x, y: segment.end.y }
        // A free end of an open chain within the radius of the cursor.
        const ends = chain.closed
          ? []
          : [
              ...(segment.startVertexId === firstId ? [{ id: firstId, at: start }] : []),
              ...(segment.endVertexId === lastId ? [{ id: lastId!, at: end }] : []),
            ]
        const near = ends
          .filter((item) => distance(item.at, query.point) <= query.radiusMm)
          .sort((a, b) => distance(a.at, query.point) - distance(b.at, query.point))[0]
        found.push({
          pick: {
            kind: 'markup',
            pageId: query.pageId,
            markupId: markup.id,
            chainId: chain.id,
            startVertexId: segment.startVertexId,
            start,
            end,
            ...(segment.curve ? { curve: segment.curve } : {}),
            point: { x: closest.point.x, y: closest.point.y },
            ...(near ? { freeEnd: near.id } : {}),
          },
          distance: closest.distance,
          order: found.length,
        })
      }
    }
  }
  return found.sort((a, b) => a.distance - b.distance || b.order - a.order).map((item) => item.pick)
}

/** The nearest markup segment of the table within the radius, or null. */
export const pdfMarkupLinePickAt = (query: PdfLinePickQuery): PdfMarkupLinePick | null =>
  pdfMarkupLinePicksAt(query)[0] ?? null

/**
 * The line tool's picks at the query's cursor, the first the one a click takes: the markup
 * segments nearest first, with the drawing lines and page edges `axes` (the snap's fixed lines at
 * the same cursor, or its one axis pick) each before every markup segment it is nearer than. An
 * axis pick of a markup or a measurement is not taken (its markup is picked here, or takes no
 * part). Tab steps through them.
 */
export function pdfLinePicksAt(
  query: PdfLinePickQuery,
  axes: PdfAxisPick | readonly PdfAxisPick[] | null,
): PdfLinePick[] {
  const picks: PdfLinePick[] = pdfMarkupLinePicksAt(query)
  const fixed = (axes === null ? [] : Array.isArray(axes) ? axes : [axes as PdfAxisPick])
    .filter(
      (axis) =>
        axis.source === 'linework' || axis.source === 'page' || axis.source === 'guide-line',
    )
    .map(
      (axis): PdfFixedLinePick => ({
        kind: 'fixed',
        pageId: query.pageId,
        start: { ...axis.start },
        end: { ...axis.end },
        point: { ...axis.point },
        label: axis.label,
        ...(axis.guideLineId ? { guideLineId: axis.guideLineId } : {}),
      }),
    )
    .sort((a, b) => distance(a.point, query.point) - distance(b.point, query.point))
  for (const line of fixed) {
    const away = distance(line.point, query.point)
    const at = picks.findIndex(
      (pick) => pick.kind === 'markup' && away < distance(pick.point, query.point),
    )
    if (at < 0) picks.push(line)
    else picks.splice(at, 0, line)
  }
  return picks
}

/** The line tool's pick at the query's cursor: the first of `pdfLinePicksAt`. */
export const pdfLinePickAt = (
  query: PdfLinePickQuery,
  axes: PdfAxisPick | readonly PdfAxisPick[] | null,
): PdfLinePick | null => pdfLinePicksAt(query, axes)[0] ?? null

/** A pick's segment, whatever the point on it (Tab cycling's key). */
export const pdfLinePickKey = (pick: PdfLinePick): string =>
  pick.kind === 'markup'
    ? `markup:${pick.markupId}:${pick.chainId}:${pick.startVertexId}`
    : `fixed:${pick.start.x},${pick.start.y}:${pick.end.x},${pick.end.y}`

/**
 * Tab cycling among the line picks under the cursor (the builder's cursor cycling,
 * `src/editor/snap/cycling.ts`): Tab and Shift+Tab step to the next or previous pick; the choice
 * holds while the cursor stays within `INTERACTION_DEFAULTS.cursorStabilityPx` of where Tab was
 * pressed, its point following the cursor along the chosen segment. Moving further, or `reset`
 * (after a click, a new tool), drops it.
 */
export interface PdfLinePickCycle {
  /** The pick at the cursor; `step` ±1 for Tab and Shift+Tab, 0 for a pointer move. */
  pick(
    query: PdfLinePickQuery,
    axes: PdfAxisPick | readonly PdfAxisPick[] | null,
    mmPerPixel: number,
    step?: number,
  ): { pick: PdfLinePick | null; cycled: boolean }
  reset(): void
}

export function createPdfLinePickCycle(): PdfLinePickCycle {
  let anchor: Point2 | null = null
  let chosen: string | null = null
  return {
    pick(query, axes, mmPerPixel, step = 0) {
      const picks = pdfLinePicksAt(query, axes).map((pick) => ({ key: pdfLinePickKey(pick), pick }))
      const position = { x: query.point.x / mmPerPixel, y: query.point.y / mmPerPixel }
      if (beyondCursorStability(anchor, position)) {
        anchor = null
        chosen = null
      }
      if (step) {
        const next = cycleByKey(picks, chosen ?? picks[0]?.key ?? null, step < 0)
        if (!next) return { pick: null, cycled: false }
        anchor ??= position
        chosen = next.key
        return { pick: next.pick, cycled: next.key !== picks[0]?.key }
      }
      const held = chosen ? picks.find((item) => item.key === chosen) : undefined
      if (held) return { pick: held.pick, cycled: held !== picks[0] }
      return { pick: picks[0]?.pick ?? null, cycled: false }
    },
    reset() {
      anchor = null
      chosen = null
    },
  }
}

/** Whether two picks name the same segment at the same point. */
export function samePdfLinePick(a: PdfLinePick | null, b: PdfLinePick | null): boolean {
  if (a === b) return true
  if (!a || !b || a.kind !== b.kind || a.pageId !== b.pageId) return false
  if (a.point.x !== b.point.x || a.point.y !== b.point.y) return false
  if (a.kind === 'markup' && b.kind === 'markup')
    return (
      a.markupId === b.markupId &&
      a.chainId === b.chainId &&
      a.startVertexId === b.startVertexId &&
      a.freeEnd === b.freeEnd
    )
  return (
    a.start.x === b.start.x && a.start.y === b.start.y && a.end.x === b.end.x && a.end.y === b.end.y
  )
}

/**
 * The first pick a line tool starts with when one markup is selected (as the builder's
 * `singlePickLine`): the markup's one straight segment, at its midpoint (no click said where; Trim
 * to Corner keeps the part with it). Null for any other selection: none or several markups, a kind
 * outside the line-tool table, a markup on a hidden layer, more than one segment (no click says
 * which side), or a curve.
 */
export function selectedMarkupLinePick(
  document: PdfDocument,
  ids: readonly string[],
  hiddenLayerIds?: ReadonlySet<string>,
): PdfMarkupLinePick | null {
  if (ids.length !== 1) return null
  const markup = document.records.markups.find((item) => item.id === ids[0])
  if (!markup || !pdfLineKind(markup) || hiddenLayerIds?.has(markup.layerId)) return null
  const chains = markupLineChains(markup)
  if (chains.length !== 1) return null
  const chain = chains[0]!
  const segments = chainSegments(chain)
  if (segments.length !== 1) return null
  const segment = segments[0]!
  if (segment.curve) return null
  const start = { x: segment.start.x, y: segment.start.y }
  const end = { x: segment.end.x, y: segment.end.y }
  return {
    kind: 'markup',
    pageId: markup.pageId,
    markupId: markup.id,
    chainId: chain.id,
    startVertexId: segment.startVertexId,
    start,
    end,
    point: { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 },
  }
}
