/**
 * Bounds, picking and marquee tests of markups on a page, in page mm (PDF-2 brief, P2-f). Picks
 * come back as cursor candidates (`editor/cursor-candidates.ts`) for the PDF's page interactions
 * (`P2-g`), which order them with `orderedCandidates` and cycle them with Tab.
 *
 * - **Edge:** the cursor within half the pen plus `MARKUP_GEOMETRY.pickTolerancePx` of a stroke.
 * - **Box:** inside a text box, callout box, note icon or text-markup quad (whatever their fill).
 * - **Fill:** inside a filled polygon, cloud, rectangle or ellipse; behind every edge and box of
 *   the page (a larger `priority`), so a line over a filled shape stays reachable.
 * - **Label:** with a `MarkupLabelTest`, on the markup's drawn label, wherever it was moved to; a box
 *   behind every edge and box and before fills, so a stacked dimension's line under its neighbour's
 *   text stays reachable. Labels stay out of `markupBounds` (and so the marquee and export's `/Rect`).
 *
 * A later markup draws above an earlier one (render order is the saved order) and picks first.
 */
import type { CursorCandidate } from '../../../editor/cursor-candidates'
import type { Point2 } from '../../../geometry/vec2'
import { pointInPolygon, pointSegmentDistance } from '../../../geometry/vec2'
import type { PdfBox } from '../../../integrations/pdf/page-geometry'
import type { PdfMarkup } from '../../model/markup'
import { isMeasurementKind } from '../../model/measurement'
import { drawingTextSettled, type MarkupDrawing, markupDrawing } from './drawing'
import { bandRevision, type PaperBand, registeredBand } from '../../measure/band'
import {
  countOutlinesRevision,
  type PaperCountOutlines,
  registeredCountOutlines,
} from '../../measure/count-outlines'
import { measurementHitDrawing } from './measurement-hits'
import { MARKUP_GEOMETRY } from './policy'
import { markupPageIndex } from './spatial-index'

/**
 * Whether a markup's fill picks: it has a fill color, or it is a zone, whose inside always picks
 * (its color may be its value's swatch rather than its own).
 */
const isFilled = (markup: PdfMarkup): boolean =>
  markup.kind === 'zone' || markup.style.fillColor !== null

/** The markups of one page as picking sees them. */
export interface MarkupPage {
  /** The page's id: markups of other pages are ignored. */
  id: string
  markups: readonly PdfMarkup[]
  /** Layers switched off: their markups are not picked (decision 11). */
  hiddenLayerIds?: ReadonlySet<string>
}

/**
 * Whether `cursor` (page mm) is on `markup`'s drawn label, within `toleranceMm`. Picking takes this
 * from the view because a label's box needs the document (`markups/label-pick.ts`).
 */
export type MarkupLabelTest = (markup: PdfMarkup, cursor: Point2, toleranceMm: number) => boolean

export type MarkupHitKind = 'edge' | 'box' | 'fill'

/**
 * A pick on a markup: `itemId` is the markup's id. `popup`: on the open popup of a note (or of a
 * text markup's note), not on the markup itself.
 */
export type MarkupCandidate = CursorCandidate & {
  kind: 'item'
  pageId: string
  hit: MarkupHitKind
  popup?: true
  /** An edge hit with the cursor inside one of the markup's boxes: a count's or note's own strokes. */
  insideBox?: true
}

/** Picking priority by hit: fills behind edges and boxes. */
const HIT_PRIORITY: Record<MarkupHitKind, number> = { edge: 0, box: 0, fill: 1 }
/** A label: behind edges and boxes, before fills. */
const LABEL_PRIORITY = 0.5

/**
 * The page's drawable markups in render order (the saved order), skipping other
 * pages and hidden layers. The order is kept per markups array and page (`spatial-index.ts`).
 */
export function markupsInDrawOrder(page: MarkupPage): PdfMarkup[] {
  const hidden = page.hiddenLayerIds
  const { ordered } = pageIndex(page)
  return hidden?.size ? ordered.filter((markup) => !hidden.has(markup.layerId)) : [...ordered]
}

/** The page's index (draw order and grid). */
const pageIndex = (page: MarkupPage) =>
  markupPageIndex(page.markups, page.id, markupBounds, bandRevision() + countOutlinesRevision())

const emptyBox = (): PdfBox => ({
  minX: Number.POSITIVE_INFINITY,
  minY: Number.POSITIVE_INFINITY,
  maxX: Number.NEGATIVE_INFINITY,
  maxY: Number.NEGATIVE_INFINITY,
})
const grow = (box: PdfBox, p: Point2, margin = 0) => {
  box.minX = Math.min(box.minX, p.x - margin)
  box.minY = Math.min(box.minY, p.y - margin)
  box.maxX = Math.max(box.maxX, p.x + margin)
  box.maxY = Math.max(box.maxY, p.y + margin)
}

const boundsCache = new WeakMap<PdfMarkup, PdfBox>()
const measurementDrawings = new WeakMap<
  PdfMarkup,
  { drawing: MarkupDrawing; band: PaperBand | null; counts: PaperCountOutlines | null }
>()

/**
 * What picking sees of a markup: its drawing, or a measurement's measured lines; a Linear band its
 * band as last drawn (`registeredBand`), a sized count its footprints as last drawn
 * (`registeredCountOutlines`).
 */
function hitDrawing(markup: PdfMarkup): MarkupDrawing {
  if (!isMeasurementKind(markup.kind)) return markupDrawing(markup)
  const band = registeredBand(markup)
  const counts = registeredCountOutlines(markup)
  const cached = measurementDrawings.get(markup)
  if (cached && cached.band === band && cached.counts === counts) return cached.drawing
  const drawing = measurementHitDrawing(
    markup as Parameters<typeof measurementHitDrawing>[0],
    band,
    counts,
  )
  measurementDrawings.set(markup, { drawing, band, counts })
  if (cached) boundsCache.delete(markup)
  return drawing
}

/**
 * Everything the markup draws, page mm: strokes with half their width, fills, boxes and the text's
 * laid-out lines (text may run past the bottom of its box). Export writes it as `/Rect`.
 */
export function markupBounds(markup: PdfMarkup): PdfBox {
  // First, so a Linear band drawn anew since drops the bounds it had.
  const drawing = hitDrawing(markup)
  const cached = boundsCache.get(markup)
  if (cached) return cached
  const box = emptyBox()
  for (const fill of drawing.fills) {
    for (const p of fill.ring) grow(box, p)
    for (const ring of fill.otherRings ?? []) for (const p of ring) grow(box, p)
  }
  for (const stroke of drawing.strokes)
    for (const p of stroke.points) grow(box, p, stroke.widthMm / 2)
  for (const ring of drawing.boxes) for (const p of ring) grow(box, p)
  for (const p of textCorners(drawing)) grow(box, p)
  if (!Number.isFinite(box.minX)) {
    box.minX = box.minY = box.maxX = box.maxY = 0
  }
  if (drawingTextSettled(drawing)) boundsCache.set(markup, box)
  return box
}

/**
 * Corners of the drawn text's box on the page: the rich layout's text box (clipped in a Fixed box;
 * past the bottom of a Grow box).
 */
function textCorners(drawing: MarkupDrawing): Point2[] {
  const placed = drawing.richText
  if (!placed) return []
  const box = placed.layout.textBox
  if (!Number.isFinite(box.minX)) return []
  const c = Math.cos(placed.rotationRad)
  const s = Math.sin(placed.rotationRad)
  return [
    { x: box.minX, y: box.minY },
    { x: box.maxX, y: box.minY },
    { x: box.maxX, y: box.maxY },
    { x: box.minX, y: box.maxY },
  ].map((p) => ({ x: placed.at.x + p.x * c - p.y * s, y: placed.at.y + p.x * s + p.y * c }))
}

/** The union of `boxes`; null when empty. */
export function unionBounds(boxes: Iterable<PdfBox>): PdfBox | null {
  const out = emptyBox()
  for (const b of boxes) {
    grow(out, { x: b.minX, y: b.minY })
    grow(out, { x: b.maxX, y: b.maxY })
  }
  return Number.isFinite(out.minX) ? out : null
}

/** Distance from `p` to a polyline (closed: back to its first point). */
export function pathDistance(p: Point2, points: readonly Point2[], closed: boolean): number {
  if (points.length === 1) return Math.hypot(p.x - points[0].x, p.y - points[0].y)
  let best = Number.POSITIVE_INFINITY
  const count = closed ? points.length : points.length - 1
  for (let i = 0; i < count; i++)
    best = Math.min(best, pointSegmentDistance(p, points[i], points[(i + 1) % points.length]))
  return best
}

/** The best hit on one markup, or null. `tolerance` is page mm beyond half the pen. */
export function markupHit(
  markup: PdfMarkup,
  cursor: Point2,
  toleranceMm: number,
): { hit: MarkupHitKind; distanceMm: number; insideBox?: true } | null {
  const b = markupBounds(markup)
  if (
    cursor.x < b.minX - toleranceMm ||
    cursor.x > b.maxX + toleranceMm ||
    cursor.y < b.minY - toleranceMm ||
    cursor.y > b.maxY + toleranceMm
  )
    return null
  const drawing = hitDrawing(markup)
  let edge = Number.POSITIVE_INFINITY
  for (const stroke of drawing.strokes) {
    const d = pathDistance(cursor, stroke.points, stroke.closed) - stroke.widthMm / 2
    edge = Math.min(edge, Math.max(0, d))
  }
  const inBox = drawing.boxes.some((ring) => pointInPolygon(cursor, ring))
  if (edge <= toleranceMm)
    return { hit: 'edge', distanceMm: edge, ...(inBox ? { insideBox: true as const } : {}) }
  if (inBox) return { hit: 'box', distanceMm: 0 }
  const filled = drawing.fills.some(
    (fill) => (fill.color !== 'fill' || isFilled(markup)) && pointInPolygon(cursor, fill.ring),
  )
  return filled ? { hit: 'fill', distanceMm: 0 } : null
}

/**
 * Cursor candidates for the markups of `page` under `cursor` (page mm); `mmPerPixel` converts the
 * pick tolerance. One candidate per markup, its best hit; the topmost markup has the smallest
 * `depth`. Unordered: callers sort with `orderedCandidates`. `onLabel` adds hits on drawn labels.
 */
export function markupHitsAt(
  page: MarkupPage,
  cursor: Point2,
  mmPerPixel: number,
  onLabel?: MarkupLabelTest,
): MarkupCandidate[] {
  const tolerance = MARKUP_GEOMETRY.pickTolerancePx * mmPerPixel
  const { ordered, query } = pageIndex(page)
  const hidden = page.hiddenLayerIds
  const hits = new Map<number, MarkupCandidate>()
  const add = (
    position: number,
    hit: MarkupHitKind,
    distanceMm: number,
    priority?: number,
    insideBox?: true,
  ) =>
    hits.set(position, {
      kind: 'item',
      key: ordered[position].id,
      itemId: ordered[position].id,
      pageId: page.id,
      hit,
      ...(insideBox ? { insideBox } : {}),
      // Topmost smallest; hidden markups leave gaps, which keep the order.
      depth: ordered.length - 1 - position,
      priority: priority ?? HIT_PRIORITY[hit],
      proximity: distanceMm / mmPerPixel,
      point: { x: cursor.x, y: cursor.y },
    })
  const near = query({
    minX: cursor.x - tolerance,
    minY: cursor.y - tolerance,
    maxX: cursor.x + tolerance,
    maxY: cursor.y + tolerance,
  })
  for (const position of near) {
    const markup = ordered[position]
    if (hidden?.has(markup.layerId)) continue
    const found = markupHit(markup, cursor, tolerance)
    if (found) add(position, found.hit, found.distanceMm, undefined, found.insideBox)
  }
  // Not through the grid: a moved label stands outside the markup's bounds.
  if (onLabel)
    ordered.forEach((markup, position) => {
      if (hidden?.has(markup.layerId)) return
      const found = hits.get(position)
      if ((!found || found.hit === 'fill') && onLabel(markup, cursor, tolerance))
        add(position, 'box', 0, LABEL_PRIORITY)
    })
  return [...hits.values()]
}

const inside = (p: Point2, r: PdfBox) =>
  p.x >= r.minX && p.x <= r.maxX && p.y >= r.minY && p.y <= r.maxY

/** Whether segment `a`–`b` meets the rectangle `r` (Liang–Barsky). */
export function segmentMeetsRect(a: Point2, b: Point2, r: PdfBox): boolean {
  if (inside(a, r) || inside(b, r)) return true
  const dx = b.x - a.x
  const dy = b.y - a.y
  let t0 = 0
  let t1 = 1
  for (const [p, q] of [
    [-dx, a.x - r.minX],
    [dx, r.maxX - a.x],
    [-dy, a.y - r.minY],
    [dy, r.maxY - a.y],
  ] as const) {
    if (p === 0) {
      if (q < 0) return false
      continue
    }
    const t = q / p
    if (p < 0) t0 = Math.max(t0, t)
    else t1 = Math.min(t1, t)
    if (t0 > t1) return false
  }
  return true
}

/** Window selection: the markup's bounds lie wholly inside `rect` (page mm). */
export function markupInsideRect(markup: PdfMarkup, rect: PdfBox): boolean {
  const b = markupBounds(markup)
  return b.minX >= rect.minX && b.maxX <= rect.maxX && b.minY >= rect.minY && b.maxY <= rect.maxY
}

/**
 * Crossing selection: the markup lies inside `rect`, one of its strokes or boxes meets it, or the
 * rectangle lies within one of its boxes or filled areas.
 */
export function markupCrossesRect(markup: PdfMarkup, rect: PdfBox): boolean {
  const b = markupBounds(markup)
  if (b.maxX < rect.minX || b.minX > rect.maxX || b.maxY < rect.minY || b.minY > rect.maxY)
    return false
  if (markupInsideRect(markup, rect)) return true
  const drawing = hitDrawing(markup)
  const meets = (points: readonly Point2[], closed: boolean) => {
    if (points.length === 1) return inside(points[0], rect)
    const count = closed ? points.length : points.length - 1
    for (let i = 0; i < count; i++)
      if (segmentMeetsRect(points[i], points[(i + 1) % points.length], rect)) return true
    return false
  }
  if (drawing.strokes.some((s) => meets(s.points, s.closed))) return true
  if (drawing.boxes.some((ring) => meets(ring, true))) return true
  const corner = { x: rect.minX, y: rect.minY }
  if (drawing.boxes.some((ring) => pointInPolygon(corner, ring))) return true
  return drawing.fills.some(
    (fill) => (fill.color !== 'fill' || isFilled(markup)) && pointInPolygon(corner, fill.ring),
  )
}

/** Ids of the page's drawable markups a marquee selects (`window`: wholly inside). */
export function markupsInMarquee(
  page: MarkupPage,
  rect: PdfBox,
  mode: 'window' | 'crossing',
): string[] {
  const test = mode === 'window' ? markupInsideRect : markupCrossesRect
  const { ordered, query } = pageIndex(page)
  const hidden = page.hiddenLayerIds
  const ids: string[] = []
  for (const position of query(rect)) {
    const markup = ordered[position]
    if (!hidden?.has(markup.layerId) && test(markup, rect)) ids.push(markup.id)
  }
  return ids
}
