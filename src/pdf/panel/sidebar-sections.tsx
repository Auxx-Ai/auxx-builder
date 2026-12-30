/**
 * The PDF sidebar's sections: open state and heights per browser (sidebar split sections plan, S4;
 * frame preference version 5, heights October 13), shared by every section wherever it is rendered
 * (the Set panel, the left panel's sections, Compare results, Takeoff, Tool Chest). While
 * searching, the Text section opens and height changes are kept for the search only: clearing the
 * query brings back the heights from before it. The same store carries the view chosen per section
 * (item views plan: Compact list, List or Icons and a size; frame preference version 6), and the
 * sections the user hid and their order (sidebar customize plan; version 8) with what is never
 * saved: the hidden sections a command shows for now (C9 to C11) and whether the sidebar is in edit
 * mode (C2, C4). While the sheet bar shows, a request for a hidden Pages section goes to the bar
 * instead of the section.
 *
 * The state lives in a store outside React state (panel state plan), made once by `PdfApp`: each
 * reader subscribes to its own section, so a toggle or a divider release renders only what reads
 * that section, not the app and every section.
 */
import { createContext, type ReactNode, useCallback, useContext, useMemo, useState } from 'react'
import { type TileWindow, useTileWindow } from '../../app-windows/tile-window-context'
import { browserStorage } from '../../shell/preference-values'
import type { ItemViewChoice } from '../../ui/components/item-view-model'
import {
  SectionStateStore,
  sectionHeights,
  useSectionStore,
  withHeight,
  withOpen,
} from '../../ui/section-state'
import {
  PDF_SIDEBAR_SECTION_IDS,
  type PdfSidebarFrameFields,
  pdfSidebarOrder,
  pdfSidebarSectionHideable,
  type PdfSidebarSectionId,
  pdfItemViewChoice,
  pdfSidebarSectionDefaultOpen,
  pdfSidebarSectionState,
  readPdfFramePreferences,
  writePdfFrameFields,
} from '../app/preferences'
import {
  type PdfSheetBarStore,
  pdfSheetBarNow,
  pdfSheetBarStore,
} from '../app/sheet-bar-preference'

/**
 * Rows a section shows at most until the user sizes it (its content if less); missing: the split's
 * default (8). Pages, usually the longest, and the search hits get more.
 */
export const PDF_SIDEBAR_SECTION_DEFAULT_ROWS: Readonly<
  Partial<Record<PdfSidebarSectionId, number>>
> = Object.freeze({ pages: 16, text: 12, setSearch: 12 })

/**
 * What one search changed, never saved: the Text section's open state and the heights set while
 * searching (null: back to the default). `key` is the search it belongs to (`PdfSidebarSearch`);
 * a layer of another search reads as empty, so a new search starts from none without an effect.
 */
export interface PdfSidebarSearchLayer {
  key: number
  textOpen?: boolean
  heights: Readonly<Record<string, number | null>>
}

/**
 * The store's value: the saved fields of the frame preference, the search layer, the hidden
 * sections shown for now (C9; never saved) and edit mode (C2; never saved).
 */
export interface PdfSidebarState extends PdfSidebarFrameFields {
  search: PdfSidebarSearchLayer
  shownForNow: readonly PdfSidebarSectionId[]
  editing: boolean
}

const NO_IDS: readonly PdfSidebarSectionId[] = Object.freeze([])

const EMPTY_SEARCH_LAYER: PdfSidebarSearchLayer = Object.freeze({
  key: 0,
  heights: Object.freeze({}),
})

/** The layer of search `key` (null: not searching): `layer` when it is that search's, else empty. */
export function searchLayerFor(
  layer: PdfSidebarSearchLayer,
  key: number | null,
): PdfSidebarSearchLayer {
  return key !== null && layer.key === key ? layer : EMPTY_SEARCH_LAYER
}

/** The sidebar's search sessions: whether a query is held and the key of the current search. */
export interface PdfSidebarSearch {
  searching: boolean
  key: number
}

/**
 * The search after a render with `searching`: the same object while nothing changed; a new key
 * when a search starts (so its layer starts empty: Text open, the saved heights).
 */
export function nextSidebarSearch(search: PdfSidebarSearch, searching: boolean): PdfSidebarSearch {
  if (search.searching === searching) return search
  return { searching, key: searching ? search.key + 1 : search.key }
}

const isSectionId = (id: string): id is PdfSidebarSectionId =>
  (PDF_SIDEBAR_SECTION_IDS as readonly string[]).includes(id)

/** Section `id`'s open state in `value` during search `searchKey` (null: none). */
export function pdfSectionOpen(
  value: PdfSidebarState,
  id: PdfSidebarSectionId,
  searchKey: number | null,
): boolean {
  if (id === 'text') return searchLayerFor(value.search, searchKey).textOpen ?? true
  return pdfSidebarSectionState(value.sidebarSections, id).open
}

/** The heights `SplitSections` takes: the saved ones, with the search's changes over them. */
export function pdfSidebarHeights(
  sections: PdfSidebarState['sidebarSections'],
  layer: PdfSidebarSearchLayer,
  searchKey: number | null,
): Record<string, number> {
  const heights = sectionHeights(sections)
  for (const [id, heightPx] of Object.entries(searchLayerFor(layer, searchKey).heights)) {
    if (heightPx === null) delete heights[id]
    else heights[id] = heightPx
  }
  return heights
}

/** `value` with section `id` open or collapsed during search `searchKey`. */
export function withPdfSectionOpen(
  value: PdfSidebarState,
  id: PdfSidebarSectionId,
  open: boolean,
  searchKey: number | null,
): PdfSidebarState {
  if (id === 'text') {
    // Text is shown only while searching; its state is the search's.
    if (searchKey === null) return value
    const layer = searchLayerFor(value.search, searchKey)
    if ((layer.textOpen ?? true) === open) return value
    return { ...value, search: { ...layer, key: searchKey, textOpen: open } }
  }
  // Collapsing a hidden section shown for now hides it again (C10).
  const shown = open ? value : withoutShownForNow(value, id)
  if (pdfSidebarSectionState(shown.sidebarSections, id).open === open) return shown
  return { ...shown, sidebarSections: withOpen(shown.sidebarSections, id, open) }
}

/** Whether section `id` is hidden by the user (C1), shown for now or not. */
export const pdfSectionHidden = (value: PdfSidebarState, id: PdfSidebarSectionId): boolean =>
  value.sidebarHidden.includes(id)

/** Whether section `id` is drawn in the sidebar: not hidden, or hidden and shown for now (C9). */
export const pdfSectionShown = (value: PdfSidebarState, id: PdfSidebarSectionId): boolean =>
  !pdfSectionHidden(value, id) || value.shownForNow.includes(id)

/** Whether section `id` is hidden and shown for now (C11: its header has the Keep shown mark). */
export const pdfSectionShownForNow = (value: PdfSidebarState, id: PdfSidebarSectionId): boolean =>
  pdfSectionHidden(value, id) && value.shownForNow.includes(id)

/**
 * Whether a command that needs section `id` shows it (C9): always, but for a hidden Pages section
 * while the sheet bar shows, which has all of it.
 */
export const pdfSectionReveals = (
  value: PdfSidebarState,
  id: PdfSidebarSectionId,
  sheetBarShown: boolean,
): boolean => !(id === 'pages' && sheetBarShown && pdfSectionHidden(value, id))

/**
 * `value` with section `id` hidden or shown (C1); the search hits are never hidden (C7). Showing
 * it drops its shown-for-now mark (C11: Keep shown).
 */
export function withPdfSectionHidden(
  value: PdfSidebarState,
  id: PdfSidebarSectionId,
  hidden: boolean,
): PdfSidebarState {
  if (hidden && !pdfSidebarSectionHideable(id)) return value
  const next = hidden ? value : withoutShownForNow(value, id)
  if (pdfSectionHidden(next, id) === hidden) return next
  return {
    ...next,
    sidebarHidden: hidden
      ? [...next.sidebarHidden, id]
      : next.sidebarHidden.filter((each) => each !== id),
  }
}

/** `value` with section `id` shown for now when it is hidden (C9); else the same value. */
export function withPdfSectionShownForNow(
  value: PdfSidebarState,
  id: PdfSidebarSectionId,
): PdfSidebarState {
  if (!pdfSectionHidden(value, id) || value.shownForNow.includes(id)) return value
  return { ...value, shownForNow: [...value.shownForNow, id] }
}

function withoutShownForNow(value: PdfSidebarState, id: PdfSidebarSectionId): PdfSidebarState {
  if (!value.shownForNow.includes(id)) return value
  return { ...value, shownForNow: value.shownForNow.filter((each) => each !== id) }
}

/** `value` with no section shown for now (C10: a tab change). */
export function withNoneShownForNow(value: PdfSidebarState): PdfSidebarState {
  return value.shownForNow.length === 0 ? value : { ...value, shownForNow: NO_IDS }
}

const fullOrders = new WeakMap<readonly PdfSidebarSectionId[], readonly PdfSidebarSectionId[]>()

/**
 * The order of every section (`pdfSidebarOrder` over the saved one): the same array for the same
 * saved order, so a subscriber renders again only when it changes.
 */
export function pdfSectionOrder(value: PdfSidebarState): readonly PdfSidebarSectionId[] {
  const saved = value.sidebarOrder
  let order = fullOrders.get(saved)
  if (!order) {
    order = Object.freeze(pdfSidebarOrder(saved).slice())
    fullOrders.set(saved, order)
  }
  return order
}

/**
 * `value` with `ids` (a group's sections in their new order, C8) in that order: they take the
 * places the group's sections hold in the full order, the other sections keep theirs.
 */
export function withPdfSectionOrder(
  value: PdfSidebarState,
  ids: readonly PdfSidebarSectionId[],
): PdfSidebarState {
  const order = pdfSectionOrder(value)
  const moved = new Set(ids)
  let next = 0
  const reordered = order.map((id) => (moved.has(id) ? ids[next++] : id))
  if (reordered.every((id, index) => id === order[index])) return value
  return { ...value, sidebarOrder: reordered }
}

/** `value` with the default order and every section shown (Reset). */
export function withPdfSidebarLayoutReset(value: PdfSidebarState): PdfSidebarState {
  if (value.sidebarHidden.length === 0 && value.sidebarOrder.length === 0) return value
  return { ...value, sidebarHidden: NO_IDS, sidebarOrder: NO_IDS, shownForNow: NO_IDS }
}

/**
 * `value` with section `id`'s height set, or back to its default (null, or not a positive finite
 * number). While searching (`searchKey`), in the search's layer; else saved (not Text's).
 */
export function withPdfSectionHeight(
  value: PdfSidebarState,
  id: string,
  heightPx: number | null,
  searchKey: number | null,
): PdfSidebarState {
  const height =
    heightPx !== null && Number.isFinite(heightPx) && heightPx > 0 ? Math.round(heightPx) : null
  if (searchKey !== null) {
    const layer = searchLayerFor(value.search, searchKey)
    if (layer.heights[id] === height) return value
    return {
      ...value,
      search: { ...layer, key: searchKey, heights: { ...layer.heights, [id]: height } },
    }
  }
  if (!isSectionId(id) || id === 'text') return value
  return {
    ...value,
    sidebarSections: withHeight(
      value.sidebarSections,
      id,
      height,
      pdfSidebarSectionDefaultOpen(id),
    ),
  }
}

/** `value` with section `id`'s view; the same value when it is the one shown already. */
export function withPdfSectionItemView(
  value: PdfSidebarState,
  id: PdfSidebarSectionId,
  view: ItemViewChoice,
): PdfSidebarState {
  const before = pdfItemViewChoice(value.itemViews, id)
  if (before.mode === view.mode && before.size === view.size) return value
  return { ...value, itemViews: { ...value.itemViews, [id]: { mode: view.mode, size: view.size } } }
}

/**
 * The sidebar sections' state, read once from the frame preference and written once per task
 * after changes: only its two fields (`sidebarSections`, `itemViews`) over the stored value as it
 * is then (`writePdfFrameFields`), so the app's own frame fields, written by the app the same way,
 * are never put back older. A change of the search layer alone writes nothing.
 */
export class PdfSidebarSectionsStore extends SectionStateStore<PdfSidebarState> {
  constructor(storage: Pick<Storage, 'getItem' | 'setItem'> = browserStorage()) {
    let written: PdfSidebarFrameFields | null = null
    super({
      read: () => {
        const { sidebarSections, itemViews, sidebarHidden, sidebarOrder } =
          readPdfFramePreferences(storage)
        written = { sidebarSections, itemViews, sidebarHidden, sidebarOrder }
        return {
          ...written,
          search: EMPTY_SEARCH_LAYER,
          shownForNow: NO_IDS,
          editing: false,
        }
      },
      write: ({ sidebarSections, itemViews, sidebarHidden, sidebarOrder }) => {
        if (
          written?.sidebarSections === sidebarSections &&
          written.itemViews === itemViews &&
          written.sidebarHidden === sidebarHidden &&
          written.sidebarOrder === sidebarOrder
        )
          return
        written = { sidebarSections, itemViews, sidebarHidden, sidebarOrder }
        writePdfFrameFields(storage, written)
      },
      openOf: (value, key) => (isSectionId(key) ? pdfSectionOpen(value, key, null) : undefined),
    })
  }
}

/**
 * The sidebar sections for the app and its sections: the store and the current search. The
 * methods act on the store as of now; to render from the state, subscribe with
 * `usePdfSidebarOpen`, `usePdfSidebarSectionOpen`, `usePdfSectionItemView` or
 * `usePdfSidebarHeights`. The same object until a search starts or ends.
 */
export interface PdfSidebarSections {
  store: PdfSidebarSectionsStore
  /** The current search (`nextSidebarSearch`); null while the search field is empty. */
  searchKey: number | null
  /** Whether a section is open now (for event handlers; not a subscription). */
  isOpenNow: (id: PdfSidebarSectionId) => boolean
  setOpen: (id: PdfSidebarSectionId, open: boolean) => void
  /** Sets a section's height; null: back to its default. */
  setHeight: (id: string, heightPx: number | null) => void
  setItemView: (id: PdfSidebarSectionId, view: ItemViewChoice) => void
  /** Hides or shows a section (C1); the search hits are never hidden (C7). */
  setHidden: (id: PdfSidebarSectionId, hidden: boolean) => void
  /** Puts a group's sections in this order (C5, C8; `withPdfSectionOrder`). */
  setOrder: (ids: readonly PdfSidebarSectionId[]) => void
  /** The default order with every section shown. */
  resetLayout: () => void
  /**
   * What a command that needs section `id` calls (C9): a hidden section is shown for now; the
   * section opens and is scrolled into view. Nothing where `reveals` says no.
   */
  reveal: (id: PdfSidebarSectionId) => void
  /** Whether `reveal` shows section `id` now (`pdfSectionReveals`; not a subscription). */
  reveals: (id: PdfSidebarSectionId) => boolean
  /** No hidden section shown for now any more (C10: the tab changed). */
  endShownForNow: () => void
  /** Edit mode on or off (C2). */
  setEditing: (editing: boolean) => void
}

/**
 * Scrolls section `id` of the sidebar in `tile` (the window it renders in) into view, after the
 * frame that renders it open.
 */
export function scrollPdfSidebarSectionIntoView(id: PdfSidebarSectionId, tile: TileWindow): void {
  if (typeof window === 'undefined') return
  tile.window.requestAnimationFrame(() =>
    tile.document
      .querySelector(`[data-split-section="${id}"]`)
      ?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }),
  )
}

const PdfSidebarSectionsContext = createContext<PdfSidebarSections | null>(null)

export function PdfSidebarSectionsProvider({
  value,
  children,
}: {
  value: PdfSidebarSections
  children: ReactNode
}) {
  return (
    <PdfSidebarSectionsContext.Provider value={value}>
      {children}
    </PdfSidebarSectionsContext.Provider>
  )
}

/** The sidebar sections of the app around; null outside one. */
export function usePdfSidebarSections(): PdfSidebarSections | null {
  return useContext(PdfSidebarSectionsContext)
}

/**
 * The app's sidebar sections: a store made once, and the search, which `searching` (the sidebar's
 * search field holds a query) starts and ends. A new search is taken while rendering (React's
 * state adjusted during render), so no frame shows the Text state or heights of the search before.
 */
export function usePdfSidebarSectionsState(
  searching: boolean,
  storage?: Pick<Storage, 'getItem' | 'setItem'>,
  sheetBar: PdfSheetBarStore = pdfSheetBarStore(),
): PdfSidebarSections {
  const [store] = useState(() => new PdfSidebarSectionsStore(storage))
  const tile = useTileWindow()
  const [search, setSearch] = useState<PdfSidebarSearch>({ searching: false, key: 0 })
  const current = nextSidebarSearch(search, searching)
  if (current !== search) setSearch(current)
  const searchKey = current.searching ? current.key : null
  return useMemo(
    () => ({
      store,
      searchKey,
      isOpenNow: (id) => pdfSectionOpen(store.getValue(), id, searchKey),
      setOpen: (id, open) =>
        store.update((value) => withPdfSectionOpen(value, id, open, searchKey)),
      setHeight: (id, heightPx) =>
        store.update((value) => withPdfSectionHeight(value, id, heightPx, searchKey)),
      setItemView: (id, view) => store.update((value) => withPdfSectionItemView(value, id, view)),
      setHidden: (id, hidden) => store.update((value) => withPdfSectionHidden(value, id, hidden)),
      setOrder: (ids) => store.update((value) => withPdfSectionOrder(value, ids)),
      resetLayout: () => store.update(withPdfSidebarLayoutReset),
      reveal: (id) => {
        if (!pdfSectionReveals(store.getValue(), id, pdfSheetBarNow(sheetBar).shown)) return
        store.update((value) =>
          withPdfSectionOpen(withPdfSectionShownForNow(value, id), id, true, searchKey),
        )
        scrollPdfSidebarSectionIntoView(id, tile)
      },
      reveals: (id) => pdfSectionReveals(store.getValue(), id, pdfSheetBarNow(sheetBar).shown),
      endShownForNow: () => store.update(withNoneShownForNow),
      setEditing: (editing) =>
        store.update((value) => (value.editing === editing ? value : { ...value, editing })),
    }),
    [store, searchKey, tile, sheetBar],
  )
}

/**
 * Whether section `id` of `sections` is open (its default without them), rendered again only when
 * that changes.
 */
export function usePdfSidebarOpen(
  sections: PdfSidebarSections | null | undefined,
  id: PdfSidebarSectionId,
): boolean {
  const searchKey = sections?.searchKey ?? null
  return useSectionStore(sections?.store, (value) =>
    value ? pdfSectionOpen(value, id, searchKey) : pdfSidebarSectionDefaultOpen(id),
  )
}

/**
 * Whether section `id` of `sections` is open and drawn (`pdfSectionShown`): what a menu's check
 * or a toggle command reads (sidebar customize plan, C9), rendered again only when that changes.
 */
export function usePdfSidebarOpenShown(
  sections: PdfSidebarSections | null | undefined,
  id: PdfSidebarSectionId,
): boolean {
  const searchKey = sections?.searchKey ?? null
  return useSectionStore(sections?.store, (value) =>
    value
      ? pdfSectionShown(value, id) && pdfSectionOpen(value, id, searchKey)
      : pdfSidebarSectionDefaultOpen(id),
  )
}

/**
 * A section's open state: the app's saved one, or a local one (each section at its default, every
 * one open but the Navigator) outside the app, as in unit tests.
 */
export function usePdfSidebarSectionOpen(
  id: PdfSidebarSectionId,
): [open: boolean, setOpen: (open: boolean) => void] {
  const sections = usePdfSidebarSections()
  const [local, setLocal] = useState(() => pdfSidebarSectionDefaultOpen(id))
  const saved = usePdfSidebarOpen(sections, id)
  const setOpen = useCallback(
    (open: boolean) => (sections ? sections.setOpen(id, open) : setLocal(open)),
    [sections, id],
  )
  return [sections ? saved : local, setOpen]
}

/**
 * A section's view (`ItemView`): the app's saved one, or a local one at the section's default
 * outside the app (unit tests). Key `toolChest` is the Tool Chest's.
 */
export function usePdfSectionItemView(
  id: PdfSidebarSectionId,
): [view: ItemViewChoice, setView: (view: ItemViewChoice) => void] {
  const sections = usePdfSidebarSections()
  const [local, setLocal] = useState(() => pdfItemViewChoice({}, id))
  const saved = useSectionStore(sections?.store, (value) =>
    value ? pdfItemViewChoice(value.itemViews, id) : undefined,
  )
  const setView = useCallback(
    (view: ItemViewChoice) => (sections ? sections.setItemView(id, view) : setLocal(view)),
    [sections, id],
  )
  return [saved ?? local, setView]
}

const NO_HEIGHTS: Readonly<Record<string, number>> = Object.freeze({})

/**
 * The heights for `SplitSections` (none without `sections`), rendered again when the saved
 * sections or the search's changes do.
 */
export function usePdfSidebarHeights(
  sections: PdfSidebarSections | null | undefined,
): Readonly<Record<string, number>> {
  const store = sections?.store
  const saved = useSectionStore(store, (value) => value?.sidebarSections)
  const layer = useSectionStore(store, (value) => value?.search)
  const searchKey = sections?.searchKey ?? null
  return useMemo(
    () => (saved && layer ? pdfSidebarHeights(saved, layer, searchKey) : NO_HEIGHTS),
    [saved, layer, searchKey],
  )
}

/**
 * Whether section `id` is drawn (`pdfSectionShown`): true without `sections` (unit tests), rendered
 * again only when that changes.
 */
export function usePdfSidebarSectionShown(id: PdfSidebarSectionId): boolean {
  return usePdfSidebarShown(usePdfSidebarSections(), id)
}

/** Whether section `id` is hidden and shown for now (C11), rendered again when that changes. */
export function usePdfSidebarSectionShownForNow(id: PdfSidebarSectionId): boolean {
  const sections = usePdfSidebarSections()
  return useSectionStore(sections?.store, (value) =>
    value ? pdfSectionShownForNow(value, id) : false,
  )
}

/** Every section's place in the order (`pdfSectionOrder`); the default without `sections`. */
export function usePdfSidebarOrder(
  sections: PdfSidebarSections | null | undefined,
): readonly PdfSidebarSectionId[] {
  return useSectionStore(sections?.store, (value) =>
    value ? pdfSectionOrder(value) : PDF_SIDEBAR_SECTION_IDS,
  )
}

/** The sections the user hid (C1); none without `sections`. */
export function usePdfSidebarHidden(
  sections: PdfSidebarSections | null | undefined,
): readonly PdfSidebarSectionId[] {
  return useSectionStore(sections?.store, (value) => value?.sidebarHidden ?? NO_IDS)
}

/** Whether the sidebar is in edit mode (C2); false without `sections`. */
export function usePdfSidebarEditing(sections: PdfSidebarSections | null | undefined): boolean {
  return useSectionStore(sections?.store, (value) => value?.editing ?? false)
}

/** Whether section `id` of `sections` is drawn (`pdfSectionShown`); true without them. */
export function usePdfSidebarShown(
  sections: PdfSidebarSections | null | undefined,
  id: PdfSidebarSectionId,
): boolean {
  return useSectionStore(sections?.store, (value) => (value ? pdfSectionShown(value, id) : true))
}
