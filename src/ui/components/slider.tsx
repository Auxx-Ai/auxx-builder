import type { CSSProperties, ComponentProps, ReactNode } from 'react'
import { cn } from '../lib/utils'

export interface SliderProps extends Omit<ComponentProps<'input'>, 'type'> {
  /** Where the thumb sits along the track, 0 to 1: the fill and the bubble end here. */
  fraction: number
  /** Shown over the thumb while the slider is hovered, focused or dragged ("40%"). */
  bubble?: ReactNode
  /** The bubble's `data-slot`, for tests. */
  bubbleSlot?: string
  /** Classes of the wrapper (the input fills it). */
  wrapperClassName?: string
}

/**
 * A native range input with the builder's look: a 4 px track filled up to a 12 px thumb, and an
 * optional value bubble over the thumb. Every input prop and handler passes through, so a caller
 * may own the pointer drag (the lift's Platform position previews through pointer capture).
 */
export function Slider({
  fraction,
  bubble,
  bubbleSlot,
  wrapperClassName,
  className,
  ...props
}: SliderProps) {
  const clamped = Math.min(1, Math.max(0, fraction))
  return (
    <div
      className={cn('group/slider relative flex min-w-0 flex-1 items-center', wrapperClassName)}
      // The thumb's center along the track (a 12 px thumb): the bubble and the fill end here.
      style={{ '--fill': `calc(6px + ${clamped} * (100% - 12px))` } as CSSProperties}
    >
      {bubble !== undefined && (
        <span
          aria-hidden
          data-slot={bubbleSlot}
          className="pointer-events-none absolute bottom-full z-30 mb-0.5 -translate-x-1/2 rounded-md bg-popover px-1 text-xs text-popover-foreground opacity-0 shadow-sm transition-opacity group-hover/slider:opacity-100 group-focus-within/slider:opacity-100"
          style={{ left: 'var(--fill)' }}
        >
          {bubble}
        </span>
      )}
      <input
        // A finger drags the thumb instead of scrolling the panel.
        className={cn(
          'h-3 w-full cursor-pointer touch-none appearance-none bg-transparent disabled:cursor-default disabled:opacity-50',
          '[&::-webkit-slider-runnable-track]:h-1 [&::-webkit-slider-runnable-track]:rounded-full [&::-webkit-slider-runnable-track]:bg-[linear-gradient(to_right,var(--info)_var(--fill),var(--input)_var(--fill))]',
          '[&::-webkit-slider-thumb]:-mt-1 [&::-webkit-slider-thumb]:size-3 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-(--info)',
          '[&::-moz-range-track]:h-1 [&::-moz-range-track]:rounded-full [&::-moz-range-track]:bg-[linear-gradient(to_right,var(--info)_var(--fill),var(--input)_var(--fill))]',
          '[&::-moz-range-thumb]:size-3 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-0 [&::-moz-range-thumb]:bg-(--info)',
          // Focus shows as a ring on the thumb, not a box around the whole input.
          'outline-none focus-visible:[&::-webkit-slider-thumb]:ring-2 focus-visible:[&::-webkit-slider-thumb]:ring-info/40 focus-visible:[&::-moz-range-thumb]:ring-2 focus-visible:[&::-moz-range-thumb]:ring-info/40',
          className,
        )}
        type="range"
        {...props}
      />
    </div>
  )
}
