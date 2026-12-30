/**
 * How the renderer asks for a tile window and how the desktop main process recognises the request
 * (tile windows plan, TW1, TW13): `window.open('about:blank', 'auxx-tile-<id>', features)`, the
 * frame name carrying the window's id and the features its place. Shared by the desktop platform
 * (`src/platform/desktop/tile-windows.ts`) and the main process's policy
 * (`desktop/main/tile-windows-policy.ts`), so both read one prefix and one format. Type imports
 * only: the main process runs it too.
 */
import type { WindowBounds } from '../app-windows/window-bounds'

/** The start of every tile window's frame name; the rest is the window's id. */
export const TILE_WINDOW_FRAME_PREFIX = 'auxx-tile-'

/** A tile window's id as the main process accepts it in a frame name. */
const TILE_WINDOW_ID = /^[A-Za-z0-9_-]{1,128}$/

/** The frame name of tile window `id`. */
export const tileWindowFrameName = (id: string): string => `${TILE_WINDOW_FRAME_PREFIX}${id}`

/** The tile window id of frame name `frameName`, or null for any other name. */
export function tileWindowIdOf(frameName: string): string | null {
  if (!frameName.startsWith(TILE_WINDOW_FRAME_PREFIX)) return null
  const id = frameName.slice(TILE_WINDOW_FRAME_PREFIX.length)
  return TILE_WINDOW_ID.test(id) ? id : null
}

/**
 * The `window.open` features of `bounds` (`left`, `top`, `width`, `height`, whole pixels); empty
 * without any: the main process places the window.
 */
export function tileWindowFeatures(bounds: WindowBounds | undefined): string {
  if (!bounds) return ''
  const round = Math.round
  return `left=${round(bounds.x)},top=${round(bounds.y)},width=${round(bounds.width)},height=${round(bounds.height)}`
}

/** The place in a features string; a value missing or not a number is left out. */
export function parseTileWindowFeatures(features: string): Partial<WindowBounds> {
  const keys: Record<string, keyof WindowBounds> = {
    left: 'x',
    top: 'y',
    width: 'width',
    height: 'height',
  }
  const rect: Partial<WindowBounds> = {}
  for (const part of features.split(',')) {
    const [name, value] = part.split('=').map((entry) => entry.trim().toLowerCase())
    const key = keys[name ?? '']
    const number = Number(value)
    if (key && value !== undefined && value !== '' && Number.isFinite(number)) rect[key] = number
  }
  return rect
}
