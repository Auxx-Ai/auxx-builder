/**
 * The Drawing index tile: one tab of the bottom strip beside the Markups List and the Summary, with
 * the tabs Sheets, Tables, Elements, Notes and Issues over the followed PDF and the other PDF
 * members of its set (`./use-drawing-index.ts`).
 *
 * - **Sheets:** each sheet (number, title, discipline, scale), expanding into its views (number,
 *   title, kind, level, scale); a click goes to the sheet or the view. From `LG-1` the views' tags
 *   (aspect, coverage, grid range) are columns too, with filter chips over discipline, level, kind,
 *   aspect and coverage; a view's aspect set by hand offers to add its title's phrase to the
 *   aspect list (LG13, Settings › PDF › Drawing tags).
 *   From `LG-3` a view's fit to the project grid is a column too (`./view-fits.ts`: its crossings
 *   and residual, one crossing and the scale, saved, or Unaligned), with Confirm fit, Pick fit…
 *   (the two-point pick, `onPickFit`) and Clear fit on the selected view.
 * - **Levels**: the project level list (`./level-list.ts`): each level with its names, elevations
 *   per discipline and its plan views by discipline, aspect and coverage, the levels in doubt first
 *   (LG4); a view's Level places it at another level; a level's Go to opens one of its plans;
 *   **Confirm** saves the selected levels (with their views) or views (`confirmLevelRows`) and
 *   **Confirm all** saves the list, every view's level and the links of each level as one undo
 *   step, each asking first past a detected shift it covers (LR16, `ui/level-shift-warning.ts`);
 *   **Merge into…** on two or more selected levels merges them into the one picked
 *   (`mergeLevelRows`) as one undo step; Edit levels opens Project › Levels and grids; **Add
 *   takeoff categories…** (`onTakeoffCategories`) gives the followed PDF the Level, Aspect and
 *   Discipline sets by view and the project's areas as zones. Levels and grids; Level stack…
 *   (`onOpenLevelStack`) opens the project's areas and their level stack
 *   (`./level-stack-dialog.tsx`).
 * - **Links:** the sheets linked to sheets, checked by Confirm; Find linked sheets.
 * - **Tables:** each table with its kind and key column, both editable, and its rows as read
 *   under the list; Use as schedule confirms it as a schedule of a kind.
 * - **Elements:** Take off from schedules… (`./schedule-takeoff-dialog.tsx`); the elements by kind
 *   and mark: each schedule row's mark with its tags on the plans, read from the drawing (Record
 *   makes it the user's element), and the element findings, with their occurrences, sheets and
 *   schedule.
 * - **Notes:** the note findings, editable; Add note for the current page.
 * - **Issues:** the index's checks (rows without tags, tags without rows, untagged shapes, counts,
 *   count points off their shapes: grid spacings and gridlines between disciplines and levels,
 *   elevations, plans at no level, levels missing a discipline, columns that do not stack,
 *   `./level-checks.ts`; Ignore records why), then findings whose drawing entry is gone after a
 *   re-run (detached), with Re-attach where the index offers one.
 *
 * Every row shows its source and confidence and its status: Read (from the drawing), Agent (the
 * agent's, until the user confirms it, Q4), Confirmed, Rejected. ⌘/Ctrl-click toggles a row in the
 * selection and Shift-click extends it; Confirm, Reject, Delete (and Record, Ignore, Re-attach,
 * Remove) act on every selected row as one step, a view's fit and Use as schedule on one row; the
 * edits of a cell correct; Confirm all acts on the tab's agent rows.
 * Each is one undo step of the set (Undo in the header). A PDF in no set offers a one-PDF set on
 * its first edit (Q5). **Re-index** on the Sheets tab reads the selected sheets' and views' pages
 * again, indexed or not, for all passes or some (`REINDEX_CHOICES`, `controls.reindex`); it is no
 * edit of the set and has no undo.
 *
 * The seven tables (Sheets, Linked sheets, Tables, a table's rows, Elements, Notes, Issues) are
 * grids (`TE-6` of docs/plans/foundation/one-table-engine.md): their columns and typed values come
 * from `./panel-grid.ts`; a click (or an arrow) selects one row and goes to its place, as the
 * row's Go to button in the grid's gutter does (`rowAction`, ⌘/Ctrl+Enter too), a header
 * click sorts for the session, and the edits of a cell, a paste, a fill or a clear are each one
 * step of the set. Each tab shows one table, but Tables, whose chosen table's rows show beside the
 * list (master and detail, split). The panel's header stays put and each table fills the room under
 * it and scrolls itself, as the Markups List and the Summary: its toolbar and column header pinned,
 * its sideways scroll bar at the tile's bottom, room after its last rows to scroll clear of the
 * PDF app's floating toolbar.
 */
import {
  BookmarkPlus,
  Check,
  CheckCheck,
  ChevronDown,
  Crosshair,
  EyeOff,
  Eye,
  Layers,
  Link2,
  Play,
  Plus,
  Merge,
  RefreshCw,
  RotateCcw,
  Ruler,
  Square,
  Tags,
  Trash2,
  Undo2,
  X,
} from 'lucide-react'
import {
  memo,
  type PointerEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { DragCard } from '../../ui/components/drag-ghost'
import type { IndexPass } from './passes'
import { useDragSource } from '../../ui/drag/drag-session'
import { BOARD_CLIP_PAYLOAD, boardClipPayloadId, boardSourceOfIndexRow } from '../board/board-drop'
import type { ProjectDocument } from '../../persistence/project-document'
import {
  type FindingEntryRef,
  type SetFinding,
  sheetToSheetLinks,
} from '../../persistence/set-findings'
import { Button } from '../../ui/components/button'
import { IconButton } from '../../ui/components/icon-button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '../../ui/components/dropdown-menu'
import { TileToolbar } from '../../ui/components/tile-toolbar'
import { DataGrid } from '../../ui/grid/data-grid'
import { SearchMenu } from '../../ui/components/search-menu'
import { TileCloseButton, TileSplit } from '../../ui/components/tile-split'
import { GridToolbar } from '../../ui/grid/grid-toolbar'
import { ToolbarScroll } from '../../ui/toolbar-scroll'
import { rowActionOnce } from '../../ui/grid/row-action'
import { nextRowSelection } from '../../ui/grid/row-selection'
import type {
  GridAdapter,
  GridEdit,
  GridRow,
  GridRowAction,
  GridRowModifiers,
} from '../../ui/grid/types'
import type { GridView } from '../../ui/grid/view'
import type { ConfirmResult } from '../../ui/hooks/use-confirm'
import { aspectListFor, drawingTagsStore } from '../settings/drawing-tags'
import { useDrawingTags } from '../settings/use-drawing-tags'
import { requestProjectDialog } from '../../shell/project-dialog-request'
import { aspectName, GENERAL_ASPECT } from './aspects'
import { anyScheduleKindOffered } from './schedule-takeoff'
import { ScheduleTakeoffDialog } from './schedule-takeoff-dialog'
import type { ScheduleTakeoffHost, ScheduleTakeoffRun } from './schedule-takeoff-host'
import type { TakeoffReviewBack } from './schedule-takeoff-review-strip'
import { TakeoffCategoriesDialog } from './takeoff-categories-dialog'
import { levelChecks } from './level-checks'
import {
  confirmLevelRows,
  levelListOfProject,
  levelRowKey,
  levelRowsToConfirm,
  listNewestLevelId,
  mergeLevelRows,
  type LevelList,
  readLevelList,
  rejectLevelRows,
  restoreLevelRows,
} from './level-list'
import { LevelMergeDialog } from '../../ui/level-merge-dialog'
import { confirmPastShifts } from '../../ui/level-shift-warning'
import { levelShiftNotices } from './level-review'
import { SET_DISCIPLINE_LABELS, isSetDiscipline } from '../../persistence/set-disciplines'
import { areaZonePlans, AREAS_SET_NAME, viewCategoryPlans } from './level-categories'
import type { TakeoffCategoriesInput, TakeoffCategoriesPlan } from '../commands/view-categories'
import { readViewTags } from './view-tags'
import { drawingElements, indexChecks } from './elements'
import {
  fitToConfirm,
  readViewFits,
  type ViewFitIndex,
  type ViewRef,
  withoutSavedFit,
  withSavedFit,
} from './view-fits'
import {
  elementsGrid,
  issuesGrid,
  LEVEL_FILTER_NAMES,
  LEVEL_FILTERS,
  type LevelFilter,
  levelsGrid,
  linkedSheetsGrid,
  notesGrid,
  type PanelGrid,
  panelEdit,
  sheetsGrid,
  searchPanelRows,
  sortPanelRows,
  tableBodyGrid,
  tablesGrid,
} from './panel-grid'
import {
  addNote,
  confirmAll,
  DRAWING_INDEX_TAB_NAMES,
  DRAWING_INDEX_TABS,
  type DrawingIndexTab,
  eachChange,
  entryRef,
  filterSheetRows,
  filterValueName,
  ignoreCheck,
  type FindingsChange,
  issueRows,
  noteRows,
  recordElement,
  rejectEntry,
  linkedSheetRows,
  removeFindings,
  restoreEntry,
  type RowStatus,
  SHEET_FILTER_NAMES,
  SHEET_FILTERS,
  type SheetFilters,
  sheetFilterChoices,
  sheetRows,
  TABLE_KINDS,
  tableKindName,
  tableRows,
  useAsSchedule,
  elementRows,
} from './panel-model'
import type { DrawingIndexControls, DrawingIndexData, IndexEditOutcome } from './use-drawing-index'
import {
  PROJECT_INDEX_SCOPE_NAMES,
  PROJECT_INDEX_SCOPES,
  type ProjectIndexScope,
  projectIndexPlace,
  projectIndexText,
} from './project-source'
import { isSupersededInRegister } from '../../persistence/project-register'
import type { PageRef } from '../store/types'

/** A place a row shows: a page of a document, at a point in page mm (null: the page). */
export interface DrawingIndexPlace {
  documentId: string
  pageId: string
  atMm: { x: number; y: number } | null
}

/** Re-index's choices: every pass but the title blocks, or some passes (`controls.reindex`). */
export const REINDEX_CHOICES: readonly { label: string; passes?: readonly IndexPass[] }[] = [
  { label: 'All passes' },
  { label: 'Views, grids and levels', passes: ['views', 'grids', 'levels'] },
  { label: 'Grids and levels', passes: ['grids', 'levels'] },
  { label: 'Tables', passes: ['tables'] },
  { label: 'Tags and callouts', passes: ['tags', 'callouts'] },
]

/** The selected row: its tab and key (an entry's `documentId|entryId`, a finding's id). */
export interface DrawingIndexSelection {
  tab: DrawingIndexTab
  key: string
  /** Every selected row (⌘/Ctrl or Shift), `key` among them; absent: `key` alone. */
  keys?: readonly string[]
}

export interface DrawingIndexPanelProps {
  data: DrawingIndexData
  controls: DrawingIndexControls
  /**
   * The steps Undo and Redo would take (`controls.nextStep`): as props, for the history moves
   * without the panel's data or a render of the panel saying so.
   */
  undoLabel: string | null
  redoLabel: string | null
  /** The followed PDF (Add note's scope). */
  documentId: string | null
  /** Its page in view, read when used: the panel does not render with each page passed. */
  pageId(): string | null
  /** The page in view has a document of its own to add a note to (Add note is offered). */
  notePage: boolean
  /**
   * The followed tab's store's reference to one of its pages (`SheetStore.refOf`): its real
   * document (a sheet file on a project's sheets tab); absent: `documentId` names it.
   */
  refOf?(pageId: string): PageRef | null
  /**
   * The documents the followed view's pages are indexed in (a project tab's sheet files,
   * `viewDocumentIds`); absent: `documentId` itself.
   */
  viewDocumentIds?: readonly string[]
  tab: DrawingIndexTab
  onTab(tab: DrawingIndexTab): void
  selection: DrawingIndexSelection | null
  onSelect(selection: DrawingIndexSelection | null): void
  /** Goes to a row's place (the active tab's page, or the member's tab opened at it). */
  onShow(place: DrawingIndexPlace): void
  /** View › Show drawing index: the page overlay. */
  overlay: boolean
  onToggleOverlay(): void
  confirm(options: {
    title: string
    description: string
    confirmText: string
    alternateText?: string
    destructive?: boolean
  }): Promise<ConfirmResult>
  onMessage(message: string): void
  /** What went right (a toast that is no error); `onMessage` when absent. */
  onNotice?(message: string): void
  /**
   * Take off from schedules…: the planners of what the open PDF's schedules can take off, for its
   * dialog; rejects with the refusal. Absent: no button.
   */
  onOpenScheduleTakeoff?(documentId: string): Promise<ScheduleTakeoffHost>
  /** Review on sheet: the dialog's run and ticked marks. Absent: no button. */
  onReviewSchedules?(
    documentId: string,
    run: ScheduleTakeoffRun,
    marks: ReadonlySet<string>,
    back: TakeoffReviewBack,
  ): void
  /** Back to list: opens the dialog on this; `onScheduleTakeoffReopened` when it has. */
  reopenScheduleTakeoff?: TakeoffReviewBack | null
  onScheduleTakeoffReopened?(): void
  /** Pick fit…: the two-point pick of a view's fit. Absent: no button. */
  onPickFit?(view: ViewRef): void
  /**
   * Add takeoff categories…: the sets by view and the areas' zones planned for the followed PDF,
   * applied to it as one step; what was done (or the refusal). Absent: no button.
   */
  onTakeoffCategories?(
    documentId: string,
    input: TakeoffCategoriesInput,
  ): Promise<{ message: string; error?: true }>
  /** What `onTakeoffCategories` would do, changing nothing; rejects with the refusal. */
  onPlanTakeoffCategories?(
    documentId: string,
    input: TakeoffCategoriesInput,
  ): Promise<TakeoffCategoriesPlan>
  /** Level stack…: areas and the level stack. Absent: no button. */
  onOpenLevelStack?(): void
}

// The header over the tab's tables, each scrolling itself (as the Markups List and the Summary).
const LIST_CLASS = 'drawing-index absolute inset-0 flex flex-col bg-background text-sm'

const place = (row: {
  documentId: string
  pageId: string | null
  atMm: { x: number; y: number } | null
}): DrawingIndexPlace | null =>
  row.documentId && row.pageId
    ? { documentId: row.documentId, pageId: row.pageId, atMm: row.atMm }
    : null

/**
 * Under `memo`: the app passes kept handlers and reads the page in view when it is used, so the
 * panel and its grid's rows render for what they show, not with every render of the app.
 */
export const DrawingIndexPanel = memo(function DrawingIndexPanel(props: DrawingIndexPanelProps) {
  const { data, controls, undoLabel, redoLabel, tab, selection } = props
  const { startDrag } = useDragSource()
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set())
  const toggleExpanded = useCallback(
    (row: GridRow) =>
      setExpanded((last) => {
        const next = new Set(last)
        if (next.has(row.id)) next.delete(row.id)
        else next.add(row.id)
        return next
      }),
    [],
  )
  const [busy, setBusy] = useState(false)
  // Add takeoff categories… is open, from this page.
  const [categoriesFrom, setCategoriesFrom] = useState<{ pageId: string | null } | null>(null)
  const [schedulesFrom, setSchedulesFrom] = useState<{
    pageId: string | null
    initial?: TakeoffReviewBack
  } | null>(null)
  const reopenSchedules = props.reopenScheduleTakeoff
  useEffect(() => {
    if (!reopenSchedules) return
    setSchedulesFrom({ pageId: props.pageId(), initial: reopenSchedules })
    props.onScheduleTakeoffReopened?.()
  }, [reopenSchedules])
  // The Go to button runs as a plain click, which goes already: the go-to runs once.
  const [goToOnce] = useState(rowActionOnce)
  // Each table's sort by a header click (TE5): for the session, as the tables kept none before.
  const [sorts, setSorts] = useState<Readonly<Record<string, Sort>>>({})
  // Each table's search text, for the session too.
  const [searches, setSearches] = useState<Readonly<Record<string, string>>>({})
  // On a project tab rows name sheets (SR18): no PDF column.
  const several = data.documents.length > 1 && !data.project
  const project = data.project
  /** A row's place, through the project tab on a project's sheets tab (SR18). */
  const onTab = (shown: DrawingIndexPlace): DrawingIndexPlace =>
    project ? projectIndexPlace(shown, project.tabId, data.set?.sheets) : shown

  // The view tags: read with the project's register, members and the aspect list in force.
  const userAspects = useDrawingTags()
  const aspects = aspectListFor(userAspects)
  const register = data.set?.sheets
  const members = data.set?.members
  // The project level list: the saved levels with the index's proposals.
  const savedLevels = data.set?.levels
  const rejectedLevels = data.set?.rejectedLevels
  const levelShifts = data.set?.levelShifts
  // From the worker (LR17); on this thread only where no worker reaches the store.
  const workerLevels = data.levels
  const inWorker = workerLevels !== undefined
  const levelList = useMemo(
    () =>
      inWorker
        ? (workerLevels?.list ?? EMPTY_LEVEL_LIST)
        : readLevelList(data.documents, {
            findings: data.findings,
            register,
            members,
            aspects,
            levels: savedLevels,
            rejectedLevels,
            levelShifts,
          }),
    [
      inWorker,
      workerLevels,
      data.documents,
      data.findings,
      register,
      members,
      aspects,
      savedLevels,
      rejectedLevels,
      levelShifts,
    ],
  )
  // Which levels the Levels tab shows: every one but the rejected, until another is chosen.
  const [levelFilter, setLevelFilter] = useState<LevelFilter>('open')
  // Merge into… on the selected levels (LM4): their ids and the level offered to stay (LM1).
  const [merging, setMerging] = useState<{ ids: string[]; preselected: string | null } | null>(null)
  const allSheets = useMemo(
    () =>
      sheetRows(data.sheetDocuments, data.findings, {
        register,
        members,
        aspects,
        levels: levelList.levels,
        levelShifts,
      }),
    [data.sheetDocuments, data.findings, register, members, aspects, levelList, levelShifts],
  )
  // Each plan view's fit to the project grid.
  const fits = useMemo(
    () =>
      inWorker
        ? (workerLevels?.fits ?? EMPTY_FITS)
        : readViewFits(data.documents, { findings: data.findings, grid: data.set?.grid, register }),
    [inWorker, workerLevels, data.documents, data.findings, data.set?.grid, register],
  )
  const [filters, setFilters] = useState<SheetFilters>({})
  const filterChoices = useMemo(() => sheetFilterChoices(allSheets), [allSheets])
  const sheets = useMemo(() => filterSheetRows(allSheets, filters), [allSheets, filters])
  const viewFiltered = SHEET_FILTERS.some(
    (filter) => filter !== 'discipline' && filters[filter] !== undefined,
  )
  const tables = useMemo(
    () => tableRows(data.documents, data.findings),
    [data.documents, data.findings],
  )
  // The elements and checks of the schedules, tags and shapes.
  const drawn = useMemo(
    () => drawingElements(data.documents, data.findings),
    [data.documents, data.findings],
  )
  const indexed = useMemo(
    () => indexChecks(data.documents, data.findings, undefined, drawn),
    [data.documents, data.findings, drawn],
  )
  // The checks of levels and grids across the set.
  const savedGrid = data.set?.grid
  const checks = useMemo(
    () => [
      ...indexed,
      ...(inWorker
        ? (workerLevels?.checks ?? [])
        : levelChecks(data.documents, {
            findings: data.findings,
            register,
            members,
            aspects,
            levels: savedLevels,
            rejectedLevels,
            levelShifts,
            grid: savedGrid,
          })),
    ],
    [
      indexed,
      inWorker,
      workerLevels,
      data.documents,
      data.findings,
      register,
      members,
      aspects,
      savedLevels,
      rejectedLevels,
      levelShifts,
      savedGrid,
    ],
  )
  const elements = useMemo(
    () => elementRows(data.documents, data.findings, drawn),
    [data.documents, data.findings, drawn],
  )
  const notes = useMemo(
    () => noteRows(data.documents, data.findings),
    [data.documents, data.findings],
  )
  const issues = useMemo(
    () => issueRows(data.documents, data.findings, data.attachments, checks),
    [data.documents, data.findings, data.attachments, checks],
  )
  // Sheets linked to sheets.
  const linked = useMemo(
    () => linkedSheetRows(data.documents, sheetToSheetLinks(data.set?.sheetLinks)),
    [data.documents, data.set?.sheetLinks],
  )
  // TFI9: the button shows when a kind found has a recipe that takes off.
  const canTakeOff = useMemo(() => anyScheduleKindOffered(drawn), [drawn])
  const counts: Record<DrawingIndexTab, number> = {
    sheets: sheets.length,
    levels: levelList.levels.length,
    links: linked.length,
    tables: tables.length,
    elements: elements.length,
    notes: notes.length,
    issues: issues.length,
  }
  const selectedKey = selection?.tab === tab ? selection.key : null
  const selectedKeys = selection?.tab === tab ? (selection.keys ?? [selection.key]) : NO_KEYS
  /** The selected rows of a table, in the order selected. */
  const chosenRows = <T,>(grid: PanelGrid<T>): T[] =>
    selectedKeys.flatMap((key) => {
      const row = grid.byId.get(key)
      return row === undefined ? [] : [row]
    })
  // The tables on the grid, kept while their rows stand so the grids render only changes.
  const sheetsTable = useMemo(
    () =>
      sheetsGrid(sheets, {
        several,
        expanded,
        selectedKey,
        aspects,
        expandAll: viewFiltered,
        fits,
      }),
    [sheets, several, expanded, selectedKey, aspects, viewFiltered, fits],
  )
  const levelsTable = useMemo(
    () => levelsGrid(levelList, { several, expanded, selectedKey, aspects, filter: levelFilter }),
    [levelList, several, expanded, selectedKey, aspects, levelFilter],
  )
  const linkedTable = useMemo(() => linkedSheetsGrid(linked), [linked])
  const tablesTable = useMemo(
    () => tablesGrid(tables, { several, selectedKey }),
    [tables, several, selectedKey],
  )
  const chosenTable = selectedKey ? tablesTable.byId.get(selectedKey) : undefined
  const bodyTable = useMemo(() => chosenTable && tableBodyGrid(chosenTable), [chosenTable])
  const elementsTable = useMemo(() => elementsGrid(elements, { several }), [elements, several])
  const notesTable = useMemo(() => notesGrid(notes), [notes])
  const issuesTable = useMemo(() => issuesGrid(issues, { several }), [issues, several])

  /** Runs one edit of the findings; offers a project set first for a PDF in no set (Q5). */
  const edit = (
    label: string,
    change: (findings: readonly SetFinding[]) => FindingsChange,
  ): Promise<boolean> => editWith(() => controls.edit(label, change))
  /** Runs one edit of the project (`run`, again after a project set is made for it, Q5). */
  const editWith = async (run: () => Promise<IndexEditOutcome>): Promise<boolean> => {
    setBusy(true)
    try {
      let outcome = await run()
      if (!outcome.ok && 'needsSet' in outcome) {
        const answer = await props.confirm({
          title: 'Make a project',
          description: `Findings are kept in a project, so there is one home for what is confirmed about the drawings. Make “${outcome.needsSet}” holding this PDF?`,
          confirmText: 'Make project',
        })
        if (answer !== true) return false
        const refusal = await controls.makeSet()
        if (refusal) {
          props.onMessage(refusal)
          return false
        }
        outcome = await run()
      }
      if (!outcome.ok) {
        props.onMessage('reason' in outcome ? outcome.reason : 'The project could not be changed.')
        return false
      }
      return true
    } finally {
      setBusy(false)
    }
  }

  /** Re-attaches findings in one edit of the set (`controls.reattach`). */
  const reattach = async (ids: readonly string[]) => {
    setBusy(true)
    try {
      const refusal = await controls.reattach(ids)
      if (refusal) props.onMessage(refusal)
    } finally {
      setBusy(false)
    }
  }

  // ── Header: index state, analyze, overlay, undo ──────────────────────────────────────────
  const followed = data.documents.find((index) => index.documentId === props.documentId)
  const job = data.job
  const running = job?.state === 'running'
  const indexText = !data.available
    ? 'The drawing index is not available here.'
    : project
      ? projectIndexText(project, job, data.loading)
      : !props.documentId
        ? 'Open a PDF first.'
        : running
          ? `Indexing ${job.done} of ${job.total} pages…`
          : followed
            ? followed.state === 'current'
              ? `${followed.pageCount} of ${followed.pageCount} pages indexed`
              : followed.state === 'partial'
                ? `${followed.indexedPages} of ${followed.pageCount} pages indexed`
                : job?.state === 'not-a-drawing-set'
                  ? 'Not indexed on open: few title blocks were found.'
                  : job?.state === 'no-text-layer'
                    ? 'Not indexed on open: the pages have no text (outlined, flattened or scanned).'
                    : 'Not indexed yet.'
            : data.loading
              ? 'Reading the index…'
              : 'Not indexed yet.'
  const agentIds = (rows: readonly { agentFindingIds: string[] }[]) =>
    rows.flatMap((row) => row.agentFindingIds)
  const shownAgentIds = agentIds(
    tab === 'sheets'
      ? [...sheets, ...sheets.flatMap((row) => row.views)]
      : tab === 'links' || tab === 'levels'
        ? []
        : tab === 'tables'
          ? tables
          : tab === 'elements'
            ? elements
            : tab === 'notes'
              ? notes
              : issues,
  )

  const header = (
    <TileToolbar data-drawing-index-header>
      <div role="group" aria-label="Drawing index tab" className="flex shrink-0">
        {DRAWING_INDEX_TABS.map((each) => (
          <Button
            key={each}
            aria-pressed={tab === each}
            className="first:border-l-0!"
            data-drawing-index-tab={each}
            onClick={() => props.onTab(each)}
          >
            {DRAWING_INDEX_TAB_NAMES[each]}
            {counts[each] ? ` (${counts[each]})` : ''}
          </Button>
        ))}
      </div>
      <span
        className="min-w-0 flex-1 truncate border-l border-border px-2 leading-[29px] text-muted-foreground"
        data-drawing-index-state
      >
        {indexText}
      </span>
      {running ? (
        <Button onClick={() => controls.cancel()}>
          <Square />
          Cancel
        </Button>
      ) : (
        <Button
          disabled={!data.available || !props.documentId}
          onClick={() =>
            void controls.analyze().then((refusal) => refusal && props.onMessage(refusal))
          }
        >
          <Play />
          Analyze
        </Button>
      )}
      <Button
        aria-pressed={props.overlay}
        aria-label="Show drawing index on the page"
        onClick={props.onToggleOverlay}
      >
        <Eye />
        On page
      </Button>
      <Button
        disabled={!undoLabel || busy}
        aria-label={undoLabel ? `Undo ${undoLabel}` : 'Undo'}
        onClick={() => void controls.undo().then((refusal) => refusal && props.onMessage(refusal))}
      >
        <Undo2 />
        Undo
      </Button>
      {redoLabel && (
        <Button
          disabled={busy}
          aria-label={`Redo ${redoLabel}`}
          onClick={() =>
            void controls.undo(true).then((refusal) => refusal && props.onMessage(refusal))
          }
        >
          <RotateCcw />
          Redo
        </Button>
      )}
    </TileToolbar>
  )

  // ── The selected rows' actions ───────────────────────────────────────────────────────────
  /** An action's label, with how many rows it acts on when several are selected. */
  const counted = (label: string, count: number) =>
    selectedKeys.length > 1 && count ? `${label} (${count})` : label
  const confirmButton = (ids: readonly string[], label = 'Confirm') => (
    <Button
      size="xs"
      disabled={!ids.length || busy}
      onClick={() =>
        void edit(ids.length > 1 ? 'Confirm findings' : 'Confirm finding', (findings) =>
          confirmAll(findings, ids),
        )
      }
    >
      <Check />
      {counted(label, ids.length)}
    </Button>
  )
  const confirmAllButton = (
    <Button
      size="xs"
      disabled={!shownAgentIds.length || busy}
      onClick={() =>
        void edit('Confirm findings', (findings) => confirmAll(findings, shownAgentIds))
      }
    >
      <CheckCheck />
      {shownAgentIds.length ? `Confirm all (${shownAgentIds.length})` : 'Confirm all'}
    </Button>
  )
  /** Reject on the rows not rejected; Restore when every row is. */
  const rejectButton = (
    rows: readonly {
      documentId: string
      entryId: string
      status: RowStatus
      ref: FindingEntryRef
    }[],
  ) => {
    const open = rows.filter((row) => row.status !== 'rejected')
    return open.length ? (
      <Button
        size="xs"
        disabled={busy}
        onClick={() =>
          void edit(open.length > 1 ? 'Reject entries' : 'Reject entry', (findings) =>
            eachChange(findings, open, (next, row) => rejectEntry(next, row.ref)),
          )
        }
      >
        <X />
        {counted('Reject', open.length)}
      </Button>
    ) : (
      <Button
        size="xs"
        disabled={busy || !rows.length}
        onClick={() =>
          void edit(rows.length > 1 ? 'Restore entries' : 'Restore entry', (findings) =>
            eachChange(findings, rows, (next, row) =>
              restoreEntry(next, row.documentId, row.entryId),
            ),
          )
        }
      >
        <RotateCcw />
        {counted('Restore', rows.length)}
      </Button>
    )
  }
  const deleteButton = (ids: readonly string[], label = 'Delete') => (
    <Button
      size="xs"
      variant="destructive"
      disabled={!ids.length || busy}
      onClick={() =>
        void edit(ids.length > 1 ? 'Delete findings' : 'Delete finding', (findings) =>
          removeFindings(findings, ids),
        )
      }
    >
      <Trash2 />
      {counted(label, ids.length)}
    </Button>
  )

  const notice = (message: string) => (props.onNotice ?? props.onMessage)(message)
  /**
   * Re-index on the selected sheets and views (their pages, each once): read again for the passes
   * chosen, current or not (`controls.reindex`).
   */
  const reindexMenu = (pages: readonly { documentId: string; pageId: string }[]) => {
    const unique = [
      ...new Map(pages.map((page) => [`${page.documentId}|${page.pageId}`, page])).values(),
    ]
    const run = async (passes?: readonly IndexPass[]) => {
      const refusal = await controls.reindex(unique, passes)
      if (refusal) props.onMessage(refusal)
      else notice(`Re-indexing ${unique.length === 1 ? 'the sheet' : `${unique.length} sheets`}…`)
    }
    return (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            size="xs"
            disabled={busy || !unique.length}
            title="Read the selected sheets again, even where they are indexed"
            data-testid="drawing-index-reindex"
          >
            <RefreshCw />
            {unique.length > 1 ? `Re-index (${unique.length})` : 'Re-index'}
            <ChevronDown />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          {REINDEX_CHOICES.map((choice) => (
            <DropdownMenuItem key={choice.label} onSelect={() => void run(choice.passes)}>
              {choice.label}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    )
  }
  /** Runs a step that reports what it did (Find linked sheets). */
  const step = async (run: () => Promise<{ message: string; error?: true }>) => {
    setBusy(true)
    try {
      const done = await run()
      if (done.error) props.onMessage(done.message)
      else notice(done.message)
    } finally {
      setBusy(false)
    }
  }
  const editLinks = async (label: string, ids: readonly string[], remove: boolean) => {
    setBusy(true)
    try {
      const refusal = await controls.editSheetLinks(label, (links) =>
        remove
          ? links.filter((link) => !ids.includes(link.id))
          : links.map((link) =>
              ids.includes(link.id) ? { ...link, confirmed: true as const } : link,
            ),
      )
      if (refusal) props.onMessage(refusal)
    } finally {
      setBusy(false)
    }
  }

  const select = (key: string | null) => props.onSelect(key ? { tab, key } : null)
  /**
   * A click (or an arrow) on a row: selects it alone and goes to its place; ⌘/Ctrl toggles it in
   * the selection and Shift extends the selection to it from the anchor (`nextRowSelection`,
   * over the rows as sorted), neither going. The row's Go to button (`rowAction`, on rows with a
   * place) selects it and goes there too.
   */
  const activate = <T,>(
    grid: PanelGrid<T>,
    testId: string,
    placeOf: (id: string) => DrawingIndexPlace | null | undefined,
  ): {
    onActivateRow(row: GridRow, modifiers: GridRowModifiers): void
    rowAction: GridRowAction
  } => ({
    onActivateRow: (row, modifiers) => {
      const shown = placeOf(row.id)
      if (shown === undefined) return
      if (modifiers.toggle || modifiers.shift) {
        const found = searchPanelRows(grid.rows, grid.columns, searches[testId] ?? '')
        const order = sortPanelRows(found, grid.columns, sorts[testId])
          .map((each) => each.id)
          .filter((id) => grid.byId.has(id))
        const next = nextRowSelection(
          order,
          { selected: selectedKeys, anchorId: selectedKey },
          row.id,
          modifiers,
        )
        const anchor =
          next.anchorId && next.selected.includes(next.anchorId)
            ? next.anchorId
            : next.selected.at(-1)
        return props.onSelect(anchor ? { tab, key: anchor, keys: next.selected } : null)
      }
      select(row.id)
      if (!shown) return
      props.onShow(onTab(shown))
      goToOnce.did(row.id)
    },
    rowAction: {
      label: 'Go to',
      has: (row) => !!placeOf(row.id),
      onActivate: (row) => {
        const shown = placeOf(row.id)
        if (shown) goToOnce.run(row.id, () => props.onShow(onTab(shown)))
      },
    },
  })
  /**
   * Runs one grid edit of a table as one step of the set (TE4). A view's aspect set by hand then
   * offers its title's phrase to the aspect list (LG13), so the next sets read it.
   */
  const applyEdit = <T,>(grid: PanelGrid<T>, gridEdit: GridEdit) => {
    const step = panelEdit(grid, gridEdit)
    if ('refusal' in step) return { ok: false as const, reason: step.refusal }
    const { learn } = step
    void edit(step.label, step.change).then(async (done) => {
      if (!done || !learn) return
      const name = aspectName(learn.aspect, aspects)
      const answer = await props.confirm({
        title: 'Learn this title',
        description: `Also tag titles with “${learn.phrase}” as ${name}? The aspect list is in Settings › PDF › Drawing tags.`,
        confirmText: 'Add',
      })
      if (answer !== true) return
      const refusal = drawingTagsStore().addWord(learn.aspect, learn.phrase)
      if (refusal) props.onMessage(refusal)
      else notice(`Titles with “${learn.phrase}” now read as ${name}.`)
    })
    return { ok: true as const }
  }
  /** The Sheets tab's filter chips: one menu per tag with values among the sheets. */
  const filterChips = SHEET_FILTERS.filter(
    (filter) => filterChoices[filter].length > 1 || filters[filter] !== undefined,
  ).map((filter) => {
    const chosen = filters[filter]
    const label = SHEET_FILTER_NAMES[filter]
    const set = (value: string | undefined) =>
      setFilters((last) => {
        const next = { ...last }
        if (value === undefined) delete next[filter]
        else next[filter] = value
        return next
      })
    return (
      <SearchMenu
        key={filter}
        label={`Filter by ${label.toLowerCase()}`}
        noun={`${label.toLowerCase()} values`}
        options={filterChoices[filter].map((value) => ({
          id: value,
          name: filterValueName(filter, value, aspects),
          checked: value === chosen,
        }))}
        all={{ label: 'All', checked: chosen === undefined, onAll: () => set(undefined) }}
        onPick={set}
        trigger={
          <Button
            size="xs"
            aria-label={`Filter by ${label.toLowerCase()}`}
            aria-pressed={chosen !== undefined}
            data-sheet-filter={filter}
          >
            {chosen === undefined ? label : `${label}: ${filterValueName(filter, chosen, aspects)}`}
            <ChevronDown />
          </Button>
        }
      />
    )
  })
  /** The Sheets tab's scope (`scopedSheets`): the project, the tab's filter or the page in view. */
  const scopeMenu = project && (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          size="xs"
          aria-label="Sheets the drawing index shows"
          aria-pressed={project.scope !== 'project'}
          data-drawing-index-scope-menu
        >
          {`Show: ${PROJECT_INDEX_SCOPE_NAMES[project.scope]}`}
          <ChevronDown />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        <DropdownMenuRadioGroup
          value={project.scope}
          onValueChange={(value) => controls.setScope(value as ProjectIndexScope)}
        >
          {PROJECT_INDEX_SCOPES.map((each) => (
            <DropdownMenuRadioItem key={each} value={each}>
              {PROJECT_INDEX_SCOPE_NAMES[each]}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
  const undo = (redo: boolean) =>
    void controls.undo(redo).then((refusal) => refusal && props.onMessage(refusal))
  const tableProps = {
    selectedKey,
    selectedKeys,
    busy,
    sorts,
    onSort: (id: string, sort: Sort) => setSorts((last) => ({ ...last, [id]: sort })),
    searches,
    onSearch: (id: string, query: string) => setSearches((last) => ({ ...last, [id]: query })),
    onUndo: undo,
    onMessage: props.onMessage,
  }

  let table: ReactNode = null
  let actions: ReactNode = null
  let beside: ReactNode = null
  const emptyIndex = !data.available
    ? 'The drawing index is not available here.'
    : !props.documentId
      ? 'Open a PDF first.'
      : data.loading && !data.documents.length
        ? 'Reading the index…'
        : running
          ? 'Indexing… the sheets show as soon as they are read.'
          : project
            ? project.shown
              ? 'Not indexed yet. Analyze to index the project’s sheets.'
              : 'No sheets here: the project has no drawing sheets in this view.'
            : 'Not indexed yet. Analyze the PDF to find its sheets, views and tables.'

  if (tab === 'levels') {
    // The project level list: Confirm all is one step of the project, decided on the project as it
    // is saved (its findings, register and levels then).
    const grid = levelsTable
    const pending =
      levelList.levels.filter((level) => level.status !== 'confirmed').length +
      // A typical floor once, though it is listed at each of its levels (LG19).
      new Set(
        levelList.levels
          .flatMap((level) => level.views)
          .filter((view) => !view.confirmed)
          .map((view) => view.key),
      ).size
    // Add takeoff categories…: planned on the followed PDF's index with the list as it shows; SG-6:
    // on a project tab, the indexes of its pages' sheet files.
    const followed = new Set(props.viewDocumentIds ?? (props.documentId ? [props.documentId] : []))
    const followedIndexes = data.documents.filter((index) => followed.has(index.documentId))
    const takeoffCategoriesInput = (
      pageIds: readonly string[],
      partial: boolean,
    ): TakeoffCategoriesInput => {
      const scoped = new Set(pageIds)
      const tags = readViewTags(data.documents, {
        findings: data.findings,
        register,
        members,
        aspects,
        levels: levelList.levels,
        levelShifts,
      })
      return {
        categories: viewCategoryPlans(followedIndexes, {
          tags,
          levels: levelList.levels,
          aspects,
          pageIds: scoped,
          onlyLevelsInUse: partial,
        }),
        areas: areaZonePlans(followedIndexes, data.set?.areas ?? [], {
          fits,
          tags,
          pageIds: scoped,
        }),
        areasSetName: AREAS_SET_NAME,
        scopePageIds: pageIds,
      }
    }
    // Confirm on the selected rows: a level with its views, or views alone.
    const chosenKeys = new Set(selectedKeys)
    const chosenPending = levelRowsToConfirm(levelList, chosenKeys)
    /** Confirm all (`keys` null) or Confirm on the selected rows. */
    /** The project's level list as saved now, inside the edit that changes it. */
    const projectList = (project: ProjectDocument) =>
      levelListOfProject(data.documents, project, aspects)
    const confirmLevels = async (keys: ReadonlySet<string> | null) => {
      // A shift detected and not fixed asks first (LR16), read here so a render does not pay for it.
      const set = data.set
      const names =
        keys &&
        levelList.levels
          .filter(
            (level) =>
              keys.has(levelRowKey(level.id)) || level.views.some((view) => keys.has(view.key)),
          )
          .flatMap((level) => [level.name, ...level.aliases])
      const go = await confirmPastShifts(
        props.confirm,
        set ? levelShiftNotices(set, data.documents) : [],
        names,
        (issueId) => {
          if (
            set &&
            !requestProjectDialog({ projectId: set.documentId, dialog: 'revision-links', issueId })
          )
            props.onMessage('Check revision links cannot be opened here.')
        },
      )
      if (!go) return
      const done: { confirmed?: { levels: number; views: number; links: number } } = {}
      const saved = await editWith(() =>
        controls.editLevels(keys ? 'Confirm selected levels' : 'Confirm levels', (project) => {
          const change = confirmLevelRows(project, projectList(project), keys)
          if (!('refusal' in change)) done.confirmed = change.confirmed
          return change
        }),
      )
      const counts = done.confirmed
      if (saved && counts)
        notice(
          `Confirmed ${counts.levels} level${counts.levels === 1 ? '' : 's'}, ${counts.views} view level${counts.views === 1 ? '' : 's'} and ${counts.links} link${counts.links === 1 ? '' : 's'}.`,
        )
    }
    // Reject on the selected levels not rejected yet; Restore on the rejected ones.
    const toReject = levelList.levels.filter((level) => chosenKeys.has(levelRowKey(level.id)))
    const toRestore = levelList.rejected.filter((level) => chosenKeys.has(levelRowKey(level.id)))
    const rejectLevels = (restore: boolean) =>
      void editWith(() =>
        controls.editLevels(
          restore
            ? toRestore.length > 1
              ? 'Restore levels'
              : 'Restore level'
            : toReject.length > 1
              ? 'Reject levels'
              : 'Reject level',
          (project) =>
            restore
              ? restoreLevelRows(project, chosenKeys)
              : rejectLevelRows(project, projectList(project), chosenKeys),
        ),
      ).then((saved) => {
        const count = restore ? toRestore.length : toReject.length
        if (saved)
          notice(
            restore
              ? `Restored ${count} level${count === 1 ? '' : 's'}: proposed from the drawings again.`
              : `Rejected ${count} level${count === 1 ? '' : 's'}: no longer proposed. Show Rejected to restore.`,
          )
      })
    // Merge into… on two or more selected levels (LM1, LM4), saved or proposed.
    const mergeLevels = (into: string, ids: readonly string[]) =>
      void editWith(() => {
        const done: { text?: string } = {}
        return controls
          .editLevels('Merge levels', (project) => {
            const change = mergeLevelRows(project, projectList(project), { into, levels: ids })
            if (!('refusal' in change) && change.merge) {
              const { into: name, levelNames, moved, conflicts } = change.merge
              done.text = [
                `Merged ${levelNames.join(', ')} into ${name}${moved ? ` (${moved} view level${moved === 1 ? '' : 's'} moved)` : ''}. Undo, or Unmerge in Edit levels, takes ${levelNames.length === 1 ? 'it' : 'them'} back.`,
                ...conflicts,
              ].join(' ')
            }
            return change
          })
          .then((outcome) => {
            if (outcome.ok && done.text) notice(done.text)
            return outcome
          })
      })
    const mergeChoices = merging
      ? merging.ids.flatMap((id) => {
          const level = levelList.levels.find((each) => each.id === id)
          if (!level) return []
          const counts = new Map<string, number>()
          for (const view of level.views)
            counts.set(
              view.discipline ?? 'other',
              (counts.get(view.discipline ?? 'other') ?? 0) + 1,
            )
          const holds = [...counts]
            .map(
              ([discipline, count]) =>
                `${isSetDiscipline(discipline) ? SET_DISCIPLINE_LABELS[discipline] : discipline}: ${count} view${count === 1 ? '' : 's'}`,
            )
            .join(', ')
          return [{ id, name: level.name, aliases: level.aliases, ...(holds && { holds }) }]
        })
      : null
    table = (
      <PanelTable
        {...tableProps}
        grid={grid}
        title="Levels"
        label="Drawing index levels"
        testId="drawing-index-levels"
        searchPlaceholder="Search levels"
        emptyText={
          workerLevels === null
            ? 'Reading the index…'
            : allSheets.length
              ? 'No levels: no plan view names a level, and no section or level table is read.'
              : emptyIndex
        }
        controls={
          <>
            {selectedKeys.length > 0 && (
              <Button
                size="xs"
                disabled={busy || !chosenPending}
                data-testid="drawing-index-confirm-selected-levels"
                onClick={() => void confirmLevels(chosenKeys)}
              >
                <Check />
                {counted('Confirm', chosenPending)}
              </Button>
            )}
            {toReject.length > 0 && (
              <Button
                size="xs"
                disabled={busy}
                data-testid="drawing-index-reject-levels"
                onClick={() => rejectLevels(false)}
              >
                <X />
                {counted('Reject', toReject.length)}
              </Button>
            )}
            {toReject.length > 1 && (
              <Button
                size="xs"
                disabled={busy}
                data-testid="drawing-index-merge-levels"
                title="Merge the selected levels into one: one floor named two ways (B8 and P8)"
                onClick={() => {
                  const ids = toReject.map((level) => level.id)
                  setMerging({
                    ids,
                    preselected: listNewestLevelId(data.set ?? {}, levelList, ids),
                  })
                }}
              >
                <Merge />
                Merge into…
              </Button>
            )}
            <LevelMergeDialog
              levels={mergeChoices}
              preselected={merging?.preselected ?? null}
              onCancel={() => setMerging(null)}
              onMerge={(into) => {
                const ids = merging?.ids ?? []
                setMerging(null)
                mergeLevels(into, ids)
              }}
            />
            {toRestore.length > 0 && (
              <Button
                size="xs"
                disabled={busy}
                data-testid="drawing-index-restore-levels"
                onClick={() => rejectLevels(true)}
              >
                <RotateCcw />
                {counted('Restore', toRestore.length)}
              </Button>
            )}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  size="xs"
                  aria-label="Show levels"
                  aria-pressed={levelFilter !== 'open'}
                  data-testid="drawing-index-level-filter"
                >
                  {`Show: ${LEVEL_FILTER_NAMES[levelFilter]}`}
                  <ChevronDown />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {LEVEL_FILTERS.map((filter) => (
                  <DropdownMenuItem key={filter} onSelect={() => setLevelFilter(filter)}>
                    {LEVEL_FILTER_NAMES[filter]}
                    {filter === 'rejected' && levelList.rejected.length
                      ? ` (${levelList.rejected.length})`
                      : ''}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
            <IconButton
              size="xs"
              variant="outline"
              wrap
              disabled={busy || !pending}
              tooltip="Saves every level as confirmed, with each view’s level and the links between views of a level"
              {...(pending ? {} : { disabledReason: 'Every level is confirmed.' })}
              data-testid="drawing-index-confirm-levels"
              onClick={() => void confirmLevels(null)}
            >
              <CheckCheck />
              {pending ? `Confirm all (${pending})` : 'Confirm all'}
            </IconButton>
            {props.onTakeoffCategories && props.onPlanTakeoffCategories && (
              <Button
                size="xs"
                disabled={
                  busy || !props.documentId || !followedIndexes.length || !levelList.levels.length
                }
                title="Level, Aspect and Discipline categories by view, and the project’s areas as zones, in the takeoff"
                data-testid="drawing-index-takeoff-categories"
                onClick={() => setCategoriesFrom({ pageId: props.pageId() })}
              >
                <Tags />
                Add takeoff categories…
              </Button>
            )}
            {categoriesFrom &&
              props.documentId &&
              props.onTakeoffCategories &&
              props.onPlanTakeoffCategories && (
                <TakeoffCategoriesDialog
                  onClose={() => setCategoriesFrom(null)}
                  currentPageId={categoriesFrom.pageId}
                  fallbackPageIds={followedIndexes.flatMap((index) =>
                    (index.sheets ?? []).map((sheet) => sheet.pageId),
                  )}
                  generalName={aspectName(GENERAL_ASPECT, aspects)}
                  inputFor={takeoffCategoriesInput}
                  plan={(input) => props.onPlanTakeoffCategories!(props.documentId!, input)}
                  apply={(input) => props.onTakeoffCategories!(props.documentId!, input)}
                  onNotice={notice}
                />
              )}
            {data.set && (
              <Button
                size="xs"
                disabled={busy}
                onClick={() => {
                  if (!requestProjectDialog({ projectId: data.set!.documentId, dialog: 'levels' }))
                    props.onMessage('Levels and grids is in the project’s settings.')
                }}
              >
                <Layers />
                Edit levels
              </Button>
            )}
            {props.onOpenLevelStack && (
              <Button
                size="xs"
                disabled={busy || !levelList.levels.length}
                data-testid="drawing-index-level-stack"
                onClick={() => props.onOpenLevelStack?.()}
              >
                <Layers />
                Level stack…
              </Button>
            )}
          </>
        }
        {...activate(grid, 'drawing-index-levels', (id) => {
          const row = grid.byId.get(id)
          if (!row) return undefined
          // A level goes to a plan it was read from: one on the page in view's document first (its
          // real document), then one at its sheet's current revision.
          const pageId = props.pageId()
          const here = pageId ? props.refOf?.(pageId)?.documentId : props.documentId
          const current = (each: { documentId: string; pageId: string }) =>
            !isSupersededInRegister(data.set?.sheets, each.documentId, each.pageId)
          const view =
            'view' in row
              ? row
              : (row.views.find((each) => each.documentId === (here ?? props.documentId)) ??
                row.views.find(current) ??
                row.views[0])
          return view
            ? {
                documentId: view.documentId,
                pageId: view.pageId,
                atMm: {
                  x: (view.view.boxMm.minX + view.view.boxMm.maxX) / 2,
                  y: (view.view.boxMm.minY + view.view.boxMm.maxY) / 2,
                },
              }
            : null
        })}
        onToggleRow={toggleExpanded}
        onEdit={(gridEdit) => applyEdit(grid, gridEdit)}
      />
    )
  } else if (tab === 'links') {
    // The sheet-to-sheet links: checked by Confirm, like findings.
    const linkedGrid = linkedTable
    const linkedRows = chosenRows(linkedGrid)
    const linkedOpen = linkedRows.filter((row) => !row.confirmed).map((row) => row.link.id)
    const linkedIds = linkedRows.map((row) => row.link.id)
    const unchecked = linked.filter((row) => !row.confirmed).map((row) => row.link.id)
    table = (
      <PanelTable
        {...tableProps}
        grid={linkedGrid}
        title="Linked sheets"
        label="Drawing index linked sheets"
        testId="drawing-index-linked-sheets"
        searchPlaceholder="Search links"
        emptyText="No sheets linked. Find linked sheets ties the halves of a floor to its overall plan by their grids."
        controls={
          <>
            {linkedRows.length > 0 && (
              <>
                <Button
                  size="xs"
                  disabled={busy || !linkedOpen.length}
                  onClick={() =>
                    void editLinks(
                      linkedOpen.length > 1 ? 'Confirm sheet links' : 'Confirm sheet link',
                      linkedOpen,
                      false,
                    )
                  }
                >
                  <Check />
                  {counted('Confirm', linkedOpen.length)}
                </Button>
                <Button
                  size="xs"
                  variant="destructive"
                  disabled={busy}
                  onClick={() =>
                    void editLinks(
                      linkedIds.length > 1 ? 'Remove sheet links' : 'Remove sheet link',
                      linkedIds,
                      true,
                    )
                  }
                >
                  <Trash2 />
                  {counted('Remove', linkedIds.length)}
                </Button>
              </>
            )}
            <Button
              size="xs"
              disabled={busy || !unchecked.length}
              onClick={() => void editLinks('Confirm sheet links', unchecked, false)}
            >
              <CheckCheck />
              {unchecked.length ? `Confirm all (${unchecked.length})` : 'Confirm all'}
            </Button>
            <Button
              size="xs"
              disabled={busy || !data.set || !allSheets.length}
              onClick={() => void step(() => controls.findSheetLinks())}
            >
              <Link2 />
              Find linked sheets
            </Button>
          </>
        }
        {...activate(linkedGrid, 'drawing-index-linked-sheets', (id) => {
          const row = linkedGrid.byId.get(id)
          return row && { documentId: row.documentId, pageId: row.pageId, atMm: null }
        })}
      />
    )
  } else if (tab === 'sheets') {
    const grid = sheetsTable
    const rows = chosenRows(grid)
    const chosen = selectedKey ? grid.byId.get(selectedKey) : undefined
    if (chosen) {
      const isView = 'view' in chosen
      const entries = rows.map((row) => ({
        documentId: row.documentId,
        entryId: row.entryId,
        status: row.status,
        ref: entryRef(row.documentId, {
          pageId: row.pageId!,
          entryId: row.entryId,
          boxMm: 'view' in row ? row.view.boxMm : row.sheet.titleBlockMm,
        }),
      }))
      // A view's fit is one view's: its actions show with that view alone selected.
      const fit =
        isView && rows.length === 1 ? fits.fit(chosen.documentId, chosen.entryId) : undefined
      // Saved on this view's entry (not one kept from an earlier revision).
      const ownFit =
        !!fit?.finding &&
        fit.finding.entry.documentId === fit.documentId &&
        fit.finding.entry.entryId === fit.viewId
      const confirmable = fit ? fitToConfirm(fit) : null
      actions = (
        <>
          {confirmButton(rows.flatMap((row) => row.agentFindingIds))}
          {rejectButton(entries)}
          {reindexMenu(
            rows.flatMap((row) =>
              row.pageId ? [{ documentId: row.documentId, pageId: row.pageId }] : [],
            ),
          )}
          {fit && confirmable && fit.status !== 'saved' && (
            <Button
              size="xs"
              disabled={busy}
              onClick={() =>
                void editWith(() =>
                  controls.editFits('Confirm fit', (project) =>
                    withSavedFit(project, fit, confirmable, fits.grid),
                  ),
                )
              }
            >
              <Check />
              Confirm fit
            </Button>
          )}
          {fit && props.onPickFit && (
            <Button
              size="xs"
              disabled={busy}
              onClick={() => props.onPickFit?.({ documentId: fit.documentId, viewId: fit.viewId })}
            >
              <Crosshair />
              Pick fit…
            </Button>
          )}
          {fit && ownFit && (
            <Button
              size="xs"
              disabled={busy}
              onClick={() =>
                void edit('Clear fit', (findings) => ({
                  findings: withoutSavedFit(findings, fit),
                }))
              }
            >
              <X />
              Clear fit
            </Button>
          )}
        </>
      )
    }
    table = (
      <PanelTable
        {...tableProps}
        grid={grid}
        title="Sheets"
        label="Drawing index sheets"
        testId="drawing-index-sheets"
        searchPlaceholder="Search sheets"
        emptyText={allSheets.length ? 'No sheets match the filters.' : emptyIndex}
        // A sheet or a view dragged onto a detail board becomes a clip.
        onRowPointerDown={(row, event) => {
          const source = boardSourceOfIndexRow(grid.byId, row.id, data.set?.sheets)
          if (source)
            startDrag(event, {
              type: BOARD_CLIP_PAYLOAD,
              ids: [boardClipPayloadId(source)],
              cards: [<DragCard key={row.id} name={source.name ?? 'Page'} />],
            })
        }}
        controls={
          <>
            {scopeMenu}
            {filterChips}
            {actions}
            {confirmAllButton}
          </>
        }
        {...activate(grid, 'drawing-index-sheets', (id) => {
          const row = grid.byId.get(id)
          return row && place(row)
        })}
        onToggleRow={toggleExpanded}
        onEdit={(gridEdit) => applyEdit(grid, gridEdit)}
      />
    )
  } else if (tab === 'tables') {
    const grid = tablesTable
    const rows = chosenRows(grid)
    const chosen = chosenTable
    if (chosen && bodyTable) {
      const ref = entryRef(chosen.documentId, {
        pageId: chosen.pageId!,
        entryId: chosen.entryId,
        boxMm: chosen.table.boxMm,
      })
      actions = (
        <>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="xs" disabled={busy} aria-label="Use as schedule">
                <Check />
                Use as schedule
                <ChevronDown />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {TABLE_KINDS.map((kind) => (
                <DropdownMenuItem
                  key={kind}
                  onSelect={() =>
                    void edit('Use as schedule', (findings) =>
                      useAsSchedule(findings, ref, kind, chosen.headers),
                    )
                  }
                >
                  {tableKindName(kind)}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
          {confirmButton(rows.flatMap((row) => row.agentFindingIds))}
          {rejectButton(
            rows.map((row) => ({
              documentId: row.documentId,
              entryId: row.entryId,
              status: row.status,
              ref: entryRef(row.documentId, {
                pageId: row.pageId!,
                entryId: row.entryId,
                boxMm: row.table.boxMm,
              }),
            })),
          )}
        </>
      )
      // Master and detail: the chosen table's rows beside the list, the tile split in two; closing
      // them lets go of the table.
      beside = (
        <PanelTable
          {...tableProps}
          onClose={() => props.onSelect(null)}
          // A new grid for each table: its columns are the table's headers.
          key={chosen.key}
          grid={bodyTable}
          title={`${chosen.table.title ?? 'Table'}${chosen.kind.value ? ` · ${tableKindName(chosen.kind.value)}` : ''}`}
          label="Drawing index table rows"
          testId="drawing-index-table-rows"
          searchPlaceholder="Search rows"
          emptyText="The table has no rows under its header."
        />
      )
    }
    table = (
      <PanelTable
        {...tableProps}
        grid={grid}
        title="Tables"
        label="Drawing index tables"
        testId="drawing-index-tables"
        searchPlaceholder="Search tables"
        emptyText={allSheets.length ? 'No tables found on the indexed sheets.' : emptyIndex}
        controls={
          <>
            {actions}
            {confirmAllButton}
          </>
        }
        {...activate(grid, 'drawing-index-tables', (id) => {
          const row = grid.byId.get(id)
          return row && place(row)
        })}
        onEdit={(gridEdit) => applyEdit(grid, gridEdit)}
      />
    )
  } else if (tab === 'elements') {
    const grid = elementsTable
    const rows = chosenRows(grid)
    // The user's elements are confirmed or deleted; the ones read from the drawing, recorded.
    const recorded = rows.flatMap((row) => (row.finding ? [row.finding.id] : []))
    const read = rows.filter((row) => !row.finding)
    if (rows.length)
      actions = (
        <>
          {recorded.length > 0 && confirmButton(rows.flatMap((row) => row.agentFindingIds))}
          {recorded.length > 0 && deleteButton(recorded)}
          {read.length > 0 && (
            <Button
              size="xs"
              disabled={busy}
              onClick={() =>
                void edit(read.length > 1 ? 'Record elements' : 'Record element', (findings) =>
                  eachChange(findings, read, (next, row) =>
                    recordElement(next, row.element, data.documents),
                  ),
                )
              }
            >
              <BookmarkPlus />
              {counted('Record', read.length)}
            </Button>
          )}
        </>
      )
    table = (
      <PanelTable
        {...tableProps}
        grid={grid}
        title="Elements"
        label="Drawing index elements"
        testId="drawing-index-elements"
        searchPlaceholder="Search elements"
        emptyText={
          data.set
            ? 'No elements yet: classify a table as a schedule, or analyze the sheets with its tags.'
            : 'No elements: no schedule found yet.'
        }
        controls={
          <>
            {actions}
            {confirmAllButton}
            {props.onOpenScheduleTakeoff && canTakeOff && (
              <Button
                size="xs"
                disabled={busy || !props.documentId}
                title="What these drawings schedule, with tag counts and problems, before anything is taken off"
                data-testid="drawing-index-takeoff-schedules"
                onClick={() => setSchedulesFrom({ pageId: props.pageId() })}
              >
                <Ruler />
                Take off from schedules…
              </Button>
            )}
            {schedulesFrom && props.documentId && props.onOpenScheduleTakeoff && (
              <ScheduleTakeoffDialog
                onClose={() => setSchedulesFrom(null)}
                currentPageId={schedulesFrom.pageId}
                fallbackPageIds={data.documents
                  .filter((index) =>
                    (props.viewDocumentIds ?? [props.documentId]).includes(index.documentId),
                  )
                  .flatMap((index) => (index.sheets ?? []).map((sheet) => sheet.pageId))}
                open={() => props.onOpenScheduleTakeoff!(props.documentId!)}
                onNotice={notice}
                onGoTo={props.onShow}
                initial={schedulesFrom.initial}
                {...(props.onReviewSchedules
                  ? {
                      onReview: (
                        run: ScheduleTakeoffRun,
                        marks: ReadonlySet<string>,
                        back: TakeoffReviewBack,
                      ) => props.onReviewSchedules!(props.documentId!, run, marks, back),
                    }
                  : {})}
              />
            )}
          </>
        }
        {...activate(grid, 'drawing-index-elements', (id) => {
          const row = grid.byId.get(id)
          return row && place(row)
        })}
      />
    )
  } else if (tab === 'notes') {
    const grid = notesTable
    const rows = chosenRows(grid)
    actions = (
      <>
        <Button
          size="xs"
          disabled={!props.notePage || busy}
          onClick={() => {
            // The note is of the page in view's own document (its store's ref), not the tab's.
            const pageId = props.pageId()
            const documentId =
              props.refOf && pageId ? props.refOf(pageId)?.documentId : props.documentId
            if (!pageId || !documentId) return
            void edit('Add note', (findings) =>
              addNote(findings, { documentId, pageId }, 'New note'),
            )
          }}
        >
          <Plus />
          Add note
        </Button>
        {rows.length > 0 && confirmButton(rows.flatMap((row) => row.agentFindingIds))}
        {rows.length > 0 && deleteButton(rows.map((row) => row.finding.id))}
      </>
    )
    table = (
      <PanelTable
        {...tableProps}
        grid={grid}
        title="Notes"
        label="Drawing index notes"
        testId="drawing-index-notes"
        searchPlaceholder="Search notes"
        emptyText="No notes. Add one for the page in view."
        controls={
          <>
            {actions}
            {confirmAllButton}
          </>
        }
        {...activate(grid, 'drawing-index-notes', (id) => {
          const row = grid.byId.get(id)
          return row && place(row)
        })}
        onEdit={(gridEdit) => applyEdit(grid, gridEdit)}
      />
    )
  } else {
    const grid = issuesTable
    const rows = chosenRows(grid)
    const checks = rows.flatMap((row) => (row.check ? [row.check] : []))
    const detached = rows.flatMap((row) => (!row.check && row.finding ? [row] : []))
    const reattachable = detached.filter((row) => Object.keys(row.reattach).length)
    if (rows.length)
      actions = (
        <>
          {checks.length > 0 && (
            <Button
              size="xs"
              disabled={busy}
              onClick={() =>
                void edit(checks.length > 1 ? 'Ignore issues' : 'Ignore issue', (findings) =>
                  eachChange(findings, checks, (next, check) =>
                    ignoreCheck(next, check, { indexes: data.documents, elements: drawn }, ''),
                  ),
                )
              }
            >
              <EyeOff />
              {counted('Ignore', checks.length)}
            </Button>
          )}
          {detached.length > 0 && (
            <>
              <Button
                size="xs"
                disabled={!reattachable.length || busy}
                onClick={() =>
                  // Computed inside the edit that saves it, on the findings and index as they are then.
                  void reattach(reattachable.map((row) => row.finding!.id))
                }
              >
                <Link2 />
                {counted('Re-attach', reattachable.length)}
              </Button>
              {deleteButton(detached.map((row) => row.finding!.id))}
            </>
          )}
        </>
      )
    table = (
      <PanelTable
        {...tableProps}
        grid={grid}
        title="Issues"
        label="Drawing index issues"
        testId="drawing-index-issues"
        searchPlaceholder="Search issues"
        emptyText="No issues."
        controls={actions}
        {...activate(grid, 'drawing-index-issues', (id) => {
          const row = grid.byId.get(id)
          return row && place(row)
        })}
      />
    )
  }

  return (
    <div className={LIST_CLASS} data-testid="drawing-index" data-drawing-index-tab-shown={tab}>
      {header}
      <TileSplit
        resizeId="pdf-drawing-index-table-rows"
        label="Resize the table's rows"
        side={beside}
        className="h-auto flex-1"
      >
        {table}
      </TileSplit>
    </div>
  )
})

type Sort = NonNullable<GridView['sort']>

/** A table's strip on a narrow tile: the search keeps its least width, the row scrolls. */
const scrollingToolbarRow = (row: ReactNode) => (
  <ToolbarScroll
    className="grid-toolbar-scroll"
    contentClassName="grid-toolbar-scroll-content"
    labels={{ left: 'Scroll the table’s tools left', right: 'Scroll the table’s tools right' }}
  >
    {row}
  </ToolbarScroll>
)

/**
 * One table of the panel: its toolbar (title and the row's actions) over the grid, which fills the
 * rest and scrolls itself; the side pane of a `TileSplit` closes (`onClose`).
 */
function PanelTable<T>(props: {
  grid: PanelGrid<T>
  title: string
  label: string
  testId: string
  emptyText: string
  controls?: ReactNode
  /** The table is a side pane: its toolbar ends with a close button. */
  onClose?(): void
  selectedKey: string | null
  /** Every selected row (the anchor `selectedKey` among them). */
  selectedKeys: readonly string[]
  busy: boolean
  sorts: Readonly<Record<string, Sort>>
  onSort(testId: string, sort: Sort): void
  /** The search field's hint ("Search sheets"). */
  searchPlaceholder: string
  searches: Readonly<Record<string, string>>
  onSearch(testId: string, query: string): void
  onActivateRow?(row: GridRow, modifiers: GridRowModifiers): void
  /** The row's Go to button (`rowAction`): on rows with a place. */
  rowAction?: GridRowAction
  onToggleRow?(row: GridRow): void
  /** A press on a row (a drag out of the table). */
  onRowPointerDown?(row: GridRow, event: PointerEvent<HTMLDivElement>): void
  /** The table's edits (TE4); absent: read-only. */
  onEdit?(edit: GridEdit): { ok: true } | { ok: false; reason: string }
  onUndo(redo: boolean): void
  onMessage(message: string): void
}) {
  const { grid, selectedKey, testId } = props
  const sort = props.sorts[testId]
  const search = props.searches[testId] ?? ''
  const rows = useMemo(
    () => sortPanelRows(searchPanelRows(grid.rows, grid.columns, search), grid.columns, sort),
    [grid.rows, grid.columns, search, sort],
  )
  // The adapter is asked at write time: it reads the table as it is then.
  const latest = useRef({ grid, onEdit: props.onEdit, onUndo: props.onUndo, busy: props.busy })
  latest.current = { grid, onEdit: props.onEdit, onUndo: props.onUndo, busy: props.busy }
  const editable = !!props.onEdit
  const adapter = useMemo<GridAdapter>(
    () => ({
      readOnly: !editable,
      isEditable: (row, columnId) => latest.current.grid.editable(row, columnId),
      applyEdit: (gridEdit) =>
        latest.current.busy
          ? { ok: false, reason: 'The last edit is still being saved.' }
          : (latest.current.onEdit?.(gridEdit) ?? { ok: false, reason: 'Read-only.' }),
      undo: () => latest.current.onUndo(false),
      redo: () => latest.current.onUndo(true),
    }),
    [editable],
  )
  const selected = useMemo(
    () => props.selectedKeys.filter((key) => grid.byId.has(key)),
    [props.selectedKeys, grid],
  )
  const onActivateRow = props.onActivateRow
  return (
    <section aria-label={props.label} data-testid={testId} className="flex min-h-0 flex-1 flex-col">
      <GridToolbar
        title={props.title}
        label={props.label}
        controls={props.controls}
        search={{
          value: search,
          onChange: (query) => props.onSearch(testId, query),
          placeholder: props.searchPlaceholder,
        }}
        wrapRow={scrollingToolbarRow}
        trailing={
          props.onClose && (
            <TileCloseButton label="Close the table's rows" onClick={props.onClose} />
          )
        }
      />
      <DataGrid
        // Clear of the floating toolbar at the tile's bottom (was the schedule view's `pb-24`).
        bottomInset={96}
        label={props.label}
        className="min-h-0 flex-1"
        rows={rows}
        columns={grid.columns}
        adapter={adapter}
        // Click to edit, as the old inline inputs and selects.
        editOnClick
        // Going to a row's place has a button of its own.
        rowAction={props.rowAction}
        onMessage={props.onMessage}
        sort={sort}
        onSortChange={(next) => props.onSort(testId, next)}
        sortOnHeaderClick
        emptyText={search.trim() ? 'No rows match the search.' : props.emptyText}
        onToggleRow={props.onToggleRow}
        expandKeys={!!props.onToggleRow}
        onRowPointerDown={props.onRowPointerDown}
        rowSelection={
          onActivateRow
            ? { selectedRowIds: selected, onActivateRow, revealRowId: selectedKey }
            : undefined
        }
      />
    </section>
  )
}

const NO_KEYS: readonly string[] = []
/** What the Levels and Sheets tabs read until the worker's first result (LR17). */
const EMPTY_LEVEL_LIST: LevelList = {
  levels: [],
  unplaced: [],
  rejected: [],
  view: () => undefined,
}
const EMPTY_FITS: ViewFitIndex = { grid: null, fits: [], fit: () => undefined }
