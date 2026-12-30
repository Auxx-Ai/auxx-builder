/**
 * The pages browser: everything the Pages or Sheets section does for one presentation, without its
 * section chrome, so the sidebar's section and a tile's sheet bar are the same code. The rows and
 * groups (`useSheetsSection` on a project's sheets tab), the selection, `pageDrag` and `sheetDrag`,
 * rename, the keys, file drops, each row (`renderPage`) and group header (`renderSheetGroup`), the
 * drag ghost, the row menus (`pageMenuItems`, `sheetTabItems`, `sheetHiddenItems`), the section's ⋯
 * menu (`sectionMenu`), Add PDFs… and the empty states.
 *
 * The input names one presentation (`PdfPagesSource`, from `src/pdf/app/pages-browser-source.ts`),
 * so this runs once per tile, active or not, and the caller chooses the search and the view. What
 * two browsers of a presentation must agree on is outside: the selection, the rename and the
 * takeoff filter in `PagesBrowserStore`, the folds and the filter on `ProjectSheetTab`.
 */
import { dropOnBoard } from '../../board/board-drop'
import { isHTMLElement } from '../../../app-windows/dom-guards'
import { useTileWindow } from '../../../app-windows/tile-window-context'
import {
  AppWindow,
  ClipboardPaste,
  Columns2,
  Copy,
  CopyPlus,
  Eye,
  FileInput,
  FilePlus,
  FileUp,
  GitCompare,
  History,
  Images,
  RotateCcw,
  RotateCw,
  Ruler,
  Scaling,
  ScanSearch,
  Scissors,
  Trash2,
  X,
} from 'lucide-react'
import { openProjectSheets } from '../../../shell/project-sheets-route'
import {
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
} from 'react'
import {
  DropdownMenuCheckboxItem,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
} from '../../../ui/components/dropdown-menu'
import { DragGhost } from '../../../ui/components/drag-ghost'
import { InsertionLine } from '../../../ui/components/insertion-line'
import { ItemViewMenuGroups } from '../../../ui/components/item-view-menu'
import {
  type ItemViewGroup,
  type ItemViewHandle,
  type ItemViewProps,
  type ItemViewRenderContext,
  ItemView,
} from '../../../ui/components/item-view'
import {
  ITEM_TILE,
  type ItemBarFlow,
  type ItemViewChoice,
  itemBarBoxHeight,
} from '../../../ui/components/item-view-model'
import { toast } from '../../../ui/components/sonner'
import { type ListDrag, useListDrag } from '../../../ui/hooks/use-list-drag'
import { useExpandScope } from '../../../ui/lib/expand/scope'
import { cn } from '../../../ui/lib/utils'
import { ProjectExportMenuItems } from '../../../ui/project-home/project-mode-actions'
import {
  intakePdfsOf,
  pickPdfFiles,
  projectSheetsIntake,
  runProjectIntake,
} from '../../../ui/project-intake/intake-ui'
import { RowMenuItem, RowMenuSeparator } from '../../../ui/row-menu'
import { plainClick, useHeldRowSelection } from '../../../ui/row-selection'
import type { RowSelection } from '../../../ui/row-selection-model'
import type { PdfPageOperations, PdfPagesSource } from '../../app/ports'
import { revisionHistory, SheetHistoryMenuItems } from '../../app/sheet-history'
import { insertionIndex } from '../../commands/pages'
import { type FileDropPoint, useFileDropTarget } from '../../../shell/ui/file-drop/targets'
import { renamePageMutation } from '../../commands/rename'
import {
  ROTATE_CLOCKWISE,
  ROTATE_COUNTERCLOCKWISE,
  rotatePagesMutation,
  type PdfPageTurn,
} from '../../commands/page-rotation'
import { measurementDrawer } from '../../markups/render/measurements'
import type { PdfPage } from '../../model/document'
import { pageVersionList } from '../../model/page-versions'
import { pageScaleOf } from '../../measure/regions'
import { Button } from '../../../ui/components/button'
import { countText } from '../count'
import {
  EMPTY_ROW_SELECTION,
  keptItems,
  type PageRow,
  pageMove,
  pageRows,
  steppedMove,
} from '../panel-model'
import { PageGhostCard } from '../page-drag-ghost'
import { usePageFormDraws, usePageMarkups } from '../page-thumbnail'
import { usePdfAuthor } from '../../settings/use-pdf-author'
import { useHeaderFooterMarkups } from '../../view/use-header-footers'
import { pageScaleChip, pageScaleTag } from '../page-scale-tag'
import {
  noTakeoffTitle,
  PAGES_WITHOUT_TAKEOFF_LABEL,
  pageLimitTitle,
  pageRowsInLimit,
  pageRowsWithoutTakeoff,
  pagesWithoutTakeoff,
} from '../pages-without-takeoff'
import {
  DISCIPLINE_CODES,
  EMPTY_SHEETS_GRID_FILTER,
  groupLabel,
  type SheetCard,
  sheetsExpandNodes,
  type SheetsGridGroupKey,
} from '../sheets-section/model'
import { pageOperationsShown } from '../sheets-section/page-operations'
import { SheetsSectionHeader } from '../sheets-section/sheets-header'
import {
  SheetGroupHeader,
  type SheetGroupLabel,
  SheetCollectionsMenuItem,
  SheetHiddenMenuItems,
} from '../sheets-section/sheet-rows'
import { toastCollectionRefusal, useCollectionFlows } from '../sheets-section/collection-flows'
import { collectionTargets } from '../sheets-section/collection-flows-model'
import { type SheetsSectionState, useSheetsSection } from '../sheets-section/use-sheets-section'
import type { PagesBrowserPlace } from './pages-browser-store'
import {
  EarlierRevisionItem,
  type PageItem,
  type PageItemActions,
  PageItemMenus,
  PageListItem,
  THUMBNAIL_BOX,
  type ThumbnailSize,
  thumbnailSource,
} from './page-items'

const getPageId = (row: PageRow) => row.pageId

/**
 * Whether a page has an earlier version or revision (Compare with previous version): the store's
 * `revisionsOf` (a register sheet's revisions too), else the document's own versions.
 */
export const hasEarlierVersion = (
  ops: Pick<PdfPageOperations, 'revisionsOf'>,
  document: Parameters<typeof pageVersionList>[0],
  pageId: string,
): boolean =>
  ops.revisionsOf
    ? ops.revisionsOf(pageId).some((revision) => !revision.current)
    : pageVersionList(document, pageId).length > 0

/** The dragged pages whose cards the ghost stacks: the grabbed one on top, then the others. */
const ghostPageIds = (drag: ListDrag): string[] => [
  drag.grabId,
  ...drag.movingIds.filter((id) => id !== drag.grabId).slice(0, 3),
]

/**
 * The Pages list renders only its rows in view from this many pages on; row heights before one is
 * measured, CSS px, by thumbnail size.
 */
const PAGE_LIST_VIRTUALIZE = Object.freeze({
  minRows: 100,
  overscanRows: 10,
  rowHeightPx: Object.freeze({ none: 28, tiny: 40, small: 56, medium: 72, large: 104 }),
})

/** A row's picture while its page is absent (for a moment, as the document changes). */
const NO_THUMBNAIL_SOURCE = Object.freeze({ reader: null, sourceIndex: 0, fileKey: null })

/** An empty state in a bar: one line, as tall as the bar's lowest. */
const BAR_EMPTY_STATE =
  'flex h-full items-center gap-2 p-2 text-xs whitespace-nowrap text-muted-foreground'

/** What the browser needs beyond its presentation, chosen by the place that shows it. */
export interface PagesBrowserChoice {
  /** The search over the list: the panel's field, or a bar's own. */
  query: string
  /** The list's view and size: the section's own choice, or a bar's. */
  view: ItemViewChoice
  onViewChange(view: ItemViewChoice): void
  /** A `revealPage` request is taken: what shows the list first (the section opens). */
  onReveal?(): void
  /** The list stands in a sheet bar, in this flow; absent: the section's. */
  barFlow?: ItemBarFlow
  /**
   * The list is on view; off (a hidden section beside a bar), its selection is not what the user
   * sees selected. Default on.
   */
  listed?: boolean
}

export type PagesBrowserInput = PdfPagesSource & PagesBrowserChoice

/** The `ItemView` props a place may set or add over the list's own (a bar's dividers). */
export type PagesBrowserListOptions = Omit<
  Partial<ItemViewProps<PageItem>>,
  | 'items'
  | 'groups'
  | 'getId'
  | 'mode'
  | 'size'
  | 'renderItem'
  | 'handleRef'
  | 'listVirtualize'
  | 'barFlow'
  | 'keepRendered'
>

export interface PagesBrowser {
  /** The Sheets section's state on a project's sheets tab; null on a PDF's Pages. */
  sheetsSection: SheetsSectionState | null
  /** The rows a selection, Select all and the keys act on: a sheet's current revision, or pages. */
  pages: readonly PageItem[]
  /** The Sheets section's rows by discipline; null on a PDF's Pages. */
  sheetGroups: readonly ItemViewGroup<PageItem>[] | null
  /** The list's row selection (the presentation's, `PagesBrowserStore`). */
  selection: ReturnType<typeof useHeldRowSelection<(next: RowSelection) => void>>
  /** The search holds text. */
  searching: boolean
  /** A search or the filter lists some pages only: no places to move pages to. */
  filtered: boolean
  /** Rearranges a PDF's pages. Its `listRef` also takes dropped images. */
  pageDrag: ReturnType<typeof useListDrag>
  /** Drags a project's sheets onto a board. */
  sheetDrag: ReturnType<typeof useListDrag>
  /** What takes PDFs dropped on a project's sheets (the section's element, or the bar's). */
  dropRef: RefObject<HTMLDivElement | null>
  /** The list's `reveal` and `focus`. */
  viewRef: RefObject<ItemViewHandle | null>
  /** The list's keys: copy, paste, duplicate, delete, Select all, Alt-arrows to move. */
  pageKeys(event: ReactKeyboardEvent): void
  /** An item of the list, for `ItemView`'s `renderItem`. */
  renderPage(row: PageItem, context: ItemViewRenderContext): ReactNode
  /** A discipline's header in the Sheets section: its name and count, a click folds it. */
  renderSheetGroup(id: string, isOpen: boolean): ReactNode
  /** What a discipline is called, for its header and a bar's divider. */
  sheetGroupLabel(id: string): SheetGroupLabel
  /** The filter's header, for the section's top and a bar's Filter popover; null on a PDF's Pages. */
  sheetsHeader: ReactNode
  /** A plain PDF's page limit (`PageLimit`) as a chip, × clears it; null without one. */
  pageLimitChip: ReactNode
  /** A label is in edit in this list: it must stay where it is. */
  renaming: boolean
  /** The list, with its drag frame, insertion line and ghost; or the empty state in its place. */
  renderList(options?: PagesBrowserListOptions): ReactNode
  /** The page operations of a page's menu (on the selection when its page is selected). */
  pageMenuItems(row: PageRow): ReactNode
  /** A sheet row's Open in new tab and Open in new tile (STB4). */
  sheetTabItems(row: PageRow): ReactNode
  /** A sheet row's Hide / Unhide (on the selection when the row is selected, with counts). */
  sheetHiddenItems(row: PageRow): ReactNode
  /** The section's ⋯ menu, its view choice last. */
  sectionMenu: ReactNode
  /** Add PDFs…: picked PDFs go to intake. */
  addSheetPdfs(): void
  /** Insert blank page, where Insert puts new pages; null: pages cannot be edited here. */
  insertBlankPage: (() => void) | null
  goToPage: PdfPagesSource['goToPage']
}

export function usePagesBrowser(input: PagesBrowserInput): PagesBrowser {
  const { document, presentation, query, goToPage, runCommand, view, browserState } = input
  const { barFlow, listed = true } = input
  const place: PagesBrowserPlace = barFlow ? 'bar' : 'section'
  const tile = useTileWindow()
  const presentationId = presentation.id
  // One state per presentation, shared with its other browser (SHB8).
  const subscribeState = useCallback(
    (listener: () => void) => browserState.subscribe(presentationId, listener),
    [browserState, presentationId],
  )
  const readState = () => browserState.state(presentationId)
  const { selection, renamingPageId, renamingIn, onlyWithoutTakeoff } = useSyncExternalStore(
    subscribeState,
    readState,
    readState,
  )
  const readPageLimit = () => browserState.pageLimit(presentationId)
  const pageLimit = useSyncExternalStore(subscribeState, readPageLimit, readPageLimit)
  /** The rename opens here, in the list that was asked, never in both (see the store). */
  const setRenamingPageId = (pageId: string | null) =>
    browserState.update(presentationId, {
      renamingPageId: pageId,
      renamingIn: pageId === null ? null : place,
    })
  // A list leaving takes its open field along: the other must not stay without a drag for it.
  useEffect(
    () => () => {
      if (browserState.state(presentationId).renamingIn !== place) return
      browserState.update(presentationId, { renamingPageId: null, renamingIn: null })
    },
    [browserState, presentationId, place],
  )
  // The Pages view (item views plan, V4): Compact list (no pictures), List or Icons.
  const thumbnails = view.mode !== 'compact'
  const thumbnailSize: ThumbnailSize = view.size
  const pageViewRef = useRef<ItemViewHandle>(null)
  // A project's sheets tab: Pages is the Sheets section (SR15), sheet files take no page edits.
  const projectTab = input.projectSheets
  const sheetsSection = useSheetsSection(projectTab, presentation.pageId, input.reading)
  const collectionFlows = useCollectionFlows(sheetsSection)
  const shownOps = pageOperationsShown(input.capabilities)
  // The page menu's Show in Pages and Rename (the canvas context menu): the list is shown and the
  // page's row is selected and shown, for Rename with its label in edit.
  const revealRequest = input.revealPage
  useEffect(() => {
    if (!revealRequest) return
    const { pageId, rename } = revealRequest
    input.onReveal?.()
    pageSelection.set({ ids: [pageId], anchor: pageId })
    if (rename && runCommand && shownOps.rename) setRenamingPageId(pageId)
    revealRequest.done()
    // A bar: the item out of its folded group, in the middle of the list.
    if (barFlow) {
      const folded = sheetGroups?.find(
        (group) => !group.open && group.items.some((row) => row.pageId === pageId),
      )
      if (folded) sheetsSection?.toggleGroup(folded.id as SheetsGridGroupKey)
    }
    // Once the opened section has laid out its rows.
    const win = tile.window
    win.requestAnimationFrame(() =>
      win.requestAnimationFrame(() =>
        barFlow ? pageViewRef.current?.center(pageId) : pageViewRef.current?.reveal(pageId),
      ),
    )
  }, [revealRequest?.pageId, revealRequest?.rename])
  const renamePage = (id: string, label: string) =>
    runCommand ? runCommand(renamePageMutation(id, label)) : 'Pages cannot be renamed here.'
  /** Rotate clockwise or counterclockwise: the pages' `/Rotate`. */
  const rotatePages = (ids: readonly string[], by: PdfPageTurn) => {
    const refusal = runCommand?.(rotatePagesMutation(ids, by))
    if (refusal) toast.error(refusal)
  }
  const searching = query.trim().length > 0
  // Pages without takeoff: marks, and the menu's filter.
  const activeConditionId = input.activeConditionId ?? null
  const noTakeoff = useMemo(
    () =>
      pagesWithoutTakeoff(
        document.pages.map((page) => page.id),
        document.records.markups,
        activeConditionId,
      ),
    [document.pages, document.records.markups, activeConditionId],
  )
  const noTakeoffText = noTakeoff
    ? noTakeoffTitle(
        activeConditionId
          ? (document.records.measurementTypes.find((type) => type.id === activeConditionId)
              ?.name ?? null)
          : null,
      )
    : undefined
  const withoutTakeoffFilter = onlyWithoutTakeoff && !!noTakeoff
  /** A search, the filter or a limit lists some pages only: no places to move pages to. */
  const filtered = searching || withoutTakeoffFilter || !!pageLimit

  // A Sheets tab's view is made anew as sheet files open, its pages mostly the same: what a row and
  // its thumbnail are given holds across that.
  const keptPages = useRef<readonly PdfPage[]>([])
  const viewPages = useMemo(() => {
    keptPages.current = keptItems(keptPages.current, document.pages, (page) => page.id)
    return keptPages.current
  }, [document.pages])
  const documentPages = useMemo(
    () =>
      pageRowsInLimit(
        pageRowsWithoutTakeoff(pageRows(viewPages, query), noTakeoff, onlyWithoutTakeoff),
        pageLimit,
      ),
    [viewPages, query, noTakeoff, onlyWithoutTakeoff, pageLimit],
  )
  const pagesById = useMemo(() => new Map(viewPages.map((page) => [page.id, page])), [viewPages])
  // The Sheets section's rows: its groups of sheets, each sheet's page in the tab's scroll.
  const pageIndex = useMemo(
    () => new Map(viewPages.map((page, index) => [page.id, index])),
    [viewPages],
  )
  const sectionGroups = sheetsSection?.groups ?? null
  const sectionCollapsed = sheetsSection?.collapsed ?? null
  const keptRows = useRef<readonly PageItem[]>([])
  const sheetGroups = useMemo((): ItemViewGroup<PageItem>[] | null => {
    if (!sectionGroups) return null
    const last = keptRows.current
    const groups = sectionGroups.map((group) => ({
      id: group.key,
      open: !sectionCollapsed?.has(group.key),
      items: keptItems(
        last,
        group.cards.map((card) => ({
          pageId: card.pageId,
          sourceIndex: pagesById.get(card.pageId)?.sourceIndex ?? 0,
          label: card.number,
          number: (pageIndex.get(card.pageId) ?? -1) + 1,
          sheet: card,
        })),
        getPageId,
      ),
    }))
    keptRows.current = groups.flatMap((group) => group.items)
    return groups
  }, [sectionGroups, sectionCollapsed, pagesById, pageIndex])
  /** The rows a selection, Select all and the keys act on: a sheet's current revision, or pages. */
  const pages: readonly PageItem[] = useMemo(
    () =>
      sheetGroups
        ? sheetGroups.flatMap((group) => group.items.filter((row) => row.sheet?.current))
        : documentPages,
    [sheetGroups, documentPages],
  )
  // Thumbnails paint each page's markups, measurements with their live values.
  const pageMarkups = usePageMarkups(document)
  const pageForms = usePageFormDraws(document)
  const headerFooters = useHeaderFooterMarkups(document, { author: usePdfAuthor().name ?? '' })
  const drawMarkup = measurementDrawer(document)

  const pageSelection = useHeldRowSelection(
    pages.map((row) => row.pageId),
    selection,
    (next: RowSelection) => browserState.update(presentationId, { selection: next }),
  )
  const pageOps = input.pages
  /** The operations that edit the page list: none on a project's sheets (`pageOperationsShown`). */
  const editOps = shownOps.edit ? pageOps : undefined
  const scaleOps = input.scales
  const selectedPageIds = pageSelection.selection.ids
  // The page picker's Selected pages: the app reads it from the store when it acts.
  const selectionKey = selectedPageIds.join('\n')
  useEffect(() => {
    const reported = selectionKey ? selectionKey.split('\n') : []
    browserState.reportSelectedPages(presentationId, place, listed ? reported : null)
  }, [browserState, presentationId, place, listed, selectionKey])
  useEffect(
    () => () => browserState.reportSelectedPages(presentationId, place, null),
    [browserState, presentationId, place],
  )
  /** A row menu acts on the selection when its row is selected, else on its own page. */
  const pagesFor = (pageId: string) => (pageSelection.ids.has(pageId) ? selectedPageIds : [pageId])
  const insertAt = (afterPageId?: string) =>
    insertionIndex(
      document.pages,
      afterPageId ? [afterPageId] : selectedPageIds,
      presentation.pageId,
    )
  /**
   * Images dropped on the Pages section become pages: before or after the row they are dropped on
   * (its upper or lower half), else where Insert puts new pages.
   */
  const dropImages = (dropped: File[], point: FileDropPoint) => {
    if (!editOps || !dropped.length) return
    const row = point.target?.closest?.<HTMLElement>('[data-list-drag-row]')
    const at = row ? document.pages.findIndex((page) => page.id === row.dataset.listDragRow) : -1
    const rect = row?.getBoundingClientRect()
    // A tile (Icons), or any item of a bar: before or after it by the side it is dropped on.
    const after =
      rect && (barFlow || row?.querySelector('[data-item-tile]'))
        ? point.clientX > rect.left + rect.width / 2
        : !!rect && point.clientY > rect.top + rect.height / 2
    const index = at >= 0 && rect && !filtered ? at + (after ? 1 : 0) : insertAt()
    void editOps.insertFromImages(index, dropped).then(showAdded)
  }

  /** Selects pages just added and goes to the first, once the page view has them. */
  const showAdded = (ids: string[] | null) => {
    if (!ids?.length) return
    pageSelection.set({ ids, anchor: ids[0] })
    tile.window.requestAnimationFrame(() => goToPage(ids[0]))
  }
  // Dragging rows to rearrange the pages: the selection when the pressed row is in it, else that
  // row. Not in a filtered list, whose rows are not the document's places.
  const pageOrder = useMemo(() => pages.map((row) => row.pageId), [pages])
  // A bar's list scrolls inside `ItemView` (sideways on one line), not around `listRef`.
  const barScroller = barFlow
    ? ({
        scroller: () => pageViewRef.current?.scroller() ?? null,
        scrollAxis: barFlow === 'row' ? 'x' : 'y',
      } as const)
    : {}
  const pageDrag = useListDrag({
    ...barScroller,
    ids: pageOrder,
    selectedIds: selectedPageIds,
    disabled: !editOps || !shownOps.reorder || filtered || renamingPageId !== null,
    // A grid drag (vertical line, two directions) while Icons shows tiles side by side.
    layout: 'auto',
    canDrop: (movingIds, target) =>
      target.kind === 'slot' && pageMove(pageOrder, movingIds, target.slot) !== null,
    onStart: (_movingIds, grabId) => {
      if (!pageSelection.ids.has(grabId)) pageSelection.set({ ids: [grabId], anchor: grabId })
    },
    onDrop: (movingIds, target) => {
      const move = target.kind === 'slot' ? pageMove(pageOrder, movingIds, target.slot) : null
      if (move) editOps?.move(movingIds, move.beforeId)
    },
    // Pages dropped on a detail board become clips of the whole page, title block left out (DB3).
    onDropOutside: (movingIds, at, doc) =>
      dropOnBoard(
        movingIds.map((pageId) => ({ documentId: document.documentId, pageId })),
        at,
        doc,
      ),
  })
  // A sheet row dragged onto a detail board (DB3) is a clip of its sheet, carrying the register
  // sheet (`sheetId`: the clip follows the sheet's revisions), as the Drawing index's rows. Only to
  // a board: a project's sheets are never reordered here (SH6, `pageOperationsShown`).
  const sheetCards = useMemo(
    () => new Map(pages.flatMap((row) => (row.sheet ? [[row.pageId, row.sheet] as const] : []))),
    [pages],
  )
  const sheetDrag = useListDrag({
    ...barScroller,
    ids: pageOrder,
    selectedIds: selectedPageIds,
    disabled: !sheetsSection,
    layout: 'auto',
    canDrop: () => false,
    onStart: (_movingIds, grabId) => {
      if (!pageSelection.ids.has(grabId)) pageSelection.set({ ids: [grabId], anchor: grabId })
    },
    onDrop: () => undefined,
    onDropOutside: (movingIds, at, doc) =>
      dropOnBoard(
        movingIds.flatMap((pageId) => {
          const card = sheetCards.get(pageId)
          if (!card) return []
          const name = [card.number, card.title].filter(Boolean).join(' ')
          return [
            {
              sheetId: card.sheetId,
              documentId: card.documentId,
              pageId: card.pageId,
              ...(name ? { name } : {}),
            },
          ]
        }),
        at,
        doc,
      ),
  })
  // The window's drop layer hands dropped images over.
  useFileDropTarget(
    pageDrag.listRef,
    editOps &&
      shownOps.imageDrop && {
        accepts: ['image'],
        label: 'Insert as pages here',
        onDrop: dropImages,
      },
  )
  const draggedPageIds = useMemo(() => {
    const drag = pageDrag.drag ?? sheetDrag.drag
    return new Set(drag?.phase === 'dragging' ? drag.movingIds : [])
  }, [pageDrag.drag, sheetDrag.drag])
  /** After a move by key: the first moved row keeps the focus (its element moved) and is shown. */
  const keepPageFocus = (ids: readonly string[]) => {
    const moved = new Set(ids)
    const first = pageOrder.find((id) => moved.has(id))
    if (first) tile.window.requestAnimationFrame(() => pageViewRef.current?.focus(first))
  }
  const pageKeys = (event: ReactKeyboardEvent) => {
    if ((event.target as Element).closest?.('input, textarea')) return
    const modifier = event.metaKey || event.ctrlKey
    const key = event.key.toLowerCase()
    const some = selectedPageIds.length > 0
    // A project's sheets: only Select all (the rows take no page edits).
    if (!editOps) {
      if (!input.pages || !modifier || event.altKey || key !== 'a') return
      pageSelection.set({ ids: pages.map((row) => row.pageId), anchor: null })
      event.preventDefault()
      event.stopPropagation()
      return
    }
    const pageOps = editOps
    if (modifier && !event.altKey && key === 'c' && some) pageOps.copy(selectedPageIds)
    else if (modifier && !event.altKey && key === 'x' && some) pageOps.cut(selectedPageIds)
    else if (modifier && !event.altKey && key === 'v')
      void pageOps.paste(insertAt()).then(showAdded)
    else if (modifier && !event.altKey && key === 'd' && some)
      void pageOps.duplicate(selectedPageIds).then(showAdded)
    else if (modifier && !event.altKey && key === 'a')
      pageSelection.set({ ids: pages.map((row) => row.pageId), anchor: null })
    else if (!modifier && (key === 'delete' || key === 'backspace') && some)
      pageOps.delete(selectedPageIds)
    else if (
      !modifier &&
      event.altKey &&
      (key === 'arrowup' ||
        key === 'arrowdown' ||
        // Alt ←/→ move pages within a line of tiles (item views plan, "Keyboard"), or of a bar's
        // items in any view: unhandled, they would run Back.
        ((view.mode === 'icons' || barFlow) && (key === 'arrowleft' || key === 'arrowright'))) &&
      some
    ) {
      // A filtered list has no clear places to step through.
      if (filtered)
        toast.error(
          searching ? 'Clear the search to move pages.' : 'Show every page to move pages.',
        )
      else {
        const move = steppedMove(
          document.pages.map((page) => page.id),
          selectedPageIds,
          key === 'arrowup' || key === 'arrowleft' ? -1 : 1,
        )
        if (move && pageOps.move(selectedPageIds, move.beforeId)) keepPageFocus(selectedPageIds)
      }
    } else return
    // Handled here: the app's keys (markup copy, paste and delete) leave a handled key alone.
    event.preventDefault()
    event.stopPropagation()
  }

  /** The page operations of a page's menu (on the selection when its page is selected). */
  const pageMenuItems = (row: PageRow): ReactNode =>
    (pageOps || scaleOps) && (
      <>
        {scaleOps && (
          <>
            <RowMenuSeparator />
            <RowMenuItem onSelect={() => scaleOps.setScale(pagesFor(row.pageId))}>
              <Ruler />
              Set scale…
            </RowMenuItem>
            <RowMenuItem onSelect={() => scaleOps.copyScaleFrom(pagesFor(row.pageId))}>
              <Scaling />
              Copy scale from…
            </RowMenuItem>
            {scaleOps.copyTakeoff && (
              <RowMenuItem
                onSelect={() => scaleOps.copyTakeoff?.(row.pageId, pagesFor(row.pageId))}
              >
                <CopyPlus />
                Copy takeoff to…
              </RowMenuItem>
            )}
            <RowMenuItem
              disabled={!pagesFor(row.pageId).some((id) => pageScaleOf(document, id))}
              onSelect={() => scaleOps.removeScale(pagesFor(row.pageId))}
            >
              <Trash2 />
              Remove scale
            </RowMenuItem>
            <RowMenuItem onSelect={() => scaleOps.detectScales(pagesFor(row.pageId))}>
              <ScanSearch />
              Detect scales…
            </RowMenuItem>
          </>
        )}
        {pageOps && (
          <>
            {pageOps.openVersion && input.capabilities?.sheets && (
              // A register sheet's revisions, from the store's `revisionsOf`: an earlier one opens
              // read-only.
              <SheetHistoryMenuItems
                entries={revisionHistory(pageOps.revisionsOf?.(row.pageId) ?? [])}
                onOpen={(pageId) => pageOps.openVersion?.(pageId)}
              />
            )}
            {pageOps.openVersion &&
              !input.capabilities?.sheets &&
              pageVersionList(document, row.pageId).map((version) => (
                // Versions (slip sheets): earlier versions open read-only.
                <RowMenuItem
                  key={version.page.id}
                  onSelect={() => pageOps.openVersion?.(version.page.id)}
                >
                  <History />
                  {`Open ${version.name}`}
                </RowMenuItem>
              ))}
            {pageOps.comparePreviousVersion && hasEarlierVersion(pageOps, document, row.pageId) && (
              // Compare with previous version: the latest earlier version.
              <RowMenuItem onSelect={() => pageOps.comparePreviousVersion?.(row.pageId)}>
                <GitCompare />
                Compare with previous version
              </RowMenuItem>
            )}
            {editOps && (
              <>
                <RowMenuSeparator />
                {runCommand && shownOps.rotate && (
                  <>
                    <RowMenuItem
                      onSelect={() => rotatePages(pagesFor(row.pageId), ROTATE_CLOCKWISE)}
                    >
                      <RotateCw />
                      Rotate clockwise
                    </RowMenuItem>
                    <RowMenuItem
                      onSelect={() => rotatePages(pagesFor(row.pageId), ROTATE_COUNTERCLOCKWISE)}
                    >
                      <RotateCcw />
                      Rotate counterclockwise
                    </RowMenuItem>
                    <RowMenuSeparator />
                  </>
                )}
                <RowMenuItem
                  onSelect={() => void editOps.insertBlank(insertAt(row.pageId)).then(showAdded)}
                >
                  <FilePlus />
                  Insert blank page after
                </RowMenuItem>
                <RowMenuItem
                  onSelect={() => void editOps.paste(insertAt(row.pageId)).then(showAdded)}
                >
                  <ClipboardPaste />
                  Paste pages after
                </RowMenuItem>
                <RowMenuItem onSelect={() => editOps.copy(pagesFor(row.pageId))}>
                  <Copy />
                  Copy
                </RowMenuItem>
                <RowMenuItem onSelect={() => editOps.cut(pagesFor(row.pageId))}>
                  <Scissors />
                  Cut
                </RowMenuItem>
                <RowMenuItem
                  onSelect={() => void editOps.duplicate(pagesFor(row.pageId)).then(showAdded)}
                >
                  <CopyPlus />
                  Duplicate
                </RowMenuItem>
                <RowMenuItem
                  variant="destructive"
                  onSelect={() => void editOps.delete(pagesFor(row.pageId))}
                >
                  <Trash2 />
                  Delete
                </RowMenuItem>
              </>
            )}
          </>
        )}
      </>
    )

  /**
   * Hides or unhides sheets for the user; hiding the sheet being read moves on to the next shown
   * sheet.
   */
  const setSheetsHidden = (sheetIds: readonly string[], hidden: boolean) => {
    const next = sheetsSection?.setHidden(sheetIds, hidden)
    if (next) tile.window.requestAnimationFrame(() => goToPage(next))
  }
  /**
   * A sheet shown in a new Sheets tab of the project: a copy of this tab scrolled to it, beside
   * this tab (`tab`) or in a new tile (`tile`).
   */
  const openSheetInNewTab = (sheetId: string, newTab: 'tab' | 'tile') => {
    if (projectTab) openProjectSheets({ projectId: projectTab.projectId, sheetId, newTab })
  }
  /** A sheet row's Open in new tab and Open in new tile (STB4). */
  const sheetTabItems = (row: PageRow): ReactNode => {
    const card = sheetCards.get(row.pageId)
    if (!projectTab || !card) return null
    return (
      <>
        <RowMenuItem
          data-testid="sheet-open-new-tab"
          onSelect={() => openSheetInNewTab(card.sheetId, 'tab')}
        >
          <AppWindow />
          Open in new tab
        </RowMenuItem>
        <RowMenuItem
          data-testid="sheet-open-new-tile"
          onSelect={() => openSheetInNewTab(card.sheetId, 'tile')}
        >
          <Columns2 />
          Open in new tile
        </RowMenuItem>
      </>
    )
  }
  /**
   * A sheet row's Collections ▸ and Hide / Unhide (on the selection when the row is selected, with
   * counts; a revision's card names its sheet).
   */
  const sheetHiddenItems = (row: PageRow): ReactNode => {
    if (!sheetsSection) return null
    const cards = pagesFor(row.pageId).flatMap((pageId) => {
      const card = sheetCards.get(pageId)
      return card ? [card] : []
    })
    return (
      <SheetHiddenMenuItems
        hide={cards.filter((card) => !card.hidden).map((card) => card.sheetId)}
        unhide={cards.filter((card) => card.hidden).map((card) => card.sheetId)}
        onHidden={setSheetsHidden}
        before={
          sheetsSection.canEditCollections &&
          cards.length > 0 && (
            <SheetCollectionsMenuItem
              targets={collectionTargets(cards.map((card) => card.sheetId))}
              collections={sheetsSection.collections}
              onNew={collectionFlows.newCollection}
              onMembership={(id, targets, member) =>
                void toastCollectionRefusal(
                  sheetsSection.setCollectionMembership(id, targets, member),
                )
              }
            />
          )
        }
      />
    )
  }

  /**
   * An earlier revision's row (the Sheets section): that revision opened read-only (the Versions
   * view over the sheet's revision stack); without the Versions view, to the sheet (`applyRequest`:
   * that revision where the scroll holds it, else the current one).
   */
  const openRevision = (card: SheetCard) => {
    if (!projectTab) return
    if (pageOps?.openVersion) {
      pageOps.openVersion(card.pageId)
      return
    }
    void projectTab
      .applyRequest({
        projectId: projectTab.projectId,
        sheetId: card.sheetId,
        revisionPageId: card.pageId,
      })
      .then((pageId) => {
        if (pageId) tile.window.requestAnimationFrame(() => goToPage(pageId))
      })
  }

  // PDFs dropped on the Sheets section, or picked with Add PDFs…, go to intake (as the grid's did).
  const sheetsDropRef = useRef<HTMLDivElement>(null)
  const takeInSheets = (files: readonly File[]) => {
    if (!projectTab || !files.length) return
    const load = projectSheetsIntake()
    if (!load) {
      toast.error('PDFs cannot be added as sheets here.')
      return
    }
    void runProjectIntake(projectTab.projectId, intakePdfsOf(files), load).catch(
      (error: unknown) => {
        toast.error(error instanceof Error ? error.message : 'The PDFs could not be added.')
      },
    )
  }
  const addSheetPdfs = () => void pickPdfFiles().then(takeInSheets)
  useFileDropTarget(
    sheetsDropRef,
    !!projectTab && {
      accepts: ['pdf'],
      label: `Add sheets to ${projectTab.project()?.name || 'the project'}`,
      onDrop: (files) => takeInSheets(files),
    },
  )
  // The expand and collapse keys: the Sheets section's discipline groups and sheets' earlier
  // revisions, both held by the tab, whose toggles work from what it holds now.
  const expandScope = useExpandScope(
    sheetsSection
      ? {
          nodes: () =>
            sheetsExpandNodes(
              sheetsSection.groups,
              sheetsSection.collapsed,
              sheetsSection.expanded,
            ),
          apply: (change) => {
            const groupKeys = new Set<string>(sheetsSection.groups.map((group) => group.key))
            for (const id of [...change.open, ...change.close]) {
              if (groupKeys.has(id)) sheetsSection.toggleGroup(id as SheetsGridGroupKey)
              else sheetsSection.toggleExpanded(id)
            }
          },
        }
      : null,
  )
  /** A discipline's header in the Sheets section: its name and count, a click folds it. */
  const sheetGroupLabel = (id: string): SheetGroupLabel => {
    const key = id as SheetsGridGroupKey
    const group = sheetsSection?.groups.find((entry) => entry.key === key)
    const code = key === 'specs' ? '§' : key === 'none' ? '–' : DISCIPLINE_CODES[key]
    const label = group?.label ?? groupLabel(key)
    const count = group?.count ?? 0
    return { label, code, count, ariaLabel: `${label}, ${countText(count, 'sheet', 'sheets')}` }
  }
  const renderSheetGroup = (id: string, isOpen: boolean) =>
    sheetsSection && (
      <SheetGroupHeader
        {...sheetGroupLabel(id)}
        groupKey={id as SheetsGridGroupKey}
        isOpen={isOpen}
        tab={sheetsSection.tab}
      />
    )
  const sheetsHeader = sheetsSection && (
    <SheetsSectionHeader
      filter={sheetsSection.filter}
      facets={sheetsSection.facets}
      onFilter={sheetsSection.setFilter}
      marks={sheetsSection.marks}
      newCount={sheetsSection.newCount}
      onMarkAllSeen={sheetsSection.markAllSeen}
      hidden={{
        ids: sheetsSection.hidden.hidden,
        count: sheetsSection.facets.hidden,
        show: sheetsSection.hidden.show,
        onShow: sheetsSection.setHiddenShow,
      }}
      section={sheetsSection}
    />
  )
  /** The open label's page, in the list that shows it (`keepRendered`). */
  const renaming = renamingPageId !== null && renamingIn === place
  const keepRendered = barFlow && renaming ? { keepRendered: renamingPageId } : {}

  /** The entries of a row's menus after Go to and Rename, built when one opens (`PageItemMenus`). */
  const rowMenuItems = (row: PageRow): ReactNode => (
    <>
      {sheetTabItems(row)}
      {sheetHiddenItems(row)}
      {pageMenuItems(row)}
    </>
  )
  // Read through a ref when they are used: an item renders only for a change it shows.
  const actions: PageItemActions = {
    goToPage,
    startRename: setRenamingPageId,
    rename: renamePage,
    renameDone: () => setRenamingPageId(null),
    click: (row, event) => {
      // WebKit leaves focus where it was on a button click: focus the row so the list's keys
      // (copy, paste, duplicate, delete) reach `pageKeys`.
      if (isHTMLElement(event.currentTarget)) event.currentTarget.focus({ preventScroll: true })
      // ⌘/Ctrl-click a sheet: a new Sheets tab at it (STB4), not a selection.
      if (row.sheet && projectTab && (event.metaKey || event.ctrlKey) && !event.shiftKey) {
        event.preventDefault()
        openSheetInNewTab(row.sheet.sheetId, 'tab')
        return
      }
      pageSelection.click(row.pageId, event)
      if (plainClick(event)) goToPage(row.pageId)
    },
    check: (pageId, checked, modifiers) => pageSelection.check(pageId, checked, modifiers),
    unhide: (sheetId) => setSheetsHidden([sheetId], false),
    toggleEarlier: (sheetId) => sheetsSection?.toggleExpanded(sheetId),
    openRevision,
    openInNewTab: (sheetId) => openSheetInNewTab(sheetId, 'tab'),
  }
  const itemActions = useRef(actions)
  itemActions.current = actions

  const renderPage = (row: PageItem, context: ItemViewRenderContext) => {
    const { pageId, sheet } = row
    if (sheet && !sheet.current)
      return (
        <EarlierRevisionItem sheet={sheet} icons={context.mode === 'icons'} actions={itemActions} />
      )
    const page = pagesById.get(pageId)
    return (
      <PageListItem
        row={row}
        current={pageId === presentation.pageId}
        actions={itemActions}
        page={page}
        // Here, not in the item: what the store has open changes without a render of the item.
        {...(page ? thumbnailSource(input, page) : NO_THUMBNAIL_SOURCE)}
        layerVisibility={presentation.layerVisibility}
        markups={pageMarkups.get(pageId)}
        formDraws={pageForms.get(pageId)}
        drawMarkup={drawMarkup}
        headerFooters={headerFooters.get(pageId)}
        renaming={shownOps.rename && renamingPageId === pageId && renamingIn === place}
        canRename={!!runCommand && shownOps.rename}
        renamable={shownOps.rename}
        {...(sheet && sheetsSection
          ? {
              sheetMarks: sheetsSection.marks.row(sheet.sheetId, sheet.number),
              isNew: sheetsSection.isNew(sheet.sheetId),
              earlierOpen: sheetsSection.expanded.has(sheet.sheetId),
            }
          : {})}
        selected={pageSelection.ids.has(pageId)}
        selecting={pageSelection.selecting}
        noTakeoff={noTakeoff?.pageIds.has(pageId) ? noTakeoffText : undefined}
        sheetTabs={!!projectTab}
        dragged={draggedPageIds.has(pageId)}
        mode={context.mode}
        size={context.size}
        boxPx={context.boxPx}
        boxHeightPx={context.boxHeightPx}
        barFlow={context.barFlow}
        {...(!scaleOps
          ? {}
          : context.mode === 'icons'
            ? { scaleChip: pageScaleChip(document, pageId) }
            : { scaleTag: pageScaleTag(document, pageId) })}
      />
    )
  }

  const listVirtualize = {
    minRows: PAGE_LIST_VIRTUALIZE.minRows,
    overscanRows: PAGE_LIST_VIRTUALIZE.overscanRows,
    rowHeightPx: PAGE_LIST_VIRTUALIZE.rowHeightPx[thumbnails ? thumbnailSize : 'none'],
  }
  const ghostBox = {
    boxPx: ITEM_TILE.boxPx[thumbnailSize],
    ...(barFlow ? { boxHeightPx: itemBarBoxHeight(thumbnailSize) } : {}),
  }
  const sheetGhost = sheetDrag.drag && (
    <DragGhost
      pointer={sheetDrag.pointer}
      grab={sheetDrag.drag.grab}
      count={sheetDrag.drag.movingIds.length}
      settleTo={sheetDrag.drag.settleTo}
      onSettled={sheetDrag.settled}
      cards={ghostPageIds(sheetDrag.drag).map((pageId) => (
        <PageGhostCard
          key={pageId}
          pageId={pageId}
          label={sheetCards.get(pageId)?.number ?? ''}
          thumbnails={thumbnails}
          boxClassName={THUMBNAIL_BOX[thumbnailSize]}
          {...(sheetDrag.drag?.grid ? ghostBox : {})}
        />
      ))}
    />
  )
  const pageGhost = (
    <>
      {pageDrag.drag?.phase === 'dragging' && pageDrag.drag.mark && (
        <InsertionLine mark={pageDrag.drag.mark} />
      )}
      {pageDrag.drag && (
        <DragGhost
          pointer={pageDrag.pointer}
          grab={pageDrag.drag.grab}
          count={pageDrag.drag.movingIds.length}
          settleTo={pageDrag.drag.settleTo}
          onSettled={pageDrag.settled}
          cards={ghostPageIds(pageDrag.drag).map((pageId) => (
            <PageGhostCard
              key={pageId}
              pageId={pageId}
              label={pagesById.get(pageId)?.label ?? ''}
              thumbnails={thumbnails}
              boxClassName={THUMBNAIL_BOX[thumbnailSize]}
              {...(pageDrag.drag?.grid ? ghostBox : {})}
            />
          ))}
        />
      )}
    </>
  )
  // In a bar the list fills the bar's height (`ItemView` scrolls inside), an empty state one line.
  const listFill = barFlow && 'h-full min-h-0'
  const emptyState = barFlow
    ? BAR_EMPTY_STATE
    : 'flex flex-col items-center gap-2 p-4 text-xs text-muted-foreground'
  const renderList = (options?: PagesBrowserListOptions): ReactNode =>
    sheetsSection ? (
      <div className={cn('flex flex-col', listFill)}>
        {sheetsSection.registered === 0 ? (
          <div
            className={
              barFlow
                ? BAR_EMPTY_STATE
                : 'm-2 flex flex-col items-center gap-2 rounded-lg border border-dashed border-border p-4 text-center text-xs text-muted-foreground'
            }
            data-testid="project-sheets-empty"
          >
            <FileUp className="size-5" />
            Drop drawing sets or spec books here
            <Button size="xs" onClick={addSheetPdfs}>
              Add PDFs…
            </Button>
          </div>
        ) : (
          <>
            {!sheetGroups?.length && sheetsSection.facets.total === 0 ? (
              // Every sheet is hidden (HS5): Clear would not bring them back (HS8).
              <div className={emptyState}>
                You hid every sheet.
                <Button size="xs" onClick={() => sheetsSection.setHiddenShow('shown')}>
                  Show hidden sheets
                </Button>
              </div>
            ) : !sheetGroups?.length ? (
              <div className={emptyState}>
                {sheetsSection.noSheetsText}
                <Button size="xs" onClick={() => sheetsSection.setFilter(EMPTY_SHEETS_GRID_FILTER)}>
                  Clear filters
                </Button>
              </div>
            ) : (
              <div
                ref={sheetDrag.listRef}
                {...sheetDrag.listProps}
                {...expandScope}
                onKeyDown={pageKeys}
                data-pdf-page-list
                className={cn('relative', listFill)}
              >
                <PageItemMenus.Provider value={rowMenuItems}>
                  <ItemView
                    groups={sheetGroups}
                    getId={getPageId}
                    mode={view.mode}
                    size={thumbnailSize}
                    handleRef={pageViewRef}
                    listVirtualize={listVirtualize}
                    {...(barFlow ? { barFlow } : {})}
                    {...keepRendered}
                    onKeyMove={(pageId, event) => {
                      pageSelection.select(pageId, { shift: event.shiftKey })
                      if (!event.shiftKey && pagesById.has(pageId)) goToPage(pageId)
                    }}
                    renderGroupHeader={(group) => renderSheetGroup(group.id, group.open)}
                    renderItem={(row, context) => renderPage(row, context)}
                    {...options}
                  />
                </PageItemMenus.Provider>
                {sheetGhost}
              </div>
            )}
          </>
        )}
        {/* Outside the list: its keys and drags do not hear the dialog's through the portal. */}
        {collectionFlows.element}
      </div>
    ) : pages.length === 0 ? (
      <p className={barFlow ? BAR_EMPTY_STATE : 'panel-empty'}>
        {searching
          ? 'No matching pages'
          : withoutTakeoffFilter
            ? 'Every page has takeoff'
            : 'None of these pages are left'}
      </p>
    ) : (
      <div
        ref={pageDrag.listRef}
        {...pageDrag.listProps}
        onKeyDown={pageKeys}
        data-pdf-page-list
        className={cn('relative', listFill)}
      >
        <PageItemMenus.Provider value={rowMenuItems}>
          <ItemView
            items={pages}
            getId={getPageId}
            mode={view.mode}
            size={thumbnailSize}
            handleRef={pageViewRef}
            listVirtualize={listVirtualize}
            {...(barFlow ? { barFlow } : {})}
            {...keepRendered}
            onKeyMove={(pageId, event) => {
              // Arrow keys go to the page they reach; Shift extends the selection.
              pageSelection.select(pageId, { shift: event.shiftKey })
              if (!event.shiftKey) goToPage(pageId)
            }}
            renderItem={(row, context) => renderPage(row, context)}
            {...options}
          />
        </PageItemMenus.Provider>
        {pageGhost}
      </div>
    )

  const sectionMenu = (
    <>
      {sheetsSection && (
        <>
          <DropdownMenuItem onSelect={addSheetPdfs} data-testid="project-sheets-add-menu">
            <FileUp />
            Add PDFs…
          </DropdownMenuItem>
          <ProjectExportMenuItems
            projectId={sheetsSection.tab.projectId}
            flush={() => sheetsSection.tab.flushNow()}
            {...(sheetsSection.exportSheetIds ? { sheetIds: sheetsSection.exportSheetIds } : {})}
          />
          <DropdownMenuSeparator />
        </>
      )}
      {editOps && (
        <>
          <DropdownMenuItem onSelect={() => void editOps.insertBlank(insertAt()).then(showAdded)}>
            <FilePlus />
            Insert blank page
          </DropdownMenuItem>
          <DropdownMenuItem
            onSelect={() => void editOps.insertFromFile(insertAt()).then(showAdded)}
          >
            <FileInput />
            Insert pages from PDF…
          </DropdownMenuItem>
          <DropdownMenuItem
            onSelect={() => void editOps.insertFromImages(insertAt()).then(showAdded)}
          >
            <Images />
            Insert pages from images…
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => void editOps.paste(insertAt()).then(showAdded)}>
            <ClipboardPaste />
            Paste pages
            <DropdownMenuShortcut>⌘V</DropdownMenuShortcut>
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            disabled={selectedPageIds.length === 0}
            onSelect={() => editOps.copy(selectedPageIds)}
          >
            <Copy />
            Copy selected
            <DropdownMenuShortcut>⌘C</DropdownMenuShortcut>
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={selectedPageIds.length === 0}
            onSelect={() => editOps.cut(selectedPageIds)}
          >
            <Scissors />
            Cut selected
            <DropdownMenuShortcut>⌘X</DropdownMenuShortcut>
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={selectedPageIds.length === 0}
            onSelect={() => void editOps.duplicate(selectedPageIds).then(showAdded)}
          >
            <CopyPlus />
            Duplicate selected
            <DropdownMenuShortcut>⌘D</DropdownMenuShortcut>
          </DropdownMenuItem>
          <DropdownMenuItem
            variant="destructive"
            disabled={selectedPageIds.length === 0}
            onSelect={() => editOps.delete(selectedPageIds)}
          >
            <Trash2 />
            Delete selected
          </DropdownMenuItem>
          <DropdownMenuSeparator />
        </>
      )}
      <DropdownMenuItem
        disabled={pages.length === 0}
        onSelect={() => pageSelection.set({ ids: pages.map((row) => row.pageId), anchor: null })}
      >
        {sheetsSection ? 'Select all sheets' : 'Select all pages'}
      </DropdownMenuItem>
      <DropdownMenuItem
        disabled={pageSelection.selection.ids.length === 0}
        onSelect={() => pageSelection.set(EMPTY_ROW_SELECTION)}
      >
        Clear selection
      </DropdownMenuItem>
      {sheetsSection && (
        // The user's hidden sheets (HS6, HS7): shown in place, faded; off each time the tab opens.
        <>
          <DropdownMenuSeparator />
          <DropdownMenuCheckboxItem
            checked={sheetsSection.hidden.show !== 'off'}
            disabled={sheetsSection.facets.hidden === 0}
            data-sheets-show-hidden
            onSelect={(event) => event.preventDefault()}
            onCheckedChange={(checked) =>
              sheetsSection.setHiddenShow(checked === true ? 'shown' : 'off')
            }
          >
            <span className="flex-1">Show hidden sheets</span>
            {sheetsSection.facets.hidden > 0 && (
              <span className="pl-3 text-muted-foreground tabular-nums">
                {sheetsSection.facets.hidden}
              </span>
            )}
          </DropdownMenuCheckboxItem>
          <DropdownMenuItem
            disabled={sheetsSection.facets.hidden === 0}
            data-sheets-unhide-all
            onSelect={() => setSheetsHidden([...sheetsSection.hidden.hidden], false)}
          >
            <Eye />
            Unhide all
          </DropdownMenuItem>
        </>
      )}
      {!sheetsSection && (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuCheckboxItem
            checked={withoutTakeoffFilter}
            disabled={!noTakeoff}
            title={noTakeoff ? undefined : 'No takeoff yet'}
            data-pdf-pages-without-takeoff
            onSelect={(event) => event.preventDefault()}
            onCheckedChange={(checked) =>
              browserState.update(presentationId, { onlyWithoutTakeoff: checked === true })
            }
          >
            {PAGES_WITHOUT_TAKEOFF_LABEL}
          </DropdownMenuCheckboxItem>
          {pageLimit && (
            <DropdownMenuCheckboxItem
              checked
              data-pdf-pages-limit
              onCheckedChange={() => browserState.setPageLimit(presentationId, null)}
            >
              Only pages of {pageLimit.label}
            </DropdownMenuCheckboxItem>
          )}
        </>
      )}
      <DropdownMenuSeparator />
      <ItemViewMenuGroups view={view} onChange={input.onViewChange} submenus />
    </>
  )

  const pageLimitChip =
    pageLimit && !sheetsSection ? (
      <Button
        variant="ghost"
        size="xs"
        className="max-w-28 gap-1 font-normal"
        title={pageLimitTitle(pageLimit)}
        data-pages-limited
        onClick={() => browserState.setPageLimit(presentationId, null)}
      >
        <span className="truncate">{pageLimit.label}</span>
        <X />
      </Button>
    ) : null

  return {
    sheetsSection,
    pages,
    sheetGroups,
    pageLimitChip,
    selection: pageSelection,
    searching,
    filtered,
    pageDrag,
    sheetDrag,
    dropRef: sheetsDropRef,
    viewRef: pageViewRef,
    pageKeys,
    renderPage,
    renderSheetGroup,
    sheetGroupLabel,
    sheetsHeader,
    renaming,
    renderList,
    pageMenuItems,
    sheetTabItems,
    sheetHiddenItems,
    sectionMenu,
    addSheetPdfs,
    insertBlankPage: editOps ? () => void editOps.insertBlank(insertAt()).then(showAdded) : null,
    goToPage,
  }
}
