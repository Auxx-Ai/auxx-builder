/**
 * The workbook's Summary (the summary block): three things the tile mounts, all reading aggregates
 * through the lent reader.
 *
 * - **`TakeoffSummaryView`** is the Summary tab (the elements with rows and how many are not started,
 *   WB26; money by category for the chosen bid; ratio checks) and a saved table's tab.
 * - **`TakeoffTotalsBlock`** (`summary-totals.tsx`) is the Summary tab's totals from the drawing,
 *   read after this has painted, so nothing here waits for them.
 * - **`TakeoffSummaryBlock`** goes over an element's rows (whatever the preference says): the tab's
 *   work items as the workbook computes them, with no bid: each with a quantity, its Priced by, and
 *   "· hidden column" where its column waits in Columns; those with none are counted, and Show all
 *   lists them.
 *
 * The ratio checks are the company's cost book benchmarks as the chosen bid computes them (ED10),
 * so they are records, not code, and a project with no bid has none to show.
 */
import { type ReactNode, useCallback, useEffect, useMemo, useState } from 'react'
import { PDF_ONLY } from '../config/app-edition'
import { takeoffPorts } from './contract/ports'
import type { TakeoffElement, TakeoffSummary } from './contract/reader'
import type { TakeoffBookTemplate } from './contract/template'
import type { TakeoffTabRef, TakeoffWorkbookTab } from './contract/tile'
import type { TakeoffUndoTarget } from './contract/write-port'
import { isWorkbookReader } from './reader'
import type { TakeoffWorkItemField } from './contract/work-items'
import { workItemFieldsOf } from './field-columns'
import { workItemColumnId } from './element-grid'
import { usePersonalGridLayout } from '../ui/grid/personal-layout'
import { openConditionCount } from './contract/row-status'
import type { EstimateRatioCheck, EstimateWorkItems } from '../shell/estimate-link'
import { Button } from '../ui/components/button'
import { Notice } from '../ui/components/notice'
import { SearchMenu, type SearchMenuAction } from '../ui/components/search-menu'
import { browserStorage, readJson, writeJson } from '../ui/preference-storage'
import { ScrollArea } from '../ui/components/scroll-area'
import { DataGrid } from '../ui/grid/data-grid'
import {
  DEFAULT_FORMAT,
  type GridColumn,
  type GridFormatContext,
  linkField,
  moneyField,
  numberField,
  textField,
} from '../ui/grid/fields'
import type { GridAdapter, GridMenuItem, GridMenuTarget, GridRow } from '../ui/grid/types'
import { hostChecksOfElement, type TakeoffHostLine } from './host-lines'
import {
  conditionKey,
  conditionsOfElement,
  elementsShown,
  pricedByElement,
  NO_VALUE_LABEL,
  notStartedCount,
  type SavedTableView,
  savedTableOf,
  type SummaryBlock,
  type TakeoffCategoryTotals,
  amountsByElementAndValue,
  workItemFieldBlock,
  workItemMeasures,
} from './summary-model'
import { TakeoffTotalsBlock } from './summary-totals'
import {
  hasOwnBlock,
  NO_OWN_BLOCK,
  type OwnSummaryBlock,
  ownBlockKey,
  parseOwnBlock,
  withSet,
} from './summary-block-own'
import { setBlockFromSheet } from './contract/template-edits'
import { saveTabDefault } from './tab-defaults'
import { useWorkbookPorts } from './use-workbook-ports'
import type { TakeoffWorkbookSummary } from './summary-reader'
import {
  axisNameIn,
  firstSummarySet,
  groupOfElement,
  projectSetOf,
  sameName,
  tableOf,
  type TakeoffProjectSet,
  unitSystemOf,
} from './workbook-setup'

const NO_TEMPLATES: readonly TakeoffBookTemplate[] = []
const NO_SETS: readonly TakeoffProjectSet[] = []
const NO_ELEMENTS: readonly TakeoffElement[] = []

const READ_ONLY: GridAdapter = {
  readOnly: true,
  isEditable: () => false,
  applyEdit: () => ({ ok: false, reason: 'The Summary is read only.' }),
  undo: () => {},
  redo: () => {},
}

/** Grid columns and rows drawn at their full height, one under the other. */
function SummaryGrid({
  label,
  columns,
  rows,
  frozen = 1,
  onActivate,
  contextMenuItems,
}: {
  label: string
  columns: readonly GridColumn[]
  rows: readonly GridRow[]
  frozen?: number
  onActivate?: (row: GridRow, columnId: string) => void
  contextMenuItems?: (target: GridMenuTarget) => GridMenuItem[]
}) {
  return (
    <div data-takeoff-summary-grid={label}>
      <DataGrid
        label={label}
        fitHeight
        columns={columns}
        rows={rows}
        frozenColumns={frozen}
        adapter={READ_ONLY}
        {...(onActivate ? { onActivateCell: onActivate } : {})}
        {...(contextMenuItems ? { contextMenuItems } : {})}
      />
    </div>
  )
}

const quantityColumn = (id: string, header: string, format: GridFormatContext): GridColumn => ({
  id,
  header,
  width: 100,
  field: numberField(1, format, 'none'),
  editable: false,
})

const textColumn = (id: string, header: string, width: number): GridColumn => ({
  id,
  header,
  width,
  field: textField(),
  editable: false,
})

function Section({
  title,
  note,
  actions,
  children,
}: {
  title: string
  note?: string
  /** Controls at the heading's end (the summary block's Split by and Work items). */
  actions?: ReactNode
  children: React.ReactNode
}) {
  return (
    <section className="flex flex-col gap-1">
      <div className="flex items-baseline gap-2">
        <h2 className="shrink-0 text-sm font-medium">{title}</h2>
        {note ? (
          <span className="min-w-0 truncate text-xs text-muted-foreground">{note}</span>
        ) : null}
        {actions ? (
          <div className="ml-auto flex shrink-0 items-center gap-1 self-center">{actions}</div>
        ) : null}
      </div>
      {children}
    </section>
  )
}

/** What the workbook's reads answer now; asked again when the takeoff or the setup moves. */
function useWorkbook(projectId: string) {
  const [read, setRead] = useState<{
    projectId: string
    summary: TakeoffSummary
    templates: readonly TakeoffBookTemplate[]
    workbook: TakeoffWorkbookSummary | null
    sets: readonly TakeoffProjectSet[]
    /** Moves with every answer, so what hangs on this read is asked again. */
    tick: number
  } | null>(null)
  const [refusal, setRefusal] = useState<string | null>(null)
  useEffect(() => {
    let current = true
    let unsubscribe = () => {}
    let tick = 0
    void takeoffPorts().then(({ reader }) => {
      if (!current) return
      const workbook = isWorkbookReader(reader) ? (reader.workbook ?? null) : null
      const ask = () =>
        void (async () => {
          const summary = await reader.summary(projectId)
          if (!current) return
          if ('refusal' in summary) {
            setRefusal(summary.refusal)
            return
          }
          const templates = workbook ? await workbook.templates(projectId) : []
          const sets = workbook ? await workbook.sets(projectId) : []
          if (!current) return
          setRefusal(null)
          setRead({
            projectId,
            summary,
            templates,
            workbook,
            sets: Array.isArray(sets) ? sets : [],
            tick: ++tick,
          })
        })()
      unsubscribe = reader.subscribe(projectId, ask)
      ask()
    })
    return () => {
      current = false
      unsubscribe()
    }
  }, [projectId])
  return { read: read?.projectId === projectId ? read : null, refusal }
}

/**
 * The chosen bid's work items; null until read, or with none. Asked only when `bidId` is given, so
 * a view that shows none passes null and costs nothing. The takeoff's figures never wait for this:
 * a view shows them, and `pending` says the money is on its way. The answer is kept in the link by
 * revision, so asking again for an unchanged bid is cheap.
 */
function useBidFigures(
  workbook: TakeoffWorkbookSummary | null | undefined,
  projectId: string,
  bidId: string | null,
  tick: number,
) {
  const [figures, setFigures] = useState<{ key: string; items: EstimateWorkItems } | null>(null)
  const [refusal, setRefusal] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const key = `${projectId}\u0000${bidId}`
  useEffect(() => {
    if (!workbook || !bidId) return
    let current = true
    setPending(true)
    void workbook
      .workItems(projectId, bidId)
      .then((answer) => {
        if (!current) return
        if ('refusal' in answer) setRefusal(answer.refusal)
        else {
          setRefusal(null)
          setFigures({ key, items: answer })
        }
      })
      .catch((error: unknown) => {
        if (current) setRefusal(error instanceof Error ? error.message : 'The bid cannot be read.')
      })
      .finally(() => {
        if (current) setPending(false)
      })
    return () => {
      current = false
    }
  }, [workbook, projectId, bidId, key, tick])
  return {
    bid: bidId && figures?.key === key ? figures.items : null,
    refusal,
    pending: !!bidId && pending,
  }
}

/** The takeoff over `set`. */
function useCategories(
  workbook: TakeoffWorkbookSummary | null | undefined,
  projectId: string,
  set: TakeoffProjectSet | null,
  tick: number,
) {
  const [totals, setTotals] = useState<TakeoffCategoryTotals | null>(null)
  const name = set?.name
  const templateId = set?.templateId
  useEffect(() => {
    if (!workbook || !name) {
      setTotals(null)
      return
    }
    let current = true
    const wanted = { name, ...(templateId ? { templateId } : {}) }
    void workbook.categories(projectId, wanted).then((answer) => {
      if (current) setTotals('refusal' in answer ? null : answer)
    })
    return () => {
      current = false
    }
  }, [workbook, projectId, name, templateId, tick])
  return totals
}

/** The bid shown: the one the workbook's toolbar picks, else the project's first. */
const bidShown = (summary: TakeoffSummary | undefined, picked: string | null | undefined) =>
  summary?.bids.find((entry) => entry.id === picked) ?? summary?.bids[0] ?? null

/**
 * The set a block spreads over: the company's by id, else what the bid or the project has first. A
 * set the bid sorts by comes as the bid names it, so a project's own by name.
 */
const blockSet = (
  ref: Parameters<typeof projectSetOf>[1] | undefined,
  bid: EstimateWorkItems | null,
  sets: readonly TakeoffProjectSet[],
): TakeoffProjectSet | null => {
  const company = ref && projectSetOf(sets, ref)
  if (company) return company
  const first = bid?.sets[0]
  if (!first) return sets[0] ?? null
  return sets.find((set) => sameName(set.name, first)) ?? { name: first }
}

const NO_ROWS_COLUMN = 'name'

/**
 * The block's columns and rows, the lines from other tabs first: read-only, outside its check, and
 * with a long block's scroll they would sit below it and read as missing.
 */
export function blockGrid(
  block: SummaryBlock,
  hostLines: readonly TakeoffHostLine[],
  nameHeader: string,
  format: GridFormatContext,
) {
  const shown = [
    ...new Set([...block.columns, ...hostLines.flatMap((line) => Object.keys(line.cells))]),
  ]
  const spread = shown.length > 0
  // WE7: work items with no bid say what prices them in place of an item code.
  const priced = block.rows.some((row) => row.pricedBy !== undefined)
  const columns: GridColumn[] = [
    ...(priced ? [] : [textColumn('code', 'Item', 70)]),
    textColumn(NO_ROWS_COLUMN, nameHeader, 200),
    textColumn('unit', 'Unit', 50),
    ...shown.map((value) => quantityColumn(`value:${value}`, value, format)),
    quantityColumn('total', priced ? 'Quantity' : 'Total', format),
    ...(priced ? [textColumn('pricedBy', 'Priced by', 170)] : []),
    ...(block.setName || hostLines.length ? [textColumn('check', 'Check', 170)] : []),
  ]
  const lines: GridRow[] = block.rows.map((row) => ({
    id: row.id,
    kind: 'line',
    depth: 0,
    values: {
      code: row.code ?? '',
      name: row.hiddenColumn ? `${row.name} · hidden column` : row.name,
      ...(row.pricedBy !== undefined ? { pricedBy: row.pricedBy } : {}),
      unit: row.unit,
      ...Object.fromEntries(shown.map((value) => [`value:${value}`, row.cells[value]])),
      total: row.total,
      check: row.adds
        ? 'Adds up'
        : `${numberField(1, format, 'none').format(row.noValue)} ${NO_VALUE_LABEL}`,
    },
    ...(spread && !row.adds
      ? { marks: { check: { kind: 'warning', title: 'What no category value holds.' } } }
      : {}),
  }))
  const hosted = hostLines.map(
    (line): GridRow => ({
      id: line.id,
      kind: 'line',
      depth: 0,
      values: {
        code: line.code ?? '',
        name: `${line.name}, from ${line.fromLabel.toLowerCase()}`,
        unit: line.unit,
        ...Object.fromEntries(shown.map((value) => [`value:${value}`, line.cells[value]])),
        total: line.total,
        check: `Read only, priced on ${line.fromLabel}`,
      },
    }),
  )
  return { columns, rows: [...hosted, ...lines] }
}

/** The project's condition names, by `conditionKey`. */
function useConditionNames(
  workbook: TakeoffWorkbookSummary | null | undefined,
  projectId: string,
  tick: number,
) {
  const [names, setNames] = useState<ReadonlyMap<string, string>>(new Map())
  useEffect(() => {
    if (!workbook) return
    let current = true
    void workbook.conditionNames(projectId).then((next) => {
      if (current) setNames(next)
    })
    return () => {
      current = false
    }
  }, [workbook, projectId, tick])
  return names
}

/** The person's own block over tab `elementId`, kept in this browser (`summary-block-own.ts`). */
function useOwnBlock(elementId: string): [OwnSummaryBlock, (next: OwnSummaryBlock) => void] {
  const key = ownBlockKey(elementId)
  const read = useCallback(
    () => readJson(browserStorage(), key, parseOwnBlock, () => NO_OWN_BLOCK),
    [key],
  )
  const [held, setHeld] = useState(() => ({ key, own: read() }))
  const own = held.key === key ? held.own : read()
  const set = useCallback(
    (next: OwnSummaryBlock) => {
      writeJson(browserStorage(), key, next)
      setHeld({ key, own: next })
    },
    [key],
  )
  return [own, set]
}

/** A tab's work item with its field's setup key, which names its grid column. */
type TabWorkItem = TakeoffWorkItemField & { key: string }

/**
 * WE7: tab `elementId`'s work items as the workbook reads them (its setup's fields with a work item);
 * null until read.
 */
function useTabWorkItems(projectId: string, elementId: string, tick: number) {
  const at = `${projectId}\u0000${elementId}`
  const [held, setHeld] = useState<{ at: string; items: readonly TabWorkItem[] } | null>(null)
  useEffect(() => {
    let current = true
    void takeoffPorts().then(async ({ reader }) => {
      if (!isWorkbookReader(reader)) return
      const setup = await reader.elementSetup(projectId, elementId)
      if (!current) return
      const fields = 'refusal' in setup ? [] : (setup.fields ?? [])
      const items = fields.flatMap((field): TabWorkItem[] => {
        const [item] = workItemFieldsOf({ fields: [field] })
        return item ? [{ ...item, key: field.key }] : []
      })
      setHeld({ at, items })
    })
    return () => {
      current = false
    }
  }, [projectId, elementId, tick, at])
  return held?.at === at ? held.items : null
}

/**
 * The summary block of element `elementId`: mounted over its rows. WE7, WE34: the tab's work items
 * as the workbook computes them, with no bid, whatever the preference says.
 */
export function TakeoffSummaryBlock({
  projectId,
  elementId,
  onRead,
}: {
  projectId: string
  elementId: string
  /** The block's first full answer for `elementId`: what it shows has its height. */
  onRead?: (elementId: string) => void
}) {
  const { read } = useWorkbook(projectId)
  const element = read?.summary.elements.find((entry) => entry.id === elementId)
  const ports = useWorkbookPorts()
  const [own, setOwn] = useOwnBlock(elementId)
  const tabWorkItems = useTabWorkItems(projectId, elementId, read?.tick ?? 0)
  // The person's own layout of the tab's grid (`takeoff-workbook.tsx`): what they hid stays listed.
  const [layout] = usePersonalGridLayout(`auxx:takeoff:workbook:${elementId}:layout`)
  const [showAllItems, setShowAllItems] = useState(false)
  const place = read && element ? groupOfElement(read.templates, element) : null
  const company = place?.group.summaryBlock.set
  const tabSet = read ? blockSet(company, null, read.sets) : null
  // The person's set, by name: the project's; gone, the tab's again.
  const ownSet = own.set
    ? (read?.sets.find((entry) => sameName(entry.name, own.set ?? '')) ?? null)
    : null
  const set = ownSet ?? tabSet
  const setName = set?.name ?? null
  const totals = useCategories(read?.workbook, projectId, set, read?.tick ?? 0)
  const format = DEFAULT_FORMAT
  const answered = !!read && (!element || !!tabWorkItems) && (!setName || !!totals)
  useEffect(() => {
    if (answered) onRead?.(elementId)
  }, [answered, elementId, onRead])
  if (!read || !element) return null
  // A tab not started has nothing to add up.
  if (!element.rowCount) return null
  const filter = conditionsOfElement(element)
  const system = unitSystemOf(read.templates, place?.book.bookId)
  const block = workItemFieldBlock(
    totals,
    filter,
    workItemMeasures(element.workItems, element.totals),
    (tabWorkItems ?? []).map((item) => ({
      ...item,
      columnShown: !layout.hidden?.includes(workItemColumnId(item.key)),
    })),
    system,
    { showAll: showAllItems },
  )
  const { columns, rows } = blockGrid(block, [], 'Work item', format)
  const open = openConditionCount(element, null)
  const setNames = [
    ...new Map(read.sets.map((entry) => [entry.name.trim().toLowerCase(), entry.name])).values(),
  ]
  const isOwn = hasOwnBlock(own)
  const shared: SearchMenuAction[] = place
    ? [
        {
          label: "Save as this tab's default",
          disabled: !isOwn || !ports,
          onSelect: () => {
            if (!ports) return
            // F14: the book's choice field of that name, which a former category set became.
            const named = own.set
              ? place.book.template.fields?.find(
                  (entry) => entry.kind === 'choice' && sameName(entry.name, own.set ?? ''),
                )
              : undefined
            void saveTabDefault({
              ports,
              projectId,
              bookId: place.book.bookId,
              tabName: place.group.name,
              what: 'summary block',
              edit: (records) =>
                own.set && !named
                  ? {
                      refusal: `${own.set} is this project's own set, so ${place.book.bookName} cannot split by it.`,
                    }
                  : setBlockFromSheet(place.group.id, records, {
                      ...(named ? { set: { id: named.id, name: named.name } } : {}),
                      ...(own.out ? { out: own.out } : {}),
                      ...(own.in ? { in: own.in } : {}),
                    }),
              saved: () => setOwn(NO_OWN_BLOCK),
            })
          },
        },
        {
          label: "Reset to this tab's default",
          disabled: !isOwn,
          onSelect: () => setOwn(NO_OWN_BLOCK),
        },
      ]
    : []
  const actions = setNames.length ? (
    <SearchMenu
      label="Split by"
      noun="category sets"
      heading="Split the totals by"
      trigger={
        <Button size="xs" variant="ghost" data-testid="takeoff-summary-split">
          {`Split by ${set?.name ?? 'nothing'}`}
        </Button>
      }
      options={setNames.map((name) => ({
        id: name,
        name,
        checked: !!set && sameName(set.name, name),
      }))}
      actions={shared}
      onPick={(name) => setOwn(withSet(own, tabSet && sameName(tabSet.name, name) ? null : name))}
    />
  ) : null
  return (
    <div className="p-2" data-takeoff-summary-block={elementId}>
      <Section
        title="Work items"
        note={[
          block.setName ? `by ${set?.name ?? block.setName}` : null,
          open ? `${open} open` : null,
          isOwn ? "your own, not the tab's default" : null,
        ]
          .filter(Boolean)
          .join(' · ')}
        actions={place ? actions : undefined}
      >
        {rows.length ? (
          <SummaryGrid label="Summary block" columns={columns} rows={rows} frozen={2} />
        ) : null}
        {block.hidden ? (
          <p
            className="text-xs text-muted-foreground"
            data-takeoff-summary-no-quantity={block.hidden}
          >
            {showAllItems
              ? `${block.hidden} ${block.hidden === 1 ? 'work item has' : 'work items have'} no quantity on this job and give no estimate line. `
              : `${block.hidden} ${block.hidden === 1 ? 'work item has' : 'work items have'} no quantity on this job and ${block.hidden === 1 ? 'is' : 'are'} listed only when asked. They give no estimate line. `}
            <Button
              size="xs"
              variant="ghost"
              data-testid="takeoff-summary-show-all"
              onClick={() => setShowAllItems(!showAllItems)}
            >
              {showAllItems
                ? 'Show only those with a quantity'
                : `Show all ${(tabWorkItems ?? []).length}`}
            </Button>
          </p>
        ) : null}
      </Section>
    </div>
  )
}

const checkRange = (check: EstimateRatioCheck) =>
  check.min === undefined && check.max === undefined
    ? 'No range'
    : `${check.min ?? '…'} to ${check.max ?? '…'}`

const CHECK_WORDS: Record<EstimateRatioCheck['status'], string> = {
  ok: 'In range',
  low: 'Below range',
  high: 'Above range',
  noRange: 'No range',
  error: 'Cannot compute',
}

function RatioChecks({
  checks,
  format,
}: {
  checks: readonly EstimateRatioCheck[]
  format: GridFormatContext
}) {
  const columns = [
    textColumn('name', 'Check', 240),
    quantityColumn('value', 'Value', format),
    textColumn('unit', 'Unit', 70),
    textColumn('range', 'Normal', 120),
    textColumn('status', 'Status', 120),
  ]
  const rows: GridRow[] = checks.map((check) => ({
    id: check.id,
    kind: 'line',
    depth: 0,
    values: {
      name: check.name,
      value: check.value,
      unit: check.unit,
      range: checkRange(check),
      status: CHECK_WORDS[check.status],
    },
    ...(check.status === 'low' || check.status === 'high'
      ? { marks: { status: { kind: 'warning', title: 'Outside the normal range.' } } }
      : {}),
  }))
  return <SummaryGrid label="Ratio checks" columns={columns} rows={rows} />
}

/** The elements with their rows and the bid's money, by value and in total. */
function ElementsGrid({
  elements,
  bid,
  setName,
  format,
  onOpen,
}: {
  /** Every element: money is owned by any of them, shown or not. */
  elements: readonly TakeoffElement[]
  bid: EstimateWorkItems | null
  setName: string | null
  format: GridFormatContext
  onOpen: (elementId: string) => void
}) {
  const money = moneyField(format)
  const amounts = bid ? amountsByElementAndValue(bid, elements, setName) : null
  const moneyColumn = (id: string, header: string): GridColumn => ({
    id,
    header,
    width: 110,
    field: { ...money, aggregate: 'none' },
    editable: false,
  })
  const columns: GridColumn[] = [
    { id: 'element', header: 'Element', width: 200, field: linkField(), editable: false },
    quantityColumn('rows', 'Rows', format),
    ...(amounts?.values ?? []).map((value) => moneyColumn(`value:${value}`, value)),
    ...(amounts ? [moneyColumn('total', 'Total')] : []),
    textColumn('open', 'Open', 130),
  ]
  const rows: GridRow[] = elementsShown(elements, amounts?.byElement).map((element) => {
    const row = amounts?.byElement.get(element.id)
    const flagged = hostChecksOfElement(bid, element).length
    const opened = openConditionCount(element, bid)
    const open = [opened ? `${opened} open` : '', flagged ? `${flagged} to check` : '']
      .filter(Boolean)
      .join(', ')
    return {
      id: element.id,
      kind: 'line',
      depth: 0,
      values: {
        element: element.label,
        rows: element.rowCount,
        ...Object.fromEntries(
          (amounts?.values ?? []).map((value) => [`value:${value}`, row?.cells[value]]),
        ),
        total: row?.total ?? 0,
        open,
      },
      ...(open
        ? {
            marks: {
              open: {
                kind: 'warning',
                title: PDF_ONLY
                  ? 'Rows with a missing size or field, or work with no template or Built on.'
                  : 'Rows with no pricing, or work with no template or Built on.',
              },
            },
          }
        : {}),
    }
  })
  if (amounts?.outside)
    rows.push({
      id: 'outside',
      kind: 'line',
      depth: 0,
      values: { element: 'Not in the takeoff', total: amounts.outside },
    })
  if (amounts)
    rows.push({
      id: 'total',
      kind: 'grand-total',
      depth: 0,
      label: 'Total priced',
      values: { total: amounts.total },
    })
  return (
    <SummaryGrid
      label="Elements"
      columns={columns}
      rows={rows}
      onActivate={(row, columnId) => {
        if (columnId === 'element' && elements.some((element) => element.id === row.id))
          onOpen(row.id)
      }}
    />
  )
}

function SavedTable({
  view,
  label,
  format,
  pending,
}: {
  view: SavedTableView
  label: string
  format: GridFormatContext
  pending: boolean
}) {
  if (view.status === 'needs-bid')
    return (
      <Notice tone="neutral" layout="box">
        {pending
          ? 'Calculating the bid…'
          : `This table adds up a work item, which ${PDF_ONLY ? 'this app does not calculate' : 'a bid calculates. Add an estimate to the project'}.`}
      </Notice>
    )
  if (view.status === 'one-set')
    return (
      <Notice tone="neutral" layout="box">
        A drawn measure adds up by one set at a time: use the same set for rows and columns.
      </Notice>
    )
  if (view.status === 'no-set')
    return (
      <Notice tone="neutral" layout="box">
        {`This project has no set called ${view.setName}.`}
      </Notice>
    )
  const columns = [
    textColumn('label', view.unit ? `${label} (${view.unit})` : label, 240),
    ...view.columns.map((value) => quantityColumn(`value:${value}`, value, format)),
    quantityColumn('total', 'Total', format),
  ]
  const totals: Record<string, number> = {}
  const rows: GridRow[] = view.rows.map((row) => {
    totals.total = (totals.total ?? 0) + row.total
    for (const value of view.columns)
      totals[`value:${value}`] = (totals[`value:${value}`] ?? 0) + (row.cells[value] ?? 0)
    return {
      id: row.id,
      kind: 'line',
      depth: 0,
      values: {
        label: row.label,
        ...Object.fromEntries(view.columns.map((value) => [`value:${value}`, row.cells[value]])),
        total: row.total,
      },
    }
  })
  rows.push({ id: 'total', kind: 'grand-total', depth: 0, label: 'Total', values: totals })
  return <SummaryGrid label={label} columns={columns} rows={rows} />
}

/** The Summary tab, or saved table `tab.tableId`. */
export function TakeoffSummaryView({
  projectId,
  tab,
  bidId,
  onTab,
  onStep,
}: {
  projectId: string
  tab: Exclude<TakeoffWorkbookTab, { kind: 'element' }>
  /** The bid the workbook's toolbar picks. */
  bidId?: string | null
  onTab: (tab: TakeoffTabRef) => void
  /** A sign-off's undo step, for the workbook's list. */
  onStep?: (undo: TakeoffUndoTarget) => void
}) {
  const { read, refusal } = useWorkbook(projectId)
  const chosen = bidShown(read?.summary, bidId)
  const tick = read?.tick ?? 0
  const templates = read?.templates ?? NO_TEMPLATES
  const sets = read?.sets ?? NO_SETS
  const saved = tab.kind === 'table' ? tableOf(templates, tab.tableId) : null
  const table = saved?.table ?? null
  // WE7: a work item that is a field of a book reads as its measure, with no bid.
  const workItemFields = useMemo(
    () =>
      templates.flatMap(({ template }) =>
        (template.fields ?? []).flatMap((field) =>
          field.workItem ? [{ templateId: field.id, name: field.name }] : [],
        ),
      ),
    [templates],
  )
  const fieldTable =
    table?.value.kind === 'workItem' &&
    workItemFields.some(
      (field) => table.value.kind === 'workItem' && field.templateId === table.value.workItem.id,
    )
  // A table of a drawn measure shows no money, so it asks the bid nothing.
  const figures = useBidFigures(
    read?.workbook,
    projectId,
    table?.value.kind === 'measure' || fieldTable ? null : (chosen?.id ?? null),
    tick,
  )
  const { bid, pending } = figures
  const axis = table?.columns ?? (table?.rows.kind === 'set' ? table.rows : undefined)
  const axisName = axis && axisNameIn(sets, axis)
  const set = axisName
    ? (sets.find((entry) => sameName(entry.name, axisName)) ?? null)
    : blockSet(firstSummarySet(templates), bid, sets)
  const known = set && sets.some((entry) => sameName(entry.name, set.name)) ? set : null
  const categories = useCategories(read?.workbook, projectId, known, tick)
  const names = useConditionNames(read?.workbook, projectId, tick)
  const format = useMemo(
    () => ({ ...DEFAULT_FORMAT, currency: chosen?.currency ?? DEFAULT_FORMAT.currency }),
    [chosen?.currency],
  )
  if (refusal) return <Notice layout="box">{refusal}</Notice>
  if (!read) return null
  const { summary } = read
  const notStarted = notStartedCount(summary.elements)
  const totalsBlock =
    tab.kind === 'summary' ? (
      <TakeoffTotalsBlock
        projectId={projectId}
        workbook={read.workbook}
        tick={tick}
        {...(onStep ? { onStep } : {})}
      />
    ) : null
  const body = table ? (
    <SavedTable
      label={table.label}
      format={format}
      pending={pending}
      view={savedTableOf(table, {
        elements: summary.elements,
        conditionName: (scopeId, conditionId) =>
          names.get(conditionKey(scopeId, conditionId)) ?? null,
        bid,
        categories: table.value.kind === 'measure' || fieldTable ? categories : null,
        system: unitSystemOf(templates, saved?.book.bookId),
        axisName: (entry) => axisNameIn(sets, entry),
        workItemFields,
      })}
    />
  ) : tab.kind === 'table' ? (
    <Notice tone="neutral" layout="box">
      That table is no longer in the company template.
    </Notice>
  ) : !summary.elements.length ? (
    <>
      <p className="text-xs text-muted-foreground">This project has no conditions yet.</p>
      {totalsBlock}
    </>
  ) : (
    <>
      <Section
        title="Elements"
        note={[
          chosen
            ? `Money for ${chosen.name}${pending && !bid ? ' on its way' : ''}`
            : 'Rows of the takeoff',
          notStarted ? `${notStarted} not started` : null,
        ]
          .filter(Boolean)
          .join(' · ')}
      >
        {elementsShown(
          summary.elements,
          bid ? pricedByElement(bid, summary.elements).byElement : undefined,
        ).length ? (
          <ElementsGrid
            elements={summary.elements}
            bid={bid}
            setName={set?.name ?? null}
            format={format}
            onOpen={(elementId) => onTab({ kind: 'element', elementId })}
          />
        ) : (
          <p className="text-xs text-muted-foreground" data-takeoff-not-started={notStarted}>
            {`Not started: no element has rows yet.`}
          </p>
        )}
      </Section>
      {bid ? (
        <p className="text-xs text-muted-foreground">
          {`The bid's direct cost is ${moneyField(format).format(bid.direct)}, with the lines that read no takeoff.`}
        </p>
      ) : null}
      {!PDF_ONLY && (
        <Section title="Checks" note="The company's ratio checks, on this bid">
          {bid?.checks.length ? (
            <RatioChecks checks={bid.checks} format={format} />
          ) : (
            <p className="text-xs text-muted-foreground">
              {bid
                ? 'The cost book has no ratio checks.'
                : pending
                  ? 'Calculating the bid…'
                  : 'Ratio checks read a bid; choose or add an estimate.'}
            </p>
          )}
        </Section>
      )}
      {totalsBlock}
    </>
  )
  return (
    <ScrollArea className="min-h-0 flex-1" noFade>
      <div className="flex flex-col gap-3 p-3" data-takeoff-summary={projectId}>
        {!summary.coverage.complete && summary.coverage.message ? (
          <Notice layout="box">{summary.coverage.message}</Notice>
        ) : null}
        {figures.refusal ? <Notice layout="box">{figures.refusal}</Notice> : null}
        {!bid && categories?.corrections ? (
          <Notice tone="neutral" layout="box">
            {`${categories.corrections} corrected ${categories.corrections === 1 ? 'value is' : 'values are'} not in these drawn totals${PDF_ONLY ? '' : "; a bid's figures hold them"}.`}
          </Notice>
        ) : null}
        {body}
      </div>
    </ScrollArea>
  )
}

const KEY: readonly (readonly [color: string, label: string])[] = [
  ['bg-info', 'Corrected on the takeoff'],
  ...(PDF_ONLY ? [] : [['bg-violet-500', 'This bid only'] as const]),
  ['bg-green-600', 'From a category'],
  ['bg-amber-500', 'Needs attention'],
]

/**
 * The line under the workbook: what is priced, what is open, and what the marks mean. Open counts
 * the conditions with a row reading Not priced or Needs attention for the bid chosen here
 * (`openConditionCount`, WB74); nothing while that bid is on its way.
 */
export function TakeoffStatusBar({
  projectId,
  bidId,
  note,
}: {
  projectId: string
  bidId: string | null
  /** What the tab's rows leave out, on one line. */
  note?: string
}) {
  const { read } = useWorkbook(projectId)
  const chosen = bidId ? (read?.summary.bids.find((entry) => entry.id === bidId) ?? null) : null
  const { bid } = useBidFigures(read?.workbook, projectId, chosen?.id ?? null, read?.tick ?? 0)
  const elements = read?.summary.elements ?? NO_ELEMENTS
  const format = { ...DEFAULT_FORMAT, currency: chosen?.currency ?? DEFAULT_FORMAT.currency }
  const priced = bid ? amountsByElementAndValue(bid, elements, null).total : null
  const open =
    chosen && !bid
      ? null
      : elements.reduce((sum, element) => sum + openConditionCount(element, bid), 0)
  return (
    <div
      className="flex h-6 shrink-0 items-center gap-3 overflow-hidden border-t px-3 text-xs whitespace-nowrap text-muted-foreground"
      data-testid="takeoff-status"
    >
      {priced !== null && chosen ? (
        <span className="min-w-0 truncate tabular-nums">
          {moneyField(format).format(priced)} priced for {chosen.name}
        </span>
      ) : null}
      {open === null ? null : (
        <span
          title={`Conditions with a row reading ${PDF_ONLY ? '' : 'Not priced or '}Needs attention`}
          data-testid="takeoff-open-count"
        >
          {open} open
        </span>
      )}
      <span className="min-w-0 flex-1 truncate" title={note || undefined}>
        {note}
      </span>
      {KEY.map(([color, label]) => (
        <span key={label} className="flex items-center gap-1 @max-5xl/workbook:hidden">
          <i aria-hidden className={`size-1.5 rounded-full ${color}`} />
          {label}
        </span>
      ))}
    </div>
  )
}
