'use client'

import { cn } from '../lib/utils'
import { cva, type VariantProps } from 'class-variance-authority'
import { Check, ChevronDown, ChevronUp } from 'lucide-react'
import { Select as SelectPrimitive } from 'radix-ui'
import { withPortalContainer } from './portal-container'
import * as React from 'react'

/** Portalled into the app slot's container (`./portal-container.tsx`). */
const SelectPortal = withPortalContainer(SelectPrimitive.Portal)

/**
 * Whether a select builds all its items: while its list is open or its trigger has focus (typing
 * on a focused trigger picks by text, which reads the items). Otherwise only the selected item is
 * built, which the trigger's value shows: an inspector holds a hundred selects, rebuilt on every
 * selection change.
 */
interface SelectItemsState {
  all: boolean
  value: string | undefined
  instantClose: boolean
}
const SelectItemsContext = React.createContext<SelectItemsState | null>(null)
const SelectFocusContext = React.createContext<((focused: boolean) => void) | null>(null)

function Select({
  open: openProp,
  defaultOpen,
  onOpenChange,
  value: valueProp,
  defaultValue,
  onValueChange,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Root>) {
  const [openState, setOpenState] = React.useState(defaultOpen ?? false)
  const [valueState, setValueState] = React.useState(defaultValue)
  const [focused, setFocused] = React.useState(false)
  const [instantClose, setInstantClose] = React.useState(false)
  const open = openProp ?? openState
  const value = valueProp ?? valueState
  const items = React.useMemo(
    () => ({ all: open || focused, value, instantClose }),
    [open, focused, value, instantClose],
  )
  return (
    <SelectItemsContext.Provider value={items}>
      <SelectFocusContext.Provider value={setFocused}>
        <SelectPrimitive.Root
          open={openProp}
          defaultOpen={defaultOpen}
          onOpenChange={(next) => {
            if (next) setInstantClose(false)
            setOpenState(next)
            onOpenChange?.(next)
          }}
          value={valueProp}
          defaultValue={defaultValue}
          onValueChange={(next) => {
            setInstantClose(true)
            setValueState(next)
            onValueChange?.(next)
          }}
          {...props}
        />
      </SelectFocusContext.Provider>
    </SelectItemsContext.Provider>
  )
}

const SelectGroup = SelectPrimitive.Group

const SelectValue = SelectPrimitive.Value

// SelectTrigger variants using cva
const selectTriggerVariants = cva(
  'flex w-full items-center justify-between whitespace-nowrap rounded-xl border font-medium text-sm shadow-xs ring-offset-background placeholder:text-muted-foreground focus:outline-hidden focus-visible:border-blue-500 dark:focus-visible:border-blue-500 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-transparent [&>span]:line-clamp-1',
  {
    variants: {
      variant: {
        default:
          'border-primary-200 focus:border-primary-300 bg-primary-50 dark:bg-[#1e2227] dark:border-[#2c313a] focus:ring-primary-400 placeholder:text-primary-500',
        transparent:
          'border-none bg-transparent shadow-none focus:ring-0 focus-visible:ring-0 placeholder:text-muted-foreground',
        translucent:
          'border-none bg-[#0519453d] text-white shadow-none placeholder:text-white/60 focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-white/30',
        ghost: 'shadow-none border-none hover:bg-accent hover:text-accent-foreground',
        outline:
          'border-input bg-background shadow-xs hover:bg-accent hover:text-accent-foreground',
      },
      size: { default: 'h-8 px-3', sm: 'h-7 px-2 text-xs', xs: 'h-6 px-2 text-xs' },
    },
    defaultVariants: { variant: 'default', size: 'default' },
  },
)

export interface SelectTriggerProps
  extends React.ComponentProps<typeof SelectPrimitive.Trigger>,
    VariantProps<typeof selectTriggerVariants> {}

function SelectTrigger({
  className,
  children,
  variant,
  size,
  onFocus,
  onBlur,
  ...props
}: SelectTriggerProps) {
  const setFocused = React.useContext(SelectFocusContext)
  return (
    <SelectPrimitive.Trigger
      className={cn(selectTriggerVariants({ variant, size, className }))}
      onFocus={(event) => {
        setFocused?.(true)
        onFocus?.(event)
      }}
      onBlur={(event) => {
        setFocused?.(false)
        onBlur?.(event)
      }}
      {...props}
    >
      {children}
      <SelectPrimitive.Icon asChild>
        <ChevronDown className="size-4 opacity-50" />
      </SelectPrimitive.Icon>
    </SelectPrimitive.Trigger>
  )
}
SelectTrigger.displayName = SelectPrimitive.Trigger.displayName

function SelectScrollUpButton({
  className,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.ScrollUpButton>) {
  return (
    <SelectPrimitive.ScrollUpButton
      className={cn(
        'flex cursor-default items-center justify-center py-1 absolute top-0 w-full  z-10',
        'mask-b-from-50% bg-background',
        'animate-in fade-in duration-300',
        className,
      )}
      {...props}
    >
      <ChevronUp className="size-4" />
    </SelectPrimitive.ScrollUpButton>
  )
}
SelectScrollUpButton.displayName = SelectPrimitive.ScrollUpButton.displayName

function SelectScrollDownButton({
  className,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.ScrollDownButton>) {
  return (
    <SelectPrimitive.ScrollDownButton
      className={cn(
        'flex cursor-default items-center justify-center py-1 absolute bottom-0 w-full z-10',
        'mask-t-from-50% bg-background',
        'animate-in fade-in duration-300',
        className,
      )}
      {...props}
    >
      <ChevronDown className="size-4" />
    </SelectPrimitive.ScrollDownButton>
  )
}
SelectScrollDownButton.displayName = SelectPrimitive.ScrollDownButton.displayName

function SelectContent({
  className,
  children,
  position = 'item-aligned',
  align = 'center',
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Content>) {
  const instantClose = React.useContext(SelectItemsContext)?.instantClose ?? false
  return (
    <SelectPortal>
      <SelectPrimitive.Content
        className={cn(
          'relative z-50 max-h-96 min-w-32 overflow-hidden rounded-2xl border-transparent bg-popover text-popover-foreground shadow-md shadow-black/10 data-[state=open]:animate-in data-[state=closed]:pointer-events-none! data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2',
          !instantClose &&
            'data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95',
          position === 'popper' &&
            'data-[side=bottom]:translate-y-1 data-[side=left]:-translate-x-1 data-[side=right]:translate-x-1 data-[side=top]:-translate-y-1',
          className,
        )}
        align={align}
        position={position}
        {...props}
      >
        <SelectScrollUpButton />
        <SelectPrimitive.Viewport
          className={cn(
            'p-1',
            position === 'popper' &&
              'h-(--radix-select-trigger-height) w-full min-w-(--radix-select-trigger-width)',
          )}
        >
          {children}
        </SelectPrimitive.Viewport>
        <SelectScrollDownButton />
      </SelectPrimitive.Content>
    </SelectPortal>
  )
}
SelectContent.displayName = SelectPrimitive.Content.displayName

// function SelectContent({ className, children, position = 'item-aligned', align = 'center',
//   ...props }: React.ComponentProps<typeof SelectPrimitive.Content>) { return ( <SelectPortal>
//   <SelectPrimitive.Content data-slot="select-content" className={cn( 'bg-popover
//   text-popover-foreground data-[state=open]:animate-in data-[state=closed]:animate-out
//   data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95
//   data-[state=open]:zoom-in-95 data-[side=bottom]:slide-in-from-top-2
//   data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2
//   data-[side=top]:slide-in-from-bottom-2 relative z-50
//   max-h-(--radix-select-content-available-height) min-w-[8rem]
//   origin-(--radix-select-content-transform-origin) overflow-x-hidden overflow-y-auto rounded-md
//   border shadow-md', position === 'popper' && 'data-[side=bottom]:translate-y-1
//   data-[side=left]:-translate-x-1 data-[side=right]:translate-x-1
//   data-[side=top]:-translate-y-1', className )} position={position} align={align} {...props}>
//   <SelectScrollUpButton /> <SelectPrimitive.Viewport className={cn( 'p-1', position === 'popper'
//   && 'h-[var(--radix-select-trigger-height)] w-full min-w-[var(--radix-select-trigger-width)]
//   scroll-my-1' )}> {children} </SelectPrimitive.Viewport> <SelectScrollDownButton />
//   </SelectPrimitive.Content> </SelectPortal>) }

function SelectLabel({ className, ...props }: React.ComponentProps<typeof SelectPrimitive.Label>) {
  return (
    <SelectPrimitive.Label
      className={cn('px-2 py-1.5 text-sm font-semibold', className)}
      {...props}
    />
  )
}
SelectLabel.displayName = SelectPrimitive.Label.displayName

function SelectItem({
  className,
  children,
  description,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Item> & { description?: string }) {
  const items = React.useContext(SelectItemsContext)
  if (items && !items.all && props.value !== items.value) return null
  return (
    <SelectPrimitive.Item
      className={cn(
        'relative flex w-full cursor-default select-none items-center rounded-2xl  pl-2 py-1 min-h-7 pr-8 text-sm outline-hidden focus:bg-accent focus:text-accent-foreground data-disabled:pointer-events-none data-disabled:opacity-50',
        className,
      )}
      {...props}
    >
      <span className="absolute right-2 flex size-4 items-center justify-center">
        <SelectPrimitive.ItemIndicator asChild>
          <div className="flex size-4 items-center justify-center rounded-full border border-blue-800 bg-info">
            <Check className="size-2.5! text-white" strokeWidth={4} />
          </div>
        </SelectPrimitive.ItemIndicator>
      </span>
      <div className="flex flex-col">
        <SelectPrimitive.ItemText>{children}</SelectPrimitive.ItemText>
        {description && <span className="text-xs text-muted-foreground">{description}</span>}
      </div>
    </SelectPrimitive.Item>
  )
}
SelectItem.displayName = SelectPrimitive.Item.displayName

function SelectSeparator({
  className,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Separator>) {
  return (
    <SelectPrimitive.Separator className={cn('-mx-1 my-1 h-px bg-muted', className)} {...props} />
  )
}
SelectSeparator.displayName = SelectPrimitive.Separator.displayName

export {
  Select,
  SelectGroup,
  SelectValue,
  SelectTrigger,
  selectTriggerVariants,
  SelectContent,
  SelectLabel,
  SelectItem,
  SelectSeparator,
  SelectScrollUpButton,
  SelectScrollDownButton,
}
