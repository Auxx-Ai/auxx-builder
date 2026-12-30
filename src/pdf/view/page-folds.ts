/**
 * The folds of a scroll with hidden sheets. Pure: no React, and nothing of where the hidden sheets
 * come from (the store, `sheet-hidden.ts`, is the caller's).
 *
 * The input is the scroll's sheets in order as the filter would show them with the hidden ones
 * among them. A **fold** is a run of consecutive hidden sheets: closed, its pages leave the scroll
 * and a line "2 hidden · G-003, G-004" marks the place; opened for now (a click on the line, a
 * link to a hidden sheet, Show hidden sheets), its pages stay and the line above them reads
 * "2 hidden sheets · Collapse". Within one run the sheets opened for now and the others make
 * separate folds, so a link opening one sheet of a run shows only that sheet. A fold's id is its
 * first sheet's, the same open or closed (`refoldedCamera` keeps its line in place by it).
 */
import { PDF_VIEW } from '../../config/pdf-policy'
import type { PdfCamera } from '../workspace/contracts'
import {
  type PageFoldPlace,
  type PageStack,
  type StackFrame,
  stackToScreen,
  type ViewportSize,
} from './page-layout'

/** What the folds need of a sheet in the scroll. */
export interface FoldSheet {
  sheetId: string
  /** The sheet number; the label falls back to the title, then "Sheet". */
  number: string
  title?: string
  /** The sheet's pages in the scroll, in order (a spec section can have several). */
  pageIds: readonly string[]
}

/** A run of hidden sheets in the scroll, where `stackPages` puts its gap. */
export interface SheetFold extends PageFoldPlace {
  /** Opened for now: its pages are in the scroll, after the line. */
  open: boolean
  sheetIds: readonly string[]
  pageIds: readonly string[]
  /** The first page after the line (an opened fold's first page); null at the end. */
  beforePageId: string | null
  /** "2 hidden · G-003, G-004", "12 hidden · G-001, G-003 +10"; "2 hidden sheets · Collapse". */
  label: string
  /** Every sheet of the run, one per line. */
  tooltip: string
}

/** The scroll with its folds: the pages shown, and the folds placed among them. */
export interface FoldedScroll {
  pageIds: readonly string[]
  folds: readonly SheetFold[]
}

const sheetName = (sheet: FoldSheet) => sheet.number.trim() || sheet.title?.trim() || 'Sheet'

/** "G-003, G-004", or past `max` names one fewer and "+n": "G-001, G-003 +10". */
export function foldNumbers(
  sheets: readonly FoldSheet[],
  max: number = PDF_VIEW.foldNumbers,
): string {
  const names = sheets.map(sheetName)
  if (names.length <= max) return names.join(', ')
  const shown = Math.max(1, max - 1)
  return `${names.slice(0, shown).join(', ')} +${names.length - shown}`
}

/** A fold's line: "2 hidden · G-003, G-004" closed, "2 hidden sheets · Collapse" open. */
export function foldLabel(sheets: readonly FoldSheet[], open: boolean): string {
  const count = sheets.length
  if (open) return `${count} hidden ${count === 1 ? 'sheet' : 'sheets'} · Collapse`
  return `${count} hidden · ${foldNumbers(sheets)}`
}

/** The tooltip: every sheet of the fold, number and title, one per line. */
export function foldTooltip(sheets: readonly FoldSheet[]): string {
  return sheets
    .map((sheet) => {
      const title = sheet.title?.trim()
      const name = sheetName(sheet)
      return title && title !== name ? `${name} ${title}` : name
    })
    .join('\n')
}

/**
 * The scroll of `sheets` (in order, hidden ones among them) with `hidden` taken out where not
 * `opened`: the pages shown and the folds, each `beforePage` an index into those pages.
 */
export function foldedScroll(
  sheets: readonly FoldSheet[],
  hidden: ReadonlySet<string>,
  opened: ReadonlySet<string> = new Set(),
): FoldedScroll {
  const pageIds: string[] = []
  const folds: SheetFold[] = []
  /** Folds whose first page after them is not known yet. */
  let waiting: SheetFold[] = []
  let run: FoldSheet[] = []
  let runOpen = false
  const close = () => {
    if (run.length === 0) return
    const fold: SheetFold = {
      id: run[0].sheetId,
      beforePage: pageIds.length,
      open: runOpen,
      sheetIds: run.map((sheet) => sheet.sheetId),
      pageIds: run.flatMap((sheet) => sheet.pageIds),
      beforePageId: null,
      label: foldLabel(run, runOpen),
      tooltip: foldTooltip(run),
    }
    folds.push(fold)
    // An opened fold's line is before its own first page.
    if (runOpen && fold.pageIds.length > 0) {
      fold.beforePageId = fold.pageIds[0]
      for (const before of waiting) before.beforePageId = fold.pageIds[0]
      waiting = []
      pageIds.push(...fold.pageIds)
    } else waiting.push(fold)
    run = []
  }
  for (const sheet of sheets) {
    const isHidden = hidden.has(sheet.sheetId)
    const isOpen = isHidden && opened.has(sheet.sheetId)
    if (!isHidden || isOpen !== runOpen) close()
    if (isHidden) {
      runOpen = isOpen
      run.push(sheet)
      continue
    }
    if (sheet.pageIds.length > 0) {
      for (const fold of waiting) fold.beforePageId = sheet.pageIds[0]
      waiting = []
    }
    pageIds.push(...sheet.pageIds)
  }
  close()
  return { pageIds, folds }
}

/**
 * `folds` placed on `pageIds` (the scroll's pages as the tab has them, which may differ from
 * `foldedScroll`'s while the scroll reloads): each before its `beforePageId`, or at the end when
 * that page is null or not among them.
 */
export function placeFolds<F extends SheetFold>(
  folds: readonly F[],
  pageIds: readonly string[],
): F[] {
  const index = new Map(pageIds.map((pageId, at) => [pageId, at]))
  return folds.map((fold) => {
    const at = fold.beforePageId === null ? undefined : index.get(fold.beforePageId)
    const beforePage = at ?? pageIds.length
    return beforePage === fold.beforePage ? fold : { ...fold, beforePage }
  })
}

/**
 * The paged modes' note for the row shown (HS9: one row and no fold lines): the closed folds right
 * after the row of `pageId` in `layout` (the whole layout), else on the first row those before
 * it. Null when there are none. `text`: "2 hidden after this sheet · Show".
 */
export function pagedFoldNote(
  layout: PageStack,
  pageId: string | null,
  folds: readonly SheetFold[],
): { folds: readonly SheetFold[]; text: string } | null {
  if (layout.rows.length === 0) return null
  const row = pageId === null ? 0 : (layout.rowOf.get(pageId) ?? 0)
  const byId = new Map(folds.map((fold) => [fold.id, fold]))
  const near = (afterRow: number) =>
    layout.folds
      .filter((placed) => placed.afterRow === afterRow)
      .map((placed) => byId.get(placed.id))
      .filter((fold): fold is SheetFold => fold !== undefined && !fold.open)
  const after = near(row)
  const shown = after.length > 0 ? after : row === 0 ? near(-1) : []
  if (shown.length === 0) return null
  const count = shown.reduce((sum, fold) => sum + fold.sheetIds.length, 0)
  const sheets = layout.rows[row].slots.length > 1 ? 'these sheets' : 'this sheet'
  const where = after.length > 0 ? 'after' : 'before'
  return { folds: shown, text: `${count} hidden ${where} ${sheets} · Show` }
}

/** A fold line's box on screen, CSS px in the pane (origin top-left). */
export interface FoldLineBox {
  left: number
  top: number
  width: number
  height: number
}

/**
 * Where the line of `fold` (a fold of the shown stack) sits on screen: its gap through the camera
 * (`stackToScreen`), at least `minWidthPx` wide about the gap's middle; null when off the pane.
 */
export function foldLineBox(
  fold: StackFrame,
  camera: PdfCamera,
  viewport: ViewportSize,
  minWidthPx = 0,
): FoldLineBox | null {
  const a = stackToScreen(camera, viewport, { x: fold.left, y: fold.top })
  const b = stackToScreen(camera, viewport, { x: fold.right, y: fold.bottom })
  const middle = (a.x + b.x) / 2
  const width = Math.max(minWidthPx, b.x - a.x)
  const box = { left: middle - width / 2, top: a.y, width, height: b.y - a.y }
  if (
    box.left > viewport.width ||
    box.top > viewport.height ||
    box.left + box.width < 0 ||
    box.top + box.height < 0
  )
    return null
  return box
}
