/**
 * The searches `find_symbols` ran, kept for the page's life so a later call pages through one
 * (`searchRef`) and `place_symbol_counts` counts its hits without searching again. The newest
 * `PDF_VISUAL_SEARCH.agent.searchesKept` are kept. Pure: the PDF tools (`place_symbol_counts`, in
 * the open PDF's tool list) and the read tools (`find_symbols`, registered app-wide) share it.
 */
import { PDF_VISUAL_SEARCH } from '../../config/pdf-policy'
import type { VisualPageResult, VisualSearchOptions, VisualTemplate } from './model'

export interface KeptVisualSearch {
  ref: string
  template: VisualTemplate
  options: VisualSearchOptions
  /** Every page's result, in the order searched (the template's page first). */
  pages: VisualPageResult[]
  /** The members searched, in set order. */
  members: { documentId: string; name: string }[]
  failed: { documentId: string; name: string; reason: string }[]
  ms: number
  /** The saved search it ran again (`find_symbols { searchId }`): Count as adds to it. */
  savedSearchId?: string
}

const kept = new Map<string, KeptVisualSearch>()
let next = 1

/** Keeps `search` under a new ref ("vs3"), the oldest dropped past the limit; returns it. */
export function keepVisualSearch(search: Omit<KeptVisualSearch, 'ref'>): KeptVisualSearch {
  const ref = `vs${next++}`
  const entry = { ...search, ref }
  kept.set(ref, entry)
  for (const old of kept.keys()) {
    if (kept.size <= PDF_VISUAL_SEARCH.agent.searchesKept) break
    kept.delete(old)
  }
  return entry
}

/** The search kept under `ref`, or null (never run, or dropped). */
export const visualSearchByRef = (ref: string): KeptVisualSearch | null => kept.get(ref) ?? null

/** The newest search kept that ran saved search `searchId` again, or null. */
export function visualSearchBySavedId(searchId: string): KeptVisualSearch | null {
  let found: KeptVisualSearch | null = null
  for (const search of kept.values()) if (search.savedSearchId === searchId) found = search
  return found
}

/** Forgets every search (tests). */
export function clearVisualSearches(): void {
  kept.clear()
  next = 1
}
