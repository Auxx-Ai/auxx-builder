import * as React from 'react'
import { isElement, isHTMLElement } from '../../app-windows/dom-guards'
import { listenAppWindows } from '../../app-windows/listen'
import { ownerWindow } from '../../app-windows/owner'
import { cn } from '../lib/utils'
import { scrollElementIntoViewport } from './scroll-area'
import {
  keptWhileEditing,
  nextHeight,
  openingHeight,
  settledHeight,
  type SheetHeight,
  type SheetHeights,
} from './property-sheet-model'
import './property-sheet.css'

/** A phone on its side: the sheet is a panel at the right edge, without heights. */
const SIDEWAYS_QUERY = '(orientation: landscape) and (max-height: 500px)'
/** A press moves this far before it drags the sheet, CSS px. */
const DRAG_START_PX = 6
/** What a finger drags for itself: the sheet does not move with it. */
const OWN_DRAG =
  'input, textarea, select, [contenteditable="true"], [role="slider"], [role="separator"], [data-list-drag-handle], [draggable="true"], canvas'
const TEXT_FIELD = 'input, textarea, [contenteditable="true"]'

/** The height the user last gave a sheet, kept while the app runs. */
let lastHeight: SheetHeight = 'half'
/** Whether the last press was on a drawing (`openingHeight`). */
let pressedDrawing = false
if (typeof window !== 'undefined')
  listenAppWindows(
    'window',
    'pointerdown',
    (event) => {
      pressedDrawing = isElement(event.target) && !!event.target.closest('.viewport canvas')
    },
    { capture: true, passive: true },
  )

function useSideways(): boolean {
  return React.useSyncExternalStore(
    (listener) => {
      const query = window.matchMedia(SIDEWAYS_QUERY)
      query.addEventListener('change', listener)
      return () => query.removeEventListener('change', listener)
    },
    () => window.matchMedia(SIDEWAYS_QUERY).matches,
    () => false,
  )
}

interface Drag {
  y: number
  /** The sheet's height when the drag took over. */
  from: number
  lastY: number
  lastAt: number
  /** px/ms, positive upward. */
  velocity: number
}

/**
 * The property sheet of a phone (phone and tablet layout, PT4): above the dock, three heights by
 * dragging its handle or header or tapping the handle; dragging down from the top of its fields
 * lowers it too, any other drag there scrolls them. On its side the phone gets it as a panel at the
 * right edge. A field being edited keeps it at half height or more.
 */
export function PropertySheet({
  label,
  className,
  header,
  children,
}: {
  label: string
  className?: string
  /** The title row, the summary and what else shows at `peek`. */
  header: React.ReactNode
  children: React.ReactNode
}) {
  const sideways = useSideways()
  const [height, setHeight] = React.useState<SheetHeight>(() =>
    openingHeight(lastHeight, pressedDrawing),
  )
  const [notice, setNotice] = React.useState(false)
  const sheetRef = React.useRef<HTMLElement>(null)
  const chromeRef = React.useRef<HTMLDivElement>(null)
  const bodyRef = React.useRef<HTMLDivElement>(null)
  const drag = React.useRef<Drag | null>(null)
  const press = React.useRef<{ y: number; id: number } | null>(null)
  const dragged = React.useRef(false)
  const heightRef = React.useRef(height)
  heightRef.current = height

  // The peek height is the chrome's own, and the sheet's transition needs it as a length.
  React.useLayoutEffect(() => {
    const chrome = chromeRef.current
    const sheet = sheetRef.current
    if (!chrome || !sheet || sideways) return
    const measure = () => sheet.style.setProperty('--sheet-peek', `${chrome.offsetHeight}px`)
    measure()
    const observer = new (ownerWindow(chrome).ResizeObserver)(measure)
    observer.observe(chrome)
    return () => observer.disconnect()
  }, [sideways])

  const editing = () => {
    const active = sheetRef.current?.ownerDocument.activeElement
    return (
      isHTMLElement(active) && active.matches(TEXT_FIELD) && !!bodyRef.current?.contains(active)
    )
  }
  const rest = (wanted: SheetHeight) => {
    const next = keptWhileEditing(wanted, editing())
    setNotice(next !== wanted)
    lastHeight = next
    setHeight(next)
  }
  const heights = (): SheetHeights => {
    const win = ownerWindow(sheetRef.current)
    const style = win.getComputedStyle(sheetRef.current!)
    const full = Number.parseFloat(style.maxHeight) || win.innerHeight * 0.85
    return { peek: chromeRef.current!.offsetHeight, half: full * 0.52, full }
  }
  const startDrag = (y: number, at: number) => {
    const sheet = sheetRef.current
    if (!sheet) return
    drag.current = { y, from: sheet.offsetHeight, lastY: y, lastAt: at, velocity: 0 }
    sheet.dataset.dragging = ''
  }
  const moveDrag = (y: number, at: number) => {
    const sheet = sheetRef.current
    const current = drag.current
    if (!sheet || !current) return
    if (at > current.lastAt) {
      const speed = (current.lastY - y) / (at - current.lastAt)
      current.velocity = current.velocity * 0.4 + speed * 0.6
    }
    current.lastY = y
    current.lastAt = at
    sheet.style.height = `${Math.max(48, current.from + current.y - y)}px`
  }
  const endDrag = (at: number, settle = true) => {
    const sheet = sheetRef.current
    const current = drag.current
    drag.current = null
    if (!sheet || !current) return
    const px = current.from + current.y - current.lastY
    delete sheet.dataset.dragging
    // From where the finger left it to its rest (the CSS height), animated.
    void sheet.offsetHeight
    sheet.style.removeProperty('height')
    if (!settle) return
    // A finger that stopped before it lifted no longer flicks.
    rest(settledHeight(px, at - current.lastAt > 80 ? 0 : current.velocity, heights()))
  }
  const latest = React.useRef({ startDrag, moveDrag, endDrag })
  latest.current = { startDrag, moveDrag, endDrag }

  // Dragging down from the top of the fields lowers the sheet. Touch events: the browser decides at
  // the first move whether it scrolls, and only a listener that is not passive can take the move.
  React.useEffect(() => {
    const body = bodyRef.current
    if (!body || sideways) return
    let start: { x: number; y: number } | null = null
    const down = (event: TouchEvent) => {
      start = null
      if (event.touches.length !== 1 || !isElement(event.target)) return
      if (event.target.closest(OWN_DRAG)) return
      for (
        let node: Element | null = event.target;
        node && node !== body;
        node = node.parentElement
      )
        if (node.scrollTop > 0) return
      start = { x: event.touches[0].clientX, y: event.touches[0].clientY }
    }
    const move = (event: TouchEvent) => {
      const touch = event.touches[0]
      if (!drag.current) {
        if (!start) return
        const dx = touch.clientX - start.x
        const dy = touch.clientY - start.y
        if (Math.abs(dx) < DRAG_START_PX && Math.abs(dy) < DRAG_START_PX) return
        if (dy <= Math.abs(dx) || !event.cancelable) {
          start = null
          return
        }
        latest.current.startDrag(touch.clientY, event.timeStamp)
      }
      event.preventDefault()
      latest.current.moveDrag(touch.clientY, event.timeStamp)
    }
    const up = (event: TouchEvent) => {
      if (start && drag.current) latest.current.endDrag(event.timeStamp, event.type === 'touchend')
      start = null
    }
    body.addEventListener('touchstart', down, { passive: true })
    body.addEventListener('touchmove', move, { passive: false })
    body.addEventListener('touchend', up)
    body.addEventListener('touchcancel', up)
    return () => {
      body.removeEventListener('touchstart', down)
      body.removeEventListener('touchmove', move)
      body.removeEventListener('touchend', up)
      body.removeEventListener('touchcancel', up)
    }
  }, [sideways])

  // A focused field stays above the keyboard: the sheet's fields scroll to it, once it takes the
  // focus and again when the keyboard has changed the sheet's height.
  React.useEffect(() => {
    const body = bodyRef.current
    if (!body) return
    const reveal = () => {
      const field = body.ownerDocument.activeElement
      if (!isHTMLElement(field) || !field.matches(TEXT_FIELD) || !body.contains(field)) return
      const viewport = field.closest<HTMLElement>('[data-slot="scroll-area-viewport"]')
      if (viewport) scrollElementIntoViewport(field, viewport, { padding: 16 })
    }
    const observer = new (ownerWindow(body).ResizeObserver)(reveal)
    observer.observe(body)
    body.addEventListener('focusin', reveal)
    return () => {
      observer.disconnect()
      body.removeEventListener('focusin', reveal)
    }
  }, [])

  const chromeDrag = sideways
    ? {}
    : {
        onPointerDown: (event: React.PointerEvent) => {
          dragged.current = false
          press.current = null
          // A press in the header's open ⋯ bubbles here through its portal.
          if (event.button !== 0 || !isElement(event.target)) return
          if (!event.currentTarget.contains(event.target)) return
          const active = event.currentTarget.ownerDocument.activeElement
          const typing = isHTMLElement(active) && active.matches(TEXT_FIELD)
          press.current =
            (typing && active.contains(event.target)) ||
            event.target.closest('.phone-properties-fixed')
              ? null
              : { y: event.clientY, id: event.pointerId }
        },
        onPointerMove: (event: React.PointerEvent<HTMLElement>) => {
          const pressed = press.current
          if (!pressed || pressed.id !== event.pointerId) return
          if (!drag.current) {
            if (Math.abs(event.clientY - pressed.y) < DRAG_START_PX) return
            dragged.current = true
            event.currentTarget.setPointerCapture(event.pointerId)
            startDrag(event.clientY, event.timeStamp)
          }
          moveDrag(event.clientY, event.timeStamp)
        },
        onPointerUp: (event: React.PointerEvent) => {
          press.current = null
          endDrag(event.timeStamp)
        },
        onPointerCancel: (event: React.PointerEvent) => {
          press.current = null
          endDrag(event.timeStamp, false)
        },
        // The release of a drag is no click of the button it began on.
        onClickCapture: (event: React.MouseEvent) => {
          if (!dragged.current) return
          dragged.current = false
          event.stopPropagation()
          event.preventDefault()
        },
        // A tap beside the title and its buttons is one on the handle.
        onClick: (event: React.MouseEvent) => {
          if (!isElement(event.target) || !event.currentTarget.contains(event.target)) return
          if (event.target.closest(`button, a, ${OWN_DRAG}, .phone-properties-fixed`)) return
          rest(nextHeight(height))
        },
      }

  return (
    <aside
      ref={sheetRef}
      className={cn('phone-properties-sheet', className)}
      data-height={sideways ? 'side' : height}
      aria-label={label}
    >
      <div ref={chromeRef} className="phone-properties-chrome" {...chromeDrag}>
        {!sideways && (
          <button
            type="button"
            className="phone-properties-handle"
            aria-label={
              height === 'full' ? 'Lower the properties sheet' : 'Raise the properties sheet'
            }
            aria-expanded={height !== 'peek'}
            // Tapping it does not end the edit of a field.
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => rest(nextHeight(height))}
          />
        )}
        {header}
        {notice && !sideways && (
          <p role="status" className="phone-properties-notice">
            Finish editing the current field first.
          </p>
        )}
      </div>
      <div ref={bodyRef} className="phone-properties-body" inert={!sideways && height === 'peek'}>
        {children}
      </div>
    </aside>
  )
}
