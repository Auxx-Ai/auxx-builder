/**
 * Where a window's tiles and dividers are for a layout, as shares of its canvas: pure, read by the
 * layout (`shell/ui/workspace/layout-model.ts`) and by the drop model (`tab-drop.ts`).
 */
import type { WorkspacePreset } from './contracts'

export const WORKSPACE_MIN_WIDTH = 240
export const WORKSPACE_MIN_HEIGHT = 180
export interface TileRect {
  x: number
  y: number
  width: number
  height: number
}
export interface DividerRect {
  /** The `ratios` entry the divider writes, or `'strip'` for the bottom strip's top edge. */
  index: number | 'strip'
  direction: 'horizontal' | 'vertical'
  x: number
  y: number
  length: number
}

/**
 * Fractions of the canvas area. Three-tile topologies have a divider only in the small column (in
 * the row of two for Large top and Large bottom).
 */
export function workspaceGeometry(
  preset: WorkspacePreset,
  ratios: readonly number[],
  width = 1200,
  height = 800,
): { tiles: TileRect[]; dividers: DividerRect[] } {
  const bounded = (value: number, extent: number, minimum: number) => {
    const margin = Math.min(0.45, minimum / Math.max(1, extent))
    return Math.max(margin, Math.min(1 - margin, Number.isFinite(value) ? value : 0.5))
  }
  const x = bounded(ratios[0], width, WORKSPACE_MIN_WIDTH)
  const y = bounded(ratios[0], height, WORKSPACE_MIN_HEIGHT)
  const leftY = bounded(ratios[1], height, WORKSPACE_MIN_HEIGHT)
  const rightY = bounded(ratios[2], height, WORKSPACE_MIN_HEIGHT)
  const rect = (x: number, y: number, width: number, height: number): TileRect => ({
    x,
    y,
    width,
    height,
  })
  const vertical = (index: number, x: number, y = 0, length = 1): DividerRect => ({
    index,
    direction: 'vertical',
    x,
    y,
    length,
  })
  const horizontal = (index: number, y: number, x = 0, length = 1): DividerRect => ({
    index,
    direction: 'horizontal',
    x,
    y,
    length,
  })
  if (preset === 'single') return { tiles: [rect(0, 0, 1, 1)], dividers: [] }
  if (preset === 'stacked')
    return { tiles: [rect(0, 0, 1, y), rect(0, y, 1, 1 - y)], dividers: [horizontal(0, y)] }
  if (preset === 'side-by-side')
    return { tiles: [rect(0, 0, x, 1), rect(x, 0, 1 - x, 1)], dividers: [vertical(0, x)] }
  if (preset === 'large-left')
    return {
      tiles: [rect(0, 0, x, 1), rect(x, 0, 1 - x, rightY), rect(x, rightY, 1 - x, 1 - rightY)],
      dividers: [vertical(0, x), horizontal(2, rightY, x, 1 - x)],
    }
  if (preset === 'large-right')
    return {
      tiles: [rect(0, 0, x, leftY), rect(0, leftY, x, 1 - leftY), rect(x, 0, 1 - x, 1)],
      dividers: [vertical(0, x), horizontal(1, leftY, 0, x)],
    }
  // The full-width tile's height is the primary ratio; the row of two splits by the column ratio
  // of its side (below: the right one's, as large-left's small column; above: the left one's).
  const bottomX = bounded(ratios[2], width, WORKSPACE_MIN_WIDTH)
  const topX = bounded(ratios[1], width, WORKSPACE_MIN_WIDTH)
  if (preset === 'large-top')
    return {
      tiles: [rect(0, 0, 1, y), rect(0, y, bottomX, 1 - y), rect(bottomX, y, 1 - bottomX, 1 - y)],
      dividers: [horizontal(0, y), vertical(2, bottomX, y, 1 - y)],
    }
  if (preset === 'large-bottom')
    return {
      tiles: [rect(0, 0, topX, y), rect(topX, 0, 1 - topX, y), rect(0, y, 1, 1 - y)],
      dividers: [horizontal(0, y), vertical(1, topX, 0, y)],
    }
  return {
    tiles: [
      rect(0, 0, x, leftY),
      rect(0, leftY, x, 1 - leftY),
      rect(x, 0, 1 - x, rightY),
      rect(x, rightY, 1 - x, 1 - rightY),
    ],
    dividers: [vertical(0, x), horizontal(1, leftY, 0, x), horizontal(2, rightY, x, 1 - x)],
  }
}
