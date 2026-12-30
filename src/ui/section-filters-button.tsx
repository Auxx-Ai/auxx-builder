/**
 * A sidebar section's Filter button and its popover, on the Inspect card's How this is read (a
 * `Popover` on the card's surface), first the PDF Takeoff section's, also the Estimator's Cost book
 * section's. Every change applies at once, so the footer has Clear and no Apply.
 */
import { ChevronDown, Filter, X } from 'lucide-react'
import type { ReactNode } from 'react'
import {
  AnchoredCardFooter,
  AnchoredCardHeader,
  anchoredPopoverClassName,
} from './components/anchored-card'
import { Button } from './components/button'
import { IconButton } from './components/icon-button'
import { Popover, PopoverClose, PopoverContent, PopoverTrigger } from './components/popover'
import { FieldPanel } from './field-panel'
import { cn } from './lib/utils'

export const FILTER_ROW = '[&_[data-slot=field-row-content]]:ps-0'

/**
 * The Filter button and its card, for a section's toolbar: `children` are the card's `FieldPanelRow`s
 * and `active` how many filters are on (in the button, and Clear enabled).
 */
export function FiltersButton({
  active,
  onClear,
  triggerData,
  iconOnly,
  children,
}: {
  active: number
  onClear: () => void
  /** The funnel alone, pressed while a filter is on: a strip whose search needs the width. */
  iconOnly?: boolean
  /** The button's `data-` attributes. */
  triggerData: { [key: `data-${string}`]: boolean }
  children: ReactNode
}) {
  const label = active ? `Filter (${active})` : 'Filter'
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="xs"
          className="shrink-0 gap-1 font-normal"
          {...(iconOnly ? { 'aria-label': label, title: label, 'aria-pressed': active > 0 } : {})}
          {...triggerData}
        >
          <Filter />
          {!iconOnly && label}
          {!iconOnly && <ChevronDown />}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        aria-label="Filters"
        className={cn(anchoredPopoverClassName, 'w-64')}
        // Radix would focus Close, the first control, and show its tooltip.
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          ;(event.currentTarget as HTMLElement | null)
            ?.querySelector<HTMLElement>('[aria-pressed="true"]')
            ?.focus()
        }}
      >
        <AnchoredCardHeader className="h-7.5 pr-1 pl-2.5">
          <strong className="min-w-0 flex-1 truncate text-[13px] font-semibold">Filters</strong>
          <PopoverClose asChild>
            <IconButton size="icon-2xs" label="Close">
              <X />
            </IconButton>
          </PopoverClose>
        </AnchoredCardHeader>
        <FieldPanel
          appearance="plain"
          density="compact"
          orientation="horizontal"
          defaultLabelWidth={72}
          className="border-t py-1 pr-1.5"
        >
          {children}
        </FieldPanel>
        <AnchoredCardFooter className="justify-end">
          <Button variant="ghost" size="xs" disabled={!active} onClick={onClear}>
            Clear
          </Button>
        </AnchoredCardFooter>
      </PopoverContent>
    </Popover>
  )
}
