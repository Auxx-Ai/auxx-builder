/**
 * A percentage as a slider and a typed value side by side, without a row around it: the PDF
 * Inspector's `PdfPercentSliderField` and the color popover's opacity. The shared `NumberSlider`
 * from 0 to 100 (one edit on release, the typed value on Enter or blur); while Mixed the input
 * reads "Mixed" and the slider rests at 100%.
 */
import { NumberSlider } from '../number-slider'

export interface PercentSliderProps {
  /** The typed value's name; the slider is "<label> slider". */
  label: string
  /** 0 to 100; undefined while Mixed. */
  value: number | undefined
  mixed: boolean
  disabled?: boolean
  /** Writes one edit; returns the refusal, if any. */
  onCommit: (percent: number) => string | null
  /** After the number in the input and the bubble; default `%` (empty for a plain 0 to 100 value). */
  unit?: string
  /** The lowest percentage; default 0. */
  min?: number
}

export function PercentSlider({ unit = '%', min = 0, ...props }: PercentSliderProps) {
  return (
    <NumberSlider
      {...props}
      min={min}
      max={100}
      step={1}
      inputStep={5}
      integer
      {...(unit ? { unit } : {})}
    />
  )
}
