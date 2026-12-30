/**
 * The identity of a project-owned sheet file in references. A register revision
 * (`ProjectSheetRevision`) and every `PageRef` name a page by `{ documentId, pageId }`; a sheet
 * file is no library document (SH5), so intake names its pages with ids **derived from the file's
 * SHA-256**, which no library entry can have:
 *
 * - `documentId` = `sf-<sha256>` (`sheetFileDocumentId`): the same bytes always give the same id, on
 *   every device, so a revision, a board clip or a finding naming it resolves wherever the file is;
 * - `pageId` = `sf-<sha256>-p<sourceIndex>` (`sheetFilePageId`): the page of the file from 0. A
 *   drawing sheet's file has one page (`p0`); a spec section's file has one per page of the
 *   section, and its register revision names the first (`p0`), the sheet standing for the whole
 *   file. The project store's view shows every page of a spec section, the others by their own ids
 *   (`p1`, …), so a markup on page 2 of a section names `p1` (`projectRegister(...).page`). Page
 *   ids are unique across files, so the project store's view (`viewOf`) can hold pages of many
 *   sheet files in one `PdfDocument`.
 *
 * The revision's `sha256` names the same file (the release scan reads it, `registerAssetIds`); the
 * register refuses a sheet-file revision whose `sha256` is not its document's (project schema 22).
 *
 * Resolving a sheet file to a reader is the project store's: `sheetFileOfPage` gives the file
 * (`ProjectSheetStorage.getSheetFile(projectId, sha256)`) and the page in it, the content key `{
 * assetId: sha256, sourceIndex }` the drawing index keys its entries by (`indexKey`).
 */

const SHA256 = /^[0-9a-f]{64}$/
const DOCUMENT = /^sf-([0-9a-f]{64})$/
const PAGE = /^sf-([0-9a-f]{64})-p(0|[1-9]\d{0,5})$/

/** The document id of the sheet file `sha256` (lowercase SHA-256 hex). */
export function sheetFileDocumentId(sha256: string): string {
  if (!SHA256.test(sha256)) throw new Error(`Not a sheet file id: ${sha256}`)
  return `sf-${sha256}`
}

/** The page id of page `sourceIndex` (from 0) of the sheet file `sha256`. */
export function sheetFilePageId(sha256: string, sourceIndex: number): string {
  if (!Number.isInteger(sourceIndex) || sourceIndex < 0 || sourceIndex > 999_999)
    throw new Error(`Not a page of a sheet file: ${sourceIndex}`)
  return `${sheetFileDocumentId(sha256)}-p${sourceIndex}`
}

/** The sheet file a document id names (its SHA-256), or null for any other document. */
export function sheetFileOfDocument(documentId: string): string | null {
  return DOCUMENT.exec(documentId)?.[1] ?? null
}

/** Whether `documentId` names a sheet file rather than a library document. */
export const isSheetFileDocumentId = (documentId: string): boolean =>
  sheetFileOfDocument(documentId) !== null

/**
 * The sheet file and its page a reference names (`{ sha256, sourceIndex }`, the drawing index's
 * content key `{ assetId: sha256, sourceIndex }`), or null when it names a library document's page
 * or a page id that is not the file's.
 */
export function sheetFileOfPage(
  documentId: string,
  pageId: string,
): { sha256: string; sourceIndex: number } | null {
  const sha256 = sheetFileOfDocument(documentId)
  const page = PAGE.exec(pageId)
  if (!sha256 || !page || page[1] !== sha256) return null
  return { sha256, sourceIndex: Number(page[2]) }
}

/** The sheet file and its page a sheet file page id names alone (`sheetFilePageId`), else null. */
export function sheetFilePageOf(pageId: string): { sha256: string; sourceIndex: number } | null {
  const page = PAGE.exec(pageId)
  return page ? { sha256: page[1]!, sourceIndex: Number(page[2]) } : null
}
