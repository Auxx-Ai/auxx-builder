/**
 * Which menu a right-click inside a context menu's trigger gets: the app's menu, the browser's own
 * (a text being edited, an input: spelling, paste as text), or none (a tool runs, so a slip of the
 * hand opens nothing). Used by the PDF app's panes and lists and by `RowContextMenu`.
 *
 * A listener on the trigger's element, below React's: it stops the event before the trigger sees
 * it, with or without the browser's default.
 */
import { type RefObject, useEffect, useRef } from 'react'
import { isElement } from '../../app-windows/dom-guards'

export type ContextMenuGate = (target: Element) => 'menu' | 'browser' | 'none'

/** Where the browser's own menu stays: fields and text being edited. */
const EDITABLE = 'input,textarea,select,[contenteditable=true]'

export function useContextMenuGate(root: RefObject<HTMLElement | null>, gate: ContextMenuGate) {
  const latest = useRef(gate)
  latest.current = gate
  useEffect(() => {
    const element = root.current
    if (!element) return
    const context = (event: MouseEvent) => {
      const target = isElement(event.target) ? event.target : element
      const answer = target.closest(EDITABLE) ? 'browser' : latest.current(target)
      if (answer === 'menu') return
      event.stopPropagation()
      if (answer === 'none') event.preventDefault()
    }
    element.addEventListener('contextmenu', context)
    return () => element.removeEventListener('contextmenu', context)
  }, [root])
}
