/**
 * One field's value as a `FieldPanel` row, with the input its kind takes (Fields dialog): a select
 * of the choices, the value list for several, None / Yes / No, a number with its unit (an area or a
 * volume typed in the project's), a length in the app's units. The Fields dialog's Default and what
 * a choice brings both use it. With `formula`, the ƒ button at the value's right end, or `=` at the
 * start of the value, turns the row into a formula and back; where the field takes no formula
 * (`fieldFormulaBlock`, F25) ƒ is greyed with the reason and `=` shows it. A value is cleared by
 * None or by the row's dot. A read-only field (F23) in a place that cannot hold it is a greyed row
 * with the reason (`readOnlyReason`).
 *
 * `FieldFormulaToggle`, `useFormulaStartKey` and `FieldFormulaRow` are the one ƒ button, the one
 * `=` and the one formula row, also used by the condition dialog's Fields section and the zone's
 * rows. At rest the row shows what the formula gives over the objects of `FieldFormulaScope.reach`,
 * and a click opens `FormulaField` on it (`FormulaValue`).
 */
import { isFieldNames } from '../model/field'
import { type ReactNode, useMemo, useState } from 'react'
import {
  FieldPanelRow,
  type FieldPanelRowProps,
  type FieldRowValueCell,
} from '../../ui/field-panel'
import type { FormulaReading } from '../../ui/formula-field/formula-reading'
import { useFormulaStartKeyOf } from '../../ui/formula-field/use-formula-start-key'
import { FormulaToggle, FormulaValue } from '../../ui/formula-field/formula-value'
import { LengthInput } from '../../ui/length-input'
import type { MeasurementContext } from '../../ui/measurement-field'
import type { DisplayPreferences } from '../../units/display'
import { formatDisplayLength } from '../../units/display'
import { PdfValueListPicker } from '../app/value-list-picker'
import type { PdfMeasureFormat } from '../model/calibration'
import { fieldOwnShownUnit } from './field-units'
import { fieldLengthInputProps, PdfFieldNumberRow } from '../inspector/field-number-row'
import { PdfOutputRow, PdfSelectField } from '../inspector/fields'
import type { PdfDocument } from '../model/document'
import {
  fieldFormulaBlock,
  type PdfField,
  type PdfFieldContext,
  type PdfFieldDefault,
  type PdfFieldFormula,
  type PdfFieldValue,
  REPEAT_FIELD_ID,
} from '../model/field'
import { type FieldFormulaReach, fieldFormulaReadingOf } from './field-formula-reading'
import {
  FIELD_FORMULA_SYNTAX,
  fieldFormulaCheck,
  fieldFormulaTokens,
  rowVariableFormulaCheck,
  rowVariableFormulaTokens,
} from './field-formula-tokens'

const NONE = '__none'
const NO_COLOR = '#868e96'
const known = <V,>(value: V) => ({ value, mixed: false })

export { FIELD_KIND_ICONS } from '../inspector/field-kind-icons'

/** Where a formula is written: what it offers and what it checks against (F24, F25). */
export interface FieldFormulaScope {
  document: Pick<PdfDocument, 'records' | 'pages'>
  /** The context `fieldFormulaCheck` warns against: a name it cannot supply gets a warning. */
  context: PdfFieldContext
  /** What the picker offers, when wider than `context` (the project-wide Fields dialog). */
  offers?: PdfFieldContext
  /** The condition a default is on. */
  typeId?: string
  /** A zone's or a brought formula, or the project-wide dialog: cycles through every default. */
  everywhere?: boolean
  /** The objects it is worked out over at rest; absent: it reads as the formula. */
  reach?: FieldFormulaReach
  /** A formula of a Rows field's variable: its local names first, then the object's (OP22, OP44). */
  rows?: { fieldId: string; variableId: string }
}

/** The names a formula in `scope` offers, without field `fieldId` itself. */
const scopeTokens = (scope: FieldFormulaScope, fieldId: string) =>
  scope.rows
    ? rowVariableFormulaTokens(
        scope.document,
        scope.offers ?? scope.context,
        scope.rows.fieldId,
        scope.rows.variableId,
      )
    : fieldFormulaTokens(scope.document, scope.offers ?? scope.context, fieldId)

/** The check of a formula in `scope`, of field `fieldId`. */
const scopeCheck = (scope: FieldFormulaScope, fieldId: string) =>
  scope.rows
    ? rowVariableFormulaCheck(scope.document, scope.rows.fieldId, scope.rows.variableId, {
        typeId: scope.typeId,
      })
    : fieldFormulaCheck(scope.document, scope.context, fieldId, {
        typeId: scope.typeId,
        everywhere: scope.everywhere,
      })

/** The zones' and what a choice brings: every field and measure, cycles through every default. */
export const placeFormulaScope = (
  document: Pick<PdfDocument, 'records' | 'pages'>,
): FieldFormulaScope => ({
  document,
  context: { familyIds: [], kinds: [], target: 'zone' },
  everywhere: true,
})

/** `=` at the start of a plain row's value (`useFormulaStartKeyOf`), for a field of the PDF's. */
export const useFormulaStartKey = (
  field: Pick<PdfField, 'id' | 'name' | 'drawingReads'>,
  start: () => void,
  disabled?: boolean,
  paste?: (formula: string) => string | null,
) => useFormulaStartKeyOf(fieldFormulaBlock(field), start, disabled, paste)

/**
 * The ƒ button at a row's value. Off while the field takes no formula, with the reason; a
 * formula it already holds (Drawing reads it turned on since) can still be switched off.
 */
export function FieldFormulaToggle({
  field,
  on,
  holds,
  disabled,
  onToggle,
}: {
  field: Pick<PdfField, 'id' | 'name' | 'drawingReads'>
  on: boolean
  /** The row holds a formula, not only asked for one. */
  holds?: boolean
  disabled?: boolean
  onToggle: () => void
}) {
  return (
    <FormulaToggle
      on={on}
      {...(holds === undefined ? {} : { holds })}
      disabled={disabled}
      disabledReason={on ? null : fieldFormulaBlock(field)}
      typed
      data-field-formula-toggle=""
      onToggle={onToggle}
    />
  )
}

/** A formula's row: its value at rest; open, `FormulaField` with badges, the `[` picker, problems (F24). */
export function FieldFormulaRow({
  field,
  label,
  description,
  override,
  toggle,
  icon,
  trailing,
  error,
  scope,
  text,
  mixed,
  readOnly,
  autoFocus,
  reading,
  onCancel,
  cancelOnEscape,
  onLeaveEmpty,
  onCommit,
}: {
  field: Pick<PdfField, 'id'>
  label: string
  description?: string
  override?: FieldPanelRowProps['override']
  /** The ƒ button. */
  toggle?: ReactNode
  icon?: ReactNode
  trailing?: FieldPanelRowProps['trailing']
  error?: string | null
  scope: FieldFormulaScope
  /** The formula as saved; '' for none yet. */
  text: string
  mixed?: boolean
  /** Locked or inherited: a click shows the formula without editing. */
  readOnly?: boolean
  autoFocus?: boolean
  /** What it works out to, where the host reads it itself (a zone's); else `scope.reach`. */
  reading?: FormulaReading
  /** Escape with no formula yet: back to the plain control. */
  onCancel?: () => void
  /** Escape is `onCancel` whatever the text (one to start from, not the row's own). */
  cancelOnEscape?: boolean
  /** Enter or blur with nothing written: back to the plain control. */
  onLeaveEmpty?: () => void
  /** null: blank, no formula. Answers the refusal, or null. */
  onCommit: (formula: PdfFieldFormula | null) => string | null
}) {
  const { document, context, offers, typeId, everywhere, reach, rows } = scope
  const contextKey = JSON.stringify([context, offers, rows])
  // The records change with every edit, so the names and the check follow Undo and renames.
  const tokens = useMemo(
    () => scopeTokens(scope, field.id),
    [document.records, contextKey, field.id],
  )
  const check = useMemo(
    () => scopeCheck(scope, field.id),
    [document.records, contextKey, field.id, typeId, everywhere],
  )
  const reachKey = JSON.stringify(reach)
  const reached = useMemo(
    () => (reading ? undefined : fieldFormulaReadingOf(document, field.id, text, reach)),
    [document.records, document.pages, reachKey, field.id, text, !reading],
  )
  return (
    <FieldPanelRow
      title={label}
      icon={icon}
      description={description}
      override={override}
      valueCell={{ action: toggle }}
      trailing={trailing}
      error={error}
    >
      <div className="w-full min-w-0 flex-1" data-field-formula="">
        <FormulaValue
          label={label}
          text={text}
          mixed={mixed}
          reading={reading ?? reached}
          readOnly={readOnly}
          autoFocus={autoFocus}
          syntax={FIELD_FORMULA_SYNTAX}
          functions="core"
          tokens={tokens}
          check={check}
          placeholder={mixed ? 'Mixed' : 'Formula'}
          look="row"
          onCancel={onCancel}
          cancelOnEscape={cancelOnEscape}
          onLeaveEmpty={onLeaveEmpty}
          onCommit={(next) => {
            // A pasted `=[Area]`: the mark only says it is a formula.
            const tidy = next.trim().replace(/^=\s*/, '')
            if (!tidy) return onCommit(null)
            const problem = check(tidy).find((each) => each.level !== 'warning')
            return problem ? problem.message : onCommit({ kind: 'formula', text: tidy })
          }}
        />
      </div>
    </FieldPanelRow>
  )
}

export function FieldValueRow({
  field,
  label,
  description,
  value,
  units,
  format,
  formula,
  readOnlyReason,
  onCommit,
}: {
  field: PdfField
  label: string
  description?: string
  value: PdfFieldDefault | undefined
  units: DisplayPreferences
  /** The project's units of an area or a volume. */
  format: PdfMeasureFormat
  /** The row can hold a formula as well as a value, read in this scope. */
  formula?: FieldFormulaScope
  /** F23: the field cannot be set here; a greyed row with this reason. */
  readOnlyReason?: string
  /** null clears it; answers the refusal, or null. */
  onCommit: (value: PdfFieldDefault | null) => string | null
}) {
  const [asked, setAsked] = useState(false)
  const start = useFormulaStartKey(
    field,
    () => setAsked(true),
    false,
    formula
      ? (text) => {
          const problem = scopeCheck(
            formula,
            field.id,
          )(text).find((each) => each.level !== 'warning')
          return problem ? problem.message : onCommit({ kind: 'formula', text })
        }
      : undefined,
  )
  if (readOnlyReason)
    return <PdfOutputRow label={label} value="Read-only" description={readOnlyReason} />
  const byFormula = !!formula && (asked || value?.kind === 'formula')
  const constant = value?.kind === 'constant' ? value.value : undefined
  const commit = (held: PdfFieldValue) => onCommit({ kind: 'constant', value: held })
  // The dot clears a value; with none there is nothing to reset.
  const override =
    value === undefined
      ? undefined
      : {
          active: true,
          label,
          from: 'none',
          onReset: () => {
            setAsked(false)
            onCommit(null)
          },
        }
  const toggle = formula ? (
    <FieldFormulaToggle
      field={field}
      on={byFormula}
      holds={value?.kind === 'formula'}
      onToggle={() => {
        if (byFormula && value?.kind === 'formula') onCommit(null)
        setAsked(!byFormula)
      }}
    />
  ) : undefined
  // F25: said in the row's `?` as well as on the greyed ƒ.
  const blocked = formula ? fieldFormulaBlock(field) : null
  const said = blocked ? [description, blocked].filter(Boolean).join(' ') : description
  const valueCell: FieldRowValueCell | undefined = formula
    ? { action: toggle, notice: start.notice, contentProps: start.contentProps }
    : undefined
  const row = { label, description: said, valueCell }
  if (byFormula && formula)
    return (
      <FieldFormulaRow
        field={field}
        label={label}
        description={description}
        override={override}
        toggle={toggle}
        scope={formula}
        text={value?.kind === 'formula' ? value.text : ''}
        autoFocus={asked}
        onCancel={() => {
          start.refocusPlain()
          setAsked(false)
        }}
        onLeaveEmpty={() => setAsked(false)}
        onCommit={onCommit}
      />
    )
  switch (field.kind) {
    case 'choice': {
      const choices = field.choices ?? []
      if (field.several) {
        const held = isFieldNames(constant)
          ? constant
          : typeof constant === 'string'
            ? [constant]
            : []
        return (
          <FieldPanelRow title={label} description={said} override={override} valueCell={valueCell}>
            <PdfValueListPicker
              label={label}
              look="field"
              summary={held.join(', ') || 'None'}
              icon={null}
              multi
              noun="value"
              sets={[
                {
                  id: field.id,
                  name: field.name,
                  fixed: true,
                  options: choices.map((choice) => ({
                    value: choice.name,
                    label: choice.name,
                    color: choice.color ?? NO_COLOR,
                  })),
                  chosen: held.map((name) => ({ name, on: 'all' as const })),
                },
              ]}
              onPick={(_id, name, on) => {
                const next = on ? [...held, name] : held.filter((each) => each !== name)
                if (next.length) commit(next)
                else onCommit(null)
              }}
              onClear={() => void onCommit(null)}
            />
          </FieldPanelRow>
        )
      }
      return (
        <PdfSelectField
          {...row}
          override={override}
          state={known(typeof constant === 'string' ? constant : NONE)}
          options={[
            { value: NONE, label: 'None' },
            ...choices.map((choice) => ({
              value: choice.name,
              label: choice.name,
              sample: (
                <span
                  aria-hidden="true"
                  className="inline-block size-3 shrink-0 rounded-sm border"
                  style={{ background: choice.color ?? NO_COLOR }}
                />
              ),
            })),
          ]}
          onCommit={(next) => (next === NONE ? onCommit(null) : commit(next))}
        />
      )
    }
    case 'boolean':
      return (
        <PdfSelectField
          {...row}
          override={override}
          state={known(constant === undefined ? NONE : constant === true ? 'yes' : 'no')}
          options={[
            { value: NONE, label: 'None' },
            { value: 'yes', label: 'Yes' },
            { value: 'no', label: 'No' },
          ]}
          onCommit={(next) => (next === NONE ? onCommit(null) : commit(next === 'yes'))}
        />
      )
    case 'number':
    case 'length': {
      if (field.kind === 'number' && field.quantity !== 'length') {
        return (
          <PdfFieldNumberRow
            field={field}
            {...row}
            override={override}
            value={typeof constant === 'number' ? constant : undefined}
            mixed={false}
            shown={fieldOwnShownUnit(field)}
            format={format}
            length={units}
            {...(field.unit ? { unit: field.unit } : {})}
            // Repeat (F18) counts whole copies.
            {...(field.id === REPEAT_FIELD_ID ? { integer: true, min: 0, unit: '×' } : {})}
            onCommit={commit}
          />
        )
      }
      const context: MeasurementContext = {
        preferences: units,
        revisionId: '',
        isStale: () => false,
      }
      return (
        <LengthInput
          {...row}
          context={context}
          override={override}
          value={typeof constant === 'number' ? constant : undefined}
          {...fieldLengthInputProps(field)}
          // An empty length still says its units.
          placeholder={formatDisplayLength(0, units)}
          apply={(mm) => commit(mm)}
        />
      )
    }
  }
}
