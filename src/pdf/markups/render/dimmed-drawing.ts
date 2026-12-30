/**
 * Dimmed markups: a drawer drawn through grey at about 20 % of its opacity. Every primitive keeps
 * its geometry; colors turn grey, opacities fall to `PDF_DIMMED.opacity` of theirs, a picture
 * becomes a grey fill of its ring. Presentation only.
 */
import type { BatchItemWriter } from './batch-model'
import type { MarkupBatchDrawer } from './markup-batch-drawing'

/** Adjustable constants of the dimmed look. */
export const PDF_DIMMED = Object.freeze({
  /** The grey every dimmed primitive takes. */
  color: '#8a8f98',
  /** The share of its own opacity a dimmed primitive keeps. */
  opacity: 0.2,
})

const dim = (opacity: number | undefined) => (opacity ?? 1) * PDF_DIMMED.opacity

/** `out` with every primitive written grey at `PDF_DIMMED.opacity` of its opacity. */
function dimmedWriter(out: BatchItemWriter): BatchItemWriter {
  return {
    line: (points, closed, pen) =>
      out.line(points, closed, {
        ...pen,
        color: PDF_DIMMED.color,
        opacity: dim(pen.opacity),
        blend: 'normal',
      }),
    segments: (pairs, pen) =>
      out.segments(pairs, {
        ...pen,
        color: PDF_DIMMED.color,
        opacity: dim(pen.opacity),
        blend: 'normal',
      }),
    fill: (rings, paint, rule) =>
      out.fill(
        rings,
        { ...paint, color: PDF_DIMMED.color, opacity: dim(paint.opacity), blend: 'normal' },
        rule,
      ),
    text: (placement) =>
      out.text({ ...placement, color: PDF_DIMMED.color, opacity: dim(placement.opacity) }),
    richText: (placement) => out.richText({ ...placement, opacity: dim(placement.opacity) }),
    outline: (points, closed, widthMm) => out.outline(points, closed, widthMm),
    // A picture is drawn outside the batches at its own colors: a grey ring stands for it.
    picture: (ring) => out.fill([ring], { color: PDF_DIMMED.color, opacity: PDF_DIMMED.opacity }),
  }
}

const dimmedDrawers = new WeakMap<MarkupBatchDrawer, MarkupBatchDrawer>()

/**
 * `draw` dimmed, one drawer per drawer: its batch items are cached per markup like any drawer's,
 * so a markup dimmed again reuses them.
 */
export function dimmedDrawer(draw: MarkupBatchDrawer): MarkupBatchDrawer {
  let dimmed = dimmedDrawers.get(draw)
  if (!dimmed) {
    dimmed = (markup, out) => draw(markup, dimmedWriter(out))
    dimmedDrawers.set(draw, dimmed)
  }
  return dimmed
}
