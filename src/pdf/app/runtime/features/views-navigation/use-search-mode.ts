/**
 * Search mode, moved from `pdf-app.tsx` into the views and navigation feature: on while the field
 * holds a query on a PDF tab (a board's search is its own). The keymap's search-mode bindings and
 * the status bar chip read it from `search-mode.ts`; Esc, the chip's Esc and the field's Esc end it
 * here (FN6): the query and its highlights cleared, the focus back to the page.
 */
import { useEffect, useRef } from 'react'
import { appWindows } from '../../../../../app-windows/registry'
import { bindPdfSearchKeyMode, setPdfSearchModeEnd, setPdfSearchQuery } from '../../../search-mode'

/** A PDF page view (`PageView`), as `pdf-app.tsx`'s `PDF_PAGE_VIEW_SELECTOR`. */
export const PDF_PAGE_VIEW_SELECTOR = '[data-pdf-page-view]'

export interface SearchModeInput {
  /** A board tab is shown (its search is its own). */
  boardShown: boolean
  /** The sidebar field's query. */
  query: string
  /** The query's `useState` setter (stable). */
  setQuery(query: string): void
  /** The saved choice of the left panel being open (`frame.leftOpen`). */
  leftOpen: boolean
}

/** Whether search mode is on (`pdfSearchActive`). */
export function useSearchMode({ boardShown, query, setQuery, leftOpen }: SearchModeInput): boolean {
  const pdfSearchActive = !boardShown && query.trim() !== ''
  useEffect(() => setPdfSearchQuery(boardShown ? null : query), [boardShown, query])
  useEffect(() => () => setPdfSearchQuery(null), [])
  // The keymap's search mode follows it (FN2, FN15: ⌘/Ctrl G is Find next while it lasts).
  useEffect(() => bindPdfSearchKeyMode(), [])
  useEffect(
    () =>
      setPdfSearchModeEnd(() => {
        setQuery('')
        for (const win of appWindows()) {
          const focused = win.document.activeElement as HTMLElement | null
          if (!focused?.closest?.('[data-sidebar-find-field]')) continue
          focused.blur()
          win.document
            .querySelector<HTMLElement>(`${PDF_PAGE_VIEW_SELECTOR} canvas`)
            ?.focus({ preventScroll: true })
        }
      }),
    // Deps kept as in pdf-app.tsx
    [],
  )
  // Closing the left panel ends search mode too (FN3); the saved choice, not a panel with nothing
  // to show for a moment.
  const leftChosenOpen = useRef(leftOpen)
  useEffect(() => {
    if (leftChosenOpen.current && !leftOpen) setQuery('')
    leftChosenOpen.current = leftOpen
    // Deps kept as in pdf-app.tsx
  }, [leftOpen])
  return pdfSearchActive
}
