/**
 * Selecting several tabs of one tile (tab multi-select): the pure rules. Pure: no React, no DOM.
 */
import { nextRowSelection } from '../../ui/grid/row-selection'

/** The tab selection: in tile `tileId` (null: none), with the tab a Shift range starts from. */
export interface TabSelection {
  readonly tileId: string | null
  readonly selected: readonly string[]
  readonly anchorId: string | null
}

export const NO_TAB_SELECTION: TabSelection = { tileId: null, selected: [], anchorId: null }

/** What a tab row needs of its tile. */
export interface SelectableTile {
  readonly id: string
  readonly presentationIds: readonly string[]
  readonly displayedPresentationId: string
}

/** The modifiers of a tab click: `toggle` is ⌘ on macOS and Ctrl elsewhere (`tabClickModifiers`). */
export interface TabClickModifiers {
  readonly toggle: boolean
  readonly shift: boolean
}

/** A click's modifiers on `platform`: Ctrl never toggles on macOS (it opens the context menu). */
export function tabClickModifiers(
  event: { metaKey: boolean; ctrlKey: boolean; shiftKey: boolean },
  platform: 'mac' | 'other',
): TabClickModifiers {
  return { toggle: platform === 'mac' ? event.metaKey : event.ctrlKey, shift: event.shiftKey }
}

/**
 * The selection after tab `presentationId` of `tile` is clicked with `modifiers` (neither: the
 * selection clears; the click shows the tab as today). Without a selection in this tile, the shown
 * tab is selected and the anchor (TMS3), so ⌘ on another tab makes two and ⌘ on the shown tab
 * leaves none but the anchor; ⌘ toggles and moves the anchor, Shift selects the run from the
 * anchor, ⌘-Shift adds it (`nextRowSelection`). A selection of just the shown tab ends.
 */
export function nextTabSelection(
  current: TabSelection,
  tile: SelectableTile,
  presentationId: string,
  modifiers: TabClickModifiers,
): TabSelection {
  if (!modifiers.toggle && !modifiers.shift) return NO_TAB_SELECTION
  const order = tile.presentationIds
  if (!order.includes(presentationId)) return current
  const shown = tile.displayedPresentationId
  const own =
    current.tileId === tile.id && current.anchorId !== null && order.includes(current.anchorId)
  const next = nextRowSelection(
    order,
    own
      ? { selected: selectedTabs(current, tile), anchorId: current.anchorId }
      : { selected: [shown], anchorId: shown },
    presentationId,
    modifiers,
  )
  if (next.selected.length === 1 && next.selected[0] === shown) return NO_TAB_SELECTION
  return { tileId: tile.id, selected: next.selected, anchorId: next.anchorId }
}

/** The tabs of `tile` the selection holds, in tile order (pruned of tabs no longer there). */
export function selectedTabs(selection: TabSelection, tile: SelectableTile): string[] {
  if (selection.tileId !== tile.id) return []
  return tile.presentationIds.filter((id) => selection.selected.includes(id))
}

/**
 * The tabs a menu or drag of tab `presentationId` acts on: the tile's selection when that tab is
 * one of two or more selected, else null (the tab alone). Without a selection in the tile only the
 * shown tab counts as selected, so there is no set.
 */
export function tabSetOf(
  selection: TabSelection,
  tile: SelectableTile,
  presentationId: string,
): string[] | null {
  const set = selectedTabs(selection, tile)
  return set.length >= 2 && set.includes(presentationId) ? set : null
}

/**
 * The tabs of `tile` that Delete or Backspace in its tab row should close (TMSQ9):
 * - any selected tabs of `tile`, in tile order (even when DOM focus sits on an unselected shown tab);
 * - none when this tile holds an explicit empty selection (e.g. after ⌘-unselecting the shown tab);
 * - otherwise the focused tab if it belongs to `tile`.
 */
export function tabsToDelete(
  selection: TabSelection,
  tile: SelectableTile,
  focusedId: string | null,
): string[] {
  const selected = selectedTabs(selection, tile)
  if (selected.length > 0) return selected
  if (selection.tileId === tile.id) return []
  return focusedId !== null && tile.presentationIds.includes(focusedId) ? [focusedId] : []
}

/**
 * The surviving tab of `tile` to focus after closing `closingIds`: the surviving tab at the first
 * closed tab's position, or the previous surviving tab when closing at the end, or null if all
 * tabs close or none of `closingIds` are in `tile`.
 */
export function nextFocusedTabAfterDelete(
  tile: SelectableTile,
  closingIds: readonly string[],
): string | null {
  const closing = new Set(closingIds)
  const firstClosedIndex = tile.presentationIds.findIndex((id) => closing.has(id))
  if (firstClosedIndex < 0) return null
  const surviving = tile.presentationIds.filter((id) => !closing.has(id))
  if (surviving.length === 0) return null
  return surviving[Math.min(firstClosedIndex, surviving.length - 1)]
}
