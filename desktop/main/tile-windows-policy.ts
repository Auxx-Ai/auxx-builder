/**
 * The tile windows' rules (tile windows plan, TW10, TW13, TW14), free of Electron so they are unit
 * tested: which `window.open` becomes a tile window, where it opens and with which options, what
 * the renderer may send, and which windows the main process keeps per opener. `tile-windows.ts`
 * wires them to `BrowserWindow`, `screen` and IPC.
 *
 * A tile window is a child of an app window's renderer (`window.open('about:blank',
 * 'auxx-tile-<id>')`): same process, same heap, so the renderer draws into it directly and reaches
 * the bridge through its own window. The child gets no preload and may not navigate.
 */
import { APP_NAME } from './app-edition.ts'
import type { WindowBounds } from '../../src/app-windows/window-bounds.ts'
import type { DesktopTileWindowSettings } from '../../src/platform/desktop/bridge-types.ts'
import type { TileWindowDisplay } from '../../src/app-windows/tile-window-host.ts'
import { TILE_WINDOW_FRAME_PREFIX, tileWindowIdOf } from '../../src/platform/tile-window-frame.ts'

/** IPC channels between the preload and `tile-windows.ts`. */
export const TILE_WINDOW_CHANNELS = Object.freeze({
  /** send (id, `DesktopTileWindowSettings`): title, full screen, represented file; before open too */
  configure: 'auxx:tile-windows:configure',
  /** send (id) */
  close: 'auxx:tile-windows:close',
  /** send (id, `WindowBounds`) */
  setBounds: 'auxx:tile-windows:set-bounds',
  /** send (id) */
  focus: 'auxx:tile-windows:focus',
  /** invoke (id) → `TileWindowPlacement | null` */
  placement: 'auxx:tile-windows:placement',
  /** invoke → `TileWindowDisplay[]` */
  displays: 'auxx:tile-windows:displays',
  /** main → renderer, with the id: a tile window closed */
  closed: 'auxx:tile-windows:closed',
  /** main → renderer, with `{ id, placement }`: moved, resized, in or out of full screen */
  placementChanged: 'auxx:tile-windows:placement-changed',
  /** send (windowId | null, `WindowBounds`): the dragged tab's picture taken, hidden */
  ghostPrepare: 'auxx:tile-windows:ghost-prepare',
  /** send ({ x, y } | null): the picture shown at a screen point, or hidden */
  ghostMove: 'auxx:tile-windows:ghost-move',
  /** send: the drag ended */
  ghostEnd: 'auxx:tile-windows:ghost-end',
})

/** A burst of moves or resizes is reported once it has rested this long. */
export const PLACEMENT_SETTLE_MS = 150

/** Smallest tile window. */
export const TILE_WINDOW_MIN_SIZE = Object.freeze({ width: 360, height: 240 })

/** A new tile window without a place opens this far right of and below its opener's corner. */
export const TILE_WINDOW_CASCADE = 32

/** How much of a window must lie on a display's work area for its saved place to be kept. */
const VISIBLE_MIN = 64

/** The title a tile window has until the renderer names it (TW14). */
export const TILE_WINDOW_DEFAULT_TITLE = APP_NAME

export type TileWindowOpenDecision =
  | { kind: 'tile'; id: string }
  /** A tile window's frame name the rule refuses. */
  | { kind: 'deny' }
  /** Not a tile window: the app's usual rule (deny, or open in the browser) applies. */
  | { kind: 'other' }

/**
 * TW13: a `window.open` with a frame name `auxx-tile-<id>` opens a tile window when it asks for
 * exactly `about:blank` from one of the app's own visible windows (not the hidden one, not a tile
 * window); any other request with such a name is refused, and every other request is left to the
 * app's rule.
 */
export function decideTileWindowOpen(
  request: { url: string; frameName: string },
  opener: { appWindow: boolean },
): TileWindowOpenDecision {
  if (!request.frameName.startsWith(TILE_WINDOW_FRAME_PREFIX)) return { kind: 'other' }
  const id = tileWindowIdOf(request.frameName)
  return id && request.url === 'about:blank' && opener.appWindow
    ? { kind: 'tile', id }
    : { kind: 'deny' }
}

const finite = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value)

/** Whether `value`, from the renderer, is a window's rectangle with a positive size. */
export function isWindowBounds(value: unknown): value is WindowBounds {
  if (!value || typeof value !== 'object') return false
  const { x, y, width, height } = value as Record<string, unknown>
  return finite(x) && finite(y) && finite(width) && finite(height) && width > 0 && height > 0
}

/** The settings in `value`, from the renderer; anything of the wrong type is left out. */
export function tileWindowSettings(value: unknown): DesktopTileWindowSettings {
  if (!value || typeof value !== 'object') return {}
  const { title, fullScreen, representedFile } = value as Record<string, unknown>
  return {
    ...(typeof title === 'string' ? { title: title.slice(0, 500) } : {}),
    ...(typeof fullScreen === 'boolean' ? { fullScreen } : {}),
    ...(representedFile === null || typeof representedFile === 'string' ? { representedFile } : {}),
  }
}

const overlap = (a: WindowBounds, b: WindowBounds) =>
  Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x) >= VISIBLE_MIN &&
  Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y) >= VISIBLE_MIN

/** `bounds` made to fit `area`: no larger than it, moved inside it. */
function fitInto(bounds: WindowBounds, area: WindowBounds): WindowBounds {
  const width = Math.min(Math.max(bounds.width, TILE_WINDOW_MIN_SIZE.width), area.width)
  const height = Math.min(Math.max(bounds.height, TILE_WINDOW_MIN_SIZE.height), area.height)
  return {
    x: Math.min(Math.max(bounds.x, area.x), area.x + area.width - width),
    y: Math.min(Math.max(bounds.y, area.y), area.y + area.height - height),
    width,
    height,
  }
}

/**
 * Where a tile window opens (TW9): at `requested` while it lies enough on a display's work area
 * (a monitor that is gone no longer does); else at its size, or the opener's, cascaded from the
 * opener's corner on the opener's display. Always within one display's work area.
 */
export function placeTileWindow(
  requested: Partial<WindowBounds>,
  opener: WindowBounds,
  displays: readonly Pick<TileWindowDisplay, 'workArea' | 'primary'>[],
): WindowBounds {
  const areas = displays.map((display) => display.workArea)
  if (isWindowBounds(requested)) {
    const area = areas.find((candidate) => overlap(requested, candidate))
    if (area) return fitInto(requested, area)
  }
  const openerArea =
    areas.find((candidate) => overlap(opener, candidate)) ??
    displays.find((display) => display.primary)?.workArea ??
    areas[0] ??
    opener
  return fitInto(
    {
      x: opener.x + TILE_WINDOW_CASCADE,
      y: opener.y + TILE_WINDOW_CASCADE,
      width: finite(requested.width) && requested.width > 0 ? requested.width : opener.width,
      height: finite(requested.height) && requested.height > 0 ? requested.height : opener.height,
    },
    openerArea,
  )
}

/** The `BrowserWindow` options of a tile window, as a plain object (`tile-windows.ts` passes it). */
export interface TileWindowOptions {
  x: number
  y: number
  width: number
  height: number
  minWidth: number
  minHeight: number
  title: string
  show: true
  fullscreen: boolean
  webPreferences: {
    /** TW13: none; the renderer reaches the bridge through its own window. */
    preload: undefined
    contextIsolation: true
    sandbox: true
    nodeIntegration: false
    webviewTag: false
    spellcheck: false
    /** TW10: keeps drawing while another app window is minimized. */
    backgroundThrottling: false
  }
}

/**
 * TW10, TW13, TW14: placed at `bounds`, named `title`, full screen when asked; the title bar the
 * main window's (the system's), no preload, throttling off.
 */
export function tileWindowOptions(input: {
  bounds: WindowBounds
  title: string
  fullScreen: boolean
}): TileWindowOptions {
  return {
    ...input.bounds,
    minWidth: TILE_WINDOW_MIN_SIZE.width,
    minHeight: TILE_WINDOW_MIN_SIZE.height,
    title: input.title,
    show: true,
    fullscreen: input.fullScreen,
    webPreferences: {
      preload: undefined,
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webviewTag: false,
      spellcheck: false,
      backgroundThrottling: false,
    },
  }
}

/**
 * The window of a dragged tab's picture (TW5): borderless, see-through around the picture, never
 * focused, in no taskbar or Window menu, on top of other apps' windows while it is shown.
 */
export function dragGhostOptions(): Electron.BrowserWindowConstructorOptions {
  return {
    width: 1,
    height: 1,
    show: false,
    frame: false,
    transparent: true,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    focusable: false,
    skipTaskbar: true,
    hasShadow: true,
    title: '',
    webPreferences: {
      preload: undefined,
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      javascript: false,
      webviewTag: false,
      spellcheck: false,
    },
  }
}

/** The page of a dragged tab's picture: the image (a `data:` URL) filling the window. */
export function dragGhostPage(image: string): string {
  const html =
    '<!doctype html><html><body style="margin:0;overflow:hidden;background:transparent">' +
    `<img src="${image}" style="display:block;width:100vw;height:100vh;opacity:0.92"></body></html>`
  return `data:text/html;charset=utf-8,${encodeURIComponent(html)}`
}

/** Whether `value` is a screen point `{ x, y }` of finite numbers. */
export function isScreenPoint(value: unknown): value is { x: number; y: number } {
  if (typeof value !== 'object' || value === null) return false
  const { x, y } = value as Record<string, unknown>
  return typeof x === 'number' && Number.isFinite(x) && typeof y === 'number' && Number.isFinite(y)
}

/**
 * The tile windows the main process keeps, per opener (a `webContents` id) and window id, and the
 * settings the renderer sent before its window was made (it configures a window just before
 * `window.open`, whose window arrives a moment later).
 */
export interface TileWindowRegistry<W> {
  /** Registers a new window; returns the settings sent for it so far, which it now owns. */
  add(openerId: number, id: string, window: W): DesktopTileWindowSettings
  get(openerId: number, id: string): W | undefined
  /** Settings sent for a window not made yet. */
  pending(openerId: number, id: string): DesktopTileWindowSettings
  /** Keeps `settings` for the window, or returns the window to apply them to now. */
  configure(openerId: number, id: string, settings: DesktopTileWindowSettings): W | undefined
  remove(openerId: number, id: string): void
  /** Every window of an opener, and its id. */
  ofOpener(openerId: number): [string, W][]
  /** The opener of a tile window, or undefined for any other window. */
  openerOf(window: W): number | undefined
  /** Forgets an opener's windows and pending settings (it reloaded or closed). */
  forget(openerId: number): void
}

export function createTileWindowRegistry<W>(): TileWindowRegistry<W> {
  const key = (openerId: number, id: string) => `${openerId}\u0000${id}`
  const windows = new Map<string, { openerId: number; id: string; window: W }>()
  const pending = new Map<string, DesktopTileWindowSettings>()
  return {
    add(openerId, id, window) {
      const settings = pending.get(key(openerId, id)) ?? {}
      pending.delete(key(openerId, id))
      windows.set(key(openerId, id), { openerId, id, window })
      return settings
    },
    get: (openerId, id) => windows.get(key(openerId, id))?.window,
    pending: (openerId, id) => pending.get(key(openerId, id)) ?? {},
    configure(openerId, id, settings) {
      const found = windows.get(key(openerId, id))
      if (found) return found.window
      pending.set(key(openerId, id), { ...pending.get(key(openerId, id)), ...settings })
      return undefined
    },
    remove(openerId, id) {
      windows.delete(key(openerId, id))
      pending.delete(key(openerId, id))
    },
    ofOpener: (openerId) =>
      [...windows.values()]
        .filter((entry) => entry.openerId === openerId)
        .map((entry) => [entry.id, entry.window]),
    openerOf: (window) => [...windows.values()].find((entry) => entry.window === window)?.openerId,
    forget(openerId) {
      for (const [entryKey, entry] of windows)
        if (entry.openerId === openerId) windows.delete(entryKey)
      for (const entryKey of pending.keys())
        if (entryKey.startsWith(`${openerId}\u0000`)) pending.delete(entryKey)
    },
  }
}
