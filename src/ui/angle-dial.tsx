/**
 * An angle as a dial and a typed value side by side, without a row around it: the PDF fill
 * pattern's Angle. The dial's needle points along the angle (0° along +X, counterclockwise
 * positive, as every angle of the builder); a press or drag on the dial turns it in steps of
 * `snapDeg` (Shift: whole degrees) and writes one edit on release, the arrow keys turn it a step
 * (Shift: 1°) and write on key up. The typed value commits on Enter or blur and may lie outside
 * 0° to 360° within `min` and `max`; the dial writes [0°, 360°). While Mixed the input reads
 * "Mixed" and the dial shows no needle; with no value of its own (`emptyLabel`) the input reads
 * that and shows no needle either, and emptying the input calls `onClear`.
 */
import { type PointerEvent, type KeyboardEvent, useRef, useState } from 'react'
import { FieldInputAdapter } from './field-input-adapter'
import { cn } from './lib/utils'

const MIXED = 'Mixed'

export interface AngleDialProps {
  /** The typed value's name; the dial is "<label> dial". */
  label: string
  /** Degrees; undefined while Mixed. */
  value: number | undefined
  mixed: boolean
  /** The dial's step; default 15°. */
  snapDeg?: number
  /** The typed value's range; default −360° to 360°. */
  min?: number
  max?: number
  disabled?: boolean
  /** Classes of the typed value (default `w-20`). */
  inputClassName?: string
  /** Writes one edit; returns the refusal, if any. */
  onCommit: (degrees: number) => string | null
  /** The input's text with no value and not Mixed (a label rotation's "Auto"); default Mixed. */
  emptyLabel?: string
  /** The input emptied; absent: an empty input writes nothing. */
  onClear?: () => string | null
}

/** `degrees` in [0, 360). */
const normalize = (degrees: number) => ((degrees % 360) + 360) % 360

/** The angle of the pointer about the dial's center, snapped to `step`, in [0, 360). */
function pointerAngle(event: PointerEvent<HTMLElement>, step: number): number {
  const box = event.currentTarget.getBoundingClientRect()
  const dx = event.clientX - (box.left + box.width / 2)
  // Screen y runs down; the builder's angles turn counterclockwise from +X.
  const dy = box.top + box.height / 2 - event.clientY
  const raw = (Math.atan2(dy, dx) * 180) / Math.PI
  return normalize(Math.round(raw / step) * step)
}

export function AngleDial({
  label,
  value,
  mixed,
  snapDeg = 15,
  min = -360,
  max = 360,
  disabled,
  inputClassName,
  onCommit,
  emptyLabel,
  onClear,
}: AngleDialProps) {
  const [draft, setDraft] = useState<number | null>(null)
  const draftRef = useRef<number | null>(null)
  const shown = draft ?? (mixed ? undefined : value)
  const empty = mixed ? MIXED : (emptyLabel ?? MIXED)
  const write = (next: number) => {
    if (!mixed && next === value) return null
    return onCommit(next)
  }
  const move = (next: number) => {
    draftRef.current = next
    setDraft(next)
  }
  const release = () => {
    const next = draftRef.current
    draftRef.current = null
    setDraft(null)
    if (next !== null) write(next)
  }
  const step = (event: { shiftKey: boolean }) => (event.shiftKey ? 1 : snapDeg)
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const direction =
      event.key === 'ArrowRight' || event.key === 'ArrowUp'
        ? 1
        : event.key === 'ArrowLeft' || event.key === 'ArrowDown'
          ? -1
          : 0
    if (!direction) return
    event.preventDefault()
    move(normalize((draftRef.current ?? shown ?? 0) + direction * step(event)))
  }
  // The needle in the dial's 20 × 20 box, from the center to near the rim.
  const radians = shown === undefined ? 0 : (shown * Math.PI) / 180
  const tip = { x: 10 + 7 * Math.cos(radians), y: 10 - 7 * Math.sin(radians) }
  return (
    <div className="flex w-full min-w-0 items-center gap-2">
      <div
        role="slider"
        tabIndex={disabled ? -1 : 0}
        aria-label={`${label} dial`}
        aria-valuemin={0}
        aria-valuemax={360}
        aria-valuenow={shown === undefined ? undefined : normalize(shown)}
        aria-valuetext={shown === undefined ? empty : `${shown}°`}
        aria-disabled={disabled || undefined}
        data-slot="angle-dial"
        className={cn(
          'relative size-7 shrink-0 cursor-pointer touch-none rounded-full border border-input bg-primary-50 outline-none dark:bg-transparent',
          'hover:border-primary-300 focus-visible:border-info',
          disabled && 'pointer-events-none opacity-50',
        )}
        onPointerDown={(event) => {
          if (disabled || event.button !== 0) return
          event.currentTarget.setPointerCapture(event.pointerId)
          event.currentTarget.focus()
          move(pointerAngle(event, step(event)))
        }}
        onPointerMove={(event) => {
          if (draftRef.current === null || !event.currentTarget.hasPointerCapture(event.pointerId))
            return
          move(pointerAngle(event, step(event)))
        }}
        onPointerUp={release}
        onPointerCancel={release}
        onKeyDown={onKeyDown}
        onKeyUp={release}
        onBlur={release}
      >
        <svg aria-hidden="true" viewBox="0 0 20 20" className="absolute inset-0 size-full">
          {shown !== undefined && (
            <line
              x1={10}
              y1={10}
              x2={tip.x}
              y2={tip.y}
              stroke="var(--info)"
              strokeWidth={1.5}
              strokeLinecap="round"
            />
          )}
          <circle cx={10} cy={10} r={1.5} fill="var(--info)" />
        </svg>
      </div>
      <FieldInputAdapter
        kind="number"
        aria-label={label}
        className={cn('w-20 shrink-0', inputClassName)}
        value={shown}
        {...(shown === undefined ? { placeholder: empty } : {})}
        min={min}
        max={max}
        step={snapDeg}
        unit="°"
        disabled={disabled}
        onValueChange={(next) => (next === undefined ? onClear?.() : write(next))}
      />
    </div>
  )
}
