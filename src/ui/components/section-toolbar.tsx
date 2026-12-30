import { Search } from 'lucide-react'
import type * as React from 'react'
import { cn } from '../lib/utils'
import { TILE_TOOLBAR_SEGMENTS_CLASS } from './tile-toolbar'
import { SearchClearButton } from './search-clear'

/**
 * A sidebar section's pinned strips: `SectionRow`'s `toolbar` sits between its header and its rows
 * and its `footer` under them, both outside the rows' scroll, so the scroll shadow starts below the
 * toolbar and ends above the footer. A strip is the tile header's look (`TileToolbar`) a row high:
 * flush square segments split by a left border, the pressed or open one filled, a search taking
 * the room the buttons leave. `PressedButtons` inside a strip draw as segments (`gap-0`).
 */
const SECTION_STRIP_CLASS = cn(
  'flex h-7 shrink-0 items-stretch bg-background text-xs',
  TILE_TOOLBAR_SEGMENTS_CLASS,
)

/** The strip under a section's header: its search and filters. */
function SectionToolbar({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="section-toolbar"
      className={cn(SECTION_STRIP_CLASS, 'border-y border-border', className)}
      {...props}
    />
  )
}

/** The strip under a section's rows: its count, status or closing actions. */
function SectionFooter({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="section-footer"
      className={cn(SECTION_STRIP_CLASS, 'border-t border-border', className)}
      {...props}
    />
  )
}

/**
 * A strip's search field: a borderless input after a search icon, taking the room the segments
 * leave, with its clear button. Give it an `aria-label`. A `div`, not a `label`: the app's global `label` rule
 * (`src/app/styles.css`) would push the input down.
 */
function SectionToolbarSearch({ className, ...props }: React.ComponentProps<'input'>) {
  return (
    <div
      data-slot="section-toolbar-search"
      className="flex min-w-0 flex-1 items-center gap-1.5 pl-3 text-muted-foreground focus-within:text-foreground"
    >
      <Search aria-hidden className="size-3 shrink-0" />
      <input
        className={cn(
          'm-0 h-full min-w-0 flex-1 border-0 bg-transparent p-0 pr-1 text-xs text-foreground shadow-none outline-hidden placeholder:text-muted-foreground',
          className,
        )}
        {...props}
      />
      <SearchClearButton value={props.disabled ? '' : props.value} />
    </div>
  )
}

export { SectionFooter, SectionToolbar, SectionToolbarSearch }
