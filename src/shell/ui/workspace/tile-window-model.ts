/**
 * The pure parts of the tile windows' UI (tile windows plan, TW5, TW8, TW14): where a new window
 * opens, whether a tab dropped at a screen point left every app window, a window's title and the
 * tab it names. `tile-window.tsx` and `workspace-layout.tsx` use them with the real windows.
 */
import type { WindowBounds } from '../../../app-windows/window-bounds'
import type { WorkspaceState } from '../../workspace/contracts'
import { tilesOfWindow } from '../../workspace/selectors'

/** A point in screen coordinates (CSS pixels, as `screenX` and `screenY`). */
export interface ScreenPoint {
  x: number
  y: number
}

/** A new tile window's size when nothing gives one. */
export const TILE_WINDOW_DEFAULT_SIZE = { width: 960, height: 640 } as const
/** A new tile window's smallest size. */
const TILE_WINDOW_MIN_SIZE = { width: 360, height: 240 } as const
/**
 * Where a tab dragged out of every window sits in its new window: the pointer over the window's
 * first tab (past the title bar), so the tab stays under it as it lands.
 */
const TAB_GRAB_OFFSET = { x: 72, y: 44 } as const
/** How far a window opened from a menu sits from its opener's top left corner. */
const CASCADE_OFFSET = 48

/** The rectangle of window `win` on the screen, its frame included. */
export function screenRectOf(
  win: Pick<Window, 'screenX' | 'screenY' | 'outerWidth' | 'outerHeight'>,
): WindowBounds {
  return { x: win.screenX, y: win.screenY, width: win.outerWidth, height: win.outerHeight }
}

const contains = (rect: WindowBounds, point: ScreenPoint) =>
  point.x >= rect.x &&
  point.x < rect.x + rect.width &&
  point.y >= rect.y &&
  point.y < rect.y + rect.height

/** Whether `point` lies outside every rectangle of `rects` (the app's windows). */
export function outsideEveryWindow(point: ScreenPoint, rects: readonly WindowBounds[]): boolean {
  return rects.every((rect) => !contains(rect, point))
}

/**
 * Where a new tile window opens: with `at` (a tab dragged out of every window), its first tab
 * under that point; else down and right of `opener` (the window the command ran in). `size` is the
 * tile the tab leaves, kept between the smallest size and the opener's.
 */
export function newTileWindowBounds(options: {
  opener: WindowBounds
  size?: { width: number; height: number }
  at?: ScreenPoint
}): WindowBounds {
  const { opener, at } = options
  const wanted = options.size ?? TILE_WINDOW_DEFAULT_SIZE
  const width = Math.round(
    Math.max(TILE_WINDOW_MIN_SIZE.width, Math.min(wanted.width, opener.width)),
  )
  const height = Math.round(
    Math.max(TILE_WINDOW_MIN_SIZE.height, Math.min(wanted.height, opener.height)),
  )
  if (at)
    return {
      x: Math.round(at.x - TAB_GRAB_OFFSET.x),
      y: Math.round(at.y - TAB_GRAB_OFFSET.y),
      width,
      height,
    }
  return {
    x: Math.round(opener.x + CASCADE_OFFSET),
    y: Math.round(opener.y + CASCADE_OFFSET),
    width,
    height,
  }
}

/**
 * The tab tile window `windowId` is named after (TW14): the active tab while it is there, else
 * the tab its maximized tile shows, else its first tile's; null for a window with no tiles.
 */
export function windowTitleTab(state: WorkspaceState, windowId: string): string | null {
  const tiles = tilesOfWindow(state, windowId)
  if (tiles.some((tile) => tile.presentationIds.includes(state.activePresentationId)))
    return state.activePresentationId
  const maximized = state.windows?.find((entry) => entry.id === windowId)?.maximizedTileId
  return (tiles.find((tile) => tile.id === maximized) ?? tiles[0])?.displayedPresentationId ?? null
}

/**
 * A tile window's title: `<tab> — <document>` (TW14), either alone when the other is empty, and the
 * name once when the tab is named for the document (a PDF's tab).
 */
export function tileWindowTitle(tabName: string, documentName: string): string {
  if (tabName.trim() === documentName.trim()) return tabName
  return [tabName, documentName].filter(Boolean).join(' — ')
}
