/**
 * The app's document resolver (`../compare/document-source.ts`): the session's open PDFs (their
 * views, as `session.openIds.flatMap(viewOf)` listed them) and the open project tabs
 * (`sheetStores.projectTabs`), a project page's file read from the project's storage (a member PDF
 * page of a register is not read, SG7). Made when a dialog or a run asks: cheap (the pick documents
 * are memoized per view), and a run keeps its own, so each file is read once per run.
 */
import type { ProjectSheetStorage } from '../../persistence/project-sheet-storage'
import { createDocumentSource, type DocumentSource } from '../compare/document-source'
import type { PdfDocument } from '../model/document'
import { findPdfPage } from '../model/page-versions'
import type { PdfSession } from '../session/pdf-session'
import type { SheetStores } from './use-sheet-stores'

export interface AppDocumentSourceInput {
  session: Pick<PdfSession, 'openIds' | 'fileBytes'> | null
  sheetStores: Pick<SheetStores, 'viewOf' | 'projectTab' | 'projectTabs'>
  storage: Pick<ProjectSheetStorage, 'getSheetFile'>
}

/** The resolver over the app's session and project tabs now. */
export function appDocumentSource(input: AppDocumentSourceInput): DocumentSource {
  const { session, sheetStores } = input
  return createDocumentSource({
    sessionDocuments: (session?.openIds ?? []).flatMap((id) => sheetStores.viewOf(id) ?? []),
    sessionFile: (documentId) => session?.fileBytes(documentId) ?? Promise.resolve(null),
    projectTabs: oneTabPerProject(sheetStores).flatMap((documentId) => {
      const tab = sheetStores.projectTab(documentId)
      const store = tab?.store()
      const project = tab?.project()
      const view = sheetStores.viewOf(documentId)
      if (!tab || !store || !project || !view) return []
      return [
        {
          documentId,
          projectId: tab.projectId,
          project,
          view,
          revisions: (ref) => store.sheetRevisions(ref),
        },
      ]
    }),
    async sheetFile(projectId, sha256) {
      const blob = await input.storage.getSheetFile(projectId, sha256)
      return blob ? new Uint8Array(await blob.arrayBuffer()) : null
    },
  })
}

/**
 * The open Sheets tabs, one per project (a project's tabs share one store): its last active tab,
 * else the first open.
 */
function oneTabPerProject(sheetStores: Pick<SheetStores, 'projectTab' | 'projectTabs'>): string[] {
  const byProject = new Map<string, string>()
  for (const id of sheetStores.projectTabs.openIds()) {
    const projectId = sheetStores.projectTab(id)?.projectId
    if (!projectId || byProject.has(projectId)) continue
    byProject.set(projectId, sheetStores.projectTabs.lastActive(projectId) ?? id)
  }
  return [...byProject.values()]
}

/**
 * The document the Versions view shows `page` of: the session PDF's, else a project tab's view when
 * it holds the page (an earlier revision with records on it is one of its page versions). On a
 * project tab the Versions view reads the sheet's revision stack first (`useVersionViewSource`),
 * any earlier revision with its snapshot markups; this is its fallback.
 */
export function versionViewDocument(
  session: Pick<PdfSession, 'get'> | null,
  sheetStores: Pick<SheetStores, 'viewOf' | 'projectTabs'>,
  page: { documentId: string; pageId: string },
): PdfDocument | null {
  const open = session?.get(page.documentId)?.document
  if (open) return open
  if (!sheetStores.projectTabs.openIds().includes(page.documentId)) return null
  const view = sheetStores.viewOf(page.documentId)
  return view && findPdfPage(view, page.pageId) ? view : null
}

/**
 * Whether `pageId` of the open project tab `documentId` is a sheet's revision with one before it in
 * the register (Compare with previous version applies, whether or not the view holds that one).
 */
export function hasEarlierRevision(
  sheetStores: Pick<SheetStores, 'projectTab' | 'projectTabs'>,
  documentId: string | null,
  pageId: string | null,
): boolean {
  if (!documentId || !pageId || !sheetStores.projectTabs.openIds().includes(documentId))
    return false
  const store = sheetStores.projectTab(documentId)?.store()
  const revisions = store?.revisionsOf({ documentId, pageId }) ?? []
  return revisions.findIndex((revision) => revision.pageId === pageId) > 0
}
