/**
 * Custom columns of the Markups List (P4-g): the column setup dialog, opened from the list's
 * Columns menu ("Custom columns…"). A list of the document's custom columns in Bluebeam's order
 * (dragged by a row's grip or moved from its ⋯ menu, deleted, opened) and a page per column with
 * its name, kind, choices, formula, a rule's bands (`rule-bands-editor.tsx`) and decimals. Built as
 * the measurement types dialog was (before the Types dialog): `DialogNav` crumbs over
 * `DialogNavPages`, `TreeRow` entries and the PDF Inspector's field rows.
 *
 * Every field writes at once as one undoable edit (`editCustomColumnMutation`); a refusal shows
 * under the field. A formula is edited in the shared formula field: names as badges, the `[` picker
 * of quantities, columns and zone properties, live problems and the value for the first selected
 * markup. A new column starts as a text column named "Column <n>" and is shown in the list at once.
 *
 * In the list a column's checkbox takes the place of its icon on hover, as in the design library;
 * with a column checked a click on a row checks it instead of opening it, and a bar over the foot
 * of the list deletes the checked columns in one edit.
 */
import { ChevronRight, Columns3, Plus, Trash2 } from 'lucide-react'
import { type ReactNode, useMemo, useState } from 'react'
import { Button } from '../../ui/components/button'
import { Dialog, DialogContent } from '../../ui/components/dialog'
import { DialogNav, DialogNavPage, DialogNavPages } from '../../ui/components/dialog-nav'
import { DragCard } from '../../ui/components/drag-ghost'
import { ReorderList } from '../../ui/components/reorder-list'
import { RowSelectionBar } from '../../ui/components/row-selection-bar'
import { ScrollArea } from '../../ui/components/scroll-area'
import { Textarea } from '../../ui/components/textarea'
import { TooltipProvider } from '../../ui/components/tooltip'
import { TreeRow, TreeRowGrip } from '../../ui/components/tree-row'
import { FieldPanel, FieldPanelRow } from '../../ui/field-panel'
import { typeDialogFieldPanel } from '../../ui/field-panel-presets'
import { cn } from '../../ui/lib/utils'
import { moveMenuEntries, RowMenu, RowMenuItem, RowMenuSeparator } from '../../ui/row-menu'
import { DECIMAL_PLACES_MAX } from '../../units/length'
import { PdfSelectField, PdfTextField } from '../inspector/fields'
import { PdfFormulaField } from '../inspector/formula-field-row'
import type { PdfFieldState } from '../inspector/markup-fields'
import type { PdfRunCommand } from '../inspector/run-command'
import { newPdfId, type PdfDocument } from '../model/document'
import type { SheetQuery, SheetStoreCascades } from '../store/types'
import {
  PDF_CUSTOM_COLUMN_KINDS,
  type PdfCustomColumn,
  type PdfCustomColumnKind,
} from '../model/markups-list'
import { EMPTY_ROW_SELECTION } from '../panel/panel-model'
import { useRowSelection } from '../panel/row-selection'
import { cascadeRefusal } from '../store/file-store'
import {
  addCustomColumnMutation,
  customColumnValues,
  moveCustomColumnMutation,
  type PdfCustomColumnDraft,
} from './commands'
import { CUSTOM_COLUMN_KIND_NAMES, CUSTOM_FORMULA_SYNTAX, formulaFieldsOf } from './custom-columns'
import { customFormulaCheck, customFormulaTokens } from './custom-formula-tokens'
import { markupCustomCellPreview } from './entries'
import { ruleBetweenNames, startingRuleBand } from './rule-bands'
import { RuleBandsEditor } from './rule-bands-editor'

export interface CustomColumnsDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The open document: its custom columns and the markup a formula previews. */
  document: PdfDocument
  /** Every listed markup (a choice column's starting choices; `PS-1` step 2). */
  query: SheetQuery
  /** One atomic command on the open document; answers its refusal or null. */
  onCommand: PdfRunCommand
  /** The document's store's cascades (a column's edit or delete reaches every page). */
  cascades: SheetStoreCascades
  /** The markup a formula column previews its value for (the first selected), or none. */
  previewMarkupId?: string | null
}

export function CustomColumnsDialog(props: CustomColumnsDialogProps) {
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent position="tc" innerClassName="p-0" size="content">
        {props.open && <ColumnPages {...props} />}
      </DialogContent>
    </Dialog>
  )
}

/** The first formula a column gets when it becomes a formula column. */
const STARTING_FORMULA = '[Length]'
/** The first choice of a new choice column with no values to start from. */
const STARTING_CHOICE = 'Choice 1'

function ColumnPages(props: CustomColumnsDialogProps) {
  const { document } = props
  const [editing, setEditing] = useState<string | null>(null)
  const column = editing
    ? document.records.markupsList.customColumns.find((item) => item.id === editing)
    : undefined
  // A column deleted elsewhere (Undo) falls back to the list.
  const current = column ? 'edit' : 'list'
  const toList = () => setEditing(null)
  return (
    <TooltipProvider>
      {column ? (
        <DialogNav
          title="Edit custom column"
          description="A column of the Markups List with a value per markup."
          heading="Custom columns"
          crumbs={[{ label: 'All columns', onClick: toList }, { label: column.name }]}
          onBack={toList}
        />
      ) : (
        <DialogNav
          title="Custom columns"
          description="Columns of the Markups List with a value per markup, kept with the PDF and written to Bluebeam's column keys on Export."
          heading="Custom columns"
          crumbs={[{ label: 'All columns' }]}
        />
      )}
      <DialogNavPages value={current} footerGutter={false}>
        <DialogNavPage value="list" size="lg">
          <ColumnList {...props} onEdit={setEditing} />
        </DialogNavPage>
        <DialogNavPage value="edit" size="lg">
          {column && <ColumnFields key={column.id} {...props} column={column} onDone={toList} />}
        </DialogNavPage>
      </DialogNavPages>
    </TooltipProvider>
  )
}

function DialogScroll({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <ScrollArea
      className="min-h-0 shrink"
      viewportClassName="max-h-[min(60dvh,calc(100dvh-var(--keyboard-inset,0px)-220px))]"
      noFade
    >
      <div className={cn('flex flex-col gap-px px-4 py-3', className)}>{children}</div>
    </ScrollArea>
  )
}

function ErrorLine({ error }: { error: string | null }) {
  return error ? (
    <p role="alert" className="error px-4 pb-3">
      {error}
    </p>
  ) : null
}

/** "Column <n>" with the first `n` no column is named yet. */
function newColumnName(columns: readonly PdfCustomColumn[]): string {
  const names = new Set(columns.map((column) => column.name.trim().toLowerCase()))
  let n = columns.length + 1
  while (names.has(`column ${n}`)) n++
  return `Column ${n}`
}

function columnSummary(column: PdfCustomColumn): string {
  if (column.kind === 'formula') return `Formula ${column.expression ?? ''}`
  if (column.kind === 'choice') return `Choice of ${column.choices?.length ?? 0}`
  if (column.kind === 'rule') return `Rule of ${column.bands?.length ?? 0} bands`
  return CUSTOM_COLUMN_KIND_NAMES[column.kind]
}

function ColumnList({
  document,
  onCommand,
  cascades,
  onOpenChange,
  onEdit,
}: CustomColumnsDialogProps & { onEdit: (id: string) => void }) {
  const columns = document.records.markupsList.customColumns
  const [error, setError] = useState<string | null>(null)
  const act = (refusal: string | null) => {
    setError(refusal)
    return refusal
  }
  const selection = useRowSelection(columns.map((column) => column.id))
  const checkedIds = selection.selection.ids
  const selecting = checkedIds.length > 0
  const add = () => {
    const id = newPdfId()
    const refusal = act(
      onCommand(
        addCustomColumnMutation(
          { name: newColumnName(columns), kind: 'text' },
          { newId: () => id },
        ),
      ),
    )
    if (!refusal) onEdit(id)
  }
  return (
    <>
      <div className="relative flex min-h-0 shrink flex-col">
        {/* The foot is kept free for the selection bar, so the last row scrolls clear of it. */}
        <DialogScroll className={cn(selecting && 'pb-16')}>
          {columns.length ? (
            <ReorderList
              ids={columns.map((column) => column.id)}
              onMove={([id], toIndex) => act(onCommand(moveCustomColumnMutation(id, toIndex)))}
              renderGhost={(id) => (
                <DragCard
                  key={id}
                  icon={<Columns3 />}
                  name={columns.find((column) => column.id === id)?.name ?? ''}
                />
              )}
              className="flex flex-col gap-px"
            >
              {columns.map((column, index) => (
                // The grip leads the row, outside its icon's place (the check box's on hover).
                <div
                  key={column.id}
                  data-list-drag-row={column.id}
                  className="group/tree-row flex items-center"
                >
                  <TreeRowGrip label={`Reorder ${column.name}`} />
                  <TreeRow
                    className="custom-columns-entry min-w-0 flex-1"
                    icon={<Columns3 aria-hidden="true" />}
                    title={column.name}
                    secondary={columnSummary(column)}
                    onRowClick={() => onEdit(column.id)}
                    selectable
                    selecting={selecting}
                    selected={selection.ids.has(column.id)}
                    active={false}
                    onSelectChange={(on, modifiers) => selection.check(column.id, on, modifiers)}
                    toggleSelectionOnRowClick={selecting}
                    actions={
                      <>
                        <RowMenu
                          label={`Column actions ${column.name}`}
                          entries={moveMenuEntries({
                            index,
                            count: columns.length,
                            onMove: (toIndex) =>
                              act(onCommand(moveCustomColumnMutation(column.id, toIndex))),
                          })}
                        >
                          <RowMenuSeparator />
                          <RowMenuItem
                            variant="destructive"
                            onSelect={() =>
                              act(cascadeRefusal(cascades.deleteCustomColumns([column.id])))
                            }
                          >
                            <Trash2 />
                            Delete column
                          </RowMenuItem>
                        </RowMenu>
                        <Button
                          size="icon-sm"
                          variant="ghost"
                          aria-label={`Edit ${column.name}`}
                          onClick={() => onEdit(column.id)}
                        >
                          <ChevronRight />
                        </Button>
                      </>
                    }
                  />
                </div>
              ))}
            </ReorderList>
          ) : (
            <p className="muted px-1 py-2 text-sm">
              No custom columns yet. A column holds a text, a number, one of a list of choices, or a
              formula over the markup's quantities.
            </p>
          )}
        </DialogScroll>
        {selecting && (
          <RowSelectionBar
            label="Selected columns"
            count={checkedIds.length}
            onClear={() => selection.set(EMPTY_ROW_SELECTION)}
          >
            <Button
              variant="destructive-ghost"
              onClick={() => act(cascadeRefusal(cascades.deleteCustomColumns(checkedIds)))}
            >
              <Trash2 /> Delete
            </Button>
          </RowSelectionBar>
        )}
      </div>
      <ErrorLine error={error} />
      <div className="flex shrink-0 justify-between border-t px-4 py-3">
        <Button size="sm" onClick={add}>
          <Plus />
          Add column
        </Button>
        <Button variant="ghost" size="sm" onClick={() => onOpenChange(false)}>
          Done
        </Button>
      </div>
    </>
  )
}

const known = <V,>(value: V): PdfFieldState<V> => ({ value, mixed: false })

/** The Decimals select's entries: "As typed" (none saved) and 0 to `DECIMAL_PLACES_MAX`. */
const AS_TYPED = 'as-typed'
const DECIMAL_OPTIONS = [
  { value: AS_TYPED, label: 'As typed' },
  ...Array.from({ length: DECIMAL_PLACES_MAX + 1 }, (_, n) => ({
    value: String(n),
    label: String(n),
  })),
]

/** A number column's Zones select: how a typed value divides over a markup's parts. */
const SPLIT_OPTIONS = [
  { value: 'share', label: 'Divide over zones' },
  { value: 'whole', label: 'Same in every zone' },
]

function ColumnFields({
  document,
  query,
  cascades,
  previewMarkupId,
  column,
  onDone,
}: CustomColumnsDialogProps & { column: PdfCustomColumn; onDone: () => void }) {
  const columns = document.records.markupsList.customColumns
  const fields = formulaFieldsOf(document.records)
  const tokens = useMemo(
    () => customFormulaTokens(column, columns, fields),
    [column, columns, fields],
  )
  const check = useMemo(
    () => customFormulaCheck(column, columns, fields),
    [column, columns, fields],
  )
  const previewMarkup = previewMarkupId
    ? document.records.markups.find((markup) => markup.id === previewMarkupId)
    : undefined
  /** The value for the first selected markup, once the formula has no problem. */
  const preview = (expression: string): ReactNode => {
    if (!expression.trim() || check(expression).length) return null
    if (!previewMarkup) return <span className="muted">Select a markup to see its value here.</span>
    const cell = markupCustomCellPreview(document, previewMarkup.id, { ...column, expression })
    if (!cell) return null
    return (
      <span className="muted">
        {cell.text ? (
          <>
            = <span className="font-medium tabular-nums text-foreground">{cell.text}</span>
          </>
        ) : (
          'Blank'
        )}{' '}
        for {previewMarkup.subject}
      </span>
    )
  }
  const write = (patch: Partial<PdfCustomColumnDraft>) =>
    cascadeRefusal(cascades.editCustomColumn(column.id, patch))
  const changeKind = (kind: PdfCustomColumnKind) => {
    const patch: Partial<PdfCustomColumnDraft> = { kind }
    if (kind === 'choice' && !column.choices?.length) {
      const values = customColumnValues(query, column.id)
      patch.choices = values.length ? values : [STARTING_CHOICE]
    }
    if (kind === 'formula' && !column.expression) patch.expression = STARTING_FORMULA
    if (kind === 'rule' && !column.bands?.length)
      patch.bands = [
        startingRuleBand(
          ruleBetweenNames(
            column,
            document.records.markupsList.customColumns,
            formulaFieldsOf(document.records),
          ),
        ),
      ]
    return write(patch)
  }
  return (
    <>
      <DialogScroll>
        <FieldPanel {...typeDialogFieldPanel}>
          <PdfTextField
            label="Name"
            state={known(column.name)}
            onCommit={(name) => write({ name })}
          />
          <PdfSelectField
            label="Kind"
            description={
              column.kind === 'formula' || column.kind === 'rule'
                ? 'Computed for each markup and zone part; saved values are dropped when a column becomes a formula or a rule.'
                : 'Values that the new kind cannot hold are dropped.'
            }
            state={known(column.kind)}
            options={PDF_CUSTOM_COLUMN_KINDS.map((kind) => ({
              value: kind,
              label: CUSTOM_COLUMN_KIND_NAMES[kind],
            }))}
            onCommit={changeKind}
          />
          {column.kind === 'choice' && (
            <ChoicesField
              choices={column.choices ?? []}
              onCommit={(choices) => write({ choices })}
            />
          )}
          {column.kind === 'formula' && (
            <PdfFormulaField
              label="Formula"
              description="Names in brackets, such as [Length] * 2; type [ for the quantities, columns, zone properties and functions. Only plain arithmetic exports to Bluebeam as a formula; other formulas export their values."
              state={known(column.expression ?? '')}
              syntax={CUSTOM_FORMULA_SYNTAX}
              tokens={tokens}
              functions="core"
              check={check}
              preview={preview}
              onCommit={(expression) => write({ expression })}
            />
          )}
          {column.kind === 'number' && (
            <PdfSelectField
              label="Zones"
              description="For a markup split over zones: divide the value by each part's share (a total), or keep it in every part (a rate)."
              state={known(column.split ?? 'share')}
              options={SPLIT_OPTIONS}
              onCommit={(split) => write({ split: split === 'whole' ? 'whole' : undefined })}
            />
          )}
          {(column.kind === 'number' || column.kind === 'formula') && (
            <PdfSelectField
              label="Decimals"
              state={known(column.decimals === undefined ? AS_TYPED : String(column.decimals))}
              options={DECIMAL_OPTIONS}
              onCommit={(value) =>
                write({ decimals: value === AS_TYPED ? undefined : Number(value) })
              }
            />
          )}
        </FieldPanel>
        {column.kind === 'rule' && (
          <div className="pt-3">
            <RuleBandsEditor
              column={column}
              columns={columns}
              fields={fields}
              write={(patch) => write(patch)}
            />
          </div>
        )}
      </DialogScroll>
      <div className="flex shrink-0 justify-end border-t px-4 py-3">
        <Button variant="ghost" size="sm" onClick={onDone}>
          Done
        </Button>
      </div>
    </>
  )
}

/**
 * The choices, one per line; blur writes them (blank lines and repeats dropped). Also the zone
 * property editor's.
 */
export function ChoicesField({
  choices,
  onCommit,
}: {
  choices: readonly string[]
  onCommit: (choices: string[]) => string | null
}) {
  const shown = choices.join('\n')
  const [draft, setDraft] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const commit = () => {
    if (draft === null || draft === shown) return setDraft(null)
    const message = onCommit(draft.split('\n'))
    setError(message)
    if (!message) setDraft(null)
  }
  return (
    <FieldPanelRow
      title="Choices"
      description="One per line. Values no longer offered are dropped."
      error={error}
    >
      <Textarea
        aria-label="Choices"
        aria-invalid={!!error}
        value={draft ?? shown}
        onChange={(event) => {
          setDraft(event.target.value)
          setError(null)
        }}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault()
            event.stopPropagation()
            setDraft(null)
            setError(null)
          }
        }}
      />
    </FieldPanelRow>
  )
}
