/**
 * A cost book's Takeoff template tab as the workbook's grid (mockup "Work items on the takeoff
 * sheet", screen 1): the "Taken off" band of the tab's fields and measures, the teal "Work items"
 * band, example rows in italics that are not saved, a Total row, + Work item in the strip and a +
 * after the last column, the Columns menu, and the work item panel for the selected work item
 * column.
 *
 * The grid is the project sheet's (`workbookGrid`), fed the example rows `template-example-rows.ts`
 * builds; the work items on them are worked out by the PDF side's one evaluator, which the cost book
 * lends as `examples`. Example values typed here live in this view only and are never saved; every
 * edit of a work item goes to the book through the panel, as before.
 */
import { ChevronDown, Columns3, List, Plus } from 'lucide-react'
import { type MouseEvent, type ReactNode, useMemo, useRef, useState } from 'react'
import type { TemplateExampleAnswer, TemplateExampleAsk } from '../shell/template-examples'
import { Badge } from '../ui/components/badge'
import { Button } from '../ui/components/button'
import { SearchMenu } from '../ui/components/search-menu'
import { SimpleTooltip } from '../ui/components/tooltip'
import { TreeRow } from '../ui/components/tree-row'
import { DataGrid, type DataGridApi } from '../ui/grid/data-grid'
import { GridToolbar } from '../ui/grid/grid-toolbar'
import { layoutColumnChoices, type PersonalGridLayout, toggleLayoutColumn } from '../ui/grid/layout'
import type { GridRowHeight } from '../ui/grid/row-style'
import type { CellRange, GridAdapter, GridRowStyle } from '../ui/grid/types'
import type { TakeoffFieldValue } from './contract/fields'
import type { TakeoffTemplate, TakeoffTemplateGroup } from './contract/template'
import type { TemplateBookRecord, TemplateEdit } from './contract/template-edits'
import type { TemplateBookTable } from './contract/work-item-edits'
import { gridCellWrite, workbookCellEditable, workbookGrid } from './element-grid'
import {
  EXAMPLE_BAND,
  EXAMPLE_NOTE,
  EXAMPLE_SOURCE,
  exampleWorkItemTables,
  templateExampleAsks,
  templateExampleLayout,
  templateExampleRows,
  templateExampleSetup,
  templateExampleSpecs,
  type TemplateExampleTyped,
} from './template-example-rows'
import { WorkItemPanel } from './work-item-panel'
import { tabWorkItems, workItemExampleRows, workItemsColumnsMenu } from './work-item-panel-model'
import { pricedByNamesOf, templateFieldNames, templateWorkItemPricedBy } from './work-item-columns'
import { elementLayoutOf } from './workbook-setup'

/** The evaluator the cost book lends, bound to its book: one answer per ask, null when it cannot. */
export type TemplateExampleFormulas = (
  asks: readonly TemplateExampleAsk[],
) => readonly TemplateExampleAnswer[] | null

/** The Status column says nothing of an example row: it waits under Show hidden columns. */
const STATUS_HEADER = 'Status'

type Typed = Map<
  string,
  {
    measures?: Record<string, number | null>
    values?: Record<string, TakeoffFieldValue | null>
  }
>

export interface TemplateGridProps {
  template: TakeoffTemplate
  group: TakeoffTemplateGroup
  records: readonly TemplateBookRecord[]
  tables: readonly TemplateBookTable[]
  /** The evaluator, lent by the cost book; null or absent: the work items read blank, and it says so. */
  examples?: TemplateExampleFormulas | null
  readOnly: boolean
  commit(edit: TemplateEdit, label: string): string | null | Promise<string | null>
  saveTable?(
    table: TemplateBookTable,
    label: string,
    edit?: TemplateEdit,
  ): string | null | Promise<string | null>
  /** A cell of a "Taken off" column was picked on a family's example row. */
  onPickFamily?(familyId: string): void
  rowStyle?: GridRowStyle
  rowHeight?: GridRowHeight
}

export function TemplateTabGrid(props: TemplateGridProps) {
  const { template, group, records, tables, examples, readOnly } = props
  const [typed, setTyped] = useState<Typed>(() => new Map())
  const history = useRef<{ undo: Typed[]; redo: Typed[] }>({ undo: [], redo: [] })
  const [layout, setLayout] = useState<PersonalGridLayout>({})
  /** The work item open, `new` for the New state, null: none. */
  const [open, setOpen] = useState<string | null>(null)
  const [listShown, setListShown] = useState(false)
  const [range, setRange] = useState<CellRange | null>(null)
  const apiRef = useRef<DataGridApi | null>(null)

  const specs = useMemo(() => templateExampleSpecs(template, group), [template, group])
  const asks = useMemo(() => templateExampleAsks(specs, typed), [specs, typed])
  const answers = useMemo(() => (examples ? examples(asks) : null), [examples, asks])
  const names = useMemo(() => pricedByNamesOf(records, tables), [records, tables])
  const fieldNames = useMemo(() => templateFieldNames(template), [template])
  const setup = useMemo(
    () => templateExampleSetup(template, group, specs, { bookId: '', names }),
    [template, group, specs, names],
  )
  // The example rows as their families give them, nothing typed: what the first view shows from.
  const baseAnswers = useMemo(
    () => (examples ? examples(templateExampleAsks(specs, new Map())) : null),
    [examples, specs],
  )
  const baseRows = useMemo(
    () => templateExampleRows(specs, setup, new Map(), baseAnswers, template, group),
    [specs, setup, baseAnswers, template, group],
  )
  const rows = useMemo(
    () =>
      templateExampleRows(specs, setup, typed as TemplateExampleTyped, answers, template, group),
    [specs, setup, typed, answers, template, group],
  )
  // The first view (WE41): measures, then what the work items read; the rest wait in Columns.
  const savedLayout = useMemo(() => {
    const own = elementLayoutOf({ bookId: '', bookName: '', revision: '', template }, group)
    // WE34's work item columns as the book's own layout shows them: only their reads show first.
    const plain = workbookGrid({ rows: baseRows, setup, savedLayout: own })
    const shownWorkItems = new Set(
      plain.columns.flatMap((column) => {
        const spec = plain.specs.get(column.id)
        return spec?.of === 'workItem' && spec.field.templateId ? [spec.field.templateId] : []
      }),
    )
    const first = templateExampleLayout(
      template,
      group,
      specs,
      setup,
      names,
      own,
      baseRows,
      shownWorkItems,
    )
    return { order: first.order, hidden: [...first.hidden, STATUS_HEADER] }
  }, [template, group, specs, setup, names, baseRows])
  const workItemTables = useMemo(
    () => exampleWorkItemTables(names, fieldNames),
    [names, fieldNames],
  )
  const grid = useMemo(
    () =>
      workbookGrid({
        rows,
        setup,
        savedLayout,
        workItemTables,
        examples: { band: EXAMPLE_BAND, source: EXAMPLE_SOURCE },
      }),
    [rows, setup, savedLayout, workItemTables],
  )
  const gridRef = useRef(grid)
  gridRef.current = grid

  /** A work item column's book field id, or undefined. */
  const workItemOf = (columnId: string | undefined) => {
    const spec = columnId ? grid.specs.get(columnId) : undefined
    return spec?.of === 'workItem' ? spec.field.templateId : undefined
  }
  const items = useMemo(() => tabWorkItems(template, group, true), [template, group])
  const shown = open && (open === 'new' || items.some((field) => field.id === open)) ? open : null

  const step = (next: (before: Typed) => Typed) =>
    setTyped((before) => {
      history.current = { undo: [...history.current.undo, before], redo: [] }
      return next(before)
    })
  const adapter = useMemo<GridAdapter>(
    () => ({
      isEditable(row, columnId) {
        const current = gridRef.current
        const spec = current.specs.get(columnId)
        if (spec?.of !== 'measure' && spec?.of !== 'field') return false
        return workbookCellEditable(current, row, columnId, undefined)
      },
      applyEdit(edit) {
        const current = gridRef.current
        const writes = edit.updates.flatMap((update) => {
          const row = current.byRow.get(update.rowId)
          const cell = row && gridCellWrite(current, row, update.columnId, update.value, null)
          return cell ? [{ rowId: update.rowId, cell }] : []
        })
        if (!writes.length) return { ok: false, reason: 'This cell is worked out, not typed.' }
        step((before) => {
          const after: Typed = new Map(before)
          for (const { rowId, cell } of writes) {
            const own = { ...after.get(rowId) }
            const value = cell.value as TakeoffFieldValue | null
            if (cell.field.kind === 'measure') {
              const measures = { ...own.measures }
              // Empty goes back to the example's value.
              if (value === null) delete measures[cell.field.measure]
              else measures[cell.field.measure] = typeof value === 'number' ? value : null
              own.measures = measures
            } else if (cell.field.kind === 'field') {
              const values = { ...own.values }
              // Empty is Reset (F5): the family's default again.
              if (value === null) delete values[cell.field.fieldId]
              else values[cell.field.fieldId] = value
              own.values = values
            }
            after.set(rowId, own)
          }
          return after
        })
        return { ok: true }
      },
      undo() {
        const last = history.current.undo.at(-1)
        if (!last) return
        setTyped((before) => {
          history.current = {
            undo: history.current.undo.slice(0, -1),
            redo: [...history.current.redo, before],
          }
          return last
        })
      },
      redo() {
        const next = history.current.redo.at(-1)
        if (!next) return
        setTyped((before) => {
          history.current = {
            undo: [...history.current.undo, before],
            redo: history.current.redo.slice(0, -1),
          }
          return next
        })
      },
    }),
    [],
  )

  // The panel's example rows: the picked row first, so its example is the cell in hand.
  const panelRows = useMemo(() => {
    const lines = grid.rows.filter((row) => row.kind === 'line' && grid.byRow.has(row.id))
    const pickedId = range?.anchor.rowId
    const ordered = [
      ...lines.filter((row) => row.id === pickedId),
      ...lines.filter((row) => row.id !== pickedId),
    ]
    const columnId = shown && shown !== 'new' ? `wi:${shown}` : undefined
    const column = columnId
      ? [...grid.columns, ...grid.extraColumns].find((entry) => entry.id === columnId)
      : undefined
    return workItemExampleRows(
      ordered.map((row) => grid.byRow.get(row.id)!),
      (index) => {
        const value = column ? ordered[index]?.values[column.id] : undefined
        return column && value !== undefined && value !== null ? column.field.format(value) : null
      },
      ordered.length,
    )
  }, [grid, range?.anchor.rowId, shown])

  // The grid calls this on every render too, so only a new cell in hand counts as a pick.
  const pickedCell = useRef<string | null>(null)
  const onSelectionChange = (next: CellRange | null) => {
    const key = next ? `${next.anchor.rowId}\u0000${next.anchor.columnId}` : null
    if (key === pickedCell.current) return
    pickedCell.current = key
    setRange(next)
    if (!next) return
    const fieldId = workItemOf(next.anchor.columnId)
    if (fieldId) {
      setOpen(fieldId)
      return
    }
    // A "Taken off" cell: its row's family, whose page holds the defaults the row shows.
    const spec = grid.specs.get(next.anchor.columnId)
    const row = grid.byRow.get(next.anchor.rowId)
    if (row?.family && (spec?.of === 'field' || spec?.of === 'measure'))
      props.onPickFamily?.(row.family.id)
  }

  // Header click: `DataGrid` has no header callback, so the press is read here (as the sheet does).
  const headerPress = useRef<{ x: number; y: number } | null>(null)
  const onHeaderClick = (event: MouseEvent<HTMLDivElement>) => {
    const start = headerPress.current
    headerPress.current = null
    if (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) > 4) return
    const header = (event.target as HTMLElement).closest?.(
      '[role="columnheader"][data-grid-column]',
    )
    const fieldId = workItemOf(header?.getAttribute('data-grid-column') ?? undefined)
    if (fieldId) setOpen(fieldId)
  }

  const toggleColumn = (id: string, visible: boolean) =>
    setLayout((before) =>
      toggleLayoutColumn(before, id, visible, gridRef.current.columns, {
        extra: gridRef.current.extraColumns,
        frozen: gridRef.current.frozen,
      }),
    )
  const columnChoices = layoutColumnChoices(grid.columns, layout, {
    extra: grid.extraColumns,
    frozen: grid.frozen,
  })
  // WE34 (mockup C): the work items' part of Columns, "+N more" opening the same menu.
  const workItemsMenu = workItemsColumnsMenu(
    columnChoices,
    [...grid.workItemMenu.withQuantity, ...grid.workItemMenu.none].map((entry) => ({
      columnId: entry.columnId,
      name: entry.name,
      total: entry.total,
      totalText: `${entry.shownTotal.toLocaleString(undefined, { maximumFractionDigits: 1 })}${entry.unit ? ` ${entry.unit}` : ''}`,
    })),
  )
  const columnsMenu = (trigger: ReactNode) => (
    <SearchMenu
      label="Columns"
      tooltip={trigger ? undefined : 'Columns'}
      noun="columns"
      heading="Columns"
      several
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
            data-testid="template-grid-columns"
          >
            <Columns3 size={14} />
          </Button>
        )
      }
    />
  )
  const menuShown = workItemsMenu.total > 0
  const addWorkItem = () => setOpen('new')
  const toolbar = (
    <GridToolbar
      title={
        <span className="flex items-center gap-2">
          {group.name}
          <Badge tone="neutral">Template</Badge>
        </span>
      }
      label="Template tab"
      actions={
        <>
          <SimpleTooltip
            content="Add a work item: a quantity per row the estimate prices"
            closeOnClick
          >
            <Button
              variant="ghost"
              size="xs"
              className="text-info"
              disabled={readOnly}
              data-takeoff-add-work-item=""
              data-testid="takeoff-add-work-item"
              onClick={addWorkItem}
            >
              <Plus size={14} />
              Work item
            </Button>
          </SimpleTooltip>
          {menuShown && workItemsMenu.hidden > 0
            ? columnsMenu(
                <Button variant="ghost" size="xs" data-testid="takeoff-work-items-more">
                  {`+${workItemsMenu.hidden} more`}
                  <ChevronDown size={12} className="opacity-50" />
                </Button>,
              )
            : null}
          {menuShown ? columnsMenu(null) : null}
          <SimpleTooltip content="The tab's work items as a list" closeOnClick>
            <Button
              variant="ghost"
              size="xs"
              aria-pressed={listShown}
              data-testid="template-work-item-list-toggle"
              onClick={() => setListShown((was) => !was)}
            >
              <List size={14} />
              List
            </Button>
          </SimpleTooltip>
        </>
      }
      // The + after the last column: the strip's trailing control, as on the sheet.
      trailing={
        <SimpleTooltip content="Add a work item" closeOnClick>
          <Button
            variant="ghost"
            size="xs"
            aria-label="Add a work item"
            disabled={readOnly}
            data-testid="takeoff-add-work-item-end"
            onClick={addWorkItem}
          >
            <Plus size={14} />
          </Button>
        </SimpleTooltip>
      }
      {...(!menuShown
        ? {
            columns: {
              compact: true,
              testId: 'template-grid-columns',
              heading: 'Columns',
              choices: columnChoices,
              onToggle: toggleColumn,
            },
          }
        : {})}
    />
  )

  return (
    <section
      className="@container flex min-w-0 flex-col gap-1.5"
      data-takeoff-template-grid={group.id}
    >
      <div className="flex min-w-0 flex-col gap-2 @4xl:flex-row @4xl:items-start">
        <div className="flex min-w-0 flex-1 flex-col overflow-hidden rounded-md border">
          {toolbar}
          <div
            // WE41: example rows read in italics; the Total row does not. A band's label sits at
            // the left of the band in view, held there as the grid scrolls across the band.
            className="contents [&_[data-grid-row-kind=line]_*]:italic! [&_[data-grid-band]]:justify-start! [&_[data-grid-band]>span]:sticky [&_[data-grid-band]>span]:left-2"
            onPointerDownCapture={(event) => {
              headerPress.current = { x: event.clientX, y: event.clientY }
            }}
            onClickCapture={onHeaderClick}
          >
            <DataGrid
              label={`Takeoff template, ${group.name}`}
              fitHeight
              rows={grid.rows}
              columns={grid.columns}
              extraColumns={grid.extraColumns}
              frozenColumns={grid.frozen}
              adapter={adapter}
              apiRef={apiRef}
              layout={layout}
              onLayoutChange={setLayout}
              onSelectionChange={onSelectionChange}
              columnMenuItems={(columnId) => {
                const fieldId = workItemOf(columnId)
                return fieldId
                  ? [
                      {
                        id: 'edit-work-item',
                        label: 'Edit work item…',
                        onSelect: () => setOpen(fieldId),
                      },
                    ]
                  : []
              }}
              emptyText="This tab has no family yet. A family's example row shows here."
              {...(props.rowStyle ? { rowStyle: props.rowStyle } : {})}
              {...(props.rowHeight ? { rowHeight: props.rowHeight } : {})}
            />
          </div>
          <p
            className="border-t px-3 py-1.5 text-xs text-muted-foreground"
            data-template-example-note=""
          >
            {EXAMPLE_NOTE}
            {examples ? '' : ' Work items are worked out here once the PDF app has loaded.'}
          </p>
          {listShown ? (
            <WorkItemList
              template={template}
              group={group}
              items={items}
              names={names}
              fieldNames={fieldNames}
              shown={shown}
              onOpen={setOpen}
            />
          ) : null}
        </div>
        {shown ? (
          <aside
            className="w-full shrink-0 rounded-md border @4xl:w-80"
            data-template-work-item-panel={shown}
          >
            <WorkItemPanel
              key={shown}
              template={template}
              group={group}
              fieldId={shown === 'new' ? null : shown}
              records={records}
              tables={tables}
              rows={panelRows}
              readOnly={readOnly ? 'This cost book is read only here.' : null}
              commit={props.commit}
              {...(props.saveTable && !readOnly ? { saveTable: props.saveTable } : {})}
              onAdded={(id) => setOpen(id)}
              onCancel={() => setOpen(null)}
            />
          </aside>
        ) : null}
      </div>
    </section>
  )
}

/**
 * The secondary way in (WE41): every work item of the tab with what prices it, the ones whose column
 * waits in Columns and any that reaches none of the tab's families included.
 */
function WorkItemList({
  items,
  names,
  fieldNames,
  shown,
  onOpen,
  group,
}: {
  template: TakeoffTemplate
  group: TakeoffTemplateGroup
  items: ReturnType<typeof tabWorkItems>
  names: ReturnType<typeof pricedByNamesOf>
  fieldNames: ReadonlyMap<string, string>
  shown: string | null
  onOpen(id: string): void
}) {
  return (
    <div className="flex flex-col border-t py-1" data-takeoff-work-items={group.id}>
      {items.length ? (
        items.map((field) => (
          <TreeRow
            key={field.id}
            compact
            connector={false}
            depth={0}
            title={field.name}
            active={shown === field.id}
            secondary={[
              field.unit,
              templateWorkItemPricedBy(field.workItem?.pricedBy, names, fieldNames).short,
            ]
              .filter(Boolean)
              .join(' · ')}
            rowProps={{ 'data-takeoff-work-item': field.id }}
            onRowClick={() => onOpen(field.id)}
          />
        ))
      ) : (
        <p className="px-3 text-xs text-muted-foreground">No work item on this tab yet.</p>
      )}
    </div>
  )
}
