/**
 * The PDFs the PDF app's session has open, lent to the background reader (improvement plan IM-5,
 * `./document-reader.ts`): a read tool naming one of them reads the live document (unsaved markups
 * included) through the session's own reader instead of the stored bytes. The PDF app lends its
 * session while it is mounted (`lendOpenPdfs`); the last lent is current.
 */
import type { PdfReader } from '../../integrations/pdf/reader'
import type { PdfDocument } from '../model/document'
import type { ProjectSheetStore } from '../store/project-store'
import type { SheetStore } from '../store/types'
import { tabIdOfProject } from '../drawing-index/sheets-tab'

export interface OpenPdfs {
  /** The live document of open PDF `documentId`, or null when the session does not have it. */
  document(documentId: string): PdfDocument | null
  /** The session's reader of open PDF `documentId` (closed by the session, never by the caller). */
  reader(documentId: string): Promise<PdfReader>
  /** The name the headers' and footers' author field shows. */
  author(): string
  /**
   * The sheet store of open PDF `documentId` (`PS-1` step 4), or null; absent: the read tools scan
   * the live document on their own.
   */
  store?(documentId: string): SheetStore | null
  /**
   * The store of project `projectId`'s sheets tab while it is open (the Estimator reads project
   * scope from it), or null; never opens a tab.
   */
  projectStore?(projectId: string): ProjectSheetStore | null
  /**
   * The project open document `documentId`'s store holds (`SheetStore.projectId`: a project's
   * Sheets tab), or null; never opens a tab.
   */
  projectOf?(documentId: string): string | null
  /**
   * The tab id of project `projectId`'s last active open Sheets tab, or null with none open; never
   * opens a tab. Absent: the first tab's (`tabIdOfProject`).
   */
  projectTabOf?(projectId: string): string | null
  /**
   * The store of an open view that draws pages of `documentId`: a project's Sheets tab holding
   * sheet file `sf-…` (`storeHoldsDocument`), or null; never opens a tab. The read tools read such
   * a file from that store's live view (`storeFileView`).
   */
  storeHolding?(documentId: string): SheetStore | null
}

let lent: OpenPdfs | null = null

/** Lends `source`; returns the release, which clears it only while it is still current. */
export function lendOpenPdfs(source: OpenPdfs): () => void {
  lent = source
  return () => {
    if (lent === source) lent = null
  }
}

/**
 * The takeoff scope of open document `documentId`: its store's project when it is a project's own
 * view (the project's takeoff is keyed by the project id), else the id; with its kind (the
 * Estimator reads a project only for a project's scope, `setsOf`).
 */
export function takeoffScopeOf(documentId: string): {
  id: string
  kind: 'document' | 'project'
} {
  const project = openProjectOf(documentId)
  return project ? { id: project, kind: 'project' } : { id: documentId, kind: 'document' }
}

/** The project open document `documentId` is the own view of (`OpenPdfs.projectOf`), or null. */
export const openProjectOf = (documentId: string): string | null =>
  lent?.projectOf?.(documentId) ?? null

/**
 * The tab the agent reads project `projectId`'s sheets in: its last active open Sheets tab
 * (STB5), else its first tab's id (`tabIdOfProject`; opened by the reader where it may).
 */
export const projectTabIdOf = (projectId: string, pdfs: OpenPdfs | null = lent): string =>
  pdfs?.projectTabOf?.(projectId) ?? tabIdOfProject(projectId)

/** The PDF app's open PDFs, or null while the PDF app is not mounted. */
export function openPdfs(): OpenPdfs | null {
  return lent
}
