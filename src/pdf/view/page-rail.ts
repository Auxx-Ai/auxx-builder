/**
 * The Page rail's model. Pure: no React.
 *
 * **Rail units**: every page takes one unit down the rail, whatever its size (R4); a row of the
 * stack takes as many units as it has pages, so a spread takes two and its two ticks lie
 * `spreadSpacing` apart about its middle (R6). The rows follow the stack's, so the order and count
 * of the ticks are the same in every page mode. A height in units is drawn at `units / total` of
 * the rail's height in CSS px ("rest px").
 *
 * **Magnification** (R11) moves the ticks along the rail and keeps its ends: a density that is
 * `m` times the rest one at the pointer, falling off over `focusPages` each way and squeezed
 * elsewhere, so the ticks at the pointer are `focusSpacingPx` apart; the pointer's place stays put,
 * so the page under it does not change as the rail spreads (`pageRailWarp`).
 *
 * **Folds**: hidden pages are not in the stack, so they take no ticks; each fold of the stack is a
 * notch on the rail between the ticks around it, taking no units, so the rail's units stay one per
 * page shown.
 */
import { PDF_PAGE_RAIL } from '../../config/pdf-policy'
import type { PdfCamera } from '../workspace/contracts'
import { type NavigatorBox, type NavigatorPlacement, navigatorBox } from './navigator'
import { type PageStack, rowIndexAt, type ViewportSize, visibleRect } from './page-layout'
import { clamp01 } from '../../units/numbers'

/** The ticks of a document in rail units. */
export interface PageRailTicks {
  /** The pages in page order. */
  pageIds: readonly string[]
  /** Each page's tick, rail units from the top. */
  centers: readonly number[]
  /** Each row's span, rail units, in row order. */
  rows: readonly { start: number; end: number }[]
  /** The rail's length in units: the page count. */
  total: number
  /** Each place of the stack's folds, rail units from the top (a row's edge), top to bottom. */
  notches: readonly number[]
}

/** The ticks of `layout` (the whole layout, not a paged window). */
export function pageRailTicks(
  layout: PageStack,
  spreadSpacing: number = PDF_PAGE_RAIL.spreadSpacing,
): PageRailTicks {
  const pageIds: string[] = []
  const centers: number[] = []
  const rows: { start: number; end: number }[] = []
  let start = 0
  for (const row of layout.rows) {
    const count = row.slots.length
    const middle = start + count / 2
    row.slots.forEach((slot, k) => {
      pageIds.push(slot.pageId)
      // One page: its unit's middle. Two: about the spread's middle, `spreadSpacing` apart.
      centers.push(count === 1 ? middle : middle + (k - (count - 1) / 2) * spreadSpacing)
    })
    rows.push({ start, end: start + count })
    start += count
  }
  const notches: number[] = []
  for (const fold of layout.folds) {
    const at = fold.afterRow < 0 ? 0 : (rows[fold.afterRow]?.end ?? start)
    if (notches.at(-1) !== at) notches.push(at)
  }
  return { pageIds, centers, rows, total: start, notches }
}

/**
 * The rail units at stack height `y`: the row at that height (`rowIndexAt`) and how far down it,
 * a gap between rows read as the nearer row's edge, so the band moves on without a jump.
 */
function unitsAtStackY(layout: PageStack, ticks: PageRailTicks, y: number): number {
  const index = rowIndexAt(layout, y)
  const row = layout.rows[index]
  const span = ticks.rows[index]
  if (!row || !span) return 0
  const height = row.top - row.bottom
  const down = height > 0 ? clamp01((row.top - y) / height) : 0
  return span.start + down * (span.end - span.start)
}

/** What the view shows, rail units from the top (R8): a part of a row, or rows. */
export function pageRailBand(
  layout: PageStack,
  ticks: PageRailTicks,
  camera: PdfCamera,
  viewport: ViewportSize,
): { top: number; bottom: number } {
  const rect = visibleRect(camera, viewport)
  return {
    top: unitsAtStackY(layout, ticks, rect.maxY),
    bottom: unitsAtStackY(layout, ticks, rect.minY),
  }
}

/** A cosine bump: 1 at 0, falling smoothly to 0 at 1 and beyond. */
export function railBump(x: number): number {
  const a = Math.abs(x)
  return a >= 1 ? 0 : (1 + Math.cos(Math.PI * a)) / 2
}

/** ∫₀^d of `railBump(t / radius)` dt, d ≥ 0. */
function bumpIntegral(d: number, radius: number): number {
  if (d >= radius) return radius / 2
  const x = d / radius
  return (radius / 2) * (x + Math.sin(Math.PI * x) / Math.PI)
}

/** A magnification of a rail `height` px tall: rest px to shown px; ends and order kept. */
export type PageRailWarp = (y: number) => number

const IDENTITY: PageRailWarp = (y) => y

/**
 * One side of the focus, `length` rest px long: shown px from the focus for `d` rest px from it,
 * with density `c + (m - c) · bump` and `c` such that the side keeps its length; `m` lowered where
 * it would squeeze the rest below `minSqueeze` (a short side, near an end of the rail).
 */
function sideWarp(
  length: number,
  radius: number,
  magnification: number,
  minSqueeze: number,
): (d: number) => number {
  const bumped = bumpIntegral(length, radius)
  if (length - bumped <= 1e-9) return (d) => d
  let m = magnification
  let c = (length - m * bumped) / (length - bumped)
  if (c < minSqueeze) {
    m = Math.max(1, (length - minSqueeze * (length - bumped)) / bumped)
    c = (length - m * bumped) / (length - bumped)
  }
  return (d) => c * d + (m - c) * bumpIntegral(d, radius)
}

/**
 * The rail magnified about the pointer at `pointer` (rest px from the rail's top, kept on the
 * rail) with `strength` 0 (none) to 1 (full). The pointer's place is the focus and stays put, so
 * the tick under the pointer stays under it as the rail spreads; each side of it keeps its
 * length, so the ends stay put too. `restSpacing` is the rest px per page; at `focusSpacingPx` or
 * more there is nothing to spread.
 */
export function pageRailWarp(
  height: number,
  restSpacing: number,
  pointer: number,
  strength: number,
  policy: Pick<
    typeof PDF_PAGE_RAIL,
    'focusSpacingPx' | 'focusPages' | 'minSqueeze'
  > = PDF_PAGE_RAIL,
): PageRailWarp {
  if (height <= 0 || restSpacing <= 0 || strength <= 0) return IDENTITY
  const target = Math.max(1, policy.focusSpacingPx / restSpacing)
  const magnification = 1 + (target - 1) * Math.min(1, strength)
  if (magnification <= 1) return IDENTITY
  // Over `focusPages` the density is still about three quarters of the peak (the bump at 1/3).
  const radius = 1.5 * policy.focusPages * restSpacing
  const focus = Math.max(0, Math.min(height, pointer))
  const above = sideWarp(focus, radius, magnification, policy.minSqueeze)
  const below = sideWarp(height - focus, radius, magnification, policy.minSqueeze)
  return (y) => (y >= focus ? focus + below(y - focus) : focus - above(focus - y))
}

/**
 * A tick's length: `rest` far from the pointer, up to `focus` under it with full strength, falling
 * off smoothly over `tickGrowPx` (`distance`: shown px along the rail from the pointer).
 */
export function pageRailTickLength(
  distance: number,
  strength: number,
  base: number = PDF_PAGE_RAIL.tickPx.rest,
  policy: Pick<typeof PDF_PAGE_RAIL, 'tickPx' | 'tickGrowPx'> = PDF_PAGE_RAIL,
): number {
  const grow = Math.max(0, policy.tickPx.focus - base)
  return base + grow * Math.min(1, Math.max(0, strength)) * railBump(distance / policy.tickGrowPx)
}

/** The position in `positions` (shown px, in order) nearest `y`; -1 without any. */
export function pageRailNearest(positions: readonly number[], y: number): number {
  if (positions.length === 0) return -1
  let low = 0
  let high = positions.length - 1
  while (low < high) {
    const mid = (low + high) >> 1
    if (positions[mid] < y) low = mid + 1
    else high = mid
  }
  return low > 0 && y - positions[low - 1] < positions[low] - y ? low - 1 : low
}

/**
 * How strongly the rail magnifies with the pointer `distance` px from its hit strip: 0 at
 * `approachPx` or further, 1 over the strip.
 */
export function pageRailStrength(
  distance: number | null,
  approachPx: number = PDF_PAGE_RAIL.approachPx,
): number {
  if (distance === null || distance >= approachPx) return 0
  return 1 - Math.max(0, distance) / approachPx
}

/** The rail's box in its tile (CSS px from the tile's top-left). */
export interface PageRailBox {
  left: number
  top: number
  width: number
  /** The ticks' height; the grip lies under them. */
  height: number
  /** The grip's height under the ticks (R21). */
  grip: number
  /** The tile side the rail is on: its ticks grow away from that edge, its label on the other side. */
  side: 'left' | 'right'
}

/** The rail with its grip as one block: what the floating surface places and moves. */
export function pageRailExtent(box: Pick<PageRailBox, 'width' | 'height' | 'grip'>) {
  return { width: box.width, height: box.height + box.grip }
}

/**
 * The part of the tile the rail is placed in (with the margin inside it, as `navigatorBox` takes
 * a tile): all but the bottom `bottomClearancePx`, where the page view's floating toolbar is.
 */
export function pageRailRoom(
  tile: ViewportSize,
  policy: Pick<typeof PDF_PAGE_RAIL, 'marginPx' | 'bottomClearancePx'> = PDF_PAGE_RAIL,
): ViewportSize {
  return {
    width: tile.width,
    height: Math.max(0, tile.height - policy.bottomClearancePx + policy.marginPx),
  }
}

/**
 * Where the rail sits in a tile (R18, R21): at its corner or its dropped place
 * (`navigatorBox`, the Navigator's rules, in `pageRailRoom`), a third of the tile tall within the
 * limits. At the top right it starts `topClearancePx` down, under the Hide/Isolate and reveal
 * labels. A Navigator box over it moves it below the Navigator, else above it. Null where it does
 * not fit (`minHeightPx`).
 */
export function pageRailBox(
  tile: ViewportSize,
  hitWidth: number,
  placement: NavigatorPlacement = { corner: 'tr', position: null },
  navigator: NavigatorBox | null = null,
  policy: Pick<
    typeof PDF_PAGE_RAIL,
    | 'heightFraction'
    | 'minHeightPx'
    | 'maxHeightPx'
    | 'marginPx'
    | 'topClearancePx'
    | 'bottomClearancePx'
    | 'gripPx'
  > = PDF_PAGE_RAIL,
): PageRailBox | null {
  const { marginPx: margin, gripPx: grip, minHeightPx: least } = policy
  if (tile.width - 2 * margin < hitWidth) return null
  const room = pageRailRoom(tile, policy)
  const wanted = Math.min(policy.maxHeightPx, Math.max(least, tile.height * policy.heightFraction))
  let height = Math.min(wanted, room.height - 2 * margin - grip)
  if (height < least) return null
  const at = navigatorBox(room, placement, { width: hitWidth, height: height + grip }, margin)
  const { left } = at
  let top = placement.corner === 'tr' ? Math.max(at.top, policy.topClearancePx) : at.top
  if (
    navigator &&
    navigator.left < left + hitWidth &&
    navigator.left + navigator.width > left &&
    navigator.top < top + height + grip &&
    navigator.top + navigator.height > top
  ) {
    const below = navigator.top + navigator.height + margin
    const aboveRoom = navigator.top - margin - grip - margin
    if (below + least + grip <= room.height - margin) top = below
    else if (aboveRoom >= least) {
      height = Math.min(height, aboveRoom)
      top = navigator.top - margin - grip - height
    } else return null
  }
  height = Math.min(height, room.height - margin - grip - top)
  if (height < least) return null
  return {
    left,
    top,
    width: hitWidth,
    height,
    grip,
    side: left + hitWidth / 2 < tile.width / 2 ? 'left' : 'right',
  }
}

/** The label of a page (R12): "A201 · 12 / 48", the number alone without a label of its own. */
export function pageRailLabel(label: string | undefined, index: number, count: number): string {
  const position = `${index + 1} / ${count}`
  const own = label?.trim()
  return own && own !== String(index + 1) ? `${own} · ${position}` : position
}
