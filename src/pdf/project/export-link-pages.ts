/**
 * Links to sheets in a project's exported PDF follow the current revision (project-sheets-limits
 * README): a page link naming an earlier revision of a sheet goes to the sheet's current page; when
 * that page is in the file being written it is linked there, else, in an export of one file per
 * sheet, `/GoToR` names the other sheet's exported file (written beside this one). Links to sheets
 * not exported are left out, as before. No PDF schema step: nothing saved changes, only what the
 * export writes.
 */
import { pageIdFollower } from '../../persistence/page-ref-resolve'
import type { ProjectSheet } from '../../persistence/project-register'
import type { LinkPageFollow } from '../export/options'

/**
 * The export's link follow over `sheets` (the register); `files`: the exported file name of each
 * sheet by id (one file per sheet), absent for one PDF.
 */
export function projectLinkPages(
  sheets: readonly ProjectSheet[] | undefined,
  files?: ReadonlyMap<string, string> | null,
): LinkPageFollow {
  const follow = pageIdFollower(sheets)
  return {
    follow: (pageId) => follow(pageId)?.pageId ?? pageId,
    ...(files
      ? {
          fileOf(pageId) {
            const sheetId = follow(pageId)?.sheetId
            const fileName = sheetId ? files.get(sheetId) : undefined
            // A sheet's file starts with its own page (a spec section's other pages after it).
            return fileName ? { fileName, pageIndex: 0 } : null
          },
        }
      : {}),
  }
}
