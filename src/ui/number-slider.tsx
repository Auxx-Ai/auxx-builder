/**
 * A number as a slider and a typed value side by side, without a row around it: the color
 * popover's opacity (`PercentSlider`) and the PDF fill pattern's Spacing. A history without
 * previews is assumed, so a drag moves only the slider and writes one edit on release (pointer up
 * anywhere, a key, or blur); the typed value commits on Enter or blur. While Mixed the input
 * reads "Mixed" and the slider rests at `mixedAt` (default `max`).
 *
 * Auto (ES7): with `autoValue` and `onClear`, a `null` value is "not set". The typed value is empty
 * with the placeholder "Auto" and the slider rests at `autoValue` (what Auto draws now, so a drag
 * starts from what is on screen); typing or dragging commits a number through `onCommit`, and
 * clearing the typed value commits Auto through `onClear`. Without them the slider is as before.
 *
 * Live drags: `onDraft` hears the dragged value on every step, and null once the release has
 * committed, so a scene can follow the drag without an edit per step. With `typedMax` a larger
 * value can be typed than the slider reaches; the slider then rests at its end.
 *
 * A paper length slider is `PaperNumberSlider`, which passes `formatText` and `renderInput`; this
 * file stays free of the design model (the color popover's percent slider is loaded by the
 * Estimator).
 */
import { type ReactNode, useRef, useState } from 'react'
import { ownerWindow } from '../app-windows/owner'
import { Slider } from './components/slider'
import { FieldInputAdapter } from './field-input-adapter'
import { cn } from './lib/utils'

const MIXED = 'Mixed'
/** The placeholder of an unset value in Auto mode. */
export const NUMBER_SLIDER_AUTO = 'Auto'

export interface NumberSliderProps {
  /** The typed value's name; the slider is "<label> slider". */
  label: string
  /** Undefined while Mixed; null is Auto (only with `autoValue` and `onClear`). */
  value: number | null | undefined
  mixed: boolean
  min: number
  max: number
  /** The typed value's maximum, above the slider's `max` (default `max`). */
  typedMax?: number
  /** The slider's step. */
  step: number
  /** The input's arrow step; default `step`. */
  inputStep?: number
  /** After the number in the input and the bubble ("mm", "%"). */
  unit?: string
  integer?: boolean
  /** Where the slider rests while Mixed; default `max`. */
  mixedAt?: number
  disabled?: boolean
  /** Classes of the typed value (default `w-20`). */
  inputClassName?: string
  /** Writes one edit; returns the refusal, if any. */
  onCommit: (value: number) => string | null
  /** Each step of a drag, uncommitted; null after the release's commit, refused or not. */
  onDraft?: (value: number | null) => void
  /**
   * Auto mode (ES7): where the slider rests while the value is Auto (`null`), the value Auto draws
   * now. Needs `onClear`.
   */
  autoValue?: number
  /** Auto mode: clearing the typed value writes Auto; returns the refusal, if any. */
  onClear?: () => string | null
  /** The bubble's and the value text's own format (a paper slider); `unit` is then not shown. */
  formatText?: (value: number) => string
  /** Replaces the typed number box (a paper slider's length field). */
  renderInput?: (input: NumberSliderInput) => ReactNode
}

/** What `renderInput` gets: the typed value's state and its commit. */
export interface NumberSliderInput {
  value: number | undefined
  mixed: boolean
  placeholder?: string
  className: string
  apply: (next: number) => string | null
}

/** What the slider and the typed value show (exported for tests). */
export function numberSliderView(
  props: Pick<NumberSliderProps, 'value' | 'mixed' | 'max' | 'mixedAt' | 'autoValue' | 'unit'>,
  draft: number | null,
): {
  /** The slider's position. */
  shown: number
  /** The typed value; undefined shows the placeholder. */
  input: number | undefined
  placeholder?: string
  /** The slider's bubble and value text. */
  text: string
  valueText: string
} {
  const { value, mixed, max, mixedAt = max, autoValue, unit } = props
  const auto = !mixed && value === null && autoValue !== undefined
  const rest = mixed ? mixedAt : auto ? autoValue : (value ?? mixedAt)
  const shown = draft ?? rest
  // Auto's size need not fall on a step: shown to two decimals.
  const text = `${draft === null && auto ? Number(shown.toFixed(2)) : shown}${unit ?? ''}`
  if (draft === null && mixed)
    return { shown, input: undefined, placeholder: MIXED, text, valueText: MIXED }
  if (draft === null && auto)
    return {
      shown,
      input: undefined,
      placeholder: NUMBER_SLIDER_AUTO,
      text,
      valueText: NUMBER_SLIDER_AUTO,
    }
  return { shown, input: shown, text, valueText: text }
}

/** Ends a drag: commits its value, then `onDraft(null)`; without a drag nothing happens. */
export function releaseNumberSlider(
  draft: number | null,
  write: (value: number) => unknown,
  onDraft?: (value: number | null) => void,
): void {
  if (draft === null) return
  try {
    write(draft)
  } finally {
    onDraft?.(null)
  }
}

export function NumberSlider({
  label,
  value,
  mixed,
  min,
  max,
  typedMax = max,
  step,
  inputStep = step,
  unit,
  integer,
  mixedAt = max,
  disabled,
  inputClassName,
  onCommit,
  onDraft,
  autoValue,
  onClear,
  formatText,
  renderInput,
}: NumberSliderProps) {
  const [draft, setDraft] = useState<number | null>(null)
  const draftRef = useRef<number | null>(null)
  const view = numberSliderView(
    { value, mixed, max, mixedAt, autoValue, unit: formatText ? undefined : unit },
    draft,
  )
  const { shown } = view
  const text = formatText ? formatText(shown) : view.text
  const write = (next: number) => {
    if (!mixed && next === value) return null
    return onCommit(next)
  }
  // An emptied typed value: Auto when the slider takes it and the value is set (never from Mixed,
  // whose empty field blurs as empty too).
  const clear = () => (onClear && !mixed && value !== null ? onClear() : undefined)
  const release = () => {
    const next = draftRef.current
    draftRef.current = null
    setDraft(null)
    releaseNumberSlider(next, write, onDraft)
  }
  return (
    <div className="flex w-full min-w-0 items-center gap-2">
      <Slider
        fraction={max > min ? (shown - min) / (max - min) : 0}
        bubble={text}
        aria-label={`${label} slider`}
        aria-valuetext={view.valueText === view.text ? text : view.valueText}
        min={min}
        max={max}
        step={step}
        value={Math.min(max, Math.max(min, shown))}
        disabled={disabled}
        onPointerDown={(event) =>
          ownerWindow(event.currentTarget).addEventListener('pointerup', release, { once: true })
        }
        onChange={(event) => {
          const next = Number(event.currentTarget.value)
          draftRef.current = next
          setDraft(next)
          onDraft?.(next)
        }}
        onKeyUp={release}
        onBlur={release}
      />
      {renderInput ? (
        renderInput({
          value: view.input,
          mixed,
          ...(view.placeholder ? { placeholder: view.placeholder } : {}),
          className: cn('w-20 shrink-0', inputClassName),
          apply: (next) => write(next) ?? null,
        })
      ) : (
        <FieldInputAdapter
          kind="number"
          aria-label={label}
          className={cn('w-20 shrink-0', inputClassName)}
          value={view.input}
          {...(view.placeholder ? { placeholder: view.placeholder } : {})}
          min={min}
          max={typedMax}
          step={inputStep}
          {...(unit ? { unit } : {})}
          {...(integer ? { integer } : {})}
          disabled={disabled}
          onValueChange={(next) => (next === undefined ? clear() : write(next))}
        />
      )}
    </div>
  )
}
