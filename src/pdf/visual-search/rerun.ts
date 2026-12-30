/**
 * Re-running a saved Visual Search on pages of the open PDF: the matcher runs on those pages only
 * (scope `pages`), and each page's hits become what changed against the counts
 * (`visualSearchPageDelta`). Nothing is written here: the footer's Review changes and
 * `rerun_visual_search` apply the result (`applyVisualSearchChangesMutation`).
 */
import type { PdfDocument } from '../model/document'
import type { VisualHit, VisualPageResult, VisualSearchOptions, VisualTemplate } from './model'
import {
  type VisualSearchChanges,
  staleVisualSearchPages,
  syncVisualSearchDecisions,
  visualSearchPageDelta,
} from './revisions'
import { type PdfVisualSearch, visualTemplateOf } from './saved'
import { VISUAL_MATCHER_VERSION } from '../drawing/visual-match'
import { runVisualSearch as runSetWalk, type VisualSearchSources } from './run'
import { appVisualSearchSources } from './sources'

/** The search job's entry: results stream per page through `onPage`. */
export type VisualSearchRunner = (input: {
  templates: VisualTemplate[]
  options: VisualSearchOptions
  signal?: AbortSignal
  onPage?: (page: VisualPageResult, templateIndex: number) => void
}) => Promise<unknown>

export const VISUAL_SEARCH_UNAVAILABLE =
  'Visual Search matching is not available here (no PDF app), so saved searches cannot run again.'

/**
 * The runner over `SSR-2`'s set walk (`runVisualSearch`, the `pdf.visual-search` job) and the
 * app's sources (`appVisualSearchSources`, read when it runs): a re-run's scope is `pages`, its
 * origin the first of them. Without the app's sources (Node, the headless agent) it refuses rather
 * than report every counted point missing.
 */
export function visualSearchRunner(
  sources: () => VisualSearchSources | null = appVisualSearchSources,
): VisualSearchRunner {
  return async ({ templates, options, signal, onPage }) => {
    const app = sources()
    if (!app) throw new Error(VISUAL_SEARCH_UNAVAILABLE)
    const scope = options.scope
    const documentId =
      scope.kind === 'pages' ? scope.documentPages[0]?.documentId : templates[0]?.source.documentId
    if (!documentId) return
    return runSetWalk(
      {
        templates,
        options,
        origin: { documentId, pageId: null },
        signal: signal ?? new AbortController().signal,
        status: 'Visual Search (re-run)',
        onPage: ({ result, templateIndex }) => onPage?.(result, templateIndex),
      },
      app,
    )
  }
}

/** The default runner (`visualSearchRunner` over the app's sources). */
export const runVisualSearch: VisualSearchRunner = visualSearchRunner()

/** The hits found per page id of the open PDF. */
export type VisualPageHits = ReadonlyMap<string, readonly VisualHit[]>

/**
 * Runs the matcher for `search` on `pageIds` of `document` and returns the hits per page it
 * reported (a page cancelled or not searchable is absent).
 */
export async function searchVisualPages(
  document: PdfDocument,
  search: PdfVisualSearch,
  pageIds: readonly string[],
  { run = runVisualSearch, signal }: { run?: VisualSearchRunner; signal?: AbortSignal } = {},
): Promise<Map<string, readonly VisualHit[]>> {
  const wanted = new Set(pageIds)
  const indexes = document.pages.flatMap((page, index) => (wanted.has(page.id) ? [index] : []))
  const results = new Map<string, readonly VisualHit[]>()
  if (!indexes.length) return results
  await run({
    templates: [visualTemplateOf(search.template)],
    options: {
      ...search.options,
      scope: {
        kind: 'pages',
        documentPages: [{ documentId: document.documentId, pageIndexes: indexes }],
      },
    },
    signal,
    onPage: (page) => {
      if (page.documentId !== document.documentId || page.notSearched) return
      const pageId = document.pages[page.pageIndex]?.id
      if (pageId && wanted.has(pageId)) results.set(pageId, page.hits)
    },
  })
  signal?.throwIfAborted()
  return results
}

/**
 * What the hits of `results` change per page, against the search with hand edits recorded as
 * decisions; the matcher version is saved only when every stale page has hits.
 */
export function visualSearchChangesOf(
  document: PdfDocument,
  search: PdfVisualSearch,
  results: VisualPageHits,
): VisualSearchChanges {
  const synced = syncVisualSearchDecisions(document, search)
  const stale = staleVisualSearchPages(document, synced).map((page) => page.pageId)
  const pages = document.pages
    .filter((page) => results.has(page.id))
    .map((page) => visualSearchPageDelta(document, synced, page.id, results.get(page.id)!))
  const covered = stale.every((pageId) => results.has(pageId))
  return {
    searchId: search.id,
    documentId: document.documentId,
    pages,
    matcherVersion: covered ? VISUAL_MATCHER_VERSION : search.matcherVersion,
  }
}

/**
 * Runs `search` again on `pageIds` of `document` (default: its stale pages) and returns what
 * changed per page searched (`visualSearchChangesOf`).
 */
export async function rerunVisualSearch(
  document: PdfDocument,
  search: PdfVisualSearch,
  {
    pageIds,
    run,
    signal,
  }: { pageIds?: readonly string[]; run?: VisualSearchRunner; signal?: AbortSignal } = {},
): Promise<VisualSearchChanges> {
  const pages = pageIds ?? staleVisualSearchPages(document, search).map((page) => page.pageId)
  const results = await searchVisualPages(document, search, pages, { run, signal })
  return visualSearchChangesOf(document, search, results)
}
