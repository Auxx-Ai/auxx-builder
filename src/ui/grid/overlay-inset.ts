/**
 * A bar over the grid's top (`DataGridProps.overlayBar`): the grid's scroll area never changes size
 * or place, and no row moves on screen while the bar shows and hides, except where that would hide
 * the row being worked on or leave a gap. The bar overlays the scroller and the column header
 * sticks under it; a top spacer as tall as the bar, between the header and the rows, keeps the
 * first rows reachable.
 *
 * - **Shows:** the spacer goes in and the scroll grows by its height in the same frame, so the rows
 *   stay where they are on screen (the ones near the top now under the bar and the header). When
 *   that would cover the active row, the scroll grows by less: just enough that the row sits under
 *   the header, so near the top the rows move down by what the bar would have hidden of it.
 * - **Hides:** the spacer goes and the scroll shrinks by its height; scrolled less than that, it
 *   goes to the top and the rows move up by the rest, so no empty band stays under the header.
 *
 * Pure: the grid applies the step in a layout effect, before paint.
 */

/** What the grid does now: whether the spacer is in, and how far to scroll (CSS px, signed). */
export interface OverlayInsetStep {
  spacer: boolean
  scrollBy: number
  /** How far the rows move on screen (CSS px, signed: down is positive); 0 when they stay. */
  shift: number
}

/**
 * The step for a bar `height` tall, `shown` or not, with the spacer in or not, at `scrollTop`.
 * `room`: how far the active row's top is under the cover before the bar shows (its y on screen
 * less the header's bottom); absent, no row to keep in view.
 */
export function overlayInsetStep(
  spacer: boolean,
  shown: boolean,
  scrollTop: number,
  height: number,
  room = Number.POSITIVE_INFINITY,
): OverlayInsetStep {
  if (shown) {
    if (spacer) return { spacer, scrollBy: 0, shift: 0 }
    const scrollBy = Math.max(0, Math.min(height, room))
    return { spacer: true, scrollBy, shift: height - scrollBy }
  }
  if (!spacer) return { spacer: false, scrollBy: 0, shift: 0 }
  const scrollBy = -Math.min(Math.max(0, scrollTop), height) || 0
  return { spacer: false, scrollBy, shift: -(height + scrollBy) || 0 }
}

/**
 * Where things stand in the scroll area with an overlay bar: `inFlow`, the column header's height
 * and any sticky bar of its own (what sits in the content above the rows besides the spacer);
 * `cover`, what hides the rows' top on screen (that plus the bar while it shows); `rowsTop`, where
 * the rows start in the content.
 */
export function overlayOffsets(options: {
  /** `topContent`'s height (0 without). */
  top: number
  /** The column header and the grid's own sticky bar. */
  inFlow: number
  /** The overlay bar's height; 0 without one. */
  height: number
  shown: boolean
  spacer: boolean
}): { cover: number; rowsTop: number; headerTop: number } {
  const bar = options.shown ? options.height : 0
  return {
    cover: options.inFlow + bar,
    rowsTop: options.top + options.inFlow + (options.spacer ? options.height : 0),
    headerTop: bar,
  }
}
