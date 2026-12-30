/**
 * The sheet bar's measures (the values of `mockups/pdf-sheet-bar.html`): the height of a bar of
 * whole lines, the lines a height or a tile has room for, when it is low, and the rest of what its
 * controls decide. Pure.
 *
 * A height here is the band's whole row, the 1 px seam the band draws included
 * (`SHEET_BAR_SEAM_PX`), as in the mockup: it is what a bottom bar takes from the tile.
 */
import {
  ITEM_BAR,
  type ItemBarFlow,
  type ItemViewChoice,
  itemBarLinePitch,
} from '../../../ui/components/item-view-model'
import type { HiddenSheetsShow, SheetsGridFilter } from '../sheets-section/model'

/** What the view of a bar decides of its height. */
type SheetBarView = Pick<ItemViewChoice, 'mode' | 'size'>

/** The seam between the bar and the drawing: `.workspace-tile-band`'s border, CSS px. */
export const SHEET_BAR_SEAM_PX = 1

/** A bar lower than this puts both ends on one line, without chips and count text, CSS px. */
export const SHEET_BAR_LOW_PX = 60

/** Both ends of the bar on one line, chips and count text out (the plan's Layout). */
export const sheetBarIsLow = (heightPx: number): boolean => heightPx < SHEET_BAR_LOW_PX

/**
 * A bar this high or more gives the Collections dropdown its own line, CSS px, the fewest that hold
 * what `sheet-bar.css` stacks at the bar's left end: the seam, the end's padding (3 + 3), the
 * navigation's line (24), then the gap (3) and a 20 px chip row twice. Heights bars really take
 * fall either side of it: 73 (List medium, one line) and 77 (List tiny, two lines).
 */
export const SHEET_BAR_COLLECTIONS_LINE_PX = SHEET_BAR_SEAM_PX + 6 + 24 + 3 + 20 + 3 + 20

/** Where a bar's Collections dropdown stands: `sheet-bar.css` reads it as `data-collections`. */
export type SheetBarCollectionsPlace = 'navigation' | 'chips' | 'line'

/** Beside the navigation in a low bar, last in the chip row, or on a line of its own. */
export function sheetBarCollectionsPlace(heightPx: number): SheetBarCollectionsPlace {
  if (sheetBarIsLow(heightPx)) return 'navigation'
  return heightPx < SHEET_BAR_COLLECTIONS_LINE_PX ? 'chips' : 'line'
}

/** A bar's height for whole `lines`, CSS px. */
export function sheetBarHeight(lines: number, view: SheetBarView): number {
  const pitch = itemBarLinePitch(view.mode, view.size)
  return lines * pitch + (lines - 1) * ITEM_BAR.lineGapPx + ITEM_BAR.padPx + SHEET_BAR_SEAM_PX
}

/** The whole lines nearest a bar `heightPx` high, at least one. */
export function sheetBarLinesAt(heightPx: number, view: SheetBarView): number {
  const pitch = itemBarLinePitch(view.mode, view.size) + ITEM_BAR.lineGapPx
  const room = heightPx - ITEM_BAR.padPx - SHEET_BAR_SEAM_PX + ITEM_BAR.lineGapPx
  return Math.max(1, Math.round(room / pitch))
}

/**
 * The most whole lines a tile `tileHeightPx` high shows (SHB4): a bar takes at most half of it, and
 * always has its one line.
 */
export function sheetBarMaxLines(tileHeightPx: number, view: SheetBarView): number {
  const pitch = itemBarLinePitch(view.mode, view.size) + ITEM_BAR.lineGapPx
  const room = tileHeightPx / 2 - ITEM_BAR.padPx - SHEET_BAR_SEAM_PX + ITEM_BAR.lineGapPx
  return Math.max(1, Math.floor(room / pitch))
}

/** The lines a bar shows: the saved ones, as far as the tile has room (never rewrites them). */
export const sheetBarLines = (saved: number, maxLines: number): number =>
  Math.max(1, Math.min(saved, maxLines))

/** One line scrolls sideways, two or more wrap and scroll down (SHB10). */
export const sheetBarFlow = (lines: number): ItemBarFlow => (lines > 1 ? 'wrap' : 'row')

/** The lines after a key on the edge's grip; null: not its key. The edge faces the drawing. */
export function sheetBarLinesAfterKey(
  key: string,
  lines: number,
  maxLines: number,
  position: 'top' | 'bottom',
): number | null {
  if (key === 'Home') return 1
  if (key === 'End') return maxLines
  if (key !== 'ArrowUp' && key !== 'ArrowDown') return null
  const grow = key === (position === 'top' ? 'ArrowDown' : 'ArrowUp')
  return sheetBarLines(lines + (grow ? 1 : -1), maxLines)
}

/** The lines of a drag `movedPx` (screen down positive) from a bar `startPx` high at `position`. */
export function sheetBarLinesOfDrag(
  startPx: number,
  movedPx: number,
  position: 'top' | 'bottom',
  maxLines: number,
  view: SheetBarView,
): number {
  const heightPx = startPx + (position === 'top' ? movedPx : -movedPx)
  return sheetBarLines(sheetBarLinesAt(heightPx, view), maxLines)
}

/** How many filters are on, for the Filter button's count: the search has its own field. */
export function sheetBarFilterCount(filter: SheetsGridFilter, hidden: HiddenSheetsShow): number {
  const others = [
    filter.kind !== 'all',
    filter.issueIds.length > 0 || !!filter.changed || !!filter.asOfIssueId,
    filter.revision !== 'all',
    !!filter.sheetIds?.length || !!filter.revisions?.length,
    !!filter.collection,
    hidden !== 'off',
  ]
  return filter.disciplines.length + others.filter(Boolean).length
}

/** The sideways scroll of a wheel event over a one-line bar, px; null: leave it to the browser. */
export function sheetBarWheelScroll(
  event: Pick<WheelEvent, 'deltaX' | 'deltaY' | 'deltaMode' | 'ctrlKey' | 'metaKey'>,
  linePx: number,
  pagePx: number,
): number | null {
  // A pinch reads as Ctrl and a wheel; a trackpad's sideways swipe and Shift's wheel are sideways.
  if (event.ctrlKey || event.metaKey || event.deltaX !== 0 || event.deltaY === 0) return null
  return event.deltaY * (event.deltaMode === 1 ? linePx : event.deltaMode === 2 ? pagePx : 1)
}
