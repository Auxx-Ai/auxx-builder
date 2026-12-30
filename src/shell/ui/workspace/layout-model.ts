import { WORKSPACE_STRIP_DEFAULT_RATIO, type WorkspacePreset } from '../../workspace/contracts'
import {
  type DividerRect,
  type TileRect,
  WORKSPACE_MIN_HEIGHT,
  WORKSPACE_MIN_WIDTH,
  workspaceGeometry,
} from '../../workspace/geometry'

export {
  type DividerRect,
  type TileRect,
  WORKSPACE_MIN_HEIGHT,
  WORKSPACE_MIN_WIDTH,
  workspaceGeometry,
} from '../../workspace/geometry'

/**
 * Two tiles meeting at a divider (a tile before it, left or top, and one after it), and the stretch
 * of the divider they share, as shares of the canvas along it: where the workspace draws the
 * divider's action (`WorkspaceLayoutProps.dividerAction`).
 */
export interface DividerTilePair {
  /** Positions in `tiles` of the tile before and after the divider. */
  before: number
  after: number
  start: number
  end: number
}

const EDGE_EPSILON = 1e-6

/**
 * The tiles on either side of `divider` that share a stretch of it, each pair once; `tiles` are the
 * laid-out rects (null: not shown).
 */
export function dividerTilePairs(
  divider: DividerRect,
  tiles: readonly (TileRect | null)[],
): DividerTilePair[] {
  const vertical = divider.direction === 'vertical'
  const line = vertical ? divider.x : divider.y
  const from = vertical ? divider.y : divider.x
  const to = from + divider.length
  const span = (rect: TileRect) =>
    vertical ? [rect.y, rect.y + rect.height] : [rect.x, rect.x + rect.width]
  const near = (a: number, b: number) => Math.abs(a - b) < EDGE_EPSILON
  const before: number[] = []
  const after: number[] = []
  tiles.forEach((rect, index) => {
    if (!rect) return
    const [lo, hi] = span(rect)
    if (Math.min(hi, to) - Math.max(lo, from) <= EDGE_EPSILON) return
    const start = vertical ? rect.x : rect.y
    const end = start + (vertical ? rect.width : rect.height)
    if (near(end, line)) before.push(index)
    else if (near(start, line)) after.push(index)
  })
  const pairs: DividerTilePair[] = []
  for (const b of before)
    for (const a of after) {
      const [bLo, bHi] = span(tiles[b]!)
      const [aLo, aHi] = span(tiles[a]!)
      const start = Math.max(bLo, aLo, from)
      const end = Math.min(bHi, aHi, to)
      if (end - start > EDGE_EPSILON) pairs.push({ before: b, after: a, start, end })
    }
  return pairs
}

/** The bottom strip's ratio clamped so both it and the tiles above keep the minimum height. */
export function boundedStripRatio(ratio: number, height = 800): number {
  const margin = Math.min(0.45, WORKSPACE_MIN_HEIGHT / Math.max(1, height))
  return Math.max(
    margin,
    Math.min(1 - margin, Number.isFinite(ratio) ? ratio : WORKSPACE_STRIP_DEFAULT_RATIO),
  )
}

/**
 * `workspaceGeometry` with an optional bottom strip: the preset's tiles in the area above it, the
 * strip full width below, and one more divider (`index: 'strip'`) on its top edge.
 */
export function workspaceGeometryWithStrip(
  preset: WorkspacePreset,
  ratios: readonly number[],
  stripRatio: number | null,
  width = 1200,
  height = 800,
): { tiles: TileRect[]; strip: TileRect | null; dividers: DividerRect[] } {
  if (stripRatio === null)
    return { ...workspaceGeometry(preset, ratios, width, height), strip: null }
  const share = 1 - boundedStripRatio(stripRatio, height)
  const above = workspaceGeometry(preset, ratios, width, height * share)
  return {
    tiles: above.tiles.map((tile) => ({ ...tile, y: tile.y * share, height: tile.height * share })),
    strip: { x: 0, y: share, width: 1, height: 1 - share },
    dividers: [
      ...above.dividers.map((divider) =>
        divider.direction === 'horizontal'
          ? { ...divider, y: divider.y * share }
          : { ...divider, y: divider.y * share, length: divider.length * share },
      ),
      { index: 'strip', direction: 'horizontal', x: 0, y: share, length: 1 },
    ],
  }
}

/** The active tile's floating toolbar stands this far above the tile's bottom edge, px. */
const ACTIVE_TOOLBAR_INSET_PX = 12

/**
 * The CSS `bottom` of the active tile's floating toolbar over the layout: in from the bottom of
 * tile `rect` (a share of the layout), above a bottom band of `bandPx`.
 */
export function activeToolbarBottom(rect: Pick<TileRect, 'y' | 'height'>, bandPx = 0): string {
  const band = Number.isFinite(bandPx) ? Math.max(0, bandPx) : 0
  return `calc(${(1 - rect.y - rect.height) * 100}% + ${ACTIVE_TOOLBAR_INSET_PX + band}px)`
}

/** The compact layout's tile switcher stands this far above the layout's bottom edge, px. */
const COMPACT_SWITCHER_INSET_PX = 4

/** The CSS `bottom` of the compact layout's tile switcher: above a bottom band of `bandPx`. */
export function compactSwitcherBottom(bandPx = 0): string {
  const band = Number.isFinite(bandPx) ? Math.max(0, bandPx) : 0
  return `${COMPACT_SWITCHER_INSET_PX + band}px`
}

export function workspaceNeedsCompactMode(
  preset: WorkspacePreset,
  width: number,
  height: number,
  stripRatio: number | null = null,
): boolean {
  if (stripRatio !== null)
    return (
      height < WORKSPACE_MIN_HEIGHT * 2 ||
      workspaceNeedsCompactMode(preset, width, height * (1 - boundedStripRatio(stripRatio, height)))
    )
  if (preset === 'single') return false
  if (preset === 'stacked') return height < WORKSPACE_MIN_HEIGHT * 2
  return (
    width < WORKSPACE_MIN_WIDTH * 2 ||
    (preset !== 'side-by-side' && height < WORKSPACE_MIN_HEIGHT * 2)
  )
}
