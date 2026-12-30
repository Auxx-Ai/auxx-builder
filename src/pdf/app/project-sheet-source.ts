/**
 * The source file of the page shown on a project tab: the Inspector's Source file row
 * (`SheetSourceRow`) gets the project and the current revision of the page's sheet. Null on a
 * single PDF, before the project is read, or while the project has no source records.
 */
import type { SheetSourceTarget } from '../../ui/project-folders/sheet-source-row'
import type { PdfPage } from '../model/document'
import type { SheetStores } from './use-sheet-stores'

/** The Source file row's target for page `pageId` of the open tab `documentId`, or null. */
export function tabSheetSource(
  sheetStores: Pick<SheetStores, 'projectTab'>,
  documentId: string | null | undefined,
  pageId: string | null | undefined,
): SheetSourceTarget | null {
  if (!documentId || !pageId) return null
  const tab = sheetStores.projectTab(documentId)
  const project = tab?.project()
  if (!tab || !project?.sourceFiles?.length) return null
  const current = tab
    .store()
    ?.sheetRevisions({ documentId, pageId })
    .find((revision) => revision.current)
  return current ? { project, sheetId: current.sheetId, documentId: current.documentId } : null
}

/** Revision `pageId` of a sheet of tab `documentId` as a page (size and rotation), or null. */
export function tabRevisionPage(
  sheetStores: Pick<SheetStores, 'projectTab'>,
  documentId: string,
  pageId: string,
): PdfPage | null {
  const revisions = sheetStores
    .projectTab(documentId)
    ?.store()
    ?.sheetRevisions({ documentId, pageId })
  return revisions?.find((revision) => revision.pageId === pageId)?.page ?? null
}
