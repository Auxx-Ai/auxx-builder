/**
 * The left panel's lists as pure functions (PDF-1 brief, P1-k; plan): page rows, bookmark rows,
 * layer rows with their state per tab, and text hits in document order with the page view's
 * highlights.
 */
import { clamp } from '../../units/numbers'
import type { PdfBookmark, PdfBox, PdfLayer, PdfSearchHit } from '../../integrations/pdf'
import type { PdfPage } from '../model/document'
import type { PdfOutlineEntry } from '../model/outline'
import type { PdfPageHighlight } from '../view'

/** The search folded for matching: trimmed, lower case, white space runs as one space. */
export function foldQuery(query: string): string {
  return query.trim().toLowerCase().replace(/\s+/g, ' ')
}

const matches = (text: string, folded: string) =>
  !folded || text.toLowerCase().replace(/\s+/g, ' ').includes(folded)

export interface PageRow {
  pageId: string
  sourceIndex: number
  label: string
  /** The page's position in the document, from 1. */
  number: number
}

/** The document's pages in order; with a query, only those whose label or number matches it. */
export function pageRows(pages: readonly PdfPage[], query: string): PageRow[] {
  const folded = foldQuery(query)
  const rows: PageRow[] = []
  pages.forEach((page, index) => {
    const number = index + 1
    if (folded && !matches(page.label, folded) && String(number) !== folded) return
    rows.push({
      pageId: page.id,
      sourceIndex: page.sourceIndex,
      label: page.label,
      number,
    })
  })
  return rows
}

/** Two objects with the same fields, each the same value. */
function sameFields(a: object, b: object): boolean {
  const left = a as Record<string, unknown>
  const right = b as Record<string, unknown>
  const keys = Object.keys(left)
  if (keys.length !== Object.keys(right).length) return false
  return keys.every((key) => Object.is(left[key], right[key]))
}

/**
 * `next` with each item that says the same as `last`'s of its id replaced by that one, and `last`
 * itself when no item differs: a memo keyed on an item holds when its list is made anew unchanged.
 */
export function keptItems<T extends object>(
  last: readonly T[],
  next: readonly T[],
  idOf: (item: T) => string,
): readonly T[] {
  const byId = new Map(last.map((item) => [idOf(item), item]))
  const kept = next.map((item) => {
    const before = byId.get(idOf(item))
    return before && sameFields(before, item) ? before : item
  })
  return kept.length === last.length && kept.every((item, index) => item === last[index])
    ? last
    : kept
}

export interface BookmarkRow {
  /** Its place in the flattened outline (a stable key while the outline is unchanged). */
  index: number
  title: string
  depth: number
  /** The document page it opens; null when the file names no page or the page was removed. */
  pageId: string | null
  pointMm?: { x: number; y: number }
  /** The region it fits to the window (the document's outline, AS16). */
  regionMm?: PdfBox
  /** A row of the document's own outline (`records.outline`) rather than the file's. */
  documentOutline?: true
  /** Rows nested under it follow it directly. */
  hasChildren: boolean
  /** It matches the query itself (not only shown as the parent of a match). */
  match: boolean
}

/** The page of each source page index (the first document page made from it). */
function pageIdBySource(pages: readonly PdfPage[]): Map<number, string> {
  const map = new Map<number, string>()
  for (const page of pages) if (!map.has(page.sourceIndex)) map.set(page.sourceIndex, page.id)
  return map
}

/**
 * The outline as rows. With a query, the bookmarks whose title matches it and the bookmarks they
 * nest under, so a match keeps its place in the tree.
 */
export function bookmarkRows(
  bookmarks: readonly PdfBookmark[],
  pages: readonly PdfPage[],
  query: string,
): BookmarkRow[] {
  const folded = foldQuery(query)
  const bySource = pageIdBySource(pages)
  const all: BookmarkRow[] = bookmarks.map((bookmark, index) => ({
    index,
    title: bookmark.title,
    depth: bookmark.depth,
    pageId: bookmark.pageIndex === null ? null : (bySource.get(bookmark.pageIndex) ?? null),
    ...(bookmark.pointMm ? { pointMm: bookmark.pointMm } : {}),
    hasChildren: (bookmarks[index + 1]?.depth ?? -1) > bookmark.depth,
    match: matches(bookmark.title, folded),
  }))
  return filterBookmarkRows(all, folded)
}

/**
 * The document's own outline (`records.outline`) as rows after the file's: `offset` is the number
 * of the file's bookmarks, so the rows' indexes follow theirs. A query filters as `bookmarkRows`
 * does.
 */
export function documentOutlineRows(
  outline: readonly PdfOutlineEntry[] | undefined,
  pages: readonly PdfPage[],
  query: string,
  offset: number,
): BookmarkRow[] {
  if (!outline?.length) return []
  const folded = foldQuery(query)
  const pageIds = new Set(pages.map((page) => page.id))
  const all: BookmarkRow[] = outline.map((entry, index) => ({
    index: offset + index,
    title: entry.title,
    depth: entry.depth,
    pageId: entry.pageId !== null && pageIds.has(entry.pageId) ? entry.pageId : null,
    ...(entry.regionMm ? { regionMm: entry.regionMm } : {}),
    documentOutline: true,
    hasChildren: (outline[index + 1]?.depth ?? -1) > entry.depth,
    match: matches(entry.title, folded),
  }))
  return filterBookmarkRows(all, folded)
}

/** `all` with only the matches of `folded` and the rows they nest under; all when no query. */
function filterBookmarkRows(all: BookmarkRow[], folded: string): BookmarkRow[] {
  if (!folded) return all
  const keep = new Set<number>()
  all.forEach((row, index) => {
    if (!row.match) return
    keep.add(index)
    // Walk back to each ancestor (the nearest earlier row one level up).
    let depth = row.depth
    for (let i = index - 1; i >= 0 && depth > 0; i--) {
      if (all[i].depth < depth) {
        keep.add(i)
        depth = all[i].depth
      }
    }
  })
  return all.filter((_, index) => keep.has(index))
}

/**
 * Whether a bookmark row is hidden by a collapsed ancestor. `collapsed` holds the indexes of
 * collapsed rows; `rows` are in outline order.
 */
export function visibleBookmarkRows(
  rows: readonly BookmarkRow[],
  collapsed: ReadonlySet<number>,
): BookmarkRow[] {
  const out: BookmarkRow[] = []
  let hideBelow = Number.POSITIVE_INFINITY
  for (const row of rows) {
    if (row.depth > hideBelow) continue
    hideBelow = Number.POSITIVE_INFINITY
    out.push(row)
    if (collapsed.has(row.index)) hideBelow = row.depth
  }
  return out
}

export interface LayerRow {
  id: string
  name: string
  depth: number
  visible: boolean
  /** The tab's state differs from the PDF's default. */
  changed: boolean
}

/** The layers with the tab's state: its own value, else the PDF's default (plan decision 12). */
export function layerRows(
  layers: readonly PdfLayer[],
  visibility: Readonly<Record<string, boolean>>,
): LayerRow[] {
  return layers.map((layer) => {
    const own = visibility[layer.id]
    const visible = own ?? layer.visibleByDefault
    return {
      id: layer.id,
      name: layer.name,
      depth: layer.depth,
      visible,
      changed: visible !== layer.visibleByDefault,
    }
  })
}

export interface TextHit {
  pageId: string
  label: string
  /** The page's position in the document, from 1. */
  number: number
  boxesMm: PdfBox[]
  context: string
}

/**
 * The reader's hits (in source page order) as hits on document pages, in document page order and
 * then reading order. A source page used twice gives its hits on both pages; hits on source pages
 * the document no longer has are dropped.
 */
export function textHits(hits: readonly PdfSearchHit[], pages: readonly PdfPage[]): TextHit[] {
  const bySource = new Map<number, PdfSearchHit[]>()
  for (const hit of hits) {
    const list = bySource.get(hit.pageIndex)
    if (list) list.push(hit)
    else bySource.set(hit.pageIndex, [hit])
  }
  const out: TextHit[] = []
  pages.forEach((page, index) => {
    const list = bySource.get(page.sourceIndex)
    if (!list) return
    for (const hit of [...list].sort((a, b) => a.start - b.start))
      out.push({
        pageId: page.id,
        label: page.label,
        number: index + 1,
        boxesMm: hit.boxesMm,
        context: hit.context,
      })
  })
  return out
}

// Stepping through the hits (Previous and Next, Find next): `find-stepping.ts`.

/** Every hit's boxes for the page view, the current hit's marked. */
export function hitHighlights(hits: readonly TextHit[], current: number): PdfPageHighlight[] {
  const out: PdfPageHighlight[] = []
  hits.forEach((hit, index) => {
    for (const box of hit.boxesMm)
      out.push(
        index === current
          ? { pageId: hit.pageId, box, current: true }
          : { pageId: hit.pageId, box },
      )
  })
  return out
}

/** Where to show a hit: the centre of its first box. */
export function hitPoint(hit: TextHit): { x: number; y: number } | undefined {
  const box = hit.boxesMm[0]
  return box ? { x: (box.minX + box.maxX) / 2, y: (box.minY + box.maxY) / 2 } : undefined
}

// The row selection moved to `src/ui/row-selection-model.ts` (the Set tree of every app uses it).
export {
  checkedRange,
  checkedSelection,
  clickedSelection,
  EMPTY_ROW_SELECTION,
  prunedSelection,
  type RowSelection,
} from '../../ui/row-selection-model'

/** Where `movePagesMutation` puts the pages: before `beforeId`, or at the end (`null`). */
export interface PageMove {
  beforeId: string | null
}

/**
 * The move that puts `movingIds` together at `slot` of `order` (`dropSlot` of `useListDrag`), or null when the
 * order would stay as it is: the rows are already together and the slot is among or beside them.
 */
export function pageMove(
  order: readonly string[],
  movingIds: readonly string[],
  slot: number,
): PageMove | null {
  const moving = new Set(movingIds)
  if (!order.some((id) => moving.has(id))) return null
  const at = clamp(slot, 0, order.length)
  const beforeId = order.slice(at).find((id) => !moving.has(id)) ?? null
  const staying = order.filter((id) => !moving.has(id))
  const index = beforeId === null ? staying.length : staying.indexOf(beforeId)
  const next = [
    ...staying.slice(0, index),
    ...order.filter((id) => moving.has(id)),
    ...staying.slice(index),
  ]
  return next.every((id, i) => id === order[i]) ? null : { beforeId }
}

/**
 * The move of `movingIds` one place up (`-1`) or down (`1`) as one block: rows with gaps between
 * them close up at the first of them going up and at the last going down. Null at the list's start
 * or end, where the block cannot go further.
 */
export function steppedMove(
  order: readonly string[],
  movingIds: readonly string[],
  direction: 1 | -1,
): PageMove | null {
  const moving = new Set(movingIds)
  const places = order.flatMap((id, index) => (moving.has(id) ? [index] : []))
  if (!places.length) return null
  const first = places[0]
  const last = places[places.length - 1]
  if (direction < 0) return first === 0 ? null : pageMove(order, movingIds, first - 1)
  return last === order.length - 1 ? null : pageMove(order, movingIds, last + 2)
}
