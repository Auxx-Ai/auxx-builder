/**
 * Revision stacks in the PDF viewer: the pure parts. A page whose sheet has more than one revision
 * is drawn with one to three paper edges behind it, offset down and to the right inside the page
 * gap (never in the layout's page size: nothing moves), and unfolds into its revisions side by
 * side, oldest left to newest right.
 *
 * - **Depth:** `revisionDepth` (`revision-stack.ts`, synchronous, from the register), memoized per
 *   page id of the pane's page list (`createRevisionDepths`): a scroll frame reads a map.
 * - **Edges:** `stackEdgeCount` and `stackEdgeBoxes`, in stack mm, so they move with the page.
 * - **Unfolded row:** `unfoldedRowLayout` and `shownColumns` (only the columns in view are drawn).
 */
import type { PageRef } from '../../persistence/page-ref'
import type { PdfBox } from '../../integrations/pdf'
import type { SheetStore } from '../store/types'
import type { StackFrame } from '../view/page-layout'
import { revisionDepth } from './revision-stack'

/** The stack's look: CSS px, the share of the page gap the edges may take. */
export const REVISION_STACK_LOOK = Object.freeze({
  /** Offset of each edge from the one above it, CSS px (down and to the right). */
  offsetPx: 4,
  /** Most edges drawn (4 or more revisions). */
  maxEdges: 3,
  /** The edges' total offset stays within this share of the page gap. */
  gapShare: 0.7,
  /** The edges' border, CSS px. */
  hairlinePx: 1,
  paper: '#ffffff',
  border: { light: '#b8c0c7', dark: '#5b6672' },
})

/** The paper edges drawn for a sheet of `depth` revisions: 0 for one (or none), at most 3. */
export function stackEdgeCount(depth: number): number {
  if (!Number.isFinite(depth) || depth < 2) return 0
  return Math.min(REVISION_STACK_LOOK.maxEdges, Math.floor(depth) - 1)
}

/**
 * The offset between edges in stack mm at `pxPerMm` CSS px per mm: `offsetPx` on screen, smaller
 * when the edges (and their hairline) would leave the page gap of `gapMm`.
 */
export function stackEdgeOffsetMm(edges: number, pxPerMm: number, gapMm: number): number {
  if (edges <= 0 || !(pxPerMm > 0)) return 0
  const wanted = REVISION_STACK_LOOK.offsetPx / pxPerMm
  const hairline = REVISION_STACK_LOOK.hairlinePx / pxPerMm
  const room = (gapMm * REVISION_STACK_LOOK.gapShare - hairline) / edges
  return Math.max(0, Math.min(wanted, room))
}

/** One paper edge: its border box and paper box (stack mm), `depth` 1 nearest the page. */
export interface StackEdgeBox {
  depth: number
  border: PdfBox
  paper: PdfBox
}

/**
 * The edges behind the page `frame` (stack mm, Y up), deepest first (the drawing order): edge `k`
 * is the page's box moved `k × offsetMm` right and down, with a `hairlineMm` border around it.
 */
export function stackEdgeBoxes(
  frame: StackFrame,
  edges: number,
  offsetMm: number,
  hairlineMm: number,
): StackEdgeBox[] {
  if (edges <= 0 || !(offsetMm > 0)) return []
  const out: StackEdgeBox[] = []
  for (let depth = edges; depth >= 1; depth--) {
    const d = depth * offsetMm
    const paper = {
      minX: frame.left + d,
      maxX: frame.right + d,
      minY: frame.bottom - d,
      maxY: frame.top - d,
    }
    out.push({
      depth,
      paper,
      border: {
        minX: paper.minX - hairlineMm,
        maxX: paper.maxX + hairlineMm,
        minY: paper.minY - hairlineMm,
        maxY: paper.maxY + hairlineMm,
      },
    })
  }
  return out
}

/** A pane's revision depths: memoized per page id while the page list is the same array. */
export interface RevisionDepths {
  /** The depth of the sheet on page `pageId` of `pages` (the pane document's page list). */
  of(pageId: string, pages: readonly unknown[]): number
}

/**
 * Depths of a pane's pages from `store` (`revisionDepth`): each page asked once while `pages` (the
 * view's page list, a new array when the register changes the scroll) is the same; a new list
 * clears the memo. `documentId` is the view's, for the page references.
 */
export function createRevisionDepths(
  store: Pick<SheetStore, 'sheetRevisions'>,
  documentId: string,
): RevisionDepths {
  let list: readonly unknown[] | null = null
  const depths = new Map<string, number>()
  return {
    of(pageId, pages) {
      if (pages !== list) {
        list = pages
        depths.clear()
      }
      let depth = depths.get(pageId)
      if (depth === undefined) {
        const ref: PageRef = { documentId, pageId }
        depth = store.sheetRevisions ? revisionDepth(store, ref) : 0
        depths.set(pageId, depth)
      }
      return depth
    },
  }
}

const byStore = new WeakMap<object, Map<string, RevisionDepths>>()

/** One `RevisionDepths` per store and document (stable across renders). */
export function revisionDepthsOf(
  store: Pick<SheetStore, 'sheetRevisions'>,
  documentId: string,
): RevisionDepths {
  let docs = byStore.get(store)
  if (!docs) byStore.set(store, (docs = new Map()))
  let depths = docs.get(documentId)
  if (!depths) docs.set(documentId, (depths = createRevisionDepths(store, documentId)))
  return depths
}

/** The unfolded stack's row: columns of one revision each, CSS px. */
export interface UnfoldedRowLayout {
  count: number
  columnPx: number
  gapPx: number
  /** The row's full width (padding included). */
  contentPx: number
  /** Wider than the viewport: the row scrolls horizontally. */
  scrolls: boolean
}

/**
 * The row for `count` revisions in `viewportPx`: up to `maxShown` columns share the width (never
 * narrower than `minColumnPx`); more scroll horizontally. Oldest left (column 0), newest right.
 */
export function unfoldedRowLayout(
  count: number,
  viewportPx: number,
  options: { gapPx?: number; minColumnPx?: number; maxShown?: number } = {},
): UnfoldedRowLayout {
  const gapPx = options.gapPx ?? 16
  const minColumnPx = options.minColumnPx ?? 320
  const shown = Math.max(1, Math.min(count, options.maxShown ?? 3))
  const width = Math.max(0, viewportPx)
  const columnPx = Math.max(minColumnPx, Math.floor((width - gapPx * (shown + 1)) / shown))
  const contentPx = count > 0 ? count * columnPx + (count + 1) * gapPx : 0
  return { count, columnPx, gapPx, contentPx, scrolls: contentPx > width + 0.5 }
}

/** The left edge of column `index` in the row, CSS px. */
export const columnLeftPx = (layout: UnfoldedRowLayout, index: number): number =>
  layout.gapPx + index * (layout.columnPx + layout.gapPx)

/**
 * The columns at least partly in view at `scrollLeft` (inclusive range), plus `overscan` on each
 * side; `last < first` when there are none.
 */
export function shownColumns(
  layout: UnfoldedRowLayout,
  scrollLeft: number,
  viewportPx: number,
  overscan = 0,
): { first: number; last: number } {
  if (layout.count === 0) return { first: 0, last: -1 }
  const step = layout.columnPx + layout.gapPx
  // A column is in view when its right edge is past the left one, and its left before the right.
  const first = Math.floor((scrollLeft - layout.gapPx - layout.columnPx) / step) + 1
  const last = Math.ceil((scrollLeft + viewportPx - layout.gapPx) / step) - 1
  return {
    first: Math.max(0, Math.min(layout.count - 1, first - overscan)),
    last: Math.max(0, Math.min(layout.count - 1, last + overscan)),
  }
}
