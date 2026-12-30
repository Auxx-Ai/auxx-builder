import { isPagedMode } from '../view/page-layout'
import { pagesDocumentId } from './contracts'
import type { PdfWorkspace } from './state'

/** Check canonical window and presentation state before considering a quiet page update. */
export function workspaceAllowsQuietPage(
  workspace: PdfWorkspace,
  presentationId: string,
  documentId: string | null,
): boolean {
  const presentation = workspace?.presentations[presentationId]
  return !!(
    workspace &&
    workspace.activePresentationId === presentationId &&
    !workspace.windows?.length &&
    presentation &&
    !isPagedMode(presentation.pageMode) &&
    !presentation.stitch &&
    pagesDocumentId(presentation) === documentId
  )
}
