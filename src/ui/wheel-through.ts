import { useEffect, type RefObject } from 'react'

/**
 * Sends a wheel turned over a canvas overlay (a measurement badge, a distance helper) on to the
 * canvas, so the view zooms or pans as it would with the pointer on the canvas itself. The overlays
 * are the canvas's siblings, outside the element the camera's wheel listener sits on.
 */
export function wheelThrough(event: WheelEvent, canvas: HTMLElement) {
  event.preventDefault()
  // The original goes no further: where an overlay does sit inside the listening element (the PDF
  // tool badges), it would otherwise zoom a second time.
  event.stopPropagation()
  const win = canvas.ownerDocument.defaultView
  if (!win) return
  canvas.dispatchEvent(
    new win.WheelEvent('wheel', {
      bubbles: true,
      cancelable: true,
      clientX: event.clientX,
      clientY: event.clientY,
      screenX: event.screenX,
      screenY: event.screenY,
      deltaX: event.deltaX,
      deltaY: event.deltaY,
      deltaZ: event.deltaZ,
      deltaMode: event.deltaMode,
      ctrlKey: event.ctrlKey,
      metaKey: event.metaKey,
      shiftKey: event.shiftKey,
      altKey: event.altKey,
    }),
  )
}

/**
 * Passes every wheel over one of `helpers` (the overlay nodes by id) to `canvas` (`wheelThrough`).
 * One capturing listener on the canvas's document serves them all, however often the badges
 * remount.
 */
export function useWheelThrough(
  canvas: HTMLElement | null,
  helpers: RefObject<ReadonlyMap<string, HTMLElement>>,
) {
  useEffect(() => {
    if (!canvas) return
    const doc = canvas.ownerDocument
    const wheel = (event: WheelEvent) => {
      const target = event.target as Node | null
      if (!target) return
      for (const node of helpers.current.values()) {
        if (node.contains(target)) return wheelThrough(event, canvas)
      }
    }
    doc.addEventListener('wheel', wheel, { capture: true, passive: false })
    return () => doc.removeEventListener('wheel', wheel, { capture: true })
  }, [canvas, helpers])
}
