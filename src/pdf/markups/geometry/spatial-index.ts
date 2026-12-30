/**
 * A page's markups in draw order with a uniform grid over their bounds (picking, hover and the
 * marquee at 6,000 markups). Built once per markups array and page (markups and their arrays are
 * replaced, never changed), lazily on the first query; hidden layers are left out at query time, so
 * switching a layer does not rebuild it.
 *
 * - **Draw order** is the render order (`markupsInDrawOrder`): the saved order.
 * - **Grid:** about one cell per markup over the union of their bounds (at most
 *   `MARKUP_INDEX.maxCellsPerSide` a side); a markup covering more than
 *   `MARKUP_INDEX.maxCellsPerMarkup` cells is kept in a short list every query reads instead.
 * - **Queries** return candidate positions in draw order (ascending); the exact tests stay with the
 *   caller (`hits.ts`).
 */
import type { PdfBox } from '../../../integrations/pdf/page-geometry'
import type { PdfMarkup } from '../../model/markup'

/** Adjustable constants of the index. Presentation only: none changes saved data. */
export const MARKUP_INDEX = Object.freeze({
  /** Below this many markups a query reads them all (the grid would not pay for itself). */
  minMarkups: 64,
  maxCellsPerSide: 256,
  /** A markup over more cells than this is read by every query. */
  maxCellsPerMarkup: 64,
})

/** The index of one page's markups. */
export interface MarkupPageIndex {
  /** The page's markups in draw order (hidden layers included). */
  ordered: readonly PdfMarkup[]
  /** Positions in `ordered` of the markups whose bounds may meet `box` (page mm), ascending. */
  query(box: PdfBox): number[]
}

/** The page's markups in render order: their saved order (`records.markups`), back to front. */
export function sortInDrawOrder(markups: readonly PdfMarkup[], pageId: string): PdfMarkup[] {
  return markups.filter((markup) => markup.pageId === pageId)
}

const allPositions = (count: number) => Array.from({ length: count }, (_, i) => i)

/**
 * Builds the index of `ordered` (in draw order) with `bounds` per markup; the grid is built on the
 * first query (drawing asks only for the order).
 */
export function buildMarkupPageIndex(
  ordered: readonly PdfMarkup[],
  bounds: (markup: PdfMarkup) => PdfBox,
): MarkupPageIndex {
  const count = ordered.length
  if (count < MARKUP_INDEX.minMarkups) return { ordered, query: () => allPositions(count) }
  let query: ((box: PdfBox) => number[]) | null = null
  return {
    ordered,
    query(box) {
      query ??= gridQuery(ordered, bounds)
      return query(box)
    },
  }
}

/** The grid query over `ordered`. */
function gridQuery(
  ordered: readonly PdfMarkup[],
  bounds: (markup: PdfMarkup) => PdfBox,
): (box: PdfBox) => number[] {
  const count = ordered.length
  const boxes = ordered.map(bounds)
  let minX = Number.POSITIVE_INFINITY
  let minY = Number.POSITIVE_INFINITY
  let maxX = Number.NEGATIVE_INFINITY
  let maxY = Number.NEGATIVE_INFINITY
  for (const b of boxes) {
    if (b.minX < minX) minX = b.minX
    if (b.minY < minY) minY = b.minY
    if (b.maxX > maxX) maxX = b.maxX
    if (b.maxY > maxY) maxY = b.maxY
  }
  const side = Math.min(MARKUP_INDEX.maxCellsPerSide, Math.max(1, Math.ceil(Math.sqrt(count))))
  const width = Math.max(maxX - minX, 1e-6)
  const height = Math.max(maxY - minY, 1e-6)
  const cellX = (x: number) =>
    Math.min(side - 1, Math.max(0, Math.floor(((x - minX) / width) * side)))
  const cellY = (y: number) =>
    Math.min(side - 1, Math.max(0, Math.floor(((y - minY) / height) * side)))
  const cells: number[][] = Array.from({ length: side * side }, () => [])
  const large: number[] = []
  boxes.forEach((b, position) => {
    const x0 = cellX(b.minX)
    const x1 = cellX(b.maxX)
    const y0 = cellY(b.minY)
    const y1 = cellY(b.maxY)
    if ((x1 - x0 + 1) * (y1 - y0 + 1) > MARKUP_INDEX.maxCellsPerMarkup) {
      large.push(position)
      return
    }
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) cells[y * side + x].push(position)
  })
  // Marks of the current query: a markup in several cells is returned once.
  const seen = new Uint32Array(count)
  let stamp = 0
  return (box) => {
    if (box.maxX < minX || box.minX > maxX || box.maxY < minY || box.minY > maxY)
      return large.filter((p) => overlaps(boxes[p], box))
    stamp += 1
    if (stamp === 0xffffffff) {
      seen.fill(0)
      stamp = 1
    }
    const out: number[] = []
    const take = (p: number) => {
      if (seen[p] === stamp) return
      seen[p] = stamp
      if (overlaps(boxes[p], box)) out.push(p)
    }
    const x0 = cellX(box.minX)
    const x1 = cellX(box.maxX)
    const y0 = cellY(box.minY)
    const y1 = cellY(box.maxY)
    for (let y = y0; y <= y1; y++)
      for (let x = x0; x <= x1; x++) for (const p of cells[y * side + x]) take(p)
    for (const p of large) take(p)
    return out.sort((a, b) => a - b)
  }
}

const overlaps = (a: PdfBox, b: PdfBox) =>
  a.minX <= b.maxX && a.maxX >= b.minX && a.minY <= b.maxY && a.maxY >= b.minY

const indexes = new WeakMap<
  readonly PdfMarkup[],
  Map<string, { index: MarkupPageIndex; revision: number }>
>()

/**
 * The index of the markups of `pageId` among `markups`, cached per array and page; a new `revision`
 * (bounds that changed without the markups changing, as a Linear band's) builds it again.
 */
export function markupPageIndex(
  markups: readonly PdfMarkup[],
  pageId: string,
  bounds: (markup: PdfMarkup) => PdfBox,
  revision = 0,
): MarkupPageIndex {
  let byPage = indexes.get(markups)
  if (!byPage) {
    byPage = new Map()
    indexes.set(markups, byPage)
  }
  const cached = byPage.get(pageId)
  if (cached && cached.revision === revision) return cached.index
  const index = buildMarkupPageIndex(sortInDrawOrder(markups, pageId), bounds)
  byPage.set(pageId, { index, revision })
  return index
}
