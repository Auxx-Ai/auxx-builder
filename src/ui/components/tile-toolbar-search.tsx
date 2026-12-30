import { cn } from '../lib/utils'
import { InputGroup, InputGroupInput } from './input-group'
import { SearchClearButton } from './search-clear'

export interface TileToolbarSearchProps {
  value: string
  onChange(value: string): void
  placeholder?: string
  /** The field's accessible name; "Search" when absent. */
  label?: string
  className?: string
}

/**
 * The search segment of a `TileToolbar` (the grids' `GridToolbar`, Visibility/Graphics): a
 * borderless field with the strip's left rule and its ×, taking what the buttons leave down to a
 * least width (`.grid-toolbar-search` inside `ToolbarScroll`).
 */
export function TileToolbarSearch({
  value,
  onChange,
  placeholder = 'Search',
  label = 'Search',
  className,
}: TileToolbarSearchProps) {
  return (
    <InputGroup
      className={cn(
        'grid-toolbar-search h-full min-w-32 flex-1 rounded-none border-0 border-l border-border bg-transparent shadow-none focus-within:border-border dark:focus-within:border-border dark:border-border dark:bg-transparent',
        className,
      )}
    >
      <InputGroupInput
        type="search"
        aria-label={label}
        className="px-2 text-xs sm:text-xs"
        placeholder={placeholder}
        value={value}
        onChange={(event) => onChange(event.currentTarget.value)}
      />
      <SearchClearButton value={value} />
    </InputGroup>
  )
}
