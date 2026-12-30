/**
 * A Rows field's table as drawn (mockup
 * `docs/plans/estimator/mockups/takeoff-opening-rows-in-app.html`): the block between the Fields
 * section's groups, in the Inspector and the condition dialog, and the same table in the action
 * bar's popover. The model and what a change does are `rows-table.ts`; what a copy and a paste take
 * is `takeoff/field-rows-clipboard.ts`.
 *
 * - **Cells** are ordinary: a text box per number and length, a dropdown per choice, a checkbox per
 *   yes/no (OP24). A value the row does not hold itself reads muted; typing over one marks the cell
 *   with a dot, and clearing it goes back. A column with Total on reads value × Qty at rest and the
 *   row's own value while edited (OP23, OP43).
 * - **Keys** (OP30): ⌘C and ⌘V act on rows only with focus in the block and no text selected in a
 *   cell, so the handlers stop those keys there and the canvas keeps the markup's. ⌘V goes through the
 *   `paste` event, the one way to read the system clipboard unasked, as the app's own paste does.
 * - **Reorder and delete** follow `ReorderList`, a grip revealed on the row's hover or on focus, and a
 *   row's own × at its end.
 */
import { ChevronDown, X } from 'lucide-react'
import {
  createContext,
  type CSSProperties,
  type ReactNode,
  useContext,
  useSyncExternalStore,
} from 'react'
import { registerPerfProbe } from '../../integrations/pdf/perf-probes'
import { ActionBarField } from '../../shell/ui/action-bar-field'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '../../ui/components/dropdown-menu'
import { Popover, PopoverContent, PopoverTrigger } from '../../ui/components/popover'
import { toast } from '../../ui/components/sonner'
import { FIELD_KIND_ICONS } from '../../ui/field-kind-icons'
import { cn } from '../../ui/lib/utils'
import {
  RowsBlock,
  type RowsBlockColumn,
  RowsBlockMessage,
  type RowsBlockRow,
} from '../../ui/rows-block/rows-block'
import {
  RowsCell,
  RowsCheckboxCell,
  RowsOutputCell,
  RowsTextCell,
} from '../../ui/rows-block/rows-cells'
import { type RowsClipboard, useRowsClipboard } from '../../ui/rows-block/rows-clipboard'
import { ROWS_MENU_SEPARATOR } from '../../ui/rows-block/rows-menu'
import { newPdfId } from '../model/document'
import { type PdfFieldValue, REPEAT_FIELD_ID, type PdfRowsVariable } from '../model/field'
import { rowsVariablesOf } from '../model/rows-field'
import type { PdfFieldRowCell, PdfFieldRowRead } from '../takeoff/field-rows'
import {
  fieldRowsText,
  heldFieldRows,
  holdFieldRows,
  type RowsPasteSource,
  rowsCopiedText,
  rowsPastedText,
  rowsPasteQuestion,
  rowsPasteSource,
  subscribeHeldFieldRows,
} from '../takeoff/field-rows-clipboard'
import {
  markupRowsActions,
  type PdfRowsActions,
  type PdfRowsTable,
  rowsCellEditText,
  rowsCellParse,
  rowsCellText,
  rowsPasteAsks,
  rowsQtyParse,
} from './rows-table'
import type { PdfRunCommand } from './run-command'

/**
 * What the app gives a table beyond its Inspector: the command, and the document's Undo; and to
 * Copy and Paste fields, the project of the open PDF, which a document does not know.
 */
export interface PdfFieldRowsHost {
  run: PdfRunCommand
  undo(): void
  projectId(): string | null
}

/** The app's, around the Inspector and the bar; none: a bar's table does not open, a toast has no Undo. */
export const PdfFieldRowsHostContext = createContext<PdfFieldRowsHost | null>(null)

const useHeldRows = () => useSyncExternalStore(subscribeHeldFieldRows, heldFieldRows, heldFieldRows)

type PdfPasteSource = Extract<RowsPasteSource, { ok: true }>

/**
 * Copy and paste of one table (OP27 to OP31) on the Rows block's clipboard layer: a copy holds the rows
 * in the app and writes the field's text; a paste reads the newest copy, else the held rows.
 */
function usePdfRowsClipboard(table: PdfRowsTable, actions: PdfRowsActions): RowsClipboard {
  const held = useHeldRows()
  const sourceOf = (text: string | null, fallBackToHeld: boolean) =>
    rowsPasteSource({
      field: table.field,
      held: heldFieldRows(),
      text,
      length: table.length,
      newId: newPdfId,
      fallBackToHeld,
    })
  return useRowsClipboard<PdfPasteSource>({
    canCopy: !table.mixed && table.values.length > 0,
    copyDisabledReason: table.mixed ? 'The rows differ.' : 'No rows yet.',
    locked: table.locked,
    copyText: () =>
      fieldRowsText(
        table.field,
        table.rows.map(({ row, qty, cells }) => ({
          row,
          qty,
          cells: Object.fromEntries(
            Object.entries(cells).map(([id, cell]) => [
              id,
              { value: cell.value, ...(cell.formula !== undefined ? { formula: true } : {}) },
            ]),
          ),
        })),
        table.length,
      ),
    onCopied: (text) => {
      holdFieldRows({
        fieldId: table.field.id,
        fieldName: table.field.name,
        from: table.sourceName,
        rows: table.values,
        text,
      })
      toast.success(rowsCopiedText(table.field.name, table.values.length))
    },
    read: sourceOf,
    paste: (source, mode) => actions.paste(source.rows, mode),
    onPasted: (source, mode) => {
      const undo = actions.undoPaste
      toast.success(
        rowsPastedText(mode, source.rows.length, table.targets, source.notes),
        undo ? { action: { label: 'Undo', onClick: () => undo() } } : undefined,
      )
    },
    ask: rowsPasteAsks(table, 'button')
      ? rowsPasteQuestion({
          held,
          fieldName: table.field.name,
          targets: table.targets,
          holding: table.holding,
        })
      : null,
    heldCount: held && (table.mixed || !table.rows.length) ? held.rows.length : undefined,
  })
}

/** One variable's cell of a row, by its kind (OP24). */
function RowCellView({
  table,
  actions,
  read,
  rowLabel,
  variable,
  onError,
}: {
  table: PdfRowsTable
  actions: PdfRowsActions
  read: PdfFieldRowRead
  rowLabel: string
  variable: PdfRowsVariable
  onError: (message: string | null) => void
}) {
  const cell: PdfFieldRowCell | undefined = read.cells[variable.id]
  if (!cell) return <RowsCell />
  const { length, format } = table
  const label = `${variable.name}, ${rowLabel}`
  const muted = cell.muted || table.inherited
  const typed = cell.origin === 'typed'
  const locked = table.locked
  const data = { 'data-rows-cell': variable.id, 'data-rows-origin': cell.origin ?? 'none' }
  const write = (value: PdfFieldValue | null) => {
    const refusal = actions.edit(read.row.id, { [variable.id]: value })
    onError(refusal)
    return refusal
  }
  const rest = rowsCellText(cell, length, format)
  if (variable.readOnly)
    return <RowsOutputCell label={label} text={rest} error={cell.error} dataProps={data} />
  if (variable.kind === 'choice')
    return (
      <RowsCell data-rows-overtyped={cell.overtyped ? '' : undefined}>
        <DropdownMenu>
          <DropdownMenuTrigger asChild disabled={locked}>
            <button
              type="button"
              aria-label={label}
              {...data}
              className="flex h-full w-full min-w-0 items-center justify-between gap-0.5 text-left text-xs outline-none disabled:cursor-default"
            >
              <span className={cn('truncate', muted && 'text-muted-foreground')}>
                {rest || <span className="text-muted-foreground">–</span>}
              </span>
              <ChevronDown aria-hidden="true" className="size-3 shrink-0 text-muted-foreground" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            {(typed || !variable.default) && (
              <DropdownMenuItem onSelect={() => void write(null)}>–</DropdownMenuItem>
            )}
            {(variable.choices ?? []).map((choice) => (
              <DropdownMenuItem key={choice.id} onSelect={() => void write(choice.name)}>
                {choice.name}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </RowsCell>
    )
  if (variable.kind === 'boolean')
    return (
      <RowsCheckboxCell
        label={label}
        dataProps={data}
        disabled={locked}
        checked={cell.value === true}
        muted={muted}
        onCheckedChange={(on) => void write(on)}
      />
    )
  return (
    <RowsTextCell
      label={label}
      rest={rest}
      edit={rowsCellEditText(cell, length, format)}
      muted={muted}
      overtyped={cell.overtyped}
      error={cell.error}
      disabled={locked}
      dataProps={data}
      commit={(text) => {
        const parsed = rowsCellParse(variable, text, length, format)
        if (!parsed.ok) return parsed.error
        // Clearing what the row does not hold changes nothing, and makes no copy (OP33).
        if (parsed.value === null && !typed) return null
        return write(parsed.value)
      }}
    />
  )
}

/** The table's columns: Qty, then the shown variables (the block adds the row's ×). */
function columnsOf(variables: readonly PdfRowsVariable[]): RowsBlockColumn[] {
  return [
    { key: REPEAT_FIELD_ID, heading: 'Qty', width: { min: 44 } },
    ...variables.map((variable) => ({
      key: variable.id,
      heading: variable.name,
      title: variable.name,
      width: variable.kind === 'choice' ? { min: 64, fr: 1.1 } : { min: 58, fr: 1 },
    })),
  ]
}

/** One row's cells: Qty, then each shown variable's. */
function rowOf(
  table: PdfRowsTable,
  actions: PdfRowsActions,
  read: PdfFieldRowRead,
  at: number,
  variables: readonly PdfRowsVariable[],
  onError: (message: string | null) => void,
): RowsBlockRow {
  const rowLabel = `row ${at + 1}`
  const qtyTyped = read.qtyOrigin === 'typed'
  const qtyText = String(read.qty)
  const cells: Record<string, ReactNode> = {
    [REPEAT_FIELD_ID]: (
      <RowsTextCell
        label={`Qty, ${rowLabel}`}
        rest={qtyText}
        muted={!qtyTyped || table.inherited}
        disabled={table.locked}
        dataProps={{ 'data-rows-cell': 'qty', 'data-rows-origin': read.qtyOrigin ?? 'none' }}
        commit={(text) => {
          const parsed = rowsQtyParse(text)
          if (!parsed.ok) return parsed.error
          if (parsed.value === null && !qtyTyped) return null
          const refusal = actions.edit(read.row.id, { [REPEAT_FIELD_ID]: parsed.value })
          onError(refusal)
          return refusal
        }}
      />
    ),
  }
  for (const variable of variables)
    cells[variable.id] = (
      <RowCellView
        table={table}
        actions={actions}
        read={read}
        rowLabel={rowLabel}
        variable={variable}
        onError={onError}
      />
    )
  return { id: read.row.id, cells }
}

/**
 * A Rows field's table on the Rows block: framed in a Fields panel (OP32), bare in the bar's popover.
 * The footer (OP27, OP32): Add row and Paste N rows at the left; Copy, Paste and ⋯ at the right.
 */
function PdfRowsTableBlock({
  variant,
  table,
  actions,
  stateId,
  onEditField,
}: {
  variant: 'block' | 'bare'
  table: PdfRowsTable
  actions: PdfRowsActions
  stateId?: string | undefined
  onEditField?: (() => void) | undefined
}) {
  const clipboard = usePdfRowsClipboard(table, actions)
  const { setError } = clipboard
  const locked = table.locked
  const variables = rowsVariablesOf(table.field).filter((variable) => variable.showInRow)
  return (
    <RowsBlock
      variant={variant}
      title={table.field.name}
      blockId={table.field.id}
      icon={FIELD_KIND_ICONS.rows}
      secondary={table.from}
      summary={table.summary}
      stateId={stateId}
      columns={columnsOf(variables)}
      rows={
        table.mixed
          ? []
          : table.rows.map((read, at) => rowOf(table, actions, read, at, variables, setError))
      }
      disabled={locked}
      onMove={(id, toIndex) => setError(actions.move(id, toIndex))}
      onRemove={(id) => setError(actions.remove(id))}
      totals={table.totals.map((total) => ({
        key: total.variableId,
        label: total.name,
        value: total.text,
        ariaLabel: `${table.field.name} ${total.name}`,
        title: total.error ?? total.text,
        error: !!total.error,
      }))}
      warning={table.warning}
      replacement={
        table.mixed ? (
          <RowsBlockMessage data-rows-mixed="">
            {table.ids.length} objects hold different rows. Editing is off until they match; pasting
            replaces or adds on all of them.
          </RowsBlockMessage>
        ) : null
      }
      error={clipboard.error}
      onAdd={table.mixed ? undefined : () => setError(actions.add())}
      footerStart={clipboard.pasteHeldButton}
      footerEnd={clipboard.footerButtons}
      menu={[
        ...clipboard.menuEntries,
        ROWS_MENU_SEPARATOR,
        {
          id: 'clear',
          label: 'Clear rows',
          icon: <X aria-hidden="true" />,
          disabled: locked || (!table.mixed && !table.rows.length),
          onSelect: () => setError(actions.clear()),
        },
        table.resetLabel !== null &&
          table.resetLabel !== '' && {
            id: 'reset',
            label: table.resetLabel,
            disabled: locked,
            onSelect: () => setError(actions.reset()),
          },
        onEditField && {
          id: 'edit-field',
          label: `Edit ${table.field.name}…`,
          onSelect: onEditField,
        },
      ]}
      {...clipboard.rootProps}
    />
  )
}

/**
 * The block in a Fields panel (OP32): between the groups, white, a stronger line above and below; the
 * field's line with its summary at the right, then its table at the panel's full width.
 */
export function PdfRowsFieldBlock({
  table,
  actions,
  stateId,
  onEditField,
}: {
  table: PdfRowsTable
  actions: PdfRowsActions
  /** The id its open state is remembered under, beside the panel's groups. */
  stateId: string
  onEditField?: (() => void) | undefined
}) {
  return (
    <PdfRowsTableBlock
      variant="block"
      table={table}
      actions={actions}
      stateId={stateId}
      onEditField={onEditField}
    />
  )
}

/** The block over objects: their commands, and the document's Undo on a paste's toast. */
/** How many times a Rows block rendered (`__auxxPerfStats`), as the Field rows' count. */
let rowsBlockRenders = 0
registerPerfProbe('pdfRowsBlockRenders', () => rowsBlockRenders)

export function PdfMarkupRowsBlock({
  table,
  run,
  onEditFields,
}: {
  table: PdfRowsTable
  run: PdfRunCommand
  onEditFields?: ((fieldId: string) => void) | undefined
}) {
  rowsBlockRenders++
  const host = useContext(PdfFieldRowsHostContext)
  return (
    <PdfRowsFieldBlock
      table={table}
      actions={markupRowsActions(table.ids, table.field.id, run, host?.undo)}
      stateId={`fields/rows/${table.field.id}`}
      {...(onEditFields ? { onEditField: () => onEditFields(table.field.id) } : {})}
    />
  )
}

/** The popover's table, whose keys are as the block's: the action bar's and the workbook's cell's. */
export function RowsPopoverTable({
  table,
  actions,
  onEditField,
}: {
  table: PdfRowsTable
  actions: PdfRowsActions
  onEditField?: (() => void) | undefined
}) {
  return (
    <PdfRowsTableBlock variant="bare" table={table} actions={actions} onEditField={onEditField} />
  )
}

/** The action bar's field: `Opening sizes 6 · 98.14 ft²`, opening the same table in a popover. */
export function PdfRowsBarField({
  table,
  disabled,
  onEditField,
}: {
  table: PdfRowsTable
  disabled?: boolean | undefined
  onEditField?: (() => void) | undefined
}) {
  const host = useContext(PdfFieldRowsHostContext)
  const name = table.field.name
  return (
    <ActionBarField
      width="select"
      style={{ '--action-bar-field-width': '216px' } as CSSProperties}
      data-pdf-rows-bar-field={table.field.id}
    >
      <Popover>
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-label={`${name} ${table.summary}`}
            title={`${name} ${table.summary}`}
            disabled={disabled || !host}
            className="flex h-full w-full min-w-0 cursor-pointer items-center gap-1 px-1.5 text-left text-xs outline-hidden focus-visible:ring-1 focus-visible:ring-info focus-visible:ring-inset disabled:cursor-default disabled:opacity-60 [&_svg]:size-3 [&_svg]:shrink-0"
          >
            {FIELD_KIND_ICONS.rows}
            <span className="truncate">{name}</span>
            <span
              data-rows-summary=""
              className="truncate font-medium whitespace-nowrap tabular-nums"
            >
              {table.summary}
            </span>
            <ChevronDown aria-hidden="true" className="ms-auto text-muted-foreground" />
          </button>
        </PopoverTrigger>
        {host && (
          <PopoverContent
            align="start"
            className="w-[440px] max-w-[90vw] overflow-hidden p-0"
            data-pdf-rows-popover={table.field.id}
            onOpenAutoFocus={(event) => event.preventDefault()}
          >
            <RowsPopoverTable
              table={table}
              actions={markupRowsActions(table.ids, table.field.id, host.run, host.undo)}
              {...(onEditField ? { onEditField } : {})}
            />
          </PopoverContent>
        )}
      </Popover>
    </ActionBarField>
  )
}
