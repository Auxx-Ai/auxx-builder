// packages/ui/src/components/dropdown-menu.tsx

'use client'

import { isElement } from '../../app-windows/dom-guards'
import { cn } from '../lib/utils'
import type { VariantProps } from 'class-variance-authority'
import { Check, ChevronRight, Circle } from 'lucide-react'
import { DropdownMenu as DropdownMenuPrimitive } from 'radix-ui'
import {
  FirstOpenProvider,
  useFirstOpen,
  useFirstOpened,
  withPortalContainer,
} from './portal-container'
import type * as React from 'react'
import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { listenAppWindows } from '../../app-windows/listen'
import { coveredPress, swallowPress } from '../lib/covered-press'
import { Checkbox } from './checkbox'
import {
  menuCheckIndicatorStyles,
  menuCheckboxItemStyles,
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
import { radioGroupVariants } from './radio-group'

/** The open menu's state for its content: whether it shows, and closing it (an outside press). */
const MenuOpenContext = createContext<{
  open: boolean
  close(): void
  toggle(): void
} | null>(null)

const DropdownMenu: typeof DropdownMenuPrimitive.Root = ({ defaultOpen, ...props }) => {
  const firstOpen = useFirstOpen({ ...props, defaultOpen })
  // Held here, controlled or not, so the content can close it on a press outside.
  const [held, setHeld] = useState(!!defaultOpen)
  const open = props.open ?? held
  const onOpenChange = (next: boolean) => {
    if (props.open === undefined) setHeld(next)
    firstOpen.onOpenChange(next)
  }
  const onOpenChangeRef = useRef(onOpenChange)
  onOpenChangeRef.current = onOpenChange
  const menuOpen = useMemo(
    () => ({
      open,
      close: () => onOpenChangeRef.current(false),
      toggle: () => onOpenChangeRef.current(!open),
    }),
    [open],
  )
  return (
    <FirstOpenProvider value={firstOpen.opened}>
      <MenuOpenContext.Provider value={menuOpen}>
        <DropdownMenuPrimitive.Root {...props} open={open} onOpenChange={onOpenChange} />
      </MenuOpenContext.Provider>
    </FirstOpenProvider>
  )
}

/** In an open menu (a submenu too) or on the trigger of one: not a press outside. */
const IN_MENU = '[data-radix-menu-content], [aria-haspopup="menu"][data-state="open"]'

/**
 * Closes the menu on a press outside it in the capture phase, as the command palette's
 * `useOutsidePointerDown` does: Radix waits for the press on the document, where a canvas that
 * stops its presses (a drawing tool) kept it from ever arriving, and the menu stayed open. The
 * press goes on, so a click on the page closes the menu and starts the line at once. A press the
 * canvas only got through the menu's pointer block where other UI covers it (the action bar) only
 * closes the menu (`coveredPress`). `closedByPress` notes it for the focus on close.
 */
function useCloseOnOutsidePress(closedByPress: { current: boolean }) {
  const menu = useContext(MenuOpenContext)
  const latest = useRef(menu)
  latest.current = menu
  const open = !!menu?.open
  useEffect(() => {
    if (!open) return
    return listenAppWindows(
      'window',
      'pointerdown',
      (event) => {
        if (isElement(event.target) && event.target.closest(IN_MENU)) return
        const covered = coveredPress(event)
        closedByPress.current = true
        latest.current?.close()
        if (covered) swallowPress(event)
      },
      true,
    )
  }, [open, closedByPress])
}

/**
 * The menu's button. A mouse opens it on the press; a finger or a pencil on the tap, so a swipe that
 * starts on the button scrolls the list it is in (Radix opens on the press for both).
 */
function DropdownMenuTrigger({
  onPointerDown,
  onClick,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Trigger>) {
  const menu = useContext(MenuOpenContext)
  const tapped = useRef(false)
  return (
    <DropdownMenuPrimitive.Trigger
      {...props}
      onPointerDown={(event) => {
        onPointerDown?.(event)
        tapped.current = event.pointerType !== 'mouse' && !!menu && !event.defaultPrevented
        // Radix opens on a press that is not prevented.
        if (tapped.current) event.preventDefault()
      }}
      onClick={(event) => {
        onClick?.(event)
        if (tapped.current && !event.defaultPrevented && !props.disabled) menu?.toggle()
        tapped.current = false
      }}
    />
  )
}

const DropdownMenuGroup = DropdownMenuPrimitive.Group

const DropdownMenuPortal = withPortalContainer(DropdownMenuPrimitive.Portal)

const DropdownMenuSub = DropdownMenuPrimitive.Sub

const DropdownMenuRadioGroup = DropdownMenuPrimitive.RadioGroup

function DropdownMenuSubTrigger({
  className,
  inset,
  children,
  variant,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.SubTrigger> & {
  inset?: boolean
  variant?: VariantProps<typeof menuVariants>['variant']
}) {
  return (
    <DropdownMenuPrimitive.SubTrigger
      className={cn(menuVariants({ variant }), menuSubTriggerStyles, inset && 'pl-8', className)}
      {...props}
    >
      {children}
      <ChevronRight className="ml-auto" />
    </DropdownMenuPrimitive.SubTrigger>
  )
}

/** Portalled: a submenu nested in this one would be clipped by its `overflow-hidden`. */
function DropdownMenuSubContent({
  className,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.SubContent>) {
  return (
    <DropdownMenuPortal>
      <DropdownMenuPrimitive.SubContent
        data-submenu=""
        className={cn(...menuSubContentStyles, className)}
        {...props}
      />
    </DropdownMenuPortal>
  )
}

// <div className="bg-illustration ring-border-illustration relative w-56 overflow-hidden rounded-2xl p-1 shadow-xl shadow-black/10 ring-1 *:cursor-pointer *:rounded-xl">

/** A menu item (plain, checkbox or radio) that can be chosen. */
const CHOOSABLE_ITEM = '[role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"]'

/** Whether `target` is in an enabled item that does not open a submenu. */
const onChoosableItem = (target: EventTarget | null): boolean => {
  const item = isElement(target) ? target.closest(CHOOSABLE_ITEM) : null
  return !!item && !item.hasAttribute('data-disabled') && !item.hasAttribute('aria-haspopup')
}

/**
 * A menu closed by choosing an item or by a press outside gives no focus back to its trigger
 * (Escape still does): a trigger left focused reopened the menu on the next Space or Enter, meant
 * for the canvas, and showed its tooltip. A caller's `onCloseAutoFocus` runs first and may decide
 * otherwise. A press outside closes the menu in the capture phase (`useCloseOnOutsidePress`).
 */
function DropdownMenuContent({
  className,
  sideOffset = 4,
  onCloseAutoFocus,
  onClickCapture,
  onKeyDownCapture,
  onPointerDownOutside,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Content>) {
  const chosen = useRef(false)
  const pressedOutside = useRef(false)
  useCloseOnOutsidePress(pressedOutside)
  if (!useFirstOpened()) return null
  return (
    <DropdownMenuPortal>
      <DropdownMenuPrimitive.Content
        sideOffset={sideOffset}
        className={cn(...menuContentStyles, className)}
        onClickCapture={(event) => {
          if (onChoosableItem(event.target)) chosen.current = true
          onClickCapture?.(event)
        }}
        onKeyDownCapture={(event) => {
          if (event.key === 'Escape') chosen.current = false
          else if ((event.key === 'Enter' || event.key === ' ') && onChoosableItem(event.target))
            chosen.current = true
          onKeyDownCapture?.(event)
        }}
        onPointerDownOutside={(event) => {
          pressedOutside.current = true
          onPointerDownOutside?.(event)
        }}
        onCloseAutoFocus={(event) => {
          onCloseAutoFocus?.(event)
          // A press outside keeps the focus where it went: back on the trigger it showed its tooltip.
          if (chosen.current || pressedOutside.current) event.preventDefault()
          chosen.current = false
          pressedOutside.current = false
        }}
        {...props}
      />
    </DropdownMenuPortal>
  )
}

/** The filled "selected" check shared by rich items and `indicator='check'` radio items. */
const checkIndicatorStyles = menuCheckIndicatorStyles

function DropdownMenuItem({
  className,
  inset,
  variant,
  icon,
  colorClassName,
  selected,
  multi,
  children,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Item> & {
  inset?: boolean
  variant?: VariantProps<typeof menuVariants>['variant']
  icon?: React.ReactNode
  colorClassName?: string
  /** `'indeterminate'` (multi only): some of what the item stands for is selected. */
  selected?: boolean | 'indeterminate'
  multi?: boolean
}) {
  const isRichMode = selected !== undefined

  return (
    <DropdownMenuPrimitive.Item
      className={cn(
        menuVariants({ variant }),
        menuItemStyles,
        inset && 'pl-8',
        isRichMode && 'h-7 cursor-pointer',
        className,
      )}
      {...props}
    >
      {isRichMode ? (
        <div className="flex items-center justify-between w-full">
          <div className="flex items-center gap-2">
            {icon}
            {colorClassName && (
              <div
                className={cn(
                  'size-3 rounded-full ring-1 ring-inset ring-black/10 dark:ring-white/10',
                  colorClassName,
                )}
              />
            )}
            <span className="truncate">{children}</span>
          </div>
          <div className="flex items-center gap-1">
            {multi ? (
              <Checkbox checked={selected} className="pointer-events-none" />
            ) : (
              selected && (
                <span className={checkIndicatorStyles}>
                  <Check />
                </span>
              )
            )}
          </div>
        </div>
      ) : (
        children
      )}
    </DropdownMenuPrimitive.Item>
  )
}

function DropdownMenuCheckboxItem({
  className,
  children,
  checked,
  variant,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.CheckboxItem> & {
  variant?: VariantProps<typeof menuVariants>['variant']
}) {
  return (
    <DropdownMenuPrimitive.CheckboxItem
      className={cn(menuVariants({ variant }), menuCheckboxItemStyles, 'gap-2 pl-2', className)}
      checked={checked}
      {...props}
    >
      {children}
      <span className="pointer-events-none ml-auto flex size-4 shrink-0 items-center justify-center">
        <DropdownMenuPrimitive.ItemIndicator>
          <span className={checkIndicatorStyles}>
            <Check />
          </span>
        </DropdownMenuPrimitive.ItemIndicator>
      </span>
    </DropdownMenuPrimitive.CheckboxItem>
  )
}

function DropdownMenuRadioItem({
  className,
  children,
  variant,
  indicator = 'check',
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.RadioItem> & {
  variant?: VariantProps<typeof menuVariants>['variant']
  /** Visual indicator on the right — filled check (default) or outlined radio circle. Mirrors CommandRadioItem. */
  indicator?: 'radio' | 'check'
}) {
  return (
    <DropdownMenuPrimitive.RadioItem
      className={cn(
        menuVariants({ variant }),
        menuRadioItemStyles,
        'cursor-pointer gap-2 pl-2 [&>svg]:size-4 [&>svg]:shrink-0',
        className,
      )}
      {...props}
    >
      {children}
      <span className="pointer-events-none ml-auto flex items-center ps-2">
        {indicator === 'check' ? (
          <span className="flex size-4 items-center justify-center">
            <DropdownMenuPrimitive.ItemIndicator>
              <span className={checkIndicatorStyles}>
                <Check />
              </span>
            </DropdownMenuPrimitive.ItemIndicator>
          </span>
        ) : (
          <span
            className={cn(
              radioGroupVariants({ variant: 'outline', size: 'default' }),
              'flex items-center justify-center [&_svg]:size-2',
            )}
          >
            <DropdownMenuPrimitive.ItemIndicator>
              <Circle />
            </DropdownMenuPrimitive.ItemIndicator>
          </span>
        )}
      </span>
    </DropdownMenuPrimitive.RadioItem>
  )
}

function DropdownMenuLabel({
  className,
  inset,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Label> & { inset?: boolean }) {
  return (
    <DropdownMenuPrimitive.Label
      className={cn(menuLabelStyles, inset && 'pl-8', className)}
      {...props}
    />
  )
}

function DropdownMenuSeparator({
  className,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Separator>) {
  return (
    <DropdownMenuPrimitive.Separator className={cn(menuSeparatorStyles, className)} {...props} />
  )
}

const DropdownMenuShortcut = ({ className, ...props }: React.HTMLAttributes<HTMLSpanElement>) => {
  return <span className={cn(menuShortcutStyles, className)} {...props} />
}
DropdownMenuShortcut.displayName = 'DropdownMenuShortcut'

export {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuCheckboxItem,
  DropdownMenuRadioItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuGroup,
  DropdownMenuPortal,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuRadioGroup,
  menuVariants as dropdownVariants,
}
