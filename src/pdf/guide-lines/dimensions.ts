/**
 * The dimension lines of a guide line's location badges: what each badge measures drawn as a
 * dimension, as the builder's temporary dimensions and the PDF's own linear dimensions are, so the
 * badge reads as a dimension and not as a field floating by the line. Pure, in pane pixels.
 *
 * A guide line is upright or level on screen (pages turn in quarter turns), so a distance between
 * it and a parallel line (the ruler origin's line, a neighbouring guide line, where a Move or Copy
 * started) is measured across the screen axis it is read on (`axis`: `x` along screen right, `y`
 * along screen down). The dimension line runs between the two lines at `across` (where along the
 * lines it is drawn: near the cursor, kept on the page and in the pane), with a short witness line
 * on each and the drafting tick (a 45° stroke) at each end; the badge stands at its middle.
 */
import type { Point2 } from '../../geometry/vec2'

/** The look of the dimension lines, CSS px. */
export const GUIDE_LINE_DIMENSION_LOOK = Object.freeze({
  /** Half the witness line's length, centred on the dimension line. */
  witnessPx: 8,
  /** Half the tick's length. */
  tickPx: 4,
  /** How far from the pane's edges a dimension line keeps. */
  marginPx: 24,
  /** How far the rows of dimensions stand from the cursor and from each other. */
  rowPx: 30,
})

/** One dimension in pane px: the dimension line, its witness lines and ticks, the badge's place. */
export interface GuideLineDimension {
  start: Point2
  end: Point2
  witnesses: readonly [Point2, Point2][]
  ticks: readonly [Point2, Point2][]
  label: Point2
}

/**
 * The dimension from the line at `from` to the line at `to` (pane px along `axis`), drawn at
 * `across` (pane px along the other axis).
 */
export function guideLineDimension(
  axis: 'x' | 'y',
  from: number,
  to: number,
  across: number,
): GuideLineDimension {
  const { witnessPx: w, tickPx: t } = GUIDE_LINE_DIMENSION_LOOK
  const at = (along: number, side: number): Point2 =>
    axis === 'x' ? { x: along, y: across + side } : { x: across + side, y: along }
  const witness = (along: number): [Point2, Point2] => [at(along, -w), at(along, w)]
  // The tick: a 45° stroke through the end, the same way at both ends (as drafting ticks).
  const tick = (along: number): [Point2, Point2] =>
    axis === 'x'
      ? [
          { x: along - t, y: across + t },
          { x: along + t, y: across - t },
        ]
      : [
          { x: across - t, y: along + t },
          { x: across + t, y: along - t },
        ]
  return {
    start: at(from, 0),
    end: at(to, 0),
    witnesses: [witness(from), witness(to)],
    ticks: [tick(from), tick(to)],
    label: at((from + to) / 2, 0),
  }
}

/**
 * Where along the lines (pane px, the axis across `axis`) the dimension row `row` stands: `row`
 * rows of `rowPx` from the cursor's place (`cursor`, else the middle of the span), kept inside
 * `span` (the page shown along the lines, already cut to the pane) less the margin.
 */
export function guideLineDimensionAcross(
  span: readonly [number, number],
  cursor: number | null,
  row: number,
): number {
  const { marginPx, rowPx } = GUIDE_LINE_DIMENSION_LOOK
  const low = Math.min(span[0], span[1]) + marginPx
  const high = Math.max(span[0], span[1]) - marginPx
  const centre = (low + high) / 2
  if (!(high > low)) return centre
  const at = (cursor ?? centre) + row * rowPx
  return Math.min(high, Math.max(low, at))
}
