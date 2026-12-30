/**
 * The takeoff workbook's body (reworked by `WB-R1`): the title row (title, bid, the tab's families,
 * sign-off, export, undo) stays put. Inside the grid's own scroll, the work items scroll away first
 * (`topContent`); then the table's own strip (group, overrides only, calculated, row actions,
 * Columns) and the formula bar sit flush over the column header and stick with it (`stickyBar`).
 * The tab strip and the status are under it all. Nothing in the page's flow opens or closes: Move
 * to family is a dialog, choosing rows floats a bar and so does the notice. A tab's rows show once
 * what stands above them has read, and stay where they are after. Rows are read per tab on demand
 * and asked again when the reader says so, by revision. Every edit goes through the write port: a
 * value shows at once while it is on its way, and a refusal shows on its cell and in the strip
 * below the grid. Undo walks the tab's own list of steps, in the history of whatever each changed,
 * file by file for a paste across files.
 *
 * While it is open it keeps the project's bids and copy current, with no estimate opened: a change
 * of the takeoff asks the Live bids to take it (WB70, `bidReach`), which also takes their untouched
 * copies of the book's records, and a change of a picked book asks the project to follow it (WB73),
 * each saying what moved in the strip below the grid.
 *
 * The Summary and saved tables are `summary-tab.tsx`'s, and its block stands over an element's
 * rows. The strip is the reader's elements, a tab with no rows among them and a project's trades
 * side by side under their names (WB26, WB44). A group's layout and units reach the grid by the
 * tab's id.
 */
import {
  ChevronDown,
  Columns3,
  Copy,
  Download,
  Eye,
  FileDown,
  FileSpreadsheet,
  Filter,
  FolderInput,
  Layers,
  List,
  Plus,
  Redo2,
  Signature,
  Undo2,
  X,
} from 'lucide-react'
import {
  type MouseEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { Button } from '../ui/components/button'
import { Badge } from '../ui/components/badge'
import { IconButton } from '../ui/components/icon-button'
import { Input } from '../ui/components/input'
import { ScrollArea } from '../ui/components/scroll-area'
import { Section } from '../ui/components/section'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '../ui/components/dropdown-menu'
import { DisabledReasonIcon } from '../ui/disabled-reason-icon'
import { ToolbarScroll } from '../ui/toolbar-scroll'
import { DocumentDialog, DocumentDialogBody } from '../ui/document-dialog-parts'
import { TakeoffSignOffSection } from './sign-off-panel'
import { SimpleTooltip } from '../ui/components/tooltip'
import { TreeRow } from '../ui/components/tree-row'
import { usePlatform } from '../platform/platform-context'
import { bidReach, bidReachText, bookFollowText } from './bid-reach'
import { toast } from '../ui/components/sonner'
import { OverrideDot } from '../ui/components/override-dot'
import { FieldSourceMark } from '../ui/field-source-mark'
import { SearchMenu, SearchMenuSelectTrigger } from '../ui/components/search-menu'
import { DataGrid, type DataGridApi } from '../ui/grid/data-grid'
import { gridExpandNodes } from '../ui/grid/expand-keys'
import { GridToolbar } from '../ui/grid/grid-toolbar'
import {
  hasColumnChanges,
  layoutColumnChoices,
  resolveColumnLayout,
  toggleLayoutColumn,
  withoutColumnChanges,
} from '../ui/grid/layout'
import { usePersonalGridLayout } from '../ui/grid/personal-layout'
import type {
  CellRange,
  GridAdapter,
  GridEdit,
  GridMenuItem,
  GridMenuTarget,
  GridRow,
} from '../ui/grid/types'
import {
  TAKEOFF_UNSORTED_ELEMENT,
  type TakeoffElementRows,
  type TakeoffSummary,
  tradeHeadings,
} from './contract/reader'
import type { TakeoffRow, TakeoffScope } from './contract/row'
import type { TakeoffBookTemplate } from './contract/template'
import type { OpenInWorkbookRequest, TakeoffTabRef, TakeoffWorkbookTab } from './contract/tile'
import type {
  TakeoffBatchOutcome,
  TakeoffCellWrite,
  TakeoffRefusal,
  TakeoffUndoTarget,
  TakeoffWriteScope,
} from './contract/write-port'
import {
  cellKey,
  cellOrigin,
  conditionLineId,
  FAMILY_COLUMN,
  familyCellTarget,
  fieldCellChain,
  gridCellWrite,
  newHandRow,
  type TakeoffBidColumns,
  workbookCellEditable,
  workbookGrid,
  type WorkbookRowsEditor,
  type WorkbookGroupBy,
} from './element-grid'
import { rowFieldId, type TakeoffFieldChain, type TakeoffFieldChainLinks } from './field-columns'
import { notifyTakeoffChanged, takeoffMarkupWrites } from './markup-writes-slot'
import { type FieldSourceMarkKind, markGlyph, markWords } from '../ui/field-source-mark'
import type { TakeoffElementSetup } from './row-model'
import { MoveFamilyPanel } from './move-family-panel'
import {
  bidStanding,
  openConditionCount,
  type TakeoffBidReads,
  type TakeoffBidStanding,
} from './contract/row-status'
import { SelectionHint } from './selection-hint'
import { type ClickedTab, staleTabBounce } from './stale-tab'
import { TakeoffUndoList } from './undo-list'
import { type ExpandChange, withExpandChange } from '../ui/lib/expand/levels'
import { cn } from '../ui/lib/utils'
import { TreeList } from '../ui/tree-lists'
import { familyMenu, moveConditions, UnsortedMoveBar, useFamilyChoices } from './unsorted'
import { type TakeoffWorkbookPorts } from './workbook-ports'
import { useWorkbookPorts } from './use-workbook-ports'
import {
  onWorkbookMoveRequest,
  onWorkbookSizesRequest,
  type WorkbookSizesRequest,
  requestWorkbookCondition,
  setWorkbookInspection,
  useWorkbookInspection,
  type WorkbookWorkItemRow,
} from './workbook-selection'
import { TakeoffStatusBar, TakeoffSummaryBlock, TakeoffSummaryView } from './summary-tab'
import { setTabLayoutFromSheet } from './contract/template-edits'
import {
  tabWorkItems,
  workItemColumnIds,
  workItemExampleRows,
  workItemsColumnsMenu,
  workItemTableAxes,
} from './work-item-panel-model'
import { saveTabDefault } from './tab-defaults'
import {
  elementLayoutOf,
  groupOfElement,
  inputUnitsOf,
  sheetColumnNames,
  unitSystemOf,
} from './workbook-setup'

/** A group header's `GridRow.id` is this and its `groupKey` (the row model's). */
const GROUP_PREFIX = 'group:'
/** After an edit the read comes again once autosave has written project sheets. */
const SECOND_READ_MS = 2500
/** How long a tab's rows wait for what stands above them. */
const TOP_WAIT_MS = 800
const LABELS: Record<GridEdit['kind'], string> = {
  edit: 'Edit takeoff row',
  paste: 'Paste takeoff rows',
  fill: 'Fill takeoff rows',
  clear: 'Clear takeoff cells',
}

interface Loaded {
  elementId: string
  revision: string
  rows: readonly TakeoffRow[]
  setup: TakeoffElementSetup
  coverage: Extract<TakeoffElementRows, { status: 'rows' }>['coverage']
}

/**
 * The project's summary, asked again whenever the reader says it may have moved. Asks are numbered
 * (`asks`): an answer older than the one shown is dropped, and `asked` is the number of the shown
 * one's ask, so the stale tab knows which summaries were asked before a click (`staleTabBounce`).
 */
function useSummary(ports: TakeoffWorkbookPorts | null, projectId: string) {
  const [summary, setSummary] = useState<{
    id: string
    value: TakeoffSummary
    asked: number
  } | null>(null)
  const asks = useRef(0)
  useEffect(() => {
    if (!ports) return
    let current = true
    const ask = () => {
      const asked = ++asks.current
      void ports.reader.summary(projectId).then((value) => {
        if (!current || !('elements' in value)) return
        setSummary((shown) =>
          shown?.id === projectId && shown.asked > asked ? shown : { id: projectId, value, asked },
        )
      })
    }
    const stop = ports.reader.subscribe(projectId, ask)
    ask()
    return () => {
      current = false
      stop()
    }
  }, [ports, projectId])
  const shown = summary?.id === projectId ? summary : null
  return { summary: shown?.value ?? null, asked: shown?.asked ?? 0, asks }
}

/**
 * WE7: the tab's book's lookup tables by their axes ("Mix"), so a table-priced work item's header
 * reads "▦ by Mix" (`WorkbookGridInput.workItemTables`). Read again when the book moves; null with
 * no book (the preference off), before the answer, or with no table the book lends.
 */
function useWorkItemTables(
  ports: TakeoffWorkbookPorts | null,
  book: Pick<TakeoffBookTemplate, 'bookId' | 'revision' | 'template'> | null,
): ReadonlyMap<string, string> | null {
  const at = book ? `${book.bookId}\u0000${book.revision}` : null
  const [held, setHeld] = useState<{ at: string; tables: ReadonlyMap<string, string> } | null>(null)
  useEffect(() => {
    if (!ports || !book || !at) return
    let current = true
    void ports.book
      .editing(book.bookId)
      .catch(() => null)
      .then((access) => {
        if (current) setHeld({ at, tables: workItemTableAxes(book.template, access?.tables ?? []) })
      })
    return () => {
      current = false
    }
  }, [ports, book, at])
  return held && held.at === at && held.tables.size ? held.tables : null
}

/** One element's rows, by revision: read on demand, and cancelled on leaving the tab. */
function useElementRows(
  ports: TakeoffWorkbookPorts | null,
  projectId: string,
  elementId: string | null,
) {
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const held = useRef<Loaded | null>(null)
  held.current = loaded
  const askRef = useRef<() => void>(() => {})
  useEffect(() => {
    if (!ports || !elementId) return
    const abort = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    const ask = async () => {
      const known = held.current?.elementId === elementId ? held.current.revision : undefined
      const answer = await ports.reader.elementRows({
        projectId,
        elementId,
        ...(known ? { knownRevision: known } : {}),
        signal: abort.signal,
      })
      if (abort.signal.aborted) return
      if ('refusal' in answer) {
        setMessage(answer.refusal)
        return
      }
      if (answer.status === 'unchanged') return
      const setup = await ports.reader.elementSetup(projectId, elementId)
      if (abort.signal.aborted) return
      if ('refusal' in setup) {
        setMessage(setup.refusal)
        return
      }
      setMessage(null)
      setLoaded({ ...answer, setup })
    }
    const askTwice = () => {
      void ask()
      clearTimeout(timer)
      timer = setTimeout(() => void ask(), SECOND_READ_MS)
    }
    askRef.current = askTwice
    const stop = ports.reader.subscribe(projectId, askTwice)
    void ask()
    return () => {
      abort.abort()
      clearTimeout(timer)
      stop()
      askRef.current = () => {}
    }
  }, [ports, projectId, elementId])
  const shown = loaded?.elementId === elementId ? loaded : null
  return { loaded: shown, message, ask: useCallback(() => askRef.current(), []) }
}

/** The chosen bid's side of the rows on hand. */
interface ChosenBid extends TakeoffBidStanding {
  columns: TakeoffBidColumns
  unjoined: number
}

function useBid(
  ports: TakeoffWorkbookPorts | null,
  projectId: string,
  bidId: string | null,
  loaded: Loaded | null,
) {
  const [bid, setBid] = useState<ChosenBid | null>(null)
  // A bid written where this tab cannot see it (WB70) moves none of the rows, so `loaded` stays.
  const [moved, setMoved] = useState(0)
  useEffect(() => {
    if (!ports) return
    return ports.reader.subscribe(projectId, () => setMoved((n) => n + 1))
  }, [ports, projectId])
  const shownFor = useRef<string | null>(null)
  const readAt = useRef<string | null>(null)
  useEffect(() => {
    const key = `${bidId}\u0000${loaded?.elementId}`
    if (shownFor.current !== key) {
      shownFor.current = key
      readAt.current = null
      setBid(null)
    }
    if (!ports || !bidId || !loaded) return
    let current = true
    void (async () => {
      const answer = await ports.reader.rowBids({
        projectId,
        bidId,
        rowIds: loaded.rows.map((row) => row.id),
      })
      if (!current || 'refusal' in answer) return
      // The same answer keeps its identity, so a word from the reader builds no grid.
      // PO26: a book's standing moves with no new revision of the bid or the rows.
      const at = `${key}\u0000${loaded.revision}\u0000${answer.revision}\u0000${answer.rows.length}\u0000${answer.otherBooks?.join()}`
      if (at === readAt.current) return
      const lineIds = [...new Set(answer.rows.map((row) => row.lineId))]
      const columns = await ports.reader.bidColumns(bidId, lineIds)
      if (!current || !columns) return
      readAt.current = at
      setBid({
        ...bidStanding(answer),
        columns,
        unjoined: answer.unjoinedPasses,
      })
    })()
    return () => {
      current = false
    }
  }, [ports, projectId, bidId, loaded, moved])
  return bid
}

/** What bid `bidId` reads by condition, for the tabs' open counts; null until read. */
function useBidReads(ports: TakeoffWorkbookPorts | null, projectId: string, bidId: string | null) {
  const [reads, setReads] = useState<{ bidId: string; reads: TakeoffBidReads } | null>(null)
  useEffect(() => {
    const workbook = ports?.reader.workbook
    if (!ports || !workbook || !bidId) return
    let current = true
    const ask = () =>
      void workbook.workItems(projectId, bidId).then((answer) => {
        if (current && !('refusal' in answer)) setReads({ bidId, reads: answer })
      })
    const stop = ports.reader.subscribe(projectId, ask)
    ask()
    return () => {
      current = false
      stop()
    }
  }, [ports, projectId, bidId])
  return reads?.bidId === bidId ? reads.reads : null
}

const refusalsOf = (outcome: TakeoffBatchOutcome) => outcome.steps.flatMap((step) => step.refused)

/**
 * A field cell's source mark (F26, F29): in its corner, or a count before the value; the same glyph
 * as the bar's. The grid owns the pointer here, so no button: a click selects the cell and asks for
 * its chain (`onCellSourceMark`).
 */
function renderWorkbookSourceMark(row: GridRow, columnId: string) {
  const mark = row.marks?.[columnId]
  if (!mark) return null
  if (mark.sourceCount !== undefined)
    return (
      <span
        role="img"
        aria-label={markWords(mark.title, mark.sourceCount)}
        title={markWords(mark.title, mark.sourceCount)}
        data-grid-source-mark="count"
        className="relative z-[1] mr-1 shrink-0 cursor-pointer"
      >
        {markGlyph(null, mark.sourceCount)}
      </span>
    )
  if (!mark.source) return null
  return (
    <span
      role="img"
      aria-label={mark.title}
      data-grid-source-mark={mark.source}
      className="absolute top-0.5 left-0.5 z-[1] inline-flex size-3 cursor-pointer items-center justify-center rounded-full hover:bg-accent"
    >
      {markGlyph(mark.source as FieldSourceMarkKind, undefined)}
    </span>
  )
}

/** The title row scrolls sideways with chevrons when its tools do not fit (`ToolbarScroll`). */
const scrollingHeaderRow = (row: ReactNode) => (
  <ToolbarScroll
    className="grid-toolbar-scroll"
    contentClassName="grid-toolbar-scroll-content"
    labels={{ left: 'Scroll the takeoff’s tools left', right: 'Scroll the takeoff’s tools right' }}
  >
    {row}
  </ToolbarScroll>
)

export function TakeoffWorkbook({
  projectId,
  tab,
  request,
  onTab,
}: {
  projectId: string
  tab: TakeoffWorkbookTab
  /** The request that opened it, for its element, rows and bid. */
  request: OpenInWorkbookRequest | null
  onTab(tab: TakeoffTabRef): void
}) {
  const ports = useWorkbookPorts()
  const { summary, asked: summaryAsked, asks: summaryAsks } = useSummary(ports, projectId)
  /** The tab a person last clicked, against the summaries asked by then (`staleTabBounce`). */
  const clickedTab = useRef<ClickedTab | null>(null)
  // workbook-to-estimate.md, `WE-1c`: + Work item, the work item panel and WE34's Columns menu,
  // whatever the preference says.
  const elementId = tab.kind === 'element' ? tab.elementId : null
  const { loaded, message, ask } = useElementRows(ports, projectId, elementId)
  // The first bid until a person picks, so the rows open with their money, as the Summary does.
  const [bidPick, setBidId] = useState<string | null | undefined>(undefined)
  const bidId = bidPick === undefined ? (summary?.bids[0]?.id ?? null) : bidPick
  const bid = useBid(ports, projectId, bidId, loaded)
  const bidReads = useBidReads(ports, projectId, bidId)

  // The request: its bid, the element of its conditions, then its rows.
  const taken = useRef<OpenInWorkbookRequest | null>(null)
  useEffect(() => {
    if (!request || taken.current === request || !summary) return
    taken.current = request
    if (request.bidId && summary.bids.some((entry) => entry.id === request.bidId))
      setBidId(request.bidId)
    if (request.tab || !request.conditions?.length) return
    const wanted = request.conditions
    const element = summary.elements.find((entry) =>
      entry.selector.conditions.some((condition) =>
        wanted.some(
          (one) => one.scopeId === condition.scopeId && one.conditionId === condition.conditionId,
        ),
      ),
    )
    if (element) onTab({ kind: 'element', elementId: element.id })
  }, [request, summary, onTab])
  // A stale tab (a link, a saved tile) opens the Summary (`TakeoffElement.id`), but not on the word
  // of a summary asked before the tab was clicked (`staleTabBounce`).
  useEffect(() => {
    if (!summary) return
    const listed = summary.elements.some((element) => element.id === elementId)
    if (staleTabBounce({ elementId, listed, summaryAsked, clicked: clickedTab.current }))
      onTab({ kind: 'summary' })
  }, [elementId, summary, summaryAsked, onTab])

  const [pending, setPending] = useState<ReadonlyMap<string, unknown>>(new Map())
  const [refused, setRefused] = useState<ReadonlyMap<string, string>>(new Map())
  const [notice, setNotice] = useState<string | null>(null)
  /** The element whose block above the rows has read, or waited long enough. */
  const [topRead, setTopRead] = useState<string | null>(null)
  /** The notice that reports work done, not a refusal: it does not read as an error. */
  const [doneNotice, setDoneNotice] = useState<string | null>(null)
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set())
  /** Unsorted's lines showing their rows (WB78). */
  const [openLines, setOpenLines] = useState<ReadonlySet<string>>(() => new Set())
  const openLine = useCallback(
    (ids: readonly string[]) => setOpenLines((before) => new Set([...before, ...ids])),
    [],
  )
  const [moving, setMoving] = useState<{ conditionId?: string; familyId?: string } | null>(null)
  // The Inspector's Family dropdown and Move to family…: this tab's dialog, with its $ effect.
  useEffect(
    () =>
      onWorkbookMoveRequest(({ conditionId, familyId }) =>
        setMoving({ conditionId, ...(familyId ? { familyId } : {}) }),
      ),
    [],
  )
  const [groupBy, setGroupBy] = useState<WorkbookGroupBy>('condition')
  const [showAll, setShowAll] = useState(false)
  const [overridesOnly, setOverridesOnly] = useState(false)
  useEffect(() => {
    setPending(new Map())
  }, [loaded?.revision])

  const [templates, setTemplates] = useState<readonly TakeoffBookTemplate[]>([])
  useEffect(() => {
    let current = true
    void ports?.reader.workbook?.templates(projectId).then((next) => {
      if (current) setTemplates(next)
    })
    return () => {
      current = false
    }
  }, [ports, projectId, summary])
  /** What moved by itself: said once, and never as a refusal. */
  const said = useRef('')
  const say = useCallback((text: string) => {
    if (!text || text === said.current) return
    said.current = text
    setNotice(text)
    setDoneNotice(text)
  }, [])
  // WB70: the Live bids take what the takeoff became, the estimates closed.
  useEffect(() => {
    if (!ports) return
    const reach = bidReach(async () => {
      const outcome = await ports.bids.reach(projectId)
      if (outcome) say(bidReachText(outcome))
    })
    const stop = ports.reader.subscribe(projectId, reach.ask)
    reach.ask()
    return () => {
      stop()
      reach.dispose()
    }
  }, [ports, projectId, say])
  // WB73: a picked book moved. Each revision is taken once, so a refusal is not asked again.
  const bookRevisions = templates.map((book) => `${book.bookId}:${book.revision}`).join('\n')
  const followed = useRef('')
  useEffect(() => {
    if (!ports || !bookRevisions || followed.current === `${projectId}\n${bookRevisions}`) return
    followed.current = `${projectId}\n${bookRevisions}`
    void ports.book.follow(projectId).then((follow) => {
      const copies = !!follow.copies?.length
      if (follow.moved.length || copies || follow.refusal)
        say(`The book moved. ${bookFollowText(follow)}`)
      if (follow.moved.length || copies) ports.reader.booksMoved(projectId)
    })
  }, [ports, projectId, bookRevisions, say])
  const element = summary?.elements.find((entry) => entry.id === elementId)
  const elementLabel = element?.label
  const rowsLoaded = !!loaded
  useEffect(() => {
    if (!elementId || !rowsLoaded) return
    const timer = setTimeout(() => setTopRead(elementId), TOP_WAIT_MS)
    return () => clearTimeout(timer)
  }, [elementId, rowsLoaded])
  const place = element ? groupOfElement(templates, element) : null
  const system = unitSystemOf(templates, place?.book.bookId)
  const savedLayout = useMemo(
    () => (place ? elementLayoutOf(place.book, place.group) : null),
    [place?.book, place?.group],
  )
  const inputUnits = useMemo(
    () => (place ? inputUnitsOf(place) : undefined),
    [place?.book, place?.group],
  )
  const unsortedTab = elementId === TAKEOFF_UNSORTED_ELEMENT
  const workItemTables = useWorkItemTables(ports, place?.book ?? null)
  const topSettled = unsortedTab || topRead === elementId
  const families = useFamilyChoices(ports, projectId, loaded?.revision)
  const chosenBidName = summary?.bids.find((entry) => entry.id === bidId)?.name
  const undoRef = useRef<TakeoffUndoList | null>(null)
  // The plan's "Workbook": a Rows cell opens the table the PDF app lends.
  const rowsEditor = useCallback<WorkbookRowsEditor>((rowId, field) => {
    const row = gridRef.current?.byRow.get(rowId)
    const Editor = takeoffMarkupWrites()?.RowsEditor
    const fieldId = row && rowFieldId(row.fields, field)
    if (!row || row.source.kind !== 'measured' || !fieldId || !Editor)
      return <p className="px-3 py-2 text-xs text-muted-foreground">These rows cannot open here.</p>
    return (
      <Editor
        scope={row.source.scope}
        markupId={row.source.markupId}
        fieldId={fieldId}
        onStep={(undo) => undoRef.current?.push([undo])}
        onUndo={() => void undoRef.current?.undo().then(() => notifyTakeoffChanged())}
      />
    )
  }, [])
  const buildGrid = useCallback(
    (closed: ReadonlySet<string>) =>
      loaded
        ? workbookGrid({
            rowsEditor,
            rows: loaded.rows,
            setup: loaded.setup,
            bid,
            bidReading: !!bidId && !bid,
            pending,
            refused,
            collapsed: closed,
            placeholder: loaded.setup.conditions.length > 0,
            ...(system ? { system } : {}),
            savedLayout,
            inputUnits,
            groupBy,
            showAllCalculated: showAll,
            overridesOnly,
            ...(chosenBidName ? { bidName: chosenBidName } : {}),
            ...(unsortedTab ? { familyColumn: { choices: familyMenu(families) }, openLines } : {}),
            ...(workItemTables ? { workItemTables } : {}),
          })
        : null,
    [
      loaded,
      bid,
      bidId,
      pending,
      refused,
      system,
      savedLayout,
      inputUnits,
      groupBy,
      showAll,
      overridesOnly,
      chosenBidName,
      unsortedTab,
      families,
      openLines,
      rowsEditor,
      workItemTables,
    ],
  )
  const grid = useMemo(() => buildGrid(collapsed), [buildGrid, collapsed])
  // The expand and collapse keys: the tree with every group open, so ⌘[ reaches the lines inside
  // closed groups. Node ids are `GridRow.id`s; a group is keyed by its `groupKey`.
  const expandKeys = {
    nodes: () =>
      gridExpandNodes(buildGrid(new Set())?.rows ?? []).map((node) => ({
        ...node,
        open: node.id.startsWith(GROUP_PREFIX)
          ? !collapsed.has(node.id.slice(GROUP_PREFIX.length))
          : openLines.has(node.id),
      })),
    apply: (change: ExpandChange) => {
      const keys = (ids: readonly string[], group: boolean) =>
        ids
          .filter((id) => id.startsWith(GROUP_PREFIX) === group)
          .map((id) => (group ? id.slice(GROUP_PREFIX.length) : id))
      setCollapsed((before) =>
        withExpandChange(before, 'collapsed', {
          open: keys(change.open, true),
          close: keys(change.close, true),
        }),
      )
      setOpenLines((before) =>
        withExpandChange(before, 'open', {
          open: keys(change.open, false),
          close: keys(change.close, false),
        }),
      )
    },
  }
  const gridRef = useRef(grid)
  gridRef.current = grid
  const bidRef = useRef(bid)
  bidRef.current = bid
  const bidIdRef = useRef(bidId)
  bidIdRef.current = bidId
  const [range, setRange] = useState<CellRange | null>(null)
  const rangeRef = useRef(range)
  rangeRef.current = range
  const [reason, setReason] = useState('')
  const reasonRef = useRef(reason)
  reasonRef.current = reason

  const [undoList, setUndoList] = useState<TakeoffUndoList | null>(null)
  undoRef.current = undoList
  const [undoState, bumpUndo] = useState(0)
  useEffect(() => {
    if (!ports) return
    setUndoList(
      new TakeoffUndoList(async (target, redo) =>
        redo ? ports.writes.redoTakeoffWrite(target) : ports.writes.undoTakeoffWrite(target),
      ),
    )
  }, [ports, projectId])

  const showRefusal = useCallback((refusal: TakeoffRefusal) => setNotice(refusal.message), [])

  // The workbook as it reads now, with the bid chosen here; a person's layout stays out.
  const { files } = usePlatform()
  const [exporting, setExporting] = useState(false)
  // WB-7's sign-off, in a dialog from the header: the Summary reads, this signs.
  const [signOffOpen, setSignOffOpen] = useState(false)
  const exportAs = async (format: 'xlsx' | 'pdf') => {
    if (!ports || exporting) return
    setExporting(true)
    setNotice(null)
    try {
      const { readTakeoffExport, takeoffExportFile } = await import('./export-file')
      const read = await readTakeoffExport({
        reader: ports.reader,
        signOff: ports.signOff,
        projectId,
        bidId,
      })
      if ('refusal' in read) return setNotice(read.refusal)
      const file = await takeoffExportFile(read.book, read.name, format)
      if (await files.saveFile(file.bytes, file.fileName, file.mime))
        toast.success(`Exported ${file.fileName}.`)
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'The takeoff could not be exported.')
    } finally {
      setExporting(false)
    }
  }

  /** Writes `cells` of one scope; what a row refused shows on its cells. */
  const write = useCallback(
    async (
      cells: readonly (TakeoffCellWrite & { columnId: string })[],
      scope: TakeoffWriteScope,
      label: string,
    ) => {
      if (!ports) return
      const typed = reasonRef.current.trim()
      const outcome = await ports.writes.writeTakeoffValues(cells, {
        ...scope,
        label,
        ...(typed ? { reason: typed } : {}),
      })
      undoList?.push(outcome.steps.map((step) => step.undo))
      bumpUndo((n) => n + 1)
      const refusals = refusalsOf(outcome)
      setRefused((before) => {
        const next = new Map(before)
        for (const cell of cells) next.delete(cellKey(cell.row.id, cell.columnId))
        for (const { rowId, refusal } of refusals)
          for (const cell of cells)
            if (cell.row.id === rowId) next.set(cellKey(rowId, cell.columnId), refusal.message)
        return next
      })
      setPending((before) => {
        const next = new Map(before)
        for (const { rowId } of refusals)
          for (const cell of cells)
            if (cell.row.id === rowId) next.delete(cellKey(rowId, cell.columnId))
        return next
      })
      setNotice(
        refusals.length
          ? `${refusals.length === 1 ? 'A row was' : `${refusals.length} rows were`} refused: ${refusals[0].refusal.message}`
          : null,
      )
      ask()
    },
    [ports, undoList, ask],
  )

  /** A new hand row with its typed cells, tied to the selected row's condition. */
  const addRow = useCallback(
    async (values: Record<string, unknown> = {}) => {
      const current = loaded
      if (!ports || !current) return
      const at = rangeRef.current?.anchor.rowId
      const row = at ? gridRef.current?.byRow.get(at) : undefined
      const condition =
        current.setup.conditions.find(
          (entry) => entry.id === row?.condition.id && entry.scope.id === row.source.scope.id,
        ) ?? current.setup.conditions[0]
      if (!condition) return
      const id = globalThis.crypto.randomUUID()
      const added = await ports.writes.addHandRow(
        projectId,
        { id, scope: condition.scope, conditionId: condition.id, note: 'Hand row' },
        { at: new Date().toISOString() },
      )
      if (!added.ok) return showRefusal(added.refusal)
      undoList?.push([added.undo])
      bumpUndo((n) => n + 1)
      // On Unsorted the new row sits under its condition's line: open it, or nothing seems to happen.
      openLine([conditionLineId(condition.scope.id, condition.id)])
      const grid = gridRef.current
      const fresh = newHandRow(projectId, id, condition)
      const cells = Object.entries(values).flatMap(([columnId, value]) => {
        const cell = grid && gridCellWrite(grid, fresh, columnId, value, null)
        return cell ? [{ row: fresh, columnId, field: cell.field, value: cell.value }] : []
      })
      if (cells.length) await write(cells, { scope: 'takeoff' }, 'Edit hand row')
      else ask()
    },
    [ports, loaded, projectId, undoList, write, ask, showRefusal, openLine],
  )

  const loadedRef = useRef(loaded)
  loadedRef.current = loaded
  const familiesRef = useRef(families)
  familiesRef.current = families
  const finishMove = useCallback(
    (undo: readonly TakeoffUndoTarget[], text: string) => {
      undoList?.push(undo)
      bumpUndo((n) => n + 1)
      setNotice(text)
      setDoneNotice(undo.length ? text : null)
      ask()
    },
    [undoList, ask],
  )
  /** WB69, WB80: Reset to family, or what names read, confirmed; one undo step per history. */
  const changeSizes = useCallback(
    async ({ conditions, action }: WorkbookSizesRequest) => {
      if (!ports) return
      const accept = action.kind === 'accept-name'
      const outcome = await ports.writes.setSizes({
        projectId,
        action,
        label: accept ? 'Confirm sizes from names' : 'Reset to family',
        conditions: conditions.map(({ scopeId, conditionId }) => ({
          scope: { id: scopeId, kind: 'document' as const },
          conditionId,
        })),
      })
      if ('code' in outcome) return setNotice(outcome.message)
      if (outcome.refused[0]) return setNotice(outcome.refused[0].message)
      const count = outcome.changed.length
      finishMove(
        outcome.undo,
        accept
          ? `${count} ${count === 1 ? 'condition takes' : 'conditions take'} the size in its name.`
          : 'Reset to the family’s value.',
      )
    },
    [ports, projectId, finishMove],
  )
  useEffect(() => onWorkbookSizesRequest((request) => void changeSizes(request)), [changeSizes])
  /** Conditions of `rowIds`, each once: what a Family pick moves. */
  const conditionsOf = useCallback((rowIds: readonly string[]) => {
    const current = gridRef.current
    const byKey = new Map<string, { scope: TakeoffScope; conditionId: string }>()
    if (!current) return []
    for (const rowId of rowIds) {
      const target = familyCellTarget(current, rowId)
      const held = loadedRef.current?.setup.conditions.find(
        (entry) => entry.id === target?.conditionId && entry.scope.id === target?.scopeId,
      )
      if (target && held)
        byKey.set(`${held.scope.id}\u0000${target.conditionId}`, {
          scope: held.scope,
          conditionId: target.conditionId,
        })
    }
    return [...byKey.values()]
  }, [])
  const moveFamilyCells = useCallback(
    (updates: readonly { rowId: string; value: unknown }[]) => {
      if (!ports) return
      const choice = familyMenu(familiesRef.current).find(
        (entry) => entry.id === updates[0]?.value || entry.name === updates[0]?.value,
      )
      if (!choice) return
      void moveConditions(
        ports,
        projectId,
        conditionsOf(updates.map((update) => update.rowId)),
        choice,
        finishMove,
      )
    },
    [ports, projectId, conditionsOf, finishMove],
  )

  const adapter = useMemo<GridAdapter>(
    () => ({
      readOnly: !ports || !!ports.writes.editRefusal(projectId),
      isEditable: (row, columnId) =>
        !!gridRef.current &&
        workbookCellEditable(gridRef.current, row, columnId, bidRef.current?.rows.get(row.id)),
      applyEdit(edit) {
        const current = gridRef.current
        if (!current) return { ok: false, reason: 'No rows here.' }
        const byScope = new Map<
          string,
          { scope: TakeoffWriteScope; cells: (TakeoffCellWrite & { columnId: string })[] }
        >()
        const shown = new Map<string, unknown>()
        const familyUpdates = edit.updates.filter((update) => update.columnId === FAMILY_COLUMN)
        if (familyUpdates.length) moveFamilyCells(familyUpdates)
        for (const update of edit.updates) {
          if (update.columnId === FAMILY_COLUMN) continue
          const row = current.byRow.get(update.rowId)
          if (!row) continue
          const cell = gridCellWrite(current, row, update.columnId, update.value, bidIdRef.current)
          if (!cell) continue
          const key = cell.scope.scope
          const group = byScope.get(key) ?? { scope: cell.scope, cells: [] }
          group.cells.push({
            row,
            columnId: update.columnId,
            field: cell.field,
            value: cell.value,
          })
          byScope.set(key, group)
          shown.set(cellKey(update.rowId, update.columnId), update.value)
        }
        setPending((before) => new Map([...before, ...shown]))
        for (const { scope, cells } of byScope.values()) void write(cells, scope, LABELS[edit.kind])
        for (const values of edit.newRows) void addRow(values)
        return { ok: true }
      },
      undo() {
        if (!undoList?.canUndo) return setNotice('Nothing here to undo.')
        void undoList.undo().then((outcome) => {
          bumpUndo((n) => n + 1)
          setNotice(outcome.ok ? null : outcome.refusal.message)
          ask()
        })
      },
      redo() {
        if (!undoList?.canRedo) return setNotice('Nothing here to redo.')
        void undoList.redo().then((outcome) => {
          bumpUndo((n) => n + 1)
          setNotice(outcome.ok ? null : outcome.refusal.message)
          ask()
        })
      },
    }),
    [ports, projectId, write, addRow, undoList, ask, moveFamilyCells],
  )

  const apiRef = useRef<DataGridApi | null>(null)
  // Open in workbook's rows, once they are on hand.
  const selected = useRef<OpenInWorkbookRequest | null>(null)
  useEffect(() => {
    if (!grid || !request?.rowIds?.length || selected.current === request) return
    const rowIds = request.rowIds.filter((id) => grid.byRow.has(id))
    if (!rowIds.length) return
    // On Unsorted the rows wait behind their lines (WB78).
    const shut = rowIds.flatMap((id) => {
      const cell = grid.familyCells.get(id)
      const line = cell && conditionLineId(cell.scopeId, cell.conditionId)
      return line && !openLines.has(line) ? [line] : []
    })
    if (shut.length) return openLine(shut)
    selected.current = request
    apiRef.current?.selectRows(rowIds)
  }, [grid, request, openLines, openLine])

  const removeRows = async (rows: readonly TakeoffRow[]) => {
    if (!ports) return
    const ids = rows.flatMap((row) => (row.source.kind === 'hand' ? [row.source.handRowId] : []))
    const outcome = await ports.writes.removeHandRows(projectId, ids)
    if (!outcome.ok) return showRefusal(outcome.refusal)
    undoList?.push([outcome.undo])
    bumpUndo((n) => n + 1)
    ask()
  }
  const menuItems = (target: GridMenuTarget): GridMenuItem[] => {
    const row = target.row.kind === 'line' ? grid?.byRow.get(target.row.id) : undefined
    return [
      { id: 'add-row', label: 'Add hand row', onSelect: () => void addRow() },
      {
        id: 'remove-row',
        label: 'Remove hand row',
        disabled: row?.source.kind !== 'hand' || !!row.readOnly,
        onSelect: () => row && void removeRows([row]),
      },
    ]
  }

  const [layout, setLayout] = usePersonalGridLayout(
    elementId ? `auxx:takeoff:workbook:${elementId}:layout` : undefined,
  )
  // The person's columns differ from the tab's default (the cost book's), so Columns can save them
  // as the default for every project, or drop them.
  const ownColumns = !!grid && hasColumnChanges(grid.columns, layout, grid.extraColumns)
  const saveColumns = () => {
    const current = gridRef.current
    if (!ports || !place || !current) return
    const drawn = resolveColumnLayout(current.columns, layout, { extra: current.extraColumns })
    const sheet = sheetColumnNames(
      current.specs,
      drawn.columns.map((column) => column.id),
      layout.hidden ?? [],
    )
    void saveTabDefault({
      ports,
      projectId,
      bookId: place.book.bookId,
      tabName: place.group.name,
      what: 'columns',
      edit: (records) => setTabLayoutFromSheet(place.group.id, records, sheet),
      // The default is now the person's: their own changes go, their widths stay.
      saved: () => setLayout((before) => withoutColumnChanges(before)),
    })
  }

  // The formula bar: the active cell, its value's origin and its way to the port.
  const active = range?.anchor
  const activeRow = active && grid?.byRow.get(active.rowId)
  const origin =
    grid && activeRow && active
      ? cellOrigin(grid, activeRow, active.columnId, bid?.rows.get(activeRow.id))
      : null
  const refusal = active && refused.get(cellKey(active.rowId, active.columnId))

  // F27: the selected field cell's levels, read when it is selected and again when the rows move.
  const chainFieldId = origin?.source?.fieldId
  // A click on a cell's mark selects the cell and opens its chain here, in the bar (F27).
  const [chainOpenAt, setChainOpenAt] = useState<string | null>(null)
  const chainOpen = !!active && chainOpenAt === cellKey(active.rowId, active.columnId)
  const [chainRead, setChainRead] = useState<{
    key: string
    chain: TakeoffFieldChain | null
  } | null>(null)
  const chainKey =
    activeRow && chainFieldId
      ? `${activeRow.id}\u0000${chainFieldId}\u0000${loaded?.revision}`
      : null
  useEffect(() => {
    if (!ports || !activeRow || !chainFieldId || !chainKey) return
    let current = true
    void ports.reader.fieldChain(activeRow, chainFieldId).then((chain) => {
      if (current) setChainRead({ key: chainKey, chain })
    })
    return () => {
      current = false
    }
  }, [ports, chainKey])
  const resetActiveCell = () => {
    if (!active) return
    adapter.applyEdit({
      kind: 'clear',
      updates: [{ rowId: active.rowId, columnId: active.columnId, value: null }],
      newRows: [],
    })
  }
  /** The card of the selected field cell (F27): its levels, where each is set, and Reset. */
  const activeChain = () => {
    const empty = { title: origin?.label ?? '', value: origin?.text ?? '', rows: [] }
    if (!grid || !activeRow || !active) return empty
    const scopeId = activeRow.source.scope.id
    const { condition, family } = activeRow
    const links: TakeoffFieldChainLinks = {
      condition: {
        label: 'Edit condition',
        onOpen: () =>
          setWorkbookInspection(
            {
              kind: 'condition',
              projectId,
              scopeId,
              conditionId: condition.id,
              name: condition.name,
            },
            true,
          ),
      },
      ...(family
        ? {
            family: {
              label: 'Edit family',
              onOpen: () =>
                setWorkbookInspection(
                  { kind: 'family', projectId, familyId: family.id, name: family.name },
                  true,
                ),
            },
          }
        : {}),
    }
    const read = chainRead?.key === chainKey ? (chainRead?.chain ?? null) : null
    const view = fieldCellChain(grid, activeRow, active.columnId, read, links)
    if (!view) return empty
    return origin?.over && origin.editable ? { ...view, onReset: resetActiveCell } : view
  }

  // The tab's work items (WE21) in the book's template, their columns and totals.
  const workItemFields = useMemo(
    () => (place && !unsortedTab ? tabWorkItems(place.book.template, place.group, true) : []),
    [place?.book, place?.group, unsortedTab],
  )
  const workItemColumns = useMemo(
    () =>
      grid
        ? workItemColumnIds(grid.specs, new Set(workItemFields.map((field) => field.id)))
        : new Map<string, string>(),
    [grid, workItemFields],
  )
  const workItemOfColumn = (columnId: string | undefined) =>
    columnId === undefined
      ? undefined
      : workItemFields.find((field) => workItemColumns.get(field.id) === columnId)
  /** The tab's first rows for the panel's examples, the work item's cells as the grid shows them. */
  const workItemRows = useCallback(
    (fieldId: string | null): WorkbookWorkItemRow[] => {
      const current = gridRef.current
      if (!current) return []
      const columnId = fieldId ? workItemColumns.get(fieldId) : undefined
      const column = columnId ? current.columns.find((entry) => entry.id === columnId) : undefined
      const lines = current.rows.filter((row) => row.kind === 'line' && current.byRow.has(row.id))
      return workItemExampleRows(
        lines.map((row) => current.byRow.get(row.id)!),
        (index) => {
          const value = column ? lines[index]?.values[column.id] : undefined
          return column && value !== undefined && value !== null ? column.field.format(value) : null
        },
      )
    },
    [workItemColumns],
  )
  const openWorkItem = useCallback(
    (fieldId: string | null, name: string, open = true) => {
      if (!place) return
      setWorkbookInspection(
        {
          kind: 'workItem',
          projectId,
          bookId: place.book.bookId,
          groupId: place.group.id,
          fieldId,
          name,
          rows: workItemRows(fieldId),
        },
        open,
      )
    },
    [place?.book.bookId, place?.group.id, projectId, workItemRows],
  )
  const openWorkItemRef = useRef(openWorkItem)
  openWorkItemRef.current = openWorkItem
  // The panel's examples follow the rows; a work item added here shows selected once its column is in.
  const inspection = useWorkbookInspection()
  const shownWorkItem =
    inspection?.kind === 'workItem' &&
    inspection.projectId === projectId &&
    inspection.groupId === place?.group.id
      ? inspection
      : null
  /** A work item shown before its column is in (just added): its column is selected on arrival. */
  const waitingColumn = useRef<string | null>(null)
  useEffect(() => {
    if (!shownWorkItem) return
    setWorkbookInspection({ ...shownWorkItem, rows: workItemRows(shownWorkItem.fieldId) })
    const fieldId = shownWorkItem.fieldId
    const columnId = fieldId ? workItemColumns.get(fieldId) : undefined
    if (fieldId && !columnId) waitingColumn.current = fieldId
    else if (fieldId && columnId && waitingColumn.current === fieldId && grid) {
      const first = grid.rows.find((row) => row.kind === 'line')
      if (first && apiRef.current?.selectRow(first.id, columnId)) waitingColumn.current = null
    }
  }, [shownWorkItem?.fieldId, shownWorkItem?.groupId, grid, workItemColumns, workItemRows])
  const addWorkItemButton = place && !unsortedTab && (
    <SimpleTooltip content="Add a work item: a quantity per row the estimate prices" closeOnClick>
      <Button
        variant="ghost"
        size="xs"
        className="text-info"
        data-testid="takeoff-add-work-item"
        onClick={() => openWorkItem(null, 'New work item')}
      >
        <Plus size={14} />
        Work item
      </Button>
    </SimpleTooltip>
  )
  // Header click: no grid change (`DataGrid` has no header callback), so the press is read here.
  const headerPress = useRef<{ x: number; y: number } | null>(null)
  const onHeaderClick = (event: MouseEvent<HTMLDivElement>) => {
    if (!workItemFields.length) return
    const start = headerPress.current
    headerPress.current = null
    if (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) > 4) return
    const header = (event.target as HTMLElement).closest?.(
      '[role="columnheader"][data-grid-column]',
    )
    const field = workItemOfColumn(header?.getAttribute('data-grid-column') ?? undefined)
    if (field) openWorkItem(field.id, field.name)
  }

  // The Inspector follows the row in hand (WB68); a cell of a work item, its panel.
  const activeCondition = activeRow?.condition
  const activeScopeId = activeRow?.source.scope.id
  const activeWorkItem = workItemOfColumn(active?.columnId)
  useEffect(() => {
    if (activeWorkItem && activeRow)
      return openWorkItemRef.current(activeWorkItem.id, activeWorkItem.name, false)
    if (!activeCondition || !activeScopeId) return
    setWorkbookInspection({
      kind: 'condition',
      projectId,
      scopeId: activeScopeId,
      conditionId: activeCondition.id,
      name: activeCondition.name,
    })
  }, [projectId, activeCondition?.id, activeCondition?.name, activeScopeId, activeWorkItem?.id])

  // Several conditions chosen on Unsorted: the rows of the range, in grid order.
  const rangeConditions = useMemo(() => {
    if (!unsortedTab || !range || !grid) return []
    const at = (id: string) => grid.rows.findIndex((row) => row.id === id)
    const [from, to] = [at(range.anchor.rowId), at(range.focus.rowId)].sort((a, b) => a - b)
    return from < 0 ? [] : conditionsOf(grid.rows.slice(from, to + 1).map((row) => row.id))
  }, [unsortedTab, range, grid, conditionsOf])

  // Sign-off for the tab's chips.
  const [sheets, setSheets] = useState<
    Awaited<ReturnType<TakeoffWorkbookPorts['signOff']['read']>>['signOff'] | undefined
  >(undefined)
  useEffect(() => {
    if (!ports) return
    let current = true
    void ports.signOff.read(projectId).then((read) => {
      if (current) setSheets(read.signOff)
    })
    return () => {
      current = false
    }
  }, [ports, projectId, summary])
  const sheet = sheets?.sheets?.find((entry) => entry.elementId === elementId)

  const elements = summary?.elements ?? []
  const headings = tradeHeadings(elements)
  const tabs: {
    key: string
    label: string
    tab: TakeoffWorkbookTab
    note?: string
    heading?: string
    attention?: boolean
  }[] = [
    { key: 'summary', label: 'Summary', tab: { kind: 'summary' } },
    ...elements.map((entry, at) => ({
      key: entry.id,
      label: entry.label,
      tab: { kind: 'element' as const, elementId: entry.id },
      ...tabNote(openConditionCount(entry, bidId ? bidReads : null), !!bidId && !bidReads),
      ...(headings.has(at) ? { heading: headings.get(at) } : {}),
    })),
    ...(summary?.tables ?? []).map((table) => ({
      key: table.id,
      label: table.label,
      tab: { kind: 'table' as const, tableId: table.id },
    })),
  ]
  const shownKey = tab.kind === 'table' ? tab.tableId : elementId
  const bids = summary?.bids ?? []
  const chosenBid = bids.find((entry) => entry.id === bidId)
  const duplicate = () => {
    if (activeRow)
      requestWorkbookCondition({
        kind: 'duplicate',
        projectId,
        scopeId: activeRow.source.scope.id,
        conditionId: activeRow.condition.id,
      })
  }
  // How the rows read, on the table's strip.
  const viewControls = (
    <>
      {grid && (
        <>
          <SearchMenu
            label="Group by"
            tooltip="Group the rows by"
            noun="groupings"
            options={grid.groupChoices.map((choice) => ({
              id: choice.id,
              name: choice.label,
              checked: choice.id === groupChoiceId(groupBy),
            }))}
            onPick={(id) => {
              const next = grid.groupChoices.find((choice) => choice.id === id)
              if (next) setGroupBy(next.group)
            }}
            trigger={
              <Button variant="ghost" size="xs" data-testid="takeoff-group-by">
                <Layers size={14} />
                Group:{' '}
                {grid.groupChoices.find((choice) => choice.id === groupChoiceId(groupBy))?.label ??
                  'Condition'}
              </Button>
            }
          />
          {!!loaded?.setup.fields && (
            <SimpleTooltip
              content="Show overrides only: the rows holding a value set by hand or on their items"
              closeOnClick
            >
              <Button
                variant="ghost"
                size="xs"
                aria-pressed={overridesOnly}
                data-testid="takeoff-overrides-only"
                onClick={() => setOverridesOnly((before) => !before)}
              >
                <Filter size={14} />
                <span className="@max-5xl/workbook:sr-only">Show overrides only</span>
              </Button>
            </SimpleTooltip>
          )}
          {grid.calculatedCounts.total > 0 && (
            <SimpleTooltip
              content={showAll ? 'Hide the calculated columns' : 'Show every calculated column'}
              closeOnClick
            >
              <Button
                variant="ghost"
                size="xs"
                aria-pressed={showAll}
                data-testid="takeoff-show-calculated"
                onClick={() => setShowAll((before) => !before)}
              >
                <Eye size={14} />
                {grid.calculatedCounts.shown} of {grid.calculatedCounts.total}
                <span className="@max-5xl/workbook:sr-only">calculated</span>
              </Button>
            </SimpleTooltip>
          )}
        </>
      )}
    </>
  )
  const rowReason = adapter.readOnly
    ? 'This takeoff is read only.'
    : !loaded?.setup.conditions.length
      ? 'This tab has no conditions yet.'
      : undefined
  const rowActions = [
    {
      id: 'takeoff-workbook-add-row',
      label: 'Add row',
      icon: <Plus size={14} />,
      reason: rowReason,
      onSelect: () => void addRow(),
    },
    {
      id: 'takeoff-duplicate-condition',
      label: 'Duplicate condition',
      icon: <Copy size={14} />,
      reason: adapter.readOnly
        ? 'This takeoff is read only.'
        : !activeRow
          ? 'Choose a row first.'
          : undefined,
      onSelect: duplicate,
    },
    {
      id: 'takeoff-workbook-move',
      label: 'Move to family…',
      icon: <FolderInput size={14} />,
      reason: rowReason,
      onSelect: () => setMoving({}),
    },
  ]
  // At the title row's end, before Undo: sign-off and Export.
  const signedLines = [
    sheet?.plansDated ? `Plans dated ${sheet.plansDated}` : null,
    sheet?.takeoffBy ? `Takeoff by ${sheet.takeoffBy.name} ✓` : null,
    sheet?.reviewedBy ? `Reviewed by ${sheet.reviewedBy.name} ✓` : null,
  ].filter((line): line is string => !!line)
  // Over the table, with how the rows read and Columns.
  const rowActionsMenu = grid && (
    <DropdownMenu>
      <SimpleTooltip content="Row actions" allowInteraction closeOnClick>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="xs" data-testid="takeoff-row-actions">
            <List size={14} />
            <span className="@max-5xl/workbook:sr-only">Row actions</span>
            <ChevronDown size={12} className="opacity-50" />
          </Button>
        </DropdownMenuTrigger>
      </SimpleTooltip>
      <DropdownMenuContent align="end" className="min-w-56">
        {grid &&
          rowActions.map((action) => (
            <DropdownMenuItem
              key={action.id}
              data-testid={action.id}
              disabled={!!action.reason}
              onSelect={action.onSelect}
            >
              {action.icon}
              {action.label}
              <DisabledReasonIcon reason={action.reason} className="ms-auto ps-2" />
            </DropdownMenuItem>
          ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
  const headerActions = (
    <>
      {/* The sheet's sign-off in one icon menu: its lines, then the dialog. */}
      <DropdownMenu>
        <SimpleTooltip content="Sign-off" allowInteraction closeOnClick>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="xs"
              aria-label="Sign-off"
              data-testid="takeoff-sign-off-menu"
              data-signed={signedLines.length ? '' : undefined}
            >
              <Signature
                size={14}
                className={signedLines.length ? 'text-emerald-600' : undefined}
              />
              <ChevronDown size={12} className="opacity-50" />
            </Button>
          </DropdownMenuTrigger>
        </SimpleTooltip>
        <DropdownMenuContent align="end" className="min-w-56">
          {(signedLines.length
            ? signedLines
            : [elementId ? 'This sheet is not signed yet.' : 'Each sheet signs on its own.']
          ).map((line) => (
            <div
              key={line}
              className="px-2 py-1 text-xs text-muted-foreground"
              data-takeoff-sheet-sign-off=""
            >
              {line}
            </div>
          ))}
          <DropdownMenuSeparator />
          <DropdownMenuItem
            data-testid="takeoff-sign-off-open"
            onSelect={() => setSignOffOpen(true)}
          >
            <Signature size={14} />
            Sign-off…
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <DropdownMenu>
        <SimpleTooltip content="Export the workbook" allowInteraction closeOnClick>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="xs"
              disabled={!ports}
              aria-busy={exporting || undefined}
              data-testid="takeoff-export"
            >
              <Download size={14} />
              <span className="@max-5xl/workbook:sr-only">Export</span>
              <ChevronDown size={12} className="opacity-50" />
            </Button>
          </DropdownMenuTrigger>
        </SimpleTooltip>
        <DropdownMenuContent align="end" className="w-72">
          <DropdownMenuItem
            data-testid="takeoff-export-xlsx"
            disabled={exporting}
            className="items-start"
            onSelect={() => void exportAs('xlsx')}
          >
            <FileSpreadsheet size={14} className="mt-0.5" />
            <span className="flex flex-col">
              Excel workbook (.xlsx)
              <span className="text-xs text-muted-foreground">
                With the sign-off and the Measures, Inputs and Formulas lists
              </span>
            </span>
          </DropdownMenuItem>
          <DropdownMenuItem
            data-testid="takeoff-export-pdf"
            disabled={exporting}
            className="items-start"
            onSelect={() => void exportAs('pdf')}
          >
            <FileDown size={14} className="mt-0.5" />
            <span className="flex flex-col">
              PDF
              <span className="text-xs text-muted-foreground">The same, laid out for print</span>
            </span>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  )

  // The tab's families, in the title row after the bid.
  const rowFamilies = useMemo(() => {
    const byId = new Map<string, { id: string; name: string; conditions: Set<string> }>()
    for (const row of loaded?.rows ?? []) {
      if (!row.family) continue
      const entry = byId.get(row.family.id) ?? { ...row.family, conditions: new Set<string>() }
      entry.conditions.add(row.condition.id)
      byId.set(row.family.id, entry)
    }
    return [...byId.values()]
  }, [loaded?.rows])
  const familyChips = tab.kind === 'element' && rowFamilies.length > 0 && (
    <div
      className="flex shrink-0 items-center gap-1.5 self-center px-2 text-xs"
      data-testid="takeoff-families"
    >
      <span className="text-muted-foreground">Families</span>
      {rowFamilies.map((family) => (
        <Button
          key={family.id}
          variant="outline"
          size="xs"
          data-takeoff-family={family.id}
          onClick={() =>
            setWorkbookInspection(
              { kind: 'family', projectId, familyId: family.id, name: family.name },
              true,
            )
          }
        >
          {family.name} · {family.conditions.size}
        </Button>
      ))}
    </div>
  )

  const toolbar = (
    <GridToolbar
      label="Takeoff"
      title={
        tab.kind === 'summary'
          ? 'Summary'
          : tab.kind === 'table'
            ? (summary?.tables.find((table) => table.id === tab.tableId)?.label ?? 'Takeoff')
            : (elementLabel ?? 'Takeoff')
      }
      titleTestId="takeoff-workbook-title"
      controls={
        <>
          {bids.length > 0 && (
            <SearchMenu
              label="Bid"
              tooltip="The bid whose roles and pricing the rows show"
              noun="bids"
              options={[
                { id: '', name: 'No bid', checked: !chosenBid },
                ...bids.map((entry) => ({
                  id: entry.id,
                  name: entry.name,
                  checked: entry.id === bidId,
                })),
              ]}
              onPick={(id) => setBidId(id || null)}
              trigger={
                <SearchMenuSelectTrigger
                  label="Bid"
                  value={chosenBid?.name ?? 'No bid'}
                  className="w-44"
                />
              }
            />
          )}
          {chosenBid ? (
            <Badge className="ml-2 self-center" data-takeoff-bid-state={chosenBid.state}>
              {chosenBid.state === 'live' ? 'Live' : 'Frozen'}
            </Badge>
          ) : null}
          {familyChips}
        </>
      }
      actions={headerActions}
      wrapRow={scrollingHeaderRow}
      trailing={
        <>
          <SimpleTooltip content="Undo the last edit here" closeOnClick>
            <Button
              variant="ghost"
              size="xs"
              aria-label="Undo"
              disabled={!undoList?.canUndo}
              data-undo-state={undoState}
              onClick={() => adapter.undo()}
            >
              <Undo2 size={14} />
            </Button>
          </SimpleTooltip>
          <SimpleTooltip content="Redo" closeOnClick>
            <Button
              variant="ghost"
              size="xs"
              aria-label="Redo"
              disabled={!undoList?.canRedo}
              onClick={() => adapter.redo()}
            >
              <Redo2 size={14} />
            </Button>
          </SimpleTooltip>
        </>
      }
    />
  )

  // Flush over the column header, under the work items, sticking with it: how the rows read, the
  // row actions and Columns, the same strip as the title row's; the formula bar under it.
  const columnActions = place
    ? [
        {
          label: "Save as this tab's default",
          disabled: !ownColumns,
          onSelect: saveColumns,
        },
        {
          label: "Reset to this tab's default",
          disabled: !ownColumns,
          onSelect: () => setLayout((before) => withoutColumnChanges(before)),
        },
      ]
    : undefined
  const toggleColumn = (id: string, visible: boolean) =>
    setLayout((before) => {
      const current = gridRef.current
      return toggleLayoutColumn(before, id, visible, current?.columns ?? [], {
        extra: current?.extraColumns,
        frozen: current?.frozen,
      })
    })
  const columnChoices = grid
    ? layoutColumnChoices(grid.columns, layout, { extra: grid.extraColumns, frozen: grid.frozen })
    : []
  // WE34 (mockup C): the work items' part of Columns, "+N more" opening the same menu.
  const workItemsMenu = workItemsColumnsMenu(
    columnChoices,
    // `WE-1b`'s `workItemMenu` (WE34's order, totals in the unit shown); visibility from the layout.
    grid
      ? [...grid.workItemMenu.withQuantity, ...grid.workItemMenu.none].map((entry) => ({
          columnId: entry.columnId,
          name: entry.name,
          total: entry.total,
          totalText: `${entry.shownTotal.toLocaleString(undefined, { maximumFractionDigits: 1 })}${entry.unit ? ` ${entry.unit}` : ''}`,
        }))
      : [],
  )
  const workItemsColumnsMenuOf = (trigger: ReactNode) => (
    <SearchMenu
      label="Columns"
      tooltip={trigger ? undefined : 'Columns'}
      noun="columns"
      heading="Columns"
      several
      actions={columnActions}
      options={workItemsMenu.options}
      onPick={(id) =>
        toggleColumn(id, !workItemsMenu.options.find((option) => option.id === id)?.checked)
      }
      trigger={
        trigger ?? (
          <Button
            variant="ghost"
            size="xs"
            aria-label="Columns"
            data-testid="takeoff-workbook-columns"
          >
            <Columns3 size={14} />
          </Button>
        )
      }
    />
  )
  const workItemsMenuShown = workItemsMenu.total > 0
  const tableToolbar = grid && (
    <GridToolbar
      label="Table"
      className="border-t"
      controls={viewControls}
      actions={
        <>
          {rowActionsMenu}
          {addWorkItemButton}
          {workItemsMenuShown && workItemsMenu.hidden > 0
            ? workItemsColumnsMenuOf(
                <Button variant="ghost" size="xs" data-testid="takeoff-work-items-more">
                  {`+${workItemsMenu.hidden} more`}
                  <ChevronDown size={12} className="opacity-50" />
                </Button>,
              )
            : null}
          {workItemsMenuShown ? workItemsColumnsMenuOf(null) : null}
        </>
      }
      wrapRow={scrollingHeaderRow}
      // The + after the last column: `DataGrid` takes no header button without a grid change, so it
      // is the strip's trailing control.
      {...(addWorkItemButton
        ? {
            trailing: (
              <SimpleTooltip content="Add a work item" closeOnClick>
                <Button
                  variant="ghost"
                  size="xs"
                  aria-label="Add a work item"
                  data-testid="takeoff-add-work-item-end"
                  onClick={() => openWorkItem(null, 'New work item')}
                >
                  <Plus size={14} />
                </Button>
              </SimpleTooltip>
            ),
          }
        : {})}
      {...(grid && !workItemsMenuShown
        ? {
            columns: {
              compact: true,
              testId: 'takeoff-workbook-columns',
              heading: 'Columns',
              ...(columnActions ? { actions: columnActions } : {}),
              choices: columnChoices,
              onToggle: toggleColumn,
            },
          }
        : {})}
    />
  )

  const formulaBar = (
    <div
      className="flex h-[30px] shrink-0 items-center gap-2 border-b bg-muted px-3 text-xs"
      data-testid="takeoff-formula-bar"
    >
      {origin ? (
        <>
          <span className="max-w-40 shrink-0 truncate font-medium">{origin.label}</span>
          {origin.source ? (
            <FieldSourceMark
              mark={origin.source.mark}
              {...(origin.source.count !== undefined ? { count: origin.source.count } : {})}
              label={origin.source.label}
              chain={activeChain}
              revealWhenNone
              open={chainOpen}
              onOpenChange={(open) =>
                setChainOpenAt(open && active ? cellKey(active.rowId, active.columnId) : null)
              }
              // The bar has no row to hover: a plain default's chain stays in reach here (F28).
              className="opacity-100"
            />
          ) : origin.over ? (
            <OverrideDot
              state="all"
              label={origin.label}
              {...(origin.familyInput ? { from: 'family' } : {})}
              tooltip={origin.over}
              disabled={!origin.editable}
              onReset={() => {
                if (!active) return
                const row = grid?.byRow.get(active.rowId)
                if (origin.familyInput && row)
                  return void changeSizes({
                    conditions: [{ scopeId: row.source.scope.id, conditionId: row.condition.id }],
                    action: { kind: 'reset', fieldId: origin.familyInput },
                  })
                resetActiveCell()
              }}
            />
          ) : null}
          <span className="min-w-0 truncate font-medium tabular-nums">{origin.text}</span>
          {origin.formula && (
            <span
              className="min-w-0 truncate font-mono"
              title={origin.formula.text}
              data-testid="takeoff-formula-text"
            >
              = {origin.formula.numbers}
            </span>
          )}
          <span className="truncate text-muted-foreground" data-testid="takeoff-origin">
            {[origin.origin, origin.reason, origin.note, refusal].filter(Boolean).join(' · ')}
          </span>
          {origin.editable && activeColumnIsMeasure(grid, active?.columnId) && (
            <Input
              className="ml-auto h-6 w-56"
              placeholder="Why, for the next change"
              aria-label="Reason"
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
          )}
        </>
      ) : (
        <SelectionHint element={tab.kind === 'element'} />
      )}
    </div>
  )

  const above =
    tab.kind === 'element' ? (
      <>
        {!unsortedTab && (
          <TakeoffSummaryBlock
            projectId={projectId}
            elementId={tab.elementId}
            onRead={setTopRead}
          />
        )}
      </>
    ) : null
  // Said on the status line: a read that comes later must not move the rows from above them.
  const statusNote =
    tab.kind === 'element'
      ? [
          bid?.unjoined
            ? `${bid.unjoined} of this bid’s passes split differently from these rows, so their bid columns stay empty here.`
            : null,
          loaded && !loaded.coverage.complete ? loaded.coverage.message : null,
        ]
          .filter(Boolean)
          .join(' ')
      : ''

  return (
    <div
      className="@container/workbook flex h-full min-h-0 flex-col bg-background text-sm"
      data-testid="takeoff-workbook"
    >
      {toolbar}
      <DocumentDialog
        open={signOffOpen}
        onOpenChange={setSignOffOpen}
        title="Sign-off"
        description="Each sheet's Takeoff by and Reviewed by, and issuing the takeoff"
        size="3xl"
      >
        <DocumentDialogBody>
          <TakeoffSignOffSection
            projectId={projectId}
            elements={summary?.elements ?? []}
            tick={undoState}
            onStep={(undo) => {
              undoList?.push([undo])
              bumpUndo((n) => n + 1)
            }}
          />
        </DocumentDialogBody>
      </DocumentDialog>
      {tab.kind !== 'element' && formulaBar}
      <div className="relative flex min-h-0 flex-1 flex-col">
        {tab.kind !== 'element' ? (
          <TakeoffSummaryView
            projectId={projectId}
            tab={tab}
            bidId={bidId}
            onTab={onTab}
            onStep={(undo) => {
              undoList?.push([undo])
              bumpUndo((n) => n + 1)
            }}
          />
        ) : loaded && !loaded.setup.conditions.length && !loaded.rows.length ? (
          <ScrollArea className="min-h-0 flex-1" noFade>
            {above}
            <p className="px-3 py-2 text-muted-foreground" data-takeoff-not-started-tab={elementId}>
              Not started. Add a condition in one of this tab’s families, then draw it.
            </p>
            {loaded.setup.families?.length ? (
              <Section
                title="Families with no conditions yet"
                secondary={String(loaded.setup.families.length)}
                collapsible={false}
                plainTitle
              >
                <TreeList
                  label="Families with no conditions yet"
                  items={loaded.setup.families}
                  getKey={(family) => family.id}
                  renderRow={(family) => (
                    <TreeRow
                      compact
                      connector={false}
                      depth={family.depth}
                      title={family.name}
                      active={false}
                      rowProps={{ 'data-takeoff-empty-family': family.id }}
                      onRowClick={() =>
                        setWorkbookInspection(
                          { kind: 'family', projectId, familyId: family.id, name: family.name },
                          true,
                        )
                      }
                    />
                  )}
                />
              </Section>
            ) : null}
          </ScrollArea>
        ) : grid ? (
          <div
            className="contents"
            onPointerDownCapture={(event) => {
              headerPress.current = { x: event.clientX, y: event.clientY }
            }}
            onClickCapture={onHeaderClick}
          >
            <DataGrid
              label={`Takeoff, ${elementLabel ?? ''}`}
              rows={grid.rows}
              columns={grid.columns}
              extraColumns={grid.extraColumns}
              frozenColumns={grid.frozen}
              adapter={adapter}
              onMessage={setNotice}
              onSelectionChange={setRange}
              renderCellMark={renderWorkbookSourceMark}
              onCellSourceMark={({ rowId, columnId }) => setChainOpenAt(cellKey(rowId, columnId))}
              expandKeys={expandKeys}
              onToggleRow={(row) =>
                setOpenLines((before) => {
                  const after = new Set(before)
                  if (!after.delete(row.id)) after.add(row.id)
                  return after
                })
              }
              onToggleGroup={(key) =>
                setCollapsed((before) => {
                  const after = new Set(before)
                  if (after.has(key)) after.delete(key)
                  else after.add(key)
                  return after
                })
              }
              contextMenuItems={menuItems}
              columnMenuItems={(columnId) => {
                const field = workItemOfColumn(columnId)
                return field
                  ? [
                      {
                        id: 'edit-work-item',
                        label: 'Edit work item…',
                        onSelect: () => openWorkItem(field.id, field.name),
                      },
                    ]
                  : []
              }}
              apiRef={apiRef}
              layout={layout}
              onLayoutChange={setLayout}
              emptyText={
                overridesOnly
                  ? 'No row on this tab holds a value set by hand or on its items.'
                  : 'No rows yet. Draw a markup, or type a hand row below.'
              }
              topContent={above}
              stickyBar={
                <>
                  {tableToolbar}
                  {formulaBar}
                </>
              }
              keepRowsInPlace={topSettled}
              stickyGroupHeaders
              className={cn('min-h-0 flex-1', !topSettled && 'invisible')}
            />
          </div>
        ) : (
          <p className="px-3 py-2 text-muted-foreground">{message ?? 'Reading rows…'}</p>
        )}
        {rangeConditions.length > 1 && ports && (
          <UnsortedMoveBar
            count={rangeConditions.length}
            families={families}
            onClear={() => apiRef.current?.clearSelection()}
            onPick={(choice) =>
              void moveConditions(ports, projectId, rangeConditions, choice, (undo, text) => {
                finishMove(undo, text)
                // The rows have gone: the bar goes with them.
                if (undo.length) apiRef.current?.clearSelection()
              })
            }
          />
        )}
        {notice && (
          // Over the foot of the rows, not in the flow: showing it moves nothing.
          <div
            className={cn(
              'pointer-events-none absolute inset-x-0 bottom-0 z-[9] flex items-start gap-2 border-t bg-background px-3 py-1 text-xs',
              notice === doneNotice ? 'text-muted-foreground' : 'text-destructive',
            )}
          >
            <p className="min-w-0 flex-1" role="status" data-testid="takeoff-notice">
              {notice}
            </p>
            <IconButton
              label="Dismiss"
              className="pointer-events-auto size-4"
              onClick={() => setNotice(null)}
            >
              <X />
            </IconButton>
          </div>
        )}
      </div>
      {tab.kind === 'element' && moving && ports && loaded && (
        <MoveFamilyPanel
          key={tab.elementId}
          ports={ports}
          projectId={projectId}
          conditions={loaded.setup.conditions}
          rows={loaded.rows}
          {...(moving.conditionId || activeRow
            ? { firstConditionId: moving.conditionId ?? activeRow?.condition.id }
            : {})}
          {...(moving.familyId ? { firstFamilyId: moving.familyId } : {})}
          onDone={finishMove}
          onClose={() => setMoving(null)}
        />
      )}
      <div className="flex h-[34px] shrink-0 border-t bg-muted">
        <ToolbarScroll
          className="takeoff-tabs-scroll"
          revealKey={
            tabs.find((entry) =>
              entry.tab.kind === 'summary' ? tab.kind === 'summary' : entry.key === shownKey,
            )?.key
          }
          labels={{
            left: 'Scroll the takeoff’s tabs left',
            right: 'Scroll the takeoff’s tabs right',
          }}
        >
          <div
            className="flex h-[34px] items-end gap-px px-2 pb-1"
            role="tablist"
            aria-label="Takeoff tabs"
          >
            {tabs.map((entry) => {
              const selected =
                entry.tab.kind === 'summary' ? tab.kind === 'summary' : entry.key === shownKey
              return [
                entry.heading ? (
                  <span
                    key={`trade:${entry.key}`}
                    className="ml-2 max-w-40 self-center truncate text-xs text-muted-foreground"
                    title={entry.heading}
                    data-takeoff-trade={entry.heading}
                  >
                    {entry.heading}
                  </span>
                ) : null,
                <Button
                  key={entry.key}
                  role="tab"
                  data-toolbar-item={entry.key}
                  variant="ghost"
                  size="xs"
                  aria-selected={selected}
                  title={entry.note}
                  data-active={selected || undefined}
                  className="rounded-b-none data-active:bg-background data-active:font-medium"
                  onClick={() => {
                    clickedTab.current =
                      entry.tab.kind === 'element'
                        ? { elementId: entry.tab.elementId, asked: summaryAsks.current }
                        : null
                    onTab(entry.tab)
                  }}
                >
                  {entry.attention ? (
                    <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-amber-500" />
                  ) : null}
                  {entry.label}
                </Button>,
              ]
            })}
          </div>
        </ToolbarScroll>
      </div>
      <TakeoffStatusBar projectId={projectId} bidId={bidId} note={statusNote} />
    </div>
  )
}

/** A tab's mark of what is open; none while its bid is on its way. */
const tabNote = (open: number, reading: boolean) =>
  open && !reading ? { note: `${open} open`, attention: true as const } : {}

const groupChoiceId = (groupBy: WorkbookGroupBy) =>
  typeof groupBy === 'string'
    ? groupBy
    : 'set' in groupBy
      ? `set:${groupBy.set}`
      : `field:${groupBy.field}`

const activeColumnIsMeasure = (
  grid: ReturnType<typeof workbookGrid> | null,
  columnId: string | undefined,
) => (columnId ? grid?.specs.get(columnId)?.of === 'measure' : false)
