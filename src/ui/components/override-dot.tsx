import type { ComponentProps } from 'react'
import { RotateCcw } from 'lucide-react'
import { cn } from '../lib/utils'
import { IconButton } from './icon-button'

/** How many of the edited items carry their own value of a field. */
export type OverrideState = 'none' | 'some' | 'all'

/**
 * The override marker of a field row, as a button. While the value follows its source (`from`:
 * the type, the default, the line…) it is a faint outlined dot whose tooltip names the source; it
 * does nothing, but stays enabled (`aria-disabled`) so the tooltip shows. While some or all items
 * override the value it is a hollow or filled info dot that turns into ↺ on hover or focus and
 * resets the field ("Reset <label> to <from>"). A row whose source is not a default (a value row:
 * a parameter, a formula, a reference line) gives its own `tooltip` and `name`.
 */
export function OverrideDot({
  state,
  label,
  from = 'type',
  tooltip: ownTooltip,
  name,
  onReset,
  disabled,
  className,
  interactive = false,
  ...triggerProps
}: {
  state: OverrideState
  /** The field's name in the reset button's accessible name, e.g. "Line weight". */
  label: string
  /** What the value follows when not overridden: "type", "default", "line", "edge"… */
  from?: string
  /** The tooltip in place of the `from` sentences ("Follows Width. Click to make it a plain value."). */
  tooltip?: string
  /** The accessible name in place of "Reset <label> to <from>" ("Make End a plain value"). */
  name?: string
  onReset: () => void
  /** The reset is unavailable (a locked item, the editor busy); the tooltip still shows. */
  disabled?: boolean
  className?: string
  /** A source picker may open even while the value follows its default. */
  interactive?: boolean
} & Omit<ComponentProps<typeof IconButton>, 'label' | 'tooltip'>) {
  const following = state === 'none'
  const inert = (!interactive && following) || disabled
  const tooltip =
    ownTooltip ??
    (following
      ? `Uses the ${from}`
      : state === 'some'
        ? `Some items override the ${from}. Click to reset them.`
        : `Overrides the ${from}. Click to reset.`)
  return (
    <IconButton
      {...triggerProps}
      data-slot="field-row-override"
      data-override-state={state}
      label={name ?? (following ? `${label} uses the ${from}` : `Reset ${label} to ${from}`)}
      tooltip={tooltip}
      size="icon-xs"
      aria-disabled={inert || undefined}
      onClick={(event) => {
        if (inert) return
        if (triggerProps.onClick) triggerProps.onClick(event)
        else onReset()
      }}
      className={cn(
        'group/override size-3.5 rounded-full',
        inert ? 'cursor-default hover:bg-transparent' : 'hover:bg-accent',
        className,
      )}
    >
      <span
        aria-hidden
        className={cn(
          'field-override-mark size-1.5 shrink-0 rounded-full',
          following
            ? 'border border-muted-foreground/50'
            : state === 'some'
              ? 'border border-info'
              : 'bg-info',
          !inert && 'group-hover/override:hidden group-focus-visible/override:hidden',
        )}
      />
      {!inert && (
        <RotateCcw
          aria-hidden
          className="hidden size-2.5! group-hover/override:block group-focus-visible/override:block"
        />
      )}
    </IconButton>
  )
}
