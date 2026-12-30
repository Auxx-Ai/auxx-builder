/**
 * Tile drop zones: what a tab dropped on a tile's edge or on a window's outer edge makes. The drop
 * is applied to the window's tiles as rectangles (the tile halved, or every tile pressed into the
 * other half of the window for an outer edge) and the result matched against the layouts'
 * rectangles (DZ1); the tiles it did not split keep their sizes (DZ7) and their order (DZ8). Every
 * app's reducer applies `dropTab` and `tabToStrip` with its own rules after, as `splitTab`.
 */
import {
  type TabDropSide,
  type TabEdgeDrop,
  WORKSPACE_MAX_TILES,
  WORKSPACE_PRESETS,
  WORKSPACE_STRIP_DEFAULT_RATIO,
  type WorkspacePreset,
  type WorkspaceState,
  type WorkspaceTile,
} from './contracts'
import { type TileRect, workspaceGeometry } from './geometry'
import {
  mainTiles,
  normalizedPreset,
  presetTileCount,
  presetTiles,
  windowOfTile,
} from './selectors'
import { inWindow, tileWithoutTab, windowLayout, withReturnTile } from './windows'

type Layout = Pick<WorkspaceState, 'preset' | 'ratios' | 'tiles' | 'strip' | 'windows'>

/** The layout a drop makes in its window: `order` names its tiles, `null` the new one at `rect`. */
export interface DropLayout {
  windowId: string | null
  preset: WorkspacePreset
  ratios: number[]
  order: (string | null)[]
  rect: TileRect
}

/** The reason shown at the limit (DZ9). */
export const DROP_LIMIT_REASON = '4 tiles is the most a window holds'

const EPSILON = 1e-6
/** Every divider in the middle: the layouts' shapes, compared without their sizes. */
const CANONICAL_RATIOS = [0.5, 0.5, 0.5]

/** `rects` with the drop applied: tile `index` halved, or (null) all pressed into the other half. */
function applied(
  rects: readonly TileRect[],
  index: number | null,
  side: TabDropSide,
): { rects: TileRect[]; added: TileRect } {
  const horizontal = side === 'left' || side === 'right'
  const far = side === 'right' || side === 'bottom'
  const halve = (rect: TileRect): [kept: TileRect, added: TileRect] => {
    if (horizontal) {
      const width = rect.width / 2
      const left = { ...rect, width }
      const right = { ...rect, x: rect.x + width, width }
      return far ? [left, right] : [right, left]
    }
    const height = rect.height / 2
    const top = { ...rect, height }
    const bottom = { ...rect, y: rect.y + height, height }
    return far ? [top, bottom] : [bottom, top]
  }
  if (index !== null) {
    const [kept, added] = halve(rects[index])
    return { rects: rects.map((rect, at) => (at === index ? kept : rect)), added }
  }
  const [kept, added] = halve({ x: 0, y: 0, width: 1, height: 1 })
  // Each tile keeps its place within the half the existing tiles keep.
  const pressed = (rect: TileRect): TileRect =>
    horizontal
      ? { ...rect, x: kept.x + rect.x * kept.width, width: rect.width * kept.width }
      : { ...rect, y: kept.y + rect.y * kept.height, height: rect.height * kept.height }
  return { rects: rects.map(pressed), added }
}

const same = (a: TileRect, b: TileRect) =>
  Math.abs(a.x - b.x) < EPSILON &&
  Math.abs(a.y - b.y) < EPSILON &&
  Math.abs(a.width - b.width) < EPSILON &&
  Math.abs(a.height - b.height) < EPSILON

/** The layout whose shape is `rects`, with the rect in each of its places; null for none. */
function matchingPreset(
  rects: readonly TileRect[],
): { preset: WorkspacePreset; slots: number[] } | null {
  for (const preset of WORKSPACE_PRESETS) {
    if (presetTileCount(preset) !== rects.length) continue
    const places = workspaceGeometry(preset, CANONICAL_RATIOS).tiles
    const slots = places.map((place) => rects.findIndex((rect) => same(rect, place)))
    if (slots.every((slot) => slot >= 0) && new Set(slots).size === slots.length)
      return { preset, slots }
  }
  return null
}

/** The ratios that lay out `preset` with the tiles at `rects` (in its places' order). */
function fittedRatios(preset: WorkspacePreset, rects: readonly TileRect[]): number[] {
  const [a, b, c] = rects
  switch (preset) {
    case 'side-by-side':
      return [a.width, 0.5, 0.5]
    case 'stacked':
      return [a.height, 0.5, 0.5]
    case 'large-left':
      return [a.width, 0.5, b.height]
    case 'large-right':
      return [c.x, a.height, 0.5]
    case 'large-top':
      return [a.height, 0.5, b.width]
    case 'large-bottom':
      return [c.y, a.width, 0.5]
    case 'grid':
      return [a.width, a.height, c.height]
    default:
      return [0.5, 0.5, 0.5]
  }
}

/**
 * The layout a drop on `side` of tile `tileId` (null: the window's outer edge) makes in `layout`
 * (one window's, `windowLayout`), or why there is none.
 */
export function edgeDropLayout(
  layout: Layout,
  tileId: string | null,
  side: TabDropSide,
): Omit<DropLayout, 'windowId'> | { reason: string } {
  const laidOut = presetTiles(layout)
  if (laidOut.length >= WORKSPACE_MAX_TILES) return { reason: DROP_LIMIT_REASON }
  const index = tileId === null ? null : laidOut.findIndex((tile) => tile.id === tileId)
  if (index === -1) return { reason: 'The bottom tile does not split' }
  const preset = normalizedPreset(layout.preset, laidOut.length)
  const shape = applied(workspaceGeometry(preset, CANONICAL_RATIOS).tiles, index, side)
  const match = matchingPreset([...shape.rects, shape.added])
  if (!match) return { reason: 'No layout has a tile there' }
  const sized = applied(workspaceGeometry(preset, layout.ratios).tiles, index, side)
  const all = [...sized.rects, sized.added]
  const ratios = fittedRatios(
    match.preset,
    match.slots.map((slot) => all[slot]),
  )
  const order = match.slots.map((slot) => (slot === laidOut.length ? null : laidOut[slot].id))
  const rect = workspaceGeometry(match.preset, ratios).tiles[order.indexOf(null)]
  return { preset: match.preset, ratios, order, rect }
}

/**
 * The layout dropping tab `presentationId` per `drop` makes, or why there is none. A tab alone in
 * its tile takes the tile along, the window laid out without it first (DZ10), so one drag
 * rearranges two tiles; dropped on its own tile's edge it has nowhere to go.
 */
export function dropLayout(
  state: WorkspaceState<unknown>,
  presentationId: string,
  drop: TabEdgeDrop,
): DropLayout | { reason: string } {
  const source = state.tiles.find((tile) => tile.presentationIds.includes(presentationId))
  if (!source) return { reason: 'The tab is closed' }
  if (drop.tileId !== null && !state.tiles.some((tile) => tile.id === drop.tileId))
    return { reason: 'The tile is closed' }
  const alone = source.presentationIds.length < 2
  if (alone && drop.tileId === source.id) return { reason: 'The only tab of its tile' }
  const windowId = drop.tileId === null ? drop.windowId : windowOfTile(state, drop.tileId)
  let scoped: Layout = windowLayout(state, windowId)
  if (alone && scoped.tiles.includes(source)) {
    const tiles = scoped.tiles.filter((tile) => tile !== source)
    const strip = scoped.strip?.tileId === source.id ? null : scoped.strip
    const count = presetTiles({ tiles, strip }).length
    if (!count) return { reason: 'The only tab of its tile' }
    scoped = { ...scoped, tiles, strip, preset: normalizedPreset(scoped.preset, count) }
  }
  const layout = edgeDropLayout(scoped, drop.tileId, drop.side)
  return 'reason' in layout ? layout : { ...layout, windowId }
}

/** Why `dropTab` would refuse, or null when it would move the tab. */
export function dropRefusal(
  state: WorkspaceState<unknown>,
  presentationId: string,
  drop: TabEdgeDrop,
): string | null {
  const layout = dropLayout(state, presentationId, drop)
  return 'reason' in layout ? layout.reason : null
}

/** The tiles without tab `presentationId`; a tile it leaves empty is dropped, with its strip. */
function withoutTab<S extends WorkspaceState<unknown>>(state: S, presentationId: string): S {
  const source = state.tiles.find((tile) => tile.presentationIds.includes(presentationId))
  if (!source) return state
  const tiles = state.tiles
    .map((tile) => (tile === source ? tileWithoutTab(tile, presentationId) : tile))
    .filter((tile) => tile.presentationIds.length)
  const emptied = tiles.length < state.tiles.length
  return {
    ...state,
    tiles,
    ...(emptied && state.strip?.tileId === source.id ? { strip: null } : {}),
  }
}

/**
 * The state with tab `presentationId` alone in a new tile `tileId` where `drop` puts it, shown
 * there and, with `activate` (the default), active; the state itself where `dropRefusal` refuses.
 */
export function dropTab<S extends WorkspaceState<unknown>>(
  state: S,
  presentationId: string,
  drop: TabEdgeDrop,
  tileId: string,
  { activate = true }: { activate?: boolean } = {},
): S {
  const plan = dropLayout(state, presentationId, drop)
  if ('reason' in plan) return state
  const added: WorkspaceTile = {
    id: tileId,
    presentationIds: [presentationId],
    displayedPresentationId: presentationId,
  }
  const placed = inWindow(withoutTab(state, presentationId), plan.windowId, (layout) => {
    const byId = new Map(layout.tiles.map((tile) => [tile.id, tile]))
    const strip = layout.tiles.find((tile) => tile.id === layout.strip?.tileId)
    return {
      ...layout,
      preset: plan.preset,
      ratios: plan.ratios,
      tiles: [
        ...plan.order.map((id) => (id === null ? added : byId.get(id)!)),
        ...(strip ? [strip] : []),
      ],
      maximizedTileId: null,
    }
  })
  return withReturnTile(
    state,
    activate ? { ...placed, activePresentationId: presentationId } : placed,
    presentationId,
  )
}

/**
 * Why tab `presentationId` cannot go into the main window's bottom strip (DZ4), or null: the strip
 * stays beside other tiles, so the main window's last tile cannot become it.
 */
export function stripRefusal(state: Layout, presentationId: string): string | null {
  const source = state.tiles.find((tile) => tile.presentationIds.includes(presentationId))
  if (!source) return 'The tab is closed'
  if (source.id === state.strip?.tileId) return 'The tab is in the bottom tile'
  const above = presetTiles(state).filter(
    (tile) => tile !== source || tile.presentationIds.length > 1,
  )
  return above.length ? null : 'The main window keeps a tile above the bottom tile'
}

/**
 * The state with tab `presentationId` moved into the main window's bottom strip, shown there; a new
 * strip `tileId` when there is none (DZ4). The active tab stays; the state itself where
 * `stripRefusal` refuses.
 */
export function tabToStrip<S extends WorkspaceState<unknown>>(
  state: S,
  presentationId: string,
  tileId: string,
): S {
  if (stripRefusal(state, presentationId)) return state
  const next = withoutTab(state, presentationId)
  const strip = next.strip && next.tiles.find((tile) => tile.id === next.strip!.tileId)
  if (strip)
    return {
      ...next,
      tiles: next.tiles.map((tile) =>
        tile === strip
          ? {
              ...tile,
              presentationIds: [...tile.presentationIds, presentationId],
              displayedPresentationId: presentationId,
            }
          : tile,
      ),
      maximizedTileId: null,
    }
  // The strip is the main window's last tile.
  const main = new Set(mainTiles(next).map((tile) => tile.id))
  let lastMain = next.tiles.length - 1
  while (lastMain >= 0 && !main.has(next.tiles[lastMain].id)) lastMain--
  const tiles = [...next.tiles]
  tiles.splice(lastMain + 1, 0, {
    id: tileId,
    presentationIds: [presentationId],
    displayedPresentationId: presentationId,
  })
  return {
    ...next,
    tiles,
    preset: normalizedPreset(next.preset, presetTiles({ ...next, tiles, strip: null }).length),
    strip: { tileId, ratio: WORKSPACE_STRIP_DEFAULT_RATIO },
    maximizedTileId: null,
  }
}
