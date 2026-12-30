/**
 * Perimeter strips on the PDF side: the edge lengths a band shows (real lengths at the page's
 * calibrated scale, `scaleAt` at each edge's middle; paper mm where the page has no scale), the
 * closed loop under a point (Alt-click takes a zone's or area's whole outline), and a new strip
 * with its connectors. Pure. Geometry of the band itself is in `src/board/strips.ts`; where the
 * tool snaps is `./strip-snap.ts`.
 */
import type { Point2 } from '../../geometry/vec2'
import { pointInPolygon, signedArea } from '../../geometry/vec2'
import { clipOutline } from '../../board/geometry'
import type { BoardClip, BoardItem, BoardPagePoint, BoardStrip } from '../../board/model'
import { cleanChain, newStrip, stripEdgeConnectors, stripEdges } from '../../board/strips'
import type { PdfDocument } from '../model/document'
import type { PdfMarkup } from '../model/markup'
import type { PdfMeasureVertex } from '../model/measurement'
import { flattenVertices } from '../model/polygon'
import { formatMeasureLength } from '../measure/format'
import { scaleAt } from '../measure/scale'
import type { PdfDisplayUnits } from '../app/format'
import { formatBoardLength } from './board-units'

/**
 * The label of each edge of `strip`, in order: its real length, or its paper length in the board's
 * display `units` (BA10, `formatBoardLength`).
 */
export function stripEdgeLabels(
  strip: Pick<BoardStrip, 'chain' | 'closed'>,
  document: Pick<PdfDocument, 'records'> | null,
  pageId: string,
  units: PdfDisplayUnits = 'mm',
): string[] {
  return stripEdges(strip.chain, strip.closed).map((edge) => {
    const middle = { x: (edge.start.x + edge.end.x) / 2, y: (edge.start.y + edge.end.y) / 2 }
    const scale = document ? scaleAt(document, pageId, middle) : null
    return scale
      ? formatMeasureLength(edge.length * scale.ratio, scale.format)
      : `${formatBoardLength(edge.length, units)} paper`
  })
}

/** The band's whole length as a label (calibrated where every edge is), or null. */
export function stripTotalLabel(
  strip: Pick<BoardStrip, 'chain' | 'closed'>,
  document: Pick<PdfDocument, 'records'> | null,
  pageId: string,
): string | null {
  if (!document) return null
  let real = 0
  let format = null
  for (const edge of stripEdges(strip.chain, strip.closed)) {
    const middle = { x: (edge.start.x + edge.end.x) / 2, y: (edge.start.y + edge.end.y) / 2 }
    const scale = scaleAt(document, pageId, middle)
    if (!scale) return null
    real += edge.length * scale.ratio
    format ??= scale.format
  }
  return format ? formatMeasureLength(real, format) : null
}

/** The paths of a markup: closed loops (regions, polygons) and open chains, page mm. */
function markupPaths(markup: PdfMarkup): { points: Point2[]; closed: boolean }[] {
  const geometry = markup.geometry as unknown as Record<string, unknown>
  if (Array.isArray(geometry.loops))
    return (geometry.loops as PdfMeasureVertex[][])
      .map((loop) => ({ points: flattenVertices(loop, true), closed: true }))
      .filter((path) => path.points.length >= 3)
  if (Array.isArray(geometry.points)) {
    const points = geometry.points as PdfMeasureVertex[]
    if (points.length < 2 || typeof points[0]?.x !== 'number') return []
    const closed = markup.kind === 'polygon'
    return [{ points: flattenVertices(points, closed), closed }]
  }
  const line = geometry as { a?: Point2; b?: Point2 }
  if (line.a && line.b && typeof line.a.x === 'number')
    return [{ points: [line.a, line.b], closed: false }]
  return []
}

/**
 * The smallest closed loop of a markup on `pageId` holding `p` (a zone, an area, a perimeter, a
 * polygon): the outline Alt-click takes as a closed chain. Null when none holds it.
 */
export function stripLoopAt(
  document: Pick<PdfDocument, 'records'> | null,
  pageId: string,
  p: BoardPagePoint,
): BoardPagePoint[] | null {
  if (!document) return null
  let best: BoardPagePoint[] | null = null
  let bestArea = Infinity
  for (const markup of document.records.markups) {
    if (markup.pageId !== pageId) continue
    for (const path of markupPaths(markup)) {
      if (!path.closed || !pointInPolygon(p, path.points)) continue
      const area = Math.abs(signedArea(path.points))
      if (area < bestArea) {
        bestArea = area
        best = path.points.map((q) => ({ x: q.x, y: q.y }))
      }
    }
  }
  return best
}

/**
 * A new perimeter strip of the chain picked on `clip` and the connectors to its edges, ready for
 * one `addItems` step; null when the chain has too few points. Named "Perimeter" ("Perimeter 2"…).
 */
export function perimeterStripItems(input: {
  items: readonly BoardItem[]
  clip: BoardClip
  points: readonly BoardPagePoint[]
  closed: boolean
  pageRotationCw?: number
  heightMm?: number
}): BoardItem[] | null {
  const cleaned = cleanChain(input.points, input.closed)
  if (!cleaned) return null
  const taken = new Set(
    input.items.flatMap((item) => (item.kind === 'strip' && item.name ? [item.name] : [])),
  )
  let name = 'Perimeter'
  for (let n = 2; taken.has(name); n++) name = `Perimeter ${n}`
  const strip = newStrip({
    clipId: input.clip.id,
    chain: cleaned.chain,
    closed: cleaned.closed,
    clipOutline: clipOutline(
      input.clip.source.region,
      input.clip.placement,
      input.pageRotationCw ?? 0,
    ),
    zoom: input.clip.placement.zoom,
    ...(input.heightMm ? { heightMm: input.heightMm } : {}),
    name,
  })
  return [strip, ...stripEdgeConnectors(strip)]
}
