import { GripVertical } from 'lucide-react'
import type { ComponentProps } from 'react'
import { cn } from '../lib/utils'
import { IconButton } from './icon-button'

const surface =
  'flex flex-col overflow-hidden rounded-lg border bg-popover text-xs text-popover-foreground shadow-lg'

/** For a `PopoverContent` opened from a card: the card's surface in place of the popover's. */
export const anchoredPopoverClassName = cn(
  surface,
  'gap-0 border-border p-0 inset-shadow-none backdrop-blur-none',
)

/**
 * A small card that belongs to a place in the work: the `/` command line at the cursor, an
 * inspection beside its window, which its grip moves a little while it stays tied to that window.
 * The caller places it. For a panel that belongs to no place and is moved by a grip, `FloatingPanel`.
 */
export function AnchoredCard({ className, ...props }: ComponentProps<'div'>) {
  return <div data-slot="anchored-card" className={cn(surface, className)} {...props} />
}

export function AnchoredCardHeader({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      data-slot="anchored-card-header"
      className={cn('flex shrink-0 items-center gap-1 px-1.5', className)}
      {...props}
    />
  )
}

export function AnchoredCardFooter({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      data-slot="anchored-card-footer"
      className={cn('flex shrink-0 items-center gap-0.5 border-t p-1', className)}
      {...props}
    />
  )
}

/** The grip that moves a card (`useAnchoredCardMove`), first in its header; arrow keys move it too. */
export function AnchoredCardGrip({
  className,
  ...props
}: Omit<ComponentProps<typeof IconButton>, 'children' | 'size'>) {
  return (
    <IconButton
      size="icon-2xs"
      className={cn(
        'w-4 cursor-grab touch-none text-muted-foreground active:cursor-grabbing',
        className,
      )}
      {...props}
    >
      <GripVertical />
    </IconButton>
  )
}
