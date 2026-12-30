import { useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTileWindow } from '../../app-windows/tile-window-context'
import { Input } from '../../ui/components/input'
import { Slider } from '../../ui/components/slider'
import { useCommittedText } from '../../ui/use-committed-text'
import { ActionBarField } from './action-bar-field'

export interface ActionBarSliderFieldProps {
  /** Visible label and accessible name ("Opacity"). */
  label: string
  /** The whole number shown; undefined: Mixed (the input is empty, the slider rests at `max`). */
  value: number | undefined
  min?: number
  max?: number
  step?: number
  /** Shown inside the input after the number and in the bubble over the thumb ("%"). */
  unit?: string
  /** The input's placeholder while `value` is undefined. */
  placeholder?: string
  title?: string
  disabled?: boolean
  /** A changed value: once when a drag is released, on an arrow key, or on Enter or blur. */
  onCommit: (value: number) => void
}

/**
 * A whole number of the action bar as a slider and a typed value in one field (a tool's Opacity).
 * A drag moves only the slider and commits once on release (pointer up anywhere, a key, or blur),
 * so a caller that writes history gets one step per drag; the typed value commits on Enter or blur
 * and Escape restores it. The value shows in a bubble over the thumb while the slider is hovered,
 * focused or dragged; the bar's options row clips what leaves it, so the bubble is drawn in the
 * document body.
 */
export function ActionBarSliderField({
  label,
  value,
  min = 0,
  max = 100,
  step = 1,
  unit = '',
  placeholder,
  title,
  disabled,
  onCommit,
}: ActionBarSliderFieldProps) {
  const [draft, setDraft] = useState<number | null>(null)
  const draftRef = useRef<number | null>(null)
  const track = useRef<HTMLSpanElement>(null)
  /** The bar's window (a popped-out tile's): the bubble is drawn in its body. */
  const tile = useTileWindow()
  const [hovered, setHovered] = useState(false)
  const [focused, setFocused] = useState(false)
  const shown = draft ?? value ?? max
  const commit = (next: number) => {
    if (next !== value) onCommit(next)
  }
  const release = () => {
    const next = draftRef.current
    draftRef.current = null
    setDraft(null)
    if (next !== null) commit(next)
  }
  const mixed = value === undefined && draft === null
  const text = useCommittedText({
    value: mixed ? '' : String(shown),
    apply: (typed) => {
      const trimmed = typed.trim()
      if (!trimmed && value === undefined) return null
      const next = Number(trimmed)
      if (!/^\d+$/.test(trimmed) || next < min || next > max) return `${min} to ${max}`
      commit(next)
      return null
    },
    enter: { preventDefault: true, commit: false, blur: true },
    escape: { preventDefault: true, stopPropagation: true },
    ignoreComposing: true,
  })
  const fraction = (shown - min) / (max - min || 1)
  // The thumb's center (a 12 px thumb), as `Slider` places its fill.
  const rect = hovered || focused || draft !== null ? track.current?.getBoundingClientRect() : null
  return (
    <ActionBarField label={label} title={title} className="action-bar-slider-field">
      {rect &&
        createPortal(
          <span
            aria-hidden
            data-slot="action-bar-slider-bubble"
            className="pointer-events-none fixed z-50 -translate-x-1/2 -translate-y-full rounded-md bg-popover px-1.5 py-0.5 text-xs text-popover-foreground shadow-sm ring-1 ring-border"
            style={{ left: rect.left + 6 + fraction * (rect.width - 12), top: rect.top - 4 }}
          >
            {shown}
            {unit}
          </span>,
          tile.document.body,
        )}
      <span
        ref={track}
        className="action-bar-slider"
        onPointerEnter={() => setHovered(true)}
        onPointerLeave={() => setHovered(false)}
        // A click focuses the slider too: only keyboard focus keeps the bubble up.
        onFocus={(event) => setFocused(event.target.matches(':focus-visible'))}
        onBlur={() => setFocused(false)}
      >
        <Slider
          fraction={fraction}
          aria-label={`${label} slider`}
          aria-valuetext={mixed ? placeholder : `${shown}${unit}`}
          min={min}
          max={max}
          step={step}
          value={shown}
          disabled={disabled}
          onPointerDown={() => tile.window.addEventListener('pointerup', release, { once: true })}
          onChange={(event) => {
            const next = Number(event.currentTarget.value)
            draftRef.current = next
            setDraft(next)
          }}
          onKeyUp={release}
          onBlur={release}
        />
      </span>
      <span className="action-bar-slider-value">
        <Input
          size="sm"
          aria-label={label}
          numericKind="integer"
          inputMode="numeric"
          min={min}
          max={max}
          placeholder={mixed ? placeholder : undefined}
          aria-invalid={!!text.error}
          disabled={disabled}
          {...text.inputProps}
        />
        {unit && !mixed && <span aria-hidden>{unit}</span>}
      </span>
    </ActionBarField>
  )
}
