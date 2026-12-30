/**
 * The Markups List (PDF-3 plan), on the grid engine: every markup of the document as a row, with
 * the column picker, Group by, the filter, the search (TE6: it filters the rows; ⌘F finds and
 * replaces over them), sort by a header click, cell edits of Status, Subject, Layer, Label and the
 * custom columns, the Custom columns dialog, subtotals and a total, and Export CSV. Columns are
 * resized by dragging a heading's edge, moved by dragging the heading and hidden from its menu,
 * each saved in the document's setup (`records.markupsList`, TE7), one undoable edit; groups
 * collapse (the view's state; Alt-click toggles every group). It is the `markups-list` tab, usually
 * in the workspace's bottom strip (Markups List as a tile), showing the followed document's one
 * list setup, each change one undoable edit through `run`.
 *
 * Selection (TE3) is the grid's row selection mode over the page's: `selectedIds` come from the
 * followed pages tab's selection store and mark their rows, a row click goes through
 * `markupsListActivation` into `onSelect` (⌘/Ctrl toggles, Shift extends from the last row clicked;
 * a plain click also goes to the markup, `onGoTo`), a count's point row selects that point
 * (`onSelectCountPoint`), and a selection made on the page brings its first row into view
 * (`revealRowId`). Each markup's and point's row has a Go to markup button in the grid's gutter
 * (`rowAction`; ⌘/Ctrl+Enter too): it selects the row and goes to the markup or point (another
 * member's in the set-wide list opens that member), as a plain click on a cell that edits nothing
 * does. Delete or Backspace deletes the selected markups (`onDelete`); a right-click on
 * a markup's row selects it (`onContextRow`) and leaves the event to the tile's markup menu.
 *
 * Edits go through the grid's adapter (TE4; `grid-edits.ts`): an inline edit, a paste, a fill or a
 * clear is one command and one undo step (Mixed editing: an inline edit on one of several selected
 * rows writes them all); ⌘Z and ⇧⌘Z in the list undo and redo the document (`onUndo`, `onRedo`).
 *
 * With a set active (`set`) a **Scope** switch shows This document or the whole Set: every member's
 * markups with a File column (`markupsListSetTable`), the followed document's setup still sorting,
 * grouping and filtering them. The set-wide rows have a selection of their own; a plain click on a
 * row of the followed document selects its markup on the page as before, on another member's row
 * opens that member at the markup's page. Edits and Delete are split into one command per member,
 * each run on that document's own history (`set.run`).
 *
 * A **Zones** tab (`zones-list-panel.tsx`), offered in This document once it has a zone set, lists
 * the zones of a set with a column per property, so their values are filled in from a table; zones
 * stay out of the markups' rows.
 *
 * In This document a row drags onto a Takeoff condition (tree list drag plan, on the drag session;
 * the grid's `onRowPointerDown`): the selected rows when the pressed row is selected, else that row
 * alone; the click after the drag is dropped, so the selection stays.
 *
 * In project mode (a query with `coverage`) the list is windowed (`window.ts`): rows from the index
 * (`query.markups`), entries only for the rows in view (`listEntries({ ids })`, read on scroll
 * before the paint), full records (`query.records`) before going to a markup, a point, an edit or a
 * delete; Export CSV (and per point) runs as a cancellable job over every sheet (`csv-job.ts`) with
 * its progress on a Cancel button. A single PDF is unchanged.
 */
import { deviceLayout } from '../../ui/lib/device-layout'
import { isViewingField } from '../../project-records/fixed-fields'
import { ChevronDown, Download, Filter, X } from 'lucide-react'
import {
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { isHTMLElement } from '../../app-windows/dom-guards'
import { ownerWindow } from '../../app-windows/owner'
import { useTileWindow } from '../../app-windows/tile-window-context'
import { usePlatform } from '../../platform/platform-context'
import { Button } from '../../ui/components/button'
import { SearchMenu } from '../../ui/components/search-menu'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../ui/components/select'
import { useDragSource } from '../../ui/drag/drag-session'
import { DataGrid, GRID_ROW_HEIGHT } from '../../ui/grid/data-grid'
import { applyGridExpandChange } from '../../ui/grid/expand-keys'
import { GridToolbar } from '../../ui/grid/grid-toolbar'
import type { PersonalGridLayout } from '../../ui/grid/layout'
import { rowActionOnce } from '../../ui/grid/row-action'
import { FieldSourceMark } from '../../ui/field-source-mark'
import type { GridAdapter, GridMenuItem, GridRow, GridRowAction } from '../../ui/grid/types'
import { setFieldValuesMutation } from '../commands/fields'
import type { MarkupsListChainActions } from './field-source'
import { PdfFieldSourceActionsContext } from '../inspector/field-rows-view'
import type { PdfRunCommand } from '../inspector/run-command'
import { type PdfSelectionModifier, withoutSessionMarkup } from '../interaction/selection'
import type { PdfDocument } from '../model/document'
import type { SheetQuery, SheetStoreCascades } from '../store/types'
import {
  customColumnKey,
  emptyMarkupsListFilter,
  PDF_MARKUPS_LIST_GROUPINGS,
  type PdfMarkupsListColumnKey,
  type PdfMarkupsListGroupBy,
  type PdfMarkupsListGrouping,
} from '../model/markups-list'
import { markupsDragSource } from '../takeoff/markup-drag'
import { fieldContextOf, fieldsInContext } from '../takeoff/field-list'
import { isRowsField, rowsTotalOfFieldId, rowsTotalsOfField } from '../model/rows-field'
import { isTakeoffMarkup } from '../takeoff/zone-split'
import {
  fieldColumnIdOf,
  fieldColumnKey,
  fieldSourceColumnKey,
  isUnsavedListColumn,
  MARKUPS_LIST_COLUMN_INFO,
} from './columns'
import {
  setMarkupsListColumnVisibleMutation,
  setMarkupsListFilterMutation,
  setMarkupsListGroupingMutation,
  setMarkupsListSortMutation,
} from './commands'
import {
  MARKUPS_LIST_CSV_MIME,
  markupsListCsv,
  markupsListCsvFile,
  markupsListCsvFileName,
} from './csv'
import { markupsListCsvJob } from './csv-job'
import { CustomColumnsDialog } from './custom-columns-dialog'
import { customColumnOfKey } from './custom-columns'
import { MARKUPS_LIST_FACET_NAMES, MARKUPS_LIST_FILTER_FACETS } from './entries'
import {
  isMarkupsListCellEditable,
  markupsListLayoutMutation,
  markupsListSetWrites,
  markupsListWrites,
  markupsListWritesMutation,
} from './grid-edits'
import { markupsListActivation, markupsListEditIds, markupsListGoToTarget } from './selection'
import {
  type MarkupsListSetMember,
  markupsListSetEntries,
  markupsListSetFacetOptions,
  type SetListCommands,
  type SetListMemberCommand,
  setListDeleteCommands,
} from './set-list'
import {
  collapseMarkupsListGroups,
  type MarkupsListRow,
  markupsListGridRowIds,
  markupsListGroupOf,
  markupsListPointRowId,
  markupsListSavedWidths,
  markupsListSetTable,
  markupsListTable,
  markupsListWindowTable,
} from './table'
import {
  createListEntryCache,
  fillListEntries,
  isProjectListQuery,
  type ListJob,
  ListJobCancelled,
  listNeedsEveryEntry,
  PROJECT_LIST_FULL_ENTRIES,
  windowRange,
  windowRowIds,
} from './window'
import { ZonesListView } from './zones-list-panel'
import { PartialTotalsNote } from '../takeoff/partial-totals-note'
import { span } from '../../telemetry'

/** What the list tile shows: the markups, or the zones and their values. */
type MarkupsListView = 'markups' | 'zones'

/** What the list shows: the followed document's markups, or every member's of the active set. */
export type MarkupsListScope = 'document' | 'set'

/** The active set, for the Scope switch and the set-wide list. */
export interface MarkupsListSetProps {
  /** The set's name (the CSV file's). */
  name: string
  scope: MarkupsListScope
  onScopeChange: (scope: MarkupsListScope) => void
  /** Every member found, in set reading order; null while they are read. */
  members: readonly MarkupsListSetMember[] | null
  /** Runs each member's command on its own document; the refusals joined, or null. */
  run: (commands: readonly SetListMemberCommand[]) => Promise<string | null>
  /** A plain click on another member's row: that member opened at the markup's page. */
  onGoTo: (documentId: string, markupId: string) => void
}

export interface MarkupsListPanelProps {
  /** The followed document: its setup, and the target of edits. */
  document: PdfDocument
  /**
   * Every markup and page the list shows (`PS-1` step 2): the store's query, never a document, so
   * a view of some pages cannot list a window (`fileSheetQuery(document)` for one PDF; the same
   * object while the document is the same).
   */
  query: SheetQuery
  /** The document's store's cascades (Custom columns' edits that reach every markup). */
  cascades: SheetStoreCascades
  /** The active tab's selected markups: their rows are marked. */
  selectedIds: readonly string[]
  /** One atomic command on the document (the Inspector's runner); answers the refusal or null. */
  run: PdfRunCommand
  /** The markup a running session edits: its row goes to it, but is not selected or deleted. */
  sessionMarkupId?: string | null
  /** A row click: the ids and how they merge into the selection. */
  onSelect: (ids: readonly string[], modifier: PdfSelectionModifier) => void
  /** A plain row click: show the markup (its page, centered). */
  /** `show`: the pages come to the front where the list covers them (a phone). */
  onGoTo: (markupId: string, show?: boolean) => void
  /** A right-click on a markup's row, before the tile's context menu opens (the row is the anchor). */
  onContextRow?: (markupId: string) => void
  /** Delete or Backspace in the list with rows selected. */
  onDelete?: (ids: readonly string[]) => void
  /** ⌘Z and ⇧⌘Z (or ⌘Y) in the list: the document's undo and redo. */
  onUndo?: () => void
  onRedo?: () => void
  /** A refused edit's message (the app's status message). */
  onMessage?: (message: string) => void
  /**
   * A double-click on the Comments cell of a note whose text is formatted: the note selected and
   * the Inspector's Note field shown.
   */
  onOpenNote?: (markupId: string) => void
  /** The active set: the Scope switch (absent without a set). */
  set?: MarkupsListSetProps
  /** The selected points of one count (the page's point selection): their point rows are marked. */
  selectedCountPoints?: { markupId: string; indexes: readonly number[] } | null
  /**
   * A click on a count's point row: the count selected with that point and shown; `toggle` (⌘/Ctrl
   * or Shift) adds or removes it among the count's selected points.
   */
  onSelectCountPoint?: (markupId: string, index: number, toggle: boolean) => void
  /**
   * The count points with no filled shape under them, by markup id: their rows are flagged (this
   * document's list only).
   */
  offShapePoints?: ReadonlyMap<string, readonly number[]>
}

const SCOPE_NAMES: Readonly<Record<MarkupsListScope, string>> = Object.freeze({
  document: 'This document',
  set: 'Project',
})

const NO_ROWS: readonly string[] = []
const NO_GROUPS: ReadonlySet<string> = new Set()

const GROUPING_NAMES: Readonly<Record<PdfMarkupsListGrouping, string>> = Object.freeze({
  subject: 'Subject',
  type: 'Condition',
  page: 'Page',
  status: 'Status',
  layer: 'Layer',
  author: 'Author',
  none: 'None',
})

/** Typing in the search writes the filter once the user pauses (one undo step, not one per key). */
const SEARCH_COMMIT_MS = 400

/** Under this a press on a row is a click, past it a drag (the drag engine's threshold). */
const DRAG_PRESS_PX = 5

/** The first column stays in view while the list scrolls sideways (the label of each row). */
const FROZEN_COLUMNS = 1

// The strip is short: the toolbar over the grid, which scrolls (rows virtualized, B10).
const LIST_CLASS = 'markups-list absolute inset-0 flex flex-col bg-background text-sm'

/** A row a markup stands behind: an item's, or a count's point, part or edge tag row. */
const markupRow = (row: GridRow): MarkupsListRow | null => {
  const item = row as MarkupsListRow
  return item.markupId && item.rowId ? item : null
}

export function MarkupsListPanel({
  document,
  query,
  cascades,
  selectedIds,
  run,
  sessionMarkupId,
  onSelect,
  onGoTo,
  onContextRow,
  onDelete,
  onUndo,
  onRedo,
  onMessage,
  onOpenNote,
  set,
  selectedCountPoints = null,
  onSelectCountPoint,
  offShapePoints,
}: MarkupsListPanelProps) {
  const setup = document.records.markupsList
  const { files } = usePlatform()
  // The set-wide list: every member's rows, selected in the list only.
  const members = set?.scope === 'set' ? set.members : null
  const setScope = set?.scope === 'set'
  const [setSelection, setSetSelection] = useState<readonly string[]>(NO_ROWS)
  // The set-wide list keeps its own selection, so the session's markup is taken out here too.
  const rowSelection = useMemo(
    () => withoutSessionMarkup(setScope ? setSelection : selectedIds, sessionMarkupId),
    [setScope, setSelection, selectedIds, sessionMarkupId],
  )
  // Counts shown with their points (SC11) and markups with their zone parts: the list's own state,
  // as the Summary's expanded rows.
  const [expandedIds, setExpandedIds] = useState<readonly string[]>(NO_ROWS)
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(NO_GROUPS)
  // The point selection by value: the app passes a new object on every render.
  const pointsKey =
    selectedCountPoints && !setScope
      ? `${selectedCountPoints.markupId}\n${selectedCountPoints.indexes.join(',')}`
      : ''
  // Project mode (SH13, `window.ts`): a project query reports its coverage. The rows come from the
  // index, the entries only for the rows on screen (all of them up to `PROJECT_LIST_FULL_ENTRIES`
  // rows, or while a sort or grouping needs every entry); a single PDF lists every entry as before.
  const project = !setScope && isProjectListQuery(query)
  const [cache] = useState(createListEntryCache)
  // A new entry read into the cache (the window moved, the fill job finished): built again.
  const [entriesRead, setEntriesRead] = useState(0)
  const entriesOptions = useMemo(
    () => ({ customColumns: setup.customColumns }),
    [setup.customColumns],
  )
  const listRows = useMemo(
    () => (project ? query.markups(setup.filter) : null),
    [project, query, setup.filter],
  )
  const listPages = useMemo(() => (project ? query.pages() : []), [project, query])
  const everyEntry =
    !!listRows && (listRows.length <= PROJECT_LIST_FULL_ENTRIES || listNeedsEveryEntry(setup))
  // The rows do not depend on the selection, so a new selection only marks them (B10).
  // `entriesRead` is a dependency: a new entry in the cache builds the rows again.
  const table = useMemo(
    () =>
      span('pdf.markups.list', () => {
        if (setScope) return markupsListSetTable(members ?? [], setup, { expandedIds })
        const tableOptions = {
          expandedIds,
          ...(offShapePoints ? { offShape: offShapePoints } : {}),
        }
        if (!listRows) return markupsListTable(query, document, setup, tableOptions)
        // Drops what an earlier revision held; a small list reads every entry at once.
        cache.missing(query, [], entriesOptions)
        if (listRows.length <= PROJECT_LIST_FULL_ENTRIES)
          cache.load(
            query,
            listRows.map((row) => row.id),
            entriesOptions,
          )
        return markupsListWindowTable(
          {
            rows: listRows,
            entryOf: cache.get,
            pages: listPages,
            ...(listRows.length ? {} : { markupCount: query.markups().length }),
          },
          document,
          setup,
          tableOptions,
        )
      }),
    [
      query,
      document,
      setup,
      setScope,
      members,
      expandedIds,
      offShapePoints,
      listRows,
      listPages,
      cache,
      entriesOptions,
      entriesRead,
    ],
  )
  const rows = useMemo(() => collapseMarkupsListGroups(table.rows, collapsed), [table, collapsed])

  // The window (project mode): the entries of the rows in view, read before the paint.
  const listRef = useRef<HTMLDivElement | null>(null)
  const scroller = useRef<HTMLElement | null>(null)
  const tile = useTileWindow()
  const windowFrame = useRef<number | null>(null)
  const readWindow = useRef(() => {})
  readWindow.current = () => {
    if (!project) return
    const el = scroller.current
    const range = windowRange({
      count: rows.length,
      rowHeight: GRID_ROW_HEIGHT,
      headerHeight: GRID_ROW_HEIGHT,
      scrollTop: el?.scrollTop ?? 0,
      viewportHeight: el?.clientHeight ?? listRef.current?.clientHeight ?? 0,
    })
    if (cache.load(query, windowRowIds(rows, range), entriesOptions))
      setEntriesRead((count) => count + 1)
  }
  useLayoutEffect(() => {
    readWindow.current()
  }, [rows, query])
  useEffect(
    () => () => {
      if (windowFrame.current !== null) tile.window.cancelAnimationFrame(windowFrame.current)
    },
    [tile],
  )
  /** The grid scrolled (a capture listener: scroll events do not bubble). */
  const onListScroll = (event: { target: EventTarget | null }) => {
    if (!project) return
    const target = event.target
    if (!isHTMLElement(target) || !target.querySelector('[data-grid-row-id]')) return
    scroller.current = target
    if (windowFrame.current !== null) return
    windowFrame.current = tile.window.requestAnimationFrame(() => {
      windowFrame.current = null
      readWindow.current()
    })
  }
  // A sort or grouping by a column only entries hold, over more rows than are read at once: every
  // row's entries in chunks (a job), then the list is exact (`window.ts`).
  const fillRows = everyEntry && listRows && listRows.length > PROJECT_LIST_FULL_ENTRIES
  useEffect(() => {
    if (!fillRows || !listRows) return
    const job = fillListEntries(
      query,
      cache,
      listRows.map((row) => row.id),
      entriesOptions,
    )
    job.finished.then(
      () => setEntriesRead((count) => count + 1),
      () => {},
    )
    return () => job.cancel()
  }, [fillRows, listRows, query, cache, entriesOptions])

  // Export CSV over every sheet (project mode): a job with progress; Cancel stops it.
  const [csvJob, setCsvJob] = useState<{
    job: ListJob<string>
    done: number
    total: number
  } | null>(null)
  const csvJobRef = useRef<ListJob<string> | null>(null)
  useEffect(() => () => csvJobRef.current?.cancel(), [])
  const exportCsvJob = (fileName: string, perPoint: boolean) => {
    csvJobRef.current?.cancel()
    const job = markupsListCsvJob(query, document, setup, {
      perPoint,
      onProgress: ({ done, total }) =>
        setCsvJob((current) => (current?.job === job ? { job, done, total } : current)),
    })
    csvJobRef.current = job
    setCsvJob({ job, ...job.progress() })
    job.finished.then(
      (csv) => {
        if (csvJobRef.current === job) csvJobRef.current = null
        setCsvJob((current) => (current?.job === job ? null : current))
        void files.saveFile(markupsListCsvFile(csv), fileName, MARKUPS_LIST_CSV_MIME)
      },
      (error: unknown) => {
        if (csvJobRef.current === job) csvJobRef.current = null
        setCsvJob((current) => (current?.job === job ? null : current))
        if (!(error instanceof ListJobCancelled))
          onMessage?.(
            `Export CSV failed: ${error instanceof Error ? error.message : String(error)}`,
          )
      },
    )
  }
  /**
   * Runs `then` once the full records of `ids` are read (project mode: their sheets loaded, so the
   * page can show them and commands reach them); at once in a single PDF.
   */
  const withRecords = (ids: readonly string[], then: () => void) => {
    if (!project) {
      then()
      return
    }
    cache
      .records(query, ids)
      .then(then, (error: unknown) =>
        onMessage?.(error instanceof Error ? error.message : String(error)),
      )
  }
  const goToMarkup = (markupId: string) => withRecords([markupId], () => onGoTo(markupId))
  const selectCountPoint = (markupId: string, index: number, toggle: boolean) =>
    withRecords([markupId], () => onSelectCountPoint?.(markupId, index, toggle))
  const rowsById = useMemo(() => new Map(table.rows.map((row) => [row.id, row])), [table])
  // The grid's selected rows: the markups' (each copy where a markup is in several groups) and
  // the selected points of a count.
  const selectedRowIds = useMemo(() => {
    const ids = markupsListGridRowIds(table, rowSelection)
    if (!pointsKey) return ids
    const [rowId, indexes] = pointsKey.split('\n')
    if (!indexes) return ids
    const points = indexes.split(',').map((index) => markupsListPointRowId(rowId, Number(index)))
    return [...ids, ...markupsListGridRowIds(table, points)]
  }, [table, rowSelection, pointsKey])
  const hasCounts = table.hasCounts
  const facetOptions = useMemo(
    () =>
      setScope
        ? markupsListSetFacetOptions(
            members ?? [],
            markupsListSetEntries(members ?? [], setup.customColumns),
            setup.filter,
          )
        : query.facets(setup.filter),
    [query, setup.filter, setup.customColumns, setScope, members],
  )
  /** Runs set-wide commands; the refusals (those made while splitting too) go to `onMessage`. */
  const runSet = ({ commands, refusals }: SetListCommands) => {
    if (refusals.length) onMessage?.(refusals.join(' '))
    if (!set || !commands.length) return
    void set.run(commands).then((refusal) => {
      if (refusal) onMessage?.(refusal)
    })
  }
  const anchor = useRef<string | null>(null)
  // A press on a row that may become a drag of its markups (see `activateRow`).
  // The Go to markup button runs as a plain click, which goes already: the go-to runs once.
  const [goToOnce] = useState(rowActionOnce)
  const dragPress = useRef<{ rowId: string; x: number; y: number; win: Window } | null>(null)
  const { startDrag } = useDragSource()
  const sourceActions = useContext(PdfFieldSourceActionsContext)
  // A chain's Reset and links act on this document only, so another member's row has none.
  const chainActions = useRef<(row: MarkupsListRow) => MarkupsListChainActions>(() => ({}))
  chainActions.current = (row) =>
    setScope && row.documentId !== document.documentId
      ? {}
      : {
          onReset: (target, fieldId) => commit(setFieldValuesMutation(target, { [fieldId]: null })),
          onOpenZone: onGoTo,
          ...(sourceActions?.editCondition ? { onEditCondition: sourceActions.editCondition } : {}),
        }
  // A field cell's source mark, opening the value's chain (F26, F27, F29). The wrapper keeps its
  // presses, and those of the card (React bubbles through its portal), from the grid.
  const renderCellMark = useCallback((grid: GridRow, columnId: string): ReactNode => {
    const fieldId = fieldColumnIdOf(columnId)
    if (fieldId === null) return null
    const row = grid as MarkupsListRow
    const source = row.fieldSource?.(fieldId)
    if (!source || (source.mark === null && source.count === undefined)) return null
    return (
      <span
        className="mr-1 inline-flex shrink-0"
        onPointerDown={(event) => event.stopPropagation()}
        onClick={(event) => event.stopPropagation()}
        onDoubleClick={(event) => event.stopPropagation()}
        onKeyDown={(event) => event.stopPropagation()}
      >
        <FieldSourceMark
          mark={source.mark}
          {...(source.count !== undefined ? { count: source.count } : {})}
          label={source.label}
          chain={() => source.chain(chainActions.current(row))}
        />
      </span>
    )
  }, [])
  const commit = (mutation: Parameters<PdfRunCommand>[0]) => {
    const refusal = run(mutation)
    if (refusal) onMessage?.(refusal)
  }

  // The adapter stays one object (the grid keeps it); what it reads is the latest render's.
  const latest = useRef({
    table,
    rowsById,
    rowSelection,
    setScope,
    members,
    setup,
    run,
    runSet,
    withRecords,
    project,
    onMessage,
  })
  latest.current = {
    table,
    rowsById,
    rowSelection,
    setScope,
    members,
    setup,
    run,
    runSet,
    withRecords,
    project,
    onMessage,
  }
  const undo = useRef({ onUndo, onRedo })
  undo.current = { onUndo, onRedo }
  const adapter = useMemo<GridAdapter>(
    () => ({
      isEditable: (row, columnId) => isMarkupsListCellEditable(latest.current.table, row, columnId),
      applyEdit: (edit) => {
        const now = latest.current
        const writes = markupsListWrites(edit, now.table, now.rowsById, now.rowSelection)
        if (typeof writes === 'string') return { ok: false, reason: writes }
        if (now.setScope) {
          now.runSet(markupsListSetWrites(writes, now.members ?? [], now.setup.customColumns))
          return { ok: true }
        }
        if (now.project) {
          // The edited rows' sheets are loaded first (`records`); a refusal comes as a message.
          const ids = [...new Set(writes.flatMap((write) => write.rowIds))]
          now.withRecords(ids, () => {
            const refusal = latest.current.run(markupsListWritesMutation(writes))
            if (refusal) latest.current.onMessage?.(refusal)
          })
          return { ok: true }
        }
        const refusal = now.run(markupsListWritesMutation(writes))
        return refusal ? { ok: false, reason: refusal } : { ok: true }
      },
      undo: () => undo.current.onUndo?.(),
      redo: () => undo.current.onRedo?.(),
    }),
    [],
  )

  // The search field shows what is typed at once and writes the filter after a pause.
  const [search, setSearch] = useState(setup.filter.text)
  const pending = useRef<number | null>(null)
  useEffect(() => {
    if (pending.current === null) setSearch(setup.filter.text)
  }, [setup.filter.text])
  useEffect(
    () => () => {
      if (pending.current !== null) window.clearTimeout(pending.current)
    },
    [],
  )
  const changeSearch = (text: string) => {
    setSearch(text)
    if (pending.current !== null) window.clearTimeout(pending.current)
    pending.current = window.setTimeout(() => {
      pending.current = null
      commit(setMarkupsListFilterMutation({ text }))
    }, SEARCH_COMMIT_MS)
  }

  // A selection made on the page brings its first row into view (`revealRowId`), opening its group.
  const firstSelected = setScope ? null : (selectedIds[0] ?? null)
  const revealRowId = firstSelected
    ? (markupsListGridRowIds(table, [firstSelected])[0] ?? null)
    : null
  useEffect(() => {
    if (!firstSelected) return
    setCollapsed((current) => {
      if (!current.size) return current
      const group = markupsListGroupOf(latest.current.table.rows, firstSelected)
      if (group === null || !current.has(group)) return current
      const next = new Set(current)
      next.delete(group)
      return next
    })
  }, [firstSelected])
  // Alt held on a group's chevron toggles every group.
  const altClick = useRef(false)
  const toggleGroup = (groupKey: string, alt: boolean) =>
    setCollapsed((current) => {
      const close = !current.has(groupKey)
      if (!alt) {
        const next = new Set(current)
        if (close) next.add(groupKey)
        else next.delete(groupKey)
        return next
      }
      // Alt: every group as this one goes.
      if (!close) return NO_GROUPS
      return new Set(
        latest.current.table.rows.flatMap((row) =>
          row.kind === 'group-header' && row.groupKey ? [row.groupKey] : [],
        ),
      )
    })
  const toggleRow = (grid: GridRow) => {
    const id = markupRow(grid)?.rowId
    if (!id) return
    setExpandedIds((current) =>
      current.includes(id) ? current.filter((other) => other !== id) : [...current, id],
    )
  }

  // The first column stays in view; a freeze set from the header is the view's own.
  const [frozen, setFrozen] = useState(FROZEN_COLUMNS)
  const layout = useMemo<PersonalGridLayout>(
    () => ({ widths: markupsListSavedWidths(setup), frozen }),
    [setup, frozen],
  )

  const filterZones = setScope ? [] : (setup.filter.zones ?? [])
  const activeFilters = MARKUPS_LIST_FILTER_FACETS.reduce(
    (count, facet) => count + (setup.filter[facet].length ? 1 : 0),
    (filterZones.length ? 1 : 0) + (setup.filter.overriddenText ? 1 : 0),
  )
  // The value filter: the choices of each choice field by name, in this document only (saved as `{
  // fieldId, name }`).
  const zoneFilterSets = setScope
    ? []
    : (document.records.fields ?? [])
        .filter((field) => field.kind === 'choice')
        .map((field) => ({ field, names: (field.choices ?? []).map((choice) => choice.name) }))
        .filter((option) => option.names.length > 0)
  const zoneChecked = (fieldId: string, name: string) =>
    filterZones.some((zone) => zone.fieldId === fieldId && zone.name === name)
  const toggleZone = (fieldId: string, name: string, checked: boolean) =>
    commit(
      setMarkupsListFilterMutation({
        zones: checked
          ? [...filterZones, { fieldId, name }]
          : filterZones.filter((zone) => !(zone.fieldId === fieldId && zone.name === name)),
      }),
    )
  const shown = new Set<string>(setup.columns.map((column) => column.id))
  // The fields a column can be shown for: those that reach the families of the document's takeoff
  // objects (U1, U3; "Markups List columns: the fields of the families shown"), and those shown.
  const listedFields = useMemo(() => {
    const objects = document.records.markups.filter(isTakeoffMarkup)
    const reaching = fieldsInContext(document, fieldContextOf(document, objects, 'objects'))
    const ids = new Set(reaching.map((field) => field.id))
    const listed = (document.records.fields ?? []).filter(
      (field) =>
        ids.has(field.id) ||
        setup.columns.some(
          (c) => c.id === fieldColumnKey(field.id) || c.id === fieldSourceColumnKey(field.id),
        ),
    )
    // TP6: Placement and Offset can be columns before anything set them.
    const known = new Set(listed.map((field) => field.id))
    return [
      ...listed.flatMap((field) =>
        // OP12: a Rows field is its totals here, never a list of rows in a cell.
        isRowsField(field) ? rowsTotalsOfField(field).map((total) => total.definition) : [field],
      ),
      ...reaching.filter((f) => isViewingField(f) && !known.has(f.id)),
    ]
  }, [document, setup.columns])
  const [columnsOpen, setColumnsOpen] = useState(false)
  const [view, setView] = useState<MarkupsListView>('markups')
  const zonesOffered = !setScope && (document.records.fields?.length ?? 0) > 0
  const zonesView = zonesOffered && view === 'zones'
  const viewSwitch = zonesOffered && (
    <Select value={view} onValueChange={(value) => setView(value as MarkupsListView)}>
      <SelectTrigger size="sm" aria-label="Show" className="shrink-0 w-28">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="markups">Markups</SelectItem>
        <SelectItem value="zones">Categories</SelectItem>
      </SelectContent>
    </Select>
  )

  const groupingColumns = setup.customColumns.filter(
    (column) => column.kind === 'rule' || column.kind === 'choice' || column.kind === 'text',
  )
  /** Selects the rows of `ids` (a heading menu's "N without …"). */
  const selectRows = (ids: readonly string[]) => {
    if (setScope) setSetSelection(ids)
    else onSelect(ids, 'replace')
  }
  // A column heading's menu entries after the grid's (`columnMenuItems`).
  const columnMenuItems = (columnId: string): GridMenuItem[] => {
    // A rule column's: "N without a band" selects those markups.
    const rule = customColumnOfKey(setup.customColumns, columnId)
    if (rule?.kind !== 'rule') return []
    const ids = table.withoutBand[rule.id] ?? NO_ROWS
    return [
      {
        id: 'without-band',
        label: `${ids.length} without a band`,
        disabled: !ids.length,
        onSelect: () => selectRows(ids),
      },
    ]
  }

  const controls = (
    <>
      {viewSwitch}
      {set && (
        <Select
          value={set.scope}
          onValueChange={(value) => {
            anchor.current = null
            setSetSelection(NO_ROWS)
            set.onScopeChange(value as MarkupsListScope)
          }}
        >
          <SelectTrigger size="sm" aria-label="Scope" className="shrink-0 w-36">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {(['document', 'set'] as const).map((scope) => (
              <SelectItem key={scope} value={scope}>
                {SCOPE_NAMES[scope]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
      <Select
        value={setup.groupBy}
        onValueChange={(value) =>
          commit(setMarkupsListGroupingMutation(value as PdfMarkupsListGroupBy))
        }
      >
        <SelectTrigger size="sm" aria-label="Group by" className="shrink-0 w-36">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {PDF_MARKUPS_LIST_GROUPINGS.map((grouping) => (
            <SelectItem key={grouping} value={grouping}>
              {grouping === 'none' ? 'No grouping' : `By ${GROUPING_NAMES[grouping]}`}
            </SelectItem>
          ))}
          {/* A custom column's values: a rule's bands, a choice, a text. */}
          {groupingColumns.map((column) => (
            <SelectItem key={column.id} value={customColumnKey(column.id)}>
              By {column.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {/* One searchable list of every field's values, under the field's heading. */}
      <SearchMenu
        label="Filter"
        noun="filters"
        several
        options={[
          ...MARKUPS_LIST_FILTER_FACETS.flatMap((facet) =>
            facetOptions[facet].map((option) => ({
              id: `${facet}\u0000${option.value}`,
              name: option.label,
              group: MARKUPS_LIST_FACET_NAMES[facet],
              checked: (setup.filter[facet] as string[]).includes(option.value),
            })),
          ),
          ...zoneFilterSets.flatMap(({ field, names }) =>
            names.map((name) => ({
              id: `\u0000zone\u0000${field.id}\u0000${name}`,
              name,
              group: field.name,
              checked: zoneChecked(field.id, name),
            })),
          ),
          // Dimensions whose Replace is on.
          {
            id: '\u0000overridden',
            name: 'Overridden text',
            group: 'Dimensions',
            checked: !!setup.filter.overriddenText,
          },
        ]}
        onPick={(id) => {
          const [facet, ...rest] = id.split('\u0000')
          if (facet === '') {
            const [kind, setId, name] = rest
            if (kind === 'overridden')
              commit(setMarkupsListFilterMutation({ overriddenText: !setup.filter.overriddenText }))
            else if (setId !== undefined && name !== undefined)
              toggleZone(setId, name, !zoneChecked(setId, name))
            return
          }
          const key = facet as (typeof MARKUPS_LIST_FILTER_FACETS)[number]
          const value = rest.join('\u0000')
          const values = setup.filter[key] as string[]
          commit(
            setMarkupsListFilterMutation({
              [key]: values.includes(value)
                ? values.filter((each) => each !== value)
                : [...values, value],
            }),
          )
        }}
        actions={[
          {
            label: 'Clear filter',
            disabled: !activeFilters && !setup.filter.text,
            onSelect: () => {
              if (pending.current !== null) window.clearTimeout(pending.current)
              pending.current = null
              setSearch('')
              commit(
                setMarkupsListFilterMutation({
                  ...emptyMarkupsListFilter(),
                  zones: [],
                  overriddenText: false,
                }),
              )
            },
          },
        ]}
        trigger={
          <Button aria-label="Filter">
            <Filter />
            {activeFilters ? `Filter (${activeFilters})` : 'Filter'}
            <ChevronDown />
          </Button>
        }
      />
    </>
  )

  const actions = (
    <>
      {/* The project's rows while some sheets are not loaded (`query.coverage`). */}
      <PartialTotalsNote query={query} />
      {csvJob && (
        <Button
          aria-label="Cancel Export CSV"
          title="Cancel the export"
          onClick={() => csvJob.job.cancel()}
        >
          <X />
          {`Exporting CSV ${csvJob.total ? Math.floor((csvJob.done / csvJob.total) * 100) : 0}%`}
        </Button>
      )}
      {hasCounts && (
        <Button
          aria-label="Export CSV per point"
          title="One row per count point (a column schedule)"
          disabled={!!csvJob}
          onClick={() => {
            const fileName = markupsListCsvFileName(
              setScope && set ? set.name : document.name,
              'points',
            )
            if (project) {
              exportCsvJob(fileName, true)
              return
            }
            const pointsTable = setScope
              ? markupsListSetTable(members ?? [], setup, { perPoint: true })
              : markupsListTable(query, document, setup, { perPoint: true })
            void files.saveFile(
              markupsListCsvFile(markupsListCsv(pointsTable)),
              fileName,
              MARKUPS_LIST_CSV_MIME,
            )
          }}
        >
          <Download />
          CSV per point
        </Button>
      )}
      <CustomColumnsDialog
        open={columnsOpen}
        onOpenChange={setColumnsOpen}
        document={document}
        query={query}
        onCommand={run}
        cascades={cascades}
        previewMarkupId={setScope ? null : (selectedIds[0] ?? null)}
      />
    </>
  )

  const emptyText =
    setScope && !members
      ? 'Reading the PDFs of the project…'
      : !table.markupCount
        ? setScope
          ? 'No markups in this project.'
          : 'No markups in this PDF.'
        : !table.itemIds.length
          ? 'No markups match the filter.'
          : undefined

  if (zonesView)
    return (
      <ZonesListView
        document={document}
        query={query}
        selectedIds={selectedIds}
        run={run}
        onSelect={onSelect}
        onGoTo={onGoTo}
        onUndo={onUndo}
        onRedo={onRedo}
        onMessage={onMessage}
        viewSwitch={viewSwitch}
      />
    )

  /** A row activated in the grid (a click, ⌘ or Shift click, an arrow key): the page's selection. */
  const activateRow = (grid: GridRow, modifiers: { shift: boolean; toggle: boolean }) => {
    // A press that may start a drag of the rows selects only when released where it began: a
    // dragged row keeps the selection as it was, as before.
    const press = dragPress.current
    dragPress.current = null
    if (press?.rowId === grid.id && !modifiers.shift && !modifiers.toggle) {
      const up = (event: PointerEvent) => {
        press.win.removeEventListener('pointerup', up, true)
        if (Math.hypot(event.clientX - press.x, event.clientY - press.y) < DRAG_PRESS_PX)
          selectRow(grid, modifiers)
      }
      press.win.addEventListener('pointerup', up, true)
      return
    }
    selectRow(grid, modifiers)
  }
  /** A row's activation: the page's selection (or the set-wide list's), and going to it. */
  const selectRow = (grid: GridRow, modifiers: { shift: boolean; toggle: boolean }) => {
    const row = markupRow(grid)
    if (!row?.rowId || !row.markupId) return
    if (row.pointIndex !== undefined && row.parentId) {
      // A point row: its count selected with the point (the page's point selection).
      anchor.current = row.parentId
      const toggle = modifiers.toggle || modifiers.shift
      goToOnce.did(grid.id)
      if (!setScope) {
        selectCountPoint(row.markupId, row.pointIndex, toggle)
        return
      }
      setSetSelection([row.parentId])
      if (row.documentId === document.documentId)
        onSelectCountPoint?.(row.markupId, row.pointIndex, toggle)
      else if (row.documentId) set?.onGoTo(row.documentId, row.markupId)
      return
    }
    // A zone part or edge tag row: its markup's own row is the one selected.
    if (row.kind !== 'line') return
    const activation = markupsListActivation(table.itemIds, anchor.current, row.rowId, modifiers)
    anchor.current = activation.anchorId
    if (!setScope) {
      onSelect(activation.ids, activation.modifier)
      if (activation.goTo) {
        goToMarkup(activation.goTo)
        goToOnce.did(grid.id)
      }
      return
    }
    setSetSelection((current) => {
      if (activation.modifier === 'replace') return activation.ids
      const next = new Set(current)
      for (const id of activation.ids)
        if (activation.modifier === 'toggle' && next.has(id)) next.delete(id)
        else next.add(id)
      return [...next]
    })
    if (!activation.goTo) return
    goToOnce.did(grid.id)
    // The followed document's markup is selected on its page as in one document's list.
    if (row.documentId === document.documentId) {
      onSelect([row.markupId], 'replace')
      onGoTo(row.markupId)
    } else if (row.documentId) set?.onGoTo(row.documentId, row.markupId)
  }

  /**
   * The Go to markup button (`rowAction`): a markup's row goes to the markup, a count's point row
   * to the point, another member's row (the set-wide list) opens that member at the markup.
   */
  const goToRow = (grid: GridRow) => {
    const row = markupRow(grid)
    const target = row && markupsListGoToTarget(row)
    if (!row?.markupId || !target) return
    if (setScope && row.documentId !== document.documentId) {
      if (row.documentId) set?.onGoTo(row.documentId, row.markupId)
    } else if (target === 'point' && row.pointIndex !== undefined)
      selectCountPoint(row.markupId, row.pointIndex, false)
    else goToMarkup(row.markupId)
  }
  const rowAction: GridRowAction = {
    label: 'Go to markup',
    has: (grid) => {
      const row = markupRow(grid)
      if (!row || !markupsListGoToTarget(row)) return false
      return !setScope || row.documentId === document.documentId || !!(row.documentId && set)
    },
    onActivate: (grid) => {
      goToOnce.run(grid.id, () => goToRow(grid))
      // A phone shows the list over the pages: the button leaves it, a tap on the row does not.
      const row = markupRow(grid)
      const own = !setScope || row?.documentId === document.documentId
      if (deviceLayout() === 'phone' && row?.markupId && own)
        withRecords([row.markupId], () => onGoTo(row.markupId!, true))
    },
  }

  const deleteRows =
    setScope || onDelete
      ? () => {
          const selected = new Set(rowSelection)
          const ids = table.itemIds.filter((id) => selected.has(id))
          if (!ids.length) return
          if (setScope) {
            runSet(setListDeleteCommands(members ?? [], ids))
            setSetSelection(NO_ROWS)
          } else withRecords(ids, () => onDelete?.(ids))
        }
      : undefined

  return (
    <div
      ref={listRef}
      className={LIST_CLASS}
      data-testid="markups-list"
      data-scope={setScope ? 'set' : 'document'}
      {...(project ? { 'data-windowed': '' } : {})}
      onScrollCapture={onListScroll}
      onClickCapture={(event) => {
        altClick.current = event.altKey
      }}
    >
      <GridToolbar
        title="Markups List"
        label="Markups List"
        controls={controls}
        search={{ value: search, onChange: changeSearch, placeholder: 'Search markups' }}
        actions={actions}
        columns={{
          choices: [
            ...MARKUPS_LIST_COLUMN_INFO.map((column) => ({
              id: column.id,
              header: column.heading,
              visible: shown.has(column.id),
            })),
            ...setup.customColumns.map((column) => ({
              id: customColumnKey(column.id),
              header: column.name,
              visible: shown.has(customColumnKey(column.id)),
            })),
            // One column per field the families shown use.
            ...listedFields.map((field) => ({
              id: fieldColumnKey(field.id),
              header: field.name,
              visible: shown.has(fieldColumnKey(field.id)),
            })),
            // Where each value comes from, for sorting and the CSV; off by default (F29).
            ...listedFields
              .filter((field) => !rowsTotalOfFieldId(field.id))
              .map((field) => ({
                id: fieldSourceColumnKey(field.id),
                header: `${field.name} source`,
                visible: shown.has(fieldSourceColumnKey(field.id)),
              })),
          ],
          onToggle: (id, visible) =>
            commit(setMarkupsListColumnVisibleMutation(id as PdfMarkupsListColumnKey, visible)),
          actions: [{ label: 'Custom columns…', onSelect: () => setColumnsOpen(true) }],
        }}
        onExportCsv={() => {
          const fileName = markupsListCsvFileName(setScope && set ? set.name : document.name)
          // Project mode: every sheet's rows in chunks (a job), not the window's (SH13).
          if (project) {
            if (!csvJob) exportCsvJob(fileName, false)
            return
          }
          void files.saveFile(
            markupsListCsvFile(markupsListCsv(table)),
            fileName,
            MARKUPS_LIST_CSV_MIME,
          )
        }}
      />
      <DataGrid
        // Clear of the floating toolbar at the tile's bottom (was the schedule view's `pb-24`).
        bottomInset={96}
        label="Markups List"
        className="flex-1"
        rows={rows}
        columns={table.gridColumns}
        renderCellMark={renderCellMark}
        adapter={adapter}
        frozenColumns={FROZEN_COLUMNS}
        // Click to edit, as the old inline inputs and selects.
        editOnClick
        // Going to a row's markup has a button of its own.
        rowAction={rowAction}
        layout={layout}
        onLayoutChange={(next) => {
          setFrozen(next.frozen ?? FROZEN_COLUMNS)
          const mutation = markupsListLayoutMutation(setup, next)
          if (mutation) commit(mutation)
        }}
        columnMenuItems={columnMenuItems}
        sortOnHeaderClick
        sort={
          setup.sort
            ? [
                {
                  field: setup.sort.columnId,
                  descending: setup.sort.direction === 'descending',
                },
              ]
            : []
        }
        onSortChange={(next) => {
          const first = next[0]
          // The File and Factor columns are not in the saved setup: the rows keep their order.
          if (first && isUnsavedListColumn(first.field)) return
          commit(
            setMarkupsListSortMutation(
              first
                ? {
                    columnId: first.field as PdfMarkupsListColumnKey,
                    direction: first.descending ? 'descending' : 'ascending',
                  }
                : null,
            ),
          )
        }}
        stickyGroupHeaders
        onActivateCell={(grid, columnId) => {
          const row = markupRow(grid)
          if (columnId !== 'comments' || row?.note !== 'rich' || !row.markupId) return
          if (!setScope || row.documentId === document.documentId) onOpenNote?.(row.markupId)
        }}
        emptyText={emptyText}
        onMessage={onMessage}
        expandKeys={{
          // A key is no click: an Alt click before it must not make it every group.
          apply: (change) =>
            applyGridExpandChange(table.rows, change, {
              onToggleGroup: (groupKey) => toggleGroup(groupKey, false),
              onToggleRow: toggleRow,
            }),
        }}
        onToggleGroup={(groupKey) => toggleGroup(groupKey, altClick.current)}
        onToggleRow={toggleRow}
        rowSelection={{
          selectedRowIds: selectedRowIds,
          onActivateRow: activateRow,
          revealRowId,
          ...(deleteRows ? { onDeleteRows: deleteRows } : {}),
        }}
        onRowContextMenu={(grid) => {
          const row = markupRow(grid)
          if (!row?.rowId || !row.markupId || !onContextRow) return false
          anchor.current = row.parentId ?? row.rowId
          // The tile's menu acts on the followed document's selection.
          if (!setScope || row.documentId === document.documentId) onContextRow(row.markupId)
          return true
        }}
        onRowPointerDown={(grid, event) => {
          // A markup's row drags its markups onto a condition, this document's only; Shift+drag
          // still selects cells, ⌘/Ctrl toggles.
          if (setScope || event.shiftKey || event.metaKey || event.ctrlKey) return
          const row = markupRow(grid)
          if (row?.kind !== 'line' || !row.rowId) return
          const ids = markupsListEditIds(table.itemIds, rowSelection, row.rowId)
          const from = (event.target as Element).closest<HTMLElement>('[data-grid-row-id]')
          // A project's rows of sheets not loaded are dragged by their index rows.
          const source = markupsDragSource(document, ids, listRows ?? undefined)
          if (!startDrag(event, { ...source, ...(from ? { from } : {}) })) return
          event.preventDefault()
          // The grid activates the pressed row next, in this same press: that waits for the release.
          dragPress.current = {
            rowId: grid.id,
            x: event.clientX,
            y: event.clientY,
            win: ownerWindow(event.currentTarget),
          }
          queueMicrotask(() => {
            dragPress.current = null
          })
        }}
      />
    </div>
  )
}
