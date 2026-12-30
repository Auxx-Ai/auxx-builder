/**
 * A drawn mark (Draw): the strokes a person drew in the dialog's field become `stroke` vector art.
 * Each stroke is smoothed (Chaikin, ends kept), simplified to what changes nothing visible
 * (`simplifyStroke`), turned y up and cropped to the ink with half the pen width on every side, so
 * the ink lies inside the box. The box is normalized to `SIGNATURE_ART_HEIGHT` art units high and
 * coordinates are rounded to two decimals.
 *
 * The pen has one width (no pressure). The dialog draws the live stroke `signaturePenWidthPx`
 * wide, the width the art then records, so the saved mark looks as it did while drawn.
 */
import type { Point2 } from '../../../geometry/vec2'
import { simplifyStroke, smoothStroke } from '../../markups/geometry/ink'
import { PDF_VECTOR_ART_MAX_NUMBERS } from '../../model/stamp'
import type { PdfSignaturePenWidth, PdfStrokeArt } from '../model'
import { roundArt, SIGNATURE_ART_HEIGHT } from './art'

/** The pen's width as a fraction of the drawing field's height, by the dialog's Width. */
export const SIGNATURE_PEN_WIDTH_FRACTIONS: Readonly<Record<PdfSignaturePenWidth, number>> =
  Object.freeze({ fine: 0.0125, medium: 0.02, bold: 0.03 })

/** The Width a new drawn mark starts with. */
export const DEFAULT_SIGNATURE_PEN_WIDTH: PdfSignaturePenWidth = 'medium'

/** The pen's width in field pixels for a field `fieldHeightPx` high (at least one pixel). */
export function signaturePenWidthPx(width: PdfSignaturePenWidth, fieldHeightPx: number): number {
  return Math.max(1, SIGNATURE_PEN_WIDTH_FRACTIONS[width] * fieldHeightPx)
}

/** Chaikin passes over a sampled stroke: enough to round off the sampling's corners. */
const SMOOTH_PASSES = 2

/**
 * How far a kept stroke may lie from the smoothed one, field pixels. Finer than the pen tool's
 * (`MARKUP_GEOMETRY.inkSimplifyPx`), as a signature is often placed larger than it was drawn.
 */
export const DRAW_SIMPLIFY_PX = 0.25

const finite = (p: Point2) => Number.isFinite(p.x) && Number.isFinite(p.y)

/** A stroke's usable samples: finite points, a point equal to the one before it dropped. */
function samples(stroke: readonly Point2[]): Point2[] {
  const kept: Point2[] = []
  for (const p of stroke) {
    if (!finite(p)) continue
    const last = kept.at(-1)
    if (!last || last.x !== p.x || last.y !== p.y) kept.push({ x: p.x, y: p.y })
  }
  return kept
}

/** The coordinates the strokes take as paths (a dot is saved as two points). */
const numbers = (strokes: readonly Point2[][]) =>
  strokes.reduce((sum, stroke) => sum + 2 * Math.max(2, stroke.length), 0)

/**
 * The strokes simplified to fit `PDF_VECTOR_ART_MAX_NUMBERS`: at `DRAW_SIMPLIFY_PX`, and harder
 * while they hold too many coordinates. Strokes beyond what fits even as straight lines are
 * dropped from the end (more than 10,000 strokes; no signature).
 */
function simplified(strokes: readonly Point2[][]): Point2[][] {
  let tolerance = DRAW_SIMPLIFY_PX
  let kept = strokes.map((stroke) => simplifyStroke(stroke, tolerance))
  for (let round = 0; round < 40 && numbers(kept) > PDF_VECTOR_ART_MAX_NUMBERS; round++) {
    tolerance *= 1.5
    // From what is kept, not from the samples: far fewer points, so a long scribble stays fast.
    kept = kept.map((stroke) => simplifyStroke(stroke, tolerance))
  }
  return kept.slice(0, Math.floor(PDF_VECTOR_ART_MAX_NUMBERS / 4))
}

/**
 * The art of drawn strokes, or null without ink. `strokes` are in field pixels with y down, one
 * list of points per stroke; a tap is a stroke of one point and is kept as a dot (a path of two
 * equal points). `penWidthPx` is the pen's width in the same pixels (`signaturePenWidthPx`).
 */
export function drawnArt(
  strokes: readonly (readonly Point2[])[],
  penWidthPx: number,
): PdfStrokeArt | null {
  if (!Number.isFinite(penWidthPx) || !(penWidthPx > 0)) return null
  const smoothed = strokes
    .map(samples)
    .filter((stroke) => stroke.length > 0)
    .map((stroke) => smoothStroke(stroke, SMOOTH_PASSES))
  if (!smoothed.length) return null
  const kept = simplified(smoothed)

  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const stroke of kept)
    for (const p of stroke) {
      minX = Math.min(minX, p.x)
      minY = Math.min(minY, p.y)
      maxX = Math.max(maxX, p.x)
      maxY = Math.max(maxY, p.y)
    }
  // The ink's box: the points with half the pen around them.
  const scale = SIGNATURE_ART_HEIGHT / (maxY - minY + penWidthPx)
  // The width is rounded down to an even hundredth, so its half is a saved coordinate too.
  const strokeWidth = Math.max(0.02, Math.floor(penWidthPx * scale * 50) / 50)
  const half = roundArt(strokeWidth / 2)
  const width = Math.max(strokeWidth, roundArt((maxX - minX + penWidthPx) * scale))
  // Rounding may push a point a hundredth out; the clamp keeps the ink inside the box.
  const inside = (value: number, size: number) =>
    roundArt(Math.min(Math.max(value, half), size - half))

  const paths = kept.map((stroke) => {
    const path: number[] = []
    for (const p of stroke) {
      const x = inside((p.x - minX + penWidthPx / 2) * scale, width)
      const y = inside((maxY - p.y + penWidthPx / 2) * scale, SIGNATURE_ART_HEIGHT)
      const n = path.length
      if (n >= 2 && path[n - 2] === x && path[n - 1] === y) continue
      path.push(x, y)
    }
    // A dot, or a stroke that rounding collapsed to one point.
    if (path.length === 2) path.push(path[0], path[1])
    return path
  })
  return { paint: 'stroke', width, height: SIGNATURE_ART_HEIGHT, strokeWidth, paths }
}
