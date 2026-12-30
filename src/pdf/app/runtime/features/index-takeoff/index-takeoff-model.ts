/**
 * The drawing index and takeoff's plain rules, moved out of `pdf-app.tsx` as they were: the per-tab
 * takeoff filter records, Detect rooms and walls' row selection, the index id the pages show
 * selected, Visual Search's scope, Inspect's Read them and the region page cache.
 *
 * Plain TypeScript, no React.
 */
import type { SetDiscipline } from '../../../../../persistence/set-disciplines'
import type { InspectUnreadPage } from '../../../../drawing-index/inspect-types'
import type { VisualSearchMember } from '../../../../visual-search/run'

/** Quiet time before cards waiting on the shapes pass read again. */
export const INSPECT_REREAD_MS = 1500
/** Sheets read at once by Inspect's Read them, and how often each is looked at. */
export const INSPECT_READ_RUNS = 3
export const INSPECT_READ_POLL_MS = 150

/** A tab's filter record: its own, else `fallback` (the tab has none yet). */
export function tabRecordOf<T>(
  tabs: Readonly<Record<string, T>>,
  tabId: string | null,
  fallback: T,
): T {
  return (tabId && tabs[tabId]) || fallback
}

/**
 * The records with tab `tabId`'s patched: `shown` (the render's value of the tab), then the tab's
 * own record now, then `patch`.
 */
export function withTabPatch<T extends object>(
  tabs: Readonly<Record<string, T>>,
  tabId: string,
  shown: T,
  patch: Partial<T>,
): Readonly<Record<string, T>> {
  return { ...tabs, [tabId]: { ...shown, ...tabs[tabId], ...patch } }
}

/** The item a click on the pages names that only the region review takes. */
export const REGION_REVIEW_ITEM_KINDS: ReadonlySet<string> = new Set([
  'region',
  'opening',
  'match-line',
  'leak',
  'pick-edge',
])

/**
 * The id the pages draw as selected: Review on sheet's current ghost, the copy review's current
 * difference, the room review's first row, else the Drawing index's row (its key's last part).
 */
export function selectedIndexIdOf(input: {
  takeoffReviewId: string | null | undefined
  copyReviewId: string | null | undefined
  roomReview: { open: boolean; selected: readonly string[] }
  indexSelection: { key: string } | null
}): string | null {
  return (
    input.takeoffReviewId ??
    input.copyReviewId ??
    (input.roomReview.open ? input.roomReview.selected[0] : undefined) ??
    (input.indexSelection ? (input.indexSelection.key.split('|').at(-1) ?? null) : null)
  )
}

/** Visual Search's scope Set (P7) as the app has it (the set's members, or the project's own view). */
export interface VisualSearchScopeInput {
  activeId: string | null
  activeDocument: { readonly name: string } | null
  activeProjectId: string | null | undefined
  set: { readonly documentId: string } | null | undefined
  members: readonly {
    readonly documentId?: string | null
    readonly name: string
    readonly member: { readonly discipline?: SetDiscipline | null }
  }[]
}

/**
 * Visual Search's scope Set (P7): the active set's PDF members in set order, its current revisions
 * only; the project's own view is the tab's pages, from its store.
 */
export function visualSearchMembersOf(input: VisualSearchScopeInput): VisualSearchMember[] {
  const { activeId, activeDocument, activeProjectId, set } = input
  if (activeId && activeDocument && activeProjectId === set?.documentId)
    return [{ documentId: activeId, name: activeDocument.name, discipline: null }]
  return input.members.flatMap((view) =>
    view.documentId
      ? [
          {
            documentId: view.documentId,
            name: view.name,
            discipline: view.member.discipline ?? null,
          },
        ]
      : [],
  )
}

/** What Inspect's Read them asks of the drawing index. */
export interface InspectLevelsReader {
  analyze(
    documentId: string,
    request: { pageIds: string[]; passes: ['shapes']; priorityPageIds: string[] },
  ): Promise<string | null>
  /** The index still reads document `documentId`. */
  running(documentId: string): boolean
  /** Waits before the next look (`INSPECT_READ_POLL_MS`). */
  wait(): Promise<void>
  /** The first refusal; no other sheet is asked for after it. */
  refused(reason: string): void
  /** Sheets read at once (`INSPECT_READ_RUNS`). */
  runs?: number
}

/**
 * Inspect's Read them: by each sheet's own document (a project tab's run leaves out sheets it has
 * not loaded), a few at a time; a whole stack at once outgrows the readers kept open, and some stop
 * short. The runs are returned for a caller that waits on them.
 */
export function readInspectLevelsOf(
  pages: readonly InspectUnreadPage[],
  reader: InspectLevelsReader,
): Promise<void>[] {
  const documents = [...new Set(pages.map((page) => page.documentId))]
  const read = async () => {
    for (let documentId = documents.shift(); documentId; documentId = documents.shift()) {
      const id = documentId
      const pageIds = pages.filter((page) => page.documentId === id).map((p) => p.pageId)
      const reason = await reader.analyze(id, {
        pageIds,
        passes: ['shapes'],
        priorityPageIds: pageIds,
      })
      if (reason) {
        documents.length = 0
        return void reader.refused(reason)
      }
      while (reader.running(id)) await reader.wait()
    }
  }
  // Each run on its own, as the root started them (`void reader()` each).
  const runs: Promise<void>[] = []
  for (let i = 0; i < (reader.runs ?? INSPECT_READ_RUNS); i++) runs.push(read())
  return runs
}

/**
 * Pick region's pages, each read once per document, page and edge-rules basis: a change of the
 * rules is a new key, so the page is read again. A failed read (null) is not kept, so it is tried
 * again; `prune` drops the reads of closed documents and of old bases.
 */
export function createRegionPageCache<T>() {
  const pages = new Map<
    string,
    { documentId: string; pageId: string; basis: string; read: Promise<T | null> }
  >()
  const key = (documentId: string, pageId: string, basis: string) =>
    `${documentId}|${pageId}|${basis}`
  return {
    key,
    /** The cached read of the page under `basis`, else `read()` cached until it fails. */
    get(
      documentId: string,
      pageId: string,
      basis: string,
      read: () => Promise<T | null>,
    ): Promise<T | null> {
      const at = key(documentId, pageId, basis)
      const known = pages.get(at)
      if (known) return known.read
      const next = read()
        .catch(() => null)
        .then((page) => {
          if (page === null && pages.get(at)?.read === next) pages.delete(at)
          return page
        })
      pages.set(at, { documentId, pageId, basis, read: next })
      return next
    },
    /** Drops every read `keep` refuses. */
    prune(keep: (documentId: string, pageId: string, basis: string) => boolean): void {
      for (const [at, entry] of pages)
        if (!keep(entry.documentId, entry.pageId, entry.basis)) pages.delete(at)
    },
    get size() {
      return pages.size
    },
  }
}
