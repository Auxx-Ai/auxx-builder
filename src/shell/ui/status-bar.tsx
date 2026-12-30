import type { ComponentProps } from 'react'
import { SimpleTooltip } from '../../ui/components/tooltip'
import { cn } from '../../ui/lib/utils'
import './status-bar.css'

/**
 * The parts of the canvas status bar (`footer.canvas-status`, app/styles.css): small text items
 * ruled apart, each filling the bar's height. `StatusBarItem` is a button (an action or a menu
 * trigger), `StatusBarText` plain text in the same box.
 */

/** A run of items; `end` (the right side) rules its items on their left instead of their right. */
export function StatusBarGroup({
  side = 'start',
  className,
  ...props
}: ComponentProps<'div'> & { side?: 'start' | 'end' }) {
  return <div className={cn('status-bar-group', className)} data-side={side} {...props} />
}

export interface StatusBarItemProps extends ComponentProps<'button'> {
  tooltip?: string
  /** Why the item is unavailable: replaces the tooltip and, unless `disabled` is given, disables it. */
  disabledReason?: string
}

/** A status bar button: hover fills its whole box. Works as a menu trigger (`asChild`). */
export function StatusBarItem({
  tooltip,
  disabledReason,
  disabled = !!disabledReason,
  className,
  type = 'button',
  ...props
}: StatusBarItemProps) {
  const button = (
    <button
      type={type}
      className={cn('status-bar-item', className)}
      disabled={disabled}
      {...props}
    />
  )
  const content = disabledReason ?? tooltip
  if (!content) return button
  return (
    <SimpleTooltip content={content} allowInteraction>
      {/* A disabled button gets no pointer events: the span keeps its tooltip. */}
      {disabled ? <span className="inline-flex">{button}</span> : button}
    </SimpleTooltip>
  )
}

/** Status bar text without an action. */
export function StatusBarText({ className, ...props }: ComponentProps<'span'>) {
  return <span className={cn('status-bar-item', className)} {...props} />
}
