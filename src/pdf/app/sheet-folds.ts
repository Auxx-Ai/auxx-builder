/**
 * A project tab's fold lines: the folds of hidden sheets among the scroll's pages, from the sheets
 * the scroll's filter would show with the hidden ones among them (`scrollPages` without
 * `excludeSheetIds`, the same order) and the tab's hidden sheets (`ProjectSheetTabHidden`). Pure;
 * the tab caches it (`sheetFolds`) and every layout of the tab's pages (the page view, the page
 * rail, the Navigator, the app's active stack) gets the same folds, so their stacks agree.
 *
 * - Closed: a hidden sheet left out of the scroll (`excludeSheetIds`).
 * - Opened: a hidden sheet shown for now (`revealed`: an opened fold, a link), or every hidden sheet
 *   with Show hidden sheets (`shown`). Its pages are in the scroll after a "Collapse" line.
 * - No fold: a hidden sheet an issue's "changed" filter keeps in the scroll (HS4, faded in the
 *   Sheets section, not folded), and none at all while the scroll is only the hidden sheets
 *   (`only`, the "n hidden" chip's body).
 */
import type { ProjectRegister } from '../store/project-pages'
import { scrollPages } from '../store/project-pages'
import type { ProjectScrollFilter } from '../store/project-types'
import { type FoldSheet, foldedScroll, placeFolds, type SheetFold } from '../view/page-folds'

export const NO_SHEET_FOLDS: readonly SheetFold[] = Object.freeze([])

/** What the folds need of the tab's hidden sheets (`ProjectSheetTabHidden`). */
export interface SheetFoldsHidden {
  hidden: ReadonlySet<string>
  revealed: ReadonlySet<string>
  show: 'off' | 'shown' | 'only'
}

/**
 * The folds of the scroll `scroll` (the store's filter, `withHiddenSheets`'s) over `pageIds` (the
 * tab's view pages in order), placed on those pages (`placeFolds`).
 */
export function scrollSheetFolds(
  register: ProjectRegister,
  scroll: ProjectScrollFilter,
  hidden: SheetFoldsHidden,
  pageIds: readonly string[],
): readonly SheetFold[] {
  if (!hidden.hidden.size || hidden.show === 'only') return NO_SHEET_FOLDS
  const { excludeSheetIds, ...unhidden } = scroll
  const excluded = new Set(excludeSheetIds ?? [])
  const shown = hidden.show === 'shown'
  const folded = shown
    ? hidden.hidden
    : new Set([...hidden.hidden].filter((id) => excluded.has(id) || hidden.revealed.has(id)))
  if (!folded.size) return NO_SHEET_FOLDS
  const opened = shown ? hidden.hidden : hidden.revealed
  // A sheet's pages as the view has them (a spec section's every page), else its current page.
  const pagesOf = new Map<string, string[]>()
  for (const pageId of pageIds) {
    const sheetId = register.page(pageId)?.sheet.id
    if (!sheetId) continue
    const pages = pagesOf.get(sheetId)
    if (pages) pages.push(pageId)
    else pagesOf.set(sheetId, [pageId])
  }
  const seen = new Set<string>()
  const sheets: FoldSheet[] = []
  for (const page of scrollPages(register, unhidden)) {
    const { sheet } = page
    if (seen.has(sheet.id)) continue
    seen.add(sheet.id)
    sheets.push({
      sheetId: sheet.id,
      number: sheet.number,
      ...(sheet.title ? { title: sheet.title } : {}),
      pageIds: pagesOf.get(sheet.id) ?? [page.ref.pageId],
    })
  }
  const { folds } = foldedScroll(sheets, folded, opened)
  return folds.length ? placeFolds(folds, pageIds) : NO_SHEET_FOLDS
}

const sameList = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((each, at) => each === b[at])

/** Whether two fold lists lay out and read the same (the cache keeps the earlier object). */
export function sameSheetFolds(a: readonly SheetFold[], b: readonly SheetFold[]): boolean {
  return (
    a === b ||
    (a.length === b.length &&
      a.every((fold, at) => {
        const other = b[at]!
        return (
          fold.id === other.id &&
          fold.beforePage === other.beforePage &&
          fold.open === other.open &&
          fold.beforePageId === other.beforePageId &&
          fold.label === other.label &&
          fold.tooltip === other.tooltip &&
          sameList(fold.sheetIds, other.sheetIds) &&
          sameList(fold.pageIds, other.pageIds)
        )
      }))
  )
}
