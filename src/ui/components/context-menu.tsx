// packages/ui/src/components/context-menu.tsx

'use client'

import { cn } from '../lib/utils'
import type { VariantProps } from 'class-variance-authority'
import { Check, ChevronRight, Minus } from 'lucide-react'
import { ContextMenu as ContextMenuPrimitive } from 'radix-ui'
import {
  FirstOpenProvider,
  useFirstOpen,
  useFirstOpened,
  withPortalContainer,
} from './portal-container'
import type * as React from 'react'
import {
  menuCheckboxItemStyles,
  menuCheckIndicatorStyles,
  menuContentStyles,
  menuItemStyles,
  menuLabelStyles,
  menuRadioItemStyles,
  menuSeparatorStyles,
  menuShortcutStyles,
  menuSubContentStyles,
  menuSubTriggerStyles,
  menuVariants,
} from './menu-styles'

const ContextMenu: typeof ContextMenuPrimitive.Root = (props) => {
  const firstOpen = useFirstOpen(props)
  return (
    <FirstOpenProvider value={firstOpen.opened}>
      <ContextMenuPrimitive.Root {...props} onOpenChange={firstOpen.onOpenChange} />
    </FirstOpenProvider>
  )
}

const ContextMenuTrigger = ContextMenuPrimitive.Trigger

const ContextMenuGroup = ContextMenuPrimitive.Group

const ContextMenuPortal = withPortalContainer(ContextMenuPrimitive.Portal)

const ContextMenuSub = ContextMenuPrimitive.Sub

const ContextMenuRadioGroup = ContextMenuPrimitive.RadioGroup

function ContextMenuSubTrigger({
  className,
  inset,
  children,
  variant,
  ...props
}: React.ComponentProps<typeof ContextMenuPrimitive.SubTrigger> & {
  inset?: boolean
  variant?: VariantProps<typeof menuVariants>['variant']
}) {
  return (
    <ContextMenuPrimitive.SubTrigger
      className={cn(menuVariants({ variant }), menuSubTriggerStyles, inset && 'pl-8', className)}
      {...props}
    >
      {children}
      <ChevronRight className="ml-auto" />
    </ContextMenuPrimitive.SubTrigger>
  )
}

/** Portalled: a submenu nested in this one would be clipped by its `overflow-hidden`. */
function ContextMenuSubContent({
  className,
  ...props
}: React.ComponentProps<typeof ContextMenuPrimitive.SubContent>) {
  return (
    <ContextMenuPortal>
      <ContextMenuPrimitive.SubContent
        data-submenu=""
        className={cn(...menuSubContentStyles, className)}
        {...props}
      />
    </ContextMenuPortal>
  )
}

function ContextMenuContent({
  className,
  ...props
}: React.ComponentProps<typeof ContextMenuPrimitive.Content>) {
  if (!useFirstOpened()) return null
  return (
    <ContextMenuPortal>
      {/* Kept inside the window: a long menu scrolls, as the menubar's do (its submenus are portalled). */}
      <ContextMenuPrimitive.Content
        className={cn(
          ...menuContentStyles,
          'max-h-[var(--radix-context-menu-content-available-height)] overflow-x-hidden overflow-y-auto',
          className,
        )}
        {...props}
      />
    </ContextMenuPortal>
  )
}

function ContextMenuItem({
  className,
  inset,
  variant,
  ...props
}: React.ComponentProps<typeof ContextMenuPrimitive.Item> & {
  inset?: boolean
  variant?: VariantProps<typeof menuVariants>['variant']
}) {
  return (
    <ContextMenuPrimitive.Item
      className={cn(menuVariants({ variant }), menuItemStyles, inset && 'pl-8', className)}
      {...props}
    />
  )
}

function ContextMenuCheckboxItem({
  className,
  children,
  checked,
  variant,
  ...props
}: React.ComponentProps<typeof ContextMenuPrimitive.CheckboxItem> & {
  variant?: VariantProps<typeof menuVariants>['variant']
}) {
  return (
    <ContextMenuPrimitive.CheckboxItem
      className={cn(menuVariants({ variant }), menuCheckboxItemStyles, 'gap-2 pl-2', className)}
      checked={checked}
      {...props}
    >
      {children}
      <span className="pointer-events-none ml-auto flex size-4 shrink-0 items-center justify-center">
        {/* The menus' blue check; a mixed state shows a dash in it. */}
        <ContextMenuPrimitive.ItemIndicator>
          <span className={menuCheckIndicatorStyles}>
            {checked === 'indeterminate' ? <Minus /> : <Check />}
          </span>
        </ContextMenuPrimitive.ItemIndicator>
      </span>
    </ContextMenuPrimitive.CheckboxItem>
  )
}

function ContextMenuRadioItem({
  className,
  children,
  variant,
  ...props
}: React.ComponentProps<typeof ContextMenuPrimitive.RadioItem> & {
  variant?: VariantProps<typeof menuVariants>['variant']
}) {
  return (
    <ContextMenuPrimitive.RadioItem
      className={cn(menuVariants({ variant }), menuRadioItemStyles, 'gap-2 pl-2', className)}
      {...props}
    >
      {children}
      <span className="pointer-events-none ml-auto flex size-4 shrink-0 items-center justify-center">
        <ContextMenuPrimitive.ItemIndicator>
          <span className={menuCheckIndicatorStyles}>
            <Check />
          </span>
        </ContextMenuPrimitive.ItemIndicator>
      </span>
    </ContextMenuPrimitive.RadioItem>
  )
}

function ContextMenuLabel({
  className,
  inset,
  ...props
}: React.ComponentProps<typeof ContextMenuPrimitive.Label> & { inset?: boolean }) {
  return (
    <ContextMenuPrimitive.Label
      className={cn(menuLabelStyles, inset && 'pl-8', className)}
      {...props}
    />
  )
}

function ContextMenuSeparator({
  className,
  ...props
}: React.ComponentProps<typeof ContextMenuPrimitive.Separator>) {
  return (
    <ContextMenuPrimitive.Separator className={cn(menuSeparatorStyles, className)} {...props} />
  )
}

const ContextMenuShortcut = ({ className, ...props }: React.HTMLAttributes<HTMLSpanElement>) => {
  return <span className={cn(menuShortcutStyles, className)} {...props} />
}
ContextMenuShortcut.displayName = 'ContextMenuShortcut'

export {
  ContextMenu,
  ContextMenuTrigger,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuCheckboxItem,
  ContextMenuRadioItem,
  ContextMenuLabel,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuGroup,
  ContextMenuPortal,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuRadioGroup,
}
