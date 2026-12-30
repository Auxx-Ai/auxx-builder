/**
 * Tile windows as the renderer sees the platform (tile windows plan, TW1, TW5, TW6, TW9, TW13,
 * TW14): opening a tab's window, placing, focusing and titling it, and hearing when it closes or
 * moves. Types only: shared by the `Platform` interface, the desktop bridge types and the shell's
 * tile windows (`src/shell/ui/workspace/tile-window.tsx`, which may not import `src/platform`), so
 * nothing here may hold run-time values.
 *
 * A tile window is a child of the main renderer (`window.open('about:blank', 'auxx-tile-<id>')`),
 * so the app renders into its document directly (`createPortal`) with the same stores; the host
 * only asks the operating system for the window and reports what happens to it. `id` is the
 * window's `WorkspaceWindow.id`.
 */
import type { WindowBounds } from './window-bounds'

/** A display (monitor) the windows can be on, in screen coordinates (TW9). */
export interface TileWindowDisplay {
  readonly id: string
  readonly bounds: WindowBounds
  /** `bounds` without the menu bar, dock or taskbar. */
  readonly workArea: WindowBounds
  readonly scaleFactor: number
  readonly primary: boolean
}

/** How a tile window opens. */
export interface TileWindowOpenOptions {
  readonly id: string
  /** `<tab> — <document>` (TW14). */
  readonly title: string
  /** Where it opens; absent: beside the main window. */
  readonly bounds?: WindowBounds
  /** Opens full screen (TW14, restored by TW9). */
  readonly fullScreen?: boolean
}

/** Where a tile window is now (after a move, resize or full screen change). */
export interface TileWindowPlacement {
  readonly bounds: WindowBounds
  readonly displayId: string
  readonly fullScreen: boolean
}

/**
 * A picture of a dragged tab that follows the pointer outside the app's windows (TW5), where the
 * page cannot draw: a small window of the system's that ignores the mouse.
 */
export interface TileDragGhost {
  /**
   * Takes the picture: `rect` in the client coordinates of tile window `windowId` (null: the main
   * window), hidden until `move`.
   */
  prepare(windowId: string | null, rect: WindowBounds): void
  /** Shows the picture with its top left corner at screen point `at`; null hides it. */
  move(at: { readonly x: number; readonly y: number } | null): void
  /** Hides the picture: the drag ended. */
  end(): void
}

export interface TileWindowHost {
  /**
   * Opens a tile window and returns its `Window`, whose document starts empty (`about:blank`);
   * null when it could not open (a popup refused). Synchronous, as `window.open`.
   */
  open(options: TileWindowOpenOptions): Window | null
  /** Closes a tile window as its close button does (`onClosed` follows). */
  close(id: string): void
  /** Moves and sizes a tile window. */
  setBounds(id: string, bounds: WindowBounds): void
  /** Where a tile window is; null for a window that is not open. */
  placement(id: string): Promise<TileWindowPlacement | null>
  /** Brings a tile window to the front and focuses it. */
  focus(id: string): void
  setTitle(id: string, title: string): void
  /** The document's file shown in the title bar and Window menu on macOS (TW14); null for none. */
  setRepresentedFile(id: string, path: string | null): void
  setFullScreen(id: string, fullScreen: boolean): void
  /** The displays now, for bounds on a display that is gone (TW9). */
  displays(): Promise<readonly TileWindowDisplay[]>
  /** A tile window closed (its close button, the system, or `close`); returns the unsubscribe. */
  onClosed(listener: (id: string) => void): () => void
  /** A tile window moved, resized or went in or out of full screen; returns the unsubscribe. */
  onPlacementChanged(listener: (id: string, placement: TileWindowPlacement) => void): () => void
  /** The picture of a tab dragged outside every window; absent where the platform has none. */
  readonly dragGhost?: TileDragGhost
}
