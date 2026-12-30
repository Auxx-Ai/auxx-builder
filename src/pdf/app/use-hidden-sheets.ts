/**
 * A project tab's hidden sheets for a render: `ProjectSheetTab.hiddenSheets()` (the user's hidden
 * sheets, those a request showed for now, Show hidden sheets), drawn again on each change. The
 * Sheets section, the sheets bar and the viewer's fold lines read it; `NO_TAB_HIDDEN` without a
 * project tab.
 */
import { useCallback, useSyncExternalStore } from 'react'
import {
  NO_TAB_HIDDEN,
  type ProjectSheetTab,
  type ProjectSheetTabHidden,
} from './project-sheet-tab'

const noSubscription = () => () => undefined

export function useHiddenSheets(tab: ProjectSheetTab | null | undefined): ProjectSheetTabHidden {
  const subscribe = useCallback(
    (listener: () => void) => tab?.subscribeHidden(listener) ?? noSubscription(),
    [tab],
  )
  return useSyncExternalStore(
    subscribe,
    () => tab?.hiddenSheets() ?? NO_TAB_HIDDEN,
    () => NO_TAB_HIDDEN,
  )
}
