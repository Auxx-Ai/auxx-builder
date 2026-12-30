/**
 * Snap targets of the markups on a page (PDF-2 decision 7, moved here from `tools/common.ts` and
 * `edit/snap.ts` in PDF-3): line ends and vertices, segment midpoints and nearest points, box
 * corners and centers, ellipse quadrants, callout tips and knees, stroke ends and note anchors.
 * Text markups offer none; markups of hidden layers and the markups being edited neither. A link is
 * no target, since it draws nothing at rest, but its hotspot has own points (its corners and
 * center, an ellipse's quadrants, a polygon's vertices and midpoints), so a dragged or moved link
 * snaps by them as other markups do (`PDF_EDIT_SNAP`). Kinds the provider does not know
 * (measurements, P3-d) offer nothing here: their geometry comes through
 * `PdfSnapContent.measurements`.
 */
import type { Point2 } from '../../geometry/vec2'
import { boxCorners, boxSideMidpoints } from '../markups/geometry/box'
import { stampFrameRing } from '../markups/geometry/stamp'
import type { PdfDocument } from '../model/document'
import type { PdfMarkup } from '../model/markup'
import { bulgeArc } from '../model/polygon'
import { addArc, addStraight, newSink, type PdfTargetSink } from './sink'

/** A snap point a markup offers and, when it is moved, lands by. */
export interface PdfOwnSnapPoint {
  /** The target key (`markup:<id>:v0`, `…:s0:mid`, `…:c`). */
  key: string
  point: Point2
  kind: 'endpoint' | 'midpoint' | 'center' | 'quadrant'
}

/** Positions closer than this are one own point, mm. */
const SAME_POINT_MM = 1e-6

/**
 * The points of a sink as own points: its point targets, then the midpoints of its straight
 * segments that offer one. Each place once.
 */
export function sinkSnapPoints(
  sink: Pick<PdfTargetSink, 'points' | 'segments'>,
): PdfOwnSnapPoint[] {
  const out: PdfOwnSnapPoint[] = []
  const seen = new Set<string>()
  const add = (key: string, point: Point2, kind: PdfOwnSnapPoint['kind']) => {
    const place = `${Math.round(point.x / SAME_POINT_MM)},${Math.round(point.y / SAME_POINT_MM)}`
    if (seen.has(place)) return
    seen.add(place)
    out.push({ key, point: { x: point.x, y: point.y }, kind })
  }
  for (const target of sink.points) {
    if (target.alignOnly) continue
    add(
      target.key,
      target.point,
      target.kind === 'center' || target.kind === 'quadrant' ? target.kind : 'endpoint',
    )
  }
  for (const segment of sink.segments) {
    if (segment.curve || segment.midpoint === false) continue
    add(
      `${segment.key}:mid`,
      { x: (segment.start.x + segment.end.x) / 2, y: (segment.start.y + segment.end.y) / 2 },
      'midpoint',
    )
  }
  return out
}

/**
 * The snap points of one markup, from the same `addMarkupTargets` the targets come from, so a
 * markup offers and uses the same points: ends and vertices, segment midpoints, box corners and
 * center, ellipse quadrants, callout tip and knee. Kinds without targets (text markups, and
 * measurements, whose geometry comes through `PdfSnapContent.measurements`) give none.
 */
export function markupSnapPoints(markup: PdfMarkup): PdfOwnSnapPoint[] {
  const sink = newSink()
  addMarkupTargets(sink, markup)
  return sinkSnapPoints(sink)
}

const cache = new WeakMap<PdfDocument, Map<string, PdfTargetSink>>()

/**
 * The markup targets of `pageId`, cached per document, page and hidden layers; `exceptIds` (the
 * markups an edit moves) bypass the cache.
 */
export function markupTargetSink(
  document: PdfDocument,
  pageId: string,
  hiddenLayerIds: ReadonlySet<string> = new Set(),
  exceptIds?: ReadonlySet<string>,
): PdfTargetSink {
  const key = `${pageId}\u0000${[...hiddenLayerIds].sort().join('\u0000')}`
  const byPage = exceptIds?.size ? null : cache.get(document)
  const cached = byPage?.get(key)
  if (cached) return cached
  const sink = newSink()
  for (const markup of document.records.markups) {
    if (markup.pageId !== pageId || hiddenLayerIds.has(markup.layerId)) continue
    if (exceptIds?.has(markup.id) || markup.kind === 'link') continue
    addMarkupTargets(sink, markup)
  }
  if (!exceptIds?.size) {
    const pages = cache.get(document) ?? new Map<string, PdfTargetSink>()
    pages.set(key, sink)
    cache.set(document, pages)
  }
  return sink
}

function addPath(
  sink: PdfTargetSink,
  id: string,
  path: readonly (Point2 & { bulge?: number })[],
  closed: boolean,
): void {
  path.forEach((point, i) => {
    sink.points.push({ key: `${id}:v${i}`, point: { x: point.x, y: point.y }, align: true })
  })
  const count = closed ? path.length : path.length - 1
  for (let i = 0; i < count; i++) {
    const a = path[i]
    const b = path[(i + 1) % path.length]
    const start = { x: a.x, y: a.y }
    const end = { x: b.x, y: b.y }
    // A polyline's or polygon's arc (PSM-4 Fillet).
    if (a.bulge && Math.hypot(b.x - a.x, b.y - a.y) > 1e-9)
      addArc(sink, `${id}:s${i}`, bulgeArc(start, end, a.bulge), 'markup')
    else addStraight(sink, `${id}:s${i}`, start, end, 'markup', { equalSpan: 'any' })
  }
}

function addMarkupTargets(sink: PdfTargetSink, markup: PdfMarkup): void {
  const id = `markup:${markup.id}`
  switch (markup.kind) {
    case 'line':
    case 'arrow':
      addPath(sink, id, [markup.geometry.start, markup.geometry.end], false)
      return
    case 'polyline':
      addPath(sink, id, markup.geometry.points, false)
      return
    case 'polygon':
    case 'cloud':
      addPath(sink, id, markup.geometry.points, true)
      return
    case 'rectangle':
    case 'text-box':
    case 'callout':
    case 'stamp':
    case 'image': {
      // A snapshot's edges are its frame's: a polygon snapshot's outline (schema 51).
      addPath(
        sink,
        id,
        markup.kind === 'stamp' ? stampFrameRing(markup.geometry) : boxCorners(markup.geometry.box),
        true,
      )
      sink.points.push({ key: `${id}:c`, point: markup.geometry.box.center, kind: 'center' })
      if (markup.kind === 'text-box' || markup.kind === 'callout')
        for (const branch of markup.geometry.leaders) {
          sink.points.push({ key: `${id}:knee-${branch.side}`, point: branch.knee })
          branch.tips.forEach((tip, i) => {
            sink.points.push({ key: `${id}:tip-${branch.side}-${i}`, point: tip })
          })
        }
      return
    }
    case 'ellipse': {
      sink.points.push({ key: `${id}:c`, point: markup.geometry.box.center, kind: 'center' })
      boxSideMidpoints(markup.geometry.box).forEach((point, i) => {
        sink.points.push({ key: `${id}:q${i}`, point, kind: 'quadrant' })
      })
      return
    }
    case 'pen':
    case 'highlighter':
      markup.geometry.strokes.forEach((stroke, s) => {
        const first = stroke[0]
        const last = stroke.at(-1)
        if (first) sink.points.push({ key: `${id}:k${s}a`, point: first })
        if (last && stroke.length > 1) sink.points.push({ key: `${id}:k${s}b`, point: last })
      })
      return
    case 'note':
      sink.points.push({ key: `${id}:a`, point: markup.geometry.anchor })
      return
    // Zones (A7): every loop's corners, edges and arcs.
    case 'zone':
      markup.geometry.loops.forEach((loop, l) => {
        addPath(sink, `${id}:l${l}`, loop, true)
      })
      return
    case 'link': {
      const hotspot = markup.geometry
      if (hotspot.shape === 'polygon') addPath(sink, id, hotspot.points, true)
      else if (hotspot.shape === 'rectangle') {
        addPath(sink, id, boxCorners(hotspot.box), true)
        sink.points.push({ key: `${id}:c`, point: hotspot.box.center, kind: 'center' })
      } else {
        sink.points.push({ key: `${id}:c`, point: hotspot.box.center, kind: 'center' })
        boxSideMidpoints(hotspot.box).forEach((point, i) => {
          sink.points.push({ key: `${id}:q${i}`, point, kind: 'quadrant' })
        })
      }
      return
    }
    default:
      return
  }
}
