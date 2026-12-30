/**
 * What a React Three Fiber `<Canvas>` reads of its window (tile windows plan, TW11), taken from the
 * window the canvas renders in rather than the global one:
 *
 * - `resize`: its size is measured with that window's `ResizeObserver`, so a canvas in a tile
 *   window follows that window's layout (the main window's observer does not see it: the canvas
 *   kept its first size, stretched by CSS, blurry and with pointer motion scaled by the stale size).
 * - `dpr`: R3F's default ratio reads the global `devicePixelRatio`; a tile window on another
 *   display (or zoomed differently) draws at its own, clamped as R3F's default `[1, 2]`, and follows
 *   changes of it.
 */
import { useContext, useEffect, useMemo, useState } from 'react'
import type { AppWindow } from './owner'
import { mainWindow } from './registry'
import { TileWindowContext } from './tile-window-context'

/** R3F's default pixel ratio range, kept for every canvas. */
export const CANVAS_DPR_RANGE = [1, 2] as const

/** The pixel ratio a canvas draws at in a window whose `devicePixelRatio` is `ratio`. */
export function canvasDpr(ratio: number | undefined): number {
  const [low, high] = CANVAS_DPR_RANGE
  return Math.min(Math.max(ratio || 1, low), high)
}

/** The `resize` and `dpr` props of a `<Canvas>` for the window this component renders in. */
export function useCanvasWindow(): {
  resize: { polyfill?: typeof ResizeObserver }
  dpr: number
} {
  const win = (useContext(TileWindowContext)?.window ?? mainWindow()) as AppWindow | undefined
  const resize = useMemo(() => ({ polyfill: win?.ResizeObserver }), [win])
  const [ratio, setRatio] = useState(() => win?.devicePixelRatio)
  useEffect(() => {
    if (!win) return
    let query: MediaQueryList | null = null
    const follow = () => {
      setRatio(win.devicePixelRatio)
      query?.removeEventListener('change', follow)
      // A query for the ratio now; it changes once when the ratio does (another display, zoom).
      query = win.matchMedia?.(`(resolution: ${win.devicePixelRatio}dppx)`) ?? null
      query?.addEventListener('change', follow)
    }
    follow()
    return () => query?.removeEventListener('change', follow)
  }, [win])
  return { resize, dpr: canvasDpr(ratio) }
}
