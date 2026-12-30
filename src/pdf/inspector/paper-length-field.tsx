/**
 * The PDF app's paper size fields: thin adapters over the shared length field (`LengthInput`,
 * `useLengthField` with `measure: 'paper'`), so drafts, Enter, Escape, Mixed and the untouched-text
 * rule are the model length rows'. Sizes on the page follow the app's paper units
 * (`PdfPaperUnitsContext`, the frame's mm or in); font sizes, line widths and padding, saved in
 * points, show and take points (`10 pt`), and any length typed with a unit.
 */
import { createContext, type ComponentProps, useContext } from 'react'
import { FieldInputAdapter } from '../../ui/field-input-adapter'
import { LengthInput, useLengthField } from '../../ui/length-input'
import type { PaperUnits } from '../../units/paper'
import type { PdfDisplayUnits } from '../app/format'
import type { PdfFieldState } from './markup-fields'
import {
  paperMmToPoints,
  paperRangeValidator,
  pdfPaperLengthContext,
  pointsToPaperMm,
} from './paper-length'

/** The PDF app's paper units (the frame's, as the rulers show); millimeters outside the app. */
export const PdfPaperUnitsContext = createContext<PdfDisplayUnits>('mm')

/** The paper units a paper size field shows: `units` when given, else the app's. */
export function usePdfPaperUnits(units?: PaperUnits): PaperUnits {
  const app = useContext(PdfPaperUnitsContext)
  return units ?? app
}

type LengthRowProps = Pick<
  ComponentProps<typeof LengthInput>,
  'label' | 'ariaLabel' | 'description' | 'override' | 'icon' | 'disabled' | 'mixedText'
>

export interface PdfPaperLengthFieldProps extends LengthRowProps {
  /** Paper mm. */
  state: PdfFieldState<number>
  /** Paper mm, checked after parsing (PU12). */
  min?: number
  max?: number
  /** Default: the app's paper units. */
  units?: PaperUnits
  /** Paper mm; answers the refusal, or null. Not called for the value already held. */
  onCommit: (mm: number) => string | null
}

/** A paper size as a row (`PdfNumberField`'s look), in paper mm. */
export function PdfPaperLengthField({
  state,
  min,
  max,
  units,
  onCommit,
  ...row
}: PdfPaperLengthFieldProps) {
  const paperUnits = usePdfPaperUnits(units)
  return (
    <LengthInput
      {...row}
      context={pdfPaperLengthContext(paperUnits)}
      measure="paper"
      paperUnits={paperUnits}
      value={state.mixed ? undefined : state.value}
      mixed={state.mixed}
      validate={paperRangeValidator({ min, max }, paperUnits)}
      apply={(mm) => (!state.mixed && mm === state.value ? null : onCommit(mm))}
    />
  )
}

/** The value of a field saved in points, in paper mm (Mixed stays Mixed). */
const stateInMm = (state: PdfFieldState<number>): PdfFieldState<number> => ({
  value: state.mixed || state.value === undefined ? undefined : pointsToPaperMm(state.value),
  mixed: state.mixed,
})

export type PdfPointsFieldProps = Omit<PdfPaperLengthFieldProps, 'units'>

/**
 * A size saved in points as a row (PU18): `state`, `min`, `max` and `onCommit` in points; shown as
 * `10 pt`, and `3mm` or `1/8"` typed are converted.
 */
export function PdfPointsField({ state, min, max, onCommit, ...row }: PdfPointsFieldProps) {
  return (
    <PdfPaperLengthField
      {...row}
      units="pt"
      state={stateInMm(state)}
      {...(min !== undefined ? { min: pointsToPaperMm(min) } : {})}
      {...(max !== undefined ? { max: pointsToPaperMm(max) } : {})}
      onCommit={(mm) => {
        const pt = paperMmToPoints(mm)
        return !state.mixed && pt === state.value ? null : onCommit(pt)
      }}
    />
  )
}

/**
 * A size saved in points as a bare input, for compound rows and the action bar (a font size, a
 * line width): `state`, `min`, `max` and `onCommit` in points. A refused value stays typed,
 * marked invalid, with the reason as its tooltip.
 */
export function PdfPointsInput({
  label,
  state,
  min,
  max,
  disabled,
  className,
  onCommit,
}: {
  label: string
  state: PdfFieldState<number>
  min?: number
  max?: number
  disabled?: boolean
  className?: string
  onCommit: (pt: number) => string | null
}) {
  const shown = stateInMm(state)
  const field = useLengthField({
    context: pdfPaperLengthContext('pt'),
    measure: 'paper',
    paperUnits: 'pt',
    value: shown.value,
    mixed: shown.mixed,
    validate: paperRangeValidator(
      {
        ...(min !== undefined ? { min: pointsToPaperMm(min) } : {}),
        ...(max !== undefined ? { max: pointsToPaperMm(max) } : {}),
      },
      'pt',
    ),
    apply: (mm) => {
      const pt = paperMmToPoints(mm)
      return !state.mixed && pt === state.value ? null : onCommit(pt)
    },
  })
  return (
    <FieldInputAdapter
      kind="length"
      numericUnit="pt"
      onNumericCommit={field.commitText}
      aria-label={label}
      disabled={disabled}
      {...(className ? { className } : {})}
      {...(field.error ? { title: field.error } : {})}
      {...field.inputProps}
    />
  )
}
