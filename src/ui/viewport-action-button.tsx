import type { ComponentProps } from 'react'
import { cn } from './lib/utils'

/** Compact canvas action, shared by measurement helpers and section markers. */
export function ViewportActionButton({
  label,
  variant = 'default',
  className,
  children,
  onPointerDown,
  onClick,
  ...props
}: Omit<ComponentProps<'button'>, 'aria-label' | 'title'> & {
  label: string
  variant?: 'default' | 'warning' | 'error' | 'info'
}) {
  return (
    <button
      type="button"
      {...props}
      className={cn('viewport-action-button', `viewport-action-button-${variant}`, className)}
      aria-label={label}
      title={label}
      onPointerDown={(event) => {
        event.stopPropagation()
        onPointerDown?.(event)
      }}
      onClick={(event) => {
        event.stopPropagation()
        onClick?.(event)
      }}
    >
      {children}
    </button>
  )
}
