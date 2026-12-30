/**
 * The Summary tab: a tab beside Markups in the bottom tile strip on the grid (`DataGrid` under a
 * `GridToolbar`), read only. One row per condition in panel order (folders as group headers with
 * subtotals per unit), each expanding into up to three breakdown levels among each zone set, each
 * choice or rule column, Page, Layer and Status, a grand total per unit; columns picked, reordered
 * by the setup, resized and sorted; a filter of conditions, folders, pages, layers, statuses and
 * zones; named views; CSV. A click on a condition or breakdown row selects its objects and zooms to
 * them, as its Show on page button in the grid's gutter does (`rowAction`, ⌘/Ctrl+Enter too); a
 * double-click on a condition opens its dialog. Every setup change is one undoable edit of
 * `records.takeoffSummary` (TE7: the shown columns, their order and widths and the sort feed the
 * grid's layout and come back from it); what is expanded is the tab's own state.
 */
import { PartialTotalsNote } from './partial-totals-note'
import { ChevronDown, ChevronsDownUp, ChevronsUpDown, Filter, LayoutList } from 'lucide-react'
import { useMemo, useState } from 'react'
import { CSV_BOM } from '../../ui/grid/csv'
import { DataGrid } from '../../ui/grid/data-grid'
import { gridExpandNodes } from '../../ui/grid/expand-keys'
import { GridToolbar } from '../../ui/grid/grid-toolbar'
import { type PersonalGridLayout, resolveColumnLayout } from '../../ui/grid/layout'
import { rowActionOnce } from '../../ui/grid/row-action'
import type { GridAdapter, GridRow } from '../../ui/grid/types'
import type { GridView } from '../../ui/grid/view'
import { type ExpandChange, withExpandChange } from '../../ui/lib/expand/levels'
import { usePlatform } from '../../platform/platform-context'
import { Button } from '../../ui/components/button'
import { Dialog, DialogContent, DialogFooter } from '../../ui/components/dialog'
import { DialogNav } from '../../ui/components/dialog-nav'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '../../ui/components/dropdown-menu'
import { Input } from '../../ui/components/input'
import { SearchMenu, SearchMenuSelectTrigger } from '../../ui/components/search-menu'
import {
  applyTakeoffViewMutation,
  deleteTakeoffViewMutation,
  matchingTakeoffView,
  renameTakeoffViewMutation,
  saveTakeoffViewMutation,
  setTakeoffSummaryMutation,
  updateTakeoffViewMutation,
} from '../commands/takeoff'
import type { PdfRunCommand } from '../inspector/run-command'
import type { PdfDocument } from '../model/document'
import { customColumnKey } from '../model/markups-list'
import {
  emptyTakeoffSummaryFilter,
  type PdfTakeoffBreakdown,
  type PdfTakeoffSummaryColumnKey,
  type PdfTakeoffSummaryFilter,
  type PdfTakeoffSummarySetup,
} from '../model/takeoff'
import { conditionsInPanelOrder } from '../model/takeoff-tree'
import type { SheetQuery } from '../store/types'
import { familyRows, familyTreeOf } from './family-rows'
import { useFamilyNames } from './use-family-names'
import {
  breakdownFields,
  breakdownLevelFieldId,
  breakdownName,
  isSummarySelectable,
  SUMMARY_COLUMN_CHOICES,
  type SummaryRow,
  summaryColumnHeading,
  summaryCsv,
  summaryCsvFileName,
  summarySelectedRowIds,
  summaryTable,
  type SummaryTableOptions,
} from './summary'

export interface SummaryPanelProps {
  /** The view: the Summary's setup, conditions and columns. */
  document: PdfDocument
  /** Every page's takeoff (the store's query): what the Summary sums. */
  sheets: SheetQuery
  run: PdfRunCommand
  /** The followed tab's selected objects: their rows are marked. */
  selectedIds: readonly string[]
  /** A row click: select these objects and zoom to them. */
  onShowObjects: (ids: readonly string[]) => void
  /** A double-click on a condition row. */
  onOpenCondition: (typeId: string) => void
  onMessage?: (message: string) => void
  /** The takeoff checklist's allowances by condition id, as rows under their condition. */
  allowances?: SummaryTableOptions['allowances']
  /**
   * "3 conditions hidden" while the tab hides or dims any: the Summary still counts them, so a
   * hidden condition is not read as zero. Absent: none.
   */
  hiddenNote?: string | null
}

const NONE = 'none'
const LEVEL_KINDS = ['page', 'layer', 'status'] as const
type FacetKey = Exclude<keyof PdfTakeoffSummaryFilter, 'zoneIds'>
const FACET_NAMES: Readonly<Record<FacetKey, string>> = {
  conditionIds: 'Condition',
  folderIds: 'Family',
  pageIds: 'Page',
  layerIds: 'Layer',
  statusIds: 'Status',
}
const FACETS = Object.keys(FACET_NAMES) as FacetKey[]

const CSV_MIME = 'text/csv;charset=utf-8'

/** The Summary takes no edits: the grid's paste, fill and clear are refused (TE4 applies to editable tables). */
const READ_ONLY: GridAdapter = {
  readOnly: true,
  isEditable: () => false,
  applyEdit: () => ({ ok: false, reason: 'The Summary is read only.' }),
  undo: () => {},
  redo: () => {},
}

export function SummaryPanel({
  document,
  sheets,
  run,
  selectedIds,
  onShowObjects,
  onOpenCondition,
  onMessage,
  allowances,
  hiddenNote,
}: SummaryPanelProps) {
  const setup = document.records.takeoffSummary
  const { files } = usePlatform()
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set())
  // The Show on page button runs as a click, which shows already: it shows once.
  const [showOnce] = useState(rowActionOnce)
  const [naming, setNaming] = useState<{ mode: 'save' | 'rename'; viewId?: string } | null>(null)
  const familyNames = useFamilyNames(document)
  const table = useMemo(
    () => summaryTable(sheets, document, setup, { expanded, allowances, familyNames }),
    [sheets, document, setup, expanded, allowances, familyNames],
  )
  const selectedRowIds = useMemo(
    () => summarySelectedRowIds(table, selectedIds),
    [table, selectedIds],
  )
  const commit = (mutation: Parameters<PdfRunCommand>[0]) => {
    const refusal = run(mutation)
    if (refusal) onMessage?.(refusal)
    return refusal
  }
  const patch = (change: Partial<PdfTakeoffSummarySetup>) =>
    commit(setTakeoffSummaryMutation(change))
  const currentView = matchingTakeoffView(document.records)
  const [lastViewId, setLastViewId] = useState<string | null>(null)
  const shownView =
    document.records.takeoffViews.find((view) => view.id === (currentView ?? lastViewId)) ?? null
  const changed = !!shownView && currentView !== shownView.id

  // takeoff-fields.md F21: the choice fields, "Split rows by this" first.
  const fieldLevels = breakdownFields(document)
  const breakdownColumns = document.records.markupsList.customColumns.filter(
    (column) => column.kind === 'choice' || column.kind === 'rule',
  )
  const setLevel = (index: number, value: string) => {
    const levels = setup.breakdown.slice(0, index)
    if (value !== NONE) levels.push(levelOfKey(value))
    // Later levels stay unless they repeat the new one.
    for (const later of setup.breakdown.slice(index + 1))
      if (!levels.some((level) => levelKey(level) === levelKey(later))) levels.push(later)
    patch({ breakdown: levels.slice(0, 3) })
  }
  const levelSelect = (index: number) => {
    const level: PdfTakeoffBreakdown | undefined = setup.breakdown[index]
    if (index > setup.breakdown.length) return null
    const taken = new Set(setup.breakdown.filter((_, i) => i !== index).map(levelKey))
    const current = level ? levelKey(level) : NONE
    const choice = (key: string, name: string) => ({
      id: key,
      name,
      checked: key === current,
      disabled: taken.has(key),
    })
    const options = [
      choice(NONE, index === 0 ? 'No breakdown' : 'None'),
      ...fieldLevels.map((field) =>
        choice(
          levelKey({ kind: 'field', fieldId: field.id }),
          breakdownName({ kind: 'field', fieldId: field.id }, document),
        ),
      ),
      ...LEVEL_KINDS.map((kind) => choice(kind, breakdownName({ kind }))),
      // A choice or rule column's values.
      ...breakdownColumns.map((column) =>
        choice(
          levelKey({ kind: 'column', columnId: column.id }),
          breakdownName({ kind: 'column', columnId: column.id }, document),
        ),
      ),
    ]
    // A level whose field or column is gone still shows as chosen.
    if (level && !options.some((option) => option.id === current))
      options.push(choice(current, breakdownName(level, document)))
    const label = `Breakdown level ${index + 1}`
    return (
      <SearchMenu
        key={index}
        label={label}
        noun="breakdowns"
        options={options}
        onPick={(value) => value !== current && setLevel(index, value)}
        trigger={
          <SearchMenuSelectTrigger
            label={label}
            value={options.find((option) => option.checked)?.name ?? ''}
          />
        }
      />
    )
  }
  const zoneChecked = (fieldId: string, name: string) =>
    setup.filter.zoneIds.some((ref) => ref.fieldId === fieldId && ref.name === name)
  const toggleZone = (fieldId: string, name: string, checked: boolean) =>
    patch({
      filter: {
        ...setup.filter,
        zoneIds: checked
          ? [...setup.filter.zoneIds, { fieldId, name }]
          : setup.filter.zoneIds.filter((ref) => !(ref.fieldId === fieldId && ref.name === name)),
      },
    })

  const facetOptions: Record<FacetKey, { value: string; label: string }[]> = {
    conditionIds: conditionsInPanelOrder(document.records).map((type) => ({
      value: type.id,
      label: type.name,
    })),
    folderIds: familyRows(
      document.records,
      familyTreeOf(document.records, familyNames),
      familyNames,
    )
      .filter((row) => row.kind === 'folder')
      .map((row) => ({ value: row.id, label: `${'  '.repeat(row.depth)}${row.name}` })),
    pageIds: sheets.pages().map((page) => ({ value: page.id, label: page.label })),
    layerIds: document.layers.map((layer) => ({ value: layer.id, label: layer.name })),
    statusIds: document.markupStatuses.map((status) => ({ value: status.id, label: status.name })),
  }
  const activeFilters = FACETS.reduce(
    (count, facet) => count + (setup.filter[facet].length ? 1 : 0),
    setup.filter.zoneIds.length ? 1 : 0,
  )
  const shownColumns = new Set<string>(setup.columns.map((column) => column.id))
  const toggleColumn = (field: string, visible: boolean) => {
    const key = field as PdfTakeoffSummaryColumnKey
    if (!visible) {
      if (setup.columns.length === 1) return
      patch({ columns: setup.columns.filter((column) => column.id !== key) })
    } else if (!shownColumns.has(key)) {
      // A column comes back at its place in the picker's order.
      const order = [
        ...SUMMARY_COLUMN_CHOICES,
        ...document.records.markupsList.customColumns.map((c) => customColumnKey(c.id)),
      ] as string[]
      const next = [...setup.columns, { id: key, widthPx: null }].sort(
        (a, b) => order.indexOf(a.id) - order.indexOf(b.id),
      )
      patch({ columns: next })
    }
  }

  const controls = (
    <>
      <PartialTotalsNote query={sheets} />
      {hiddenNote && (
        <span
          role="status"
          className="flex items-center border-l px-2.5 text-xs text-accent-600"
          data-summary-hidden-note=""
          title="Hidden or dimmed in the pages tab; the Summary counts them all"
        >
          {hiddenNote}
        </span>
      )}
      <span className="flex shrink-0 items-center border-l px-2.5 text-xs whitespace-nowrap text-muted-foreground">
        Break down by
      </span>
      {levelSelect(0)}
      {setup.breakdown.length >= 1 && levelSelect(1)}
      {setup.breakdown.length >= 2 && levelSelect(2)}
      {/* One searchable list of every field's values, under the field's heading. */}
      <SearchMenu
        label="Filter"
        noun="filters"
        several
        options={[
          ...FACETS.flatMap((facet) =>
            facetOptions[facet].map((option) => ({
              id: `${facet}\u0000${option.value}`,
              name: option.label,
              group: FACET_NAMES[facet],
              checked: setup.filter[facet].includes(option.value),
            })),
          ),
          // takeoff-fields.md F21: a choice field's values, in its choice order.
          ...fieldLevels.flatMap((field) =>
            (field.choices ?? []).map(({ name }) => ({
              id: `\u0000zone\u0000${field.id}\u0000${name}`,
              name,
              group: `Field: ${field.name}`,
              checked: zoneChecked(field.id, name),
            })),
          ),
        ]}
        onPick={(id) => {
          const [facet, ...rest] = id.split('\u0000')
          if (facet === '') {
            const [, fieldId, name] = rest
            if (fieldId !== undefined && name !== undefined)
              toggleZone(fieldId, name, !zoneChecked(fieldId, name))
            return
          }
          const key = facet as (typeof FACETS)[number]
          const value = rest.join('\u0000')
          const values = setup.filter[key]
          patch({
            filter: {
              ...setup.filter,
              [key]: values.includes(value)
                ? values.filter((each) => each !== value)
                : [...values, value],
            },
          })
        }}
        actions={[
          {
            label: 'Clear filter',
            disabled: !activeFilters,
            onSelect: () => patch({ filter: emptyTakeoffSummaryFilter() }),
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
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button aria-label="View">
            <LayoutList />
            {shownView ? `${shownView.name}${changed ? ' •' : ''}` : 'View'}
            <ChevronDown />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {document.records.takeoffViews.length > 0 && (
            <DropdownMenuLabel className="text-xs font-medium text-muted-foreground">
              Views
            </DropdownMenuLabel>
          )}
          {document.records.takeoffViews.map((view) => (
            <DropdownMenuCheckboxItem
              key={view.id}
              checked={currentView === view.id}
              onCheckedChange={() => {
                if (!commit(applyTakeoffViewMutation(view.id))) setLastViewId(view.id)
              }}
            >
              {view.name}
            </DropdownMenuCheckboxItem>
          ))}
          {document.records.takeoffViews.length > 0 && <DropdownMenuSeparator />}
          <DropdownMenuItem onSelect={() => setNaming({ mode: 'save' })}>
            Save view…
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={!shownView || !changed}
            onSelect={() => shownView && commit(updateTakeoffViewMutation(shownView.id))}
          >
            {shownView ? `Save changes to "${shownView.name}"` : 'Save changes'}
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={!shownView}
            onSelect={() => shownView && setNaming({ mode: 'rename', viewId: shownView.id })}
          >
            Rename…
          </DropdownMenuItem>
          <DropdownMenuItem
            variant="destructive"
            disabled={!shownView}
            onSelect={() => {
              if (shownView && !commit(deleteTakeoffViewMutation(shownView.id))) setLastViewId(null)
            }}
          >
            Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <Button
        aria-label="Expand all"
        onClick={() => setExpanded(new Set(allExpandKeys(sheets, document, setup)))}
      >
        <ChevronsUpDown />
      </Button>
      <Button aria-label="Collapse all" onClick={() => setExpanded(new Set())}>
        <ChevronsDownUp />
      </Button>
    </>
  )

  // TE7: the setup's widths are the grid's layout; a column's own width is its default (Reset width).
  const layout = useMemo<PersonalGridLayout>(() => {
    const widths: Record<string, number> = {}
    for (const column of setup.columns) if (column.widthPx) widths[column.id] = column.widthPx
    return { widths }
  }, [setup.columns])
  const onLayoutChange = (next: PersonalGridLayout) => {
    // A column dragged, hidden, shown again or resized: the setup's columns in the order drawn.
    const drawn = resolveColumnLayout(table.columns, next, { extra: table.extraColumns }).columns
    const columns = drawn.map((column) => ({
      id: column.id,
      widthPx: next.widths?.[column.id] ?? null,
    }))
    if (JSON.stringify(columns) !== JSON.stringify(setup.columns)) patch({ columns })
  }
  const sort: GridView['sort'] = setup.sort
    ? [{ field: setup.sort.columnId, descending: setup.sort.direction === 'descending' }]
    : []
  const toggleRow = (row: GridRow) => {
    const key = (row as SummaryRow).expandKey
    if (!key) return
    setExpanded((current) => {
      const next = new Set(current)
      if (!next.delete(key)) next.add(key)
      return next
    })
  }

  // The expand and collapse keys: the whole tree, with everything open, so ⌘[ reaches rows inside
  // closed ones. Node ids are `GridRow.id`s; the set holds the rows' `expandKey`s.
  const openTree = () => {
    const full = summaryTable(sheets, document, setup, {
      expanded: new Set(allExpandKeys(sheets, document, setup)),
      allowances,
    })
    const keyOf = new Map(
      full.rows.flatMap((row) => {
        const key = (row as SummaryRow).expandKey
        return key ? [[row.id, key] as const] : []
      }),
    )
    return { full, keyOf }
  }
  const expandKeys = {
    nodes: () => {
      const { full, keyOf } = openTree()
      return gridExpandNodes(full.rows, { groups: false }).flatMap((node) => {
        const key = keyOf.get(node.id)
        return key === undefined ? [] : [{ ...node, open: expanded.has(key) }]
      })
    },
    apply: (change: ExpandChange) => {
      const { keyOf } = openTree()
      const keys = (ids: readonly string[]) => ids.flatMap((id) => keyOf.get(id) ?? [])
      setExpanded((current) =>
        withExpandChange(current, 'open', { open: keys(change.open), close: keys(change.close) }),
      )
    },
  }

  const emptyText = table.conditionCount === 0 ? 'No conditions in this PDF.' : undefined
  return (
    <>
      <section
        aria-label="Takeoff Summary"
        data-testid="takeoff-summary"
        className="takeoff-summary absolute inset-0 flex flex-col bg-background text-sm"
      >
        <GridToolbar
          title="Summary"
          label="Summary"
          controls={controls}
          columns={{
            choices: [
              ...SUMMARY_COLUMN_CHOICES.map((id) => ({
                id,
                header: summaryColumnHeading(id),
                visible: shownColumns.has(id),
              })),
              ...document.records.markupsList.customColumns.map((column) => ({
                id: customColumnKey(column.id),
                header: column.name,
                visible: shownColumns.has(customColumnKey(column.id)),
              })),
            ],
            onToggle: toggleColumn,
          }}
          onExportCsv={() =>
            void files.saveFile(
              new Blob([CSV_BOM + summaryCsv(table)], { type: CSV_MIME }),
              summaryCsvFileName(document.name),
              CSV_MIME,
            )
          }
        />
        <DataGrid
          // Clear of the floating toolbar at the tile's bottom (was the schedule view's `pb-24`).
          bottomInset={96}
          label="Takeoff Summary"
          className="min-h-0 flex-1"
          rows={table.rows}
          columns={table.columns}
          extraColumns={table.extraColumns}
          frozenColumns={1}
          adapter={READ_ONLY}
          layout={layout}
          onLayoutChange={onLayoutChange}
          sort={sort}
          sortOnHeaderClick
          onSortChange={(next) => {
            // The Summary sorts by one column: the level clicked last.
            const level = next.at(-1)
            patch({
              sort: level
                ? {
                    columnId: level.field as PdfTakeoffSummaryColumnKey,
                    direction: level.descending ? 'descending' : 'ascending',
                  }
                : null,
            })
          }}
          rowSelection={{
            selectedRowIds,
            onActivateRow: (row) => {
              const summaryRow = row as SummaryRow
              if (!isSummarySelectable(summaryRow)) return
              onShowObjects(summaryRow.markupIds)
              showOnce.did(row.id)
            },
          }}
          // Showing a row's objects has a button of its own.
          rowAction={{
            label: 'Show on page',
            has: (row) => isSummarySelectable(row as SummaryRow),
            onActivate: (row) =>
              showOnce.run(row.id, () => onShowObjects((row as SummaryRow).markupIds)),
          }}
          onActivateCell={(row) => {
            const conditionId = (row as SummaryRow).conditionId
            if (conditionId) onOpenCondition(conditionId)
          }}
          onToggleRow={toggleRow}
          expandKeys={expandKeys}
          stickyGroupHeaders
          emptyText={emptyText}
        />
      </section>
      <ViewNameDialog
        request={naming}
        initial={
          naming?.mode === 'rename'
            ? (document.records.takeoffViews.find((view) => view.id === naming.viewId)?.name ?? '')
            : ''
        }
        onClose={() => setNaming(null)}
        onSubmit={(name) => {
          if (!naming) return null
          if (naming.mode === 'rename' && naming.viewId)
            return run(renameTakeoffViewMutation(naming.viewId, name))
          let added: string | null = null
          const refusal = run(saveTakeoffViewMutation(name, { onAdded: (id) => (added = id) }))
          if (!refusal) setLastViewId(added)
          return refusal
        }}
      />
    </>
  )
}

/**
 * A breakdown level's select value: its kind, `field:<field id>` or `column:<column id>`.
 */
const levelKey = (level: PdfTakeoffBreakdown): string => {
  const fieldId = breakdownLevelFieldId(level)
  if (fieldId !== null) return `field:${fieldId}`
  return level.kind === 'column' ? `column:${level.columnId}` : level.kind
}

const levelOfKey = (key: string): PdfTakeoffBreakdown =>
  key.startsWith('field:')
    ? { kind: 'field', fieldId: key.slice('field:'.length) }
    : key.startsWith('column:')
      ? { kind: 'column', columnId: key.slice('column:'.length) }
      : { kind: key as 'page' | 'layer' | 'status' }

/** Every expandable key of the setup with everything expanded. */
function allExpandKeys(
  sheets: SheetQuery,
  document: PdfDocument,
  setup: PdfTakeoffSummarySetup,
): string[] {
  let keys = new Set<string>()
  for (;;) {
    const table = summaryTable(sheets, document, setup, { expanded: keys })
    const next = new Set(table.expandKeys)
    if (next.size === keys.size) return [...next]
    keys = next
  }
}

function ViewNameDialog({
  request,
  initial,
  onClose,
  onSubmit,
}: {
  request: { mode: 'save' | 'rename' } | null
  initial: string
  onClose: () => void
  onSubmit: (name: string) => string | null
}) {
  return (
    <Dialog open={!!request} onOpenChange={(open) => !open && onClose()}>
      <DialogContent position="tc" innerClassName="p-0">
        {request && (
          <ViewNameContents
            mode={request.mode}
            initial={initial}
            onClose={onClose}
            onSubmit={onSubmit}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

function ViewNameContents({
  mode,
  initial,
  onClose,
  onSubmit,
}: {
  mode: 'save' | 'rename'
  initial: string
  onClose: () => void
  onSubmit: (name: string) => string | null
}) {
  const [name, setName] = useState(initial)
  const [error, setError] = useState<string | null>(null)
  const submit = () => {
    const refusal = onSubmit(name)
    setError(refusal)
    if (!refusal) onClose()
  }
  const title = mode === 'save' ? 'Save view' : 'Rename view'
  return (
    <>
      <DialogNav
        title={title}
        description="A named Summary view: its breakdown, columns, sort and filter."
        crumbs={[{ label: title }]}
      />
      <div className="px-4 py-3">
        <Input
          autoFocus
          aria-label="View name"
          value={name}
          onChange={(event) => setName(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') submit()
          }}
        />
      </div>
      <DialogFooter className="shrink-0 border-t px-4 py-1 sm:flex-col sm:items-stretch">
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="ghost" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="outline" size="sm" disabled={!name.trim()} onClick={submit}>
            {mode === 'save' ? 'Save' : 'Rename'}
          </Button>
        </div>
      </DialogFooter>
    </>
  )
}
