/**
 * The hidden sheets of a project for a render: the user's hidden sheet ids of `projectId` from
 * `sheetHiddenStore`, drawn again on every change (this tab's and other tabs'), as the Sheets
 * section reads the New mark's memory (`useSheetsSection`, `sheetSeenStore`). Empty for no project.
 */
import { useSyncExternalStore } from 'react'
import { NO_HIDDEN_SHEETS, type SheetHiddenStore, sheetHiddenStore } from './sheet-hidden'

export function useSheetHidden(
  projectId: string | null | undefined,
  store: SheetHiddenStore = sheetHiddenStore(),
): ReadonlySet<string> {
  return useSyncExternalStore(
    store.subscribe,
    () => (projectId ? store.hidden(projectId) : NO_HIDDEN_SHEETS),
    () => NO_HIDDEN_SHEETS,
  )
}
