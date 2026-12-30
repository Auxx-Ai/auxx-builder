import { isElement, isInputLike } from '../../app-windows/dom-guards'
import { type PointerEvent, type MouseEvent, useEffect, useRef } from 'react'

const HOLD_MS = 450
/** A finger that moved this far scrolls the list. */
const SLOP_PX = 10

/**
 * A finger held on a row of a phone's browser sheet (phone and tablet layout, PT7): `onHold`, and
 * the click of its release is dropped. Elsewhere (`data-phone-sheet`) rows show their checkboxes.
 */
export function useRowHold(onHold: (() => void) | undefined) {
  const press = useRef<{ x: number; y: number; timer: number; view: Window } | null>(null)
  const held = useRef(false)
  const run = useRef(onHold)
  run.current = onHold
  const cancel = () => {
    if (press.current) press.current.view.clearTimeout(press.current.timer)
    press.current = null
  }
  useEffect(() => cancel, [])
  return {
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      cancel()
      held.current = false
      const row = event.currentTarget
      const view = row.ownerDocument.defaultView
      if (!run.current || !view || event.pointerType === 'mouse' || !event.isPrimary) return
      if (!row.closest('[data-phone-sheet]')) return
      // A press in the row's open ⋯ menu bubbles here through its portal; one in the rename field
      // is the field's own.
      const { target } = event
      if (!isElement(target) || !row.contains(target) || isInputLike(target)) return
      const timer = view.setTimeout(() => {
        press.current = null
        held.current = true
        run.current?.()
      }, HOLD_MS)
      press.current = { x: event.clientX, y: event.clientY, timer, view }
    },
    onPointerMove: (event: PointerEvent<HTMLElement>) => {
      const from = press.current
      if (from && Math.hypot(event.clientX - from.x, event.clientY - from.y) > SLOP_PX) cancel()
    },
    onPointerUp: cancel,
    onPointerCancel: cancel,
    onContextMenu: (event: MouseEvent<HTMLElement>) => {
      if (press.current || held.current) event.preventDefault()
    },
    onClickCapture: (event: MouseEvent<HTMLElement>) => {
      if (!held.current) return
      held.current = false
      event.preventDefault()
      event.stopPropagation()
    },
  }
}
