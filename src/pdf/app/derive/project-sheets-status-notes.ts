/**
 * The status bar's notes on a project's sheets tab (out of `pdf-app.tsx`'s
 * `projectSheetsStatusNotes`: in the sheets bar they covered the toolbar's tools). Reading a sheet
 * the user hid: "Hidden by you", with Hide again while a request shows it for now: it leaves the
 * scroll (its fold closes) and the next shown sheet is read, as hiding the sheet being read does.
 * Paged modes have no fold lines: "2 hidden after this sheet" with Show.
 */
import { nextShownSheet } from '../../panel/sheets-section/model'
import { isPagedMode, type PageStack } from '../../view/page-layout'
import { pagedFoldNote, type SheetFold } from '../../view/page-folds'
import type { ProjectSheetTab } from '../project-sheet-tab'

export interface ProjectSheetsStatusNotesInput {
  /** The active tab's project sheets (`sheetStores.projectTab(activeId)`), else null. */
  tab: Pick<
    ProjectSheetTab,
    'hiddenSheets' | 'project' | 'store' | 'concealSheets' | 'revealSheets'
  > | null
  activeLayout: PageStack | null | undefined
  activeFolds: readonly SheetFold[]
  /** The tile window's `requestAnimationFrame`. */
  requestFrame: (run: () => void) => void
  goToPage: (pageId: string) => void
}

export function projectSheetsStatusNotesOf(
  pageId: string | null,
  input: ProjectSheetsStatusNotesInput,
) {
  const { tab, activeLayout, activeFolds, requestFrame, goToPage } = input
  if (!tab) return { hiddenSheet: null, foldNote: null }
  const hidden = tab.hiddenSheets()
  const sheets = tab.project()?.sheets ?? []
  const sheetOf = (id: string) =>
    sheets.find((sheet) => sheet.revisions.some((revision) => revision.pageId === id))
  const reading = pageId && hidden.hidden.size ? sheetOf(pageId) : undefined
  const hiddenSheet = reading && hidden.hidden.has(reading.id) ? reading : null
  const hideAgain = (sheetId: string) => {
    // The scroll's sheets in its order; the others still hidden (not shown for now) are skipped.
    const scroll = (tab.store()?.viewOf().pages ?? []).flatMap((page) => {
      const sheet = sheetOf(page.id)
      return sheet ? [{ sheetId: sheet.id, pageId: page.id }] : []
    })
    const left = new Set(
      [...hidden.hidden].filter((id) => id === sheetId || !hidden.revealed.has(id)),
    )
    const next = nextShownSheet(
      scroll.map((entry) => entry.sheetId),
      sheetId,
      left,
    )
    const nextPage = next ? scroll.find((entry) => entry.sheetId === next)?.pageId : undefined
    tab.concealSheets([sheetId])
    if (nextPage) requestFrame(() => goToPage(nextPage))
  }
  const foldNote =
    activeLayout && isPagedMode(activeLayout.arrangement.mode)
      ? pagedFoldNote(activeLayout, pageId, activeFolds)
      : null
  return {
    hiddenSheet: hiddenSheet
      ? {
          number: hiddenSheet.number,
          // Shown by Show hidden sheets rather than for now: nothing to hide again.
          onHideAgain:
            hidden.show === 'off' && hidden.revealed.has(hiddenSheet.id)
              ? () => hideAgain(hiddenSheet.id)
              : null,
        }
      : null,
    foldNote: foldNote
      ? {
          text: foldNote.text.replace(/ · Show$/, ''),
          onShow: () => tab.revealSheets(foldNote.folds.flatMap((fold) => fold.sheetIds)),
        }
      : null,
  }
}
