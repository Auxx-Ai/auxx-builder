/**
 * The `pdf.visual-search` job kind: one page matched against one or more templates in a worker of
 * the app's job runner, as the drawing index's `pdf.index-passes` does
 * (`../drawing-index/passes-job.ts`). The set walk (`./run.ts`) reads each page's linework and text
 * on the main thread (pdf.js parses in its own worker, `readLinework` yields between chunks) and
 * sends them here; the matching, the heavy part, runs in the worker (`./search-job.worker.ts`), or
 * in process where no worker runs (unit tests, Node). One result per template comes back, so a
 * legend's rows are searched in one pass over each page.
 *
 * A page the vector matcher cannot search comes back `notSearched` (too dense, no linework), as
 * does every page for a raster template: the walk sends those pages to the raster fallback after
 * the vector pages, on the main thread side, since it renders the page first.
 *
 * Only what is worker-safe is imported: the matchers (`./matchers.ts`) and the types. This module
 * has no worker URL, so the worker bundles it without itself; the registration and the call
 * (`runVisualSearchPage`) are in `./search-job-client.ts`.
 */
import type { PdfPageText } from '../../integrations/pdf'
import type { PageLinework } from '../../integrations/pdf/linework'
import type { JobHandler } from '../../jobs'
import { matchTemplate, type VisualMatchPage } from './matchers'
import type { VisualPageResult, VisualSearchOptions, VisualTemplate } from './model'

/** One page and the templates to find on it. */
export interface VisualSearchJobInput {
  documentId: string
  pageId: string
  /** The page's place in its document's page order, from 0. */
  pageIndex: number
  /** Null when it could not be read: the page is `no-linework`. */
  linework: PageLinework | null
  text: PdfPageText
  templates: VisualTemplate[]
  options: VisualSearchOptions
}

/** One result per template, in the order of `templates`. */
export interface VisualSearchJobOutput {
  results: VisualPageResult[]
}

declare module '../../jobs/types' {
  interface JobKinds {
    'pdf.visual-search': { input: VisualSearchJobInput; output: VisualSearchJobOutput }
  }
}

export const VISUAL_SEARCH_JOB_KIND = 'pdf.visual-search' as const

/** The vector matcher a handler calls (`matchTemplate`; tests pass their own). */
export type VisualVectorMatcher = (
  page: VisualMatchPage & { documentId: string; pageIndex: number },
  template: VisualTemplate,
  options: VisualSearchOptions,
) => VisualPageResult

const abortError = () =>
  Object.assign(new Error('The Visual Search was canceled.'), { name: 'AbortError' })

/** The handler over `match`; progress is per template. */
export function createVisualSearchJob(
  match: VisualVectorMatcher = matchTemplate,
): JobHandler<'pdf.visual-search'> {
  return (input, { signal, progress }) => {
    const { documentId, pageId, pageIndex, linework, text, templates, options } = input
    const results: VisualPageResult[] = []
    for (const [index, template] of templates.entries()) {
      if (signal.aborted) throw abortError()
      const started = performance.now()
      const result: VisualPageResult =
        // A raster template matches only pixels (in the walk).
        linework && template.kind !== 'raster'
          ? match({ linework, text, documentId, pageIndex }, template, options)
          : {
              documentId,
              pageIndex,
              hits: [],
              similar: [],
              notSearched: linework?.tooDense ? 'too-dense' : 'no-linework',
              ms: 0,
            }
      results.push({
        ...result,
        documentId,
        pageIndex,
        pageId,
        hits: result.hits.map((hit) => ({ ...hit, pageId })),
        similar: result.similar.map((group) => ({
          ...group,
          hits: group.hits.map((hit) => ({ ...hit, pageId })),
        })),
        ms: result.ms || performance.now() - started,
      })
      progress(index + 1, templates.length)
    }
    return { results }
  }
}

export const visualSearchJob = createVisualSearchJob()
