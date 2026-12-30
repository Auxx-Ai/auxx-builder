/**
 * A sheet's revision stack: every revision of one register sheet as one read-only document to draw,
 * oldest first, current last, each page with the markups it had.
 *
 * - **Pages:** the revisions' page entries (`SheetStore.sheetRevisions`), ids the revision page
 *   ids, in register order. Each draws from its own sheet file (`contentRef`: the exact revision,
 *   not the sheet's current one), so `contentOf` / `open` read through the store.
 * - **Markups:** a superseded revision shows its snapshot (`readRevisionSnapshot`: the sheet's
 *   records as they were when the revision was superseded), the records on that revision's page,
 *   upgraded and settled against the project setup as a view reads stored records. Without a
 *   readable snapshot, the records the store's view holds on that page (an earlier page version),
 *   else none. The current revision shows the view's records on its page.
 * - **Setup:** the view's (layers, conditions, statuses), so `measurementDrawer` and the layer
 *   visibility read as on the sheets tab.
 *
 * The Versions view (`pdf-version-viewer.tsx`) shows one page of it read-only (Open revision). A
 * later revision stack in the PDF viewer (paper edges behind a page with several revisions, a
 * control that lays the revisions side by side) is several `PdfPageView`s over the same document:
 * `pages` one each, `contentOf`, and the markups of `markupsOn(stack, pageId)`. `revisionDepth`
 * is what draws the edges without loading anything.
 */
import type { PageRef } from '../../persistence/page-ref'
import type { SheetRecords } from '../../persistence/project-sheet-storage'
import type { PdfDocument } from '../model/document'
import type { PdfMarkup } from '../model/markup'
import { setupOfView } from '../store/project-setup'
import type { SheetRevisionPage } from '../store/sheet-revisions'
import type { PageContent, PageContentOf, SheetStore } from '../store/types'
import {
  type RevisionPageRecords,
  revisionPageRecords,
  revisionSnapshotContent,
} from './revision-records'

/** A sheet's revisions, drawable (see the file comment). */
export interface RevisionStack {
  sheetId: string
  /** Oldest first, current last (`SheetStore.sheetRevisions`' entries). */
  revisions: readonly SheetRevisionPage[]
  /**
   * A read-only document: its pages are every revision's page (ids = revision page ids, in
   * `revisions` order), its records per revision the snapshot's (superseded) or the view's
   * (current, or a superseded one without a snapshot), its setup the view's. Never committed.
   */
  document: PdfDocument
  /** What each revision page is drawn from (its exact revision file); null until it is open. */
  contentOf: PageContentOf
  /** Opens a revision page's file when it is not open yet (await before drawing it). */
  open(pageId: string): Promise<PageContent | null>
  /** Whether a superseded revision's markups are its snapshot's (false: the view's, or none). */
  fromSnapshot(pageId: string): boolean
}

export interface RevisionStackDeps {
  /** The snapshot kept with revision `pageId` of `sheetId` (`readRevisionSnapshot`), or null. */
  readSnapshot(sheetId: string, pageId: string): Promise<SheetRecords | null>
}

type StackStore = Pick<SheetStore, 'sheetRevisions' | 'viewOf' | 'contentOf' | 'openContent'>

/**
 * The revision stack of the sheet `ref` names (any of its revisions' pages, or the sheet); null
 * when the store has no register sheets (the file store) or `ref` names no sheet. Reads each
 * superseded revision's snapshot once; an unreadable one counts as none.
 */
export async function revisionStackOf(
  store: StackStore,
  ref: PageRef,
  deps: RevisionStackDeps,
): Promise<RevisionStack | null> {
  const revisions = store.sheetRevisions?.(ref) ?? []
  const current = revisions[revisions.length - 1]
  if (!current) return null
  const { sheetId } = current
  const view = store.viewOf([current.ref])
  const setup = setupOfView(view)
  const snapshots = await Promise.all(
    revisions.map((revision) =>
      revision.current
        ? null
        : deps.readSnapshot(sheetId, revision.pageId).then(revisionSnapshotContent, () => null),
    ),
  )
  const fromSnapshot = new Set<string>()
  const records: RevisionPageRecords = { markups: [], groups: [], calibrations: [] }
  revisions.forEach((revision, index) => {
    const snapshot = snapshots[index] ?? null
    if (snapshot) fromSnapshot.add(revision.pageId)
    // L6: one rule for a revision's records, here and outside the tab.
    const own = revisionPageRecords(view, setup, snapshot, (pageId) => pageId === revision.pageId)
    records.markups.push(...own.markups)
    records.groups.push(...own.groups)
    records.calibrations.push(...own.calibrations)
  })
  const { pageVersions: _versions, ...base } = view
  const document: PdfDocument = {
    ...base,
    source: { ...view.source, pageCount: revisions.length },
    pages: revisions.map((revision, index) => ({ ...revision.page, sourceIndex: index })),
    records: { ...view.records, ...records },
  }
  const byPage = new Map(revisions.map((revision) => [revision.pageId, revision]))
  // One content object per page, so memos keyed on it hold (as `pageContentOf`).
  const contents = new Map<string, PageContent>()
  const contentOf: PageContentOf = (pageId) => {
    const cached = contents.get(pageId)
    if (cached) return cached
    const revision = byPage.get(pageId)
    const content = revision ? store.contentOf(revision.contentRef) : null
    if (content) contents.set(pageId, content)
    return content
  }
  return {
    sheetId,
    revisions,
    document,
    contentOf,
    async open(pageId) {
      const revision = byPage.get(pageId)
      if (!revision) return null
      const known = contentOf(pageId)
      if (known) return known
      await (store.openContent?.(revision.contentRef) ?? Promise.resolve(null)).catch(() => null)
      return contentOf(pageId)
    },
    fromSnapshot: (pageId) => fromSnapshot.has(pageId),
  }
}

/** The markups of `pageId` in a stack's document (what a `PdfPageView` of that revision draws). */
export const markupsOn = (stack: Pick<RevisionStack, 'document'>, pageId: string): PdfMarkup[] =>
  stack.document.records.markups.filter((markup) => markup.pageId === pageId)

/**
 * How many revisions the sheet of `ref` has (the stack's depth): 0 when the store has no register
 * sheets or `ref` names none, 1 for a sheet never revised. Synchronous, from the register only.
 */
export function revisionDepth(store: Pick<SheetStore, 'sheetRevisions'>, ref: PageRef): number {
  return store.sheetRevisions?.(ref).length ?? 0
}

/**
 * A revision as the sheet history lists it: "A-201 Rev 2 · Bulletin 3 · 2026-11-04" (its label,
 * then the issue it came with and the issue's date, when it names one).
 */
export const revisionEntryLabel = (revision: Pick<SheetRevisionPage, 'label' | 'issue'>): string =>
  revision.issue
    ? `${revision.label} · ${revision.issue.name}${revision.issue.date ? ` · ${revision.issue.date}` : ''}`
    : revision.label

/**
 * The banner over a revision opened read-only: "A-201 Rev 2 (superseded by Bulletin 3)", the next
 * revision's issue, else its label; the current one's label alone.
 */
export function revisionBanner(
  revisions: readonly Pick<SheetRevisionPage, 'pageId' | 'label' | 'issue'>[],
  pageId: string,
): string {
  const index = revisions.findIndex((revision) => revision.pageId === pageId)
  if (index < 0) return 'Earlier revision'
  const next = revisions[index + 1]
  const label = revisions[index].label
  return next ? `${label} (superseded by ${next.issue?.name || next.label})` : label
}
