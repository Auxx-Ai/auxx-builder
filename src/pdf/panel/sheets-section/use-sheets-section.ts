/**
 * The Sheets section's state on a project's sheets tab: the register's sheets under the tab's one
 * filter, grouped by discipline, with the collapsed groups and the sheets whose earlier revisions
 * are open (the tab's, so the section and a tile's bar agree); the header's changes go to the tab
 * (`setSectionFilter`), a search a beat later so typing stays quick over thousands of sheets. Null
 * on any other tab (the Pages section as ever).
 *
 * The bulletin marks (passive): the marks read once per project document (`sectionMarks`), the
 * user's seen sheets (`sheetSeenStore`, per user, not on the project), the New mark cleared once
 * the sheet has been the page being read for `NEW_MARK_DWELL_MS` in the active tile (`reading`: the
 * hook runs once per tile, SHB8), Mark all seen, and the "<issue> · changed" filter's sheets kept
 * current while the issue's Compares end.
 *
 * The user's hidden sheets: the tab's (`useHiddenSheets`), left out of the rows and facets unless
 * Show hidden sheets is on; no New mark on a hidden sheet, and Mark all seen counts shown sheets
 * only. Hiding the sheet being read answers the next shown sheet's page for the caller to go to.
 *
 * The project's sheet collections: read from the store's register (unsaved steps included, a
 * teammate's as they arrive), with live counts; the one on is the tab's filter's, kept current here
 * (`keptCollectionFilter`). The operations answer a refusal in words, or null.
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import {
  NO_TAB_SECTION_OPEN,
  type ProjectSheetTab,
  type ProjectSheetTabHidden,
} from '../../app/project-sheet-tab'
import { useHiddenSheets } from '../../app/use-hidden-sheets'
import { changeIsNew, type SeenEntry, sheetSeenStore } from '../../project/sheet-seen'
import {
  commitSheetCollections,
  createSheetCollection,
  deleteSheetCollection,
  newSheetCollectionId,
  renameSheetCollection,
  SHEET_COLLECTION_REFUSALS,
  SHEET_COLLECTION_STEP_LABELS,
  type SheetCollectionChoice,
  sheetCollectionChoices,
  type SheetCollectionsRegister,
  setSheetCollectionMembership,
  setSheetCollectionSheets,
} from '../../project/sheet-collections'
import { type SectionMarks, sectionMarks } from './marks'
import {
  type HiddenSheetsShow,
  isFiltered,
  keptCollectionFilter,
  nextShownSheet,
  noSheetsShownText,
  type SheetsGridFilter,
  type SheetsGridGroup,
  type SheetsGridGroupKey,
  type SheetsHiddenView,
  shownSheetCount,
  shownSheetIds,
  sheetsGridFacets,
  sheetsGridGroups,
} from './model'

/** How long a search waits for the next key before the scroll follows it, ms. */
const SEARCH_SETTLE_MS = 200

/**
 * How long a sheet must stay the page being read before its New mark clears, ms: long enough that
 * scrolling past it or stepping through with the keys does not count as opening it.
 */
export const NEW_MARK_DWELL_MS = 600

export interface SheetsSectionState {
  tab: ProjectSheetTab
  /** The filter the header shows (a search as typed, before the scroll follows it). */
  filter: SheetsGridFilter
  setFilter(next: SheetsGridFilter): void
  facets: ReturnType<typeof sheetsGridFacets>
  groups: readonly SheetsGridGroup[]
  /**
   * The sheets an export of the section writes (HS5): the filter's, the user's hidden sheets among
   * them; undefined without a filter (every sheet). Hiding never narrows an export.
   */
  exportSheetIds: readonly string[] | undefined
  shown: number
  /** What the section says when the filter leaves no sheet: "No sheets match." or a collection's words. */
  noSheetsText: string
  collapsed: ReadonlySet<SheetsGridGroupKey>
  toggleGroup(key: SheetsGridGroupKey): void
  expanded: ReadonlySet<string>
  toggleExpanded(sheetId: string): void
  /** The bulletin marks of the project document now. */
  marks: SectionMarks
  /** Whether sheet `sheetId` carries the New mark. */
  isNew(sheetId: string): boolean
  /** Sheets with the New mark, of issue `issueId` or of any (null). */
  newCount(issueId: string | null): number
  /** Mark all seen: every New sheet of issue `issueId` (null: of any issue). */
  markAllSeen(issueId: string | null): void
  /** The register's sheets with a revision, hidden ones too (none: the section's empty state). */
  registered: number
  /** The tab's hidden sheets (the user's, revealed for now, Show hidden sheets). */
  hidden: ProjectSheetTabHidden
  /**
   * Hides or unhides `sheetIds` for the user. Hiding the sheet being read while hidden sheets are
   * left out answers the page of the next shown sheet to go to; else null.
   */
  setHidden(sheetIds: readonly string[], hidden: boolean): string | null
  /** Show hidden sheets, only them (the chip's body), or neither. */
  setHiddenShow(show: HiddenSheetsShow): void
  /** The project's sheet collections with their live counts, in the saved order. */
  collections: readonly SheetCollectionChoice[]
  /** The collection on in this tab (SC13), or null: All sheets. */
  activeCollection: SheetCollectionChoice | null
  /** Turns collection `id` on (one at a time), or null: All sheets. An unknown id is All sheets. */
  pickCollection(id: string | null): void
  /** Whether to offer creating, renaming, editing and deleting (SC15). The operations check it too. */
  canEditCollections: boolean
  /**
   * A new collection of `sheetIds` (SC8, SC10), one undo step; `pick`: and turns it on. Answers the
   * refusal in words, or null. The same for the operations below.
   */
  createCollection(
    name: string,
    sheetIds: readonly string[],
    options?: { pick?: boolean },
  ): Promise<string | null>
  renameCollection(id: string, name: string): Promise<string | null>
  /** Immediate and undoable; removes only the list (SC18). If it was on, the filter leaves it. */
  deleteCollection(id: string): Promise<string | null>
  /** Collection `id` holds exactly `sheetIds` (Edit sheets…, SC11). */
  setCollectionSheets(id: string, sheetIds: readonly string[]): Promise<string | null>
  /** Adds `sheetIds` to collection `id` (`member`) or takes them out (the row menu, SC8, SC9). */
  setCollectionMembership(
    id: string,
    sheetIds: readonly string[],
    member: boolean,
  ): Promise<string | null>
}

const NO_SEEN: ReadonlyMap<string, string> = new Map()

const NO_SHEETS: never[] = []

const noSubscription = () => () => undefined

const NO_REGISTER: SheetCollectionsRegister = Object.freeze({})

export function useSheetsSection(
  tab: ProjectSheetTab | undefined,
  /** The page being read (the New mark clears on it after a dwell). */
  currentPageId?: string | null,
  /** This tile is the one being read: only then the dwell runs. */
  reading = true,
): SheetsSectionState | null {
  const project = tab?.project() ?? null
  const sheets = project?.sheets ?? NO_SHEETS
  const issues = project?.issues ?? NO_SHEETS
  const tabFilter = tab?.sectionFilter() ?? null
  // The header's filter: the tab's, or a search typed and not handed over yet.
  const [draft, setDraft] = useState<SheetsGridFilter | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current)
    },
    [],
  )
  // Another tab, another draft.
  useEffect(() => setDraft(null), [tab])
  // The tab's, drawn again on each change from any browser of the tab, the filter's too.
  const subscribeSection = useCallback(
    (listener: () => void) => tab?.subscribeSection(listener) ?? noSubscription(),
    [tab],
  )
  const { collapsed, expanded } = useSyncExternalStore(
    subscribeSection,
    () => tab?.sectionOpen() ?? NO_TAB_SECTION_OPEN,
    () => NO_TAB_SECTION_OPEN,
  )
  const filter = draft ?? tabFilter
  const hiddenTab = useHiddenSheets(tab)
  const hiddenView = useMemo(
    (): SheetsHiddenView => ({ hidden: hiddenTab.hidden, show: hiddenTab.show }),
    [hiddenTab.hidden, hiddenTab.show],
  )
  const facets = useMemo(
    () => sheetsGridFacets(sheets, issues, hiddenView),
    [sheets, issues, hiddenView],
  )
  const registered = useMemo(
    () => sheets.reduce((sum, sheet) => sum + (sheet.revisions.length ? 1 : 0), 0),
    [sheets],
  )
  const filterKey = filter ? JSON.stringify(filter) : ''
  // By its text: the tab's filter is a new object on every read.
  const groups = useMemo(
    () =>
      filterKey
        ? sheetsGridGroups(
            sheets,
            issues,
            JSON.parse(filterKey) as SheetsGridFilter,
            expanded,
            hiddenView,
          )
        : [],
    [sheets, issues, filterKey, expanded, hiddenView],
  )
  const exportSheetIds = useMemo(() => {
    if (!filterKey) return undefined
    const parsed = JSON.parse(filterKey) as SheetsGridFilter
    if (!isFiltered(parsed)) return undefined
    const view: SheetsHiddenView = { hidden: hiddenView.hidden, show: 'shown' }
    return shownSheetIds(sheetsGridGroups(sheets, issues, parsed, new Set(), view))
  }, [sheets, issues, filterKey, hiddenView.hidden])
  // The marks, once per project document (thousands of rows read them).
  const marks = useMemo(() => sectionMarks(project), [project])
  const projectId = tab?.projectId ?? null
  const seenStore = sheetSeenStore()
  const seen = useSyncExternalStore(
    seenStore.subscribe,
    () => (projectId ? seenStore.seen(projectId) : NO_SEEN),
    () => NO_SEEN,
  )
  const newEntries = useCallback(
    (issueId: string | null): SeenEntry[] => {
      const out: SeenEntry[] = []
      // A hidden sheet has no New mark (HS4): Mark all seen counts the shown ones.
      for (const [sheetId, change] of marks.changes)
        if (
          (!issueId || change.issue.id === issueId) &&
          !hiddenTab.hidden.has(sheetId) &&
          changeIsNew(change, seen.get(sheetId))
        )
          out.push({ sheetId, pageId: change.pageId })
      return out
    },
    [marks, seen, hiddenTab.hidden],
  )
  // Opening the sheet clears its New mark: the page being read for a short while, not passed.
  const openSheetId = currentPageId ? marks.sheetOfPage(currentPageId) : null
  const openIsNew =
    !!openSheetId && changeIsNew(marks.changes.get(openSheetId), seen.get(openSheetId))
  useEffect(() => {
    if (!reading || !projectId || !openSheetId || !openIsNew || !currentPageId) return
    const timer = setTimeout(
      () => seenStore.markSeen(projectId, [{ sheetId: openSheetId, pageId: currentPageId }]),
      NEW_MARK_DWELL_MS,
    )
    return () => clearTimeout(timer)
  }, [reading, projectId, openSheetId, openIsNew, currentPageId, seenStore])
  // "<issue> · changed" follows the issue as its Compares end (a sheet found reissued leaves it).
  const changedNow = filter?.changed ? marks.issue(filter.changed.issueId).changedSheetIds : null
  const changedStale =
    !!filter?.changed &&
    !!changedNow &&
    changedNow.join('\n') !== filter.changed.sheetIds.join('\n')
  useEffect(() => {
    if (!tab || !changedStale || !filter?.changed || !changedNow) return
    tab.setSectionFilter({
      ...filter,
      changed: { issueId: filter.changed.issueId, sheetIds: [...changedNow] },
    })
    setDraft(null)
  }, [tab, changedStale, filterKey])
  // The collections from the store's register: an edit or its Undo before it is saved reads here.
  const store = tab?.store() ?? null
  const subscribeStore = useCallback(
    (listener: () => void) => store?.subscribe(listener) ?? noSubscription(),
    [store],
  )
  const register = useSyncExternalStore<SheetCollectionsRegister>(
    subscribeStore,
    () => store?.registerState() ?? NO_REGISTER,
    () => NO_REGISTER,
  )
  const collections = useMemo(() => sheetCollectionChoices(register), [register])
  // An edit here or by a teammate rewrites the sheets; deleted while on, the filter leaves it. Not
  // before the store knows the collections: a filter kept over a reload waits for them.
  const collectionKept = store && filter ? keptCollectionFilter(filter, collections) : null
  const collectionStale = !!collectionKept
  useEffect(() => {
    if (!tab || !collectionKept) return
    tab.setSectionFilter(collectionKept)
    setDraft(null)
  }, [tab, collectionStale, filterKey, collections])
  if (!tab || !filter) return null
  const hand = (next: SheetsGridFilter) => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
    tab.setSectionFilter(next)
    setDraft(null)
  }
  const canEditCollections = tab.canEditCollections()
  const activeCollection =
    collections.find((collection) => collection.id === filter.collection?.id) ?? null
  /** Commits one edit of the collections, unless the person may not or the store is not open. */
  const editCollections = (
    label: string,
    edit: Parameters<typeof commitSheetCollections>[2],
  ): Promise<string | null> => {
    if (!tab.canEditCollections()) return Promise.resolve(SHEET_COLLECTION_REFUSALS.notAllowed)
    const open = tab.store()
    if (!open) return Promise.resolve(SHEET_COLLECTION_REFUSALS.noStore)
    return commitSheetCollections(open, label, edit)
  }
  return {
    tab,
    filter,
    setFilter(next) {
      const onlySearch =
        JSON.stringify({ ...next, query: '' }) === JSON.stringify({ ...filter, query: '' })
      if (!onlySearch) return hand(next)
      setDraft(next)
      if (timer.current) clearTimeout(timer.current)
      timer.current = setTimeout(() => hand(next), SEARCH_SETTLE_MS)
    },
    facets,
    groups,
    exportSheetIds,
    shown: shownSheetCount(groups),
    noSheetsText: groups.length
      ? ''
      : noSheetsShownText(sheets, issues, filter, activeCollection?.name, hiddenView),
    collapsed,
    toggleGroup: (key) => tab.toggleSectionGroup(key),
    expanded,
    toggleExpanded: (sheetId) => tab.toggleSectionRevisions(sheetId),
    marks,
    isNew: (sheetId) =>
      !hiddenTab.hidden.has(sheetId) && changeIsNew(marks.changes.get(sheetId), seen.get(sheetId)),
    newCount: (issueId) => newEntries(issueId).length,
    markAllSeen(issueId) {
      const entries = newEntries(issueId)
      if (entries.length) seenStore.markSeen(tab.projectId, entries)
    },
    registered,
    hidden: hiddenTab,
    setHidden(sheetIds, hide) {
      // The sheet being read, and the section's order (the scroll's) to move on in.
      const cards = groups.flatMap((group) => group.cards.filter((card) => card.current))
      const reading = currentPageId
        ? cards.find((card) => card.pageId === currentPageId)?.sheetId
        : undefined
      const moving =
        hide && hiddenTab.show === 'off' && !!reading && sheetIds.includes(reading)
          ? nextShownSheet(
              cards.map((card) => card.sheetId),
              reading,
              new Set([...hiddenTab.hidden, ...sheetIds]),
            )
          : null
      tab.setSheetsHidden(sheetIds, hide)
      return moving ? (cards.find((card) => card.sheetId === moving)?.pageId ?? null) : null
    },
    setHiddenShow: (show) => tab.setHiddenShow(show),
    collections,
    activeCollection,
    pickCollection(id) {
      const picked = id ? collections.find((collection) => collection.id === id) : undefined
      const { collection: _off, ...rest } = filter
      hand(
        picked ? { ...rest, collection: { id: picked.id, sheetIds: [...picked.sheetIds] } } : rest,
      )
    },
    canEditCollections,
    async createCollection(name, sheetIds, options) {
      const id = newSheetCollectionId()
      const refusal = await editCollections(SHEET_COLLECTION_STEP_LABELS.create, (list) =>
        createSheetCollection(list, name, sheetIds, id),
      )
      if (!refusal && options?.pick)
        hand({ ...tab.sectionFilter(), collection: { id, sheetIds: [...new Set(sheetIds)] } })
      return refusal
    },
    renameCollection: (id, name) =>
      editCollections(SHEET_COLLECTION_STEP_LABELS.rename, (list) =>
        renameSheetCollection(list, id, name),
      ),
    deleteCollection: (id) =>
      editCollections(SHEET_COLLECTION_STEP_LABELS.delete, (list) =>
        deleteSheetCollection(list, id),
      ),
    setCollectionSheets: (id, sheetIds) =>
      editCollections(SHEET_COLLECTION_STEP_LABELS.edit, (list) =>
        setSheetCollectionSheets(list, id, sheetIds),
      ),
    setCollectionMembership: (id, sheetIds, member) =>
      editCollections(SHEET_COLLECTION_STEP_LABELS.edit, (list) =>
        setSheetCollectionMembership(list, id, sheetIds, member),
      ),
  }
}
