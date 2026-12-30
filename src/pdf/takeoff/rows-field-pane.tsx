/**
 * A Rows field's pane in the Fields dialog: the table of its variables, laid out as the Choice
 * table, and a variable's own pane, opened from it under a crumb: the ordinary field rows plus Show
 * in row and Total; a choice variable keeps the Choice table with its Brings, whose targets are the
 * field's own variables and Qty. Every edit is the field's whole list of variables, one undo step;
 * `editFieldMutation` refuses what cannot be and lets rows, brings and formulas follow a rename.
 * Every word comes from the field.
 */
import { type ReactNode, useMemo } from 'react'
import { ROWS_QTY_NAME, rowsTotalName } from '../../project-records/rows-names'
import {
  ROWS_VARIABLE_KIND_LABELS,
  rowsBringsText,
  rowsBringTargets,
  rowsChoiceMoved,
  rowsChoicePatched,
  rowsChoiceRemoved,
  rowsChoiceRenamed,
  rowsKindTotals,
  rowsVariableMoved,
  rowsVariablePatched,
  rowsVariableRemoved,
  rowsVariableSummary,
  rowsVariableWithKind,
  rowsVariableWithReadOnly,
  type RowsVariableKindName,
} from '../../project-records/rows-variable-edits'
import { ColorPopover } from '../../ui/color-popover/color-popover'
import { Checkbox } from '../../ui/components/checkbox'
import { Notice } from '../../ui/components/notice'
import { Popover, PopoverContent, PopoverTrigger } from '../../ui/components/popover'
import {
  DATA_TABLE_CELL_CLASS,
  DATA_TABLE_LABEL_CLASS,
  DataTable,
  DataTableCell,
  type DataTableColumn,
  DataTableLastCell,
  DataTableRow,
  DataTableRowLabel,
} from '../../ui/data-table'
import { SelectCell, TextCell } from '../../ui/data-table-cells'
import { FieldNote, FieldPanel } from '../../ui/field-panel'
import { typeDialogFieldPanel } from '../../ui/field-panel-presets'
import { cn } from '../../ui/lib/utils'
import {
  moveMenuEntries,
  RowMenu,
  RowMenuDelete,
  RowMenuEntries,
  RowMenuSeparator,
} from '../../ui/row-menu'
import type { DisplayPreferences } from '../../units/display'
import { PdfCheckboxField, PdfPickerField, PdfSelectField, PdfTextField } from '../inspector/fields'
import type { PdfMeasureFormat } from '../model/calibration'
import type { PdfDocument } from '../model/document'
import {
  fieldReadOnlyMessage,
  isFieldFormula,
  type PdfField,
  type PdfFieldChoice,
  type PdfFieldPlaceValues,
  type PdfRowsVariable,
  REPEAT_FIELD,
} from '../model/field'
import { rowsTotalsOfField, rowsVariableNameRefusal, rowsVariablesOf } from '../model/rows-field'
import { rowsVariableHides } from './field-formula-tokens'
import { fieldUnitOptions, fieldUnitPatch, fieldUnitValue } from './field-units'
import { FIELD_KIND_ICONS, type FieldFormulaScope, FieldValueRow } from './field-value-row'
import {
  rowsFieldContext,
  rowsTotalOffNotices,
  rowsVariableAsField,
  rowsVariableValueText,
} from './rows-field-edits'

const known = <V,>(value: V) => ({ value, mixed: false })
const NO_COLOR = '#868e96'
const KINDS = Object.keys(ROWS_VARIABLE_KIND_LABELS) as RowsVariableKindName[]

/** Where a variable's formula is read: its field's names first, every field and measure offered. */
const variableScope = (
  document: PdfDocument,
  field: PdfField,
  variableId: string,
): FieldFormulaScope => ({
  document,
  offers: { familyIds: [], kinds: [], target: 'objects' },
  context: rowsFieldContext(document, field),
  everywhere: true,
  rows: { fieldId: field.id, variableId },
})

type WriteVariables = (next: PdfRowsVariable[]) => string | null

/** The table of a Rows field's variables, opening a variable by its name or its last column. */
export function RowsVariablesTable({
  document,
  field,
  query,
  format,
  write,
  onOpen,
}: {
  document: PdfDocument
  field: PdfField
  query: string
  format: PdfMeasureFormat
  /** Writes the whole list as one edit of the field; answers the refusal, or null. */
  write: WriteVariables
  onOpen: (variableId: string) => void
}) {
  const variables = rowsVariablesOf(field) as PdfRowsVariable[]
  const text = query.trim().toLowerCase()
  const shown = useMemo(
    () => variables.filter((entry) => !text || entry.name.toLowerCase().includes(text)),
    [variables, text],
  )
  const notices = useMemo(() => rowsTotalOffNotices(document, field), [document.records, field])
  const totals = rowsTotalsOfField(field).map((total) => total.name)
  const valueText = (variable: PdfRowsVariable, value: unknown) =>
    rowsVariableValueText(variable, value, format)
  const columns: DataTableColumn[] = [
    { key: 'name', heading: 'Variable', width: 150 },
    { key: 'kind', heading: 'Kind', width: 90 },
    { key: 'in-row', heading: 'In row', width: 56 },
    { key: 'total', heading: 'Total', width: 56 },
    { key: 'value', heading: 'Choices, default or formula', width: 230 },
  ]
  return (
    <>
      {[...notices.values()].map((notice) => (
        <Notice key={notice} layout="box" className="mb-2">
          {notice}
        </Notice>
      ))}
      {!variables.length ? (
        <p className="muted p-2 text-sm" data-testid="pdf-fields-no-variables">
          No variables in {field.name} yet. Add one with New variable: each is a column a row can
          fill in, a value worked out by a formula, or both.
        </p>
      ) : !shown.length ? (
        <p className="muted p-2 text-sm">No matching variables.</p>
      ) : (
        <DataTable
          label={`Variables of ${field.name}`}
          columns={columns}
          last={{ heading: '', minWidth: 40 }}
          storageKey="auxx.pdf.fields.variables.columns"
          data-testid="pdf-fields-variables"
        >
          <tbody>
            {shown.map((variable) => {
              const summary = rowsVariableSummary(variable, valueText)
              return (
                <DataTableRow key={variable.id} data-field-variable={variable.name}>
                  <DataTableRowLabel>
                    <button
                      type="button"
                      aria-label={`Open ${variable.name}`}
                      className={cn(DATA_TABLE_LABEL_CLASS, 'w-full text-left [&_svg]:size-3.5')}
                      onClick={() => onOpen(variable.id)}
                    >
                      {FIELD_KIND_ICONS[variable.kind]}
                      <span className="truncate">{variable.name}</span>
                    </button>
                  </DataTableRowLabel>
                  <DataTableCell>
                    <SelectCell
                      label={`Kind of ${variable.name}`}
                      value={variable.kind}
                      onValueChange={(kind) =>
                        void write(
                          rowsVariableWithKind(
                            variables,
                            variable.id,
                            kind as RowsVariableKindName,
                          ),
                        )
                      }
                    >
                      {KINDS.map((kind) => (
                        <option key={kind} value={kind}>
                          {ROWS_VARIABLE_KIND_LABELS[kind]}
                        </option>
                      ))}
                    </SelectCell>
                  </DataTableCell>
                  <DataTableCell>
                    <CheckCell
                      label={`${variable.name} in row`}
                      on={!!variable.showInRow}
                      onChange={(on) =>
                        write(
                          rowsVariablePatched(variables, variable.id, {
                            showInRow: on ? true : undefined,
                          }),
                        )
                      }
                    />
                  </DataTableCell>
                  <DataTableCell>
                    {rowsKindTotals(variable.kind) && (
                      <CheckCell
                        label={`${variable.name} total`}
                        on={!!variable.total}
                        onChange={(on) =>
                          write(
                            rowsVariablePatched(variables, variable.id, {
                              total: on ? true : undefined,
                            }),
                          )
                        }
                      />
                    )}
                  </DataTableCell>
                  <DataTableCell>
                    <button
                      type="button"
                      aria-label={`Open ${variable.name}'s choices, default or formula`}
                      title={summary || undefined}
                      className={DATA_TABLE_CELL_CLASS}
                      onClick={() => onOpen(variable.id)}
                    >
                      <span className={cn('truncate', !summary && 'text-muted-foreground')}>
                        {summary || '—'}
                      </span>
                    </button>
                  </DataTableCell>
                  <DataTableLastCell>
                    <RowMenu label={`Variable actions ${variable.name}`} visible>
                      <RowMenuEntries
                        entries={moveMenuEntries({
                          index: variables.indexOf(variable),
                          count: variables.length,
                          reason: text ? 'Clear the search to move variables' : undefined,
                          onMove: (toIndex) =>
                            write(rowsVariableMoved(variables, variable.id, toIndex)),
                        })}
                      />
                      <RowMenuSeparator />
                      <RowMenuDelete
                        label="Delete"
                        onSelect={() => void write(rowsVariableRemoved(variables, variable.id))}
                      />
                    </RowMenu>
                  </DataTableLastCell>
                </DataTableRow>
              )
            })}
          </tbody>
        </DataTable>
      )}
      <FieldNote className="mt-2" data-rows-field-totals="">
        Other formulas read {totals.map((name) => `[${name}]`).join(', ')}.
      </FieldNote>
    </>
  )
}

/** A yes/no in a table's cell, centred under its heading. */
function CheckCell({
  label,
  on,
  onChange,
}: {
  label: string
  on: boolean
  onChange: (on: boolean) => unknown
}) {
  return (
    <div className="flex h-7 items-center justify-center">
      <Checkbox
        aria-label={label}
        checked={on}
        onCheckedChange={(checked) => void onChange(checked === true)}
      />
    </div>
  )
}

/** A variable's own pane: the ordinary field rows, Show in row and Total, then its choices. */
export function RowsVariablePane({
  document,
  field,
  variable,
  query,
  units,
  format,
  write,
}: {
  document: PdfDocument
  field: PdfField
  variable: PdfRowsVariable
  query: string
  units: DisplayPreferences
  format: PdfMeasureFormat
  write: WriteVariables
}) {
  const variables = rowsVariablesOf(field) as PdfRowsVariable[]
  const asField = rowsVariableAsField(variable)
  const patch = (next: Partial<Omit<PdfRowsVariable, 'id'>>) =>
    write(rowsVariablePatched(variables, variable.id, next))
  const hides = rowsVariableHides(document, rowsFieldContext(document, field), variable.name)
  const offTotal = rowsTotalOffNotices(document, field).get(variable.id)
  const totals = rowsKindTotals(variable.kind)
  return (
    <div data-rows-variable={variable.name}>
      <div className="mb-3" data-field-settings="">
        <FieldPanel {...typeDialogFieldPanel}>
          <PdfTextField
            label="Name"
            description="Unique within this field. Row values, what choices bring and formulas follow a new name."
            state={known(variable.name)}
            onCommit={(name) =>
              rowsVariableNameRefusal(field, name, variable.id) ?? patch({ name: name.trim() })
            }
          />
          <PdfSelectField
            label="Kind"
            state={known(variable.kind as RowsVariableKindName)}
            options={KINDS.map((kind) => ({
              value: kind,
              label: ROWS_VARIABLE_KIND_LABELS[kind],
            }))}
            onCommit={(kind) => write(rowsVariableWithKind(variables, variable.id, kind))}
          />
          {variable.kind === 'number' && (
            <PdfPickerField
              label="Unit"
              description="Length, Area, Volume and Count are measured: the value shows in the project's units and formulas read it as that quantity. Any other unit is shown after a plain number; type to make your own."
              state={known(fieldUnitValue(variable))}
              options={fieldUnitOptions(variable, format)}
              create={{
                noun: 'unit',
                onCreate: (name) =>
                  name.trim()
                    ? patch({ quantity: undefined, unit: name.trim() })
                    : 'Type a name for the new unit.',
              }}
              onCommit={(value) => patch(fieldUnitPatch(value))}
            />
          )}
          <FieldValueRow
            key={`${variable.id}-${variable.kind}`}
            field={asField}
            label="Default"
            description="The value where a row gives none and no choice brings one. Use the ƒ button for a formula: a name reads this field's variables first, then the object's."
            value={variable.default}
            units={units}
            format={format}
            formula={variableScope(document, field, variable.id)}
            onCommit={(value) => patch({ default: value ?? undefined })}
          />
          <PdfCheckboxField
            label="Read-only"
            description="Only the default gives its value: nothing typed in a row and nothing a choice brings. Turning it on takes what choices bring of it."
            state={known(!!variable.readOnly)}
            onCommit={(on) => write(rowsVariableWithReadOnly(variables, variable.id, on))}
          />
          <PdfCheckboxField
            label="Show in row"
            description="A cell in the row. Off, formulas can still read it."
            state={known(!!variable.showInRow)}
            onCommit={(on) => patch({ showInRow: on ? true : undefined })}
          />
          <PdfCheckboxField
            label="Total"
            description={
              totals
                ? `Adds up each row's value × ${ROWS_QTY_NAME}, and other formulas read it as [${rowsTotalName(field, variable.name)}].`
                : 'Only a number or a length adds up.'
            }
            disabled={!totals}
            state={known(!!variable.total)}
            onCommit={(on) => patch({ total: on ? true : undefined })}
          />
        </FieldPanel>
      </div>
      {hides && (
        <FieldNote className="mb-2" data-rows-variable-hides="">
          {hides}
        </FieldNote>
      )}
      {offTotal && (
        <Notice layout="box" className="mb-2">
          {offTotal}
        </Notice>
      )}
      {variable.kind === 'choice' && (
        <VariableChoicesTable
          document={document}
          field={field}
          variable={variable}
          query={query}
          units={units}
          format={format}
          write={write}
        />
      )}
    </div>
  )
}

/** A choice variable's choices, as the field's Choice table: swatch, name, Brings. */
function VariableChoicesTable({
  document,
  field,
  variable,
  query,
  units,
  format,
  write,
}: {
  document: PdfDocument
  field: PdfField
  variable: PdfRowsVariable
  query: string
  units: DisplayPreferences
  format: PdfMeasureFormat
  write: WriteVariables
}) {
  const variables = rowsVariablesOf(field) as PdfRowsVariable[]
  const choices = variable.choices ?? []
  const text = query.trim().toLowerCase()
  const rows = choices.filter((choice) => !text || choice.name.toLowerCase().includes(text))
  if (!choices.length)
    return (
      <p className="muted p-2 text-sm" data-testid="pdf-fields-no-choices">
        No choices in {variable.name} yet. Add one with New choice.
      </p>
    )
  if (!rows.length) return <p className="muted p-2 text-sm">No matching choices.</p>
  const columns: DataTableColumn[] = [
    { key: 'name', heading: 'Choice', width: 170 },
    { key: 'brings', heading: 'Brings', width: 300 },
  ]
  return (
    <DataTable
      label={`Choices of ${variable.name}`}
      columns={columns}
      last={{ heading: '', minWidth: 40 }}
      storageKey="auxx.pdf.fields.variable-choices.columns"
      data-testid="pdf-fields-choices"
    >
      <tbody>
        {rows.map((choice) => {
          const color = choice.color ?? NO_COLOR
          return (
            <DataTableRow key={choice.id} data-field-choice={choice.name}>
              <DataTableRowLabel>
                <div className={DATA_TABLE_LABEL_CLASS}>
                  <ColorPopover
                    label={`Color of ${choice.name}`}
                    value={color}
                    triggerTitle
                    triggerClassName="size-4 shrink-0 rounded-sm border p-0"
                    onPick={(next) =>
                      next &&
                      write(
                        rowsChoicePatched(variables, variable.id, choice.id, {
                          color: next.toLowerCase(),
                        }),
                      )
                    }
                  >
                    <span className="block size-full rounded-sm" style={{ background: color }} />
                  </ColorPopover>
                  <TextCell
                    label={`Name of ${choice.name}`}
                    value={choice.name}
                    onCommit={(next) =>
                      next.trim() === choice.name
                        ? null
                        : write(rowsChoiceRenamed(variables, variable.id, choice.id, next))
                    }
                  />
                </div>
              </DataTableRowLabel>
              <DataTableCell>
                <VariableBringsCell
                  document={document}
                  field={field}
                  variable={variable}
                  choice={choice}
                  units={units}
                  format={format}
                  onCommit={(brings) =>
                    write(
                      rowsChoicePatched(variables, variable.id, choice.id, {
                        brings: Object.keys(brings).length ? brings : undefined,
                      }),
                    )
                  }
                />
              </DataTableCell>
              <DataTableLastCell>
                <RowMenu label={`Choice actions ${choice.name}`} visible>
                  <RowMenuEntries
                    entries={moveMenuEntries({
                      index: choices.indexOf(choice),
                      count: choices.length,
                      reason: text ? 'Clear the search to move choices' : undefined,
                      onMove: (toIndex) =>
                        write(rowsChoiceMoved(variables, variable.id, choice.id, toIndex)),
                    })}
                  />
                  <RowMenuSeparator />
                  <RowMenuDelete
                    label="Delete"
                    onSelect={() =>
                      void write(rowsChoiceRemoved(variables, variable.id, choice.id))
                    }
                  />
                </RowMenu>
              </DataTableLastCell>
            </DataTableRow>
          )
        })}
      </tbody>
    </DataTable>
  )
}

/**
 * What a variable's choice brings (OP13, OP46): as the field's Brings, a popover with a row per other
 * variable of the field, Qty first, which takes values only.
 */
function VariableBringsCell({
  document,
  field,
  variable,
  choice,
  units,
  format,
  onCommit,
}: {
  document: PdfDocument
  field: PdfField
  variable: PdfRowsVariable
  choice: PdfFieldChoice
  units: DisplayPreferences
  format: PdfMeasureFormat
  onCommit: (brings: PdfFieldPlaceValues) => string | null
}) {
  const variables = rowsVariablesOf(field) as PdfRowsVariable[]
  const shown = rowsBringsText(variables, choice.brings, (target, value) =>
    rowsVariableValueText(target, value, format),
  )
  const qty: PdfField = { ...(REPEAT_FIELD as PdfField), name: ROWS_QTY_NAME, default: undefined }
  const row = (target: PdfField, readOnly: boolean): ReactNode => {
    const value = choice.brings?.[target.id]
    return (
      <FieldValueRow
        key={target.id}
        field={target}
        label={target.name}
        value={
          value === undefined
            ? undefined
            : isFieldFormula(value)
              ? value
              : { kind: 'constant', value }
        }
        units={units}
        format={format}
        formula={variableScope(document, field, target.id)}
        {...(readOnly ? { readOnlyReason: fieldReadOnlyMessage(target.name) } : {})}
        onCommit={(next) => {
          const brings = { ...choice.brings }
          if (next?.kind === 'constant') brings[target.id] = next.value
          else if (next?.kind === 'formula') brings[target.id] = next
          else delete brings[target.id]
          return onCommit(brings)
        }}
      />
    )
  }
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={`What ${choice.name} brings`}
          title={shown || undefined}
          className={DATA_TABLE_CELL_CLASS}
        >
          <span className={cn('truncate', !shown && 'text-muted-foreground')}>{shown || '—'}</span>
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-96 gap-2 p-2">
        <div className="px-1">
          <p className="text-sm font-medium">{choice.name} brings</p>
          <p className="text-xs text-muted-foreground">
            A row with {choice.name} takes these values, unless a value is typed in the row.
          </p>
        </div>
        <div className="max-h-72 overflow-y-auto" data-field-brings="">
          <FieldPanel orientation="horizontal" defaultLabelWidth={140} resizeId="field-brings">
            {row(qty, false)}
            {rowsBringTargets(variables, variable.id).map((target) =>
              row(rowsVariableAsField(target), !!target.readOnly),
            )}
          </FieldPanel>
        </div>
      </PopoverContent>
    </Popover>
  )
}
