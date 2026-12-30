/**
 * A measured value as a `FieldPanel` row: formatted at rest ("197124.33 ft³"), and a click puts that
 * text in a draft to edit, as `LengthInput` does for a length. The host says how its value reads and
 * parses, so the row holds no unit of its own. Enter or blur commits, Escape cancels; a refusal keeps
 * the draft open and shows on the row. A draft left as it opened or emptied writes nothing, so the
 * rounding of the text at rest never reaches the value, and Reset stays the way to clear a value.
 */
import { type ComponentProps, useRef } from 'react'
import { FieldInputAdapter } from './field-input-adapter'
import { FieldPanelRow, type FieldRowValueCell } from './field-panel'
import { useMeasurementField } from './use-measurement-field'
import './mixed-controls.css'

export type QuantityParse = { ok: true; value: number } | { ok: false; error: string }

export interface QuantityInputProps {
  label: string
  /** Ignored while `mixed`. */
  value: number | undefined
  /** The value as the row reads at rest and as the draft opens. */
  format: (value: number) => string
  /** What the draft holds, as a value. */
  parse: (text: string) => QuantityParse
  /** Writes the value: answers the refusal, or null. */
  apply: (value: number) => string | null
  description?: string
  override?: ComponentProps<typeof FieldPanelRow>['override']
  icon?: ComponentProps<typeof FieldPanelRow>['icon']
  valueCell?: FieldRowValueCell
  /** The items differ: empty with the placeholder "Mixed"; untouched writes nothing. */
  mixed?: boolean
  /** What the empty field reads while `mixed` in place of "Mixed". */
  mixedText?: string
  disabled?: boolean
}

export function QuantityInput({
  label,
  value,
  format,
  parse,
  apply,
  description,
  override,
  icon,
  valueCell,
  mixed = false,
  mixedText,
  disabled,
}: QuantityInputProps) {
  const opened = useRef('')
  const field = useMeasurementField({
    lifecycle: 'row',
    displayText: mixed || value === undefined ? '' : format(value),
    mixed,
    openOnFocus: true,
    onOpen: (text) => {
      opened.current = text
    },
    commit: (text) => {
      const typed = text.trim()
      if (!typed || typed === opened.current.trim()) return null
      const parsed = parse(typed)
      return parsed.ok ? apply(parsed.value) : parsed.error
    },
  })
  return (
    <FieldPanelRow
      title={label}
      icon={icon}
      description={description}
      error={field.error}
      override={override}
      valueCell={valueCell}
    >
      <FieldInputAdapter
        kind="text"
        data-quantity-input=""
        aria-label={label}
        disabled={disabled}
        {...field.inputProps}
        {...(mixed && mixedText ? { placeholder: mixedText } : {})}
      />
    </FieldPanelRow>
  )
}
