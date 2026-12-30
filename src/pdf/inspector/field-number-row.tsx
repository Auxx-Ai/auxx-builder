/**
 * A number field's value as a row, by what it is shown as (`FieldShownUnit`): a length in
 * `LengthInput`; an area, a volume or a compound in `QuantityInput`, formatted at rest in the project's
 * units and converted on the way in and out; anything else in the plain number field, with its label.
 * The Inspector and the card's rows, the Fields dialog's Default and a zone's value all use it, so a
 * value is held in the same base numbers (mm, mm², mm³) whichever of them wrote it.
 */
import type { ComponentProps } from 'react'
import { fieldAllowsNegative } from '../../project-records/fixed-fields'
import { LengthInput } from '../../ui/length-input'
import type { MeasurementContext } from '../../ui/measurement-field'
import { QuantityInput } from '../../ui/quantity-input'
import { finiteLength, nonnegativeLength } from '../../ui/validators'
import type { DisplayPreferences } from '../../units/display'
import type { PdfMeasureFormat } from '../model/calibration'
import type { PdfField } from '../model/field'
import { type FieldShownUnit, fieldShownText, parseFieldShown } from '../takeoff/field-units'
import { PdfNumberField } from './fields'

type NumberFieldProps = ComponentProps<typeof PdfNumberField>

export interface PdfFieldNumberRowProps
  extends Pick<
    NumberFieldProps,
    'label' | 'description' | 'override' | 'icon' | 'valueCell' | 'disabled' | 'mixedText'
  > {
  /** What the row is a value of: what a length shown here may be (TP5). */
  field: Pick<PdfField, 'id' | 'kind' | 'templateLink'>
  value: number | undefined
  mixed: boolean
  shown: FieldShownUnit | null | undefined
  format: PdfMeasureFormat
  length: DisplayPreferences
  /** The label after a plain number. */
  unit?: string
  integer?: boolean
  min?: number
  /** Writes the held value: answers the refusal, or null. */
  onCommit: (value: number) => string | null
}

/**
 * What a length input of `field` takes, as the model does (TP5), so a bad value is refused as it is
 * typed: Offset any length; a length field zero or more; a number field that reads as a length any
 * number, as it always has.
 */
export const fieldLengthInputProps = (
  field: Pick<PdfField, 'id' | 'kind' | 'templateLink'>,
): Pick<ComponentProps<typeof LengthInput>, 'allowNegative' | 'validate'> =>
  fieldAllowsNegative(field)
    ? { allowNegative: true }
    : { validate: field.kind === 'length' ? nonnegativeLength : finiteLength }

export function PdfFieldNumberRow({
  field,
  value,
  mixed,
  shown,
  format,
  length,
  unit,
  integer,
  min,
  onCommit,
  ...row
}: PdfFieldNumberRowProps) {
  if (shown?.kind === 'length') {
    const context: MeasurementContext = {
      preferences: length,
      revisionId: '',
      isStale: () => false,
    }
    return (
      <LengthInput
        {...row}
        context={context}
        value={value}
        mixed={mixed}
        {...fieldLengthInputProps(field)}
        apply={onCommit}
      />
    )
  }
  if (shown && shown.kind !== 'count')
    return (
      <QuantityInput
        {...row}
        value={value}
        mixed={mixed}
        format={(held) => fieldShownText(held, shown, format)}
        parse={(text) => parseFieldShown(text, shown, format)}
        apply={onCommit}
      />
    )
  const label = shown?.kind === 'count' ? 'ea' : unit
  return (
    <PdfNumberField
      {...row}
      state={{ value, mixed }}
      {...(label ? { unit: label } : {})}
      {...(integer ? { integer } : {})}
      {...(min !== undefined ? { min } : {})}
      onCommit={onCommit}
    />
  )
}
