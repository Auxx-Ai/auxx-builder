/**
 * The tab selection of the tile tab rows (tab multi-select): one selection at a time, in a store
 * every window's layout reads, as the tab drag store (`tab-drag.ts`); tile ids are unique across
 * apps. Temporary UI state: never saved, not part of undo. A tab that closed or moved away is
 * pruned where the selection is read (`selectedTabs`, `tabSetOf` against the current tile), not
 * here.
 */
import { useSyncExternalStore } from 'react'
import { NO_TAB_SELECTION, type TabSelection } from '../../workspace/tab-selection'

let current: TabSelection = NO_TAB_SELECTION
const listeners = new Set<() => void>()

/** The tab selection now. */
export function getTabSelection(): TabSelection {
  return current
}

/** Replaces the tab selection; nothing is told where it is the same one. */
export function setTabSelection(next: TabSelection): void {
  if (next === current) return
  current = next
  for (const listener of [...listeners]) listener()
}

/** Clears the tab selection; nothing is told where there is none. */
export function clearTabSelection(): void {
  if (current.tileId === null && !current.selected.length && current.anchorId === null) return
  setTabSelection(NO_TAB_SELECTION)
}

/** Hears every change of the tab selection until the returned function runs. */
export function subscribeTabSelection(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** The tab selection, drawn again on each change. */
export function useTabSelection(): TabSelection {
  return useSyncExternalStore(subscribeTabSelection, getTabSelection, () => NO_TAB_SELECTION)
}
