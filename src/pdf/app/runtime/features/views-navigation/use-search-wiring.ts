/**
 * Search mode and the sidebar's tab-change resets (moved from `pdf-app.tsx`). Called where the root
 * declared `pdfSearchActive`. The two `[activeTabId]` effects stay React effects in their order
 * (effects review §1 (b): the "shown for now" end before the edit mode end), with their arrays as
 * they were.
 */
import { useEffect, useRef } from 'react'
import type { PdfSidebarSections } from '../../../../panel/sidebar-sections'
import type { PdfWorkspace } from '../../../../workspace/state'
import type { PdfAppFramePreferences } from '../../../preferences'
import { useSearchMode } from './use-search-mode'
import { navigatorSectionOf } from './views-navigation'

export interface SearchWiringInput {
  boardShown: boolean
  query: string
  setQuery: (query: string) => void
  frame: PdfAppFramePreferences
  pdfNavigatorSectionOpen: boolean
  boardNavigatorSectionOpen: boolean
  workspace: PdfWorkspace | null
  sidebarSections: PdfSidebarSections
}

export function usePdfSearchWiring({
  boardShown,
  query,
  setQuery,
  frame,
  pdfNavigatorSectionOpen,
  boardNavigatorSectionOpen,
  workspace,
  sidebarSections,
}: SearchWiringInput) {
  // Search mode: on while the field holds a query on a PDF tab (a board's search is its own). The
  // keymap's search-mode bindings and the status bar chip read it from `search-mode.ts`; Esc, the
  // chip's Esc and the field's Esc end it here (FN6): the query and its highlights cleared, the
  // focus back to the page.
  const pdfSearchActive = useSearchMode({ boardShown, query, setQuery, leftOpen: frame.leftOpen })
  // View › Navigator in sidebar opens the board's Navigator on a board tab (BW15).
  const { navigatorSectionId, navigatorSectionOpen } = navigatorSectionOf(
    boardShown,
    pdfNavigatorSectionOpen,
    boardNavigatorSectionOpen,
  )
  // A tab change hides again the hidden sections a command showed for now (sidebar customize
  // plan, C10); the first tab after none is no change.
  const activeTabId = workspace?.activePresentationId ?? null
  const shownForNowTab = useRef(activeTabId)
  // Deps kept as in pdf-app.tsx (on the active tab only)
  useEffect(() => {
    const before = shownForNowTab.current
    shownForNowTab.current = activeTabId
    if (before !== null && before !== activeTabId) sidebarSections.endShownForNow()
  }, [activeTabId])
  // A tab change leaves the sidebar's edit mode (sidebar customize plan, "Entering and leaving").
  // PA-5: deps kept as in pdf-app.tsx (on the active tab only)
  useEffect(() => sidebarSections.setEditing(false), [activeTabId])
  return { pdfSearchActive, navigatorSectionId, navigatorSectionOpen }
}
