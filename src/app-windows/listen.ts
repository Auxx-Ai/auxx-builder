/**
 * App-wide listeners (tile windows brief, case 1): a keydown typed in a tile window
 * reaches only that window's listeners (spike `TW-0`: 0 of 3 keys seen by the main window), so a
 * listener that must hear the whole app attaches to every app window, and to each window added
 * later. Only for real DOM events: each happens in exactly one window, so the handler runs once.
 * Custom app events go through the app event bus (`dispatchAppEvent`, `listenAppEvent` in
 * `./app-events`), never through the windows, where a handler would run once per open window.
 */
import { appWindows, subscribeAppWindows } from './registry'

/** Which object of each window a listener goes on. */
export type AppWindowsTarget = 'window' | 'document'

const captureOf = (options: boolean | AddEventListenerOptions | undefined) =>
  typeof options === 'boolean' ? options : (options?.capture ?? false)

/**
 * Listens on every app window's `window` (or `document`), including windows added later, until
 * the returned function runs; a removed window is left. `once` ends the listener in every window
 * after the first event in any of them, and an aborted `signal` ends it as the function does.
 */
export function listenAppWindows<K extends keyof WindowEventMap>(
  target: 'window',
  type: K,
  handler: (event: WindowEventMap[K]) => void,
  options?: boolean | AddEventListenerOptions,
): () => void
export function listenAppWindows<K extends keyof DocumentEventMap>(
  target: 'document',
  type: K,
  handler: (event: DocumentEventMap[K]) => void,
  options?: boolean | AddEventListenerOptions,
): () => void
export function listenAppWindows(
  target: AppWindowsTarget,
  type: string,
  handler: (event: Event) => void,
  options?: boolean | AddEventListenerOptions,
): () => void
export function listenAppWindows(
  target: AppWindowsTarget,
  type: string,
  handler: (event: Event) => void,
  options?: boolean | AddEventListenerOptions,
): () => void {
  const capture = captureOf(options)
  const once = typeof options === 'object' && options.once === true
  const signal = typeof options === 'object' ? options.signal : undefined
  const attachOptions = {
    capture,
    passive: typeof options === 'object' ? options.passive : undefined,
  }
  // An object, not the bare flag: Node's EventTarget (the unit tests) ignores a boolean here.
  const removeOptions = { capture }
  const attached = new Map<Window, EventTarget>()
  let stopped = false

  const listener = (event: Event) => {
    if (once) stop()
    handler(event)
  }
  const sync = () => {
    const current = appWindows()
    for (const [win, on] of attached) {
      if (current.includes(win)) continue
      on.removeEventListener(type, listener, removeOptions)
      attached.delete(win)
    }
    for (const win of current) {
      if (attached.has(win)) continue
      const on: EventTarget = target === 'window' ? win : win.document
      on.addEventListener(type, listener, attachOptions)
      attached.set(win, on)
    }
  }
  const unsubscribe = subscribeAppWindows(sync)
  function stop() {
    if (stopped) return
    stopped = true
    unsubscribe()
    signal?.removeEventListener('abort', stop)
    for (const on of attached.values()) on.removeEventListener(type, listener, removeOptions)
    attached.clear()
  }

  if (signal?.aborted) {
    stop()
    return stop
  }
  signal?.addEventListener('abort', stop)
  sync()
  return stop
}
