/**
 * The Drawing register's revisions that name a sheet file (`documentId` `sf-<sha256>`,
 * `sheet-file-ref.ts`), which no library entry is: their file name for the register and the
 * transmittal log, and Open revision through the project's sheets tab (`openProjectSheets`).
 * Revisions of member PDFs keep their library name and open in their PDF (`showPlace`).
 */
import type { ProjectDocument } from '../../persistence/project-document'
import { isSheetFileDocumentId } from '../../persistence/sheet-file-ref'
import type { ProjectSheetsTarget } from '../../shell/project-sheets-route'

/** A sheet file revision whose received volume is not known (or no longer in the library). */
export const SHEET_FILE_NAME = 'Sheet file'

/** Open revision on a sheet file where project sheets cannot be opened (the embed). */
export const SHEET_FILE_REVISION_UNAVAILABLE =
  'This revision is a sheet file of the project: it opens in the project’s sheets, which are not available here.'

/**
 * The file name of every sheet-file revision of the register, by its document id: the received
 * volume's library name (`revision.source.documentId`) and the sheet number, or "Sheet file ·
 * S-103" when the volume is not known. Sheet file ids are the file's SHA-256, so one id is one file
 * (two sheets naming the same bytes keep the first sheet's number).
 */
export function sheetFileRevisionNames(
  project: Pick<ProjectDocument, 'sheets'>,
  nameOf: (documentId: string) => string | undefined,
): Map<string, string> {
  const names = new Map<string, string>()
  for (const sheet of project.sheets ?? [])
    for (const revision of sheet.revisions) {
      if (!isSheetFileDocumentId(revision.documentId) || names.has(revision.documentId)) continue
      const volume = revision.source ? nameOf(revision.source.documentId) : undefined
      names.set(revision.documentId, `${volume || SHEET_FILE_NAME} · ${sheet.number}`)
    }
  return names
}

/** The register's name of a revision's document: a library name, a sheet file's, else the id. */
export function registerFileNameOf(
  documentId: string,
  libraryNames: ReadonlyMap<string, string>,
  sheetFileNames: ReadonlyMap<string, string>,
): string {
  return (
    libraryNames.get(documentId) ??
    sheetFileNames.get(documentId) ??
    (isSheetFileDocumentId(documentId) ? SHEET_FILE_NAME : documentId)
  )
}

/**
 * Open revision from the register: a sheet file scrolls the project's sheets tab to its sheet
 * (the sheet's current revision is what the tab shows); any other revision opens its page. Returns
 * the refusal to show, or null.
 */
export function openRegisterRevision(
  projectId: string,
  sheetId: string,
  ref: { documentId: string; pageId: string },
  host: {
    showPlace(ref: { documentId: string; pageId: string }): void
    openProjectSheets(target: ProjectSheetsTarget): boolean
  },
): string | null {
  if (!isSheetFileDocumentId(ref.documentId)) {
    host.showPlace(ref)
    return null
  }
  return host.openProjectSheets({ projectId, sheetId }) ? null : SHEET_FILE_REVISION_UNAVAILABLE
}
