/**
 * Where a condition or a category value is used: the target button at its row's end and the popover
 * listing the pages holding its objects. A page's click, ‹ › or F3 / ⇧F3 go there, fit the page
 * beside the popover and flash the objects; nothing is activated (CL3). With `onLocateItem` (a
 * category value, CL7) ‹ › and F3 step through the objects one at a time, each fitted and flashed;
 * a page's click still shows the page. The popover stays open while stepping (a click elsewhere
 * leaves it); Esc or ✕ closes it. One is open at a time (`LocateStep`).
 */
import { ChevronLeft, ChevronRight, LocateFixed, X } from 'lucide-react'
import { type RefObject, useEffect, useMemo, useRef, useState } from 'react'
import { Button } from '../../ui/components/button'
import { IconButton } from '../../ui/components/icon-button'
import { Popover, PopoverContent, PopoverTrigger } from '../../ui/components/popover'
import type { PdfBox } from '../../integrations/pdf'
import { cn } from '../../ui/lib/utils'
import type { SheetQuery } from '../store/types'
import {
  type ConditionPlace,
  type LocatedItem,
  steppedItem,
  steppedPlace,
} from './condition-places'

const POPOVER_WIDTH_PX = 320
const POPOVER_OFFSET_PX = 8

/** How much of the pane's left the open popover covers: the page fits beside it (CL5). */
export const CONDITION_LOCATE_COVER_PX = POPOVER_WIDTH_PX + 2 * POPOVER_OFFSET_PX

/** The objects' pulse on arrival: on, off, on, off, ms each. */
export const CONDITION_LOCATE_PULSE_MS = [450, 200, 900] as const

/** How far the pulse reaches past an object: a share of the sheet's long side, seen at fit zoom. */
const PULSE_PAD_SHARE = 0.015

/** `box` of an object, grown for its pulse on a page of `place`'s size. */
export function pulseBox(place: ConditionPlace, box: PdfBox): PdfBox {
  const pad = Math.max(place.widthMm, place.heightMm) * PULSE_PAD_SHARE
  return {
    minX: box.minX - pad,
    minY: box.minY - pad,
    maxX: box.maxX + pad,
    maxY: box.maxY + pad,
  }
}

/** How far past an object the view stops when stepping to it: a share of the sheet's long side. */
const ITEM_PAD_SHARE = 0.06

/** The box to fit to go to an object on a page of `place`'s size. */
export function itemBox(place: ConditionPlace, box: PdfBox): PdfBox {
  const pad = Math.max(place.widthMm, place.heightMm) * ITEM_PAD_SHARE
  return {
    minX: box.minX - pad,
    minY: box.minY - pad,
    maxX: box.maxX + pad,
    maxY: box.maxY + pad,
  }
}

const countText = (count: number, one: string) => `${count} ${one}${count === 1 ? '' : 's'}`

/** The open popover, as F3 and another target reach it. */
export interface LocateStep {
  step(by: 1 | -1): void
  close(): void
}

export function ObjectLocate({
  id,
  name,
  noun = 'object',
  readPlaces,
  sheets,
  currentPageId,
  readCurrentPageId,
  open,
  inert,
  onOpenChange,
  onLocate,
  onLocateItem,
  stepRef,
}: {
  /** The row's id (`data-condition-locate`). */
  id: string
  name: string
  /** What the objects are called in the popover ("zone"). */
  noun?: string
  /** The pages to list, read while open. */
  readPlaces: () => ConditionPlace[]
  sheets: SheetQuery
  /** The page in the middle of the tab; a closed one's owner may leave it unread. */
  currentPageId: string | null
  /** The page in the middle of the tab now, for opening; absent: `currentPageId`. */
  readCurrentPageId?: () => string | null
  open: boolean
  /** A press opens nothing and goes nowhere; closing still works. */
  inert?: boolean | undefined
  onOpenChange: (open: boolean) => void
  onLocate: (place: ConditionPlace) => void
  /** Steps object by object (CL7): goes to one object of `place`. */
  onLocateItem?: (place: ConditionPlace, markupId: string) => void
  /** Set while open: F3 / ⇧F3 step here rather than through the Find hits. */
  stepRef: RefObject<LocateStep | null>
}) {
  // The popover opens beside the row, past the sidebar's edge, not over the row's own buttons.
  const sideOffset = useRef(POPOVER_OFFSET_PX)
  const places = useMemo(() => (open ? readPlaces() : []), [open, readPlaces])
  const here = places.findIndex((place) => place.pageId === currentPageId)
  const objects = places.reduce((sum, place) => sum + place.markupIds.length, 0)
  const [item, setItem] = useState<LocatedItem | null>(null)
  const items = useMemo(
    () => places.flatMap((place) => place.markupIds.map((id) => ({ place, id }))),
    [places],
  )
  const goToItem = (list: typeof items, at: number) => {
    const found = list[at]
    if (!found) return
    setItem({ at, shown: true })
    onLocateItem?.(found.place, found.id)
  }
  const locatePage = (place: ConditionPlace) => {
    if (onLocateItem) {
      const at = items.findIndex((each) => each.place.pageId === place.pageId)
      setItem({ at: Math.max(at, 0), shown: false })
    }
    onLocate(place)
  }
  const step = (by: 1 | -1) => {
    if (onLocateItem) {
      if (items.length) goToItem(items, steppedItem(items.length, item, by))
      return
    }
    const index = currentPageId ? (sheets.pages({ ids: [currentPageId] })[0]?.index ?? -1) : -1
    const place = steppedPlace(places, index, by)
    if (place) onLocate(place)
  }
  const latestStep = useRef(step)
  latestStep.current = step
  const latestClose = useRef(onOpenChange)
  latestClose.current = onOpenChange
  useEffect(() => {
    if (!open) return
    const mine: LocateStep = {
      step: (by) => latestStep.current(by),
      close: () => latestClose.current(false),
    }
    stepRef.current = mine
    return () => {
      if (stepRef.current === mine) stepRef.current = null
    }
  }, [open, stepRef])
  // Its last object deleted while open.
  const empty = open && places.length === 0
  useEffect(() => {
    if (empty) onOpenChange(false)
  }, [empty])

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (next && inert) return
        // Another row's popover first: its end gives the pane back before this one fits it.
        if (next) stepRef.current?.close()
        onOpenChange(next)
        if (!next) return
        const all = readPlaces()
        const pageNow = readCurrentPageId ? readCurrentPageId() : currentPageId
        const first = all.find((place) => place.pageId === pageNow) ?? all[0]
        if (!first) return
        if (!onLocateItem) return onLocate(first)
        const list = all.flatMap((place) => place.markupIds.map((id) => ({ place, id })))
        goToItem(
          list,
          list.findIndex((each) => each.place === first),
        )
      }}
    >
      <PopoverTrigger asChild>
        <IconButton
          onClick={(event) => {
            const row = event.currentTarget.closest(
              '[data-takeoff-row],[data-category-value],[data-category-no-value]',
            )
            if (!row) return
            const past =
              row.getBoundingClientRect().right - event.currentTarget.getBoundingClientRect().right
            sideOffset.current = past + POPOVER_OFFSET_PX
          }}
          variant="ghost"
          size="icon-xs"
          label={`Find ${name} on pages`}
          tooltip="Find on pages"
          aria-pressed={open}
          // Kept shown while open, as a row's ⋯ (`ROW_REVEAL_CLASS`).
          data-row-menu=""
          data-condition-locate={id}
          className={cn(open && 'text-info hover:text-info')}
        >
          <LocateFixed />
        </IconButton>
      </PopoverTrigger>
      <PopoverContent
        side="right"
        align="start"
        sideOffset={sideOffset.current}
        style={{ width: POPOVER_WIDTH_PX }}
        className="max-h-[min(28rem,var(--radix-popover-content-available-height))] gap-0 overflow-hidden p-0"
        aria-label={`Where ${name} is used`}
        data-condition-places=""
        onOpenAutoFocus={(event) => event.preventDefault()}
        onCloseAutoFocus={(event) => event.preventDefault()}
        onInteractOutside={(event) => event.preventDefault()}
        // With the focus on ‹ or › the window's Find keys leave F3 to this layer.
        onKeyDown={(event) => {
          if (event.key !== 'F3') return
          event.preventDefault()
          step(event.shiftKey ? -1 : 1)
        }}
      >
        <div className="border-b border-border py-2 pr-2 pl-3.5">
          <div className="flex items-center gap-0.5">
            <span className="min-w-0 flex-1 truncate text-sm font-semibold">{name}</span>
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label={onLocateItem ? 'Previous item' : 'Previous page'}
              onClick={() => step(-1)}
            >
              <ChevronLeft />
            </Button>
            <span
              className="min-w-11 text-center text-xs text-muted-foreground tabular-nums"
              data-condition-place-step=""
            >
              {onLocateItem
                ? `${item?.shown ? item.at + 1 : '–'} / ${items.length}`
                : `${here >= 0 ? here + 1 : '–'} / ${places.length}`}
            </span>
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label={onLocateItem ? 'Next item' : 'Next page'}
              onClick={() => step(1)}
            >
              <ChevronRight />
            </Button>
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label="Close"
              onClick={() => onOpenChange(false)}
            >
              <X />
            </Button>
          </div>
          <div className="text-xs text-muted-foreground">
            {countText(objects, noun)} · {countText(places.length, 'page')}
          </div>
        </div>
        <div className="min-h-0 overflow-y-auto p-1.5">
          {places.map((place) => (
            <button
              key={place.pageId}
              type="button"
              aria-current={place.pageId === currentPageId ? 'page' : undefined}
              data-condition-place={place.pageId}
              className={cn(
                'flex min-h-7 w-full items-center gap-2 rounded-lg px-2 text-left text-sm hover:bg-accent',
                place.pageId === currentPageId && 'bg-info/20 hover:bg-info/30',
              )}
              onClick={() => locatePage(place)}
            >
              <span className="min-w-0 flex-1 truncate">{place.label}</span>
              <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                {place.markupIds.length}
              </span>
            </button>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  )
}
