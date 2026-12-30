/**
 * Markups as batch primitives (PDF-3 brief, P3-a): the PDF-2 look of each markup written into a
 * `BatchItemWriter`, in its PDF-2 order (fills, strokes, text). Later kinds (measurements, `P3-n`)
 * pass their own drawer to `MarkupLayer` and fall back to `drawMarkupBatch` for the rest:
 *
 * ```ts
 * const draw: MarkupBatchDrawer = (markup, out) =>
 *   isMeasurement(markup) ? drawMeasurement(markup, out, scales) : drawMarkupBatch(markup, out)
 * ```
 *
 * A drawer must be pure in the markup (and whatever its closure holds): its output is cached per
 * markup object and drawer, so pass a new drawer when what it reads besides the markup changes.
 */
import { markupBlendsMultiply, type PdfMarkup, takesFillPattern } from '../../model/markup'
import { boxCorners } from '../geometry/box'
import { markupDashMm } from '../geometry/dash'
import { markupDrawing, markupRoleColor, markupRoleOpacity } from '../geometry/drawing'
import {
  type BatchItem,
  type BatchItemWriter,
  type BatchPen,
  type CollectBatchOptions,
  collectBatchItem,
  MARKUP_BATCH,
} from './batch-model'
import { writeFillPattern } from './fill-pattern-batch'
import { markupPicture } from './picture'
import { drawZoneBatch } from './zones'

/** Writes one markup's primitives. */
export type MarkupBatchDrawer = (markup: PdfMarkup, out: BatchItemWriter) => void

/**
 * The PDF-2 drawing of a markup (`markupDrawing`); a stamp's or image's picture after its fills (a
 * snapshot's background) and before its lines (a snapshot's border).
 */
export const drawMarkupBatch: MarkupBatchDrawer = (markup, out) => {
  // Zones keep their own look: tint, dashed outline, name.
  if (markup.kind === 'zone') return drawZoneBatch(markup, out)
  const drawing = markupDrawing(markup)
  const { style } = markup
  const blend = markupBlendsMultiply(markup) ? 'multiply' : 'normal'
  const dash = markupDashMm(style.linePattern, style.lineWidthMm)
  // Fills of one color and opacity draw together, in the order they first appear (as PDF-2). A
  // fill of several rings (a glyph with its counters, a typed signature) is one shape filled by the
  // nonzero rule, written after them in its own order.
  type Rings = (typeof drawing.fills)[number]['ring'][]
  const fills = new Map<string, { rings: Rings; color: string; opacity: number }>()
  const shapes: { rings: Rings; color: string; opacity: number }[] = []
  for (const fill of drawing.fills) {
    const color = markupRoleColor(style, fill.color)
    if (!color) continue
    const opacity = markupRoleOpacity(style, fill.color)
    if (fill.otherRings?.length)
      shapes.push({ rings: [fill.ring, ...fill.otherRings], color, opacity })
    else {
      const key = `${color} ${opacity}`
      const same = fills.get(key)
      if (same) same.rings.push(fill.ring)
      else fills.set(key, { rings: [fill.ring], color, opacity })
    }
  }
  for (const { rings, color, opacity } of fills.values()) out.fill(rings, { color, opacity, blend })
  for (const { rings, color, opacity } of shapes)
    out.fill(rings, { color, opacity, blend }, 'nonzero')
  // A stamp's or image's picture over a snapshot's fill and under its border: written after the
  // fills, it draws over them.
  if ((markup.kind === 'image' || markup.kind === 'stamp') && markupPicture(markup))
    out.picture(boxCorners(markup.geometry.box))
  // A closed shape's fill pattern over its fill, under its outline.
  if (style.fillPattern && takesFillPattern(markup.kind))
    writeFillPattern(
      out,
      drawing.fills.filter((fill) => fill.color === 'fill').map((fill) => fill.ring),
      style.fillPattern,
      style.fillOpacity,
      { blend },
    )
  for (const stroke of drawing.strokes) {
    const color = markupRoleColor(style, stroke.color)
    if (!color || !(stroke.widthMm > 0)) continue
    out.line(stroke.points, stroke.closed, {
      widthMm: stroke.widthMm,
      color,
      opacity: style.opacity,
      blend,
      dash: stroke.patterned ? dash : null,
    })
  }
  // Text boxes and callouts draw their rich layout (RT-d).
  if (drawing.richText)
    out.richText({
      ...drawing.richText,
      overflowColor: style.strokeColor ?? style.font?.color ?? '#000000',
    })
  // A link's outline is drawn at its own thin width on hover and selection.
  const outlineMm = markup.kind === 'link' ? 0 : style.lineWidthMm
  for (const path of drawing.outline) out.outline(path.points, path.closed, outlineMm)
}

/**
 * `draw` with every line at least `minPx` CSS px wide on screen (a PDF sketch session's lines, as
 * the builder's session line). Keep the result while `draw` and `minPx` stay the same: items are
 * cached per drawer.
 */
export function withMinLinePx(draw: MarkupBatchDrawer, minPx: number): MarkupBatchDrawer {
  const widen = (pen: BatchPen): BatchPen => ({
    ...pen,
    minPx: Math.max(pen.minPx ?? MARKUP_BATCH.minPx, minPx),
  })
  return (markup, out) =>
    draw(markup, {
      ...out,
      line: (points, closed, pen) => out.line(points, closed, widen(pen)),
      segments: (pairs, pen) => out.segments(pairs, widen(pen)),
    })
}

const itemCache = new WeakMap<MarkupBatchDrawer, WeakMap<PdfMarkup, BatchItem>>()
const withoutTextCache = new WeakMap<MarkupBatchDrawer, WeakMap<PdfMarkup, BatchItem>>()

/**
 * The markup's batch item for `draw`; cached per markup object (markups are replaced, never
 * changed) unless its text waits for a family's metrics (`BatchItem.settled`). `withoutText`: the
 * item without its text (the inline editor shows it instead).
 */
export function markupBatchItem(
  markup: PdfMarkup,
  draw: MarkupBatchDrawer = drawMarkupBatch,
  options: CollectBatchOptions = {},
) {
  const cache = options.withoutText ? withoutTextCache : itemCache
  let byMarkup = cache.get(draw)
  if (!byMarkup) {
    byMarkup = new WeakMap()
    cache.set(draw, byMarkup)
  }
  let item = byMarkup.get(markup)
  if (!item) {
    item = collectBatchItem(markup.id, (out) => draw(markup, out), options)
    if (item.settled) byMarkup.set(markup, item)
  }
  return item
}

/**
 * Headers and footers: their text boxes' rich text only, at the box's opacity (the viewer's and
 * thumbnails' 70 %). They have no border, fill or outline.
 */
export const drawHeaderFooterBatch: MarkupBatchDrawer = (markup, out) => {
  const drawing = markupDrawing(markup)
  if (drawing.richText) out.richText({ ...drawing.richText, opacity: markup.style.opacity })
}
