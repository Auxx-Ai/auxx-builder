/**
 * A command on the whole active set (PDF-5 plan; P5-o): Batch Link with the set as its scope and
 * Slip sheet on the set's sheets write into every member, and a document is written only while it
 * is open in the PDF session. `openSetMembers` opens the members found in the library that are not
 * open yet in the background (no tab, not made the last open document; they stay open in the
 * session, autosaved, each with its own undo history, until the app closes). A member that is not
 * found, or found only as a file on desktop, is not opened: it is listed as missing (Locate file…
 * or opening it first includes it).
 *
 * The rest are pure: the set's open member documents in set order with the file names cross-member
 * links name (`setScopeDocuments`), and the Slip sheet dialog's members (`slipSheetSetMembers`).
 */
import type { PdfDocument } from '../model/document'
import { linkFileName } from '../links/targets'
import type { PdfSetMemberView } from './session'
import type { SlipSheetMember } from './slip-sheet-plan'
import type { ProjectSheet } from '../../persistence/project-register'
import { currentRevisionDocument } from './register'

/** What opening members needs of the PDF session. */
export interface SetScopeSession {
  get(documentId: string): { document: PdfDocument } | undefined
  open(
    documentId: string,
    options?: { background?: boolean },
  ): Promise<{ status: 'opened' } | { status: string; message?: string }>
}

const memberLabel = (view: PdfSetMemberView) => view.name || view.member.fileName

/**
 * Opens the members of `members` that are found in the library and not open; resolves with the
 * names of the members that could not be opened (not found, a file only, refused).
 */
export async function openSetMembers(
  session: SetScopeSession,
  members: readonly PdfSetMemberView[],
): Promise<string[]> {
  const missing: string[] = []
  for (const view of members) {
    if (!view.documentId) {
      missing.push(memberLabel(view))
      continue
    }
    if (session.get(view.documentId)) continue
    const opened = await session.open(view.documentId, { background: true }).catch(() => null)
    if (opened?.status !== 'opened') missing.push(memberLabel(view))
  }
  return missing
}

/** The set's members as a scope: their open documents in set order, and what is left out. */
export interface SetScope {
  documents: PdfDocument[]
  /**
   * The file name a link to each member names (`PdfLinkAction.fileName`): the member's saved file
   * name, with `.pdf`.
   */
  fileNames: Map<string, string>
  /** Members not open (not found, or not opened yet), by name. */
  missing: string[]
}

export function setScopeDocuments(
  members: readonly PdfSetMemberView[],
  documentOf: (documentId: string) => PdfDocument | null | undefined,
  /** The project's drawing register: earlier revisions are left out of the scope. */
  sheets?: readonly ProjectSheet[],
): SetScope {
  const documents: PdfDocument[] = []
  const fileNames = new Map<string, string>()
  const missing: string[] = []
  for (const view of members) {
    const document = view.documentId ? documentOf(view.documentId) : null
    if (!document || fileNames.has(document.documentId)) {
      if (!document) missing.push(memberLabel(view))
      continue
    }
    // Links and Batch Link name a sheet's current revision only.
    documents.push(currentRevisionDocument(document, sheets))
    fileNames.set(document.documentId, linkFileName(view.member.fileName || document.name))
  }
  return { documents, fileNames, missing }
}

/** The Slip sheet dialog's members for the set: each open member's current sheets, in set order. */
export const slipSheetSetMembers = (scope: Pick<SetScope, 'documents'>): SlipSheetMember[] =>
  scope.documents.map((document) => ({
    documentId: document.documentId,
    name: document.name,
    pages: document.pages,
  }))
