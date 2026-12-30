import * as React from 'react'
import { Command as Primitive, useCommandState } from 'cmdk'
import { Check, Search, ChevronLeft, ChevronRight } from 'lucide-react'
import { Button } from './button'
import { Checkbox } from './checkbox'
import { ScrollArea } from './scroll-area'
import { SearchClearButton } from './search-clear'
import { TooltipExplanation } from './tooltip'
import { cn } from '../lib/utils'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from './dialog'
export function Command({ className, ...props }: React.ComponentProps<typeof Primitive>) {
  return (
    <Primitive
      className={cn('flex h-full w-full flex-col rounded-2xl text-popover-foreground', className)}
      {...props}
    />
  )
}
export function CommandDialog({
  children,
  title = 'Search commands',
  description = 'Find an action or workspace view',
  ...props
}: React.ComponentProps<typeof Dialog> & { title?: string; description?: string }) {
  return (
    <Dialog {...props}>
      <DialogContent className="overflow-hidden p-0">
        <DialogHeader className="sr-only">
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <Command>{children}</Command>
      </DialogContent>
    </Dialog>
  )
}
export function CommandInput({
  className,
  ...props
}: React.ComponentProps<typeof Primitive.Input>) {
  const search = useCommandState((state) => state.search)
  return (
    <div
      className="flex shrink-0 items-center border-b border-border/50 dark:border-[#323842]/80 ps-3 pe-1"
      cmdk-input-wrapper=""
    >
      <Search className="mr-2 size-4 shrink-0 opacity-50" />
      <Primitive.Input
        className={cn(
          'flex h-8 w-full rounded-md bg-transparent py-1 text-sm outline-hidden placeholder:text-muted-foreground disabled:cursor-not-allowed disabled:opacity-50',
          className,
        )}
        {...props}
      />
      <SearchClearButton value={props.disabled ? '' : search} className="mr-0.5" />
    </div>
  )
}
export function CommandList({ className, ...props }: React.ComponentProps<typeof Primitive.List>) {
  return (
    <ScrollArea
      className="max-h-[300px]"
      viewportClassName="max-h-[300px]"
      scrollbarClassName="w-1 my-1 mr-0.5 bg-transparent dark:bg-transparent"
    >
      <Primitive.List className={cn('outline-none', className)} {...props} />
    </ScrollArea>
  )
}
export function CommandEmpty(props: React.ComponentProps<typeof Primitive.Empty>) {
  return (
    <Primitive.Empty
      className="relative flex cursor-default select-none items-center gap-2 rounded-full px-3 py-2 text-sm outline-hidden text-primary-400"
      {...props}
    />
  )
}
/**
 * The classes of a picker's footer group (New…, Edit…) under its `CommandList`: a full-strength
 * rule, so it stays visible below the list's scroll fade on a translucent popover.
 */
export const COMMAND_FOOTER_CLASS = 'border-t border-border dark:border-[#323842]'

export function CommandGroup({
  className,
  ...props
}: React.ComponentProps<typeof Primitive.Group>) {
  return (
    <Primitive.Group
      className={cn(
        'p-1 text-foreground [&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-xs [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-muted-foreground',
        className,
      )}
      {...props}
    />
  )
}
export function CommandItem({
  className,
  onPointerMove,
  onPointerMoveCapture,
  ...props
}: React.ComponentProps<typeof Primitive.Item>) {
  return (
    <Primitive.Item
      // cmdk sets the item's own `onPointerMove` (pointer highlighting) over the one passed in, so a
      // tooltip trigger around the row (`SimpleTooltip`, which opens on pointer movement) never
      // heard it and the row's hover card never opened. The passed one runs in the capture phase.
      onPointerMoveCapture={
        onPointerMove
          ? (event: React.PointerEvent<HTMLDivElement>) => {
              onPointerMoveCapture?.(event)
              onPointerMove(event)
            }
          : onPointerMoveCapture
      }
      className={cn(
        'relative flex min-h-7 cursor-default select-none items-center gap-2 rounded-full ps-2 pe-1 py-1 text-sm outline-hidden data-[selected=true]:ring-border-illustration data-[selected=true]:ring-1 data-[selected=true]:bg-accent/50 dark:data-[selected=true]:bg-[#404754]/50 data-[selected=true]:text-accent-foreground [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0 data-[disabled=true]:pointer-events-none data-[disabled=true]:opacity-50',
        className,
      )}
      {...props}
    />
  )
}
export interface CommandDetailItemProps
  extends Omit<React.ComponentProps<typeof Primitive.Item>, 'title' | 'children'> {
  /** Leading visual, e.g. a type icon. */
  icon?: React.ReactNode
  /** Primary label (truncates when the row is tight). */
  title: string
  /** Shown through a help icon next to the title. */
  description?: string
  /** Inline slot after the title, e.g. a size. */
  secondary?: React.ReactNode
  /** Right-aligned slot. */
  trailing?: React.ReactNode
  /** Right-aligned slot revealed on hover or focus, e.g. icon buttons. */
  actions?: React.ReactNode
  /**
   * A `RowSlideActions group="cmd-item"` sliding in over the row's end on hover or highlight; the
   * `trailing` and indicator fade out under it. Not combined with `actions`.
   */
  slideActions?: React.ReactNode
  /** Whether this row is the selected one; drives `selectionMode`. */
  selected?: boolean
  /** Selection indicator at the row's right edge. Defaults to `'none'`. */
  selectionMode?: 'check' | 'checkbox' | 'none'
}

/**
 * A richer `CommandItem` for pickers (copied from AuxxAI, without the entity icon and tree indent):
 * a leading icon, a title, an optional description tooltip, an inline `secondary`, a right-aligned
 * `trailing`, hover `actions` or sliding `slideActions`, and a selection indicator.
 */
export function CommandDetailItem({
  icon,
  title,
  description,
  secondary,
  trailing,
  actions,
  slideActions,
  selected = false,
  selectionMode = 'none',
  className,
  ...props
}: CommandDetailItemProps) {
  const indicator =
    selectionMode === 'checkbox' ? (
      <Checkbox checked={selected} className="pointer-events-none" />
    ) : selectionMode === 'check' && selected ? (
      <div className="flex size-4 items-center justify-center rounded-full border border-blue-800 bg-info">
        <Check className="size-2.5! text-white" strokeWidth={4} />
      </div>
    ) : null
  return (
    <CommandItem
      className={cn(
        'group/cmd-item flex items-center gap-2',
        slideActions && 'relative overflow-hidden',
        className,
      )}
      {...props}
    >
      {icon && <span className="shrink-0 text-muted-foreground">{icon}</span>}
      <div className="flex min-w-0 flex-1 items-center gap-1.5">
        <span className="min-w-0 truncate text-sm">{title}</span>
        {description && <TooltipExplanation text={description} className="shrink-0" />}
        {secondary && (
          <span className="min-w-0 shrink truncate text-xs text-muted-foreground">{secondary}</span>
        )}
      </div>
      {(trailing || actions || indicator) && (
        // Under `slideActions` the end cluster fades out as the slider comes in: the slider's
        // background is translucent (the highlighted row's fill), so what stayed would ghost through.
        <div
          className={cn(
            'flex shrink-0 items-center gap-1',
            slideActions &&
              'transition-opacity duration-200 ease-out group-hover/cmd-item:opacity-0 group-focus-within/cmd-item:opacity-0 motion-reduce:transition-none',
          )}
        >
          {trailing}
          {actions && (
            <span className="flex items-center gap-1 opacity-0 transition-opacity focus-within:opacity-100 group-hover/cmd-item:opacity-100 group-data-[selected=true]/cmd-item:opacity-100 [@media(hover:none)]:opacity-100">
              {actions}
            </span>
          )}
          {indicator}
        </div>
      )}
      {slideActions}
    </CommandItem>
  )
}
export function CommandSeparator({
  className,
  ...props
}: React.ComponentProps<typeof Primitive.Separator>) {
  return (
    <Primitive.Separator
      className={cn('-mx-1 h-px bg-border/50 dark:bg-[#323842]/80', className)}
      {...props}
    />
  )
}
export function CommandShortcut({ className, ...props }: React.ComponentProps<'span'>) {
  return (
    <span
      className={cn('ml-auto text-xs tracking-widest text-muted-foreground', className)}
      {...props}
    />
  )
}

interface NavigationItem {
  id: string
  label: string
}
const NavigationContext = React.createContext<{
  stack: NavigationItem[]
  push: (item: NavigationItem) => void
  pop: () => void
  navigateTo: (index: number) => void
} | null>(null)
export function CommandNavigation({
  children,
  initial,
}: {
  children: React.ReactNode
  /** The branch the navigation opens on (default: the root). */
  initial?: NavigationItem[]
}) {
  const [stack, setStack] = React.useState<NavigationItem[]>(initial ?? [])
  return (
    <NavigationContext.Provider
      value={{
        stack,
        push: (item) => setStack((previous) => [...previous, item]),
        pop: () => setStack((previous) => previous.slice(0, -1)),
        navigateTo: (index) => setStack((previous) => previous.slice(0, index + 1)),
      }}
    >
      {children}
    </NavigationContext.Provider>
  )
}
export function useCommandNavigation() {
  const navigation = React.useContext(NavigationContext)
  if (!navigation) throw new Error('Command navigation requires CommandNavigation')
  return navigation
}
export function CommandBreadcrumb({ rootLabel = 'Insert' }: { rootLabel?: string }) {
  const { stack, pop, navigateTo } = useCommandNavigation()
  if (!stack.length) return null
  return (
    <div className="flex shrink-0 items-center border-b px-2 py-1 text-sm">
      <Button variant="ghost" size="icon-xs" aria-label="Back" onClick={pop}>
        <ChevronLeft size={16} />
      </Button>
      <Button variant="ghost" size="xs" onClick={() => navigateTo(-1)}>
        {rootLabel}
      </Button>
      {stack.map((item, index) => (
        <React.Fragment key={item.id}>
          <ChevronRight className="size-3.5 shrink-0 opacity-50" />
          <Button
            variant="ghost"
            size="xs"
            aria-current={index === stack.length - 1 ? 'page' : undefined}
            onClick={() => navigateTo(index)}
          >
            {item.label}
          </Button>
        </React.Fragment>
      ))}
    </div>
  )
}
export function CommandNavigableItem({
  hasChildren,
  children,
  ...props
}: React.ComponentProps<typeof Primitive.Item> & { hasChildren?: boolean }) {
  return (
    <CommandItem {...props}>
      {children}
      {hasChildren && <ChevronRight className="ml-auto size-4 text-muted-foreground" />}
    </CommandItem>
  )
}
