/**
 * A markup's fill pattern written into the batch: the clipped hatch of `fillPatternGeometry` as
 * thin segments in the pattern color, dots as short round-capped segments, over the fill the caller
 * wrote first. The segments carry the pattern's spacing, so the page layer's line shader and the
 * Canvas painter fade them to a tint when they would lie closer than
 * `ANNOTATION_SIZING.minPatternPx` on screen (`fillPatternLineAlpha`). A pattern with more elements
 * than the shared limit is a flat tint of its color. The batch item is cached per markup object, so
 * the hatch is clipped once per markup.
 */
import type { Point2 } from '../../../geometry/vec2'
import { penMm } from '../../../units/paper'
import type { PdfFillPattern } from '../../model/markup'
import { fillPatternGeometry } from '../geometry/fill-pattern'
import type { BatchBlend, BatchItemWriter } from './batch-model'

/** Presentation constants of drawn fill patterns. None changes saved data. */
export const FILL_PATTERN_DRAWING = Object.freeze({
  /** Pen of hatch lines, page mm (the builder's `printHatch` pen: about one CSS pixel). */
  penMm: penMm('printHatch'),
  /** A dot is a segment this fraction of its diameter long, round caps making it a dot. */
  dotLengthFraction: 0.1,
})

/**
 * Writes `pattern` over the outline `rings` (every loop of the shape, even-odd) at `opacity`.
 * `tintRings` are what a tint fills (the rings `fill` takes, each on its own: triangles of a shape
 * with holes); absent, `rings`. Write it after the shape's fill and before its outline.
 */
export function writeFillPattern(
  out: BatchItemWriter,
  rings: readonly (readonly Point2[])[],
  pattern: PdfFillPattern | undefined,
  opacity: number,
  options: { tintRings?: readonly (readonly Point2[])[]; blend?: BatchBlend } = {},
): void {
  if (!pattern || !(opacity > 0)) return
  const geometry = fillPatternGeometry(rings, pattern)
  const blend = options.blend ?? 'normal'
  if (geometry.kind === 'none') return
  if (geometry.kind === 'tint') {
    out.fill(options.tintRings ?? rings, {
      color: pattern.color,
      opacity: opacity * geometry.coverage,
      blend,
    })
    return
  }
  const pen = {
    color: pattern.color,
    opacity,
    blend,
    patternSpacingMm: geometry.spacingMm,
  }
  if (geometry.pairs.length)
    out.segments(geometry.pairs, { ...pen, widthMm: FILL_PATTERN_DRAWING.penMm })
  if (geometry.dots.length) {
    const half = geometry.dotRadiusMm * FILL_PATTERN_DRAWING.dotLengthFraction
    const pairs: Point2[] = []
    for (const c of geometry.dots) pairs.push({ x: c.x - half, y: c.y }, { x: c.x + half, y: c.y })
    out.segments(pairs, { ...pen, widthMm: 2 * geometry.dotRadiusMm })
  }
}
