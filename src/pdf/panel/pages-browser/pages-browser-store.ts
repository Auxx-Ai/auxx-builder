/**
 * What one presentation's Pages or Sheets list holds besides its rows: the row selection, the page
 * whose label is being renamed and Only pages without takeoff. In a store, not component state, so
 * the sidebar's section and a tile's bar on one presentation agree, and made once by `PdfApp`,
 * which reads the selection (`selectedPages`) without drawing again on each change. Each browser
 * subscribes to its own presentation, so a click renders only the browsers of that presentation.
 *
 * A rename's field opens in the list it was asked in (`renamingIn`): two fields on one label would
 * leave one of them holding the focus and the other a stale text.
 *
 * Each list reports the selected pages it lists (`reportSelectedPages`); the app acts on those of
 * every list on view (`selectedPages`), what the user sees selected whichever list is searched.
 *
 * A presentation's state lasts while a browser shows it: the last to leave drops it, as the
 * section's own state went with the section (a tab left with no bar starts again, STB7), but not
 * before the commit it left in has ended, so a browser mounted again in it keeps everything. A write
 * after that (an insert resolving late) is no one's. A bar's search lasts longer, while its tab is
 * open: a tile stops being drawn while another is maximized, with the search still in force. So does
 * a page limit (`PageLimit`), which is also set from outside the list, whether or not one is drawn.
 * React-free.
 */
import { EMPTY_ROW_SELECTION, type RowSelection } from '../../../ui/row-selection-model'
import type { PageLimit } from '../pages-without-takeoff'

/** The two lists a presentation can have (SHB6): the sidebar's section and its tile's bar. */
export type PagesBrowserPlace = 'section' | 'bar'

export interface PagesBrowserState {
  selection: RowSelection
  /** The page whose label is in edit. */
  renamingPageId: string | null
  /** The list its field is open in. */
  renamingIn: PagesBrowserPlace | null
  /** The menu's Only pages without takeoff. */
  onlyWithoutTakeoff: boolean
}

const NO_STATE: PagesBrowserState = Object.freeze({
  selection: EMPTY_ROW_SELECTION,
  renamingPageId: null,
  renamingIn: null,
  onlyWithoutTakeoff: false,
})

const NO_PAGES: readonly string[] = Object.freeze([])

export interface PagesBrowserStore {
  /** The presentation's state now, one object until it changes. */
  state(presentationId: string): PagesBrowserState
  update(presentationId: string, change: Partial<PagesBrowserState>): void
  /** Hears `presentationId`'s changes only; the last listener to leave drops its state. */
  subscribe(presentationId: string, listener: () => void): () => void
  /** A plain PDF's search in its tile's bar. */
  barQuery(presentationId: string): string
  setBarQuery(presentationId: string, query: string): void
  /** The limit on a plain PDF's list; null: none. One object until it changes. */
  pageLimit(presentationId: string): PageLimit | null
  setPageLimit(presentationId: string, limit: PageLimit | null): void
  /** Forgets the searches and limits of every presentation but `presentationIds`, the open ones. */
  retain(presentationIds: readonly string[]): void
  /**
   * The selected pages listed now by a list on view (`reportSelectedPages`), one array until that
   * changes: a search hides its non-matching selected rows from the app's commands without
   * unselecting them, unless the other list shows them.
   */
  selectedPages(presentationId: string): readonly string[]
  /**
   * List `place`'s listed selection changed; null: it lists none (off view, or gone). Tells only
   * `subscribeSelectedPages`: the app reads it when it acts.
   */
  reportSelectedPages(
    presentationId: string,
    place: PagesBrowserPlace,
    pageIds: readonly string[] | null,
  ): void
  /** Hears each change of any presentation's `selectedPages`: an open dialog that shows them. */
  subscribeSelectedPages(listener: () => void): () => void
}

interface Entry {
  state: PagesBrowserState
  /** What each list on view reports. */
  reports: Map<PagesBrowserPlace, readonly string[]>
  selectedPages: readonly string[]
  listeners: Set<() => void>
}

export function createPagesBrowserStore(): PagesBrowserStore {
  const entries = new Map<string, Entry>()
  const selectedListeners = new Set<() => void>()
  const queries = new Map<string, string>()
  const limits = new Map<string, PageLimit>()
  const entryOf = (presentationId: string): Entry => {
    let entry = entries.get(presentationId)
    if (!entry) {
      entry = { state: NO_STATE, reports: new Map(), selectedPages: NO_PAGES, listeners: new Set() }
      entries.set(presentationId, entry)
    }
    return entry
  }
  return {
    state: (presentationId) => entries.get(presentationId)?.state ?? NO_STATE,
    update(presentationId, change) {
      const entry = entries.get(presentationId)
      if (!entry) return
      const before = entry.state
      const next = { ...before, ...change }
      if (
        next.selection === before.selection &&
        next.renamingPageId === before.renamingPageId &&
        next.renamingIn === before.renamingIn &&
        next.onlyWithoutTakeoff === before.onlyWithoutTakeoff
      )
        return
      entry.state = next
      for (const listener of [...entry.listeners]) listener()
    },
    subscribe(presentationId, listener) {
      const entry = entryOf(presentationId)
      entry.listeners.add(listener)
      return () => {
        entry.listeners.delete(listener)
        if (entry.listeners.size) return
        queueMicrotask(() => {
          if (!entry.listeners.size && entries.get(presentationId) === entry)
            entries.delete(presentationId)
        })
      }
    },
    barQuery: (presentationId) => queries.get(presentationId) ?? '',
    setBarQuery(presentationId, query) {
      if ((queries.get(presentationId) ?? '') === query) return
      if (query) queries.set(presentationId, query)
      else queries.delete(presentationId)
      for (const listener of [...(entries.get(presentationId)?.listeners ?? [])]) listener()
    },
    pageLimit: (presentationId) => limits.get(presentationId) ?? null,
    setPageLimit(presentationId, limit) {
      if ((limits.get(presentationId) ?? null) === limit) return
      if (limit) limits.set(presentationId, limit)
      else limits.delete(presentationId)
      for (const listener of [...(entries.get(presentationId)?.listeners ?? [])]) listener()
    },
    retain(presentationIds) {
      const open = new Set(presentationIds)
      for (const id of queries.keys()) if (!open.has(id)) queries.delete(id)
      for (const id of limits.keys()) if (!open.has(id)) limits.delete(id)
    },
    selectedPages: (presentationId) => entries.get(presentationId)?.selectedPages ?? NO_PAGES,
    reportSelectedPages(presentationId, place, pageIds) {
      if (!pageIds && !entries.has(presentationId)) return
      const entry = entryOf(presentationId)
      if (pageIds) entry.reports.set(place, pageIds)
      else entry.reports.delete(place)
      entry.selectedPages = [...new Set([...entry.reports.values()].flat())]
      for (const listener of [...selectedListeners]) listener()
    },
    subscribeSelectedPages(listener) {
      selectedListeners.add(listener)
      return () => {
        selectedListeners.delete(listener)
      }
    },
  }
}
