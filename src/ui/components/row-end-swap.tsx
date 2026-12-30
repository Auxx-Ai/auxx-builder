import type { ReactNode } from 'react'
import { cn } from '../lib/utils'
import { ROW_REVEAL_CLASS, TreeRowOverlayOff } from './tree-row'

/** Gone while the `group/tree-row` around it shows its controls (`ROW_REVEAL_CLASS`'s other half). */
const ROW_CONCEAL_CLASS =
  'group-hover/tree-row:opacity-0 group-has-[:focus-visible]/tree-row:opacity-0 group-has-[[data-row-menu][data-state=open]]/tree-row:opacity-0 [@media(hover:none)]:sr-only'

/**
 * A row's end cell where `text` (a count, a `secondary`) gives way to `action` (a ⋯ `RowMenu`)
 * without a layout shift (RO7): both sit in one grid cell, aligned to the end, so the cell is as
 * wide as the wider of the two and the title beside it never moves. The text fades out and the
 * action in on the hover of the `group/tree-row` around it, on keyboard focus inside it and while
 * its row menu is open; under reduced motion without the fade. On a device without hover the
 * action always shows in place of the text, which is still read by screen readers (`sr-only`).
 * Without `text` it is the action alone, revealed the same way.
 */
export function RowEndSwap({
  text,
  action,
  className,
}: {
  text?: ReactNode
  action: ReactNode
  className?: string
}) {
  const hasText = text !== undefined && text !== null && text !== false && text !== ''
  return (
    <div
      data-row-end-swap
      className={cn('grid shrink-0 items-center justify-items-end', className)}
    >
      {hasText && (
        // No pointer events: faded out (opacity 0) it is painted over the action and took its click.
        <span
          data-row-end-text
          className={cn(
            'pointer-events-none text-xs text-muted-foreground transition-opacity [grid-area:1/1] motion-reduce:transition-none',
            ROW_CONCEAL_CLASS,
          )}
        >
          {text}
        </span>
      )}
      <span
        data-row-end-action
        className={cn(
          'flex items-center transition-opacity [grid-area:1/1] motion-reduce:transition-none',
          ROW_REVEAL_CLASS,
        )}
      >
        <TreeRowOverlayOff>{action}</TreeRowOverlayOff>
      </span>
    </div>
  )
}
