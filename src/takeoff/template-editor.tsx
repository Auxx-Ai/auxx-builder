/**
 * The Takeoff template tab of a cost book: a workbook with no job in it. The sidebar holds the
 * Summary, Fields and the family tree, where families drag into groups; a group opens its families
 * and single items on the shared grid, then its layout and summary block, or the picked family's
 * page in their place. Nothing here names a trade (WB4): every word below the headings is the
 * company's record.
 *
 * This file reads no book, since `src/takeoff/` stays off the Estimator. The workspace lends the
 * template, what can price a family (`TemplateBookRecord`) and `commit`, which runs an edit
 * (`template-edits.ts`) as one step of the book's history and answers why it was refused. One grid
 * action, a paste of many cells too, is one edit.
 */
import { takeoffListText } from './contract/fields'
import {
  ArrowDown,
  ArrowUp,
  Folder,
  FolderCog,
  Plus,
  SlidersHorizontal,
  TextCursorInput,
  Trash2,
} from 'lucide-react'
import { type ComponentProps, type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import { AGENT_TAKEOFF_MEASURES } from '../agent/core/quantities'
import { isDepthField, isViewingField } from '../project-records/fixed-fields'
import { ROWS_QTY_NAME, rowsTotalName } from '../project-records/rows-names'
import {
  ROWS_VARIABLE_KIND_LABELS,
  rowsBringsText,
  rowsBringTargets,
  rowsChoiceAdded,
  rowsChoiceMoved,
  rowsChoicePatched,
  rowsChoiceRemoved,
  rowsChoiceRenamed,
  rowsKindTotals,
  rowsVariableAdded,
  rowsVariableMoved,
  rowsVariableNameRefusal,
  rowsVariablePatched,
  rowsVariableRemoved,
  rowsVariableSummary,
  rowsVariableUnitPatch,
  rowsVariableUnitText,
  rowsVariableWithKind,
  rowsVariableWithReadOnly,
  type RowsVariableKindName,
} from '../project-records/rows-variable-edits'
import { Button } from '../ui/components/button'
import { DragCard, DragGhost } from '../ui/components/drag-ghost'
import { IconButton } from '../ui/components/icon-button'
import { Input } from '../ui/components/input'
import { InsertionLine } from '../ui/components/insertion-line'
import { Notice } from '../ui/components/notice'
import { RadioTab, RadioTabItem } from '../ui/components/radio-tab'
import { Switch } from '../ui/components/switch'
import { type UsedByOption, UsedByPicker } from '../ui/used-by-picker'
import { ScrollArea } from '../ui/components/scroll-area'
import { toast } from '../ui/components/sonner'
import { RowHoverActions, TreeRow } from '../ui/components/tree-row'
import { useExpandScope, useExpandState } from '../ui/lib/expand/scope'
import { DialogSidebar, DialogSidebarPane } from '../ui/dialog-sidebar'
import { usePhone } from '../ui/lib/device-layout'
import { TEMPLATE_PAGES, TemplatePhonePicker } from './template-phone-picker'
import { FieldInputAdapter } from '../ui/field-input-adapter'
import { FieldPanelRow } from '../ui/field-panel'
import { DataGrid, type DataGridApi } from '../ui/grid/data-grid'
import {
  booleanField,
  choiceField,
  DEFAULT_FORMAT,
  type GridChoice,
  type GridColumn,
  type GridField,
  numberField,
  textField,
} from '../ui/grid/fields'
import type { GridRowHeight } from '../ui/grid/row-style'
import { PLACEHOLDER_ROW_ID } from '../ui/grid/row-model'
import type { CellRange, GridAdapter, GridCellMark, GridRow, GridRowStyle } from '../ui/grid/types'
import { type ListDropTarget, useListDrag } from '../ui/hooks/use-list-drag'
import { useRowRename } from '../ui/rename-input'
import { RowMenu, type RowMenuEntry } from '../ui/row-menu'
import { formatLength, parseLength } from '../units/length'
import { templateUsedByRows } from './family-label'
import {
  bookTotalOffNotice,
  bookVariableFormulaCheck,
  bookVariableFormulaTokens,
  bookVariableHides,
  bookVariableRemovalRefusal,
} from './book-field-formula'
import { type BookFieldUnits, BookFieldValue } from './book-field-value'
import { FamilySetupPane } from './family-setup-pane'
import { bookTotalEdit, bookTotalRemoval, totalContextOfTemplate } from './total-formula-ui'
import { TakeoffTotalsEditor } from './totals-editor'
import {
  CATEGORIES,
  report,
  type TemplateEditing,
  templateTreeExpandNodes,
} from './template-editing'
import type {
  TakeoffTemplate,
  TakeoffTemplateAxis,
  TakeoffTemplateFamily,
  TakeoffTemplateGroup,
  TakeoffTemplateTable,
} from './contract/template'
import type {
  TakeoffFieldBrought,
  TakeoffFieldDefault,
  TakeoffTemplateField,
  TakeoffTemplateFieldChoice,
  TakeoffTemplateRowsVariable,
} from './contract/fields'
import { TAKEOFF_REPEAT_ID } from './contract/fields'
import {
  addFamily,
  addField,
  addFieldChoice,
  editField,
  editFieldChoice,
  moveField,
  moveFieldChoice,
  removeFieldChoice,
  setFieldUsedBy,
  addTotal,
  moveTotal,
  familyHoldsMore,
  groupWorkItems,
  inheritedField,
  isSingleItemFamily,
  moveAmongSiblings,
  moveTable,
  moveTreeNode,
  renameNode,
  requiredName,
  setFamilyDrawnAs,
  setTableColumns,
  type TemplateBookRecord,
  type TemplateEdit,
  templateTreeRows,
  updateTable,
} from './contract/template-edits'
import { editFieldFollowingRows } from './template-rows-following'
import type { TemplateBookTable } from './contract/work-item-edits'
import { type TemplateExampleFormulas, TemplateTabGrid } from './template-grid'

type Commit = (edit: TemplateEdit, label: string) => string | null
type UnitSystem = 'imperial' | 'metric'

const newId = () => crypto.randomUUID()

/** How the book's screens write lengths, areas and volumes. */
const BOOK_UNITS: BookFieldUnits = {
  formatLength: (mm) => formatLength(mm, 'imperial', { imperialDenominator: 16 }),
  parseLength: (text) => {
    const parsed = parseLength(text, 'ft')
    return parsed.ok ? parsed.millimeters : null
  },
  areaUnit: { unit: 'ft²', mm2: 92903.04 },
}

export interface TakeoffTemplateEditorProps {
  template: TakeoffTemplate
  /** The pick and the commands, the workspace's so the ribbon reads and runs the same ones. */
  editing: TemplateEditing
  /** What can price a family. */
  records: readonly TemplateBookRecord[]
  /** WE9: the book's lookup tables, for a work item's Priced by; absent: none. */
  tables?: readonly TemplateBookTable[]
  /**
   * Saves a lookup table from a work item's panel as one step of the book, with `edit` of the
   * template in the same step when given; a string is the refusal. Absent: tables are shown only.
   */
  saveTable?(
    table: TemplateBookTable,
    label: string,
    edit?: TemplateEdit,
  ): string | null | Promise<string | null>
  /** Why this person cannot edit (ED8, a view-only book); absent: they can. */
  readOnly?: string | null
  /**
   * WE41: works out a tab's example rows on the PDF side's evaluator, lent by the workspace (this
   * file reads no PDF); absent or null: the work item columns read blank.
   */
  examples?: TemplateExampleFormulas | null
  trade?: string
  /** The views an estimate can open on (WB64): the workspace's, as this file reads no book. */
  estimateViews: readonly { id: string; name: string }[]
  commit: Commit
  onTrade(value: string): string | null
  undo(): void
  redo(): void
  /** Opens an assembly in its editor tab (CBK8); absent: this screen has no editor to open. */
  onOpenAssembly?(assemblyId: string): void
  /** The book's table style. */
  rowStyle?: GridRowStyle
  rowHeight?: GridRowHeight
}

interface Shared {
  template: TakeoffTemplate
  editing: TemplateEditing
  records: readonly TemplateBookRecord[]
  tables: readonly TemplateBookTable[]
  saveTable?: TakeoffTemplateEditorProps['saveTable']
  examples?: TemplateExampleFormulas | null
  readOnly: boolean
  commit: Commit
  undo(): void
  redo(): void
  onOpenAssembly?(assemblyId: string): void
  rowStyle?: GridRowStyle
  rowHeight?: GridRowHeight
}

// --- One grid of the screen -----------------------------------------------------------------------

interface TemplateColumnSpec<R> {
  id: string
  header: string
  width: number
  field: GridField
  value(row: R): unknown
  /** The edit of this cell; absent: read only. */
  write?(row: R, value: unknown): TemplateEdit
  /** Whether this row's cell takes an edit; default: it does when there is a `write`. */
  editable?(row: R): boolean
  mark?(row: R): GridCellMark | undefined
  /** The placeholder row's cell takes a new row's value here. */
  adds?: boolean
}

const isPlaceholder = (row: GridRow) => row.id === PLACEHOLDER_ROW_ID

/** Records on the grid: each cell's edit comes from its column, and one action is one step. */
function TemplateGrid<R extends { id: string }>({
  label,
  shared,
  rows,
  columns,
  add,
  emptyText,
  onCurrent,
  selectedId,
  onPick,
}: {
  label: string
  shared: Shared
  rows: readonly R[]
  columns: readonly TemplateColumnSpec<R>[]
  /** A new row from the placeholder's values; absent: no placeholder. */
  add?(values: Readonly<Record<string, unknown>>): TemplateEdit
  emptyText?: string
  onCurrent?(row: R | null): void
  /** The row picked outside the grid, which the grid follows; null: none. */
  selectedId?: string | null
  /** The person moved the selection to this row (null: to none, or to the placeholder). */
  onPick?(id: string | null): void
}) {
  const { commit, readOnly, undo, redo, rowStyle, rowHeight } = shared
  const gridColumns = useMemo<GridColumn[]>(
    () =>
      columns.map((column) => ({
        id: column.id,
        header: column.header,
        width: column.width,
        field: column.field,
        editable: !!column.write || !!column.adds,
      })),
    [columns],
  )
  const gridRows = useMemo<GridRow[]>(() => {
    const lines = rows.map((row): GridRow => {
      const marks = Object.fromEntries(
        columns.flatMap((column) => {
          const mark = column.mark?.(row)
          return mark ? [[column.id, mark]] : []
        }),
      )
      return {
        id: row.id,
        kind: 'line',
        depth: 0,
        values: Object.fromEntries(columns.map((column) => [column.id, column.value(row)])),
        ...(Object.keys(marks).length ? { marks } : {}),
      }
    })
    return add && !readOnly
      ? [
          ...lines,
          {
            id: PLACEHOLDER_ROW_ID,
            kind: 'placeholder',
            depth: 0,
            label: 'Type to add',
            values: {},
          },
        ]
      : lines
  }, [rows, columns, add, readOnly])
  const adapter = useMemo<GridAdapter>(() => {
    const byId = new Map(rows.map((row) => [row.id, row]))
    const byColumn = new Map(columns.map((column) => [column.id, column]))
    return {
      readOnly,
      isEditable: (row, columnId) => {
        const column = byColumn.get(columnId)
        if (isPlaceholder(row)) return !!column?.adds
        const record = byId.get(row.id)
        if (!column?.write || !record) return false
        return column.editable?.(record) ?? true
      },
      applyEdit: (edit) => {
        const reason = commit((template) => {
          const writes = edit.updates.flatMap((update) => {
            const record = byId.get(update.rowId)
            const column = byColumn.get(update.columnId)
            return record && column?.write ? [column.write(record, update.value)] : []
          })
          const adds = add ? edit.newRows.map((values) => add(values)) : []
          return [...writes, ...adds].reduce((next, step) => step(next), template)
        }, `Edit ${label.toLowerCase()}`)
        return reason ? { ok: false, reason } : { ok: true }
      },
      undo,
      redo,
    }
  }, [rows, columns, add, readOnly, commit, label, undo, redo])
  const api = useRef<DataGridApi | null>(null)
  // The grid calls this on every render too, so only a new range counts as a pick.
  const pickedRange = useRef<CellRange | null>(null)
  const onSelectionChange = (range: CellRange | null) => {
    const shown = range ? gridRows[range.focus.rowIndex] : undefined
    const row = rows.find((entry) => entry.id === shown?.id) ?? null
    onCurrent?.(row)
    if (range === pickedRange.current) return
    pickedRange.current = range
    onPick?.(row?.id ?? null)
  }
  useEffect(() => {
    if (!selectedId) return
    const range = api.current?.range()
    if ((range && gridRows[range.focus.rowIndex]?.id) !== selectedId)
      api.current?.selectRow(selectedId)
  }, [selectedId, gridRows])
  // Only when the pick goes: rows changing under the placeholder must not take the person's cell.
  useEffect(() => {
    if (selectedId !== null) return
    const range = api.current?.range()
    const shown = range ? gridRows[range.focus.rowIndex] : undefined
    if (shown && !isPlaceholder(shown)) api.current?.clearSelection()
  }, [selectedId])
  return (
    <DataGrid
      label={label}
      fitHeight
      rows={gridRows}
      columns={gridColumns}
      frozenColumns={1}
      adapter={adapter}
      apiRef={api}
      onMessage={(message) => toast.info(message)}
      onSelectionChange={onSelectionChange}
      rowStyle={rowStyle}
      rowHeight={rowHeight}
      {...(emptyText ? { emptyText } : {})}
    />
  )
}

function Section({
  title,
  note,
  actions,
  children,
}: {
  title: string
  note?: string
  actions?: ReactNode
  children: ReactNode
}) {
  return (
    <section className="flex flex-col gap-1.5" data-takeoff-template-section={title}>
      <div className="flex min-h-6 items-center gap-1">
        <h3 className="flex-1 text-xs font-semibold">{title}</h3>
        {actions}
      </div>
      {note ? <p className="text-xs text-muted-foreground">{note}</p> : null}
      {children}
    </section>
  )
}

/** Move up, Move down and Delete of the row a grid has selected. */
function RowActions({
  label,
  disabled,
  onMove,
  onDelete,
}: {
  label: string
  disabled: boolean
  onMove?(by: -1 | 1): void
  onDelete?(): void
}) {
  return (
    <>
      {onMove ? (
        <>
          <Button
            variant="ghost"
            size="xs"
            disabled={disabled}
            aria-label={`Move ${label} up`}
            onClick={() => onMove(-1)}
          >
            <ArrowUp /> Up
          </Button>
          <Button
            variant="ghost"
            size="xs"
            disabled={disabled}
            aria-label={`Move ${label} down`}
            onClick={() => onMove(1)}
          >
            <ArrowDown /> Down
          </Button>
        </>
      ) : null}
      {onDelete ? (
        <Button
          variant="ghost"
          size="xs"
          disabled={disabled}
          aria-label={`Delete ${label}`}
          onClick={onDelete}
        >
          <Trash2 /> Delete
        </Button>
      ) : null}
    </>
  )
}

/** Text saved when it is left, as the inspector's fields. */
function CommitName({
  label,
  value,
  disabled,
  onCommit,
}: {
  label: string
  value: string
  disabled: boolean
  onCommit(value: string): string | null
}) {
  const [draft, setDraft] = useState(value)
  useEffect(() => setDraft(value), [value])
  const commit = () => {
    if (draft === value) return
    const refusal = onCommit(draft)
    if (refusal) {
      toast.error(refusal)
      setDraft(value)
    }
  }
  return (
    <Input
      aria-label={label}
      className="h-7 text-xs"
      value={draft}
      disabled={disabled}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === 'Enter') commit()
      }}
    />
  )
}

// --- A tab: its families, columns and summary block ------------------------------------------------

interface FamilyRow {
  id: string
  name: string
  under: string
  family: TakeoffTemplateFamily
}

function familyRowsOf(group: TakeoffTemplateGroup): FamilyRow[] {
  const visit = (
    families: readonly TakeoffTemplateFamily[],
    path: readonly string[],
  ): FamilyRow[] =>
    families.flatMap((family) => [
      { id: family.id, name: family.name, under: path.join(' › '), family },
      ...visit(family.families, [...path, family.name]),
    ])
  return visit(group.families, [])
}

const DRAWN_AS: readonly GridChoice[] = [
  { value: 'area', label: 'Area' },
  { value: 'linear', label: 'Line' },
  { value: 'perimeter', label: 'Perimeter' },
  { value: 'count', label: 'Count' },
]

/** A value a nested family reads: from the family over it, or its own over that one's. */
function inheritMark(read: {
  own: boolean
  from: TakeoffTemplateFamily | null
  overrides: TakeoffTemplateFamily | null
}): GridCellMark | undefined {
  if (read.own)
    return read.overrides
      ? {
          kind: 'override',
          title: `Overrides ${read.overrides.name}. Clear the cell to use it.`,
        }
      : undefined
  return read.from ? { kind: 'title', title: `From ${read.from.name}` } : undefined
}

/**
 * The cells of a family's row, which the Families and Single items tables both draw. A family gives
 * no pricing (WE8): what prices a row is its tab's work items, which split their own lines (WE22).
 */
function useFamilyColumns(template: TakeoffTemplate) {
  return useMemo(() => {
    const name: TemplateColumnSpec<FamilyRow> = {
      id: 'name',
      header: 'Family',
      width: 190,
      field: textField(),
      value: (row) => row.name,
      write: (row, value) => renameNode(row.id, value),
    }
    const under: TemplateColumnSpec<FamilyRow> = {
      id: 'under',
      header: 'Under',
      width: 130,
      field: textField(),
      value: (row) => row.under,
    }
    const drawn: TemplateColumnSpec<FamilyRow> = {
      id: 'drawn',
      header: 'Drawn as',
      width: 100,
      field: choiceField(DRAWN_AS, { blank: '(Not set)' }),
      value: (row) => inheritedField(template, row.id, 'drawnAs').value ?? null,
      write: (row, value) =>
        setFamilyDrawnAs(row.id, (value ?? null) as TakeoffTemplateFamily['drawnAs'] | null),
      mark: (row) => inheritMark(inheritedField(template, row.id, 'drawnAs')),
    }
    return { name, under, drawn }
  }, [template])
}

interface FamilyTableProps {
  shared: Shared
  group: TakeoffTemplateGroup
  /** Every family of the tab, which is what the cells read. */
  all: readonly FamilyRow[]
  /** This table's rows. */
  rows: readonly FamilyRow[]
  /** The picked family, of either table; the tree's selection and a table's row are one pick. */
  currentId: string | null
}

/** A table's pick: a row of its own, or letting go of its own only, as two tables share one pick. */
const familyPick =
  ({ shared, group, rows, currentId }: FamilyTableProps) =>
  (id: string | null) => {
    if (id) shared.editing.selectNode(id)
    else if (rows.some((row) => row.id === currentId)) shared.editing.selectNode(group.id)
  }

function FamiliesSection(props: FamilyTableProps) {
  const { shared, group, rows, currentId } = props
  const { name, under, drawn } = useFamilyColumns(shared.template)
  const columns = useMemo<TemplateColumnSpec<FamilyRow>[]>(
    () => [{ ...name, adds: true }, under, drawn],
    [name, under, drawn],
  )
  const add = (values: Readonly<Record<string, unknown>>) =>
    addFamily(group.id, newId(), requiredName(values.name))
  const own = rows.some((row) => row.id === currentId) ? currentId : null
  return (
    <Section
      title="Families"
      note="A family places a project's conditions on this tab and holds their field defaults. What prices a row is the tab's work items."
      actions={
        <RowActions
          label="family"
          disabled={!own || shared.readOnly}
          onMove={(by) => own && report(shared.commit(moveAmongSiblings(own, by), 'Move family'))}
        />
      }
    >
      <TemplateGrid
        label="Families"
        shared={shared}
        rows={rows}
        columns={columns}
        add={add}
        selectedId={own}
        onPick={familyPick(props)}
      />
    </Section>
  )
}

/**
 * The tab's families classed by one item (CBK10; `classRecord`, WE30): a name, the item and how it is
 * drawn, one row each.
 * They are families in the data, so the tree drags and moves them as any other. Set up opens the
 * family's page for whatever else it needs, and one that already holds more opens by itself.
 */
function SingleItemsSection({
  open,
  onToggle,
  ...props
}: FamilyTableProps & { open: boolean; onToggle(): void }) {
  const { shared, rows, currentId } = props
  const { template } = shared
  const { name, under, drawn } = useFamilyColumns(template)
  const nested = rows.some((row) => row.under)
  const columns = useMemo<TemplateColumnSpec<FamilyRow>[]>(
    () => [
      {
        ...name,
        header: 'Name',
        mark: (row) =>
          familyHoldsMore(row.family, template)
            ? { kind: 'title', title: 'Holds more setup.' }
            : undefined,
      },
      ...(nested ? [under] : []),
      // What its lines are classed as: read here, never picked (a family gives no pricing, WE8).
      {
        id: 'item',
        header: 'Item',
        width: 130,
        field: textField(),
        value: (row) => row.family.classRecord?.name ?? null,
      },
      drawn,
    ],
    [name, under, drawn, nested, template],
  )
  const own = rows.some((row) => row.id === currentId) ? currentId : null
  return (
    <Section
      title="Single items"
      note="A family that is one item drawn on its own."
      actions={
        <>
          <Button variant="ghost" size="xs" disabled={!own} aria-pressed={open} onClick={onToggle}>
            <SlidersHorizontal /> Set up
          </Button>
          <RowActions
            label="single item"
            disabled={!own || shared.readOnly}
            onMove={(by) => own && report(shared.commit(moveAmongSiblings(own, by), 'Move family'))}
          />
        </>
      }
    >
      <TemplateGrid
        label="Single items"
        shared={shared}
        rows={rows}
        columns={columns}
        selectedId={own}
        onPick={familyPick(props)}
      />
    </Section>
  )
}

function GroupPane({ shared, group }: { shared: Shared; group: TakeoffTemplateGroup }) {
  const all = useMemo(() => familyRowsOf(group), [group])
  const families = useMemo(() => all.filter((row) => !isSingleItemFamily(row.family)), [all])
  const singles = useMemo(() => all.filter((row) => isSingleItemFamily(row.family)), [all])
  const { node } = shared.editing.picked
  const currentId = node?.kind === 'family' ? node.id : null
  // The row, read fresh: an edit of the family gives a new record.
  const picked = all.find((row) => row.id === currentId)?.family ?? null
  // A single item's page opens when asked, or when it holds more than its row shows (CBK10).
  const [asked, setAsked] = useState<{ id: string; open: boolean } | null>(null)
  const singleOpen = picked
    ? asked?.id === picked.id
      ? asked.open
      : familyHoldsMore(picked, shared.template)
    : false
  const open = picked && (!isSingleItemFamily(picked) || singleOpen) ? picked : null
  const tables = { shared, group, all, currentId }
  return (
    <>
      <TemplateTabGrid
        template={shared.template}
        group={group}
        records={shared.records}
        tables={shared.tables}
        examples={shared.examples ?? null}
        readOnly={shared.readOnly}
        commit={shared.commit}
        {...(shared.saveTable ? { saveTable: shared.saveTable } : {})}
        onPickFamily={(id) => {
          if (id !== currentId) shared.editing.selectNode(id)
        }}
        {...(shared.rowStyle ? { rowStyle: shared.rowStyle } : {})}
        {...(shared.rowHeight ? { rowHeight: shared.rowHeight } : {})}
      />
      <FamiliesSection {...tables} rows={families} />
      {singles.length ? (
        <SingleItemsSection
          {...tables}
          rows={singles}
          open={singleOpen}
          onToggle={() => picked && setAsked({ id: picked.id, open: !singleOpen })}
        />
      ) : null}
      {open ? (
        // CBK8: the family's page in the tab's place, so its layout is not on the family's page.
        <FamilySetupPane
          key={open.id}
          template={shared.template}
          family={open}
          readOnly={shared.readOnly}
          commit={shared.commit}
          {...BOOK_UNITS}
        />
      ) : picked ? null : (
        // The tab's own settings show only while the tab itself is picked in the tree: a single
        // item whose row says all it holds has its row for its page, nothing of the tab's.
        <div className="flex flex-col gap-1 text-sm" data-takeoff-tab-defaults={group.id}>
          <p className="muted">Pick a family to edit its rules and field defaults.</p>
          <p className="muted">
            This tab's columns and the summary block over its rows are set in a project's workbook:
            change them on the tab, then Columns › Save as this tab's default.
          </p>
        </div>
      )}
    </>
  )
}

// --- Fields ---------------------------------------------------------------------------------------

/** What a field is given to; a hole holds a choice or tags. */
const FIELD_APPLIES_TO: readonly GridChoice[] = [
  { value: 'objects', label: 'Objects' },
  { value: 'edges', label: 'Edges' },
  { value: 'both', label: 'Both' },
  { value: 'holes', label: 'Holes' },
]

const FIELD_KINDS: readonly GridChoice[] = [
  { value: 'choice', label: 'Choice' },
  { value: 'number', label: 'Number' },
  { value: 'length', label: 'Length' },
  { value: 'boolean', label: 'Yes/no' },
  { value: 'rows', label: 'Rows' },
]

const SEVERAL_MODES: readonly GridChoice[] = [
  { value: 'one', label: 'One' },
  { value: 'tags', label: 'Tags' },
]

/** Which tabs and families a field applies to (U1). */
function FieldUsedBySection({ shared, field }: { shared: Shared; field: TakeoffTemplateField }) {
  const { template, readOnly, commit } = shared
  const options = useMemo<UsedByOption[]>(() => templateUsedByRows(template), [template])
  return (
    <Section
      title="Used by"
      note="A family it does not reach shows no column of it and reads no value of it. Empty: every family."
      actions={
        <UsedByPicker
          usedBy={field.usedBy}
          options={options}
          disabled={readOnly}
          onChange={(next) => {
            const reason = commit(setFieldUsedBy(field.id, next), 'Edit Used by')
            if (reason) toast.info(reason)
          }}
        />
      }
    >
      {null}
    </Section>
  )
}

const ADD_BROUGHT = '__add'

const REPEAT_AS_FIELD: TakeoffTemplateField = {
  id: TAKEOFF_REPEAT_ID,
  name: 'Repeat',
  kind: 'number',
}

const broughtFieldName = (template: TakeoffTemplate, id: string) =>
  id === TAKEOFF_REPEAT_ID
    ? REPEAT_AS_FIELD.name
    : ((template.fields ?? []).find((each) => each.id === id)?.name ?? id)

const isBroughtFormula = (held: TakeoffFieldBrought): held is { kind: 'formula'; text: string } =>
  typeof held === 'object' && !Array.isArray(held)

/** What a choice brings, in words. */
const broughtText = (held: TakeoffFieldBrought) =>
  isBroughtFormula(held)
    ? `= ${held.text}`
    : Array.isArray(held)
      ? takeoffListText(held)
      : String(held)

/** What a choice brings as the value row reads it. */
const broughtAsDefault = (held: TakeoffFieldBrought): TakeoffFieldDefault =>
  isBroughtFormula(held) ? held : { kind: 'constant', value: held }

/**
 * The rows of what a choice brings: each target's value or formula, and its Stop bringing button.
 * `write` sets a target's value (null: stops bringing it) and answers the commit.
 */
function BroughtRows<T extends ComponentProps<typeof BookFieldValue>['field']>({
  template,
  choiceName,
  held,
  brings,
  readOnly,
  write,
  variableFormula,
}: {
  template: TakeoffTemplate
  choiceName: string
  held: readonly T[]
  brings: Readonly<Record<string, TakeoffFieldBrought>>
  readOnly: boolean
  write: (id: string, next: TakeoffFieldDefault | null) => Parameters<typeof report>[0]
  variableFormula?: (target: T) => ComponentProps<typeof BookFieldValue>['variableFormula']
}) {
  return (
    <div className="flex flex-col gap-1 px-3" data-choice-brings={choiceName}>
      {held.map((target) => (
        <div
          key={target.id}
          className="grid grid-cols-[minmax(5rem,9rem)_minmax(0,1fr)_1.5rem] items-center gap-2 text-sm"
          data-choice-bring={target.name}
        >
          <span className="truncate" title={target.name}>
            {target.name}
          </span>
          <BookFieldValue
            template={template}
            field={target}
            label={`${choiceName} brings ${target.name}`}
            held={broughtAsDefault(brings[target.id]!)}
            {...(variableFormula ? { variableFormula: variableFormula(target) } : {})}
            units={BOOK_UNITS}
            disabled={readOnly}
            onChange={(next) => write(target.id, next)}
          />
          <IconButton
            label={`Stop bringing ${target.name}`}
            disabled={readOnly}
            onClick={() => report(write(target.id, null))}
          >
            <Trash2 />
          </IconButton>
        </div>
      ))}
    </div>
  )
}

/**
 * What the picked choice brings (F7): a value or a formula per field (F24). A read-only field takes
 * none (F23), and the field's own values are the choice itself.
 */
function ChoiceBringsSection({
  shared,
  field,
  choice,
}: {
  shared: Shared
  field: TakeoffTemplateField
  choice: TakeoffTemplateFieldChoice
}) {
  const { template, commit, readOnly } = shared
  const brings = choice.brings ?? {}
  const fields = [...(template.fields ?? []), REPEAT_AS_FIELD]
  const held = Object.keys(brings).flatMap((id) => {
    const target = fields.find((entry) => entry.id === id)
    return target ? [target] : []
  })
  const free = fields.filter(
    (entry) => entry.id !== field.id && !entry.readOnly && brings[entry.id] === undefined,
  )
  const write = (id: string, next: TakeoffFieldDefault | null) => {
    const { [id]: _old, ...others } = brings
    const value: TakeoffFieldBrought | null =
      next === null ? null : next.kind === 'formula' ? next : next.value
    return commit(
      editFieldChoice(field.id, choice.id, {
        brings: value === null ? others : { ...others, [id]: value },
      }),
      'Edit what a choice brings',
    )
  }
  return (
    <Section
      title={`What ${choice.name} brings`}
      note="An object with this choice takes these values, unless something stronger sets them."
      actions={
        <FieldInputAdapter
          kind="select"
          aria-label="Bring a field"
          value={ADD_BROUGHT}
          disabled={readOnly || !free.length}
          onValueChange={(id) => {
            const target = free.find((entry) => entry.id === id)
            if (!target) return
            const start: TakeoffFieldBrought =
              target.kind === 'boolean'
                ? false
                : target.kind === 'choice'
                  ? (target.choices?.[0]?.name ?? '')
                  : 0
            report(
              commit(
                editFieldChoice(field.id, choice.id, { brings: { ...brings, [id]: start } }),
                'Edit what a choice brings',
              ),
            )
          }}
        >
          <option value={ADD_BROUGHT}>Add a field…</option>
          {free.map((entry) => (
            <option key={entry.id} value={entry.id}>
              {entry.name}
            </option>
          ))}
        </FieldInputAdapter>
      }
    >
      <BroughtRows
        template={template}
        choiceName={choice.name}
        held={held}
        brings={brings}
        readOnly={readOnly}
        write={write}
      />
    </Section>
  )
}

/** A choice field's choices (F15): added, renamed (what held the old name follows), moved, deleted. */
function FieldChoicesSection({ shared, field }: { shared: Shared; field: TakeoffTemplateField }) {
  type Choice = TakeoffTemplateFieldChoice
  const [current, setCurrent] = useState<Choice | null>(null)
  // The grid's row is a copy from when it was picked: the list's own, for what it brings now.
  const shownChoice = field.choices?.find((choice) => choice.id === current?.id) ?? null
  const columns = useMemo<TemplateColumnSpec<Choice>[]>(
    () => [
      {
        id: 'name',
        header: 'Choice',
        width: 200,
        field: textField(),
        value: (row) => row.name,
        write: (row, value) => editFieldChoice(field.id, row.id, { name: requiredName(value) }),
        adds: true,
      },
      {
        id: 'color',
        header: 'Color',
        width: 100,
        field: textField(),
        value: (row) => row.color ?? '',
        write: (row, value) =>
          editFieldChoice(field.id, row.id, {
            color: typeof value === 'string' && value.trim() ? value.trim() : null,
          }),
      },
      {
        id: 'brings',
        header: 'Brings',
        width: 240,
        field: textField(),
        value: (row) =>
          Object.entries(row.brings ?? {})
            .map(([id, held]) => {
              return `${broughtFieldName(shared.template, id)} ${broughtText(held)}`
            })
            .join('; '),
      },
    ],
    [field.id, shared.template.fields],
  )
  const add = (values: Readonly<Record<string, unknown>>) =>
    addFieldChoice(field.id, newId(), requiredName(values.name))
  return (
    <>
      <Section
        title={`Choices of ${field.name}`}
        note="A choice renamed renames every value that held it: a family's default and what other choices bring."
        actions={
          <RowActions
            label="choice"
            disabled={!current || shared.readOnly}
            onMove={(by) =>
              current &&
              report(shared.commit(moveFieldChoice(field.id, current.id, by), 'Move choice'))
            }
            onDelete={() =>
              current &&
              report(shared.commit(removeFieldChoice(field.id, current.id), 'Delete choice'))
            }
          />
        }
      >
        <TemplateGrid
          label="Choices"
          shared={shared}
          rows={field.choices ?? []}
          columns={columns}
          add={add}
          onCurrent={(row) => setCurrent(row)}
        />
      </Section>
      {shownChoice ? (
        <ChoiceBringsSection
          key={shownChoice.id}
          shared={shared}
          field={field}
          choice={shownChoice}
        />
      ) : null}
    </>
  )
}

/**
 * The picked field's default (a value or a formula, F24) and Read-only (F23), which only the defaults
 * get past. A project cannot turn it off on its copy: it is changed here.
 */
function FieldValuesSection({ shared, field }: { shared: Shared; field: TakeoffTemplateField }) {
  const { template, commit, readOnly, editing } = shared
  const depth = isDepthField(template.fields, field)
  return (
    <Section title={`Default and Read-only of ${field.name}`}>
      <FieldPanelRow
        title="Default"
        description="The value where nothing stronger gives one. The ƒ button makes it a formula."
      >
        <BookFieldValue
          template={template}
          field={field}
          label={`${field.name} default`}
          held={field.default}
          units={BOOK_UNITS}
          disabled={readOnly}
          onChange={(next) => commit(editField(field.id, { default: next }), 'Edit default')}
        />
      </FieldPanelRow>
      <FieldPanelRow
        title="Read-only"
        description="Only the defaults count: no value by hand, on a count item, from a zone or view, or from a choice. A project's copy cannot turn this off."
      >
        <Switch
          aria-label={`${field.name} read-only`}
          checked={!!field.readOnly}
          disabled={readOnly}
          onCheckedChange={(on) => void editing.commands.fieldReadOnly(field, on)}
        />
      </FieldPanelRow>
      {field.kind === 'length' && !isViewingField(field) && (
        <FieldPanelRow
          title="Can vary across an object"
          description={
            depth
              ? `${field.name} is the system Thickness, which can always vary across an object.`
              : 'Offers Varies on an area, by edge or by point. Turning this off changes no saved value.'
          }
        >
          <Switch
            aria-label={`${field.name} can vary across an object`}
            checked={depth || !!field.canVary}
            disabled={readOnly || depth}
            onCheckedChange={(on) =>
              commit(editField(field.id, { canVary: on ? true : null }), 'Edit field')
            }
          />
        </FieldPanelRow>
      )}
    </Section>
  )
}

// --- A Rows field's variables ------------------

const VARIABLE_KINDS: readonly GridChoice[] = (
  Object.keys(ROWS_VARIABLE_KIND_LABELS) as RowsVariableKindName[]
).map((value) => ({ value, label: ROWS_VARIABLE_KIND_LABELS[value] }))

type BookVariable = TakeoffTemplateRowsVariable

/** Field `fieldId`'s variables changed by `change`, from what the step before left them. */
const editVariables =
  (fieldId: string, change: (list: readonly BookVariable[]) => BookVariable[]): TemplateEdit =>
  (template) => {
    const held = (template.fields ?? []).find((entry) => entry.id === fieldId)?.variables ?? []
    return editFieldFollowingRows(fieldId, { variables: change(held) })(template)
  }

/** A constant of a variable in the book's words. */
function bookVariableValueText(variable: BookVariable, value: unknown): string {
  if (typeof value === 'boolean') return value ? 'Yes' : 'No'
  if (typeof value !== 'number') return String(value)
  if (variable.kind === 'length' || variable.quantity === 'length')
    return BOOK_UNITS.formatLength(value)
  if (variable.quantity === 'area')
    return `${Math.round((value / BOOK_UNITS.areaUnit.mm2) * 1e6) / 1e6} ${BOOK_UNITS.areaUnit.unit}`
  return variable.unit ? `${value} ${variable.unit}` : String(value)
}

/** Formula's tokens and check of variable `variable`: its own names first (OP22). */
function variableFormulaOf(
  template: TakeoffTemplate,
  field: TakeoffTemplateField,
  variable: Pick<BookVariable, 'id' | 'name' | 'kind'>,
) {
  const offered = template.fields ?? []
  return {
    tokens: bookVariableFormulaTokens(offered, field, variable.id),
    check: bookVariableFormulaCheck(template, field, variable, offered),
  }
}

/** What a variable's choice brings (OP13, OP46): the field's other variables, and Qty by value. */
function VariableBringsSection({
  shared,
  field,
  variable,
  choice,
}: {
  shared: Shared
  field: TakeoffTemplateField
  variable: BookVariable
  choice: TakeoffTemplateFieldChoice
}) {
  const { template, commit, readOnly } = shared
  const brings = choice.brings ?? {}
  const qty: BookVariable = { id: TAKEOFF_REPEAT_ID, name: ROWS_QTY_NAME, kind: 'number' }
  const targets: readonly BookVariable[] = [
    qty,
    ...rowsBringTargets(field.variables ?? [], variable.id),
  ]
  const held = targets.filter((target) => brings[target.id] !== undefined)
  const free = targets.filter((target) => !target.readOnly && brings[target.id] === undefined)
  const write = (next: Readonly<Record<string, TakeoffFieldBrought>>) =>
    commit(
      editVariables(field.id, (list) =>
        rowsChoicePatched(list, variable.id, choice.id, {
          brings: Object.keys(next).length ? next : undefined,
        }),
      ),
      'Edit what a choice brings',
    )
  const writeOne = (id: string, next: TakeoffFieldDefault | null) => {
    const { [id]: _old, ...others } = brings
    return write(
      next === null ? others : { ...others, [id]: next.kind === 'formula' ? next : next.value },
    )
  }
  return (
    <Section
      title={`What ${choice.name} brings`}
      note="A row with this choice takes these values, unless a value is typed in the row."
      actions={
        <FieldInputAdapter
          kind="select"
          aria-label="Bring a variable"
          value={ADD_BROUGHT}
          disabled={readOnly || !free.length}
          onValueChange={(id) => {
            const target = free.find((entry) => entry.id === id)
            if (!target) return
            const start: TakeoffFieldBrought =
              target.kind === 'boolean'
                ? false
                : target.kind === 'choice'
                  ? (target.choices?.[0]?.name ?? '')
                  : 1
            report(write({ ...brings, [id]: start }))
          }}
        >
          <option value={ADD_BROUGHT}>Add a variable…</option>
          {free.map((entry) => (
            <option key={entry.id} value={entry.id}>
              {entry.name}
            </option>
          ))}
        </FieldInputAdapter>
      }
    >
      <BroughtRows
        template={template}
        choiceName={choice.name}
        held={held}
        brings={brings}
        readOnly={readOnly}
        write={writeOne}
        variableFormula={(target) => variableFormulaOf(template, field, target)}
      />
    </Section>
  )
}

/** A choice variable's choices, as a choice field's (F15): what held a name follows a new one. */
function VariableChoicesSection({
  shared,
  field,
  variable,
}: {
  shared: Shared
  field: TakeoffTemplateField
  variable: BookVariable
}) {
  type Choice = TakeoffTemplateFieldChoice
  const [current, setCurrent] = useState<Choice | null>(null)
  const shownChoice = variable.choices?.find((choice) => choice.id === current?.id) ?? null
  const targets = field.variables ?? []
  const columns = useMemo<TemplateColumnSpec<Choice>[]>(
    () => [
      {
        id: 'name',
        header: 'Choice',
        width: 200,
        field: textField(),
        value: (row) => row.name,
        write: (row, value) =>
          editVariables(field.id, (list) =>
            rowsChoiceRenamed(list, variable.id, row.id, requiredName(value)),
          ),
        adds: true,
      },
      {
        id: 'color',
        header: 'Color',
        width: 100,
        field: textField(),
        value: (row) => row.color ?? '',
        write: (row, value) =>
          editVariables(field.id, (list) =>
            rowsChoicePatched(list, variable.id, row.id, {
              color: typeof value === 'string' && value.trim() ? value.trim() : undefined,
            }),
          ),
      },
      {
        id: 'brings',
        header: 'Brings',
        width: 240,
        field: textField(),
        value: (row) => rowsBringsText(targets, row.brings, bookVariableValueText),
      },
    ],
    [field.id, variable.id, targets],
  )
  const add = (values: Readonly<Record<string, unknown>>) =>
    editVariables(field.id, (list) => {
      const name = requiredName(values.name)
      const id = newId()
      return rowsChoiceRenamed(rowsChoiceAdded(list, variable.id, id), variable.id, id, name)
    })
  const move = (by: -1 | 1) => {
    if (!current) return
    const index = (variable.choices ?? []).findIndex((choice) => choice.id === current.id)
    report(
      shared.commit(
        editVariables(field.id, (list) =>
          rowsChoiceMoved(list, variable.id, current.id, index + by),
        ),
        'Move choice',
      ),
    )
  }
  return (
    <>
      <Section
        title={`Choices of ${variable.name}`}
        note="A choice renamed renames every value that held it: rows, a default and what other choices bring."
        actions={
          <RowActions
            label="choice"
            disabled={!current || shared.readOnly}
            onMove={move}
            onDelete={() =>
              current &&
              report(
                shared.commit(
                  editVariables(field.id, (list) =>
                    rowsChoiceRemoved(list, variable.id, current.id),
                  ),
                  'Delete choice',
                ),
              )
            }
          />
        }
      >
        <TemplateGrid
          label="Choices"
          shared={shared}
          rows={variable.choices ?? []}
          columns={columns}
          add={add}
          onCurrent={(row) => setCurrent(row)}
        />
      </Section>
      {shownChoice ? (
        <VariableBringsSection
          key={shownChoice.id}
          shared={shared}
          field={field}
          variable={variable}
          choice={shownChoice}
        />
      ) : null}
    </>
  )
}

/** The picked variable: under its crumb, its default and Read-only, what it hides, its choices. */
function VariableSection({
  shared,
  field,
  variable,
}: {
  shared: Shared
  field: TakeoffTemplateField
  variable: BookVariable
}) {
  const { template, commit, readOnly } = shared
  const hides = bookVariableHides(template.fields ?? [], variable.name)
  const offTotal = bookTotalOffNotice(template, field, variable)
  return (
    <>
      <Section title={`${field.name} › ${variable.name}`}>
        <FieldPanelRow
          title="Default"
          description="The value where a row gives none and no choice brings one. The ƒ button makes it a formula: a name reads this field's variables first, then the object's."
        >
          <BookFieldValue
            key={variable.kind}
            template={template}
            field={variable}
            label={`${variable.name} default`}
            held={variable.default}
            variableFormula={variableFormulaOf(template, field, variable)}
            units={BOOK_UNITS}
            disabled={readOnly}
            onChange={(next) =>
              commit(
                editVariables(field.id, (list) =>
                  rowsVariablePatched(list, variable.id, { default: next ?? undefined }),
                ),
                'Edit default',
              )
            }
          />
        </FieldPanelRow>
        <FieldPanelRow
          title="Read-only"
          description="Only the default gives its value: nothing typed in a row and nothing a choice brings. Turning it on takes what choices bring of it."
        >
          <Switch
            aria-label={`${variable.name} read-only`}
            checked={!!variable.readOnly}
            disabled={readOnly}
            onCheckedChange={(on) =>
              report(
                commit(
                  editVariables(field.id, (list) =>
                    rowsVariableWithReadOnly(list, variable.id, on),
                  ),
                  'Edit variable',
                ),
              )
            }
          />
        </FieldPanelRow>
        {hides ? <Notice tone="info">{hides}</Notice> : null}
        {offTotal ? <Notice tone="warning">{offTotal}</Notice> : null}
      </Section>
      {variable.kind === 'choice' ? (
        <VariableChoicesSection
          key={variable.id}
          shared={shared}
          field={field}
          variable={variable}
        />
      ) : null}
    </>
  )
}

/** A Rows field's variables, on the grid; the picked one opens below under its crumb. */
function FieldVariablesSection({ shared, field }: { shared: Shared; field: TakeoffTemplateField }) {
  const { template, commit, readOnly } = shared
  const variables = field.variables ?? []
  const [pickedId, setPickedId] = useState<string | null>(null)
  const picked = variables.find((entry) => entry.id === pickedId) ?? null
  const columns = useMemo<TemplateColumnSpec<BookVariable>[]>(
    () => [
      {
        id: 'name',
        header: 'Variable',
        width: 160,
        field: textField(),
        value: (row) => row.name,
        write: (row, value) =>
          editVariables(field.id, (list) => {
            const name = String(value ?? '')
            const refusal = rowsVariableNameRefusal(
              { name: field.name, variables: list },
              name,
              row.id,
            )
            if (refusal) throw new Error(refusal)
            return rowsVariablePatched(list, row.id, { name: name.trim() })
          }),
        adds: true,
      },
      {
        id: 'kind',
        header: 'Kind',
        width: 90,
        field: choiceField(VARIABLE_KINDS),
        value: (row) => row.kind,
        write: (row, value) =>
          editVariables(field.id, (list) =>
            rowsVariableWithKind(list, row.id, (value ?? row.kind) as RowsVariableKindName),
          ),
      },
      {
        id: 'unit',
        header: 'Unit',
        width: 80,
        field: textField(),
        value: (row) => rowsVariableUnitText(row),
        write: (row, value) =>
          editVariables(field.id, (list) =>
            rowsVariablePatched(
              list,
              row.id,
              rowsVariableUnitPatch(String(value ?? '')) as Partial<Omit<BookVariable, 'id'>>,
            ),
          ),
        editable: (row) => row.kind === 'number',
      },
      {
        id: 'in-row',
        header: 'In row',
        width: 70,
        field: booleanField(),
        value: (row) => !!row.showInRow,
        write: (row, value) =>
          editVariables(field.id, (list) =>
            rowsVariablePatched(list, row.id, { showInRow: value === true ? true : undefined }),
          ),
      },
      {
        id: 'total',
        header: 'Total',
        width: 70,
        field: booleanField(),
        value: (row) => !!row.total,
        write: (row, value) =>
          editVariables(field.id, (list) =>
            rowsVariablePatched(list, row.id, { total: value === true ? true : undefined }),
          ),
        editable: (row) => rowsKindTotals(row.kind),
      },
      {
        id: 'value',
        header: 'Choices, default or formula',
        width: 280,
        field: textField(),
        value: (row) => rowsVariableSummary(row, bookVariableValueText),
      },
    ],
    [field.id, field.name],
  )
  const add = (values: Readonly<Record<string, unknown>>) =>
    editVariables(field.id, (list) => {
      const name = String(values.name ?? '')
      const refusal = rowsVariableNameRefusal({ name: field.name, variables: list }, name)
      if (refusal) throw new Error(refusal)
      return [...list, { id: newId(), name: name.trim(), kind: 'number', showInRow: true }]
    })
  const move = (by: -1 | 1) => {
    if (!picked) return
    const index = variables.findIndex((entry) => entry.id === picked.id)
    report(
      commit(
        editVariables(field.id, (list) => rowsVariableMoved(list, picked.id, index + by)),
        'Move variable',
      ),
    )
  }
  const remove = () => {
    if (!picked) return
    const refusal = bookVariableRemovalRefusal(template, field, picked)
    if (refusal) return report(refusal)
    report(
      commit(
        editVariables(field.id, (list) => rowsVariableRemoved(list, picked.id)),
        'Delete variable',
      ),
    )
  }
  return (
    <>
      <Section
        title={`Variables of ${field.name}`}
        note={`Each is a column a row can fill in, a value worked out by a formula, or both. With Total on, other formulas read it as [${rowsTotalName(field, 'Variable')}]; [${rowsTotalName(field, ROWS_QTY_NAME)}] always reads.`}
        actions={
          <>
            <Button
              variant="ghost"
              size="xs"
              disabled={readOnly}
              data-book-add-variable=""
              onClick={() =>
                report(
                  commit(
                    editVariables(field.id, (list) => rowsVariableAdded(list, newId())),
                    'Add variable',
                  ),
                )
              }
            >
              <Plus /> New variable
            </Button>
            <RowActions
              label="variable"
              disabled={!picked || readOnly}
              onMove={move}
              onDelete={remove}
            />
          </>
        }
      >
        <TemplateGrid
          label="Variables"
          shared={shared}
          rows={variables}
          columns={columns}
          add={add}
          selectedId={picked?.id ?? null}
          onPick={(id) => setPickedId(id)}
        />
      </Section>
      {picked ? (
        <VariableSection key={picked.id} shared={shared} field={field} variable={picked} />
      ) : null}
    </>
  )
}

/**
 * The book's field list (F14): every field its families use and its assemblies read, in the order of
 * the workbook's columns. Added, renamed, its kind, several values, Split rows by this (F21) and
 * required set on the grid; the picked one's Used by and choices below.
 */
/** The book's totals (PO17): the Totals tab beside Fields, each edit one step of the book's history. */
function BookTotalsPane({ shared }: { shared: Shared }) {
  const { template, commit, readOnly } = shared
  const context = useMemo(() => totalContextOfTemplate(template), [template])
  const held = (edit: TemplateEdit | string, label: string) =>
    typeof edit === 'string' ? edit : commit(edit, label)
  return (
    <TakeoffTotalsEditor
      level="book"
      totals={template.summary.totals ?? []}
      context={context}
      system={template.summary.unitSystem ?? 'imperial'}
      readOnly={readOnly}
      resizeId="takeoff-template-totals"
      className="h-[min(70vh,34rem)] rounded-md border"
      add={(total) => commit(addTotal(total), 'Add total')}
      edit={(id, edit, label) => held(bookTotalEdit(template, id, edit), label)}
      remove={(id) => held(bookTotalRemoval(template, id), 'Delete total')}
      move={(id, toIndex) => commit(moveTotal(id, toIndex), 'Move total')}
    />
  )
}

/** Fields, or the book's totals beside them (PO17). */
function FieldsPane({ shared }: { shared: Shared }) {
  const [tab, setTab] = useState<'fields' | 'totals'>('fields')
  return (
    <>
      {/* `sm`: `xs` is the icon tabs' square, and a word in it runs over its neighbour. */}
      <RadioTab
        size="sm"
        value={tab}
        onValueChange={(value) => setTab(value === 'totals' ? 'totals' : 'fields')}
        className="self-start"
        data-takeoff-template-fields-tabs=""
      >
        <RadioTabItem value="fields">Fields</RadioTabItem>
        <RadioTabItem value="totals">Totals</RadioTabItem>
      </RadioTab>
      {tab === 'fields' ? <BookFieldsPane shared={shared} /> : <BookTotalsPane shared={shared} />}
    </>
  )
}

function BookFieldsPane({ shared }: { shared: Shared }) {
  const { template, commit, readOnly } = shared
  const fields = template.fields ?? []
  const [pickedId, setPickedId] = useState<string | null>(null)
  const field = fields.find((entry) => entry.id === pickedId) ?? fields[0] ?? null
  const columns = useMemo<TemplateColumnSpec<TakeoffTemplateField>[]>(
    () => [
      {
        id: 'name',
        header: 'Field',
        width: 200,
        field: textField(),
        value: (row) => row.name,
        write: (row, value) => editFieldFollowingRows(row.id, { name: requiredName(value) }),
        adds: true,
      },
      {
        id: 'kind',
        header: 'Holds',
        width: 90,
        field: choiceField(FIELD_KINDS),
        value: (row) => row.kind,
        write: (row, value) =>
          editField(row.id, { kind: (value ?? row.kind) as TakeoffTemplateField['kind'] }),
      },
      {
        id: 'several',
        header: 'Several',
        width: 90,
        field: choiceField(SEVERAL_MODES),
        value: (row) => row.several ?? 'one',
        write: (row, value) =>
          editField(row.id, {
            several: value === 'tags' ? (value as TakeoffTemplateField['several']) : null,
          }),
        editable: (row) => row.kind === 'choice',
      },
      {
        id: 'split',
        header: 'Split rows by this',
        width: 140,
        field: booleanField(),
        value: (row) => !!row.splitRows,
        write: (row, value) => editField(row.id, { splitRows: value === true ? true : null }),
        editable: (row) => row.kind === 'choice',
      },
      {
        id: 'applies',
        header: 'Given to',
        width: 90,
        field: choiceField(FIELD_APPLIES_TO),
        value: (row) => row.appliesTo ?? 'objects',
        // The book's validator refuses Holes on anything but a choice with one value or tags.
        write: (row, value) =>
          editField(row.id, {
            appliesTo:
              value === 'edges' || value === 'both' || value === 'holes'
                ? (value as TakeoffTemplateField['appliesTo'])
                : null,
          }),
        // OP14: a Rows field's values are on objects.
        editable: (row) => row.kind !== 'rows',
      },
      {
        id: 'required',
        header: 'Required',
        width: 90,
        field: booleanField(),
        value: (row) => !!row.required,
        write: (row, value) => editField(row.id, { required: value === true ? true : null }),
        editable: (row) => row.kind !== 'choice' && row.kind !== 'rows',
      },
      {
        id: 'choices',
        header: 'Choices',
        width: 240,
        field: textField(),
        value: (row) =>
          (row.kind === 'rows' ? (row.variables ?? []) : (row.choices ?? []))
            .map((entry) => entry.name)
            .join(', '),
      },
    ],
    [],
  )
  const add = (values: Readonly<Record<string, unknown>>) =>
    addField(newId(), requiredName(values.name))
  return (
    <>
      <Section
        title="Fields"
        note="One list for every family and assembly of the book: a choice (a category), a number, a length or yes/no. A family gives a default; a project holds linked copies."
        actions={
          <RowActions
            label="field"
            disabled={!field || readOnly}
            onMove={(by) => field && report(commit(moveField(field.id, by), 'Move field'))}
            onDelete={() => void shared.editing.commands.deleteField(field)}
          />
        }
      >
        <TemplateGrid
          label="Fields"
          shared={shared}
          rows={fields}
          columns={columns}
          add={add}
          selectedId={field?.id ?? null}
          onPick={(id) => id && setPickedId(id)}
        />
      </Section>
      {field ? (
        <div key={field.id} className="flex flex-col gap-3">
          {field.kind === 'rows' ? null : <FieldValuesSection shared={shared} field={field} />}
          <FieldUsedBySection shared={shared} field={field} />
          {field.kind === 'choice' ? <FieldChoicesSection shared={shared} field={field} /> : null}
          {field.kind === 'rows' ? <FieldVariablesSection shared={shared} field={field} /> : null}
        </div>
      ) : null}
    </>
  )
}

// --- The Summary ----------------------------------------------------------------------------------

interface ElementRow {
  id: string
  at: number
  name: string
  families: string[]
}

const AXIS_ELEMENT = 'element'
const AXIS_CONDITION = 'condition'

const axisKey = (axis: TakeoffTemplateTable['rows']): string =>
  axis.kind === 'set' ? `set:${axis.set.id}` : axis.kind

const axisChoice = (axis: TakeoffTemplateTable['rows']): GridChoice => ({
  value: axisKey(axis),
  label: axis.kind === 'set' ? axis.set.name : axis.kind === 'element' ? 'Element' : 'Condition',
})

const tableValueKey = (value: TakeoffTemplateTable['value']) =>
  value.kind === 'measure' ? `measure:${value.measure}` : `workItem:${value.workItem.id}`

const onePerValue = (choices: readonly GridChoice[]) => [
  ...new Map(choices.map((choice) => [choice.value, choice])).values(),
]

function TablesSection({ shared }: { shared: Shared }) {
  const { template, records, commit, readOnly, editing } = shared
  const current = editing.picked.table
  const columns = useMemo<TemplateColumnSpec<TakeoffTemplateTable>[]>(() => {
    const workItems = template.groups.flatMap((group) => groupWorkItems(template, group, records))
    // F14: a table goes across a choice field of the book's list, as it went across a set.
    const choiceFields = (template.fields ?? []).filter((field) => field.kind === 'choice')
    const axes = onePerValue(
      choiceFields.map(({ id, name }) => axisChoice({ kind: 'set', set: { id, name } })),
    )
    const axisOf = (key: string): TakeoffTemplateAxis | null => {
      const field = key.startsWith('set:')
        ? choiceFields.find((entry) => entry.id === key.slice('set:'.length))
        : undefined
      return field ? { kind: 'set', set: { id: field.id, name: field.name } } : null
    }
    const adds = onePerValue([
      ...AGENT_TAKEOFF_MEASURES.map((name) => ({
        value: `measure:${name}`,
        label: name,
      })),
      ...workItems.map(({ id, name }) => ({
        value: `workItem:${id}`,
        label: name,
      })),
      ...template.tables.map(({ value }) => ({
        value: tableValueKey(value),
        label: value.kind === 'measure' ? value.measure : value.workItem.name,
      })),
    ])
    return [
      {
        id: 'label',
        header: 'Table',
        width: 220,
        field: textField(),
        value: (row) => row.label,
        write: (row, value) => updateTable(row.id, { label: requiredName(value) }),
      },
      {
        id: 'adds',
        header: 'Adds up',
        width: 200,
        field: choiceField(adds),
        value: (row) => tableValueKey(row.value),
        write: (row, value) => {
          const key = String(value ?? '')
          const label = adds.find((choice) => choice.value === key)?.label
          if (!label) return (template) => template
          return updateTable(row.id, {
            value: key.startsWith('measure:')
              ? { kind: 'measure', measure: label }
              : {
                  kind: 'workItem',
                  workItem: { id: key.slice('workItem:'.length), name: label },
                },
          })
        },
      },
      {
        id: 'rows',
        header: 'Rows',
        width: 150,
        field: choiceField(
          onePerValue([
            { value: AXIS_ELEMENT, label: 'Element' },
            { value: AXIS_CONDITION, label: 'Condition' },
            ...axes,
            ...template.tables.map(({ rows }) => axisChoice(rows)),
          ]),
        ),
        value: (row) => axisKey(row.rows),
        write: (row, value) => {
          const key = String(value ?? '')
          const rows: TakeoffTemplateTable['rows'] | null =
            key === AXIS_ELEMENT
              ? { kind: 'element' }
              : key === AXIS_CONDITION
                ? { kind: 'condition' }
                : axisOf(key)
          return rows ? updateTable(row.id, { rows }) : (template) => template
        },
      },
      {
        id: 'across',
        header: 'Across',
        width: 150,
        field: choiceField(
          onePerValue([
            ...axes,
            ...template.tables.flatMap(({ columns: across }) =>
              across ? [axisChoice(across)] : [],
            ),
          ]),
          { blank: 'Total only' },
        ),
        value: (row) => (row.columns ? axisKey(row.columns) : null),
        write: (row, value) =>
          setTableColumns(row.id, value === null ? null : axisOf(String(value))),
      },
    ]
  }, [template, records])
  return (
    <Section
      title="Saved tables"
      note="Tables every project shows beside the Summary."
      actions={
        <>
          <Button variant="ghost" size="xs" disabled={readOnly} onClick={editing.commands.newTable}>
            <Plus /> Table
          </Button>
          <RowActions
            label="table"
            disabled={!current || readOnly}
            onMove={(by) => current && report(commit(moveTable(current.id, by), 'Move table'))}
            onDelete={() => editing.commands.deleteTable()}
          />
        </>
      }
    >
      <TemplateGrid
        label="Saved tables"
        shared={shared}
        rows={template.tables}
        columns={columns}
        selectedId={current?.id ?? null}
        onPick={editing.selectTable}
        emptyText="No saved tables."
      />
    </Section>
  )
}

function SummaryPane({
  shared,
  trade,
  estimateViews,
  onTrade,
}: {
  shared: Shared
  trade: string
  estimateViews: readonly { id: string; name: string }[]
  onTrade(value: string): string | null
}) {
  const { template, commit, readOnly, editing } = shared
  const [current, setCurrent] = useState<ElementRow | null>(null)
  const rows = useMemo(
    () =>
      template.groups.map(
        (group, at): ElementRow => ({
          id: group.id,
          at: at + 1,
          name: group.name,
          families: familyRowsOf(group).map((row) => row.name),
        }),
      ),
    [template.groups],
  )
  const columns = useMemo<TemplateColumnSpec<ElementRow>[]>(
    () => [
      {
        id: 'name',
        header: 'Element',
        width: 200,
        field: textField(),
        value: (row) => row.name,
        write: (row, value) => renameNode(row.id, value),
      },
      {
        id: 'at',
        header: '#',
        width: 50,
        field: numberField(0, DEFAULT_FORMAT, 'none'),
        value: (row) => row.at,
      },
      {
        id: 'count',
        header: 'Families',
        width: 80,
        field: numberField(0, DEFAULT_FORMAT, 'none'),
        value: (row) => row.families.length,
      },
      {
        id: 'names',
        header: 'Family names',
        width: 360,
        field: textField(),
        value: (row) => row.families.join(', '),
      },
    ],
    [],
  )
  return (
    <>
      <Section title="This template">
        <FieldPanelRow title="Trade">
          <CommitName label="Trade" value={trade} disabled={readOnly} onCommit={onTrade} />
        </FieldPanelRow>
        <FieldPanelRow title="Estimate opens on">
          <FieldInputAdapter
            kind="select"
            aria-label="Estimate opens on"
            value={template.estimateView ?? ''}
            disabled={readOnly}
            onValueChange={(value) => editing.commands.setEstimateView(value || null)}
          >
            <option value="">First view</option>
            {estimateViews.map((view) => (
              <option key={view.id} value={view.id}>
                {view.name}
              </option>
            ))}
          </FieldInputAdapter>
        </FieldPanelRow>
        <FieldPanelRow title="Units">
          <FieldInputAdapter
            kind="select"
            aria-label="Units"
            value={template.summary.unitSystem ?? 'imperial'}
            disabled={readOnly}
            onValueChange={(value) => editing.commands.setUnitSystem(value as UnitSystem)}
          >
            <option value="imperial">Imperial</option>
            <option value="metric">Metric</option>
          </FieldInputAdapter>
        </FieldPanelRow>
      </Section>
      <Section
        title="Summary layout"
        note="Each project's Summary lists the elements with rows in this order, then how many are not started, then Unsorted. It is the tabs' order: drag in the tree, or move one here."
        actions={
          <RowActions
            label="element"
            disabled={!current || readOnly}
            onMove={(by) =>
              current && report(commit(moveAmongSiblings(current.id, by), 'Move group'))
            }
          />
        }
      >
        <TemplateGrid
          label="Summary layout"
          shared={shared}
          rows={rows}
          columns={columns}
          onCurrent={(row) => setCurrent(row)}
          emptyText="Add a group to the family tree: each one is a tab."
        />
      </Section>
      <TablesSection shared={shared} />
    </>
  )
}

// --- The tree -------------------------------------------------------------------------------------

function FamilyTree({ shared }: { shared: Shared }) {
  const { template, commit, readOnly, editing } = shared
  const { commands, picked } = editing
  const selectedId = picked.node?.id ?? null
  const rows = useMemo(() => templateTreeRows(template), [template])
  const byId = useMemo(() => new Map(rows.map((row) => [row.id, row])), [rows])
  const folders = useExpandState()
  const closed = folders.ids
  const applyFolders = folders.apply
  const open = useMemo(
    () =>
      rows.filter((row) => {
        for (let parent = row.parentId; parent; parent = byId.get(parent)?.parentId ?? null)
          if (closed.has(parent)) return false
        return true
      }),
    [rows, byId, closed],
  )
  // A row selected from the ribbon (New family) shows, whatever was folded over it.
  useEffect(() => {
    const above = new Set<string>()
    let parent = selectedId ? byId.get(selectedId)?.parentId : null
    for (; parent; parent = byId.get(parent)?.parentId) above.add(parent)
    if (!above.size) return
    applyFolders({ open: [...above], close: [] })
  }, [selectedId, byId, applyFolders])
  const hasChildren = useMemo(
    () => new Set(rows.flatMap((row) => (row.parentId ? [row.parentId] : []))),
    [rows],
  )
  const asTarget = (target: ListDropTarget) => (target.kind === 'slot' ? null : target)
  const drag = useListDrag({
    ids: open.map((row) => row.id),
    selectedIds: selectedId ? [selectedId] : [],
    disabled: readOnly,
    tree: {
      parentOf: (id) => byId.get(id)?.parentId ?? null,
      depthOf: (id) => byId.get(id)?.depth ?? 0,
      acceptsInto: () => true,
    },
    canDrop: (ids, target) => {
      const place = asTarget(target)
      return !!place && !!ids[0] && moveTreeNode(template, ids[0], place) !== null
    },
    onDrop: (ids, target) => {
      const place = asTarget(target)
      const id = ids[0]
      const moved = place && id ? moveTreeNode(template, id, place) : null
      if (moved) report(commit(() => moved, 'Move in family tree'))
    },
    onHoverOpen: (id) => {
      if (!closed.has(id)) return false
      folders.setOpen(id, true)
      return true
    },
    onHoverClose: (id) => folders.setOpen(id, false),
  })
  const toggle = folders.toggle
  const expandScope = useExpandScope({
    nodes: () => templateTreeExpandNodes(rows, folders.isOpen),
    apply: folders.apply,
  })
  // A group's name is its tab's: renamed in place from the row's menu, as the other trees do.
  const rename = useRowRename((id, name) =>
    commit(renameNode(id, name), byId.get(id)?.kind === 'group' ? 'Rename group' : 'Rename family'),
  )
  const menu = (row: (typeof rows)[number]): readonly RowMenuEntry[] => [
    {
      label: 'Rename',
      icon: <TextCursorInput />,
      onSelect: () => rename.start(row.id, row.name),
    },
    {
      label: 'New family here',
      icon: <Plus />,
      onSelect: () => commands.newFamily(row.id),
    },
    {
      label: 'Move up',
      icon: <ArrowUp />,
      onSelect: () => commands.moveNode(-1, row.id),
    },
    {
      label: 'Move down',
      icon: <ArrowDown />,
      onSelect: () => commands.moveNode(1, row.id),
    },
    {
      label: 'Delete',
      icon: <Trash2 />,
      destructive: true,
      onSelect: () => void commands.deleteNode(row),
    },
  ]
  const live = drag.drag
  return (
    <ScrollArea className="min-h-0 flex-1" viewportClassName="h-full">
      <div className="px-2 pb-1 text-xs text-muted-foreground">
        Family tree. Each group is a tab; drag a family into a group.
      </div>
      <div
        ref={drag.listRef}
        {...drag.listProps}
        {...expandScope}
        className="relative flex flex-col gap-px px-2"
        data-takeoff-template-tree=""
      >
        {open.map((row) => {
          const renamed = rename.row(row.id, row.kind === 'group' ? 'Group name' : 'Family name')
          return (
            <TreeRow
              key={row.id}
              compact
              depth={row.depth}
              label={row.name}
              titleContent={renamed?.titleContent}
              ariaLabel={`${row.kind === 'group' ? 'Group' : 'Family'} ${row.name}`}
              icon={row.kind === 'group' ? <Folder aria-hidden /> : <FolderCog aria-hidden />}
              active={selectedId ? selectedId === row.id : picked.shown === row.id}
              expandable={hasChildren.has(row.id)}
              expandId={row.id}
              isOpen={folders.isOpen(row.id)}
              onToggleOpen={() => toggle(row.id)}
              onClick={() => editing.selectNode(row.id)}
              className={live?.movingIds.includes(row.id) ? 'opacity-40' : undefined}
              rowProps={{
                'data-list-drag-row': row.id,
                'data-takeoff-template-row': row.kind,
              }}
              endActions={
                readOnly
                  ? undefined
                  : (renamed?.actions ?? (
                      <RowHoverActions>
                        <RowMenu label={`Actions of ${row.name}`} entries={menu(row)} />
                      </RowHoverActions>
                    ))
              }
            />
          )
        })}
        {live?.phase === 'dragging' && live.mark ? <InsertionLine mark={live.mark} /> : null}
        {live ? (
          <DragGhost
            pointer={drag.pointer}
            grab={live.grab}
            count={live.movingIds.length}
            settleTo={live.settleTo}
            onSettled={drag.settled}
            cards={live.movingIds.flatMap((id) => {
              const row = byId.get(id)
              return row ? [<DragCard key={id} name={row.name} />] : []
            })}
          />
        ) : null}
      </div>
    </ScrollArea>
  )
}

// --- The screen -----------------------------------------------------------------------------------

export function TakeoffTemplateEditor({
  template,
  editing,
  records,
  tables,
  saveTable,
  readOnly,
  examples,
  trade,
  estimateViews,
  commit,
  onTrade,
  undo,
  redo,
  onOpenAssembly,
  rowStyle,
  rowHeight,
}: TakeoffTemplateEditorProps) {
  const { group, shown } = editing.picked
  const phone = usePhone()
  const scroller = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    scroller.current?.scrollTo?.({ top: 0 })
  }, [shown])
  const shared: Shared = {
    template,
    editing,
    records,
    tables: tables ?? [],
    ...(saveTable ? { saveTable } : {}),
    ...(examples ? { examples } : {}),
    readOnly: !!readOnly,
    commit,
    undo,
    redo,
    ...(onOpenAssembly ? { onOpenAssembly } : {}),
    ...(rowStyle ? { rowStyle } : {}),
    ...(rowHeight ? { rowHeight } : {}),
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-takeoff-template-editor="">
      {readOnly ? (
        <Notice tone="neutral" layout="band">
          {readOnly}
        </Notice>
      ) : null}
      <DialogSidebarPane
        className="h-auto min-h-0 flex-1"
        contentClassName="p-0"
        resizeId="takeoff-template"
        crumb={group ? group.name : shown === CATEGORIES ? 'Fields' : 'Summary'}
        narrowSidebar={phone && <TemplatePhonePicker template={template} editing={editing} />}
        sidebar={
          <div className="flex h-full min-h-0 flex-col">
            <DialogSidebar
              aria-label="Takeoff template"
              className="h-[4.75rem] shrink-0"
              items={TEMPLATE_PAGES}
              value={group ? '' : shown}
              onValueChange={editing.showPane}
            />
            <FamilyTree shared={shared} />
          </div>
        }
      >
        <div ref={scroller} className="flex flex-col gap-4 p-3">
          {group ? (
            <GroupPane key={group.id} shared={shared} group={group} />
          ) : shown === CATEGORIES ? (
            <FieldsPane shared={shared} />
          ) : (
            <SummaryPane
              shared={shared}
              trade={trade ?? ''}
              estimateViews={estimateViews}
              onTrade={onTrade}
            />
          )}
        </div>
      </DialogSidebarPane>
    </div>
  )
}
