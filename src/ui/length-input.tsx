import { createPortal } from 'react-dom'
import { ErrorMessage } from './error-message'
import { FieldInputAdapter } from './field-input-adapter'
import { FieldPanelRow, type FieldRowValueCell } from './field-panel'
import type { ComponentProps } from 'react'
import { memo, useRef } from 'react'
import type { MeasurementDraft } from '../units/measurement-draft'
import { defaultUnitFor, formatDisplayLength } from '../units/display'
import { formatPaperLength, type PaperUnits, paperUnitsFor, parsePaperLength } from '../units/paper'
import { ActionBarField } from '../shell/ui/action-bar-field'
import {
  commitLengthDraft,
  contextDraftRevision,
  measurementContextOf,
  openLengthDraft,
  type MeasurementSource,
  type MeasurementContext,
} from './measurement-field'
import { useMeasurementField } from './use-measurement-field'
import { finiteLength, positiveLength } from './validators'
import './mixed-controls.css'

// Keep the measurement session live, but redraw the input only for displayed
// text, unit, error, label or availability changes.
const LengthFieldInput = memo(FieldInputAdapter)

/**
 * What a length field refuses with no `validate` of its own: anything not above zero, unless the
 * code asks for a length that may be negative.
 */
export const defaultLengthValidator = (allowNegative = false) =>
  allowNegative ? finiteLength : positiveLength

/**
 * The draft, validation and commit of a length field; `inputProps` go on the input. `mixed` (the
 * selected items differ): empty text with the placeholder "Mixed"; untouched it writes nothing.
 */
/**
 * A paper length field: `measure: 'paper'` shows the value with `formatPaperLength` and reads typed
 * text with `parsePaperLength`, in `paperUnits` or, by default, the paper units of the context's
 * design units (`paperUnitsFor`). Values stay paper mm.
 */
export interface PaperMeasureOptions {
  /** `model` (default): a model length in the design's format. `paper`: a paper length. */
  measure?: 'model' | 'paper'
  /** Paper fields only: the PDF app's paper units or `pt` for font sizes (PU8, PU18). */
  paperUnits?: PaperUnits
  /** Event-time context for a retained Inspector row. Display preferences still come from render. */
  currentMeasurement?: () => MeasurementContext
}

export function useLengthField({
  value,
  apply,
  allowNegative = false,
  validate = defaultLengthValidator(allowNegative),
  mixed = false,
  measure = 'model',
  paperUnits,
  currentMeasurement,
  ...source
}: MeasurementSource &
  PaperMeasureOptions & {
    /** Ignored while `mixed`. */
    value: number | undefined
    apply: (mm: number) => string | null
    /** Off by default: with no `validate`, any finite length rather than one above zero. */
    allowNegative?: boolean
    validate?: (mm: number) => string | null
    mixed?: boolean
  }) {
  const context = measurementContextOf(source)
  const draft = useRef<MeasurementDraft | null>(null)
  const base = useRef(context)
  const shown = mixed ? undefined : value
  const paper =
    measure === 'paper' ? (paperUnits ?? paperUnitsFor(context.preferences.displayUnits)) : null
  const displayText =
    shown === undefined
      ? ''
      : paper
        ? formatPaperLength(shown, paper, { notation: context.preferences.imperialNotation })
        : formatDisplayLength(shown, context.preferences)
  const defaultUnit = paper ? (paper === 'in' ? 'in' : 'mm') : defaultUnitFor(context.preferences)
  const parse = paper ? (text: string) => parsePaperLength(text, paper) : undefined
  /**
   * A rejected draft stays open after blur. Returning to it once the design has changed underneath
   * (often the very edit that makes the value valid) continues on the current design with the same
   * text and the unit context it was typed in; a draft the user never comes back to stays stale.
   */
  const rebase = () => {
    const context = currentMeasurement?.() ?? measurementContextOf(source)
    const stale = draft.current
    if (!stale || !context.isStale(base.current)) return
    base.current = context
    draft.current = openLengthDraft(
      context.revisionId,
      shown,
      displayText,
      stale.defaultUnit,
      stale.parse,
    )
    draft.current.setText(stale.text)
  }
  return useMeasurementField({
    lifecycle: 'row',
    displayText,
    mixed,
    openOnFocus: true,
    onOpen: (text) => {
      const context = currentMeasurement?.() ?? measurementContextOf(source)
      base.current = context
      draft.current = openLengthDraft(context.revisionId, shown, text, defaultUnit, parse)
    },
    onFocus: rebase,
    onText: (text) => {
      rebase()
      draft.current!.setText(text)
    },
    commit: () => {
      const current = draft.current!
      const error = commitLengthDraft(
        current,
        contextDraftRevision(current, base.current, currentMeasurement?.() ?? context),
        apply,
        validate,
      )
      if (!error) draft.current = null
      return error
    },
    onCancel: () => {
      draft.current?.cancel()
      draft.current = null
    },
  })
}

export function LengthInput({
  value,
  label,
  ariaLabel,
  description,
  errorTarget,
  apply,
  allowNegative,
  validate,
  override,
  icon,
  labelActions,
  valueCell,
  placeholder,
  mixed,
  mixedText,
  disabled,
  compact,
  measure,
  paperUnits,
  currentMeasurement,
  ...source
}: MeasurementSource &
  PaperMeasureOptions & {
    /** Ignored while `mixed`. */
    value: number | undefined
    label: string
    /** Accessible name of the input when it differs from the visible `label`. */
    ariaLabel?: string
    description?: string
    /** Inspector panels with a fixed error slot can keep following fields in place. */
    errorTarget?: HTMLElement | null
    apply: (mm: number) => string | null
    /**
     * This length may be below zero: off by default, and a code-level switch rather than an option
     * people set. With no `validate`, it takes any finite length.
     */
    allowNegative?: boolean
    validate?: (mm: number) => string | null
    /** Marks an instance override of a type parameter with Reset to type (`FieldPanelRow`). */
    override?: ComponentProps<typeof FieldPanelRow>['override']
    icon?: ComponentProps<typeof FieldPanelRow>['icon']
    labelActions?: ComponentProps<typeof FieldPanelRow>['labelActions']
    /** The ƒ button and `=` of a row that takes a formula (`FieldPanelRow`). */
    valueCell?: FieldRowValueCell
    /** What the empty field reads. */
    placeholder?: string
    /** The selected items differ: empty with the placeholder "Mixed"; untouched writes nothing. */
    mixed?: boolean
    /** What the empty field reads while `mixed` in place of "Mixed" (the values, "6.00 m / 3.00 m"). */
    mixedText?: string
    disabled?: boolean
    /** The action bar's compact size: one `ActionBarField` (label prefix, input), no panel row. */
    compact?: boolean
  }) {
  const context = measurementContextOf(source)
  const keypadUnit =
    measure === 'paper'
      ? (paperUnits ?? paperUnitsFor(context.preferences.displayUnits))
      : defaultUnitFor(context.preferences)
  const field = useLengthField({
    context,
    currentMeasurement,
    value,
    apply,
    ...(allowNegative ? { allowNegative } : {}),
    ...(validate ? { validate } : {}),
    mixed,
    ...(measure ? { measure } : {}),
    ...(paperUnits ? { paperUnits } : {}),
  })
  if (compact)
    return (
      <ActionBarField label={label} width="length" data-field-error={field.error ? '' : undefined}>
        <LengthFieldInput
          kind="length"
          numericUnit={keypadUnit}
          onNumericCommit={field.commitText}
          aria-label={ariaLabel ?? label}
          disabled={disabled}
          title={field.error ?? description}
          {...field.inputProps}
          {...(mixed && mixedText ? { placeholder: mixedText } : {})}
        />
        {field.error && (
          <span role="alert" className="action-bar-field-error">
            {field.error}
          </span>
        )}
      </ActionBarField>
    )
  return (
    <FieldPanelRow
      title={label}
      icon={icon}
      description={description}
      error={errorTarget ? null : field.error}
      override={override}
      labelActions={labelActions}
      valueCell={valueCell}
    >
      {errorTarget &&
        field.error &&
        createPortal(
          <ErrorMessage className="field-inline-error" error={label + ' — ' + field.error} />,
          errorTarget,
        )}
      <LengthFieldInput
        kind="length"
        numericUnit={keypadUnit}
        onNumericCommit={field.commitText}
        aria-label={ariaLabel ?? label}
        disabled={disabled}
        {...field.inputProps}
        {...(placeholder && !mixed ? { placeholder } : {})}
        {...(mixed && mixedText ? { placeholder: mixedText } : {})}
      />
    </FieldPanelRow>
  )
}
