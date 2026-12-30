/**
 * The open document of an agent host and the project whose own view it is (a project's Sheets tab),
 * apart from `./set-tools.ts` so the edit envelope's owner (`./write-owner.ts`) reads them without
 * importing the tools (and `./define.ts` through them).
 */
import type { AgentHostBase } from '../../agent/core/types'
import { openProjectOf } from './open-pdfs'

/**
 * The library id of the open document (a design's `designId`; a PDF's, an estimate's or a board's
 * `documentId`: an estimate's project for `set_project_info`), or null.
 */
export function openDocumentId(host: AgentHostBase | null): string | null {
  if (!host) return null
  try {
    const document = (
      host as unknown as { document?: () => { documentId?: unknown; designId?: unknown } }
    ).document?.()
    const id = host.kind === 'design' ? document?.designId : document?.documentId
    return typeof id === 'string' && id ? id : null
  } catch {
    return null
  }
}

/**
 * The project whose own view `documentId` is (a project's Sheets tab): the open document's store's
 * `projectId` (through the host), else an open document's store in the app (`openProjectOf`). A tab
 * that is not open has no store, so no project.
 */
export function ownProjectOf(
  host: AgentHostBase | null,
  documentId: string | null | undefined,
): string | null {
  if (!documentId) return null
  if (host?.kind === 'pdf' && documentId === openDocumentId(host)) {
    const store = (host as unknown as { store?: () => { projectId(): string | null } }).store
    const own = store?.().projectId()
    if (own) return own
  }
  return openProjectOf(documentId)
}
