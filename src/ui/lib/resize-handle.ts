import { cn } from './utils'

/**
 * The look of every resize handle (tile splits, dock panels, the dialog sidebar, the guide index,
 * sidebar sections, grid and table columns): the handle keeps its wide grab area and draws only a
 * one pixel `--info` line at its centre, shown on hover, keyboard focus and while dragging
 * (`data-resizing` on the handle). A handle whose line is not at its centre moves it with
 * `before:` classes of its own (`RESIZE_LINE_AT_RIGHT`).
 */
const RESIZE_LINE_CLASS = cn(
  'before:pointer-events-none before:absolute before:bg-info before:opacity-0',
  'hover:before:opacity-100 focus-visible:before:opacity-100 data-[resizing]:before:opacity-100',
  'focus-visible:outline-none',
)

/** A handle dragged sideways (`cursor-col-resize`): an upright line at its centre. */
export const RESIZE_HANDLE_X = cn(
  RESIZE_LINE_CLASS,
  'before:inset-y-0 before:left-1/2 before:w-px before:-translate-x-1/2',
)

/** A handle dragged up and down (`cursor-row-resize`): a level line at its centre. */
export const RESIZE_HANDLE_Y = cn(
  RESIZE_LINE_CLASS,
  'before:inset-x-0 before:top-1/2 before:h-px before:-translate-y-1/2',
)

/** With `RESIZE_HANDLE_X`: the line at the handle's right edge (a handle inside its pane). */
export const RESIZE_LINE_AT_RIGHT = 'before:left-auto before:right-0 before:translate-x-0'

/** With `RESIZE_HANDLE_X`: the line at the handle's left edge. */
export const RESIZE_LINE_AT_LEFT = 'before:left-0 before:translate-x-0'
