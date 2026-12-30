/**
 * `PageRef` against a project's drawing register (rules): pure, so the sheet stores, boards,
 * findings and links resolve a reference the same way.
 */
import type { PageRef } from './page-ref'
import {
  currentRevision,
  type ProjectSheet,
  type ProjectSheetRevision,
  registerIndex,
} from './project-register'

/**
 * The page `ref` shows: with a `sheetId` of the register, the sheet's current revision, or with
 * `pin` the revision the reference was taken on (its own `documentId`/`pageId`, "this revision",
 * SH8); without a `sheetId`, or with a sheet the register no longer holds, the reference's own page.
 */
export function resolvePageRef(
  ref: PageRef,
  sheets: readonly ProjectSheet[] | undefined,
  options: { pin?: boolean } = {},
): { documentId: string; pageId: string } {
  const own = { documentId: ref.documentId, pageId: ref.pageId }
  if (ref.sheetId === undefined || options.pin) return own
  const sheet = registerIndex(sheets).byId(ref.sheetId)
  if (!sheet) return own
  const current = currentRevision(sheet)
  return { documentId: current.documentId, pageId: current.pageId }
}

/** The reference to a page: with the `sheetId` of the sheet it is a revision of, if any. */
export function pageRefOf(
  documentId: string,
  pageId: string,
  sheets: readonly ProjectSheet[] | undefined,
): PageRef {
  const found = registerIndex(sheets).ofPage(documentId, pageId)
  return found ? { sheetId: found.sheet.id, documentId, pageId } : { documentId, pageId }
}

/**
 * Where a reference stands against the register: the meaning Pin and Follow read.
 *
 * - `page`: no `sheetId` (today's meaning: that page of that PDF);
 * - `gone`: a `sheetId` the register no longer holds (the reference's own page stands);
 * - `current`: the reference names the sheet's current revision;
 * - `older`: a newer revision exists (`current`); `index` is the referenced revision's place in the
 *   sheet (0 oldest), or -1 when the referenced page is no revision of the sheet any more.
 */
export type PageRefRevision =
  | { kind: 'page' }
  | { kind: 'gone'; sheetId: string }
  | { kind: 'current'; sheet: ProjectSheet; index: number }
  | { kind: 'older'; sheet: ProjectSheet; index: number; current: ProjectSheetRevision }

/** `ref` against `sheets` (see `PageRefRevision`). */
export function pageRefRevision(
  ref: PageRef,
  sheets: readonly ProjectSheet[] | undefined,
): PageRefRevision {
  if (ref.sheetId === undefined) return { kind: 'page' }
  const sheet = registerIndex(sheets).byId(ref.sheetId)
  if (!sheet) return { kind: 'gone', sheetId: ref.sheetId }
  const index = sheet.revisions.findIndex(
    (revision) => revision.documentId === ref.documentId && revision.pageId === ref.pageId,
  )
  const last = sheet.revisions.length - 1
  if (index === last) return { kind: 'current', sheet, index }
  return { kind: 'older', sheet, index, current: sheet.revisions[last] }
}

/**
 * The page a stored `{documentId, pageId}` opens when references follow the sheet (links, findings,
 * provenance, routes): the current revision of the sheet the page is a revision of, else the page
 * itself. `sheetId` names the sheet when the page is a revision of one.
 */
export function followPage(
  documentId: string,
  pageId: string,
  sheets: readonly ProjectSheet[] | undefined,
): PageRef {
  const ref = pageRefOf(documentId, pageId, sheets)
  if (ref.sheetId === undefined) return ref
  return { sheetId: ref.sheetId, ...resolvePageRef(ref, sheets) }
}

/**
 * The register sheet `text` names (agent tools, routes): its id, else its number (trimmed,
 * case-insensitive, as `registerIndex.byNumber`); undefined when none.
 */
export function findRegisterSheet(
  sheets: readonly ProjectSheet[] | undefined,
  text: string,
): ProjectSheet | undefined {
  const index = registerIndex(sheets)
  return index.byId(text) ?? index.byNumber(text)
}

/** The reference to sheet `sheet` at its current revision. */
export function currentPageRef(sheet: ProjectSheet): PageRef {
  const current = currentRevision(sheet)
  return { sheetId: sheet.id, documentId: current.documentId, pageId: current.pageId }
}

/**
 * The document a stored `documentId` without a page opens when references follow the sheet (board
 * subjects at read time): the current revision's document of the sheets that have a revision in it,
 * when they all name one and it is another; else `documentId` itself (no sheet has a revision in
 * it, one of them is still current there, or they part ways).
 */
export function followDocument(
  documentId: string,
  sheets: readonly ProjectSheet[] | undefined,
): string {
  let followed: string | null = null
  for (const sheet of sheets ?? []) {
    if (!sheet.revisions.some((revision) => revision.documentId === documentId)) continue
    const current = currentRevision(sheet).documentId
    if (current === documentId) return documentId
    if (followed !== null && followed !== current) return documentId
    followed = current
  }
  return followed ?? documentId
}

/**
 * Follows page ids alone (a page link names its page by id, as the export writes it): page `pageId`
 * of any revision of a sheet of `sheets` → the sheet's current revision; a page of no sheet → null.
 * Built once per register.
 */
export function pageIdFollower(
  sheets: readonly ProjectSheet[] | undefined,
): (pageId: string) => PageRef | null {
  const current = new Map<string, PageRef>()
  for (const sheet of sheets ?? []) {
    const last = currentRevision(sheet)
    const ref = { sheetId: sheet.id, documentId: last.documentId, pageId: last.pageId }
    for (const revision of sheet.revisions)
      if (!current.has(revision.pageId)) current.set(revision.pageId, ref)
  }
  return (pageId) => current.get(pageId) ?? null
}
