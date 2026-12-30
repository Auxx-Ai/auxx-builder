import type * as React from 'react'
import { cn } from '../lib/utils'
import './progress-bar.css'

/**
 * A progress bar: determinate with `value` from 0 to 1, indeterminate without one. The
 * indeterminate stripe moves by a CSS transform, on the compositor, so it keeps moving while the
 * main thread is busy.
 *
 * `size="thin"` is the activity indicator's 2 px edge bar (no track, no rounding); the default is
 * the dialogs' 4 px rounded bar on a muted track.
 */
export interface ProgressBarProps extends Omit<React.ComponentProps<'div'>, 'children'> {
  /** Done share from 0 to 1; null or absent: indeterminate. */
  value?: number | null
  /** The accessible name. */
  label: string
  size?: 'default' | 'thin'
}

export function ProgressBar({
  value,
  label,
  size = 'default',
  className,
  ...props
}: ProgressBarProps) {
  const determinate = typeof value === 'number' && Number.isFinite(value)
  const fraction = determinate ? Math.max(0, Math.min(1, value)) : 0
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={determinate ? 0 : undefined}
      aria-valuemax={determinate ? 100 : undefined}
      aria-valuenow={determinate ? Math.floor(fraction * 100) : undefined}
      data-progress-bar={size}
      data-indeterminate={determinate ? undefined : ''}
      className={cn(
        'progress-bar relative overflow-hidden',
        size === 'thin' ? 'h-0.5' : 'h-1 rounded-full bg-muted',
        className,
      )}
      {...props}
    >
      <div
        className={cn(
          'progress-bar-fill absolute inset-y-0 left-0 w-full bg-info',
          size === 'default' && 'rounded-full',
        )}
        style={determinate ? { transform: `scaleX(${fraction})` } : undefined}
      />
    </div>
  )
}
