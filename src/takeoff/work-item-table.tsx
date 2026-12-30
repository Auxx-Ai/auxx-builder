/**
 * A work item's lookup table in its side panel (mockups "Work items on the takeoff sheet", screen
 * 1, and "the harder cases", screen A): Down and Across, the cells, `+ another` choice, the band
 * limits with `+ Band`, the warnings, who else uses the table, and a new table. Every change is the
 * whole table saved as one step of the book through `onSave` (the book's own table save); `+
 * another` adds a choice to the field through `onTemplateEdit`. Without `onSave` the table is
 * shown, not edited. The logic is `work-item-table-edits.ts` and `tableView`
 * (`work-item-panel-model.ts`).
 */
import { ExternalLink, Plus, X } from 'lucide-react'
import { type ReactNode, useMemo, useState } from 'react'
import { Button } from '../ui/components/button'
import { IconButton } from '../ui/components/icon-button'
import { Notice } from '../ui/components/notice'
import { cn } from '../ui/lib/utils'
import { CostBookPicker } from '../ui/cost-book-picker'
import { FieldInputAdapter } from '../ui/field-input-adapter'
import { FieldPanel, FieldPanelRow } from '../ui/field-panel'
import { inspectorFieldPanel } from '../ui/field-panel-presets'
import type { TakeoffTemplate, TakeoffTemplateGroup } from './contract/template'
import {
  addFieldChoice,
  type TemplateBookRecord,
  type TemplateEdit,
} from './contract/template-edits'
import type { TemplateBookTable } from './contract/work-item-edits'
import { type BandLimitUnit, bandLimitFromText, bandLimitText } from './band-limits'
import {
  itemPickerRecords,
  TABLE_HINT,
  type TableAxisView,
  tableBandUnit,
  tableCellsWidth,
  tableView,
} from './work-item-panel-model'
import {
  addTableBand,
  newItemTable,
  removeTableBand,
  setTableAxis,
  setTableBandLimit,
  type TableAxis,
  type TableAxisField,
  tableAxisField,
  tableAxisFields,
  tableUses,
  withTableCell,
} from './work-item-table-edits'

const BOOK_SOURCE = 'book'
/** The picker's row for no cell: such a row is priced by nothing and raises WE35's Issue. */
const NO_CELL = '__no-cell'
/** The picker's row for a cell of nothing: it prices nothing and raises nothing (WE27). */
const NOTHING = '__nothing'
const NO_ACROSS = '__nothing-across'

type Answer = string | null | Promise<string | null>

const Hint = ({ children }: { children: ReactNode }) => (
  <p className="text-xs text-muted-foreground">{children}</p>
)

/** A heading or label cell of the cells table. */
const CELL = 'border-b border-e px-2 py-1 text-left last:border-e-0'

const axisWords = (field: TableAxisField) =>
  field.kind === 'number'
    ? `${field.name} in bands`
    : field.kind === 'tags'
      ? `${field.name} (tags)`
      : field.name

/** A Down or Across select: the tab's fields a table can sit on (and the one held, if elsewhere). */
function AxisSelect({
  title,
  value,
  fields,
  held,
  other,
  optional,
  disabled,
  onChange,
}: {
  title: string
  value: string
  fields: readonly TableAxisField[]
  held: TableAxisField | null
  other?: string
  optional?: boolean
  disabled?: boolean
  onChange(fieldId: string | null): void
}) {
  const offered = held && !fields.some((field) => field.id === held.id) ? [held, ...fields] : fields
  return (
    <FieldPanelRow title={title}>
      <FieldInputAdapter
        kind="select"
        aria-label={title}
        disabled={disabled}
        value={value || (optional ? NO_ACROSS : '')}
        onValueChange={(next) => onChange(next === NO_ACROSS || !next ? null : next)}
      >
        {optional ? (
          <option value={NO_ACROSS}>Nothing</option>
        ) : (
          <option value="" disabled>
            Pick a field…
          </option>
        )}
        {value && !held && !fields.some((field) => field.id === value) ? (
          <option value={value} disabled>
            A field this template does not have
          </option>
        ) : null}
        {offered
          .filter((field) => field.id !== other)
          .map((field) => (
            <option key={field.id} value={field.id}>
              {axisWords(field)}
            </option>
          ))}
      </FieldInputAdapter>
    </FieldPanelRow>
  )
}

/**
 * One band axis's limits: each editable and removable, then `+ Band` (mockup A). Each limit reads and
 * is typed in the axis's unit (`band-limits.ts`: "14 ft"), never as the stored number.
 */
function BandLimits({
  axis,
  view,
  limits,
  unit,
  disabled,
  onChange,
}: {
  axis: TableAxis
  view: TableAxisView
  limits: readonly number[]
  unit: BandLimitUnit
  disabled?: boolean
  onChange(change: { add: true } | { index: number; value: number } | { remove: number }): void
}) {
  return (
    <div className="flex flex-wrap items-center gap-1.5" data-work-item-bands={axis}>
      <span className="w-full text-xs text-muted-foreground">{`${view.name}, up to`}</span>
      {limits.map((limit, index) => (
        <span
          key={`${index}:${limit}`}
          className="inline-flex h-6 items-center rounded-md border bg-background ps-0.5"
        >
          <LimitInput
            label={`${view.name} limit ${index + 1}`}
            value={limit}
            unit={unit}
            disabled={disabled}
            onCommit={(value) => onChange({ index, value })}
          />
          <IconButton
            size="icon-2xs"
            variant="ghost"
            label={`Remove the limit ${bandLimitText(limit, unit)}`}
            disabled={disabled || limits.length === 1}
            onClick={() => onChange({ remove: index })}
          >
            <X />
          </IconButton>
        </span>
      ))}
      <Button
        size="xs"
        variant="ghost"
        disabled={disabled}
        data-work-item-add-band={axis}
        onClick={() => onChange({ add: true })}
      >
        <Plus size={12} />
        Band
      </Button>
      {view.limits ? (
        <span className="w-full text-xs text-muted-foreground">{view.limits}</span>
      ) : null}
    </div>
  )
}

function LimitInput({
  label,
  value,
  unit,
  disabled,
  onCommit,
}: {
  label: string
  value: number
  unit: BandLimitUnit
  disabled?: boolean
  onCommit(value: number): void
}) {
  const [draft, setDraft] = useState<string | null>(null)
  const shown = bandLimitText(value, unit)
  const commit = () => {
    if (draft === null) return
    const next = bandLimitFromText(draft, unit)
    setDraft(null)
    // A limit typed as it already reads is no change (the stored number keeps its float noise).
    if (next !== null && bandLimitText(next, unit) !== shown) onCommit(next)
  }
  return (
    <FieldInputAdapter
      kind="text"
      aria-label={label}
      inputMode="decimal"
      className="h-5 w-14"
      disabled={disabled}
      value={draft ?? shown}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === 'Enter') {
          event.preventDefault()
          commit()
        } else if (event.key === 'Escape') setDraft(null)
      }}
    />
  )
}

/** `+ another mix`: a new choice of the Down field, named here. */
function AnotherChoice({
  fieldName,
  disabled,
  onAdd,
}: {
  fieldName: string
  disabled?: boolean
  onAdd(name: string): void
}) {
  const [name, setName] = useState<string | null>(null)
  const label = `+ another ${fieldName.toLowerCase()}`
  if (name === null)
    return (
      <div>
        <Button
          size="xs"
          variant="ghost"
          disabled={disabled}
          data-work-item-add-choice=""
          onClick={() => setName('')}
        >
          {label}
        </Button>
      </div>
    )
  const add = () => {
    if (name.trim()) onAdd(name.trim())
    setName(null)
  }
  return (
    <div className="flex items-center gap-1">
      <FieldInputAdapter
        kind="text"
        aria-label={`New ${fieldName} choice`}
        autoFocus
        placeholder={`A new ${fieldName.toLowerCase()}`}
        value={name}
        onChange={(event) => setName(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault()
            add()
          } else if (event.key === 'Escape') setName(null)
        }}
      />
      <Button size="xs" variant="ghost" disabled={!name.trim()} onClick={add}>
        Add
      </Button>
    </div>
  )
}

export interface WorkItemTableProps {
  template: TakeoffTemplate
  group: TakeoffTemplateGroup
  table: TemplateBookTable
  records: readonly TemplateBookRecord[]
  /** Rows above Down and Across in the same field panel (the panel's Table select). */
  lead?: ReactNode
  disabled?: boolean
  /** Saves the whole table as one step of the book; absent: shown, not edited. */
  onSave?(table: TemplateBookTable, label: string): Answer
  /** `+ another`: a choice added to the Down field; absent: not offered. */
  onTemplateEdit?(edit: TemplateEdit, label: string): Answer
  /** Says a change refused before it reached the book. */
  onRefusal(text: string): void
  onOpenCostBook?(): void
}

/** A picked table as the mockups show it: Down, Across, the cells, bands, the warnings. */
export function WorkItemTable({
  template,
  group,
  table,
  records,
  lead,
  disabled,
  onSave,
  onTemplateEdit,
  onRefusal,
  onOpenCostBook,
}: WorkItemTableProps) {
  const view = useMemo(() => tableView(template, table, records), [template, table, records])
  const fields = useMemo(() => tableAxisFields(template, group), [template, group])
  const picker = useMemo(() => itemPickerRecords(records, BOOK_SOURCE), [records])
  const known = useMemo(() => new Set(picker.map((record) => record.value)), [picker])
  const uses = tableUses(template, table)
  const editable = !!onSave && !disabled
  const save = (next: TemplateBookTable | { refusal: string }, label: string) => {
    if ('refusal' in next) return onRefusal(next.refusal)
    if (next !== table) void onSave?.(next, label)
  }
  const down = tableAxisField(template, table.rowField)
  const across = table.colField ? tableAxisField(template, table.colField) : null
  const downChoice = down && down.kind !== 'number' && !view.down.missing
  const rowUnit = tableBandUnit(template, table, 'row')
  const colUnit = tableBandUnit(template, table, 'col')
  const bandChange =
    (axis: TableAxis) =>
    (change: { add: true } | { index: number; value: number } | { remove: number }) => {
      const words = (limit: number) => bandLimitText(limit, axis === 'row' ? rowUnit : colUnit)
      return save(
        'add' in change
          ? addTableBand(table, axis, undefined, words)
          : 'remove' in change
            ? removeTableBand(table, axis, change.remove)
            : setTableBandLimit(table, axis, change.index, change.value, words),
        'add' in change ? 'Add band' : 'remove' in change ? 'Remove band' : 'Edit band limit',
      )
    }
  return (
    <div className="flex flex-col gap-2" data-work-item-table={table.id}>
      <FieldPanel {...inspectorFieldPanel}>
        {lead}
        <AxisSelect
          title="Down"
          value={table.rowField}
          fields={fields}
          held={down}
          {...(table.colField ? { other: table.colField } : {})}
          disabled={!editable}
          onChange={(fieldId) => save(setTableAxis(template, table, 'row', fieldId), 'Edit table')}
        />
        <AxisSelect
          title="Across"
          value={table.colField ?? ''}
          fields={fields}
          held={across}
          other={table.rowField}
          optional
          disabled={!editable}
          onChange={(fieldId) => save(setTableAxis(template, table, 'col', fieldId), 'Edit table')}
        />
      </FieldPanel>
      {uses.shared ? (
        <p className="text-xs text-muted-foreground" data-work-item-table-shared="">
          {uses.shared}
        </p>
      ) : null}
      {view.rows.length ? (
        <div className="overflow-x-auto rounded-md border">
          <table
            className="table-fixed border-collapse text-xs [&_tbody_tr:last-child>*]:border-b-0"
            style={{ width: tableCellsWidth(view.across?.keys.length ?? 1) }}
            data-work-item-cells=""
          >
            <thead className="bg-muted/50">
              <tr>
                <th
                  className={cn(CELL, 'w-28 truncate font-medium text-muted-foreground')}
                  title={view.down.kind === 'tags' ? 'Tag' : view.down.name}
                >
                  {view.down.kind === 'tags' ? 'Tag' : view.down.name}
                </th>
                {(view.across ? view.across.keys : [{ key: '', label: 'Item' }]).map((column) => (
                  <th
                    key={column.key}
                    title={column.label}
                    className={cn(CELL, 'truncate font-medium text-muted-foreground')}
                  >
                    {column.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {view.rows.map((row) => (
                <tr key={row.key}>
                  <th
                    className={cn(CELL, 'truncate bg-muted/50 font-normal text-muted-foreground')}
                    title={row.label}
                  >
                    {row.label}
                  </th>
                  {row.cells.map((cell) => {
                    const where = `${row.label}${cell.col !== undefined ? ` × ${view.across?.keys.find((key) => key.key === cell.col)?.label ?? cell.col}` : ''}`
                    return (
                      <td
                        key={cell.col ?? 'item'}
                        data-work-item-cell={cell.state}
                        className={cn(
                          'overflow-hidden border-e border-b text-ellipsis whitespace-nowrap last:border-e-0',
                          !editable && 'px-2 py-1',
                          cell.state === 'item'
                            ? 'font-mono'
                            : cell.state === 'none'
                              ? 'text-[var(--severity-warning-fg)]'
                              : 'text-muted-foreground',
                        )}
                      >
                        {editable ? (
                          <CostBookPicker
                            look="cell"
                            aria-label={`Item for ${where}`}
                            kinds={['item']}
                            records={picker}
                            sources={[{ id: BOOK_SOURCE, name: 'Cost book' }]}
                            value={cell.ref === undefined ? NO_CELL : (cell.ref ?? NOTHING)}
                            extra={[
                              { value: NO_CELL, title: cell.covered ? 'As every band' : 'No item' },
                              { value: NOTHING, title: 'Nothing (left out)' },
                            ]}
                            {...(cell.ref && !known.has(cell.ref)
                              ? { missing: { label: 'Missing item' } }
                              : {})}
                            onValueChange={(value) =>
                              save(
                                withTableCell(
                                  table,
                                  cell.row,
                                  cell.col,
                                  value === NO_CELL ? undefined : value === NOTHING ? null : value,
                                ),
                                value === NO_CELL ? 'Clear table cell' : 'Edit table cell',
                              )
                            }
                          />
                        ) : (
                          cell.text
                        )}
                      </td>
                    )
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {downChoice && onTemplateEdit && editable ? (
        <AnotherChoice
          fieldName={view.down.name}
          onAdd={(name) =>
            void onTemplateEdit(
              addFieldChoice(table.rowField, globalThis.crypto.randomUUID(), name),
              'Add choice',
            )
          }
        />
      ) : null}
      {table.rowBands ? (
        <BandLimits
          axis="row"
          view={view.down}
          limits={table.rowBands}
          unit={rowUnit}
          disabled={!editable}
          onChange={bandChange('row')}
        />
      ) : null}
      {table.colField && table.colBands && view.across ? (
        <BandLimits
          axis="col"
          view={view.across}
          limits={table.colBands}
          unit={colUnit}
          disabled={!editable}
          onChange={bandChange('col')}
        />
      ) : null}
      {view.warnings.map((warning) => (
        <Notice key={warning} tone="warning" layout="box">
          {warning}
        </Notice>
      ))}
      {view.tagsHint ? <Hint>{view.tagsHint}</Hint> : null}
      <Hint>{TABLE_HINT}</Hint>
      {onOpenCostBook ? (
        <div>
          <Button size="xs" variant="ghost" onClick={onOpenCostBook}>
            <ExternalLink size={12} />
            Open in cost book
          </Button>
        </div>
      ) : null}
    </div>
  )
}

/** A new table of items, named, on one or two of the tab's fields; Create saves it. */
export function NewWorkItemTable({
  template,
  group,
  tables,
  onCreate,
  onCancel,
}: {
  template: TakeoffTemplate
  group: TakeoffTemplateGroup
  tables: readonly TemplateBookTable[]
  onCreate(table: TemplateBookTable): Answer
  onCancel(): void
}) {
  const fields = useMemo(() => tableAxisFields(template, group), [template, group])
  const [name, setName] = useState('')
  const [rowField, setRowField] = useState(fields[0]?.id ?? '')
  const [colField, setColField] = useState<string | null>(null)
  const [refusal, setRefusal] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const create = async () => {
    const made = newItemTable(
      template,
      {
        id: globalThis.crypto.randomUUID(),
        name,
        rowField,
        ...(colField ? { colField } : {}),
      },
      tables,
    )
    if ('refusal' in made) return setRefusal(made.refusal)
    setBusy(true)
    try {
      setRefusal(await onCreate(made))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="flex flex-col gap-2 pt-2" data-work-item-new-table="">
      <p className="text-xs font-medium">New table</p>
      <FieldPanel {...inspectorFieldPanel}>
        <FieldPanelRow title="Name">
          <FieldInputAdapter
            kind="text"
            aria-label="Table name"
            autoFocus
            placeholder="Material by grade"
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </FieldPanelRow>
        <AxisSelect
          title="Down"
          value={rowField}
          fields={fields}
          held={null}
          {...(colField ? { other: colField } : {})}
          onChange={(fieldId) => setRowField(fieldId ?? '')}
        />
        <AxisSelect
          title="Across"
          value={colField ?? ''}
          fields={fields}
          held={null}
          other={rowField}
          optional
          onChange={setColField}
        />
      </FieldPanel>
      {fields.length ? null : (
        <Hint>This tab has no choice, tags or number field for a table to sit on.</Hint>
      )}
      <div className="flex gap-1">
        <Button
          size="xs"
          variant="default"
          disabled={busy || !name.trim() || !rowField}
          data-work-item-create-table=""
          onClick={() => void create()}
        >
          Create table
        </Button>
        <Button size="xs" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
      {refusal ? (
        <Notice tone="error" layout="box">
          {refusal}
        </Notice>
      ) : null}
    </div>
  )
}
