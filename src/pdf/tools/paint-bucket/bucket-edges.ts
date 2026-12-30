/**
 * The Paint bucket's edges: what stops a fill besides the drawing, and the face map the bucket asks
 * for.
 *
 * - **Markups as edges** (PB13): the visible lines of shapes, flattened to segments in page mm:
 *   line, arrow (with their heads), polyline, pen, polygon, rectangle, ellipse and cloud outlines
 *   (clouds by their arcs' chords, ellipses by the markup drawing's pieces, `markupDrawing`), the
 *   outlines of filled polygons (a fill stops the next one, PB7) and the lines of measurements
 *   (Length, Linear, Area and Perimeter loops). Text boxes, notes, stamps, images, links,
 *   highlighter, counts, dimension annotations and zones are not edges; nor is anything on a hidden
 *   layer or hidden in the view. A shape with no visible line and no fill counts for nothing.
 * - **Fill from** (PB2): the drawing and the markups (`both`, the default), the markups only (the
 *   page's own lines are not drawn, `drawing: false`) or the drawing only (no markups).
 * - **The gap** (PB12) is paper mm, independent of the page's calibration: it is passed to the map
 *   as real mm at the drawing's own scale at the point (the scale the map reads it back with), or at
 *   `PDF_FILL_AREA.unscaledRatio` where the drawing has none, so the map closes exactly that much
 *   paper (at most `PDF_FILL_AREA.maxGapPaperMm`).
 *
 * The segments are cached per document object and page, so the map's key (their hash) changes only
 * when an edge that counts changes: moving a text box rebuilds no map (Risks).
 */
import { PDF_FILL_AREA } from '../../../config/pdf-policy'
import { type Point2, pointRingDistance } from '../../../geometry/vec2'
import type { PdfBox } from '../../../integrations/pdf/page-geometry'
import { type FaceSegment, faceMapKey, faceMapView } from '../../drawing/face-map'
import { ringHolds } from '../../drawing/region-raster'
import { markupDrawing } from '../../markups/geometry/drawing'
import type { PdfDocument } from '../../model/document'
import type { PdfMarkup, PdfMarkupKind } from '../../model/markup'
import { flattenVertices } from '../../model/polygon'
import type { FillAreaMapRequest, FillAreaPage } from '../fill/fill-area-tool'

/** Where the bucket's edges come from (PB2). */
export type PaintBucketFillFrom = 'both' | 'markups' | 'drawing'
export const PAINT_BUCKET_FILL_FROM: readonly PaintBucketFillFrom[] = ['both', 'markups', 'drawing']
export const PAINT_BUCKET_FILL_FROM_LABELS: Readonly<Record<PaintBucketFillFrom, string>> = {
  both: 'Drawing + markups',
  markups: 'Markups only',
  drawing: 'Drawing only',
}

/** The plain markup kinds whose visible lines are edges (PB13). */
export const PAINT_BUCKET_EDGE_KINDS: ReadonlySet<PdfMarkupKind> = new Set<PdfMarkupKind>([
  'line',
  'arrow',
  'polyline',
  'pen',
  'polygon',
  'rectangle',
  'ellipse',
  'cloud',
  'measure-length',
  'measure-polylength',
  'measure-area',
  'measure-perimeter',
])

/** What hides markups from the bucket. */
export interface PaintBucketEdgeFilter {
  /** Markup layers switched off. */
  hiddenLayerIds?: ReadonlySet<string>
  /** Markups hidden in the view (Hide in view, isolate). */
  hiddenMarkupIds?: ReadonlySet<string>
  /** Markups left out (Alt-click: the markup under the cursor, PB3). */
  exceptIds?: ReadonlySet<string>
}

const lineVisible = (markup: PdfMarkup) =>
  markup.style.strokeColor !== null && markup.style.lineWidthMm > 0 && markup.style.opacity > 0

const CLOSED_SHAPES: ReadonlySet<PdfMarkupKind> = new Set([
  'polygon',
  'rectangle',
  'ellipse',
  'cloud',
])

function pushPath(out: FaceSegment[], points: readonly Point2[], closed: boolean): void {
  const n = points.length
  if (n < 2) return
  for (let i = 0; i < (closed ? n : n - 1); i++) {
    const a = points[i]
    const b = points[(i + 1) % n]
    if (a.x === b.x && a.y === b.y) continue
    out.push({ a: { x: a.x, y: a.y }, b: { x: b.x, y: b.y } })
  }
}

/** The edge segments of one markup, page mm (see the file comment); none for a kind that is no edge. */
export function markupEdgeSegments(markup: PdfMarkup): FaceSegment[] {
  if (!PAINT_BUCKET_EDGE_KINDS.has(markup.kind)) return []
  const out: FaceSegment[] = []
  switch (markup.kind) {
    case 'measure-length':
      pushPath(out, [markup.geometry.a, markup.geometry.b], false)
      return out
    case 'measure-polylength':
      pushPath(out, flattenVertices(markup.geometry.points, false), false)
      return out
    case 'measure-area':
    case 'measure-perimeter':
      for (const loop of markup.geometry.loops) pushPath(out, flattenVertices(loop, true), true)
      return out
    default:
      break
  }
  const closed = CLOSED_SHAPES.has(markup.kind)
  // A closed shape counts by its line or its fill (a filled polygon without a border, PB7).
  if (!lineVisible(markup) && !(closed && markup.style.fillColor !== null)) return out
  for (const stroke of markupDrawing(markup).strokes) {
    if (stroke.color !== 'stroke') continue
    pushPath(out, stroke.points, stroke.closed)
  }
  return out
}

const cache = new WeakMap<PdfDocument, Map<string, FaceSegment[]>>()
const setKey = (ids: ReadonlySet<string> | undefined) =>
  ids?.size ? [...ids].sort().join(',') : ''

/** The edges of the markups of `pageId` (see the file comment), cached per document and filter. */
export function bucketMarkupEdges(
  document: PdfDocument,
  pageId: string,
  filter: PaintBucketEdgeFilter = {},
): FaceSegment[] {
  const key = `${pageId}\u0000${setKey(filter.hiddenLayerIds)}\u0000${setKey(filter.hiddenMarkupIds)}\u0000${setKey(filter.exceptIds)}`
  const byDocument = cache.get(document) ?? new Map<string, FaceSegment[]>()
  const known = byDocument.get(key)
  if (known) return known
  const out: FaceSegment[] = []
  for (const markup of document.records.markups) {
    if (markup.pageId !== pageId) continue
    if (filter.hiddenLayerIds?.has(markup.layerId)) continue
    if (filter.hiddenMarkupIds?.has(markup.id) || filter.exceptIds?.has(markup.id)) continue
    for (const segment of markupEdgeSegments(markup)) out.push(segment)
  }
  byDocument.set(key, out)
  cache.set(document, byDocument)
  return out
}

const splitCache = new WeakMap<PdfDocument, Map<string, boolean>>()

/** Where segment `a`–`b` crosses `c`–`d`, as its parameter along `a`–`b`, or null. */
function crossing(a: Point2, b: Point2, c: Point2, d: Point2): number | null {
  const rx = b.x - a.x
  const ry = b.y - a.y
  const sx = d.x - c.x
  const sy = d.y - c.y
  const denominator = rx * sy - ry * sx
  if (denominator === 0) return null
  const t = ((c.x - a.x) * sy - (c.y - a.y) * sx) / denominator
  const u = ((c.x - a.x) * ry - (c.y - a.y) * rx) / denominator
  return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? t : null
}

/**
 * Whether another markup's edges cut across the closed markup `markup` (ring `ring`, page mm): a
 * markup whose lines run inside the ring and meet its outline at two places or more (a line from
 * side to side, a fill sharing a side). The shape then holds several faces and a click fills the
 * face under it rather than recoloring the shape (PB3); a markup wholly inside (a cloud in a
 * rectangle) or a line ending inside splits nothing. Ends within `touchMm` of the outline meet it.
 */
export function markupSplitAcross(
  document: PdfDocument,
  markup: PdfMarkup,
  ring: readonly Point2[],
  filter: PaintBucketEdgeFilter = {},
  touchMm = 0.5,
): boolean {
  const key = `${markup.id}\u0000${touchMm}\u0000${setKey(filter.hiddenLayerIds)}\u0000${setKey(filter.hiddenMarkupIds)}\u0000${setKey(filter.exceptIds)}`
  const byDocument = splitCache.get(document) ?? new Map<string, boolean>()
  const known = byDocument.get(key)
  if (known !== undefined) return known
  let split = false
  for (const other of document.records.markups) {
    if (split) break
    if (other.id === markup.id || other.pageId !== markup.pageId) continue
    if (filter.hiddenLayerIds?.has(other.layerId)) continue
    if (filter.hiddenMarkupIds?.has(other.id) || filter.exceptIds?.has(other.id)) continue
    const touches: Point2[] = []
    const touch = (p: Point2) => {
      if (!touches.some((q) => Math.hypot(p.x - q.x, p.y - q.y) <= 2 * touchMm)) touches.push(p)
    }
    let inside = false
    for (const { a, b } of markupEdgeSegments(other)) {
      for (const end of [a, b]) if (pointRingDistance(end, ring) <= touchMm) touch(end)
      const at = (t: number) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t })
      const cuts = [0, 1]
      for (let i = 0; i < ring.length; i++) {
        const t = crossing(a, b, ring[i], ring[(i + 1) % ring.length])
        if (t === null) continue
        touch(at(t))
        cuts.push(t)
      }
      // A piece between crossings with its middle inside runs inside the ring.
      cuts.sort((x, y) => x - y)
      for (let i = 1; i < cuts.length && !inside; i++) {
        const middle = at((cuts[i - 1] + cuts[i]) / 2)
        if (pointRingDistance(middle, ring) > touchMm && ringHolds(ring, middle)) inside = true
      }
    }
    split = inside && touches.length >= 2
  }
  byDocument.set(key, split)
  splitCache.set(document, byDocument)
  return split
}

/** The page's own box, page mm (the window may reach it: markups past the drawing). */
export function pageBoxOf(document: PdfDocument, pageId: string): PdfBox | null {
  const page = document.pages.find((candidate) => candidate.id === pageId)
  return page ? { minX: 0, minY: 0, maxX: page.widthMm, maxY: page.heightMm } : null
}

/**
 * A gap of `paperMm` on paper as the real mm the face map reads back at `ratio` (real mm per paper
 * mm at the point, the drawing's own scale; null: none); null closes none.
 */
export const bucketGapRealMm = (paperMm: number, ratio: number | null): number | null =>
  paperMm > 0 ? paperMm * (ratio && ratio > 0 ? ratio : PDF_FILL_AREA.unscaledRatio) : null

/** What the bucket's map is made of. */
export interface PaintBucketMapInput {
  document: PdfDocument
  pageId: string
  page: Pick<FillAreaPage, 'pageKey' | 'data' | 'ratioAt'>
  /** The view holding this point is the window. */
  at: Point2
  fillFrom: PaintBucketFillFrom
  gapPaperMm: number
  filter?: PaintBucketEdgeFilter
}

/** The face map request of the bucket now (the Fill area source's request, PB2, PB12, PB13). */
export function bucketMapRequest(input: PaintBucketMapInput): FillAreaMapRequest {
  const { page, at } = input
  const drawing = input.fillFrom !== 'markups'
  const boundaries =
    input.fillFrom === 'drawing'
      ? []
      : bucketMarkupEdges(input.document, input.pageId, input.filter ?? {})
  const gapRealMm = drawing ? bucketGapRealMm(input.gapPaperMm, page.ratioAt(at)) : null
  const extent = pageBoxOf(input.document, input.pageId)
  return {
    pageId: input.pageId,
    pageKey: page.pageKey,
    at,
    gapRealMm,
    boundaries,
    maxDoorRealMm: null,
    ...(drawing ? {} : { drawing: false }),
    ...(extent ? { extent } : {}),
    key: faceMapKey({
      pageKey: page.pageKey,
      view: faceMapView(page.data.views, at),
      gapRealMm,
      ...(boundaries.length ? { boundaries } : {}),
      maxDoorRealMm: null,
      ...(drawing ? {} : { drawing: false }),
      ...(extent ? { extent } : {}),
    }),
  }
}
