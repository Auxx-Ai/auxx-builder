/**
 * Visual Search across the set: `runVisualSearch` walks the scope's pages, the page the search
 * started from first, then the set's members in set order and each member's pages in page order, as
 * Set search does (`../panel/set-search.ts`), with earlier revisions left out (`keepPage`). Each
 * page's linework and text are read on the main thread through the drawing readers
 * (`PdfReadTarget`: the open PDF, another tab's, or a closed member read from the library), and
 * matched in the `pdf.visual-search` job (`./search-job.ts`) while the next page is read. Every
 * page's result is handed on as it comes (`onPage`), placed in the drawing index's views
 * (`./scope.ts`); a cancel stops before the next page.
 *
 * Members not indexed yet are indexed in the background first (Auto-setup's AS8: the views pass,
 * the page searched first): their pages are matched meanwhile and handed on with `scopePending`,
 * and handed on again once their index is read (up to `PDF_VISUAL_SEARCH.job.indexWaitMs`).
 *
 * The UI's results store, the agent's `find_symbols` and a legend's batch (several templates in one
 * walk) call it alike. The progress shows in the status bar (`./progress.ts`).
 */
import { PDF_VISUAL_SEARCH } from '../../config/pdf-policy'
import type { PdfPageText } from '../../integrations/pdf'
import type { PageLinework } from '../../integrations/pdf/linework'
import type { JobRunner } from '../../jobs'
import type { SetDiscipline } from '../../persistence/set-disciplines'
import type { PdfReadTarget } from '../agent/document-reader-core'
import type { DocumentIndex, IndexedSheet } from '../drawing-index/index-view'
import type { PdfDocument } from '../model/document'
import { boxRasterTemplate, type RasterPageSource, searchRasterPage } from './matchers'
import type {
  VisualPageResult,
  VisualSearchOptions,
  VisualSearchRun,
  VisualTemplate,
} from './model'
import { startVisualSearchProgress } from './progress'
import { classifyPageResult, type PlanTwins, planTwins, type ScopeSheet } from './scope'
import { runVisualSearchPage } from './search-job-client'
import { hitThumbnails } from './thumbnails'
import type { VisualSearchJobInput, VisualSearchJobOutput } from './search-job'

/** A PDF member of the set, in set order. */
export interface VisualSearchMember {
  documentId: string
  name: string
  /** The member's discipline (`ProjectMember.discipline`), used when its sheets have none. */
  discipline?: SetDiscipline | null
}

/** Where the search reads from (`appVisualSearchSources` in the app; fakes in tests). */
export interface VisualSearchSources {
  /** The PDF to read, as the drawing readers read it, or the refusal. */
  target(documentId: string): Promise<PdfReadTarget | { refusal: string }>
  /** The document's stored drawing index; null when there is no store. */
  index(document: PdfDocument, signal: AbortSignal): Promise<DocumentIndex | null>
  /**
   * Indexes the document's views in the background (`AS8`), `firstPageId` first; resolves when
   * the run ends. Absent: pages not indexed count everywhere.
   */
  indexInBackground?(documentId: string, firstPageId: string | null): Promise<void>
  /**
   * The document's pages rendered in gray (by their place in the page order), for the raster
   * fallback of pages the vector matcher could not search and for raster templates; null or absent:
   * those pages stay not searched.
   */
  rasterPages?(target: PdfReadTarget): Promise<RasterPageSource | null>
  /** Matches one page (default the `pdf.visual-search` job on the app's runner). */
  matchPage?(input: VisualSearchJobInput, signal: AbortSignal): Promise<VisualSearchJobOutput>
  runner?: JobRunner
}

/** One page's result for one template. */
export interface VisualSearchPageEvent {
  /** Index into the request's `templates`. */
  templateIndex: number
  result: VisualPageResult
  member: { documentId: string; name: string }
  /**
   * With `request.thumbnails`: the page's segments around each hit (`./thumbnails.ts`), from the
   * linework the walk read; absent for pages without linework (raster, not read).
   */
  thumbnails?: ReadonlyMap<string, readonly number[]>
}

export interface VisualSearchRequest {
  templates: readonly VisualTemplate[]
  options: VisualSearchOptions
  /** The PDF and page the search starts from: that page is searched first. */
  origin: { documentId: string; pageId: string | null }
  /**
   * The set's PDF members in set order, for `scope: set` (P7: the document alone when it is in
   * no set, or when absent).
   */
  members?: readonly VisualSearchMember[]
  /** Whether a page is searched (earlier revisions left out); default every page. */
  keepPage?: (documentId: string, pageId: string) => boolean
  signal: AbortSignal
  /** Each page's result per template, placed in its views; a page may come again (`scopePending`). */
  onPage?: (event: VisualSearchPageEvent) => void
  /** Pages searched of all. */
  onProgress?: (done: number, total: number) => void
  /** The status bar's label; false: not shown there (default "Visual Search"). */
  status?: string | false
  /** Pictures of the hits for the results tree, at most this many segments each; absent: none. */
  thumbnails?: number
  /**
   * Hits on pages whose views are not indexed are `scopePending` even with no background index
   * run (the agent's `find_symbols`, C4: it starts none, and names the pages in `needsIndex`).
   */
  unindexedPending?: boolean
}

export interface VisualSearchOutcome {
  /** One run per template, in the order of `templates`, `done`. */
  runs: VisualSearchRun[]
  /** Members that could not be read, with the reason. */
  failed: { documentId: string; name: string; reason: string }[]
  ms: number
}

/** A page of the walk. */
interface WalkPage {
  member: VisualSearchMember
  pageId: string
  /** Its place in the member's page order. */
  pageIndex: number
}

/** A member as the walk holds it. */
interface WalkMember {
  member: VisualSearchMember
  target: PdfReadTarget
  index: DocumentIndex | null
  /** Its background index run (`indexInBackground`), when one was started. */
  indexing: Promise<void> | null
}

const sheetOf = (index: DocumentIndex | null, pageId: string): IndexedSheet | null =>
  index?.sheets?.find((sheet) => sheet.pageId === pageId) ?? null

/** Whether the page's views are in the index (its sheet read with its views). */
const indexedPage = (index: DocumentIndex | null, pageId: string) => !!sheetOf(index, pageId)?.views

const abortError = () =>
  Object.assign(new Error('The Visual Search was canceled.'), { name: 'AbortError' })

const messageOf = (error: unknown) =>
  error instanceof Error && error.message ? error.message : String(error)

const isAbort = (error: unknown) => (error as { name?: unknown } | null)?.name === 'AbortError'

/** Pages of `document` by place in its page order. */
const pageIds = (document: PdfDocument, indexes?: readonly number[]) =>
  (indexes ?? document.pages.map((_, i) => i)).flatMap((i) => {
    const page = document.pages[i]
    return page ? [{ pageId: page.id, pageIndex: i }] : []
  })

/** Searches the request's scope; see the module comment. Rejects with an `AbortError` on cancel. */
export async function runVisualSearch(
  request: VisualSearchRequest,
  sources: VisualSearchSources,
): Promise<VisualSearchOutcome> {
  const started = performance.now()
  const { templates, options, origin, signal, keepPage } = request
  if (signal.aborted) throw abortError()
  const runs: VisualSearchRun[] = templates.map((template) => ({
    template,
    options,
    pages: [],
    done: false,
    progress: { done: 0, total: 0 },
  }))
  const failed: VisualSearchOutcome['failed'] = []
  if (!templates.length) return { runs: finish(runs), failed, ms: 0 }

  // ── The members of the scope and their pages ──────────────────────────────────────────────
  const scope = options.scope
  const originMember: VisualSearchMember = request.members?.find(
    (member) => member.documentId === origin.documentId,
  ) ?? { documentId: origin.documentId, name: origin.documentId }
  const asked: { member: VisualSearchMember; pageIndexes?: number[] }[] =
    scope.kind === 'set'
      ? (request.members?.length ? request.members : [originMember]).map((member) => ({ member }))
      : scope.kind === 'pages'
        ? scope.documentPages.map((pages) => ({
            member: request.members?.find((member) => member.documentId === pages.documentId) ?? {
              documentId: pages.documentId,
              name: pages.documentId,
            },
            pageIndexes: pages.pageIndexes,
          }))
        : [{ member: originMember }]

  const members = new Map<string, WalkMember>()
  for (const { member } of asked) {
    if (members.has(member.documentId)) continue
    if (signal.aborted) throw abortError()
    let target: PdfReadTarget | { refusal: string }
    try {
      target = await sources.target(member.documentId)
    } catch (error) {
      target = { refusal: messageOf(error) }
    }
    if ('refusal' in target) {
      failed.push({ documentId: member.documentId, name: member.name, reason: target.refusal })
      continue
    }
    const index = await sources.index(target.document, signal).catch(() => null)
    if (signal.aborted) throw abortError()
    members.set(member.documentId, {
      member: {
        ...member,
        name: member.name === member.documentId ? target.document.name : member.name,
      },
      target,
      index,
      indexing: null,
    })
  }

  const disciplines = options.disciplines?.length ? new Set(options.disciplines) : null
  const walk: WalkPage[] = []
  const walked = new Set<string>()
  for (const { member, pageIndexes } of asked) {
    const held = members.get(member.documentId)
    if (!held) continue
    const { document } = held.target
    const pages =
      scope.kind === 'page'
        ? pageIds(document).filter(
            (page) => page.pageId === (origin.pageId ?? document.pages[0]?.id),
          )
        : pageIds(document, pageIndexes)
    for (const page of pages) {
      if (keepPage && !keepPage(member.documentId, page.pageId)) continue
      if (disciplines) {
        const discipline = sheetOf(held.index, page.pageId)?.discipline ?? held.member.discipline
        // A page whose discipline is not known is searched.
        if (discipline && !disciplines.has(discipline)) continue
      }
      const key = `${member.documentId}|${page.pageId}`
      if (walked.has(key)) continue
      walked.add(key)
      walk.push({ member: held.member, ...page })
    }
  }
  // The page the search started from first.
  const first = walk.findIndex(
    (page) => page.member.documentId === origin.documentId && page.pageId === origin.pageId,
  )
  if (first > 0) walk.unshift(...walk.splice(first, 1))

  // Members with pages not indexed: indexed in the background, the first page walked first.
  if (sources.indexInBackground)
    for (const held of members.values()) {
      const unindexed = walk.find(
        (page) =>
          page.member.documentId === held.member.documentId &&
          !indexedPage(held.index, page.pageId),
      )
      if (unindexed)
        held.indexing = sources
          .indexInBackground(held.member.documentId, unindexed.pageId)
          .catch(() => {})
    }

  let twins: PlanTwins = planTwins(scopeSheets(walk, members))

  // ── The walk ──────────────────────────────────────────────────────────────────────────────
  const total = walk.length
  for (const run of runs) run.progress.total = total
  let done = 0
  /** Counted hits so far, every template (for the status bar). */
  const found = () =>
    runs.reduce(
      (sum, run) =>
        sum + run.pages.reduce((n, page) => n + page.hits.filter((hit) => !hit.excluded).length, 0),
      0,
    )
  const controller = new AbortController()
  const onAbort = () => controller.abort(signal.reason)
  signal.addEventListener('abort', onAbort, { once: true })
  const status =
    request.status === false
      ? null
      : startVisualSearchProgress(request.status ?? 'Visual Search', total, () =>
          controller.abort(abortError()),
        )
  /** The matcher's own results by page key, per template: classified again when the index comes. */
  const raw = new Map<string, { page: WalkPage; results: VisualPageResult[] }>()
  /** The hits' pictures by page key (`request.thumbnails`). */
  const pictures = new Map<string, ReadonlyMap<string, readonly number[]>>()

  const emit = (page: WalkPage, results: readonly VisualPageResult[]) => {
    const held = members.get(page.member.documentId)!
    const sheet = sheetOf(held.index, page.pageId)
    const pending = (!!held.indexing || !!request.unindexedPending) && !sheet?.views
    for (const [templateIndex, result] of results.entries()) {
      const classified = classifyPageResult(result, {
        options,
        sheet,
        twins,
        pending,
      })
      const pages = runs[templateIndex].pages
      const at = pages.findIndex(
        (item) => item.documentId === result.documentId && item.pageId === result.pageId,
      )
      if (at >= 0) pages[at] = classified
      else pages.push(classified)
      const thumbnails = pictures.get(`${page.member.documentId}|${page.pageId}`)
      request.onPage?.({
        templateIndex,
        result: classified,
        member: { documentId: held.member.documentId, name: held.member.name },
        ...(thumbnails ? { thumbnails } : {}),
      })
    }
  }

  const matchPage =
    sources.matchPage ??
    ((input: VisualSearchJobInput, jobSignal: AbortSignal) =>
      runVisualSearchPage(input, {
        signal: jobSignal,
        ...(sources.runner ? { runner: sources.runner } : {}),
      }))

  const searchPage = async (page: WalkPage, data: PageData) => {
    const { documentId } = page.member
    const input: VisualSearchJobInput = {
      documentId,
      pageId: page.pageId,
      pageIndex: page.pageIndex,
      linework: data.linework,
      text: data.text,
      templates: [...templates],
      options,
    }
    const { results } = await matchPage(input, controller.signal)
    if (request.thumbnails && data.linework) {
      const hits = results.flatMap((result) => [
        ...result.hits,
        ...result.similar.flatMap((group) => group.hits),
      ])
      if (hits.length)
        pictures.set(
          `${documentId}|${page.pageId}`,
          hitThumbnails(data.linework, hits, request.thumbnails),
        )
    }
    settle(page, results)
    // Not searched by geometry, or a raster template: the raster fallback after the vector pages.
    const raster = results.flatMap((result, i) =>
      result.notSearched || templates[i].kind === 'raster' ? [i] : [],
    )
    if (raster.length && sources.rasterPages) rasterQueue.push({ page, templateIndexes: raster })
  }

  /** A page's results named with the page (whichever matcher gave them), kept and handed on. */
  const settle = (page: WalkPage, results: readonly VisualPageResult[]) => {
    const named = results.map((result) => ({
      ...result,
      documentId: page.member.documentId,
      pageIndex: page.pageIndex,
      pageId: page.pageId,
      hits: result.hits.map((hit) => ({ ...hit, pageId: page.pageId })),
      similar: result.similar.map((group) => ({
        ...group,
        hits: group.hits.map((hit) => ({ ...hit, pageId: page.pageId })),
      })),
    }))
    raw.set(`${page.member.documentId}|${page.pageId}`, { page, results: named })
    emit(page, named)
  }

  /** Pages for the raster fallback, searched once the vector pages are done. */
  const rasterQueue: { page: WalkPage; templateIndexes: number[] }[] = []
  const rasterSources = new Map<string, Promise<RasterPageSource | null>>()
  const rasterSourceOf = (documentId: string) => {
    let pending = rasterSources.get(documentId)
    if (!pending) {
      const held = members.get(documentId)
      pending =
        held && sources.rasterPages
          ? sources.rasterPages(held.target).catch(() => null)
          : Promise.resolve(null)
      rasterSources.set(documentId, pending)
    }
    return pending
  }
  /**
   * The template each raster page is searched for: a vector template boxed again on its own page
   * in gray when that page is in the scope (`boxRasterTemplate`: the drawing as the page draws
   * it), else the template as it is.
   */
  const rasterTemplates = new Map<number, Promise<VisualTemplate>>()
  const rasterTemplateOf = (index: number) => {
    let pending = rasterTemplates.get(index)
    if (!pending) {
      const template = templates[index]
      const { documentId, pageIndex, boxMm } = template.source
      pending =
        template.kind === 'vector' && documentId && members.has(documentId)
          ? rasterSourceOf(documentId)
              .then((source) =>
                source ? boxRasterTemplate(source, documentId, pageIndex, boxMm) : null,
              )
              .then(
                (boxed) => boxed ?? template,
                () => template,
              )
          : Promise.resolve(template)
      rasterTemplates.set(index, pending)
    }
    return pending
  }
  const searchRaster = async (page: WalkPage, templateIndexes: readonly number[]) => {
    const source = await rasterSourceOf(page.member.documentId)
    if (!source) return
    const key = `${page.member.documentId}|${page.pageId}`
    const results = [...(raw.get(key)?.results ?? [])]
    for (const index of templateIndexes) {
      if (controller.signal.aborted) throw abortError()
      results[index] = await searchRasterPage(
        source,
        await rasterTemplateOf(index),
        options,
        { documentId: page.member.documentId, pageIndex: page.pageIndex },
        controller.signal,
      )
    }
    settle(page, results)
  }

  try {
    const inFlight = new Set<Promise<void>>()
    let error: unknown = null
    for (const page of walk) {
      if (controller.signal.aborted) throw abortError()
      if (error) break
      const data = await readPage(
        members.get(page.member.documentId)!.target,
        page.pageId,
        controller.signal,
      )
      if (controller.signal.aborted) throw abortError()
      const job: Promise<void> = searchPage(page, data)
        .catch((caught: unknown) => {
          error ??= caught
        })
        .finally(() => {
          inFlight.delete(job)
          done++
          for (const run of runs) run.progress.done = done
          request.onProgress?.(done, total)
          status?.update(done, total, found())
        })
      inFlight.add(job)
      if (inFlight.size >= PDF_VISUAL_SEARCH.job.pagesInFlight) await Promise.race(inFlight)
    }
    await Promise.all(inFlight)
    if (controller.signal.aborted) throw abortError()
    if (error) throw error

    // ── The raster fallback, one page at a time after the vector pages (seconds a page) ─
    if (rasterQueue.length) {
      const all = total + rasterQueue.length
      for (const { page, templateIndexes } of rasterQueue) {
        if (controller.signal.aborted) throw abortError()
        await searchRaster(page, templateIndexes)
        done++
        for (const run of runs) run.progress = { done, total: all }
        request.onProgress?.(done, all)
        status?.update(done, all, found())
      }
    }

    // ── Pages placed before their member was indexed: placed again ──────────────────────────
    const waiting = [...members.values()].filter((held) => held.indexing)
    if (waiting.length) {
      await Promise.race([
        Promise.all(waiting.map((held) => held.indexing)),
        new Promise<void>((resolve) => setTimeout(resolve, PDF_VISUAL_SEARCH.job.indexWaitMs)),
        new Promise<void>((resolve) =>
          controller.signal.addEventListener('abort', () => resolve(), { once: true }),
        ),
      ])
      if (controller.signal.aborted) throw abortError()
      for (const held of waiting) {
        held.index = await sources
          .index(held.target.document, controller.signal)
          .catch(() => held.index)
        held.indexing = null
      }
      twins = planTwins(scopeSheets(walk, members))
      for (const { page, results } of raw.values()) {
        const before = runs.map((run) =>
          run.pages.find(
            (item) => item.documentId === page.member.documentId && item.pageId === page.pageId,
          ),
        )
        const held = members.get(page.member.documentId)!
        const again = results.map((result) =>
          classifyPageResult(result, { options, sheet: sheetOf(held.index, page.pageId), twins }),
        )
        if (again.some((result, i) => scopeSignature(result) !== scopeSignature(before[i])))
          emit(page, results)
      }
    }
  } catch (caught) {
    if (signal.aborted || controller.signal.aborted || isAbort(caught)) throw abortError()
    throw caught
  } finally {
    signal.removeEventListener('abort', onAbort)
    status?.end()
  }
  return { runs: finish(runs), failed, ms: performance.now() - started }
}

/** One page as it is sent to the matcher. */
export interface PageData {
  linework: PageLinework | null
  text: PdfPageText
}

/** The page's linework (null when it cannot be read) and text runs, as the walk reads them. */
export async function readPage(
  target: PdfReadTarget,
  pageId: string,
  signal: AbortSignal,
): Promise<PageData> {
  const page = target.document.pages.find((item) => item.id === pageId)!
  const [linework, text] = await Promise.all([
    // Through the page's content: a project's pages are drawn from their sheet files.
    target
      .contentOf(pageId)
      .then(({ reader, sourceIndex }) =>
        reader.linework(
          sourceIndex,
          signal,
          PDF_VISUAL_SEARCH.job.lineworkPaths ? { paths: true } : {},
        ),
      )
      .catch((error: unknown) => {
        if (signal.aborted) throw abortError()
        void error
        return null
      }),
    target.pageText(pageId).catch(() => null),
  ])
  return { linework, text: text ?? { pageIndex: page.sourceIndex, runs: [] } }
}

/** The walk's pages with their sheets from the index, for the enlarged plans' twins. */
function scopeSheets(
  walk: readonly WalkPage[],
  members: ReadonlyMap<string, WalkMember>,
): ScopeSheet[] {
  return walk.map((page) => ({
    documentId: page.member.documentId,
    pageId: page.pageId,
    sheet: sheetOf(members.get(page.member.documentId)?.index ?? null, page.pageId),
  }))
}

/** What the scope decided of a page (to tell whether placing it again changed it). */
const scopeSignature = (result: VisualPageResult | undefined): string =>
  result
    ? [
        result.scopePending ? 'p' : '',
        ...result.hits.map(
          (hit) =>
            `${hit.id}:${hit.band}:${hit.excluded ?? ''}:${(hit.notes ?? []).join(',')}:${hit.view?.title ?? ''}`,
        ),
        ...result.similar.map((group) => `${group.id}:${group.hits.length}`),
      ].join('|')
    : ''

const finish = (runs: VisualSearchRun[]): VisualSearchRun[] =>
  runs.map((run) => ({ ...run, done: true }))
