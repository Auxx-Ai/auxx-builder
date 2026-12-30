import type * as React from 'react'
import { cn } from '../lib/utils'

/** The flush button segments alone, for a strip of its own (`DialogSidebarPane`'s `actions`). */
const TILE_TOOLBAR_SEGMENTS_CLASS = cn(
  '[&_button]:h-full [&_button]:rounded-none [&_button]:border-0 [&_button]:border-l [&_button]:border-border',
  '[&_button]:bg-transparent [&_button]:bg-none [&_button]:px-2.5 [&_button]:text-foreground [&_button]:shadow-none [&_button]:inset-shadow-none',
  '[&_button:hover]:bg-accent [&_button[aria-pressed=true]]:bg-accent [&_button[aria-checked=true]]:bg-accent [&_button[data-state=open]]:bg-accent',
)

/**
 * The toolbar row, as a tile's header (the grids' `GridToolbar`, the Estimator tiles'): one
 * bordered strip whose controls fill its height as flush segments split by a left border, a
 * search taking what the buttons leave. It stays in view when its content scrolls sideways.
 */
const TILE_TOOLBAR_CLASS = cn(
  'sticky left-0 z-[1] flex h-[30px] shrink-0 items-stretch in-data-[pointer-kind=touch]:h-11 border-b border-border bg-background text-xs',
  // A finger's least height is the strip's, not the button's: it would hang below the strip.
  '[&_button]:min-h-0!',
  TILE_TOOLBAR_SEGMENTS_CLASS,
)

function TileToolbar({ className, ...props }: React.ComponentProps<'header'>) {
  return (
    <header data-slot="tile-toolbar" className={cn(TILE_TOOLBAR_CLASS, className)} {...props} />
  )
}

/** A segment of text (a total, a state, a settings line): a button segment's padding and rule. */
const TILE_TOOLBAR_TEXT_CLASS =
  'flex shrink-0 items-center whitespace-nowrap border-l border-border px-2.5'

/**
 * The toolbar's title: its first segment. A strip in a rounded corner (the estimator's document
 * bar, a tile in the panel's top-left) starts with it, so no flush, filled segment meets the curve.
 */
function TileToolbarTitle({ className, ...props }: React.ComponentProps<'h2'>) {
  return (
    <h2
      className={cn('m-0! flex shrink-0 items-center px-3 text-xs font-semibold', className)}
      {...props}
    />
  )
}

export { TILE_TOOLBAR_SEGMENTS_CLASS, TILE_TOOLBAR_TEXT_CLASS, TileToolbar, TileToolbarTitle }
