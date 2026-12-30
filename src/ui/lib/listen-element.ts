/** Several listeners on one element, taken off together. */

export type ElementListeners = {
  [K in keyof HTMLElementEventMap]?: (event: HTMLElementEventMap[K]) => void
}

/**
 * Adds every handler of `listeners` to `target` and returns the function that removes them all,
 * so a tool's effect reads `return listenElement(canvas, { pointerdown, pointermove, pointerup })`.
 */
export function listenElement(
  target: HTMLElement,
  listeners: ElementListeners,
  options?: AddEventListenerOptions,
): () => void {
  const entries = Object.entries(listeners).filter(([, handler]) => handler) as [
    string,
    EventListener,
  ][]
  for (const [type, handler] of entries) target.addEventListener(type, handler, options)
  return () => {
    for (const [type, handler] of entries) target.removeEventListener(type, handler, options)
  }
}
