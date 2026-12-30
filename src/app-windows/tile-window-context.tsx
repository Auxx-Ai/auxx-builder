/**
 * The window a component renders in (tile windows plan, TW11; brief, case 2): a tile window's
 * portal provides its `window` and `document`, so components without an element at hand (a hook
 * that listens, a portal, a measurement) use the tile's window rather than the global one. Outside
 * a tile window it is the main window.
 */
import { createContext, useContext } from 'react'
import { mainWindow } from './registry'

/** A window and its document. */
export interface TileWindow {
  readonly window: Window
  readonly document: Document
}

/** Provided by the tile window's portal (`src/shell/ui/workspace/tile-window.tsx`); null: main. */
export const TileWindowContext = createContext<TileWindow | null>(null)

const requireMain = (): Window => {
  const win = mainWindow()
  if (!win) throw new Error('TileWindow: no window outside a browser')
  return win
}

/**
 * The main window as a `TileWindow`. Read lazily, so a component rendered outside a browser (a
 * unit test rendering to a string) may take it as long as it reads it only in effects and events.
 */
export const MAIN_TILE_WINDOW: TileWindow = Object.freeze({
  get window() {
    return requireMain()
  },
  get document() {
    return requireMain().document
  },
})

/** The window and document this component renders in. */
export function useTileWindow(): TileWindow {
  return useContext(TileWindowContext) ?? MAIN_TILE_WINDOW
}
