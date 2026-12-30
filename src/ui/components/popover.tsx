// packages/ui/src/components/popover.tsx

'use client'

import { cn } from '../lib/utils'
import { Popover as PopoverPrimitive } from 'radix-ui'
import {
  FirstOpenProvider,
  useFirstOpen,
  useFirstOpened,
  withPortalContainer,
} from './portal-container'
import { NoSectionStateScope } from './section-state-scope'
import type * as React from 'react'

/** Portalled into the app slot's container (`./portal-container.tsx`). */
const PopoverPortal = withPortalContainer(PopoverPrimitive.Portal)

const Popover: typeof PopoverPrimitive.Root = (props) => {
  const firstOpen = useFirstOpen(props)
  return (
    <FirstOpenProvider value={firstOpen.opened}>
      <PopoverPrimitive.Root {...props} onOpenChange={firstOpen.onOpenChange} />
    </FirstOpenProvider>
  )
}

const PopoverTrigger = PopoverPrimitive.Trigger

const PopoverClose = PopoverPrimitive.Close

/** Positions the content on another element than the trigger (a text range, a field's box). */
const PopoverAnchor = PopoverPrimitive.Anchor

/** Closing (`data-[state=closed]`), it ignores the pointer: see `menuContentStyles`. */
const popoverContentBaseClassName =
  'pointer-events-auto z-50 flex w-72 flex-col rounded-2xl border border-foreground/15 bg-popover/70 p-4 text-popover-foreground shadow-sm shadow-black/10 outline-hidden inset-shadow-2xs inset-shadow-white/25 backdrop-blur-lg focus:outline-none dark:shadow-black/50 data-[state=open]:animate-in data-[state=closed]:pointer-events-none! data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 max-h-[var(--radix-popover-content-available-height)]'

const popoverContentExitClassName =
  'data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95'

function PopoverContent({
  className,
  align = 'center',
  sideOffset = 4,
  instantClose = false,
  ...props
}: React.ComponentProps<typeof PopoverPrimitive.Content> & { instantClose?: boolean }) {
  if (!useFirstOpened()) return null
  return (
    <PopoverPortal>
      {/* A popover opened from an Inspector does not remember its sections (panel state, P5). */}
      <NoSectionStateScope>
        <PopoverPrimitive.Content
          align={align}
          sideOffset={sideOffset}
          className={cn(
            popoverContentBaseClassName,
            !instantClose && popoverContentExitClassName,
            className,
          )}
          {...props}
        />
      </NoSectionStateScope>
    </PopoverPortal>
  )
}

/**
 * A popover's title and its one-line description (the look of the PDF and builder popovers: a
 * `text-sm` medium title with a muted `text-xs` line right under it, no gap between them).
 */
function PopoverHeader({ className, ...props }: React.ComponentProps<'div'>) {
  return <div data-slot="popover-header" className={cn('flex flex-col', className)} {...props} />
}

function PopoverTitle({ className, ...props }: React.ComponentProps<'h2'>) {
  return (
    <h2
      data-slot="popover-title"
      className={cn('font-medium text-sm leading-5', className)}
      {...props}
    />
  )
}

function PopoverDescription({ className, ...props }: React.ComponentProps<'p'>) {
  return (
    <p
      data-slot="popover-description"
      className={cn('text-muted-foreground text-xs leading-4', className)}
      {...props}
    />
  )
}

export {
  Popover,
  PopoverAnchor,
  PopoverTrigger,
  PopoverClose,
  PopoverContent,
  PopoverHeader,
  PopoverTitle,
  PopoverDescription,
}
