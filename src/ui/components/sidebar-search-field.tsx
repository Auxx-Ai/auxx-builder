import type { ComponentProps } from 'react'
import { Input } from './input'
import { cn } from '../lib/utils'
import { SearchClearButton } from './search-clear'

/**
 * The sidebar header holding a search field (the PDF sidebar's, the builder's Objects panel, the
 * Estimator's guide sidebar): with `headerSize="sm"`, a ring inside the header while the field has
 * the focus (the field's own is off, `transparent`), its top corners the panel's (`--radius-lg`
 * inside its 1 px border), which clips the header.
 */
export const SIDEBAR_SEARCH_HEADER_CLASS =
  'rounded-t-[calc(var(--radius-lg,8px)-1px)] has-[input:focus-visible]:ring-1 has-[input:focus-visible]:ring-inset has-[input:focus-visible]:ring-blue-500'

/** The field's small buttons: 20 px, so the text keeps room in a 240 px panel. */
export const SIDEBAR_FIELD_BUTTON_CLASS = 'size-5 rounded-sm [&_svg]:size-3.5'

/** A pressed field toggle (Match case, Whole word, a filter): the selection blue, clear at a glance. */
export const SIDEBAR_FIELD_TOGGLE_ON_CLASS =
  'bg-blue-500/15 text-blue-600 hover:bg-blue-500/25 hover:text-blue-600 dark:text-blue-400 dark:hover:text-blue-400'

/**
 * The borderless search field filling a sidebar header's row (`SIDEBAR_SEARCH_HEADER_CLASS`); its
 * clear button comes with it and its other buttons follow in the row with
 * `SIDEBAR_FIELD_BUTTON_CLASS`.
 */
export function SidebarSearchField({ className, ...props }: ComponentProps<typeof Input>) {
  return (
    <>
      <Input
        variant="transparent"
        size="sm"
        className={cn('h-full min-w-0 flex-1 rounded-none', className)}
        {...props}
      />
      <SearchClearButton value={props.disabled ? '' : props.value} />
    </>
  )
}
