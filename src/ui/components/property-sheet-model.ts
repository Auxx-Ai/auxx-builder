/**
 * The heights of the phone's property sheet (phone and tablet layout, PT4): `peek` shows its title
 * and summary, `half` leaves the drawing usable above it, `full` reaches the header.
 */
export type SheetHeight = 'peek' | 'half' | 'full'

/** The three heights in px. */
export type SheetHeights = Readonly<Record<SheetHeight, number>>

const ORDER: readonly SheetHeight[] = ['peek', 'half', 'full']

/** How far a flick carries the sheet past the finger: the speed's distance over this time, ms. */
const FLICK_MS = 180

/**
 * Where a released drag comes to rest: the height nearest to where the flick would carry it.
 * `velocity` is px/ms, positive upward.
 */
export function settledHeight(px: number, velocity: number, heights: SheetHeights): SheetHeight {
  const target = px + velocity * FLICK_MS
  return ORDER.reduce((best, height) =>
    Math.abs(heights[height] - target) < Math.abs(heights[best] - target) ? height : best,
  )
}

/** The height a tap on the handle gives: one up, and from the top back to the lowest. */
export function nextHeight(height: SheetHeight): SheetHeight {
  return ORDER[(ORDER.indexOf(height) + 1) % ORDER.length]
}

/** `height`, or `half` while a field is being edited: its input never goes under the edge. */
export const keptWhileEditing = (height: SheetHeight, editing: boolean): SheetHeight =>
  editing && height === 'peek' ? 'half' : height

/**
 * The height a sheet opens at. A tap on the drawing selects an item and only peeks, so the item
 * stays in view; the Properties button opens it at the height last used, never so low that nothing
 * seems to have opened.
 */
export function openingHeight(last: SheetHeight, fromDrawing: boolean): SheetHeight {
  if (fromDrawing) return 'peek'
  return last === 'peek' ? 'half' : last
}
