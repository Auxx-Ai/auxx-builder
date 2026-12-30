/**
 * Where menus, dialogs, popovers and tooltips are portalled: the router keeps a hidden app mounted,
 * so its overlays go into an element inside that app's slot. While the app is hidden its overlays
 * are not rendered at all: an open or closing overlay of a hidden app would otherwise keep its
 * page-wide effects (Radix hides every other element from assistive technology, locks scrolling and
 * turns off pointer events on the body), and a closing one never finishes, since its exit animation
 * never runs outside the page. An overlay still open comes back when the app is shown again. Absent
 * (the Shopify embed, tests, outside the router): the document's body, as before.
 *
 * Overlays follow the window that opened them (tile windows brief, "Portals follow the opener"):
 * inside a tile window (`TileWindowContext`) an app slot's element of the main window is not
 * used, and they go into the tile window's body. A dialog the app renders outside every tile window
 * (a command's dialog, opened by a chord typed in a tile window) opens in the app window the person
 * is using (`useWindowOnOpen`), and stays there until it opens again or its window closes (then
 * it moves to the main window, still open).
 */
import {
  type ComponentType,
  createContext,
  createElement,
  useContext,
  useState,
  useSyncExternalStore,
} from 'react'
import {
  appWindows,
  focusedAppWindow,
  mainWindow,
  subscribeAppWindows,
} from '../../app-windows/registry'
import { type TileWindow, TileWindowContext } from '../../app-windows/tile-window-context'

/** The overlays' element of an app slot, and whether the app is hidden. */
export interface PortalContainerValue {
  container: HTMLElement | null
  hidden: boolean
}

const PortalContainerContext = createContext<PortalContainerValue | null>(null)

/** Gives the overlays below an element to portal into (the router's app slots). */
export const PortalContainerProvider = PortalContainerContext.Provider

/**
 * The provided element, or in a tile window (`tile` not null) the provided element when it is in
 * that window's document, else the tile window's body.
 */
function containerIn(
  value: PortalContainerValue | null,
  tile: TileWindow | null,
): HTMLElement | undefined {
  const container = value?.container ?? undefined
  if (!tile || container?.ownerDocument === tile.document) return container
  return tile.document.body
}

/** Whether the app around is hidden by the router (kept mounted while another app shows). */
export function useAppHidden(): boolean {
  return useContext(PortalContainerContext)?.hidden ?? false
}

/** The element overlays portal into; undefined for the main document's body. */
export function usePortalContainer(): HTMLElement | undefined {
  return containerIn(useContext(PortalContainerContext), useContext(TileWindowContext))
}

/** The tile window the person is using; null for the main window. */
function usedTileWindow(): TileWindow | null {
  const win = focusedAppWindow()
  return win && win !== mainWindow() ? { window: win, document: win.document } : null
}

/**
 * The tile window an overlay rendered outside every tile window opens in: the one in use each time
 * `open` turns true (null: the main window), kept while it is open and closing, so an open dialog
 * does not move with the focus. When that window closes while the overlay is open, null (it moves
 * to the main window and stays usable). Inside a tile window: null (its own context applies).
 */
export function useWindowOnOpen(open: boolean | undefined): TileWindow | null {
  const inTile = useContext(TileWindowContext) !== null
  const windows = useSyncExternalStore(subscribeAppWindows, appWindows, appWindows)
  const [opened, setOpened] = useState<{ open: boolean; tile: TileWindow | null }>({
    open: false,
    tile: null,
  })
  let current = opened
  if (!!open !== opened.open) {
    current = { open: !!open, tile: open && !inTile ? usedTileWindow() : opened.tile }
    setOpened(current)
  }
  return keptWindow(current.tile, windows)
}

/** `tile` while its window is still one of `windows`, else null (the main window). */
export function keptWindow(tile: TileWindow | null, windows: readonly Window[]): TileWindow | null {
  return tile && windows.includes(tile.window) ? tile : null
}

const FirstOpenContext = createContext(true)

/** Around a surface's root: `useFirstOpen`'s `opened`, for its content. */
export const FirstOpenProvider = FirstOpenContext.Provider

/** Whether the content of the surface around has been asked for (`useFirstOpen`). */
export const useFirstOpened = () => useContext(FirstOpenContext)

/**
 * For the root of a portalled surface (a dialog, a menu, a popover), around its props: whether it
 * has opened yet. Closed, its content is on no page, yet its portal, presences and providers render
 * with everything around it, for each of the dozens of surfaces on screen and on every list row; so
 * the content waits for the first open, and stays for its exit animation and the next open.
 */
export function useFirstOpen(props: {
  open?: boolean
  defaultOpen?: boolean
  onOpenChange?(open: boolean): void
}): { opened: boolean; onOpenChange(open: boolean): void } {
  const [opened, setOpened] = useState(!!props.defaultOpen)
  if (props.open && !opened) setOpened(true)
  return {
    opened: opened || !!props.open,
    onOpenChange: (open) => {
      if (open) setOpened(true)
      props.onOpenChange?.(open)
    },
  }
}

/**
 * A Radix (or vaul) `Portal` that portals into `usePortalContainer()` unless it is given a
 * `container` of its own, and renders nothing while its app is hidden.
 */
export function withPortalContainer<P extends { container?: Element | DocumentFragment | null }>(
  Portal: ComponentType<P>,
): ComponentType<P> {
  function ContainedPortal(props: P) {
    const value = useContext(PortalContainerContext)
    const container = containerIn(value, useContext(TileWindowContext))
    if (value?.hidden) return null
    return createElement(Portal, { container, ...props })
  }
  return ContainedPortal
}
