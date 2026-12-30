import { Check, Minus } from 'lucide-react'
import type * as React from 'react'
import { cn } from '../lib/utils'

/**
 * The look of `Checkbox` (`./checkbox.tsx`), kept the same: a row's checkbox is drawn without the
 * Radix parts (views built when shown: a large design's sidebar mounted a Radix checkbox with its
 * providers on each of about 1,000 rows in one commit).
 */
const ROW_CHECKBOX_CLASS =
  'peer h-4 w-4 shrink-0 rounded-sm border border-primary-300 shadow-sm focus-visible:outline-hidden focus-visible:border-blue-500 focus-visible:data-[state=checked]:border-blue-300 focus-visible:data-[state=indeterminate]:border-blue-300 disabled:cursor-not-allowed disabled:opacity-50 data-[state=checked]:bg-info data-[state=checked]:text-primary-foreground data-[state=checked]:dark:text-white data-[state=checked]:border-blue-800 data-[state=indeterminate]:bg-info data-[state=indeterminate]:text-primary-foreground data-[state=indeterminate]:dark:text-white data-[state=indeterminate]:border-blue-800'

export type RowCheckedState = boolean | 'indeterminate'

/** The state a click asks for, as Radix's checkbox: a mixed box checks, others flip. */
export function nextRowChecked(checked: RowCheckedState): boolean {
  return checked === 'indeterminate' ? true : !checked
}

/**
 * A tree row's checkbox: a `role="checkbox"` button with the attributes and keys of Radix's
 * (`aria-checked` `mixed` when indeterminate, `data-state`, Space toggles, Enter does not), and
 * `onCheckedChange` after `onClick` unless that prevented the default.
 */
export function RowCheckbox({
  checked,
  disabled,
  onCheckedChange,
  onClick,
  onKeyDown,
  className,
  ...props
}: Omit<React.ComponentProps<'button'>, 'onChange'> & {
  checked: RowCheckedState
  onCheckedChange?: (checked: boolean) => void
}) {
  const state = checked === 'indeterminate' ? 'indeterminate' : checked ? 'checked' : 'unchecked'
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked === 'indeterminate' ? 'mixed' : checked}
      data-state={state}
      data-disabled={disabled ? '' : undefined}
      data-slot="checkbox"
      disabled={disabled}
      className={cn(ROW_CHECKBOX_CLASS, className)}
      {...props}
      onKeyDown={(event) => {
        onKeyDown?.(event)
        // WAI-ARIA: a checkbox does not toggle on Enter.
        if (event.key === 'Enter') event.preventDefault()
      }}
      onClick={(event) => {
        onClick?.(event)
        if (!event.defaultPrevented) onCheckedChange?.(nextRowChecked(checked))
      }}
    >
      {state !== 'unchecked' && (
        <span
          data-state={state}
          className="pointer-events-none flex items-center justify-center text-current"
        >
          {checked === 'indeterminate' ? (
            <Minus className="size-2.5!" strokeWidth={4} />
          ) : (
            <Check className="size-2.5!" strokeWidth={4} />
          )}
        </span>
      )}
    </button>
  )
}
