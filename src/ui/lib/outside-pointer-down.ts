import { type RefObject, useEffect, useRef } from 'react'
import { listenAppWindows } from '../../app-windows/listen'

/**
 * Calls `onOutside` for a press (`pointerdown`, in the capture phase) outside the element of `ref`,
 * the dismiss of a menu, a popover or a chip; a press with no element mounted counts as outside.
 * The press goes on to what it hit. It listens on `target` (the document or window the element is
 * shown in), or in every app window without one, and only while `enabled`.
 */
export function useOutsidePointerDown(
  ref: RefObject<Element | null>,
  onOutside: (event: PointerEvent) => void,
  { target, enabled = true }: { target?: Document | Window; enabled?: boolean } = {},
): void {
  const latest = useRef(onOutside)
  latest.current = onOutside
  useEffect(() => {
    if (!enabled) return
    const press = (event: PointerEvent) => {
      if (!ref.current?.contains(event.target as Node)) latest.current(event)
    }
    if (!target) return listenAppWindows('window', 'pointerdown', press, true)
    target.addEventListener('pointerdown', press as EventListener, true)
    return () => target.removeEventListener('pointerdown', press as EventListener, true)
  }, [ref, target, enabled])
}
