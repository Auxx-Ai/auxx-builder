/**
 * Revealed markups: what is drawn over a markup the tab's set hides or dims while it is drawn
 * anyway (Reveal Hidden, or a new object of a hidden condition). The markup itself draws as usual
 * in the markup layer; these drawers write the overlay only:
 *
 * - `hidden`: its primitives again in the tint, translucent, and a solid outline around it (the
 *   builder's temporary-hide tint, `hiddenTemporary` in `src/scene/scene-theme.ts`).
 * - `new`: the same in the new-item colour (the builder draws a new item of a hidden category in
 *   its hide's tint).
 * - `dimmed`: a dashed outline around it (it draws at full opacity under Reveal Hidden).
 *
 * Presentation only.
 */
import type { Point2 } from '../../../geometry/vec2'
import { markupBounds } from '../geometry/hits'
import type { PdfMarkup } from '../../model/markup'
import type { BatchItemWriter, BatchPen } from './batch-model'
import type { MarkupBatchDrawer } from './markup-batch-drawing'

/** How a drawn markup that the set hides or dims looks: tinted, dashed, or in the new-item colour. */
export type RevealedLook = 'hidden' | 'dimmed' | 'new'

/** Adjustable constants of the revealed look. */
export const PDF_REVEALED = Object.freeze({
  /** Hidden markups under Reveal Hidden: the builder's temporary-hide tint (light theme). */
  tint: '#2563eb',
  /** New objects of a hidden condition: the builder's rule, the hide's tint. */
  newItem: '#2563eb',
  /** Lines and text drawn again in the tint, at this opacity. */
  lineOpacity: 0.55,
  /** Fills and pictures drawn again in the tint, at this opacity. */
  fillOpacity: 0.25,
  /** The outline: page mm around the markup's bounds, its least width on screen, its dash (mm). */
  outlinePadMm: 1,
  outlineMinPx: 1.5,
  dashMm: [2, 1.5] as readonly number[],
})

/** The bounds of `markup` grown by `PDF_REVEALED.outlinePadMm`, as a closed ring. */
function outlineRing(markup: PdfMarkup): Point2[] {
  const box = markupBounds(markup)
  const pad = PDF_REVEALED.outlinePadMm
  return [
    { x: box.minX - pad, y: box.minY - pad },
    { x: box.maxX + pad, y: box.minY - pad },
    { x: box.maxX + pad, y: box.maxY + pad },
    { x: box.minX - pad, y: box.maxY + pad },
  ]
}

const outlinePen = (color: string, dashed: boolean): BatchPen => ({
  widthMm: 0.1,
  minPx: PDF_REVEALED.outlineMinPx,
  color,
  opacity: 1,
  blend: 'normal',
  dash: dashed ? PDF_REVEALED.dashMm : null,
})

/** `out` with every primitive written again in `color`, translucent; halos and rich text left out. */
function tintWriter(out: BatchItemWriter, color: string): BatchItemWriter {
  const line = { color, opacity: PDF_REVEALED.lineOpacity, blend: 'normal' as const }
  const fill = { color, opacity: PDF_REVEALED.fillOpacity, blend: 'normal' as const }
  return {
    line: (points, closed, pen) => out.line(points, closed, { ...pen, ...line }),
    segments: (pairs, pen) => out.segments(pairs, { ...pen, ...line }),
    fill: (rings, paint, rule) => out.fill(rings, { ...paint, ...fill }, rule),
    text: (placement) => out.text({ ...placement, color, opacity: PDF_REVEALED.lineOpacity }),
    // Rich text is covered by the outline; a picture by a tinted fill of its ring.
    richText: () => {},
    outline: () => {},
    picture: (ring) => out.fill([ring], fill),
  }
}

const overlayDrawers = new WeakMap<MarkupBatchDrawer, Map<RevealedLook, MarkupBatchDrawer>>()

/**
 * The overlay of `look` over markups drawn by `draw`, one drawer per drawer and look (so its batch
 * items are cached per markup like any drawer's).
 */
export function revealedOverlayDrawer(
  draw: MarkupBatchDrawer,
  look: RevealedLook,
): MarkupBatchDrawer {
  let byLook = overlayDrawers.get(draw)
  if (!byLook) {
    byLook = new Map()
    overlayDrawers.set(draw, byLook)
  }
  let overlay = byLook.get(look)
  if (!overlay) {
    overlay =
      look === 'dimmed'
        ? (markup, out) => out.line(outlineRing(markup), true, outlinePen(PDF_REVEALED.tint, true))
        : (markup, out) => {
            const color = look === 'new' ? PDF_REVEALED.newItem : PDF_REVEALED.tint
            draw(markup, tintWriter(out, color))
            out.line(outlineRing(markup), true, outlinePen(color, false))
          }
    byLook.set(look, overlay)
  }
  return overlay
}
