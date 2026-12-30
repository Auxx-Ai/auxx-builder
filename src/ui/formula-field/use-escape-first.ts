/**
 * Escape taken by a field inside a dialog or popover: those listen in the document's capture phase,
 * so a field's own key handler runs too late to keep them open. This one runs on the window, ahead
 * of them, while focus is inside `root`, and the key goes no further.
 */
import { type RefObject, useEffect, useRef } from 'react'

export function useEscapeFirst(root: RefObject<HTMLElement | null>, onEscape?: () => void): void {
  const latest = useRef(onEscape)
  latest.current = onEscape
  const active = !!onEscape
  useEffect(() => {
    const view = root.current?.ownerDocument.defaultView
    if (!active || !view) return
    const listen = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !root.current?.contains(event.target as Node)) return
      event.preventDefault()
      event.stopPropagation()
      latest.current?.()
    }
    view.addEventListener('keydown', listen, true)
    return () => view.removeEventListener('keydown', listen, true)
  }, [root, active])
}
