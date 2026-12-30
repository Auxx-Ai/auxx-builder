/**
 * Places in a project's register: where the PDF app shows a page handed to it with a register sheet
 * (`PdfPageHandoff.sheetId`), a followed link or a Compare that names a sheet file (`sf-<sha256>`),
 * which only the project's sheets tab can show (`PS-7` wiring).
 *
 * - **A page handed over with `sheetId`** shows the sheet's current revision (`resolvePageRef`);
 *   without it, the current revision of the sheet the page is a revision of (`followPage`).
 * - **A sheet file document** opens the project's sheets tab at that sheet (`openProjectSheets`
 *   with `sheetId`, and `revisionPageId` when the page is an earlier revision), framed as the
 *   place asks (SG6, `frame`). A sheet the active tab's store holds at its current revision is
 *   framed there (`storePlace`), the tab scrolled to it.
 */
import { followPage, resolvePageRef } from '../../persistence/page-ref-resolve'
import { isSheetFileDocumentId } from '../../persistence/sheet-file-ref'
import type { ProjectSheetsFrame, ProjectSheetsTarget } from '../../shell/project-sheets-route'
import type { SheetRegister } from '../project/sheet-file-source'
import type { SheetStore } from '../store/types'

export interface RegisterPlace {
  documentId: string
  pageId: string
  sheetId?: string
}

/** Where a place goes: a page of a document, or a project's sheets tab. */
export type ResolvedPlace =
  | { kind: 'page'; documentId: string; pageId: string }
  | { kind: 'project'; target: ProjectSheetsTarget }

/**
 * Where `place` shows (see the file comment), with `registerOf` reading the register of its
 * document (`PdfSheetFileSource.registerOfDocument`); a place outside any register as it is.
 */
export async function resolveRegisterPlace(
  place: RegisterPlace,
  registerOf: (documentId: string) => Promise<SheetRegister | null>,
): Promise<ResolvedPlace> {
  const register = await registerOf(place.documentId).catch(() => null)
  if (!register) return { kind: 'page', documentId: place.documentId, pageId: place.pageId }
  const followed =
    place.sheetId !== undefined
      ? {
          sheetId: place.sheetId,
          ...resolvePageRef(
            { sheetId: place.sheetId, documentId: place.documentId, pageId: place.pageId },
            register.sheets,
          ),
        }
      : followPage(place.documentId, place.pageId, register.sheets)
  if (!isSheetFileDocumentId(followed.documentId) || followed.sheetId === undefined)
    return { kind: 'page', documentId: followed.documentId, pageId: followed.pageId }
  return {
    kind: 'project',
    target: { projectId: register.projectId, sheetId: followed.sheetId },
  }
}

/**
 * `place` (a page of another document: a sheet file's) as a place of tab `tabId` when the tab's
 * `store` holds its page at its current revision (SG6): the tab's page, the framing kept; else
 * null (another project's sheet, an earlier revision, a page of no store).
 */
export function storePlace<P extends { documentId: string; pageId?: string }>(
  store: Pick<SheetStore, 'resolve'> | null | undefined,
  tabId: string | null,
  place: P,
): (P & { pageId: string }) | null {
  if (!store || !tabId || !place.pageId) return null
  const page = store.resolve({ documentId: place.documentId, pageId: place.pageId })
  if (!page?.current || page.pageId !== place.pageId) return null
  return { ...place, documentId: tabId, pageId: page.pageId }
}

/** The framing a place asks for (`ProjectSheetsTarget.frame`, SG6); null: none. */
export function frameOfPlace(place: {
  view?: ProjectSheetsFrame['view']
  region?: ProjectSheetsFrame['region']
}): ProjectSheetsFrame | null {
  if (place.region) return { region: { ...place.region } }
  return place.view
    ? { view: { centerMm: { ...place.view.centerMm }, zoom: place.view.zoom } }
    : null
}

/**
 * The project's sheets tab for a place in sheet file `place.documentId` (a link, a Compare, a
 * level jump): its sheet, the revision when it is not the current one, and the place's framing
 * (SG6). Null when no project's register names the file.
 */
export async function sheetFilePlaceTarget(
  place: {
    documentId: string
    pageId: string | null
    view?: ProjectSheetsFrame['view']
    region?: ProjectSheetsFrame['region']
  },
  registerOf: (documentId: string) => Promise<SheetRegister | null>,
): Promise<ProjectSheetsTarget | null> {
  if (!isSheetFileDocumentId(place.documentId)) return null
  const register = await registerOf(place.documentId).catch(() => null)
  if (!register) return null
  for (const sheet of register.sheets) {
    const at = sheet.revisions.findIndex(
      (revision) =>
        revision.documentId === place.documentId &&
        (place.pageId === null || revision.pageId === place.pageId),
    )
    if (at < 0) continue
    const revision = sheet.revisions[at]
    const frame = place.pageId ? frameOfPlace(place) : null
    return {
      projectId: register.projectId,
      sheetId: sheet.id,
      ...(at < sheet.revisions.length - 1 ? { revisionPageId: revision.pageId } : {}),
      ...(frame && { frame }),
    }
  }
  return null
}
