/**
 * The one reference to a page (rules). Boards, findings, links, the Estimator, design provenance,
 * agent tools and routes store it, and the sheet store resolves it:
 *
 * - with `sheetId`: a sheet of the project's register; `documentId` and `pageId` name the revision
 *   it was taken on, and the store resolves the sheet to its current (or pinned) revision;
 * - without `sheetId`: today's meaning, that page of that PDF.
 */
export interface PageRef {
  /** A sheet of the project's register (`ProjectSheet.id`); absent: the page of the file. */
  sheetId?: string
  documentId: string
  pageId: string
}

/** Whether two references name the same page (the same sheet when both name one). */
export const samePageRef = (a: PageRef, b: PageRef): boolean =>
  a.sheetId !== undefined && b.sheetId !== undefined
    ? a.sheetId === b.sheetId
    : a.documentId === b.documentId && a.pageId === b.pageId
