/**
 * The DOM side of the Takeoff panel following the selection: finding a row in the panel's own tree,
 * and scrolling to it while folders open. A long list renders only its rows in view (`TreeRowList`
 * `virtualize`), so a row may have no element yet: it is then reached by its place among its
 * parent's rows.
 */
import { ownerWindow } from '../../app-windows/owner'
import { revealTreeRow, scrollerOf, scrollRowIntoScroller } from '../../ui/components/tree-row-list'

/** The longest an opening is waited for; the spring of `AnimatedContent` settles well inside it. */
const OPENING_CAP_MS = 1000
/** Frames the tree's height holds still before the opening counts as over. */
const SETTLED_FRAMES = 6
/**
 * Frames that end the wait sooner when nothing has happened: the row in view from the start, and the
 * tree's height held. An opening shows in the height within two frames of its render (`motion` starts
 * a spring a frame later, and its frame may run after this one); one more is margin.
 */
const QUIET_FRAMES = 3
/** A person using the list ends the wait: nothing scrolls back under them. */
const USER_INPUT = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const

/** The rendered row of `id` in `tree`; null while a closed folder holds it. */
export const takeoffRowIn = (tree: HTMLElement, id: string): HTMLElement | null =>
  tree.querySelector<HTMLElement>(`[data-takeoff-row="${CSS.escape(id)}"]`)

/** A row's list and its index in it: `rows` by parent, as the tree draws them (null: the top level). */
export function rowListPlace(
  rows: ReadonlyMap<string | null, readonly { id: string }[]>,
  id: string,
): { parentId: string | null; index: number } | null {
  for (const [parentId, list] of rows) {
    const index = list.findIndex((row) => row.id === id)
    if (index >= 0) return { parentId, index }
  }
  return null
}

/** The `TreeRowList` attribute that names a list of the tree by its parent. */
export const TAKEOFF_LIST_ATTRIBUTE = 'data-takeoff-list'

/**
 * Scrolls `tree` to a row its list has not rendered, by its index; false when its list is not on
 * screen (its folder is closed or still opening) or renders every row (the row itself is scrolled).
 */
export function revealTakeoffRowByIndex(
  tree: HTMLElement,
  rows: ReadonlyMap<string | null, readonly { id: string }[]>,
  id: string,
): boolean {
  const place = rowListPlace(rows, id)
  if (!place) return false
  const list = tree.querySelector<HTMLElement>(
    `[${TAKEOFF_LIST_ATTRIBUTE}="${CSS.escape(place.parentId ?? '')}"]`,
  )
  return !!list && revealTreeRow(list, place.index)
}

/** Frames for a list to render a row it was scrolled to: the scroll is read, then the rows render. */
const RENDER_AFTER_SCROLL_FRAMES = 4

/**
 * Focuses a row of `tree` by its id. A row its list has not rendered is scrolled to by its index, and
 * takes the focus a few frames on.
 */
export function focusTakeoffRow(
  tree: HTMLElement,
  rows: ReadonlyMap<string | null, readonly { id: string }[]>,
  id: string,
  frames = RENDER_AFTER_SCROLL_FRAMES,
): void {
  const button = tree.querySelector<HTMLElement>(
    `[data-takeoff-row="${CSS.escape(id)}"] button[aria-pressed]`,
  )
  if (button) button.focus()
  else if (frames > 0 && revealTakeoffRowByIndex(tree, rows, id))
    ownerWindow(tree).requestAnimationFrame(() => focusTakeoffRow(tree, rows, id, frames - 1))
}

/** Whether a row is whole in its scroller's view: what `scrollRowIntoScroller` leaves alone. */
export function rowInScrollerView(row: HTMLElement): boolean {
  const scroller = scrollerOf(row)
  if (!scroller) return false
  const box = row.getBoundingClientRect()
  const view = scroller.getBoundingClientRect()
  return box.top >= view.top && box.bottom <= view.bottom
}

/**
 * Scrolls to a row, now if it is rendered, and again each frame while the tree changes height.
 * `AnimatedCollapsibleContent` mounts a folder's rows after the open and grows their height, which is
 * all the scroller can reach, and any folder opening above the row moves it, so this is every reveal,
 * whether or not it opened a folder itself. It ends when the tree's height has held still for a few
 * frames, at the cap, when the row's folder closes, or at a person's input in the list. A row in view
 * is left alone by each scroll. Where the row has been in view from the start with no folder moving,
 * as on most selections, fewer frames will do (`QUIET_FRAMES`). `scrollToUnrendered` scrolls to a row
 * its list has not rendered and says whether it could: such a row is not gone, and is waited for.
 * Returns the cancel.
 */
export function revealWhileFoldersOpen(
  tree: HTMLElement,
  findRow: () => HTMLElement | null,
  scrollToUnrendered?: () => boolean,
): () => void {
  const scroller = scrollerOf(tree)
  if (!scroller) return () => {}
  const win = ownerWindow(tree)
  const startedAt = win.performance.now()
  const options = { capture: true, passive: true }
  let frame = 0
  let seen = false
  let height = -1
  let still = 0
  let quiet = true
  const stop = () => {
    win.cancelAnimationFrame(frame)
    for (const type of USER_INPUT) scroller.removeEventListener(type, stop, options)
  }
  const step = () => {
    const row = findRow()
    // Not rendered: its folder is opening, or its list has yet to render it.
    const reached = !row && !!scrollToUnrendered?.()
    if (row ? row.closest('[data-collapsing]') : seen && !reached) return stop()
    if (!row) quiet = false
    if (row) {
      seen = true
      if (!rowInScrollerView(row)) {
        quiet = false
        scrollRowIntoScroller(row)
      }
      const now = tree.getBoundingClientRect().height
      if (height >= 0 && now !== height) quiet = false
      still = now === height ? still + 1 : 0
      height = now
      if (quiet && tree.querySelector('[data-collapsing]')) quiet = false
      if (still >= (quiet ? QUIET_FRAMES : SETTLED_FRAMES)) return stop()
    }
    if (win.performance.now() - startedAt >= OPENING_CAP_MS) return stop()
    frame = win.requestAnimationFrame(step)
  }
  for (const type of USER_INPUT) scroller.addEventListener(type, stop, options)
  step()
  return stop
}
