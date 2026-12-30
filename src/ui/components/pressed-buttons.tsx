import type { ReactNode } from 'react'
import { cn } from '../lib/utils'

/**
 * A small one-of-a-few switch for a sidebar section's toolbar line: text buttons in a labelled
 * group, the chosen one pressed (`aria-pressed`) and filled. Lighter than `RadioTab`, it fits on
 * one line beside a search field or a chip. First the PDF Takeoff section's This page / All pages
 * (now in its Filter popover, `conditions-filters.tsx`); the Estimator's Cost book section's Items /
 * Assemblies too. `children` follow the buttons inside the group.
 */
export function PressedButtons<T extends string>({
  label,
  options,
  value,
  onValueChange,
  className,
  children,
}: {
  /** The group's accessible name. */
  label: string
  /** `disabledReason`: the button stays in the row, disabled, and says why on hover. */
  options: readonly { value: T; label: ReactNode; disabledReason?: string }[]
  value: T
  onValueChange: (value: T) => void
  className?: string
  children?: ReactNode
}) {
  return (
    <div
      className={cn('flex shrink-0 items-center gap-1', className)}
      role="group"
      aria-label={label}
    >
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={value === option.value}
          disabled={!!option.disabledReason}
          title={option.disabledReason}
          className={cn(
            'rounded px-2 py-0.5 hover:bg-accent disabled:text-muted-foreground disabled:opacity-60 disabled:hover:bg-transparent',
            value === option.value && 'bg-accent font-medium text-foreground',
          )}
          onClick={() => onValueChange(option.value)}
        >
          {option.label}
        </button>
      ))}
      {children}
    </div>
  )
}
