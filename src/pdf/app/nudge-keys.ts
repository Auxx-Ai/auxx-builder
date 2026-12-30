/**
 * The arrow keys of the PDF app's nudge: a plain or Shift arrow, with the focus on the page view
 * (or nowhere) and no pointer button held, is offered to `nudge`; when it takes the key the
 * browser's default is prevented. Alt with an arrow keeps its uses (Alt ← Back, Alt ↑/↓ in the
 * Pages section); fields, menus, dialogs and the sidebar's lists keep theirs.
 */
import { listenAppWindows } from '../../app-windows/listen'
import { useEffect, useRef } from 'react'
import { arrowDirection, type NudgeDirection } from '../../shell/tools/selection-nudge'
import { pdfKeyIgnored } from './keys'
import { useAppShown } from '../../shell/app-visibility'

/** Where an arrow may nudge: the page view, or no focused element (the document body). */
export function nudgeFocusAllowed(target: EventTarget | null): boolean {
  const element = target as { closest?: (selector: string) => unknown; tagName?: string } | null
  if (!element?.closest) return true
  if (element.tagName === 'BODY' || element.tagName === 'HTML') return true
  return !!element.closest('[data-pdf-page-view]')
}

/** The nudge an arrow key event asks for, or null when the key is not one for the nudge. */
export function nudgeKeyOf(event: {
  key: string
  altKey: boolean
  ctrlKey: boolean
  metaKey: boolean
  shiftKey: boolean
  target: EventTarget | null
  defaultPrevented: boolean
}): { direction: NudgeDirection; large: boolean } | null {
  const direction = arrowDirection(event.key)
  if (!direction || event.altKey || event.ctrlKey || event.metaKey) return null
  if (pdfKeyIgnored(event) || !nudgeFocusAllowed(event.target)) return null
  return { direction, large: event.shiftKey }
}

/**
 * Binds the arrows on the window: `nudge` answers whether it used the key (it moved, or posted a
 * refusal). A key pressed while a pointer button is held (a drag) is not offered.
 */
export function usePdfNudgeKeys(
  nudge: (direction: NudgeDirection, large: boolean) => boolean,
): void {
  const latest = useRef(nudge)
  latest.current = nudge
  // A hidden PDF app (kept mounted by the router) takes no key.
  const shown = useAppShown()
  useEffect(() => {
    let buttons = 0
    if (!shown) return
    const pointer = (event: PointerEvent) => {
      buttons = event.buttons
    }
    const keyDown = (event: KeyboardEvent) => {
      if (buttons) return
      const key = nudgeKeyOf(event)
      if (key && latest.current(key.direction, key.large)) event.preventDefault()
    }
    const stops = [
      listenAppWindows('window', 'pointerdown', pointer, { capture: true }),
      listenAppWindows('window', 'pointerup', pointer, { capture: true }),
      listenAppWindows('window', 'pointercancel', pointer, { capture: true }),
      listenAppWindows('window', 'keydown', keyDown),
    ]
    return () => {
      for (const stop of stops) stop()
    }
  }, [shown])
}
