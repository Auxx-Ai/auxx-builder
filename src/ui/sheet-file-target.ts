/**
 * Where a sheet file (`sf-<sha256>`, SH8) opens from the shell: never on a route of its own
 * (`/pdf/sf-…` is a stray tab that redirects), always in its project's Sheets tab at the register
 * sheet it is a revision of (`openProjectSheets`). The shell's side of `project-places.ts`'s
 * `sheetFilePlaceTarget`, over a register already read (the project's last read). Pure.
 */
import type { ProjectSheet } from '../persistence/project-register'
import { isSheetFileDocumentId } from '../persistence/sheet-file-ref'
import type { ProjectSheetsTarget } from '../shell/project-sheets-route'

/**
 * The Sheets tab of project `projectId` (register `sheets`) at the sheet `place` names: by
 * `sheetId` when given, else the sheet with a revision in `place.documentId` (at `place.pageId`
 * when given); `revisionPageId` when that revision is not the current one. Null when `place` is no
 * sheet file or the register names none of it.
 */
export function sheetFileTargetIn(
  projectId: string,
  sheets: readonly ProjectSheet[] | undefined,
  place: { documentId: string; pageId?: string | null; sheetId?: string },
): ProjectSheetsTarget | null {
  if (!isSheetFileDocumentId(place.documentId)) return null
  for (const sheet of sheets ?? []) {
    if (place.sheetId !== undefined && sheet.id !== place.sheetId) continue
    const at = sheet.revisions.findIndex(
      (revision) =>
        revision.documentId === place.documentId &&
        (!place.pageId || revision.pageId === place.pageId),
    )
    if (at < 0) {
      // A sheet named by id whose revision is not that page: its current revision.
      if (place.sheetId !== undefined) return { projectId, sheetId: sheet.id }
      continue
    }
    return {
      projectId,
      sheetId: sheet.id,
      ...(at < sheet.revisions.length - 1 ? { revisionPageId: sheet.revisions[at].pageId } : {}),
    }
  }
  return null
}
