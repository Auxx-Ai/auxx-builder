/**
 * The width of a tile's side pane (`TileSplit`: the Summary's takeoff sheet, the Drawing index's
 * chosen table): at least 200 px, and the main pane keeps 200 px; remembered per split
 * (`resizeId`) in local storage, as the dialog sidebar's width (`dialog-sidebar-width.ts`). No
 * width stored is the split's default (half the tile, or the width it names).
 */
import { createWidthPersistence } from './resizable-width'

export const TILE_SPLIT_MIN_WIDTH = 200
/** What the main pane keeps beside the side pane. */
export const TILE_SPLIT_MIN_MAIN_WIDTH = 200
/** What ←/→ on the focused handle step by. */
export const TILE_SPLIT_STEP = 16

/** The widest the side pane can be in a tile `containerWidth` wide (0: not measured). */
export function tileSplitMaxWidth(containerWidth: number): number {
  if (!(containerWidth > 0)) return Number.POSITIVE_INFINITY
  return Math.max(TILE_SPLIT_MIN_WIDTH, containerWidth - TILE_SPLIT_MIN_MAIN_WIDTH)
}

const tileSplitWidth = createWidthPersistence({
  prefix: 'auxx:tile-split:w:',
  min: TILE_SPLIT_MIN_WIDTH,
  maxWidth: tileSplitMaxWidth,
  defaultWidth: null,
})

/** `width` within the limits, in a tile `containerWidth` wide (0: not measured). */
export const clampTileSplitWidth: (width: number, containerWidth?: number) => number =
  tileSplitWidth.clamp

/** The remembered width of the split `resizeId`; null: none, the split's default. */
export const readTileSplitWidth: (resizeId: string | undefined) => number | null =
  tileSplitWidth.read

/** Remembers the width of the split `resizeId`; null (a reset) forgets it. */
export const storeTileSplitWidth: (resizeId: string | undefined, width: number | null) => void =
  tileSplitWidth.store
