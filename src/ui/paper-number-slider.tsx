/**
 * A paper length slider: `NumberSlider` whose bubble reads in the design's (or the given) paper
 * units and whose typed value is the length field in paper mode (`useLengthField` with `measure:
 * 'paper'`, any unit accepted, range in paper mm); the slider still moves in paper mm. Kept apart
 * from `number-slider.tsx` so that file stays free of the design model.
 */
import { formatPaperLength, paperUnitsFor } from '../units/paper'
import { FieldInputAdapter } from './field-input-adapter'
import { type PaperMeasureOptions, useLengthField } from './length-input'
import { measurementContextOf, type MeasurementSource } from './measurement-field'
import { NumberSlider, type NumberSliderProps } from './number-slider'
import { paperRange } from './paper-length-field'

export type PaperSliderSource = MeasurementSource & Pick<PaperMeasureOptions, 'paperUnits'>

/** `NumberSlider` in paper mode with `paper`; the plain slider without it. */
export function PaperNumberSlider({
  paper,
  ...props
}: Omit<NumberSliderProps, 'formatText' | 'renderInput'> & { paper?: PaperSliderSource }) {
  if (!paper) return <NumberSlider {...props} />
  const context = measurementContextOf(paper)
  const units = paper.paperUnits ?? paperUnitsFor(context.preferences.displayUnits)
  return (
    <NumberSlider
      {...props}
      formatText={(mm) =>
        formatPaperLength(mm, units, { notation: context.preferences.imperialNotation })
      }
      renderInput={(input) => (
        <PaperSliderInput
          label={props.label}
          paper={paper}
          min={props.min}
          max={props.max}
          {...(props.disabled ? { disabled: props.disabled } : {})}
          {...input}
        />
      )}
    />
  )
}

/** The typed value of a paper `NumberSlider`: the length field in paper mode, range in paper mm. */
function PaperSliderInput({
  label,
  paper,
  value,
  mixed,
  min,
  max,
  disabled,
  className,
  placeholder,
  apply,
}: {
  label: string
  paper: PaperSliderSource
  value: number | undefined
  mixed: boolean
  min: number
  max: number
  disabled?: boolean
  className: string
  placeholder?: string
  apply: (mm: number) => string | null
}) {
  const context = measurementContextOf(paper)
  const field = useLengthField({
    context,
    measure: 'paper',
    ...(paper.paperUnits ? { paperUnits: paper.paperUnits } : {}),
    value,
    mixed,
    validate: paperRange(min, max, context.preferences, paper.paperUnits),
    apply,
  })
  return (
    <FieldInputAdapter
      kind="length"
      aria-label={label}
      className={className}
      disabled={disabled}
      numericUnit={paper.paperUnits ?? paperUnitsFor(context.preferences.displayUnits)}
      onNumericCommit={field.commitText}
      {...field.inputProps}
      {...(placeholder && !mixed ? { placeholder } : {})}
    />
  )
}
