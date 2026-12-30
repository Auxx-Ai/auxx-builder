/**
 * The desktop platform's tile windows (tile windows plan, TW1, TW13, TW14): the renderer opens the
 * window itself, `window.open('about:blank', 'auxx-tile-<id>', features)`, and gets the child's
 * `Window` back at once to render into; the bridge's `tileWindows` names it first (the main process
 * keeps the settings until the window arrives), then places, focuses and reports it.
 */
import { tileWindowFeatures, tileWindowFrameName } from '../tile-window-frame'
import type { TileWindowHost } from '../../app-windows/tile-window-host'
import type { AuxxDesktopTileWindows } from './bridge-types'

/** `opener` is the app window that opens tile windows (the global one; a stand-in in tests). */
export function desktopTileWindows(
  bridge: AuxxDesktopTileWindows,
  opener: Pick<Window, 'open'> | null = globalThis.window ?? null,
): TileWindowHost {
  return {
    open(options) {
      bridge.configure(options.id, {
        title: options.title,
        fullScreen: options.fullScreen ?? false,
      })
      return (
        opener?.open(
          'about:blank',
          tileWindowFrameName(options.id),
          tileWindowFeatures(options.bounds),
        ) ?? null
      )
    },
    close: (id) => bridge.close(id),
    setBounds: (id, bounds) => bridge.setBounds(id, bounds),
    placement: (id) => bridge.placement(id),
    focus: (id) => bridge.focus(id),
    setTitle: (id, title) => bridge.configure(id, { title }),
    setRepresentedFile: (id, path) => bridge.configure(id, { representedFile: path }),
    setFullScreen: (id, fullScreen) => bridge.configure(id, { fullScreen }),
    displays: () => bridge.displays(),
    onClosed: (listener) => bridge.onClosed(listener),
    onPlacementChanged: (listener) => bridge.onPlacementChanged(listener),
    ...(bridge.ghostPrepare &&
      bridge.ghostMove &&
      bridge.ghostEnd && {
        dragGhost: {
          prepare: (windowId, rect) => bridge.ghostPrepare!(windowId, rect),
          move: (at) => bridge.ghostMove!(at && { x: at.x, y: at.y }),
          end: () => bridge.ghostEnd!(),
        },
      }),
  }
}
