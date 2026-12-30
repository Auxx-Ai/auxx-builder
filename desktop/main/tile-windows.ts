/**
 * Tile windows in the main process (tile windows plan, TW10, TW13, TW14): the allow rule of
 * `window.open` for `auxx-tile-<id>` frames, the child `BrowserWindow`'s options, its title, full
 * screen and represented file, its placement and closing reported to the renderer that opened it,
 * and the displays for restoring windows (TW9). The rules are in `tile-windows-policy.ts`.
 *
 * Tile windows are not the window keeper's (`background.ts`): the keeper's windows are the app's
 * main windows, and a tile window belongs to the one that opened it, closing with it, with its
 * reload and when the app quits. Being in the same renderer process, it needs no preload and gets
 * none. On macOS the Window menu (`menu.ts`, the `windowMenu` role) lists it by its title and ⌘`
 * cycles through it, as through every window of the app; on Windows it has its own taskbar entry,
 * grouped with the app's.
 */
import {
  BrowserWindow,
  ipcMain,
  type IpcMainEvent,
  type IpcMainInvokeEvent,
  screen,
  type WebContents,
} from 'electron'
import type { WindowBounds } from '../../src/app-windows/window-bounds.ts'
import type { DesktopTileWindowSettings } from '../../src/platform/desktop/bridge-types.ts'
import type {
  TileWindowDisplay,
  TileWindowPlacement,
} from '../../src/app-windows/tile-window-host.ts'
import { parseTileWindowFeatures, tileWindowIdOf } from '../../src/platform/tile-window-frame.ts'
import { isReloadKey } from './reload-keys.ts'
import { bringToFront } from './window-presence.ts'
import {
  createTileWindowRegistry,
  decideTileWindowOpen,
  dragGhostOptions,
  dragGhostPage,
  isScreenPoint,
  isWindowBounds,
  PLACEMENT_SETTLE_MS,
  placeTileWindow,
  TILE_WINDOW_CHANNELS as C,
  TILE_WINDOW_DEFAULT_TITLE,
  tileWindowOptions,
  tileWindowSettings,
} from './tile-windows-policy.ts'

export interface TileWindowsOptions {
  /** Whether `contents` is one of the app's visible windows (the keeper's, not the hidden one). */
  isAppWindow(contents: WebContents): boolean
  /** A quit is under way: closing tile windows are not reported (they reopen, TW9). */
  isQuitting(): boolean
  /** Reloads an app window (View › Reload and the reload keys, from a tile window too). */
  reload(window: BrowserWindow): void
  /**
   * Quiet test windows (`window-presence.ts`): a tile window is made hidden (not in full screen)
   * and shown through the seam, so it never appears on screen.
   */
  quiet?: boolean
}

export interface TileWindows {
  /**
   * The answer to a `window.open` of `contents`, or null when it asks for no tile window (the
   * app's own rule answers then).
   */
  handleOpen(
    contents: WebContents,
    details: Electron.HandlerDetails,
  ): Electron.WindowOpenHandlerResponse | null
  /** Follows an app window: its tile windows as they open, and closed with it or its reload. */
  attach(window: BrowserWindow): void
  /** The app window that opened tile window `window`, or undefined for any other window. */
  ownerOf(window: BrowserWindow | null | undefined): BrowserWindow | undefined
}

/** The displays as tile windows see them (also `window-restore.ts`'s, DW5). */
export function screenDisplays(): TileWindowDisplay[] {
  const primary = screen.getPrimaryDisplay().id
  return screen.getAllDisplays().map((display) => ({
    id: String(display.id),
    bounds: { ...display.bounds },
    workArea: { ...display.workArea },
    scaleFactor: display.scaleFactor,
    primary: display.id === primary,
  }))
}

/** Where a tile window is: its bounds out of full screen, its display, full screen or not. */
function placementOf(window: BrowserWindow): TileWindowPlacement {
  const fullScreen = window.isFullScreen()
  const bounds = fullScreen ? window.getNormalBounds() : window.getBounds()
  return { bounds, displayId: String(screen.getDisplayMatching(bounds).id), fullScreen }
}

function apply(window: BrowserWindow, settings: DesktopTileWindowSettings): void {
  if (settings.title !== undefined) window.setTitle(settings.title)
  if (settings.fullScreen !== undefined && settings.fullScreen !== window.isFullScreen())
    window.setFullScreen(settings.fullScreen)
  if (settings.representedFile !== undefined && process.platform === 'darwin')
    window.setRepresentedFilename(settings.representedFile ?? '')
}

/** Registers the IPC handlers; call once, before the first window opens. */
export function installTileWindows(options: TileWindowsOptions): TileWindows {
  const registry = createTileWindowRegistry<BrowserWindow>()
  const send = (opener: WebContents, channel: string, value: unknown) => {
    if (!opener.isDestroyed()) opener.send(channel, value)
  }

  /**
   * Closes the tile windows of opener `openerId`, forgotten first: a window's `closed` comes
   * later and, no longer the registry's, is not reported to the renderer (they reopen, TW9).
   */
  const closeAll = (openerId: number) => {
    const windows = [...registry.ofOpener(openerId)].map(([, window]) => window)
    registry.forget(openerId)
    for (const window of windows) if (!window.isDestroyed()) window.close()
  }

  /** A tile window `opener` just made: named, followed, reported. */
  function adopt(opener: WebContents, id: string, window: BrowserWindow): void {
    const openerId = opener.id
    // Quiet: made hidden; shown (and put in full screen) through the seam.
    if (options.quiet) window.show()
    apply(window, registry.add(openerId, id, window))
    // TW10: the window's own setting, whatever it inherited.
    window.webContents.setBackgroundThrottling(false)
    // TW13: a tile window stays on its blank page; its title is the renderer's, not the page's.
    window.webContents.on('will-navigate', (event) => event.preventDefault())
    window.webContents.on('will-redirect', (event) => event.preventDefault())
    window.on('page-title-updated', (event) => event.preventDefault())
    window.webContents.on('before-input-event', (event, input) => {
      if (!isReloadKey(process.platform, input)) return
      event.preventDefault()
      const owner = BrowserWindow.fromWebContents(opener)
      if (owner) options.reload(owner)
    })
    let settle: ReturnType<typeof setTimeout> | undefined
    const report = () => {
      clearTimeout(settle)
      settle = setTimeout(() => {
        if (!window.isDestroyed())
          send(opener, C.placementChanged, { id, placement: placementOf(window) })
      }, PLACEMENT_SETTLE_MS)
    }
    window.on('move', report)
    window.on('resize', report)
    window.on('enter-full-screen', report)
    window.on('leave-full-screen', report)
    window.on('closed', () => {
      clearTimeout(settle)
      const own = registry.get(openerId, id) === window
      if (own) registry.remove(openerId, id)
      if (own && !options.isQuitting()) send(opener, C.closed, id)
    })
  }

  /** The tile window `id` of the renderer that sent `event`, or undefined. */
  const target = (event: IpcMainEvent | IpcMainInvokeEvent, id: unknown) => {
    if (typeof id !== 'string') return undefined
    const window = registry.get(event.sender.id, id)
    return window && !window.isDestroyed() ? window : undefined
  }

  ipcMain.on(C.configure, (event, id: unknown, value: unknown) => {
    if (typeof id !== 'string' || !options.isAppWindow(event.sender)) return
    const settings = tileWindowSettings(value)
    const window = registry.configure(event.sender.id, id, settings)
    if (window && !window.isDestroyed()) apply(window, settings)
  })
  ipcMain.on(C.close, (event, id: unknown) => target(event, id)?.close())
  ipcMain.on(C.setBounds, (event, id: unknown, bounds: unknown) => {
    const window = target(event, id)
    if (!window || !isWindowBounds(bounds)) return
    window.setBounds(placeTileWindow(bounds, window.getBounds(), screenDisplays()))
  })
  ipcMain.on(C.focus, (event, id: unknown) => {
    const window = target(event, id)
    if (!window) return
    bringToFront(window)
  })
  ipcMain.handle(C.placement, (event, id: unknown) => {
    const window = target(event, id)
    return window ? placementOf(window) : null
  })
  ipcMain.handle(C.displays, () => screenDisplays())

  // The picture of a tab dragged outside every window (TW5): one borderless window that ignores
  // the mouse, made on first use and kept hidden between drags.
  let ghost: BrowserWindow | null = null
  /** The drag the shown picture belongs to; a later prepare replaces it. */
  let ghostDrag = 0
  const ghostWindow = () => {
    if (ghost && !ghost.isDestroyed()) return ghost
    ghost = new BrowserWindow(dragGhostOptions())
    ghost.setIgnoreMouseEvents(true)
    ghost.setAlwaysOnTop(true, 'pop-up-menu')
    return ghost
  }
  ipcMain.on(C.ghostPrepare, (event, windowId: unknown, rect: unknown) => {
    if (!options.isAppWindow(event.sender) || !isWindowBounds(rect)) return
    const source = windowId === null ? event.sender : (target(event, windowId)?.webContents ?? null)
    if (!source) return
    const drag = ++ghostDrag
    const window = ghostWindow()
    window.hide()
    window.setSize(Math.max(1, Math.round(rect.width)), Math.max(1, Math.round(rect.height)))
    void source
      .capturePage({
        x: Math.round(rect.x),
        y: Math.round(rect.y),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
      })
      .then((image) => {
        if (drag !== ghostDrag || window.isDestroyed()) return
        return window.loadURL(dragGhostPage(image.toDataURL()))
      })
      .catch(() => {})
  })
  ipcMain.on(C.ghostMove, (event, at: unknown) => {
    if (!options.isAppWindow(event.sender) || !ghost || ghost.isDestroyed()) return
    if (!isScreenPoint(at)) return ghost.hide()
    ghost.setPosition(Math.round(at.x), Math.round(at.y))
    if (!ghost.isVisible()) ghost.showInactive()
  })
  ipcMain.on(C.ghostEnd, (event) => {
    if (!options.isAppWindow(event.sender)) return
    ghostDrag++
    if (ghost && !ghost.isDestroyed()) ghost.hide()
  })

  return {
    handleOpen(contents, details) {
      const decision = decideTileWindowOpen(details, { appWindow: options.isAppWindow(contents) })
      if (decision.kind === 'other') return null
      const opener = BrowserWindow.fromWebContents(contents)
      if (decision.kind === 'deny' || !opener) return { action: 'deny' }
      const settings = registry.pending(contents.id, decision.id)
      const requested: Partial<WindowBounds> = parseTileWindowFeatures(details.features)
      const windowOptions = tileWindowOptions({
        bounds: placeTileWindow(requested, opener.getBounds(), screenDisplays()),
        title: settings.title ?? TILE_WINDOW_DEFAULT_TITLE,
        fullScreen: settings.fullScreen ?? false,
      })
      return {
        action: 'allow',
        overrideBrowserWindowOptions: options.quiet
          ? { ...windowOptions, show: false, fullscreen: false }
          : windowOptions,
      }
    },
    attach(window) {
      const contents = window.webContents
      const openerId = contents.id
      contents.on('did-create-window', (child, details) => {
        const id = tileWindowIdOf(details.frameName)
        if (id) adopt(contents, id, child)
      })
      // A reload or another page: the renderer that drew them is gone (it reopens them, TW9).
      contents.on('did-navigate', () => closeAll(openerId))
      window.on('closed', () => closeAll(openerId))
    },
    ownerOf(window) {
      if (!window) return undefined
      const openerId = registry.openerOf(window)
      if (openerId === undefined) return undefined
      return BrowserWindow.getAllWindows().find((entry) => entry.webContents.id === openerId)
    },
  }
}
