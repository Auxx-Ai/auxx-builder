/**
 * The Inspector's Zone section (zones set fields since takeoff-fields.md F12): the fields the
 * selected zones set, as the Fields section orders them (F19), then their look (`zone-fields.ts`):
 *
 * - a **choice row** per choice field a zone can set (U3: not those the drawing reads, F8), with
 *   the zones' choice of it; "No value" clears one, never a zone's last value; Create makes a new
 *   choice of the field (F16) and Edit fields… opens the field list on it;
 * - a **number row** per number, length or yes/no field a zone can set, Repeat (F18) among them; a
 *   value the zones give shows the override dot, and Reset takes it off them (never a zone's last);
 * - **ƒ** on each of these rows, or `=` at the start of the value, switches it to a formula (F24, `FieldFormulaRow`); at rest it shows
 *   what the formula gives the zone, or the parts inside it where it needs an object's measures (F6);
 *   a click opens the formula;
 * - a **greyed row** with the reason for a read-only field (F23), which zones never hold;
 * - **Name**, the typed name, when none of them gives a choice (F12: it is their label);
 * - **Color** (their own over their first choice's swatch, with the override dot and Reset, D3)
 *   with the tint in its popover, and **Pattern**.
 *
 * A zone has no Appearance section: its look is fixed (tint, dashed outline, name) but for its
 * color, its tint and its pattern.
 */
import { fieldAllowsNegative } from '../../project-records/fixed-fields'
import { type ReactNode, useMemo, useState } from 'react'
import type { FieldPanelRowProps, FieldRowValueCell } from '../../ui/field-panel'
import { InspectorSection } from '../../ui/inspector-section'
import { LengthInput } from '../../ui/length-input'
import type { MeasurementContext } from '../../ui/measurement-field'
import type { DisplayPreferences } from '../../units/display'
import {
  fieldReadOnlyMessage,
  isFieldFormula,
  type PdfField,
  REPEAT_FIELD_ID,
} from '../model/field'
import type { PdfDocument } from '../model/document'
import type { PdfZoneMarkup } from '../model/markup'
import { zoneFieldValueOf } from '../model/zone'
import { updateMarkupsMutation } from '../commands/markups'
import { setZoneFieldMutation } from '../commands/zones'
import { zoneFormulaReading } from '../takeoff/field-formula-reading'
import {
  FieldFormulaRow,
  FieldFormulaToggle,
  placeFormulaScope,
  useFormulaStartKey,
} from '../takeoff/field-value-row'
import {
  PdfColorField,
  PdfFillPatternField,
  PdfOutputRow,
  PdfPickerField,
  PdfSelectField,
  PdfTextField,
} from './fields'
import type { PdfMeasureFormat } from '../model/calibration'
import { fieldOwnShownUnit } from '../takeoff/field-units'
import { PdfFieldNumberRow } from './field-number-row'
import type { PdfRunCommand } from './run-command'
import { opacityPercent } from './markup-fields'
import {
  type PdfZoneFieldStates,
  type PdfZoneValueState,
  ZONE_COLOR_FIELD,
  ZONE_LAST_VALUE_TEXT,
  ZONE_NAME_FIELD,
  ZONE_TINT_FIELD,
  ZONE_VALUE_FIELD,
  ZONE_VALUE_TAKEN_TEXT,
  zoneFieldWrite,
  zoneValueWrite,
} from './zone-fields'
import { categoryChipValue } from '../tools/common'
import { FillPatternOverlay } from '../../ui/fill-pattern-preview'

/** The yes/no select's entries. */
const NO_VALUE = '__none'
const YES = 'yes'
const NO = 'no'

/** What a row's description says of Repeat (F18). */
const REPEAT_DESCRIPTION =
  'What lies in this zone counts this many times in the Summary, the Markups List and the takeoff (with Levels copies). Empty: once.'

/**
 * One number, length or yes/no field's row of the selected zones; `write` answers a refusal or
 * null. The override dot marks a value the zones give, and Reset (`clear`) takes it off them.
 * Not D's `PdfFieldRowsView` (`field-rows-view.tsx`): its targets are markups, items and edges
 * (written by hand values), not a zone's `zoneFields`, so these rows write through
 * `setZoneFieldMutation`.
 * TODO(takeoff-fields): one look with the Fields rows once a zone-shaped rows model exists.
 */
export function ZoneValueField({
  value,
  length,
  format,
  disabled,
  valueCell,
  write,
}: {
  value: PdfZoneValueState
  length: DisplayPreferences
  format: PdfMeasureFormat
  disabled?: boolean
  /** The ƒ button and `=`. */
  valueCell?: FieldRowValueCell
  write: (next: unknown) => string | null
}) {
  const { definition, state } = value
  const label = definition.name
  const description = definition.id === REPEAT_FIELD_ID ? REPEAT_DESCRIPTION : undefined
  const override =
    value.carried === 'none'
      ? undefined
      : {
          active: value.carried === 'all',
          some: value.carried === 'some',
          label,
          from: 'field',
          disabled: disabled || !value.clearable,
          onReset: () => void write(null),
        }
  if (definition.kind === 'length') {
    const context: MeasurementContext = {
      preferences: length,
      revisionId: '',
      isStale: () => false,
    }
    return (
      <LengthInput
        context={context}
        label={label}
        description={description}
        valueCell={valueCell}
        value={typeof state.value === 'number' ? state.value : undefined}
        mixed={state.mixed}
        disabled={disabled}
        override={override}
        {...(fieldAllowsNegative(definition) ? { allowNegative: true } : {})}
        apply={(mm) => write(mm)}
      />
    )
  }
  if (definition.kind === 'boolean')
    return (
      <PdfSelectField
        label={label}
        description={description}
        valueCell={valueCell}
        state={{
          value: state.mixed
            ? undefined
            : state.value === true
              ? YES
              : state.value === false
                ? NO
                : NO_VALUE,
          mixed: state.mixed,
        }}
        options={[
          {
            value: NO_VALUE,
            label: '—',
            ...(value.clearable ? {} : { unavailable: ZONE_LAST_VALUE_TEXT }),
          },
          { value: YES, label: 'Yes' },
          { value: NO, label: 'No' },
        ]}
        disabled={disabled}
        override={override}
        onCommit={(next) => write(next === NO_VALUE ? null : next === YES)}
      />
    )
  return (
    <PdfFieldNumberRow
      field={definition}
      label={label}
      description={description}
      valueCell={valueCell}
      {...(definition.unit ? { unit: definition.unit } : {})}
      value={typeof state.value === 'number' ? state.value : undefined}
      mixed={state.mixed}
      shown={fieldOwnShownUnit(definition)}
      format={format}
      length={length}
      disabled={disabled}
      override={override}
      onCommit={(next) => write(next)}
    />
  )
}

/**
 * One field's row over the selected zones, with its ƒ button: `children` is the plain control, given
 * the button; with a formula held or asked for, `FieldFormulaRow` showing its result (F24).
 */
function ZoneFormulaSwitch({
  document,
  zones,
  ids,
  field,
  description,
  override,
  disabled,
  run,
  children,
}: {
  document: PdfDocument
  zones: readonly PdfZoneMarkup[]
  ids: readonly string[]
  field: Pick<PdfField, 'id' | 'name' | 'drawingReads'>
  description?: string
  override?: NonNullable<FieldPanelRowProps['override']>
  disabled?: boolean
  run: PdfRunCommand
  children: (valueCell: FieldRowValueCell) => ReactNode
}) {
  const [asked, setAsked] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const held = zones.map((zone) => zoneFieldValueOf(zone, field.id))
  const formulas = held.filter(isFieldFormula)
  const on = asked || formulas.length > 0
  const start = useFormulaStartKey(field, () => setAsked(true), disabled)
  const idsKey = ids.join('\n')
  const reading = useMemo(
    () => (formulas.length ? zoneFormulaReading(document, zones, field.id) : undefined),
    [document.records, document.pages, idsKey, field.id, formulas.length > 0],
  )
  const toggle = (
    <FieldFormulaToggle
      field={field}
      on={on}
      holds={formulas.length > 0}
      disabled={disabled}
      onToggle={() => {
        setError(null)
        if (!on) return setAsked(true)
        if (formulas.length) {
          // Off takes the formula away; the plain control then gives a value (never a last value).
          const refusal = run(setZoneFieldMutation(ids, field.id, null))
          setError(refusal)
          if (refusal) return
        }
        setAsked(false)
      }}
    />
  )
  if (!on)
    return children({
      action: toggle,
      notice: start.notice,
      contentProps: start.contentProps,
    })
  const same =
    formulas.length === zones.length &&
    formulas.every((formula) => formula.text === formulas[0].text)
  return (
    <FieldFormulaRow
      field={field}
      label={field.name}
      description={description}
      {...(override
        ? {
            override: {
              ...override,
              onReset: () => {
                setAsked(false)
                override.onReset()
              },
            },
          }
        : {})}
      toggle={toggle}
      error={error}
      scope={placeFormulaScope(document)}
      text={same ? formulas[0].text : ''}
      mixed={!same && formulas.length > 0}
      readOnly={disabled}
      autoFocus={asked && !formulas.length}
      {...(reading ? { reading } : {})}
      onCancel={() => {
        start.refocusPlain()
        setAsked(false)
      }}
      onLeaveEmpty={() => setAsked(false)}
      onCommit={(formula) =>
        formula || formulas.length ? run(setZoneFieldMutation(ids, field.id, formula)) : null
      }
    />
  )
}

/** A read-only field's greyed row in the Zone section (F23, as F8). */
const ReadOnlyZoneRow = ({ field }: { field: Pick<PdfField, 'name'> }) => (
  <PdfOutputRow
    label={field.name}
    value="Read-only"
    description={fieldReadOnlyMessage(field.name)}
  />
)

export function PdfZoneSection({
  document,
  fields,
  run,
  onEditCategories,
  children,
}: {
  /** The document the zones are in: their formulas and the fields of a formula's picker. */
  document: PdfDocument
  fields: PdfZoneFieldStates
  run: PdfRunCommand
  /** Opens the field list on a field (Edit fields…). Absent: not offered. */
  onEditCategories?: (fieldId: string) => void
  /** Rows after the zone's (its Label). */
  children?: ReactNode
}) {
  const write = (field: string, value: unknown) => {
    const mutation = zoneFieldWrite(fields.ids, field, value)
    return mutation ? run(mutation) : null
  }
  // A number row's value is read against its own field.
  const writeValue = (row: PdfZoneValueState, value: unknown) => {
    const mutation = zoneValueWrite(fields.ids, row.definition, value)
    return mutation ? run(mutation) : null
  }
  const zones = document.records.markups.filter(
    (markup): markup is PdfZoneMarkup => markup.kind === 'zone' && fields.ids.includes(markup.id),
  )
  // F23: zones never hold these, so `fields` does not list them; they show greyed with the reason.
  const { readOnly } = fields
  return (
    <InspectorSection title="Zone">
      {/*
       * Choice fields first (F19): the zones' choice of each, "No value" for none (never their
       *           last value).
       */}
      {fields.categories.map((row, index) => (
        <ZoneFormulaSwitch
          key={row.set.id}
          document={document}
          zones={zones}
          ids={fields.ids}
          field={row.set}
          disabled={fields.locked}
          run={run}
        >
          {(valueCell) => (
            <PdfPickerField
              valueCell={valueCell}
              label={row.set.name}
              {...(index === 0
                ? {
                    description:
                      'The values the zone gives what lies in it, one per field. Zones that set the same field cannot overlap on a page; the same value on several pages is one value in the Summary.',
                  }
                : {})}
              state={row.state}
              disabled={fields.locked}
              options={[
                {
                  value: '',
                  label: 'No value',
                  ...(row.clearable ? {} : { unavailable: ZONE_LAST_VALUE_TEXT }),
                },
                ...row.options.map((choice) => ({
                  value: choice.value,
                  label: choice.label,
                  sample: (
                    <span
                      aria-hidden="true"
                      className="relative inline-block size-3 shrink-0 overflow-hidden rounded-sm border"
                      style={{ background: choice.color }}
                    >
                      {choice.fillPattern && (
                        <FillPatternOverlay
                          pattern={choice.fillPattern.pattern}
                          color={choice.fillPattern.color}
                        />
                      )}
                    </span>
                  ),
                  ...(choice.taken ? { unavailable: ZONE_VALUE_TAKEN_TEXT } : {}),
                })),
              ]}
              // A new name becomes a choice of the field with the zones that take it (F16).
              create={{
                noun: 'value',
                onCreate: (name: string) =>
                  write(ZONE_VALUE_FIELD, categoryChipValue(row.set.id, name)),
              }}
              manage={
                onEditCategories
                  ? { label: 'Edit fields…', onManage: () => onEditCategories(row.set.id) }
                  : undefined
              }
              onCommit={(value) => write(ZONE_VALUE_FIELD, categoryChipValue(row.set.id, value))}
            />
          )}
        </ZoneFormulaSwitch>
      ))}
      {readOnly
        .filter((field) => field.kind === 'choice')
        .map((field) => (
          <ReadOnlyZoneRow key={field.id} field={field} />
        ))}
      {/* Then numbers, lengths and yes/no, Repeat among them (F18). */}
      {fields.values.map((value) => (
        <ZoneFormulaSwitch
          key={value.definition.id}
          document={document}
          zones={zones}
          ids={fields.ids}
          field={value.definition}
          description={value.definition.id === REPEAT_FIELD_ID ? REPEAT_DESCRIPTION : undefined}
          override={
            value.carried === 'none'
              ? undefined
              : {
                  active: value.carried === 'all',
                  some: value.carried === 'some',
                  label: value.definition.name,
                  from: 'field',
                  disabled: fields.locked || !value.clearable,
                  onReset: () => void writeValue(value, null),
                }
          }
          disabled={fields.locked}
          run={run}
        >
          {(valueCell) => (
            <ZoneValueField
              value={value}
              length={fields.length}
              format={fields.format}
              disabled={fields.locked}
              valueCell={valueCell}
              write={(next) => writeValue(value, next)}
            />
          )}
        </ZoneFormulaSwitch>
      ))}
      {readOnly
        .filter((field) => field.kind !== 'choice')
        .map((field) => (
          <ReadOnlyZoneRow key={field.id} field={field} />
        ))}
      {/* A zone of no choice is named by hand (F12). */}
      {fields.name && (
        <PdfTextField
          label="Name"
          description="The zone gives no choice, so this name is its label."
          state={fields.name}
          disabled={fields.locked}
          onCommit={(name) => (name.trim() ? write(ZONE_NAME_FIELD, name) : 'A zone needs a name.')}
        />
      )}
      <PdfColorField
        label="Color"
        description="A color of its own; without one the zone shows its first choice’s swatch."
        state={fields.color}
        disabled={fields.locked}
        override={{
          active: fields.ownColor === 'all',
          some: fields.ownColor === 'some',
          label: 'Color',
          from: 'category',
          disabled: fields.locked,
          onReset: () => void write(ZONE_COLOR_FIELD, null),
        }}
        opacity={{
          percent: fields.tint.value === undefined ? undefined : opacityPercent(fields.tint.value),
          mixed: fields.tint.mixed,
          onCommit: (percent) => write(ZONE_TINT_FIELD, percent),
        }}
        onCommit={(color) => (color ? write(ZONE_COLOR_FIELD, color) : null)}
      />
      <PdfFillPatternField
        state={fields.fillPattern}
        disabled={fields.locked}
        onCommit={(fillPattern) =>
          run(updateMarkupsMutation(fields.ids, { style: { fillPattern } }))
        }
      />
      {children}
    </InspectorSection>
  )
}
