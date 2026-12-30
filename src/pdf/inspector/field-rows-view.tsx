/**
 * The rows of takeoff fields as drawn (mockup `docs/plans/estimator/mockups/takeoff-fields.html`):
 * one component the Inspector's Fields section (`field-section.tsx`) and the Fields card on the
 * canvas (`../edit/fields-card.tsx`) both use, over the model of `field-rows.ts`.
 *
 * - **Choice fields** open a picker for that field alone: `PdfPickerField` for one value (with
 *   Create and Edit fields…), `PdfValueListPicker` for several (F11: copies or tags).
 * - **Numbers, lengths and yes/no**, formula defaults included (F4): lengths in `LengthInput`, numbers
 *   by what they read as in `PdfFieldNumberRow` (formatted at rest, a click edits), yes/no in
 *   `PdfCheckboxField`.
 * - **Measures** last, under "From the drawing": read-only, the compass mark, no Reset (F3).
 * - **Read-only rows** (F23) are not editable and carry the lock.
 *
 * Every row has one source mark in the slot before its name (F26, F32, F37; no line of text under
 * the row), then the small icon of its field's kind (F41). The mark opens the value's chain (F27)
 * with Reset (one level down: null through `setFieldValueMutation`) and the links to where a level
 * is set; a Mixed selection reads a count of its sources (F29). The mark's tooltip takes over from
 * the origin's description; only an error or what the drawing reads, which the chain does not say,
 * stays on the row. While Mixed across the parts of one object, the field itself reads the parts'
 * values (mockup: "6.00 m / 3.00 m") in place of "Mixed". Mixed across a selection, a row's list
 * opens with the values on it and their counts, to make them agree: in a choice row's picker, and
 * in a number or length row's small menu beside the input. Each write is one undo step.
 *
 * With `grouped` (the Inspector's section only, F39) a long list stands in `field-row-groups.ts`'s
 * groups; otherwise, and on the card, it stays flat. Both leave out what `listedFieldRows` does
 * (CTF16, CTF23). A Rows field stands in a block of its own between them (`rows-table-view.tsx`),
 * after the groups a person types in.
 */
import { RotateCcw } from 'lucide-react'
import { registerPerfProbe } from '../../integrations/pdf/perf-probes'
import { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react'
import { Button } from '../../ui/components/button'
import { FIELD_KIND_ICONS } from './field-kind-icons'
import { FieldNote, FieldPanelRow } from '../../ui/field-panel'
import { FieldPanelGroup } from '../../ui/field-panel-group'
import { FieldSourceMark } from '../../ui/field-source-mark'
import { FillPatternOverlay } from '../../ui/fill-pattern-preview'
import { LengthInput } from '../../ui/length-input'
import { withStableProps } from '../../ui/lib/stable-props'
import type { MeasurementContext } from '../../ui/measurement-field'
import type { DisplayPreferences } from '../../units/display'
import { PdfValueListPicker } from '../app/value-list-picker'
import { REPEAT_FIELD_ID } from '../model/field'
import { fieldRowGroups, listedFieldRows, viewingRowGroup } from './field-row-groups'
import { keepUnchangedRows, sameContent } from './field-rows-reuse'
import {
  choiceRowValue,
  fieldRowCreateChoiceMutation,
  fieldRowMark,
  fieldRowMarkLabel,
  fieldRowMixedValues,
  fieldRowResetMutation,
  fieldRowsResetSegmentsMutation,
  type PdfFieldChainActions,
  type PdfFieldRow,
  type PdfFieldRows,
  fieldRowWriteMutation,
  fieldValueKey,
  MIXED_VALUES_HEADING,
} from './field-rows'
import { PdfFieldMixedValuesMenu } from './field-mixed-values-menu'
import { PdfFieldNumberRow } from './field-number-row'
import { PdfMarkupRowsBlock } from './rows-table-view'
import {
  PdfCheckboxField,
  type PdfFieldOption,
  PdfPickerField,
  type PdfRowOverride,
  PdfTextField,
} from './fields'
import {
  COUNTS_AS_FIELD_ID,
  fieldAllowsNegative,
  isPlacementField,
} from '../../project-records/fixed-fields'
import { setVolumeNoteMutation } from '../commands/fields'
import { saveToConditionMutation } from '../commands/save-to-condition'
import { isVolumeFieldName } from '../measure/quantities'
import { clearVaryingMutation, setVaryingValueMutation } from '../commands/varying-fields'
import { IconButton } from '../../ui/components/icon-button'
import { cn } from '../../ui/lib/utils'
import { MoveUpRight, TrendingDown } from 'lucide-react'
import type { PdfRunCommand } from './run-command'

/** A choice's swatch without a color of its own. */
const NO_COLOR = '#888888'

/**
 * Where the chain's links go (Edit condition, the zone), given by the app around the Inspector, the
 * Fields card and the bar. None: those links are not offered.
 */
export const PdfFieldSourceActionsContext = createContext<Pick<
  PdfFieldChainActions,
  'editCondition' | 'openZone'
> | null>(null)

/**
 * Opens Edit sketch for a field's slope arrow on an area, given by the app around the Inspector,
 * the Fields card, the bar and the sheet: on the Slope arrow tool, or with `open`, on the drawn
 * arrow's fields (VF41). None: not offered.
 */
export const PdfDrawSlopeArrowContext = createContext<
  ((markupId: string, fieldId: string, open?: boolean) => void) | null
>(null)

/** The slope arrow a session's Finish left: its field, and its object. */
export interface PdfDrawnSlopeArrow {
  markupId: string
  fieldId: string
}

/** The last one, so the sheet shows that field and its fields at once, whichever it showed before. */
export const PdfDrawnSlopeArrowContext = createContext<PdfDrawnSlopeArrow | null>(null)

/** What the row's tooltip still says: only what the chain does not (F26). */
function useRowHint(row: PdfFieldRow): { description?: string } {
  const own = row.error || row.field.drawingReads ? row.description : undefined
  return own ? { description: own } : {}
}

/** What the field reads while Mixed: the parts' values of one object, else "Mixed". */
const mixedTextOf = (row: PdfFieldRow): { mixedText?: string } =>
  row.mixedBy === 'parts' && row.text ? { mixedText: row.text } : {}

/**
 * What a row reads of its rows. It stays the same object while its content does, so a row renders
 * only for a change of its own; `chain`, asked when a mark opens, reads the latest rows.
 */
type FieldRowsShared = Pick<
  PdfFieldRows,
  'target' | 'holes' | 'locked' | 'format' | 'volumeNote' | 'chain'
>

/** The source mark of a row (`FieldPanelRow`'s `override`), opening its chain with Reset and links. */
function useSourceMark(
  rows: FieldRowsShared,
  row: PdfFieldRow,
  run: PdfRunCommand | null,
  onEditFields?: (fieldId: string) => void,
): NonNullable<PdfRowOverride> {
  const links = useContext(PdfFieldSourceActionsContext)
  const reset = () => {
    if (run) void run(fieldRowResetMutation(rows, row.field.id))
  }
  const mark = fieldRowMark(row.source)
  const measure = row.group === 'measure'
  return {
    active: row.own === 'all',
    some: row.own === 'some',
    label: row.field.name,
    from: row.resetTo,
    disabled: rows.locked,
    // A plain default is what a level below gives. A source of its own (a zone, a formula, a lock)
    // says where the value is from, so it reads dark.
    muted: mark.mark === null && mark.count === undefined,
    onReset: reset,
    control: (
      <FieldSourceMark
        {...mark}
        label={fieldRowMarkLabel(row)}
        revealWhenNone
        // A measure has one source (F3), so no chain to open.
        {...(measure
          ? {}
          : {
              chain: () =>
                rows.chain(row, {
                  ...links,
                  ...(run
                    ? {
                        reset,
                        saveToCondition: () =>
                          void run(saveToConditionMutation(rows.target, [row.field.id])),
                      }
                    : {}),
                  ...(onEditFields ? { editField: onEditFields } : {}),
                }),
            })}
      />
    ),
  }
}

/**
 * VF32, VF37, VF38: a row that may vary offers the slope arrow, a few clicks from a fill (VF28), in the
 * Inspector and the bar, whether or not it varies yet; drawing one puts the field on Varies.
 */
export function SlopeArrowIconButton({
  name,
  fieldId,
  markupId,
  locked,
}: {
  name: string
  fieldId: string
  markupId: string
  locked: boolean
}) {
  const draw = useContext(PdfDrawSlopeArrowContext)
  if (!draw) return null
  return (
    <IconButton
      size="icon-xs"
      className="size-5 rounded-[5px] text-muted-foreground hover:text-foreground [&_svg]:size-3.5"
      label={`Draw a slope arrow for ${name}`}
      data-field-slope-arrow={fieldId}
      tooltip={`Slope arrow: draw a line across the object; ${name} is one plane along it.`}
      {...(locked ? { disabledReason: 'This object is locked.' } : {})}
      onClick={() => draw(markupId, fieldId)}
    >
      <MoveUpRight aria-hidden="true" />
    </IconButton>
  )
}

function SlopeArrowButton({ row, rows }: { row: PdfFieldRow; rows: FieldRowsShared }) {
  const varies = row.varies
  return varies ? (
    <SlopeArrowIconButton
      name={row.field.name}
      fieldId={row.field.id}
      markupId={varies.markupId}
      locked={rows.locked}
    />
  ) : null
}

/** VF1, VF37: a row's Constant or Varies, in the Inspector and the bar: pressed, it varies. */
export function VariesIconButton({
  name,
  on,
  locked,
  onToggle,
}: {
  name: string
  on: boolean
  locked: boolean
  onToggle(): void
}) {
  return (
    <IconButton
      size="icon-xs"
      className={cn(
        'size-5 rounded-[5px] [&_svg]:size-3.5',
        on ? 'text-info hover:text-info' : 'text-muted-foreground hover:text-foreground',
      )}
      label={`${name} varies`}
      aria-pressed={on}
      data-field-varies={on ? 'varies' : 'constant'}
      tooltip={
        on
          ? `Varies across the object: set it on the sheet, on the edges and points. Click for Constant.`
          : `Constant. Click to vary ${name} across the object.`
      }
      {...(locked ? { disabledReason: 'This object is locked.' } : {})}
      onClick={onToggle}
    >
      <TrendingDown aria-hidden="true" />
    </IconButton>
  )
}

/** VF1: the row's Constant or Varies: pressed, it varies across the object. */
function VariesToggle({
  row,
  rows,
  run,
}: {
  row: PdfFieldRow
  rows: FieldRowsShared
  run: PdfRunCommand | null
}) {
  const varies = row.varies
  if (!varies) return null
  const { markupId } = varies
  const fieldId = row.field.id
  return (
    <VariesIconButton
      name={row.field.name}
      on={varies.on}
      locked={rows.locked || !run}
      onToggle={() =>
        run?.(
          varies.on
            ? clearVaryingMutation({ markupId, fieldId })
            : setVaryingValueMutation({ markupId, fieldId, points: [] }, null),
        )
      }
    />
  )
}

/** A choice's swatch, with its hatch over it. */
function ChoiceSwatch({
  color,
  fillPattern,
}: Pick<PdfFieldRow['choices'][number], 'color' | 'fillPattern'>) {
  return (
    <span
      aria-hidden="true"
      className="relative inline-block size-3 shrink-0 overflow-hidden rounded-sm border"
      style={{ background: color ?? NO_COLOR }}
    >
      {fillPattern && (
        <FillPatternOverlay pattern={fillPattern.pattern} color={fillPattern.color} />
      )}
    </span>
  )
}

/** A choice field with one value: the searchable picker, Create and Edit fields…. */
function ChoiceRow({
  rows,
  row,
  run,
  onEditFields,
}: {
  rows: FieldRowsShared
  row: PdfFieldRow
  run: PdfRunCommand
  onEditFields?: (fieldId: string) => void
}) {
  const optionOf = (choice: PdfFieldRow['choices'][number]): PdfFieldOption<string> => ({
    value: choice.name,
    label: choice.name,
    sample: <ChoiceSwatch color={choice.color} fillPattern={choice.fillPattern} />,
  })
  // CA12: while Mixed, the values on the selection first, each with its count. A value no longer
  // offered here is still listed; the writer says if it refuses it.
  const held = fieldRowMixedValues(rows, row)
  const heldKeys = new Set(held.map((entry) => fieldValueKey(entry.value)))
  const options: PdfFieldOption<string>[] = held.length
    ? [
        ...held.map((entry) => {
          const key = fieldValueKey(entry.value)
          const choice = row.choices.find(({ name }) => fieldValueKey(name) === key)
          return {
            ...optionOf(choice ?? { id: key, name: String(entry.value) }),
            label: entry.label,
            group: { id: 'selection', heading: MIXED_VALUES_HEADING },
          }
        }),
        ...row.choices
          .filter(({ name }) => !heldKeys.has(fieldValueKey(name)))
          .map((choice) => ({
            ...optionOf(choice),
            group: { id: 'others', heading: 'Other values' },
          })),
      ]
    : row.choices.map(optionOf)
  const value = row.state.value
  const override = useSourceMark(rows, row, run, onEditFields)
  const hint = useRowHint(row)
  return (
    <PdfPickerField
      label={row.field.name}
      icon={FIELD_KIND_ICONS[row.field.kind]}
      {...hint}
      state={
        row.state.mixed
          ? { value: undefined, mixed: true }
          : { value: typeof value === 'string' ? value : undefined, mixed: false }
      }
      disabled={rows.locked}
      options={options}
      {...mixedTextOf(row)}
      override={override}
      // VF3: Counts as has its three values.
      {...(row.field.id === COUNTS_AS_FIELD_ID || isPlacementField(row.field)
        ? {}
        : {
            create: {
              noun: 'value',
              onCreate: (name: string) =>
                name.trim()
                  ? run(fieldRowCreateChoiceMutation(rows, row, name))
                  : 'Type a name for the new value.',
            },
          })}
      {...(onEditFields && row.field.id !== COUNTS_AS_FIELD_ID && !isPlacementField(row.field)
        ? { manage: { label: 'Edit fields…', onManage: () => onEditFields(row.field.id) } }
        : {})}
      onCommit={(name) => run(fieldRowWriteMutation(rows, row.field.id, name))}
    />
  )
}

/** A choice field with several values (F11, copies or tags): the One list picker for this field. */
function SeveralChoiceRow({
  rows,
  row,
  run,
  onEditFields,
}: {
  rows: FieldRowsShared
  row: PdfFieldRow
  run: PdfRunCommand
  onEditFields?: (fieldId: string) => void
}) {
  const summary = row.state.mixed
    ? row.chosen.map((chosen) => chosen.name).join(', ') || 'Mixed'
    : row.chosen.map((chosen) => chosen.name).join(', ') || 'Choose…'
  const override = useSourceMark(rows, row, run, onEditFields)
  const hint = useRowHint(row)
  return (
    <FieldPanelRow
      title={row.field.name}
      icon={FIELD_KIND_ICONS[row.field.kind]}
      {...hint}
      override={override}
    >
      <PdfValueListPicker
        label={row.field.name}
        look="field"
        summary={summary}
        icon={null}
        multi
        disabled={rows.locked}
        sets={[
          {
            id: row.field.id,
            name: `${row.field.name} · several`,
            options: row.choices.map((choice) => ({
              value: choice.name,
              label: choice.name,
              color: choice.color ?? NO_COLOR,
            })),
            chosen: row.chosen,
          },
        ]}
        onPick={(_fieldId, name, on) =>
          void run(fieldRowWriteMutation(rows, row.field.id, choiceRowValue(row, name, on)))
        }
        onClear={() => void run(fieldRowResetMutation(rows, row.field.id))}
        onCreate={(_fieldId, name) => {
          const typed = name.trim()
          if (!typed) return { error: 'Type a name for the new value.' }
          const refusal = run(fieldRowCreateChoiceMutation(rows, row, typed))
          return refusal ? { error: refusal } : { name: typed }
        }}
        {...(onEditFields ? { onManage: () => onEditFields(row.field.id) } : {})}
      />
    </FieldPanelRow>
  )
}

/** A number, a length or yes/no (F4: a formula default too, which a value typed here overrides). */
function ValueRow({
  rows,
  row,
  length,
  run,
  onEditFields,
}: {
  rows: FieldRowsShared
  row: PdfFieldRow
  length: DisplayPreferences
  run: PdfRunCommand
  onEditFields?: (fieldId: string) => void
}) {
  const { field } = row
  const hint = useRowHint(row)
  const icon = FIELD_KIND_ICONS[field.kind]
  const override = useSourceMark(rows, row, run, onEditFields)
  const write = (value: number | boolean) => run(fieldRowWriteMutation(rows, field.id, value))
  const shown = row.state.mixed ? undefined : row.state.value
  // CA12: a small list beside the input, which still takes a typed value over Mixed.
  const [pickRefusal, setPickRefusal] = useState<string | null>(null)
  const held = fieldRowMixedValues(rows, row)
  const mixedList = held.length
    ? {
        valueCell: {
          action: (
            <PdfFieldMixedValuesMenu
              name={field.name}
              fieldId={field.id}
              values={held}
              onPick={(value) => setPickRefusal(run(fieldRowWriteMutation(rows, field.id, value)))}
            />
          ),
          notice: pickRefusal,
        },
      }
    : {}
  if (field.kind === 'length') {
    const context: MeasurementContext = {
      preferences: length,
      revisionId: '',
      isStale: () => false,
    }
    return (
      <LengthInput
        context={context}
        label={field.name}
        icon={icon}
        {...hint}
        value={typeof shown === 'number' ? shown : undefined}
        mixed={row.state.mixed}
        {...mixedTextOf(row)}
        override={override}
        disabled={rows.locked}
        {...(fieldAllowsNegative(field) ? { allowNegative: true } : {})}
        {...(row.varies
          ? {
              valueCell: {
                action: (
                  <>
                    <SlopeArrowButton row={row} rows={rows} />
                    <VariesToggle row={row} rows={rows} run={run} />
                  </>
                ),
              },
            }
          : mixedList)}
        apply={(mm) => write(mm)}
      />
    )
  }
  if (field.kind === 'boolean')
    return (
      <PdfCheckboxField
        label={field.name}
        icon={icon}
        {...hint}
        state={{ value: shown === true, mixed: row.state.mixed }}
        override={override}
        disabled={rows.locked}
        onCommit={(on) => write(on)}
      />
    )
  return (
    <PdfFieldNumberRow
      field={field}
      label={field.name}
      icon={icon}
      {...hint}
      value={typeof shown === 'number' ? shown : undefined}
      mixed={row.state.mixed}
      {...mixedTextOf(row)}
      shown={row.shown}
      format={rows.format}
      length={length}
      override={override}
      disabled={rows.locked}
      {...(field.unit ? { unit: field.unit } : {})}
      // Repeat (F18) counts whole copies.
      {...(field.id === REPEAT_FIELD_ID ? { integer: true, min: 0, unit: '×' } : {})}
      {...mixedList}
      onCommit={(value) => write(value)}
    />
  )
}

/**
 * A row that can't be set here: a measure (F3), a read-only field (F23), or a field the drawing
 * reads on an item or edge. Its mark is in the slot: the compass or the lock, which opens the chain.
 */
function ReadOnlyRow({
  rows,
  row,
  run,
  onEditFields,
}: {
  rows: FieldRowsShared
  row: PdfFieldRow
  /** VF1: for a varying row's Constant. */
  run?: PdfRunCommand
  onEditFields?: (fieldId: string) => void
}) {
  const value = `${row.text}${row.note ? ` (${row.note})` : ''}`
  const override = useSourceMark(rows, row, null, onEditFields)
  const hint = useRowHint(row)
  return (
    <FieldPanelRow
      title={row.field.name}
      icon={FIELD_KIND_ICONS[row.field.kind]}
      {...hint}
      override={override}
      {...(row.varies
        ? {
            valueCell: {
              action: (
                <>
                  <SlopeArrowButton row={row} rows={rows} />
                  <VariesToggle row={row} rows={rows} run={run ?? null} />
                </>
              ),
            },
          }
        : {})}
    >
      <output aria-label={row.field.name} className="truncate px-2 text-xs" title={value}>
        {value}
      </output>
    </FieldPanelRow>
  )
}

/** The muted heading over the measures (mockup: "From the drawing"). */
function MeasuresHeading() {
  return (
    <p
      data-pdf-field-rows-measures=""
      className="px-2.5 pt-1.5 pb-0.5 text-[10px] tracking-wide text-muted-foreground uppercase"
    >
      From the drawing
    </p>
  )
}

export interface PdfFieldRowsViewProps {
  rows: PdfFieldRows
  run: PdfRunCommand
  /** Edit fields…: the Fields dialog on a field (stream H). Absent: not offered. */
  onEditFields?: (fieldId: string) => void
  /** Units of the lengths: the first object's scale (`fieldRowsLength`). */
  length: DisplayPreferences
  /** A long list in groups (F39): the Inspector's section. Absent: flat, as on the card. */
  grouped?: boolean
}

/** How many times a row rendered (`__auxxPerfStats`), for the render budget of the Inspector. */
let fieldRowRenders = 0
registerPerfProbe('pdfFieldRowRenders', () => fieldRowRenders)

/** One row, by what it edits. A measure opens no Edit fields…. */
function FieldRowContent({
  row,
  ...props
}: Pick<PdfFieldRowsViewProps, 'run' | 'onEditFields' | 'length'> & {
  row: PdfFieldRow
  rows: FieldRowsShared
}) {
  fieldRowRenders++
  const { rows, run, onEditFields, length } = props
  const edit = onEditFields ? { onEditFields } : {}
  if (row.group === 'measure') return <ReadOnlyRow rows={rows} row={row} />
  if (row.readOnly) return <ReadOnlyRow rows={rows} row={row} run={run} {...edit} />
  if (row.group === 'choice')
    return row.field.several ? (
      <SeveralChoiceRow rows={rows} row={row} run={run} {...edit} />
    ) : (
      <ChoiceRow rows={rows} row={row} run={run} {...edit} />
    )
  const value = <ValueRow rows={rows} row={row} length={length} run={run} {...edit} />
  // VF13: a Volume typed over its formula says why, if the estimator will.
  const typedOn =
    isVolumeFieldName(row.field.name) && row.own !== 'none' && rows.target.kind === 'markups'
      ? rows.target.ids
      : []
  if (typedOn.length !== 1) return value
  return (
    <>
      {value}
      <PdfTextField
        label="Volume note"
        state={{ value: rows.volumeNote ?? '', mixed: false }}
        disabled={rows.locked}
        placeholder="Why it is typed"
        onCommit={(note) => run(setVolumeNoteMutation(typedOn[0], note))}
      />
    </>
  )
}

/**
 * A row renders again only when its own content or what it shares changes: `run` and `onEditFields`,
 * new with each render of the app, are called from the rows' event handlers, and the delegates call
 * the latest.
 */
const FieldRow = withStableProps(FieldRowContent)

/** A Rows field's block, likewise: its table stays the same object while it reads the same. */
const MarkupRowsBlock = withStableProps(PdfMarkupRowsBlock)

/** What the rows share (`FieldRowsShared`), the same object while it reads the same. */
function useRowsShared(rows: PdfFieldRows): FieldRowsShared {
  const latest = useRef(rows)
  latest.current = rows
  const chain = useCallback<PdfFieldRows['chain']>(
    (row, actions) => latest.current.chain(row, actions),
    [],
  )
  const next: FieldRowsShared = {
    target: rows.target,
    ...(rows.holes ? { holes: rows.holes } : {}),
    locked: rows.locked,
    format: rows.format,
    ...(rows.volumeNote !== undefined ? { volumeNote: rows.volumeNote } : {}),
    chain,
  }
  const kept = useRef(next)
  if (!sameContent(kept.current, next)) kept.current = next
  return kept.current
}

/** The rows with the row objects of the last build where they read the same. */
function useKeptRows(rows: PdfFieldRows): PdfFieldRows {
  const last = useRef<PdfFieldRows | null>(null)
  const kept = useMemo(() => keepUnchangedRows(last.current, rows), [rows])
  last.current = kept
  return kept
}

/** The rows of `rows`, in their order (F19), flat or in groups; the caller puts them in a `FieldPanel`. */
export function PdfFieldRowsView({ grouped, ...props }: PdfFieldRowsViewProps) {
  const rows = useKeptRows(props.rows)
  const shared = useRowsShared(rows)
  const rowProps = {
    rows: shared,
    run: props.run,
    length: props.length,
    ...(props.onEditFields ? { onEditFields: props.onEditFields } : {}),
  }
  const selection = useMemo(() => JSON.stringify(rows.target), [rows.target])
  const groups = useMemo(() => (grouped ? fieldRowGroups(rows) : null), [grouped, rows])
  // TP7: Viewing stays its own group in a flat list, drawn between its rows and the measures.
  const viewing = useMemo(
    () => (grouped && !groups ? viewingRowGroup(rows) : null),
    [grouped, groups, rows],
  )
  // CTF16, CTF23: the flat list leaves out what the groups do.
  const listed = listedFieldRows(rows.rows)
  const editable = listed.filter((row) => row.group !== 'measure' && !viewing?.rows.includes(row))
  const measures = listed.filter((row) => row.group === 'measure')
  const rowsBlocks = (rows.rowsTables ?? []).map((table) => (
    <MarkupRowsBlock
      key={`${table.field.id}:${table.ids.join()}`}
      table={table}
      run={props.run}
      {...(props.onEditFields ? { onEditFields: props.onEditFields } : {})}
    />
  ))
  // OP32: after the groups a person types in, before Extras, Viewing, Calculated and Measures.
  const blocksAfter = groups
    ? groups.reduce(
        (last, group, at) =>
          group.id === 'choices' || group.id === 'sizes' || group.id === 'numbers' ? at : last,
        -1,
      )
    : -1
  return (
    <>
      {groups && blocksAfter < 0 && rowsBlocks}
      {groups ? (
        groups.flatMap((group, at) => [
          <FieldPanelGroup
            key={group.id}
            // `reveal` holds for a selection: a new one asks Extras again, an edit does not.
            {...(group.id === 'extras' || group.id === 'viewing' ? { askKey: selection } : {})}
            title={group.title}
            stateId={`fields/${group.id}`}
            count={group.rows.length}
            defaultOpen={group.defaultOpen}
            reveal={group.reveal}
          >
            {group.rows.map((row) => (
              // Its group stays across a selection; a row's own state, such as a refusal, does not.
              <FieldRow
                key={
                  group.id === 'extras' || group.id === 'viewing'
                    ? `${selection}:${row.field.id}`
                    : row.field.id
                }
                row={row}
                {...rowProps}
              />
            ))}
          </FieldPanelGroup>,
          ...(at === blocksAfter ? rowsBlocks : []),
        ])
      ) : (
        <>
          {editable.map((row) => (
            <FieldRow key={row.field.id} row={row} {...rowProps} />
          ))}
          {rowsBlocks}
          {viewing && (
            <FieldPanelGroup
              key="viewing"
              askKey={selection}
              title={viewing.title}
              stateId="fields/viewing"
              count={viewing.rows.length}
              defaultOpen={viewing.defaultOpen}
              reveal={viewing.reveal}
            >
              {viewing.rows.map((row) => (
                <FieldRow key={`${selection}:${row.field.id}`} row={row} {...rowProps} />
              ))}
            </FieldPanelGroup>
          )}
          {measures.length > 0 && <MeasuresHeading />}
          {measures.map((row) => (
            <FieldRow key={row.field.id} row={row} {...rowProps} />
          ))}
        </>
      )}
      {rows.notes.map((note) => (
        <FieldNote key={note}>{note}</FieldNote>
      ))}
      {rows.linearsWithSegments.length > 0 && (
        <div className="px-1.5 py-0.5">
          <Button
            variant="ghost"
            size="xs"
            data-pdf-fields-reset-segments=""
            disabled={rows.locked}
            onClick={() => props.run(fieldRowsResetSegmentsMutation(rows))}
          >
            <RotateCcw aria-hidden="true" />
            Reset all to Linear
          </Button>
        </div>
      )}
    </>
  )
}
