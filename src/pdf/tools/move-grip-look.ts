/** The look of a sketch line's move grip, for the page's overlay and a board's canvas. */
import type { Point2 } from '../../geometry/vec2'

/**
 * A sketch line's move grip: a disc holding a four-way arrow, and the halo of a grip or node the
 * pointer carries. CSS px.
 */
export const PDF_MOVE_GRIP = Object.freeze({
  radiusPx: 9,
  ringPx: 1,
  haloPx: 12,
  haloOpacity: 0.22,
  arrowWidthPx: 1.3,
  faintOpacity: 0.4,
})

/** The four-way arrow as segment pairs about the grip's center, CSS px. */
export const PDF_MOVE_GRIP_ARROWS: readonly Point2[] = [
  { x: 1, y: 0 },
  { x: -1, y: 0 },
  { x: 0, y: 1 },
  { x: 0, y: -1 },
].flatMap(({ x, y }) => {
  const tip = { x: x * 5.5, y: y * 5.5 }
  const barb = (side: number) => ({ x: x * 3.6 + y * side, y: y * 3.6 + x * side })
  return [{ x: 0, y: 0 }, tip, tip, barb(1.9), tip, barb(-1.9)]
})
