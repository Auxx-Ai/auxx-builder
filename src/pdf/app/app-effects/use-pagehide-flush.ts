/**
 * Project tabs save their sheets when the page hides or is left (as the session's documents), moved
 * from `pdf-app.tsx`.
 */
import { useEffect } from 'react'
import type { SheetStores } from '../use-sheet-stores'

/** Flushes `sheetStores`' project tabs on `pagehide`, a hidden page and unmount. */
export function usePagehideFlush(sheetStores: Pick<SheetStores, 'projectTabs'>): void {
  useEffect(() => {
    const flush = () => void sheetStores.projectTabs.flushAll()
    const hidden = () => {
      if (window.document.visibilityState === 'hidden') flush()
    }
    window.addEventListener('pagehide', flush)
    window.document.addEventListener('visibilitychange', hidden)
    return () => {
      window.removeEventListener('pagehide', flush)
      window.document.removeEventListener('visibilitychange', hidden)
      flush()
    }
    // Deps kept as in pdf-app.tsx (the first render's `sheetStores`)
  }, [])
}
