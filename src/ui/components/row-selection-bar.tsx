import { X } from 'lucide-react'
import type { ReactNode } from 'react'
import { IconButton } from './icon-button'

/**
 * The bar of a list with checked rows (`TreeRow` `selectable`): the count, the actions on every
 * checked row (`children`) and Clear selection. It sits over the foot of the list, not in its
 * flow, so checking a row moves nothing: its parent is `relative` and the list keeps its foot free.
 */
export function RowSelectionBar({
  label,
  count,
  onClear,
  children,
}: {
  /** The toolbar's accessible name ("Selected documents"). */
  label: string
  count: number
  onClear: () => void
  children: ReactNode
}) {
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-3 z-10 flex justify-center px-4">
      <div
        role="toolbar"
        aria-label={label}
        className="pointer-events-auto flex items-center gap-1 rounded-xl border bg-background py-1 pr-1 pl-3 shadow-md"
      >
        <span className="mr-1 whitespace-nowrap text-sm text-muted-foreground" aria-live="polite">
          {count}
          <span className="max-sm:sr-only"> selected</span>
        </span>
        {children}
        <IconButton label="Clear selection" onClick={onClear}>
          <X />
        </IconButton>
      </div>
    </div>
  )
}
