/**
 * The page stack of a page view and the camera arithmetic on it (PDF-1 brief, P1-i; plan, "Workspace
 * of the PDF app" and decision 21, page display modes). Pure: no React, no three.js.
 *
 * **Stack millimetres** (the frame of `PdfCamera.pan`): X right, Y up, the top edge of the first
 * row on Y = 0 and every next row below the one before it with `PDF_VIEW.pageGapMm` between them.
 * A row is one page centred on X = 0 (Single Page, Continuous) or a spread of two pages meeting at
 * a spine on X = 0 (Side by Side, Continuous Side by Side). The paged modes lay out every row as
 * their continuous counterparts do and show one row at a time (`windowStack`), so a markup's page
 * has the same place in both. Each page is laid out as shown, turned by its own rotation plus the
 * view's (Rotate view turns every page in place, as in Bluebeam and Acrobat). The camera is never
 * rolled: changing the view rotation or the page mode re-lays the stack and the view keeps the
 * page point at the pane's centre (`relaidCamera`).
 *
 * **Folds**: a place between two pages (or before the first, after the last) where a run of hidden
 * sheets was taken out, or above an opened run, gets the wider gap `PDF_VIEW.foldGapMm` for its
 * line instead of `pageGapMm`. Folds only widen gaps: every row and the arithmetic on rows stays as
 * it is. In the side-by-side modes a fold takes whole rows: the pairing starts again after it, so
 * no spread straddles a fold. The paged modes lay out the folds as their continuous counterparts do
 * (a page keeps its place) and show none (`windowStack`).
 *
 * **Ghosts**: placeholder rows of a synced tab for the partner's sheets it lacks, view-only (no
 * page in the document). Each is a row of its own with the gap rules of pages (folds untouched; in
 * the side-by-side modes a ghost ends a spread as a fold does), sized as the partner's page and
 * turned by this view's rotation. They are kept out of `slots`, `byId`, `rows` and `rowOf`, so hit
 * tests, tiles, markups and the Navigator never see them as pages; only `ghosts`, the bounds,
 * `currentPageId` (on request), `cameraFrame` and a paged window (`windowStack`) land on them, by
 * their id (`ghost:<key>`).
 */
import {
  normalizeRotation,
  type PdfBox,
  type PdfPoint,
  type PdfRotation,
  pageMmToShownMm,
  shownMmToPageMm,
  shownSizeMm,
} from '../../integrations/pdf'
import { PDF_VIEW } from '../../config/pdf-policy'
import { CSS_PX_PER_PAPER_MM } from '../../units/paper'
import type { PdfPage } from '../model/document'
import type { PdfCamera, PdfPageMode, PdfViewRotation } from '../workspace/contracts'

/** What the layout needs of a page. */
export type StackPage = Pick<PdfPage, 'id' | 'sourceIndex' | 'widthMm' | 'heightMm' | 'rotation'>

/** The pane in CSS pixels. */
export interface ViewportSize {
  width: number
  height: number
}

/** A box by its edges in stack mm (Y up: `top` > `bottom`): a page or a row of pages. */
export interface StackFrame {
  left: number
  right: number
  top: number
  bottom: number
}

/**
 * Where a fold goes in the pages given to `stackPages`: before the page at `beforePage` (0 before
 * the first page, the page count after the last). Folds at one place stack in the given order.
 */
export interface PageFoldPlace {
  /** Stable across opening and closing the fold (its first sheet), for overlays and the camera. */
  id: string
  beforePage: number
}

/** A fold laid out: its gap in stack mm, as wide as the rows beside it. */
export interface StackFold extends StackFrame {
  id: string
  /** `PageFoldPlace.beforePage`, kept within the pages. */
  beforePage: number
  /** Position in `rows` of the row above the gap; -1 before the first row. */
  afterRow: number
}

const NO_FOLDS: readonly PageFoldPlace[] = Object.freeze([])

/** The id prefix of a ghost row (`ghostRowId`). */
export const GHOST_ROW_PREFIX = 'ghost:'

/** The id of the ghost row standing for the partner's row `key` (a register sheet id). */
export const ghostRowId = (key: string): string => `${GHOST_ROW_PREFIX}${key}`

/** Whether `id` is a ghost row's (`ghostRowId`), not a page's. */
export const isGhostRowId = (id: string | null | undefined): id is string =>
  !!id && id.startsWith(GHOST_ROW_PREFIX)

/**
 * A ghost row to lay out (IS12): after the page `afterPageId` (null: before the first page; an id
 * not among the pages: after the last), sized as the partner's page (its unrotated size and its own
 * rotation; this view's rotation is added). Ghosts at one place stack in the given order, after the
 * folds there.
 */
export interface PageGhostPlace {
  id: string
  afterPageId: string | null
  widthMm: number
  heightMm: number
  rotation: PdfRotation
}

/** A ghost laid out: a frame like a page's, so the page mm conversions work on it. */
export interface StackGhost extends StackFrame {
  id: string
  /** Its place among the pages (`PageFoldPlace.beforePage`'s meaning). */
  beforePage: number
  /** Position in `rows` of the page row above it; -1 before the first. */
  afterRow: number
  rotation: PdfRotation
  pageSize: { widthMm: number; heightMm: number }
  widthMm: number
  heightMm: number
}

const NO_GHOSTS: readonly PageGhostPlace[] = Object.freeze([])

/** One page placed in the stack. */
export interface PageSlot extends StackFrame {
  pageId: string
  /** Position in the document's page list, from 0. */
  index: number
  sourceIndex: number
  /** The page's own rotation plus the view's: how it is drawn. */
  rotation: PdfRotation
  /** The unrotated page, mm (for the page mm conversions). */
  pageSize: { widthMm: number; heightMm: number }
  /** The page as shown, mm. */
  widthMm: number
  heightMm: number
  /**
   * A page without edges for the tools (a detail board's one page): every stack point is on it
   * (`pageUnderPoint`), so a tool never refuses a point as off the pages. Its box still converts
   * page mm (`left`, `top`, `pageSize`).
   */
  unbounded?: boolean
}

/**
 * One row of the stack: a page in the single-column modes, a spread of one or two pages in the
 * side-by-side modes. Its edges enclose its pages.
 */
export interface PageRow extends StackFrame {
  /** Position of the row in the whole layout, from 0 (also in a paged window). */
  index: number
  /** Position of its first page in `PageStack.slots`. */
  first: number
  slots: readonly PageSlot[]
}

/** How the pages are arranged (decision 21). */
export interface PageArrangement {
  mode: PdfPageMode
  /** Side-by-side modes: the first page alone. */
  coverPage: boolean
}

export const CONTINUOUS_PAGES: PageArrangement = Object.freeze({
  mode: 'continuous',
  coverPage: false,
})

export interface PageStack {
  viewRotation: PdfViewRotation
  arrangement: PageArrangement
  /**
   * The pages laid out, in page order. In a paged window (`windowed`) only the pages of the shown
   * row, at their places in the whole layout.
   */
  slots: readonly PageSlot[]
  byId: ReadonlyMap<string, PageSlot>
  /** The rows top to bottom (in a window, the shown row only). */
  rows: readonly PageRow[]
  /** Position in `rows` of each page's row. */
  rowOf: ReadonlyMap<string, number>
  /** Everything the pages and folds cover, stack mm; an empty box at the origin without either. */
  bounds: PdfBox
  /** A paged mode's window on one row (`windowStack`). */
  windowed: boolean
  /** The folds' gaps top to bottom (none in a paged window). */
  folds: readonly StackFold[]
  /**
   * The ghost rows top to bottom (`PageGhostPlace`, IS12); in a paged window only the ghost shown,
   * if the window is on one. Absent: none.
   */
  ghosts?: readonly StackGhost[]
}

/** Single Page and Side by Side show one row at a time. */
export function isPagedMode(mode: PdfPageMode): boolean {
  return mode === 'single' || mode === 'side-by-side'
}

/** Side by Side and Continuous Side by Side pair the pages. */
export function isTwoUpMode(mode: PdfPageMode): boolean {
  return mode === 'side-by-side' || mode === 'continuous-side-by-side'
}

/** CSS pixels per stack millimetre at `zoom` (1 = actual size). */
export function cssPxPerMm(zoom: number): number {
  return zoom * CSS_PX_PER_PAPER_MM
}

/**
 * The page indices of each row: one page each, or spreads of two (the first alone as a cover).
 * `breaks` (page indices, a fold before each) end a spread: the pairing starts again at a break.
 */
export function rowGroups(
  count: number,
  arrangement: PageArrangement,
  breaks: readonly number[] = [],
): number[][] {
  const groups: number[][] = []
  if (!isTwoUpMode(arrangement.mode)) {
    for (let i = 0; i < count; i++) groups.push([i])
    return groups
  }
  const ends = [...new Set(breaks.filter((at) => at > 0 && at < count)), count].sort(
    (a, b) => a - b,
  )
  let i = 0
  if (arrangement.coverPage && count > 0) groups.push([i++])
  for (const end of ends)
    while (i < end) {
      const pair = i + 1 < end
      groups.push(pair ? [i, i + 1] : [i])
      i += pair ? 2 : 1
    }
  return groups
}

/**
 * Lays out `pages` with the view rotation: rows top to bottom with `gapMm` between them. In the
 * side-by-side modes the two pages of a spread meet at a spine on X = 0 with `gapMm` between them,
 * as a book: a cover page lies right of the spine, a last page without a partner left of it; the
 * pages of a row are centred on the row's height. In the single-column modes each page is
 * centred on X = 0. Each of `folds` takes a gap of `foldGapMm` in place of `gapMm` (several at one
 * place, one each); a fold before the first page puts its gap above the first row, so the stack's
 * top stays on Y = 0. Each of `ghosts` (IS12) is a row of its own after the folds at its place, with
 * `gapMm` above and below it as a page row has, centred on X = 0.
 */
export function stackPages(
  pages: readonly StackPage[],
  viewRotation: PdfViewRotation,
  arrangement: PageArrangement = CONTINUOUS_PAGES,
  gapMm: number = PDF_VIEW.pageGapMm,
  folds: readonly PageFoldPlace[] = NO_FOLDS,
  foldGapMm: number = PDF_VIEW.foldGapMm,
  ghosts: readonly PageGhostPlace[] = NO_GHOSTS,
): PageStack {
  const slots: PageSlot[] = []
  const byId = new Map<string, PageSlot>()
  const rows: PageRow[] = []
  const rowOf = new Map<string, number>()
  const twoUp = isTwoUpMode(arrangement.mode)
  const cover = twoUp && arrangement.coverPage
  // The folds by place, in the given order at one place.
  const foldsAt = new Map<number, PageFoldPlace[]>()
  for (const fold of folds) {
    const at = Math.min(pages.length, Math.max(0, Math.round(fold.beforePage)))
    const here = foldsAt.get(at)
    if (here) here.push(fold)
    else foldsAt.set(at, [fold])
  }
  // Gaps of folds, laid out as they come; their widths follow from the rows beside them.
  const bands: { fold: PageFoldPlace; at: number; afterRow: number; top: number }[] = []
  /** The folds before page `at` below `edge` (a row's bottom, or 0): the next row's top. */
  const foldGaps = (at: number, edge: number) => {
    const here = foldsAt.get(at)
    if (!here) return edge
    for (const fold of here) {
      bands.push({ fold, at, afterRow: rows.length - 1, top: edge })
      edge -= foldGapMm
    }
    return edge
  }
  // Ghost rows by place (IS12), in the given order at one place.
  const ghostsAt = new Map<number, PageGhostPlace[]>()
  if (ghosts.length > 0) {
    const indexOf = new Map(pages.map((page, index) => [page.id, index]))
    for (const ghost of ghosts) {
      const at =
        ghost.afterPageId === null ? 0 : (indexOf.get(ghost.afterPageId) ?? pages.length - 1) + 1
      const here = ghostsAt.get(at)
      if (here) here.push(ghost)
      else ghostsAt.set(at, [ghost])
    }
  }
  const laidGhosts: StackGhost[] = []
  let minX = 0
  let maxX = 0
  /** The ghosts before page `at` from `edge` down: the next row's top after them and their gaps. */
  const ghostRows = (at: number, edge: number) => {
    const here = ghostsAt.get(at)
    if (!here) return edge
    for (const ghost of here) {
      const rotation = normalizeRotation(ghost.rotation + viewRotation)
      const pageSize = { widthMm: ghost.widthMm, heightMm: ghost.heightMm }
      const shown = shownSizeMm(pageSize, rotation)
      const left = -shown.widthMm / 2
      laidGhosts.push({
        id: ghost.id,
        beforePage: at,
        afterRow: rows.length - 1,
        rotation,
        pageSize,
        widthMm: shown.widthMm,
        heightMm: shown.heightMm,
        left,
        right: left + shown.widthMm,
        top: edge,
        bottom: edge - shown.heightMm,
      })
      minX = Math.min(minX, left)
      maxX = Math.max(maxX, left + shown.widthMm)
      edge = edge - shown.heightMm - gapMm
    }
    return edge
  }
  const start = foldGaps(0, 0)
  let top = ghostRows(0, start)
  const breaks = [...foldsAt.keys(), ...ghostsAt.keys()]
  for (const group of rowGroups(pages.length, arrangement, breaks)) {
    if (rows.length > 0) {
      top = foldsAt.has(group[0]) ? foldGaps(group[0], top + gapMm) : top
      top = ghostRows(group[0], top)
    }
    const shown = group.map((index) => {
      const page = pages[index]
      const rotation = normalizeRotation(page.rotation + viewRotation)
      const pageSize = { widthMm: page.widthMm, heightMm: page.heightMm }
      return { index, page, rotation, pageSize, ...shownSizeMm(pageSize, rotation) }
    })
    const rowHeight = Math.max(...shown.map((entry) => entry.heightMm))
    const first = slots.length
    const rowSlots: PageSlot[] = shown.map((entry, k) => {
      let left: number
      if (!twoUp) left = -entry.widthMm / 2
      else if (shown.length === 2) left = k === 0 ? -gapMm / 2 - entry.widthMm : gapMm / 2
      else left = cover && entry.index === 0 ? gapMm / 2 : -gapMm / 2 - entry.widthMm
      const pageTop = top - (rowHeight - entry.heightMm) / 2
      const slot: PageSlot = {
        pageId: entry.page.id,
        index: entry.index,
        sourceIndex: entry.page.sourceIndex,
        rotation: entry.rotation,
        pageSize: entry.pageSize,
        widthMm: entry.widthMm,
        heightMm: entry.heightMm,
        left,
        right: left + entry.widthMm,
        top: pageTop,
        bottom: pageTop - entry.heightMm,
      }
      slots.push(slot)
      byId.set(slot.pageId, slot)
      rowOf.set(slot.pageId, rows.length)
      return slot
    })
    const row: PageRow = {
      index: rows.length,
      first,
      slots: rowSlots,
      left: Math.min(...rowSlots.map((slot) => slot.left)),
      right: Math.max(...rowSlots.map((slot) => slot.right)),
      top,
      bottom: top - rowHeight,
    }
    rows.push(row)
    minX = Math.min(minX, row.left)
    maxX = Math.max(maxX, row.right)
    top = row.bottom - gapMm
  }
  const last = rows.at(-1)
  // Without pages every fold and ghost is before the first page, so already laid out.
  let bottom = last ? foldGaps(pages.length, last.bottom) : start
  if (last) ghostRows(pages.length, bottom - gapMm)
  const lastGhost = laidGhosts.at(-1)
  if (lastGhost) bottom = Math.min(bottom, lastGhost.bottom)
  const stackFolds = bands.map(({ fold, at, afterRow, top }): StackFold => {
    const beside = [rows[afterRow], rows[afterRow + 1]].filter((row) => row !== undefined)
    return {
      id: fold.id,
      beforePage: at,
      afterRow,
      left: beside.length > 0 ? Math.min(...beside.map((row) => row.left)) : 0,
      right: beside.length > 0 ? Math.max(...beside.map((row) => row.right)) : 0,
      top,
      bottom: top - foldGapMm,
    }
  })
  return {
    viewRotation,
    arrangement,
    slots,
    byId,
    rows,
    rowOf,
    bounds: { minX, maxX, minY: bottom, maxY: 0 },
    windowed: false,
    folds: stackFolds,
    ...(laidGhosts.length > 0 ? { ghosts: laidGhosts } : {}),
  }
}

/** The row holding `pageId` (the first row for an unknown or null page), or undefined without pages. */
export function rowOfPage(stack: PageStack, pageId: string | null): PageRow | undefined {
  const position = pageId === null ? undefined : stack.rowOf.get(pageId)
  return stack.rows[position ?? 0]
}

/**
 * A plan stitched around a page: its outline's box in that page's mm. A paged window on the page
 * takes it as `bounds`, so the camera and fitting see the whole plan; its slots, hit tests and the
 * Navigator stay one page. The outline replaces the row, not adds to it: the part of a sheet
 * outside its cell is covered, and a frame holding it would differ from sheet to sheet of one plan,
 * so a change of active sheet would move the plan.
 */
export interface StackOutline {
  pageId: string
  boxMm: PdfBox
}

/** `frame` as `outline`, where the outline is of a page in `row`; else `frame`. */
function outlinedFrame<T extends StackFrame>(
  frame: T,
  row: PageRow,
  outline: StackOutline | null | undefined,
): T {
  const slot = outline ? row.slots.find((each) => each.pageId === outline.pageId) : undefined
  if (!outline || !slot) return frame
  const box = pageBoxToStack(slot, outline.boxMm)
  return {
    ...frame,
    left: box.minX,
    right: box.maxX,
    bottom: box.minY,
    top: box.maxY,
  }
}

/**
 * A paged mode's view of the layout: only the row of `pageId`, at its place in the whole layout,
 * so the camera, picking and the tools work in the same stack mm in every mode. With `outline`
 * only its `bounds` grow (`StackOutline`).
 */
export function windowStack(
  layout: PageStack,
  pageId: string | null,
  outline?: StackOutline | null,
): PageStack {
  // A follower's window on a ghost row (IS14): no page, the ghost's frame.
  const ghost = isGhostRowId(pageId) ? ghostOf(layout, pageId) : undefined
  if (ghost)
    return {
      ...layout,
      slots: [],
      byId: new Map(),
      rows: [],
      rowOf: new Map(),
      bounds: { minX: ghost.left, maxX: ghost.right, minY: ghost.bottom, maxY: ghost.top },
      windowed: true,
      folds: [],
      ghosts: [ghost],
    }
  const row = rowOfPage(layout, pageId)
  if (!row) return { ...layout, windowed: true, folds: [], ghosts: [] }
  const shown: PageRow = { ...row, first: 0 }
  const frame = outlinedFrame<StackFrame>(row, row, outline)
  return {
    ...layout,
    slots: row.slots,
    byId: new Map(row.slots.map((slot) => [slot.pageId, slot])),
    rows: [shown],
    rowOf: new Map(row.slots.map((slot) => [slot.pageId, 0])),
    bounds: { minX: frame.left, maxX: frame.right, minY: frame.bottom, maxY: frame.top },
    windowed: true,
    folds: [],
    ghosts: [],
  }
}

/** The ghost row `id` of `stack` (IS12), if laid out there. */
export function ghostOf(stack: PageStack, id: string | null): StackGhost | undefined {
  return id === null ? undefined : stack.ghosts?.find((ghost) => ghost.id === id)
}

/** What a tab shows of `layout`: the whole layout, or in a paged mode the row of `pageId`. */
export function shownStack(
  layout: PageStack,
  pageId: string | null,
  outline?: StackOutline | null,
): PageStack {
  return isPagedMode(layout.arrangement.mode) ? windowStack(layout, pageId, outline) : layout
}

/** The stack area the pane shows, stack mm. */
export function visibleRect(camera: PdfCamera, viewport: ViewportSize): PdfBox {
  const scale = cssPxPerMm(camera.zoom)
  const halfW = viewport.width / 2 / scale
  const halfH = viewport.height / 2 / scale
  return {
    minX: camera.pan.x - halfW,
    maxX: camera.pan.x + halfW,
    minY: camera.pan.y - halfH,
    maxY: camera.pan.y + halfH,
  }
}

/** A stack point (mm) as a pane pixel (origin top-left): `screenToStack`'s inverse. */
export function stackToScreen(
  camera: PdfCamera,
  viewport: ViewportSize,
  point: PdfPoint,
): { x: number; y: number } {
  const scale = cssPxPerMm(camera.zoom)
  return {
    x: viewport.width / 2 + (point.x - camera.pan.x) * scale,
    y: viewport.height / 2 - (point.y - camera.pan.y) * scale,
  }
}

/** A pane pixel (origin top-left) in stack mm. */
export function screenToStack(
  camera: PdfCamera,
  viewport: ViewportSize,
  pixel: { x: number; y: number },
): PdfPoint {
  const scale = cssPxPerMm(camera.zoom)
  return {
    x: camera.pan.x + (pixel.x - viewport.width / 2) / scale,
    y: camera.pan.y - (pixel.y - viewport.height / 2) / scale,
  }
}

/**
 * The position in `rows` of the row at stack height `y`: the row that spans it, in a gap the
 * nearer of the two, above the stack the first and below it the last; -1 without rows.
 */
export function rowIndexAt(stack: PageStack, y: number): number {
  const { rows } = stack
  if (rows.length === 0) return -1
  // Tops fall with the index: find the last row whose top is at or above `y`.
  let low = 0
  let high = rows.length - 1
  if (y >= rows[0].top) return 0
  while (low < high) {
    const mid = Math.ceil((low + high) / 2)
    if (rows[mid].top >= y) low = mid
    else high = mid - 1
  }
  const row = rows[low]
  const next = rows[low + 1]
  if (y >= row.bottom || !next) return low
  // In the gap below `row`.
  return row.bottom - y <= y - next.top ? low : low + 1
}

/** The position in `row.slots` of the page across from `x`: the one that spans it, else the nearer. */
function slotInRowAt(row: PageRow, x: number): number {
  let best = 0
  let bestDistance = Number.POSITIVE_INFINITY
  row.slots.forEach((slot, k) => {
    const distance = x < slot.left ? slot.left - x : x > slot.right ? x - slot.right : 0
    if (distance < bestDistance) {
      best = k
      bestDistance = distance
    }
  })
  return best
}

/**
 * The position in `slots` of the page at the stack point: the row at its height (`rowIndexAt`),
 * then in a spread the page that spans its X or the nearer one; -1 without pages.
 */
export function pageIndexAt(stack: PageStack, point: PdfPoint): number {
  const row = stack.rows[rowIndexAt(stack, point.y)]
  if (!row) return -1
  return row.first + slotInRowAt(row, point.x)
}

/**
 * The current page: the page that fills most of the pane (its visible area), as PDF readers report
 * it. With `previous` (the page reported before) that page stays current while as much of it
 * shows as of the best (`PREVIOUS_PAGE_KEEP` of the best's shown share of its own area), so a
 * spread shown whole keeps the page gone to, and so does the last page reached with End when the
 * page before shows whole too. Without
 * a viewport, or with no page in view, the page at the pane's centre; null without pages. With
 * `ghosts` (a synced tab, IS12) a ghost row competes as a page does and its id may be the answer.
 */
export function currentPageId(
  stack: PageStack,
  camera: PdfCamera,
  viewport?: ViewportSize,
  previous: string | null = null,
  options: { ghosts?: boolean } = {},
): string | null {
  if (options.ghosts && stack.ghosts?.length)
    return currentRowId(stack, stack.ghosts, camera, viewport, previous)
  const centre = stack.slots[pageIndexAt(stack, camera.pan)]
  if (!centre) return null
  if (!viewport || viewport.width <= 0 || viewport.height <= 0) return centre.pageId
  const rect = visibleRect(camera, viewport)
  const area = (slot: PageSlot) =>
    Math.max(0, Math.min(rect.maxX, slot.right) - Math.max(rect.minX, slot.left)) *
    Math.max(0, Math.min(rect.maxY, slot.top) - Math.max(rect.minY, slot.bottom))
  let best: PageSlot | null = null
  let bestArea = 0
  for (const index of pagesInRect(stack, rect)) {
    const slot = stack.slots[index]
    const shown = area(slot)
    if (shown > bestArea * (1 + 1e-9)) {
      best = slot
      bestArea = shown
    }
  }
  if (!best) return centre.pageId
  const kept = previous !== null ? stack.byId.get(previous) : undefined
  const share = (slot: PageSlot) => area(slot) / Math.max(1e-9, slot.widthMm * slot.heightMm)
  if (kept && kept !== best && share(kept) >= share(best) * PREVIOUS_PAGE_KEEP) return kept.pageId
  return best.pageId
}

/** Share of the best page's shown share at which the page reported before stays current. */
const PREVIOUS_PAGE_KEEP = 0.98

/** `currentPageId` over the pages and the ghost rows (IS12): the same rules, ids of either. */
function currentRowId(
  stack: PageStack,
  ghosts: readonly StackGhost[],
  camera: PdfCamera,
  viewport: ViewportSize | undefined,
  previous: string | null,
): string | null {
  type Frame = StackFrame & { id: string; widthMm: number; heightMm: number }
  const frames: Frame[] = [
    ...stack.slots.map((slot) => ({ ...slot, id: slot.pageId })),
    ...ghosts.map((ghost) => ({ ...ghost })),
  ]
  if (frames.length === 0) return null
  const { x, y } = camera.pan
  const away = (frame: Frame) => {
    const dy = y > frame.top ? y - frame.top : y < frame.bottom ? frame.bottom - y : 0
    const dx = x < frame.left ? frame.left - x : x > frame.right ? x - frame.right : 0
    return dy * 1e6 + dx
  }
  let centre = frames[0]
  for (const frame of frames) if (away(frame) < away(centre)) centre = frame
  if (!viewport || viewport.width <= 0 || viewport.height <= 0) return centre.id
  const rect = visibleRect(camera, viewport)
  const area = (frame: Frame) =>
    Math.max(0, Math.min(rect.maxX, frame.right) - Math.max(rect.minX, frame.left)) *
    Math.max(0, Math.min(rect.maxY, frame.top) - Math.max(rect.minY, frame.bottom))
  let best: Frame | null = null
  let bestArea = 0
  for (const frame of frames) {
    const shown = area(frame)
    if (shown > bestArea * (1 + 1e-9)) {
      best = frame
      bestArea = shown
    }
  }
  if (!best) return centre.id
  const kept = previous !== null ? frames.find((frame) => frame.id === previous) : undefined
  const share = (frame: Frame) => area(frame) / Math.max(1e-9, frame.widthMm * frame.heightMm)
  if (kept && kept !== best && share(kept) >= share(best) * PREVIOUS_PAGE_KEEP) return kept.id
  return best.id
}

/**
 * Positions in `slots` of the pages of every row that overlaps `rect`, plus `around` more rows
 * before and after (rendered ahead so scrolling finds them ready), in page order.
 */
export function pagesInRect(stack: PageStack, rect: PdfBox, around = 0): number[] {
  const { rows } = stack
  if (rows.length === 0) return []
  let first = rowIndexAt(stack, rect.maxY)
  let last = rowIndexAt(stack, rect.minY)
  // A rect inside one gap overlaps no row: keep the nearer neighbour so something is drawn.
  if (rows[first].bottom > rect.maxY && first < last) first += 1
  if (rows[last].top < rect.minY && last > first) last -= 1
  first = Math.max(0, first - around)
  last = Math.min(rows.length - 1, last + around)
  const out: number[] = []
  for (let r = first; r <= last; r++)
    for (let k = 0; k < rows[r].slots.length; k++) out.push(rows[r].first + k)
  return out
}

/** What the page mm conversions read of a page slot, or of a ghost row (IS12). */
export type PageFrameOf = Pick<PageSlot, 'left' | 'top' | 'rotation' | 'pageSize'>

/** A point in page mm (lower-left origin of the unrotated page, Y up) in stack mm. */
export function pageToStack(slot: PageFrameOf, pointMm: PdfPoint): PdfPoint {
  const shown = pageMmToShownMm(slot.pageSize, slot.rotation, pointMm)
  return { x: slot.left + shown.x, y: slot.top - shown.y }
}

/** A point in stack mm on the page `slot` in page mm (outside the page it extrapolates). */
export function stackToPageMm(slot: PageFrameOf, point: PdfPoint): PdfPoint {
  return shownMmToPageMm(slot.pageSize, slot.rotation, {
    x: point.x - slot.left,
    y: slot.top - point.y,
  })
}

/**
 * Quads in page mm (four corners each, in order around the quad: a text selection's) as triangles
 * in stack mm: two per quad, six vertices of `x, y, 0`. Corners are turned with the page, so the
 * quads of rotated text and of a turned view stay what they are.
 */
export function pageQuadsToStackTriangles(
  slot: PageSlot,
  quads: readonly (readonly PdfPoint[])[],
): Float32Array {
  const out = new Float32Array(quads.length * 18)
  quads.forEach((quad, q) => {
    const corners = quad.slice(0, 4).map((corner) => pageToStack(slot, corner))
    if (corners.length < 4) return
    ;[0, 1, 2, 0, 2, 3].forEach((corner, i) => {
      out[q * 18 + i * 3] = corners[corner].x
      out[q * 18 + i * 3 + 1] = corners[corner].y
    })
  })
  return out
}

/** A box in page mm (a search hit) as a box in stack mm. */
export function pageBoxToStack(slot: PageSlot, box: PdfBox): PdfBox {
  const a = pageToStack(slot, { x: box.minX, y: box.minY })
  const b = pageToStack(slot, { x: box.maxX, y: box.maxY })
  return {
    minX: Math.min(a.x, b.x),
    minY: Math.min(a.y, b.y),
    maxX: Math.max(a.x, b.x),
    maxY: Math.max(a.y, b.y),
  }
}

/** `zoom` within the page view's limits. */
export function clampPdfZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return 1
  return Math.min(PDF_VIEW.maxZoom, Math.max(PDF_VIEW.minZoom, zoom))
}

/** `pan` kept over the stack, so scrolling stops at the first and last page. */
export function clampPan(stack: PageStack, pan: PdfPoint): PdfPoint {
  const { bounds } = stack
  return {
    x: Math.min(bounds.maxX, Math.max(bounds.minX, pan.x)),
    y: Math.min(bounds.maxY, Math.max(bounds.minY, pan.y)),
  }
}

/** The camera after a zoom to `zoom` that keeps the stack point `anchor` where it is on screen. */
export function zoomAbout(camera: PdfCamera, zoom: number, anchor: PdfPoint): PdfCamera {
  const keep = camera.zoom / zoom
  return {
    zoom,
    pan: {
      x: anchor.x - (anchor.x - camera.pan.x) * keep,
      y: anchor.y - (anchor.y - camera.pan.y) * keep,
    },
  }
}

/**
 * One frame of an eased zoom from `current` toward `target` after `dtMs` (exponential, in log zoom,
 * time constant `easeMs`); the target itself once within 0.1 %.
 */
export function easedZoom(current: number, target: number, dtMs: number, easeMs: number): number {
  if (!(easeMs > 0) || !(current > 0)) return target
  const next = current * (target / current) ** (1 - Math.exp(-Math.max(0, dtMs) / easeMs))
  return Math.abs(Math.log(target / next)) < 0.001 ? target : next
}

/** `camera` moved to centre what it shows in the pane beside `insetLeftPx` covered at its left. */
const besideInset = (camera: PdfCamera, insetLeftPx: number): PdfCamera => ({
  zoom: camera.zoom,
  pan: { x: camera.pan.x - insetLeftPx / 2 / cssPxPerMm(camera.zoom), y: camera.pan.y },
})

/**
 * Fit page: the whole frame (a page, or a spread) in the pane with the fit margin, centred beside
 * `insetLeftPx` covered at the pane's left.
 */
export function fitPageCamera(
  frame: StackFrame,
  viewport: ViewportSize,
  marginPx: number,
  insetLeftPx = 0,
): PdfCamera {
  const width = Math.max(1, viewport.width - insetLeftPx - 2 * marginPx)
  const height = Math.max(1, viewport.height - 2 * marginPx)
  const zoom = clampPdfZoom(
    Math.min(
      width / cssPxPerMm(frame.right - frame.left),
      height / cssPxPerMm(frame.top - frame.bottom),
    ),
  )
  const pan = { x: (frame.left + frame.right) / 2, y: (frame.top + frame.bottom) / 2 }
  return besideInset({ zoom, pan }, insetLeftPx)
}

/**
 * The camera that fits a box of page `slot` (page mm, any page rotation) to the pane inside the fit
 * margin, centred (a region link's `/FitR`).
 */
export function fitPageBoxCamera(
  slot: PageSlot,
  boxMm: { minX: number; minY: number; maxX: number; maxY: number },
  viewport: ViewportSize,
  marginPx: number,
  /** The pane's left covered by a panel: the box fits and centres in what stays free. */
  insetLeftPx = 0,
): PdfCamera {
  const corners = [
    pageToStack(slot, { x: boxMm.minX, y: boxMm.minY }),
    pageToStack(slot, { x: boxMm.maxX, y: boxMm.minY }),
    pageToStack(slot, { x: boxMm.maxX, y: boxMm.maxY }),
    pageToStack(slot, { x: boxMm.minX, y: boxMm.maxY }),
  ]
  const xs = corners.map((p) => p.x)
  const ys = corners.map((p) => p.y)
  return fitPageCamera(
    {
      left: Math.min(...xs),
      right: Math.max(...xs),
      bottom: Math.min(...ys),
      top: Math.max(...ys),
    },
    viewport,
    marginPx,
    insetLeftPx,
  )
}

/**
 * `camera` (fitted at `pxPerMm`, centred beside a panel `insetPx` wide) zoomed out to `maxPxPerMm`
 * about the same centre (`fitBox`'s cap).
 */
export function cappedBoxCamera(
  camera: PdfCamera,
  pxPerMm: number,
  maxPxPerMm: number,
  insetPx: number,
): PdfCamera {
  const zoom = (camera.zoom * maxPxPerMm) / pxPerMm
  // `fitPageBoxCamera` shifts the pan by half the inset at its zoom; the same shift at the new one.
  const shift = insetPx / 2 / pxPerMm - insetPx / 2 / maxPxPerMm
  return { ...camera, zoom, pan: { x: camera.pan.x + shift, y: camera.pan.y } }
}

/**
 * Shows the camera `to` works out from the present one (null: it stays) and returns the way back,
 * which does nothing once the view has moved since.
 */
export function showCameraForNow(
  live: () => PdfCamera,
  show: (camera: PdfCamera) => void,
  to: (now: PdfCamera) => PdfCamera | null,
): (() => void) | null {
  const before = live()
  const camera = to(before)
  if (!camera) return null
  show(camera)
  const shown = live()
  return () => {
    const { zoom, pan } = live()
    if (zoom === shown.zoom && pan.x === shown.pan.x && pan.y === shown.pan.y) show(before)
  }
}

/** Where a text typed with a finger starts on screen, CSS px from the pane's left and top. */
const TYPING_AT_PX = { x: 16, y: 72 }

/**
 * The camera for typing a text at stack point `at`, `widthMm` wide, over an on-screen keyboard:
 * at least `minPxPerMm`, the text near the pane's top, centred across when it fits. Null when it
 * is that large already and starts in the pane's upper third.
 */
export function typingCamera(
  camera: PdfCamera,
  viewport: ViewportSize,
  at: PdfPoint,
  widthMm: number | undefined,
  minPxPerMm: number,
): PdfCamera | null {
  const now = cssPxPerMm(camera.zoom)
  const x = viewport.width / 2 + (at.x - camera.pan.x) * now
  const y = viewport.height / 2 - (at.y - camera.pan.y) * now
  const inView = x >= 0 && x < viewport.width / 2 && y >= 0 && y < viewport.height / 3
  if (now >= minPxPerMm && inView) return null
  const zoom = clampPdfZoom(Math.max(camera.zoom, minPxPerMm / cssPxPerMm(1)))
  const scale = cssPxPerMm(zoom)
  const left = Math.max(TYPING_AT_PX.x, (viewport.width - (widthMm ?? 0) * scale) / 2)
  return {
    zoom,
    pan: {
      x: at.x + (viewport.width / 2 - (widthMm ? left : TYPING_AT_PX.x)) / scale,
      y: at.y - (viewport.height / 2 - TYPING_AT_PX.y) / scale,
    },
  }
}

/**
 * Pan that shows `frame` from its top at `zoom`: centred when it fits the pane's height, otherwise
 * its top edge the fit margin below the pane's top.
 */
function topOfFrameY(frame: StackFrame, zoom: number, viewport: ViewportSize, marginPx: number) {
  const scale = cssPxPerMm(zoom)
  if ((frame.top - frame.bottom) * scale + 2 * marginPx <= viewport.height)
    return (frame.top + frame.bottom) / 2
  return frame.top - (viewport.height / 2 - marginPx) / scale
}

/** As `topOfFrameY`, from the bottom: its bottom edge the fit margin above the pane's bottom. */
function bottomOfFrameY(frame: StackFrame, zoom: number, viewport: ViewportSize, marginPx: number) {
  const scale = cssPxPerMm(zoom)
  if ((frame.top - frame.bottom) * scale + 2 * marginPx <= viewport.height)
    return (frame.top + frame.bottom) / 2
  return frame.bottom + (viewport.height / 2 - marginPx) / scale
}

/** Fit width: the frame's width fills the pane with the fit margin; the frame shown from its top. */
export function fitWidthCamera(
  frame: StackFrame,
  viewport: ViewportSize,
  marginPx: number,
  insetLeftPx = 0,
): PdfCamera {
  const width = Math.max(1, viewport.width - insetLeftPx - 2 * marginPx)
  const zoom = clampPdfZoom(width / cssPxPerMm(frame.right - frame.left))
  const pan = {
    x: (frame.left + frame.right) / 2,
    y: topOfFrameY(frame, zoom, viewport, marginPx),
  }
  return besideInset({ zoom, pan }, insetLeftPx)
}

/**
 * Where Go to page puts its point: a search hit at the pane's centre, a bookmark's destination at
 * the pane's upper left (inside the fit margin), as PDF readers show an XYZ destination.
 */
export type PdfGoToPlacement = 'centre' | 'top-left'

/** The X Go to page keeps: the frame's centre when it fits across the pane, else `x` on the frame. */
function keptFrameX(
  frame: StackFrame,
  x: number,
  scale: number,
  viewport: ViewportSize,
  margin: number,
) {
  const fitsAcross = (frame.right - frame.left) * scale + 2 * margin <= viewport.width
  return {
    fitsAcross,
    x: fitsAcross ? (frame.left + frame.right) / 2 : Math.min(frame.right, Math.max(frame.left, x)),
  }
}

/**
 * The camera of Go to page at the same zoom. With `pointMm` (a bookmark's or search hit's point)
 * that point comes to the pane's centre, or its upper left (`placement`). Without, the page's
 * `frame` (the page, or its spread in the side-by-side modes) is shown from its top, or with
 * `from: 'bottom'` from its bottom (scrolling back into the previous page in a paged mode).
 * Horizontally a frame narrower than the pane is centred; on a wider one the horizontal position
 * is kept where it still lies over the frame.
 */
export function goToPageCamera(
  slot: PageSlot,
  camera: PdfCamera,
  viewport: ViewportSize,
  marginPx: number,
  pointMm?: PdfPoint,
  placement: PdfGoToPlacement = 'centre',
  frame: StackFrame = slot,
  from: 'top' | 'bottom' = 'top',
): PdfCamera {
  const scale = cssPxPerMm(camera.zoom)
  const kept = keptFrameX(frame, camera.pan.x, scale, viewport, marginPx)
  if (pointMm) {
    const point = pageToStack(slot, pointMm)
    if (placement === 'centre') return { zoom: camera.zoom, pan: point }
    const pageX = keptFrameX(slot, camera.pan.x, scale, viewport, marginPx)
    return {
      zoom: camera.zoom,
      pan: {
        x: pageX.fitsAcross ? pageX.x : point.x + (viewport.width / 2 - marginPx) / scale,
        y: point.y - (viewport.height / 2 - marginPx) / scale,
      },
    }
  }
  const y =
    from === 'top'
      ? topOfFrameY(frame, camera.zoom, viewport, marginPx)
      : bottomOfFrameY(frame, camera.zoom, viewport, marginPx)
  return { zoom: camera.zoom, pan: { x: kept.x, y } }
}

/**
 * The frame the camera is kept over: in a paged mode the row of `pageId` (with its stitched
 * `outline`, `StackOutline`), else every page.
 */
export function cameraFrame(
  layout: PageStack,
  pageId: string | null,
  outline?: StackOutline | null,
): StackFrame {
  if (isPagedMode(layout.arrangement.mode)) {
    const ghost = isGhostRowId(pageId) ? ghostOf(layout, pageId) : undefined
    if (ghost) return ghost
    const row = rowOfPage(layout, pageId)
    if (row) return outlinedFrame<StackFrame>(row, row, outline)
  }
  const { bounds } = layout
  return { left: bounds.minX, right: bounds.maxX, top: bounds.maxY, bottom: bounds.minY }
}

/**
 * One axis of `constrainCamera`: centred when the frame fits, else its edges kept at the margin
 * (`maxMarginPx` beyond `max`).
 */
function constrainAxis(
  min: number,
  max: number,
  pan: number,
  halfPx: number,
  scale: number,
  marginPx: number,
  maxMarginPx = marginPx,
) {
  if ((max - min) * scale + 2 * marginPx <= 2 * halfPx) return (min + max) / 2
  const low = min + (halfPx - marginPx) / scale
  const high = max - (halfPx - maxMarginPx) / scale
  return Math.min(high, Math.max(low, pan))
}

/**
 * `camera` kept over `frame` (Bluebeam): on each axis a frame that fits the pane with the fit
 * margin is centred; a larger one cannot leave more than the margin of empty pane beyond its edges,
 * so no scroll, drag or zoom pushes the pages off the pane or scrolls into the space beyond them.
 * Above the frame's top the empty pane may reach `topMarginPx` (room for the action bar).
 */
export function constrainCamera(
  frame: StackFrame,
  camera: PdfCamera,
  viewport: ViewportSize,
  marginPx: number,
  topMarginPx = marginPx,
): PdfCamera {
  if (viewport.width <= 0 || viewport.height <= 0) return camera
  const scale = cssPxPerMm(camera.zoom)
  return {
    zoom: camera.zoom,
    pan: {
      x: constrainAxis(frame.left, frame.right, camera.pan.x, viewport.width / 2, scale, marginPx),
      y: constrainAxis(
        frame.bottom,
        frame.top,
        camera.pan.y,
        viewport.height / 2,
        scale,
        marginPx,
        topMarginPx,
      ),
    },
  }
}

/**
 * A vertical wheel scroll of `dyPx` (CSS px, down positive) in a paged mode: the new pan Y on
 * `frame` (the shown page or spread, `constrainCamera`) and the part of the scroll past its edge
 * (`overflowPx`, positive past the bottom). A frame that fits the pane's height does not scroll,
 * so every scroll is past an edge.
 */
export function pagedScroll(
  frame: StackFrame,
  camera: PdfCamera,
  viewport: ViewportSize,
  marginPx: number,
  dyPx: number,
  topMarginPx = marginPx,
): { y: number; overflowPx: number } {
  const scale = cssPxPerMm(camera.zoom)
  const start = constrainCamera(frame, camera, viewport, marginPx, topMarginPx).pan.y
  const target = start - dyPx / scale
  const y = constrainAxis(
    frame.bottom,
    frame.top,
    target,
    viewport.height / 2,
    scale,
    marginPx,
    topMarginPx,
  )
  return { y, overflowPx: (y - target) * scale }
}

/**
 * The camera on `next` (the stack laid out again: another view rotation or page mode) that keeps
 * the page point at the pane's centre in `previous` at the centre. With `pageId` the point is
 * taken relative to that page (the current page) and kept over it: vertically on the page,
 * horizontally on its row, so the current page stays current.
 */
export function relaidCamera(
  previous: PageStack,
  next: PageStack,
  camera: PdfCamera,
  pageId: string | null = null,
  /** The camera may lie past the page (a stitched plan): the point is not pulled onto it. */
  free = false,
): PdfCamera {
  const from =
    (pageId !== null ? previous.byId.get(pageId) : undefined) ??
    previous.slots[pageIndexAt(previous, camera.pan)]
  const to = from && next.byId.get(from.pageId)
  if (!from || !to) return camera
  const pan = pageToStack(to, stackToPageMm(from, camera.pan))
  if (free) return { zoom: camera.zoom, pan }
  const row = next.rows[next.rowOf.get(to.pageId) ?? -1] ?? to
  return {
    zoom: camera.zoom,
    pan: {
      x: Math.min(row.right, Math.max(row.left, pan.x)),
      y: Math.min(to.top, Math.max(to.bottom, pan.y)),
    },
  }
}

/** How a page's mm map to another's in a stitched plan (a similarity, `viewToView`). */
export interface PageHandover {
  map(point: PdfPoint): PdfPoint
  /** Paper mm of the target per paper mm of the source. */
  scale: number
}

/** The direction of `point` to `point` + `along` on a slot, radians, whatever its place. */
function shownAngle(
  slot: Pick<PageFrameOf, 'rotation' | 'pageSize'>,
  from: PdfPoint,
  to: PdfPoint,
): number {
  const frame = { ...slot, left: 0, top: 0 }
  const a = pageToStack(frame, from)
  const b = pageToStack(frame, to)
  return Math.atan2(b.y - a.y, b.x - a.x)
}

/**
 * The view rotation at which page `to` (`pageRotation`: its own, not the view's) shows the plan the
 * way `from` shows it, and what is left of the turn, degrees in (-180, 180]. A right angle between
 * two sheets is taken up by the view (`offDeg` near 0); the camera never rolls, so any other angle
 * stays in `offDeg`, and the plan turns on screen by that much.
 */
export function handoverRotation(
  from: Pick<PageSlot, 'rotation' | 'pageSize'>,
  to: { rotation: PdfViewRotation; pageSize: PageSlot['pageSize'] },
  handover: Pick<PageHandover, 'map'>,
): { rotation: PdfViewRotation; offDeg: number } {
  const a = { x: 0, y: 0 }
  const b = { x: 100, y: 0 }
  const wanted = shownAngle(from, a, b)
  const [mappedA, mappedB] = [handover.map(a), handover.map(b)]
  let best = { rotation: 0 as PdfViewRotation, offDeg: Number.POSITIVE_INFINITY }
  for (const rotation of [0, 90, 180, 270] as const) {
    const shown = shownAngle(
      { rotation: normalizeRotation(to.rotation + rotation), pageSize: to.pageSize },
      mappedA,
      mappedB,
    )
    const turn = ((shown - wanted) * 180) / Math.PI
    const offDeg = ((((turn + 180) % 360) + 360) % 360) - 180
    if (Math.abs(offDeg) < Math.abs(best.offDeg)) best = { rotation, offDeg }
  }
  return best
}

/**
 * The camera on `to` that shows what `camera` shows on `from`, one sheet of a stitched plan handed
 * over to another: `anchor` (default the pane's centre, stack mm of `from`) stays where it is on
 * screen, at the same size on screen. Nothing on screen moves, unless the sheets differ by an angle
 * the view cannot take up (`handoverRotation`), when the plan turns about `anchor`.
 */
export function handoverCamera(
  from: PageFrameOf,
  to: PageFrameOf,
  camera: PdfCamera,
  handover: PageHandover,
  anchor: PdfPoint = camera.pan,
): PdfCamera {
  const zoom = clampPdfZoom(camera.zoom / handover.scale)
  const at = pageToStack(to, handover.map(stackToPageMm(from, anchor)))
  const shrink = camera.zoom / zoom
  // The anchor's offset from the pane's centre, in the screen's axes, which do not change.
  return {
    zoom,
    pan: {
      x: at.x - (anchor.x - camera.pan.x) * shrink,
      y: at.y - (anchor.y - camera.pan.y) * shrink,
    },
  }
}

/**
 * The camera on `next` (the same pages in the same order, some of another size: real sizes read
 * in place of placeholders) that keeps the page `pageId` (else the page at the pane's centre) where
 * it was on screen: the camera moves with that page's top edge, and with its left edge while its
 * width stays. Unlike `relaidCamera` the centre is not pulled onto that page, so a current page
 * that is not under the centre does not jump. The same camera when nothing moved.
 */
export function resizedPagesCamera(
  previous: PageStack,
  next: PageStack,
  camera: PdfCamera,
  pageId: string | null = null,
): PdfCamera {
  const from =
    (pageId !== null ? previous.byId.get(pageId) : undefined) ??
    previous.slots[pageIndexAt(previous, camera.pan)]
  const to = from && next.byId.get(from.pageId)
  if (!from || !to) return camera
  const dx = to.widthMm === from.widthMm ? to.left - from.left : 0
  const dy = to.top - from.top
  if (dx === 0 && dy === 0) return camera
  return { zoom: camera.zoom, pan: { x: camera.pan.x + dx, y: camera.pan.y + dy } }
}

/**
 * The camera on `next` (the pages laid out again after a fold opened or closed: pages joined or
 * left the stack) that keeps what the user is reading where it is on screen. With `foldId` (the
 * fold line clicked, which keeps its id open or closed) that fold's line stays put, so an opened
 * run appears under the line and a collapsed one closes under it. Otherwise the page `pageId` (else
 * the page at the pane's centre) stays put: the camera moves with its top-left corner (in a
 * side-by-side mode it may change sides of the spine). The same camera when the anchor is not in
 * both stacks or did not move. Takes whole layouts (`stackPages`), not paged windows, which have no
 * folds.
 */
export function refoldedCamera(
  previous: PageStack,
  next: PageStack,
  camera: PdfCamera,
  anchor: { pageId?: string | null; foldId?: string | null } = {},
): PdfCamera {
  const shift = (from: StackFrame, to: StackFrame) => {
    const dx = to.left - from.left
    const dy = to.top - from.top
    if (dx === 0 && dy === 0) return camera
    return { zoom: camera.zoom, pan: { x: camera.pan.x + dx, y: camera.pan.y + dy } }
  }
  if (anchor.foldId != null) {
    const from = previous.folds.find((fold) => fold.id === anchor.foldId)
    const to = from && next.folds.find((fold) => fold.id === anchor.foldId)
    // The line keeps its height on screen; its width follows the rows beside it.
    if (from && to) return shift({ ...from, left: 0 }, { ...to, left: 0 })
  }
  const pageId = anchor.pageId ?? null
  const from =
    (pageId !== null ? previous.byId.get(pageId) : undefined) ??
    previous.slots[pageIndexAt(previous, camera.pan)]
  const to = from && next.byId.get(from.pageId)
  return from && to ? shift(from, to) : camera
}

/** Whether `a` and `b` place the same pages in the same order at the same places and sizes. */
export function sameSlotGeometry(a: PageStack, b: PageStack): boolean {
  return (
    a.slots.length === b.slots.length &&
    a.slots.every((slot, index) => {
      const other = b.slots[index]
      return (
        slot.pageId === other.pageId &&
        slot.left === other.left &&
        slot.top === other.top &&
        slot.widthMm === other.widthMm &&
        slot.heightMm === other.heightMm
      )
    })
  )
}

/**
 * The first page of the row `step` rows after the row of `pageId` (before for a negative step),
 * clamped to the document: a page in the single-column modes, a spread in the side-by-side ones.
 */
export function steppedPageId(
  stack: PageStack,
  pageId: string | null,
  step: number,
): string | null {
  const { rows } = stack
  if (rows.length === 0) return null
  const row = pageId === null ? 0 : (stack.rowOf.get(pageId) ?? 0)
  return rows[Math.min(rows.length - 1, Math.max(0, row + step))].slots[0].pageId
}
