/**
 * The app event bus (tile windows brief, case 1): custom app events (`SCENE_CAMERA_FLUSH_EVENT`,
 * the field panel's resize, the keyboard recorder's start, the touch numeric sheet's cancel) are
 * the app's, not a window's. They go through one `EventTarget` shared by every app window, so a
 * listener hears each event once however many tile windows are open. Real DOM events happen in
 * exactly one window and use `listenAppWindows` or the window of their element instead.
 */

const bus = new EventTarget()

/**
 * Sends `event` to the app's listeners, once; false when a listener called `preventDefault` on a
 * cancelable event. Use for custom app events instead of `window.dispatchEvent`.
 */
export function dispatchAppEvent(event: Event): boolean {
  return bus.dispatchEvent(event)
}

/**
 * Listens for the app event `type` until the returned function runs; `once` and `signal` work as
 * in `addEventListener`.
 */
export function listenAppEvent(
  type: string,
  handler: (event: Event) => void,
  options?: Pick<AddEventListenerOptions, 'once' | 'signal'>,
): () => void {
  const listener = (event: Event) => handler(event)
  bus.addEventListener(type, listener, options)
  return () => bus.removeEventListener(type, listener)
}
