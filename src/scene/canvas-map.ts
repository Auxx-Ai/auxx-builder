/**
 * What the app keeps per viewport canvas: a `WeakMap` by canvas that also forgets a canvas when its
 * viewport closes (`releaseCanvas`, called when the canvas's renderer is disposed).
 *
 * A plain `WeakMap` is not enough. Its values are the editor's handlers, which know the canvas that
 * was current when they were made, the one of the tab before. So each canvas led to the handlers of
 * the one before it, and every viewport ever opened stayed in memory until a reload.
 */
const maps: WeakMap<HTMLCanvasElement, unknown>[] = []

/** A module's own map by canvas. Call it once, at module level: it is kept for the page's life. */
export function canvasMap<T>(): WeakMap<HTMLCanvasElement, T> {
  const map = new WeakMap<HTMLCanvasElement, T>()
  maps.push(map)
  return map
}

/** Forgets everything kept for `canvas`, whose viewport is gone for good. */
export function releaseCanvas(canvas: HTMLCanvasElement): void {
  for (const map of maps) map.delete(canvas)
}
