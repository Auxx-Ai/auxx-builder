import type * as React from 'react'
import { cn } from '../lib/utils'

/**
 * A text field and its addons (a select, a unit, a button) inside one bordered box, styled like
 * `Input`'s default variant (the shadcn InputGroup the number input's docs refer to). The control
 * inside is an `InputGroupInput`; `InputGroupAddon` sits before or after it.
 */
function InputGroup({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="input-group"
      className={cn(
        'flex h-8 w-full min-w-0 items-center rounded-xl border border-primary-200 bg-primary-50 shadow-xs transition-colors dark:border-[#2c313a] dark:bg-[#1e2227]',
        'focus-within:border-blue-500 dark:focus-within:border-blue-500',
        'has-[[aria-invalid=true]]:border-destructive',
        className,
      )}
      {...props}
    />
  )
}

function InputGroupInput({ className, ...props }: React.ComponentProps<'input'>) {
  return (
    <input
      data-slot="input-group-control"
      className={cn(
        'h-full min-w-0 flex-1 rounded-none border-0 bg-transparent px-3 text-base shadow-none outline-hidden placeholder:text-primary-500 disabled:cursor-not-allowed disabled:opacity-50 sm:text-sm dark:text-primary-600',
        className,
      )}
      {...props}
    />
  )
}

function InputGroupAddon({
  className,
  align = 'inline-end',
  ...props
}: React.ComponentProps<'div'> & { align?: 'inline-start' | 'inline-end' }) {
  return (
    <div
      data-slot="input-group-addon"
      data-align={align}
      className={cn(
        'flex h-full shrink-0 items-center',
        align === 'inline-start' ? 'order-first' : 'order-last',
        className,
      )}
      {...props}
    />
  )
}

export { InputGroup, InputGroupAddon, InputGroupInput }
