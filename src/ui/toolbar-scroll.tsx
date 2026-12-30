import { ChevronLeft, ChevronRight } from 'lucide-react'
import { type CSSProperties, type ReactNode, useCallback, useEffect, useRef, useState } from 'react'
import { ownerWindow } from '../app-windows/owner'
import { IconButton, type IconButtonProps } from './components/icon-button'
import { cn } from './lib/utils'

/**
 * The top toolbar's scrolling row: a row of buttons that scrolls sideways without a visible
 * scrollbar, with a chevron button at each end while the row can scroll that way. The chevrons lie
 * over the row's ends, so showing one never changes the row's width; the pure functions below keep
 * the buttons clear of them.
 */

export interface ToolbarScrollProps {
  /** The row's buttons. Mark each one with `data-toolbar-item="<id>"` (see `revealKey`). */
  children: ReactNode
  /**
   * Id of the button to keep in view, usually the running tool's action id. When it changes to a
   * value, the child marked `data-toolbar-item="<that value>"` is scrolled into view; `null` or
   * `undefined` scrolls nothing.
   */
  revealKey?: string | null
  /** Additional classes for the root (`.toolbar-scroll`). */
  className?: string
  /** Additional classes for the row that holds the children (`.toolbar-scroll-content`). */
  contentClassName?: string
  /** The chevrons' accessible names; the toolbar's ("Scroll tools left/right") by default. */
  labels?: Record<ToolbarScrollDirection, string>
  /** The chevrons' button size, to match the row's own buttons; `icon-sm` by default. */
  chevronSize?: IconButtonProps['size']
}

export type ToolbarScrollDirection = 'left' | 'right'

/** What the pure functions need of the row: all in CSS pixels. */
export interface ToolbarScrollMetrics {
  scrollLeft: number
  /** The visible width (`clientWidth`). */
  viewportWidth: number
  /** The full width of the row (`scrollWidth`). */
  contentWidth: number
}

/** One marked button: its left and right edge measured from the row's left end. */
export interface ToolbarScrollItem {
  start: number
  end: number
}

export const TOOLBAR_SCROLL_LABELS: Record<ToolbarScrollDirection, string> = {
  left: 'Scroll tools left',
  right: 'Scroll tools right',
}

/** Width a chevron takes from its end of the row; the stylesheet reads it as a variable. */
export const TOOLBAR_SCROLL_CHEVRON_INSET_PX = 32

/** The "one button" a click keeps back when no child is marked. */
const FALLBACK_BUTTON_PX = 28

/** Scroll positions are fractional on scaled displays; an end within this is the end. */
const EDGE_TOLERANCE_PX = 1

const maxScrollLeft = ({ viewportWidth, contentWidth }: ToolbarScrollMetrics) =>
  Math.max(0, contentWidth - viewportWidth)

const clampScrollLeft = (value: number, metrics: ToolbarScrollMetrics) =>
  Math.min(maxScrollLeft(metrics), Math.max(0, value))

/** Which chevrons show: each one only while the row can scroll its way, neither when it fits. */
export function toolbarScrollChevrons(metrics: ToolbarScrollMetrics): {
  left: boolean
  right: boolean
} {
  return {
    left: metrics.scrollLeft > EDGE_TOLERANCE_PX,
    right: metrics.scrollLeft < maxScrollLeft(metrics) - EDGE_TOLERANCE_PX,
  }
}

/**
 * The scroll position a chevron click goes to. With marked buttons the last visible one becomes
 * the first (to the right) or the first visible one becomes the last (to the left), clear of the
 * chevron; a button too wide for that still moves the row on by one button. Without marked
 * buttons the row moves by its visible width less one button.
 */
export function toolbarScrollClickTarget(
  direction: ToolbarScrollDirection,
  metrics: ToolbarScrollMetrics,
  items: readonly ToolbarScrollItem[] = [],
  inset = TOOLBAR_SCROLL_CHEVRON_INSET_PX,
): number {
  const { scrollLeft, viewportWidth } = metrics
  if (items.length === 0) {
    const step = Math.max(FALLBACK_BUTTON_PX, viewportWidth - 2 * inset - FALLBACK_BUTTON_PX)
    return clampScrollLeft(direction === 'right' ? scrollLeft + step : scrollLeft - step, metrics)
  }
  if (direction === 'right') {
    // Where each button would put the row if it became the first one.
    const visibleEnd = scrollLeft + viewportWidth - inset
    const onward = items.filter((item) => item.start - inset > scrollLeft + EDGE_TOLERANCE_PX)
    const first = onward.filter((item) => item.start < visibleEnd).at(-1) ?? onward[0]
    return first ? clampScrollLeft(first.start - inset, metrics) : maxScrollLeft(metrics)
  }
  const visibleStart = scrollLeft + inset
  const back = items.filter(
    (item) => item.end + inset - viewportWidth < scrollLeft - EDGE_TOLERANCE_PX,
  )
  const last = back.find((item) => item.end > visibleStart) ?? back.at(-1)
  return last ? clampScrollLeft(last.end + inset - viewportWidth, metrics) : 0
}

/**
 * The scroll position that shows a button in full, clear of the chevrons; `null` when it already
 * is. A button wider than the room between the chevrons shows its start.
 */
export function toolbarScrollRevealTarget(
  item: ToolbarScrollItem,
  metrics: ToolbarScrollMetrics,
  inset = TOOLBAR_SCROLL_CHEVRON_INSET_PX,
): number | null {
  const { scrollLeft, viewportWidth } = metrics
  const chevrons = toolbarScrollChevrons(metrics)
  const visibleStart = scrollLeft + (chevrons.left ? inset : 0)
  const visibleEnd = scrollLeft + viewportWidth - (chevrons.right ? inset : 0)
  if (
    item.start >= visibleStart - EDGE_TOLERANCE_PX &&
    item.end <= visibleEnd + EDGE_TOLERANCE_PX
  ) {
    return null
  }
  const startTarget = item.start - inset
  const endTarget = item.end + inset - viewportWidth
  const target = item.start < visibleStart ? startTarget : Math.min(startTarget, endTarget)
  const clamped = clampScrollLeft(target, metrics)
  return Math.abs(clamped - scrollLeft) <= EDGE_TOLERANCE_PX ? null : clamped
}

const ITEM_SELECTOR = '[data-toolbar-item]'

const readMetrics = (viewport: HTMLElement): ToolbarScrollMetrics => ({
  scrollLeft: viewport.scrollLeft,
  viewportWidth: viewport.clientWidth,
  contentWidth: viewport.scrollWidth,
})

const measureItem = (element: Element, viewport: HTMLElement): ToolbarScrollItem => {
  const rect = element.getBoundingClientRect()
  const start = rect.left - viewport.getBoundingClientRect().left + viewport.scrollLeft
  return { start, end: start + rect.width }
}

const scrollBehavior = (): ScrollBehavior =>
  window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'

/**
 * One chevron: outside the tab order (the tools are reached by Tab, which scrolls them into view)
 * and it does not take the focus on a click, so hiding it at the row's end leaves the focus alone.
 */
export function ToolbarScrollChevron({
  direction,
  onClick,
  labels = TOOLBAR_SCROLL_LABELS,
  size,
}: {
  direction: ToolbarScrollDirection
  onClick?: () => void
  labels?: Record<ToolbarScrollDirection, string>
  size?: IconButtonProps['size']
}) {
  const Icon = direction === 'left' ? ChevronLeft : ChevronRight
  return (
    <div className="toolbar-scroll-chevron" data-direction={direction}>
      <IconButton
        label={labels[direction]}
        size={size}
        tabIndex={-1}
        onMouseDown={(event) => event.preventDefault()}
        onClick={onClick}
      >
        <Icon size={16} />
      </IconButton>
    </div>
  )
}

export function ToolbarScroll({
  children,
  revealKey,
  className,
  contentClassName,
  labels,
  chevronSize,
}: ToolbarScrollProps) {
  const viewportRef = useRef<HTMLDivElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  const [chevrons, setChevrons] = useState({ left: false, right: false })

  const updateChevrons = useCallback(() => {
    const viewport = viewportRef.current
    if (!viewport) return
    const next = toolbarScrollChevrons(readMetrics(viewport))
    setChevrons((current) =>
      current.left === next.left && current.right === next.right ? current : next,
    )
  }, [])

  useEffect(() => {
    const viewport = viewportRef.current
    const content = contentRef.current
    if (!viewport || !content) return
    updateChevrons()
    const observer = new (ownerWindow(viewport).ResizeObserver)(updateChevrons)
    observer.observe(viewport)
    observer.observe(content)
    return () => observer.disconnect()
  }, [updateChevrons])

  /**
   * The item the row last brought into view, while the row has neither scrolled nor changed size
   * since: revealing it again measures nothing (ELA round 5).
   */
  const revealed = useRef<Element | null>(null)
  const reveal = useCallback((element: Element) => {
    const viewport = viewportRef.current
    if (!viewport) return
    const left = toolbarScrollRevealTarget(measureItem(element, viewport), readMetrics(viewport))
    if (left !== null) viewport.scrollTo({ left, behavior: scrollBehavior() })
    else revealed.current = element
  }, [])

  useEffect(() => {
    const viewport = viewportRef.current
    const content = contentRef.current
    if (!viewport || !content) return
    const moved = () => {
      revealed.current = null
    }
    const observer = new (ownerWindow(viewport).ResizeObserver)(moved)
    observer.observe(viewport)
    observer.observe(content)
    viewport.addEventListener('scroll', moved, { passive: true })
    return () => {
      observer.disconnect()
      viewport.removeEventListener('scroll', moved)
    }
  }, [])

  // Measured in the next frame, not in the effect after the commit: reading the row's layout there
  // forced a layout of the whole page after every commit that changed the key (a placement's
  // contextual tab, ~21 ms on a large design).
  useEffect(() => {
    if (!revealKey) return
    const viewport = viewportRef.current
    if (!viewport) return
    const view = ownerWindow(viewport)
    const frame = view.requestAnimationFrame(() => {
      const item = viewport.querySelector(`[data-toolbar-item="${CSS.escape(revealKey)}"]`)
      if (item && item !== revealed.current) reveal(item)
    })
    return () => view.cancelAnimationFrame(frame)
  }, [revealKey, reveal])

  const scrollBy = (direction: ToolbarScrollDirection) => {
    const viewport = viewportRef.current
    if (!viewport) return
    const items = Array.from(viewport.querySelectorAll(ITEM_SELECTOR), (element) =>
      measureItem(element, viewport),
    )
    viewport.scrollTo({
      left: toolbarScrollClickTarget(direction, readMetrics(viewport), items),
      behavior: scrollBehavior(),
    })
  }

  return (
    <div
      className={cn('toolbar-scroll', className)}
      style={{ '--toolbar-scroll-inset': `${TOOLBAR_SCROLL_CHEVRON_INSET_PX}px` } as CSSProperties}
    >
      <div
        ref={viewportRef}
        className="toolbar-scroll-viewport"
        onScroll={updateChevrons}
        // A button focused by keyboard is brought clear of the chevrons; a click leaves the row be.
        onFocus={(event) => {
          if (event.target !== event.currentTarget && event.target.matches(':focus-visible')) {
            reveal(event.target)
          }
        }}
      >
        <div ref={contentRef} className={cn('toolbar-scroll-content', contentClassName)}>
          {children}
        </div>
      </div>
      {chevrons.left && (
        <ToolbarScrollChevron
          direction="left"
          labels={labels}
          size={chevronSize}
          onClick={() => scrollBy('left')}
        />
      )}
      {chevrons.right && (
        <ToolbarScrollChevron
          direction="right"
          labels={labels}
          size={chevronSize}
          onClick={() => scrollBy('right')}
        />
      )}
    </div>
  )
}
