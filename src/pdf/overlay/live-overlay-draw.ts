/**
 * The geometry of a live overlay on a page, pure so it is tested without a canvas: where the source
 * page's tiles land in the target page's stack (`overlayStackAffine`: source stack mm → source page
 * mm → the fit → target page mm → target stack mm), the clip (the target view's box, in stack mm,
 * with the swipe's edge), the part of the source page in view (`overlaySourcePart`), so only its
 * tiles are asked, and the tile level its size on screen needs (`overlayTileLevel`, the board
 * clips' levels), and which images draw which part of it (`overlayTilePatches`).
 */
import { clamp01 } from '../../units/numbers'
import { type Affine2, applyAffine, invertAffine, multiplyAffine } from '../../geometry/affine2'
import type { PdfBox } from '../../integrations/pdf'
import type { BoardBox } from '../../board/model'
import type { Point2 } from '../../geometry/vec2'
import { clipTileLevel } from '../board/clip-tiles'
import { pageToStackAffine } from '../markups/render/page-transform'
import type { LiveOverlaySwipeAxis } from './live-overlay'
import { cssPxPerMm, pageBoxToStack, type PageSlot } from '../view/page-layout'
import type { TileJob } from '../view/tile-schedule'

/** Source stack mm (its page alone, `clipSlot`) → target stack mm through `transform`. */
export function overlayStackAffine(
  target: PageSlot,
  transform: Affine2,
  source: PageSlot,
): Affine2 {
  return multiplyAffine(
    pageToStackAffine(target),
    multiplyAffine(transform, invertAffine(pageToStackAffine(source))),
  )
}

const intersect = (a: PdfBox, b: PdfBox): PdfBox | null => {
  const box = {
    minX: Math.max(a.minX, b.minX),
    minY: Math.max(a.minY, b.minY),
    maxX: Math.min(a.maxX, b.maxX),
    maxY: Math.min(a.maxY, b.maxY),
  }
  return box.maxX > box.minX && box.maxY > box.minY ? box : null
}

/**
 * The overlay's clip in target stack mm: the view's box (page mm) cut to what is in view
 * (`visible`, stack mm), and with a swipe only its `swipe` share, from the left along `x`, from
 * the top along `y`; null when none is shown.
 */
export function overlayClip(
  target: PageSlot,
  boxMm: PdfBox,
  visible: PdfBox,
  swipe: number | null = null,
  axis: LiveOverlaySwipeAxis = 'x',
): PdfBox | null {
  const box = pageBoxToStack(target, boxMm)
  const swiped =
    swipe === null
      ? box
      : axis === 'x'
        ? { ...box, maxX: box.minX + (box.maxX - box.minX) * clamp01(swipe) }
        : { ...box, minY: box.maxY - (box.maxY - box.minY) * clamp01(swipe) }
  return intersect(swiped, visible)
}

/**
 * The swipe's edge across the view's box (page mm), in target stack mm: along `x` a vertical line
 * from its bottom (`from`) to its top, along `y` a horizontal one from its left to its right.
 */
export function overlaySwipeEdge(
  target: PageSlot,
  boxMm: PdfBox,
  swipe: number,
  axis: LiveOverlaySwipeAxis = 'x',
): { from: Point2; to: Point2 } {
  const box = pageBoxToStack(target, boxMm)
  if (axis === 'x') {
    const x = box.minX + (box.maxX - box.minX) * clamp01(swipe)
    return { from: { x, y: box.minY }, to: { x, y: box.maxY } }
  }
  const y = box.maxY - (box.maxY - box.minY) * clamp01(swipe)
  return { from: { x: box.minX, y }, to: { x: box.maxX, y } }
}

/** The swipe that puts the edge under `point` (target stack mm), 0 to 1 across the view's box. */
export function overlaySwipeAt(
  target: PageSlot,
  boxMm: PdfBox,
  point: Point2,
  axis: LiveOverlaySwipeAxis = 'x',
): number {
  const box = pageBoxToStack(target, boxMm)
  const size = axis === 'x' ? box.maxX - box.minX : box.maxY - box.minY
  const along = axis === 'x' ? point.x - box.minX : box.maxY - point.y
  return size > 0 ? clamp01(along / size) : 0.5
}

/**
 * Where the swipe's knob sits: the middle of the part of the edge in view (`visible`, stack mm),
 * so it stays on screen zoomed in; the edge's middle when none of it is in view.
 */
export function overlaySwipeKnob(edge: { from: Point2; to: Point2 }, visible: PdfBox): Point2 {
  const vertical = edge.from.x === edge.to.x
  const low = vertical ? Math.max(edge.from.y, visible.minY) : Math.max(edge.from.x, visible.minX)
  const high = vertical ? Math.min(edge.to.y, visible.maxY) : Math.min(edge.to.x, visible.maxX)
  const middle =
    high > low
      ? (low + high) / 2
      : vertical
        ? (edge.from.y + edge.to.y) / 2
        : (edge.from.x + edge.to.x) / 2
  return vertical ? { x: edge.from.x, y: middle } : { x: middle, y: edge.from.y }
}

/** Whether `point` lies within `reach` of the swipe's edge (all stack mm). */
export function nearSwipeEdge(edge: { from: Point2; to: Point2 }, point: Point2, reach: number) {
  const minX = Math.min(edge.from.x, edge.to.x) - reach
  const maxX = Math.max(edge.from.x, edge.to.x) + reach
  const minY = Math.min(edge.from.y, edge.to.y) - reach
  const maxY = Math.max(edge.from.y, edge.to.y) + reach
  return point.x >= minX && point.x <= maxX && point.y >= minY && point.y <= maxY
}

/** The part of the source page (page mm) drawn inside `clip` (target stack mm). */
export function overlaySourcePart(
  target: PageSlot,
  transform: Affine2,
  clip: PdfBox,
): BoardBox | null {
  const back = invertAffine(multiplyAffine(pageToStackAffine(target), transform))
  const corners = [
    { x: clip.minX, y: clip.minY },
    { x: clip.maxX, y: clip.minY },
    { x: clip.maxX, y: clip.maxY },
    { x: clip.minX, y: clip.maxY },
  ].map((p) => applyAffine(back, p))
  const xs = corners.map((p) => p.x)
  const ys = corners.map((p) => p.y)
  const x = Math.min(...xs)
  const y = Math.min(...ys)
  const width = Math.max(...xs) - x
  const height = Math.max(...ys) - y
  return width > 0 && height > 0 ? { x, y, width, height } : null
}

/** The source page's scale on the target (paper of the target per paper of the source). */
export const transformScale = (transform: Affine2): number =>
  Math.sqrt(Math.abs(transform[0] * transform[3] - transform[1] * transform[2]))

/**
 * The tile level of the source page at the target's zoom: device px per source page mm, as a
 * board clip's (`clipTileLevel`); null when the low-resolution image suffices.
 */
export function overlayTileLevel(zoom: number, pixelRatio: number, transform: Affine2) {
  return clipTileLevel(cssPxPerMm(zoom) * Math.max(1, pixelRatio) * transformScale(transform))
}

/** One image drawn over a part of it: `job`'s texture over `rect` (source stack mm, inside it). */
export interface OverlayPatch {
  key: string
  job: TileJob
  rect: PdfBox
}

const area = (box: PdfBox) => (box.maxX - box.minX) * (box.maxY - box.minY)

/**
 * What draws each part of the source in view, so every part is drawn by one image only (the
 * overlay's ink is translucent: two images over one part would darken it):
 *
 * - no tiles (the low-resolution image suffices): the low-resolution image, whole;
 * - a drawn tile: itself, whole;
 * - a tile not drawn yet: the drawn tiles of an earlier level (`older`) over it, when they cover it
 *   all, else the low-resolution image's part over it.
 *
 * So a tile coming into view (a pan) or a new level (a zoom) changes only its own part, never the
 * rest of the overlay. Tiles of one level do not overlap.
 */
export function overlayTilePatches(
  preview: TileJob | null,
  tiles: readonly TileJob[],
  older: readonly TileJob[],
  ready: (job: TileJob) => boolean,
): OverlayPatch[] {
  const previewReady = !!preview && ready(preview)
  if (!tiles.length)
    return preview && previewReady ? [{ key: preview.key, job: preview, rect: preview.rect }] : []
  const olderReady = older.filter(ready)
  return tiles.flatMap((tile): OverlayPatch[] => {
    if (ready(tile)) return [{ key: tile.key, job: tile, rect: tile.rect }]
    const under = olderReady.flatMap((job) => {
      const rect = intersect(job.rect, tile.rect)
      return rect ? [{ key: `${job.key}@${tile.key}`, job, rect }] : []
    })
    const covered = under.reduce((sum, patch) => sum + area(patch.rect), 0)
    if (under.length && covered >= area(tile.rect) * (1 - 1e-6)) return under
    if (!preview || !previewReady) return []
    const rect = intersect(preview.rect, tile.rect)
    return rect ? [{ key: `${preview.key}@${tile.key}`, job: preview, rect }] : []
  })
}
