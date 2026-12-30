/**
 * Page versions (schema 10: slip sheets). A slip sheet replaces a page by a new one: the new page
 * takes the old one's place in `pages` and names it as its `previousVersionId`; the old page moves
 * to `pageVersions` with `supersededBy`, the new page's id, and keeps its markups and calibrations,
 * read-only.
 *
 * The representation: superseded pages are **not in the page order**. `document.pages` is the
 * current pages only (`visiblePages`), so every list, thumbnail, navigation, search, Batch Link
 * and export reads current pages without a filter; what needs the earlier versions (validation,
 * the read-only guard, the Versions list, link targets) asks this module.
 *
 * Each page has at most one earlier version and each version exactly one successor, so the pages
 * of one sheet form a chain from its current page back to its first version.
 */
import type { PdfDocument, PdfPage, PdfPageIssue } from './document'

type Pages = Pick<PdfDocument, 'pages' | 'pageVersions'>

/** Earlier versions are read-only: every command that would change their markups is refused. */
export const SUPERSEDED_PAGE_MESSAGE =
  'This is an earlier version of the page; its markups cannot be changed.'

/**
 * A whole document read-only: a project view of the set as issued, marked when it is built
 * (`markReadOnlyDocument`). The command layer refuses every change of its records and setup
 * (`refuseSupersededEdits`), as for an earlier page version, so no command needs to know about
 * issued sets.
 */
export const READ_ONLY_SET_MESSAGE =
  'This tab shows the set as issued, read-only. Choose Back to current to make changes.'

const readOnlyDocuments = new WeakSet<PdfDocument>()

/** Marks `document` read-only (the document object itself, never a copy of it). */
export function markReadOnlyDocument(document: PdfDocument): void {
  readOnlyDocuments.add(document)
}

/** Whether `document` was marked read-only. */
export const isReadOnlyDocument = (document: PdfDocument): boolean =>
  readOnlyDocuments.has(document)

/** The current pages, in order: the document's page order (superseded versions are not in it). */
export const visiblePages = (document: Pick<PdfDocument, 'pages'>): readonly PdfPage[] =>
  document.pages

/** The superseded versions of the document's pages (none before a slip sheet). */
export const pageVersionsOf = (document: Pages): readonly PdfPage[] => document.pageVersions ?? []

/** Every page id of the document: current pages and earlier versions. */
export function allPageIds(document: Pages): Set<string> {
  const ids = new Set(document.pages.map((page) => page.id))
  for (const page of pageVersionsOf(document)) ids.add(page.id)
  return ids
}

/** A page of the document by id, current or an earlier version. */
export function findPdfPage(document: Pages, pageId: string): PdfPage | undefined {
  return (
    document.pages.find((page) => page.id === pageId) ??
    pageVersionsOf(document).find((page) => page.id === pageId)
  )
}

/** The ids of the document's superseded versions. */
export function supersededPageIds(document: Pages): Set<string> {
  return new Set(pageVersionsOf(document).map((page) => page.id))
}

/** Whether `pageId` is a superseded version (read-only). */
export const isSupersededPage = (document: Pages, pageId: string): boolean =>
  pageVersionsOf(document).some((page) => page.id === pageId)

/**
 * The current page of `pageId`'s sheet: the page itself when current, the page that replaced it
 * (through every later version) when superseded, null when the document has no such page.
 */
export function currentPageIdOf(document: Pages, pageId: string): string | null {
  if (document.pages.some((page) => page.id === pageId)) return pageId
  const versions = new Map(pageVersionsOf(document).map((page) => [page.id, page]))
  let id = pageId
  for (let step = 0; step <= versions.size; step++) {
    const version = versions.get(id)
    if (!version?.supersededBy) return null
    id = version.supersededBy
    if (document.pages.some((page) => page.id === id)) return id
  }
  return null
}

/** The earlier versions of `pageId`, the latest first (its `previousVersionId`, then theirs). */
export function earlierVersions(document: Pages, pageId: string): PdfPage[] {
  const versions = new Map(pageVersionsOf(document).map((page) => [page.id, page]))
  const out: PdfPage[] = []
  let next = findPdfPage(document, pageId)?.previousVersionId
  while (next !== undefined && out.length < versions.size) {
    const version = versions.get(next)
    if (!version) break
    out.push(version)
    next = version.previousVersionId
  }
  return out
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** An issue's date as the Versions list reads it: "Oct 21" ("2026-10-21"); the text as saved else. */
export function issueDateText(date: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date)
  const month = match ? MONTHS[Number(match[2]) - 1] : undefined
  return match && month ? `${month} ${Number(match[3])}` : date
}

/** "Bulletin 3 · Oct 21": a page's issue (VS18, schema 41). */
export const pageIssueText = (issue: PdfPageIssue): string =>
  `${issue.name} · ${issueDateText(issue.date)}`

/** "A-101 · Bulletin 3 · Oct 21": a page's label with the issue it came with, if any (VS18). */
export const pageWithIssueText = (page: Pick<PdfPage, 'label' | 'issue'>): string =>
  page.issue ? `${page.label} · ${pageIssueText(page.issue)}` : page.label

/**
 * A sheet's Versions list (context menu and Inspector): its earlier versions, the latest first,
 * each with its number counted from the first version (1); the current page is the next number.
 */
export function pageVersionList(
  document: Pages,
  pageId: string,
): { page: PdfPage; number: number; name: string }[] {
  const earlier = earlierVersions(document, pageId)
  return earlier.map((page, index) => {
    const number = earlier.length - index
    return { page, number, name: `Version ${number} (${pageWithIssueText(page)})` }
  })
}

/**
 * The banner over an earlier version opened read-only: "Earlier version of A-101 (superseded)", with
 * the issue the version came with when it names one: "Earlier version of A-101 · Bulletin 3 · Oct
 * 21 (superseded)" (VS18).
 */
export function versionBanner(document: Pages, pageId: string): string {
  const current = currentPageIdOf(document, pageId)
  const sheet = (current && findPdfPage(document, current)) || findPdfPage(document, pageId)
  const issue = findPdfPage(document, pageId)?.issue
  const label = sheet?.label ?? 'a page'
  return `Earlier version of ${issue ? `${label} · ${pageIssueText(issue)}` : label} (superseded)`
}

/** The ids of `pageIds` with every earlier version of each (deleting a sheet deletes its chain). */
export function withEarlierVersions(document: Pages, pageIds: Iterable<string>): Set<string> {
  const out = new Set<string>()
  for (const id of pageIds) {
    out.add(id)
    for (const version of earlierVersions(document, id)) out.add(version.id)
  }
  return out
}
