/**
 * The drawing index's runs per document: at most one `pdf.index` job per PDF, started by
 * `analyze_document` or when a PDF opens (`opened`: only a drawing set, judged by its title blocks,
 * and once per page load), with its progress and state for `get_index_status`. A request the run
 * going already covers (its pages with its passes) joins it; another extends it: the run is
 * cancelled and started again under the same job over both requests' pages, each page with the
 * passes either asked of it (a page-limited pass stays on its pages), the new pages first; the
 * pages the first run finished are current, so the progress goes on from them. Pages a person is
 * waiting for (`priorityPageIds`, `prioritize`: the sheet on screen, a pressed Stitch's) go ahead
 * of everything else and stay there across an extension, moved up between two pages with nothing
 * stopped. The other callers' order is as it was. The run started on open waits before each page
 * while a PDF view moves (`motion`; PDF rendering performance plan); a run asked for (Analyze, the
 * agent tools, and an open's run they extend) never waits. A document with no file of its own (a
 * project's view, `hasOwnFile`) is never indexed: not on open, and `request` and `analyze` refuse
 * it (its entries would be keyed by the stand-in asset every project's view shares). Its sheets are
 * indexed per sheet file (the intake's queue).
 *
 * **Re-index** (`reindex`: the Drawing index's Re-index, `analyze_document`'s `reindex`) reads pages
 * again that are current: a run going on the document is stopped (and waited for, so a page it was
 * reading writes nothing after), the pages' entries of the passes asked are forgotten (by default
 * every pass stored but the title blocks' `sheet` and the stored `text`: forgetting a page's sheet
 * entry would read the whole PDF's title blocks again and leave every page stale), and a run over
 * them starts, taking over what the stopped run had left to do.
 *
 * A reader closed under a run (`PdfReaderClosedError`: the session swaps a document's reader when the
 * import at open gives it a drawing copy, `retireReader`) does not fail the job: the target is
 * resolved again and the run starts over under the same job, what it finished being current.
 *
 * Created by the drawing index's registration (`registerDrawingIndex`, `../agent/read-entry.ts`,
 * wherever the PDF app is, with or without agents) over the background reader and lent app-wide
 * (`drawingIndexService`, `subscribeDrawingIndexService`), so the PDF app can call `opened`. The job and
 * its readers load on the first run, so the PDF app's chunk takes only this module.
 */
import { isReaderClosed } from '../../integrations/pdf/drawing-reader'
import type { JobRunner } from '../../jobs'
import type { PdfReadTarget } from '../agent/document-reader-core'
import { hasOwnFile, NO_OWN_FILE_MESSAGE } from '../store/project-view-source'
import { type PdfViewMotion, pdfViewMotion } from '../workspace/view-motion'
import type { IndexRunRequest, IndexRunResult } from './analysis'
import { drawingIndexStore, pageIndexKeyOf } from './cache'
import { rememberSetCalloutKeys } from './callout-resolver'
import { ALL_PASSES, type CalloutKey, INDEX_PASSES, type IndexPass } from './passes'
import type { SetRegionEdges } from '../../persistence/set-region-edges'

export type IndexJobState =
  | 'running'
  | 'done'
  | 'cancelled'
  | 'failed'
  | 'not-a-drawing-set'
  | 'no-text-layer'

export interface IndexJobStatus {
  jobId: string
  documentId: string
  state: IndexJobState
  /** Pages finished of `total` (the job's progress). */
  done: number
  total: number
  /**
   * Pages are being computed: false while the run only checks what is current (a PDF indexed
   * already ends without), so a run with nothing to do is not shown as indexing.
   */
  computing: boolean
  /** Started on open (Q3) rather than asked for. */
  auto: boolean
  passes: IndexPass[] | null
  /** ISO 8601. */
  startedAt: string
  finishedAt: string | null
  result: IndexRunResult | null
  error: string | null
  /**
   * What went wrong without failing the run, or null: the store went to memory (its database
   * closed), entries could not be stored, passes of pages failed.
   */
  warning: string | null
  /**
   * What the run is doing (`R2`): `sheets` while it reads the title blocks of every page (the
   * sheet pass, before any page's progress), `pages` once it walks the pages; null before either.
   */
  phase?: 'sheets' | 'pages' | null
  /**
   * The pages this run has finished so far (live while it runs), each with its passes that failed
   * (empty: every pass it ran is current): a caller waiting for some pages reads this rather than
   * waiting for the whole run.
   */
  finished: Record<string, { pass: IndexPass; message: string }[]>
}

/** The run's warning (see `IndexJobStatus.warning`), or null. */
export function runWarning(result: IndexRunResult): string | null {
  const notes: string[] = []
  if (result.storage?.note) notes.push(result.storage.note)
  else if (result.storage?.available === 'session')
    notes.push('The drawing index is kept in memory for this page only.')
  if (result.failed.length)
    notes.push(
      `${result.failed.length} pass${result.failed.length === 1 ? '' : 'es'} of pages could not be read: ${result.failed[0].message}`,
    )
  return notes.length ? notes.join(' ') : null
}

export interface DrawingIndexServiceOptions {
  /** The PDF to index by document id (the background reader's `target`). */
  resolve(documentId: string): Promise<PdfReadTarget | { refusal: string }>
  runner?: JobRunner
  now?: () => Date
  /** What the run started on open waits on (`rest`); default the app's (`pdfViewMotion`). */
  motion?: PdfViewMotion
  /**
   * The sheet numbers of the other PDF members of the document's set, its callouts are resolved
   * against too; read when a run starts (kept for the index view) and when Batch Link reads; in
   * project mode the register's sheets (`registerCalloutKeys`). Absent: none (the document's own
   * only).
   */
  calloutKeys?(documentId: string): Promise<readonly CalloutKey[]>
  /**
   * The edge rules of the document's set (ignored lines, annotation layer names), the regions pass
   * reads with; read when a run starts. Absent or null: none.
   */
  regionEdges?(documentId: string): Promise<SetRegionEdges | null>
  /** The waits before a run whose reader closed starts again, ms; default `CLOSED_READER_WAITS_MS`. */
  closedReaderWaitsMs?: readonly number[]
}

/** The passes Re-index never forgets (see the file comment). */
export const REINDEX_KEEPS: readonly string[] = ['sheet', 'text']

interface Run {
  status: IndexJobStatus
  request: IndexRunRequest
  controller: AbortController
  finished: Promise<void>
}

const isAbort = (error: unknown) =>
  typeof error === 'object' && error !== null && (error as { name?: unknown }).name === 'AbortError'

/**
 * The waits before a run whose reader closed starts again, ms; one try each. The document's store
 * takes the new reader a moment after the old one closes.
 */
export const CLOSED_READER_WAITS_MS = [300, 1500, 5000]

const sameKey = (passes: readonly IndexPass[]) => [...passes].sort().join()

/**
 * The passes `request` runs on page `pageId` (absent passes: every cheap one; the sheet pass always
 * runs), or null: none.
 */
function passesOn(request: IndexRunRequest, pageId: string): readonly IndexPass[] | null {
  const passes =
    request.pagePasses?.[pageId] ??
    (!request.pageIds || request.pageIds.includes(pageId) ? (request.passes ?? INDEX_PASSES) : null)
  return !passes || passes.includes('sheet') ? passes : ['sheet', ...passes]
}

/** Whether `a` runs every pass `b` runs on each of `pageIds` (the document's pages). */
const covers = (pageIds: readonly string[], a: IndexRunRequest, b: IndexRunRequest) =>
  pageIds.every((id) => {
    const wanted = passesOn(b, id)
    const has = passesOn(a, id)
    return !wanted || (!!has && wanted.every((pass) => has.includes(pass)))
  })

/**
 * The run of both `going` and `next` over `pageIds` (the document's pages): each page with the
 * passes either asks of it, so a pass one asks of some pages runs on those only. The passes most
 * pages take are the request's; the others' are per page. `next`'s pages go first.
 */
function mergeRequests(
  pageIds: readonly string[],
  going: IndexRunRequest,
  next: IndexRunRequest,
): IndexRunRequest {
  const each = new Map<string, IndexPass[]>()
  const counts = new Map<string, { passes: IndexPass[]; pages: number }>()
  for (const id of pageIds) {
    const a = passesOn(going, id)
    const b = passesOn(next, id)
    if (!a && !b) continue
    const passes = [...new Set([...(b ?? []), ...(a ?? [])])]
    each.set(id, passes)
    const count = counts.get(sameKey(passes)) ?? { passes, pages: 0 }
    counts.set(sameKey(passes), { ...count, pages: count.pages + 1 })
  }
  let base: IndexPass[] = [...INDEX_PASSES]
  let most = 0
  for (const count of counts.values())
    if (count.pages > most) ({ passes: base, pages: most } = count)
  const pagePasses = Object.fromEntries(
    [...each].filter(([, passes]) => sameKey(passes) !== sameKey(base)),
  )
  const order = [
    ...new Set([...(next.pageIds ?? []), ...(going.pageIds ?? []), ...pageIds]),
  ].filter((id) => each.has(id))
  return {
    ...(each.size < pageIds.length || next.pageIds ? { pageIds: order } : {}),
    ...(sameKey(base) === sameKey(INDEX_PASSES) ? {} : { passes: base }),
    ...(Object.keys(pagePasses).length ? { pagePasses } : {}),
    firstPageId: next.firstPageId ?? going.firstPageId ?? null,
    auto: !!next.auto && !!going.auto,
    ...withPriority(going, next.priorityPageIds),
  }
}

/** `request`'s `priorityPageIds` with `pageIds` ahead of them, as request fields (none: nothing). */
function withPriority(
  request: IndexRunRequest,
  pageIds: readonly string[] = [],
): Pick<IndexRunRequest, 'priorityPageIds'> {
  const all = [...new Set([...pageIds, ...(request.priorityPageIds ?? [])])]
  return all.length ? { priorityPageIds: all } : {}
}

export class DrawingIndexService {
  private readonly runs = new Map<string, Run>()
  private readonly autoStarted = new Set<string>()
  private readonly listeners = new Set<() => void>()
  private nextJob = 1
  constructor(private readonly options: DrawingIndexServiceOptions) {}

  /** Calls `listener` whenever a run starts, advances or ends; returns the unsubscribe. */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => void this.listeners.delete(listener)
  }
  private emit() {
    for (const listener of [...this.listeners]) listener()
  }

  /** The PDF `documentId` as the runs read it (its pages, text and linework), or the refusal. */
  target(documentId: string): Promise<PdfReadTarget | { refusal: string }> {
    return this.options.resolve(documentId)
  }

  /**
   * The set's sheet numbers the callouts of `documentId` are resolved against (LK3): what Batch
   * Link resolves the stored candidates against. Empty on failure.
   */
  async calloutKeys(documentId: string): Promise<readonly CalloutKey[]> {
    try {
      return (await this.options.calloutKeys?.(documentId)) ?? []
    } catch {
      return []
    }
  }

  /** The edge rules of `documentId`'s set as a run reads them; null on failure. */
  async regionEdges(documentId: string): Promise<SetRegionEdges | null> {
    try {
      return (await this.options.regionEdges?.(documentId)) ?? null
    } catch {
      return null
    }
  }

  /** The newest run of `documentId` (running or finished), or null. */
  status(documentId: string): IndexJobStatus | null {
    const run = this.runs.get(documentId)
    return run ? { ...run.status } : null
  }

  /**
   * The job `jobId` (`get_index_status { jobIds }`, C4): the newest run of a document under that
   * id (a run extended keeps its job), or null when no document's newest run has it.
   */
  job(jobId: string): IndexJobStatus | null {
    for (const run of this.runs.values()) if (run.status.jobId === jobId) return { ...run.status }
    return null
  }

  /**
   * The run going on `documentId` that will compute `request` on `pageIds` (its pages with its
   * passes), or null: none is going, or it does not cover them (C4: a reader names the job it
   * waits for, never starts one).
   */
  covering(
    documentId: string,
    request: IndexRunRequest,
    pageIds: readonly string[],
  ): IndexJobStatus | null {
    const run = this.runs.get(documentId)
    if (run?.status.state !== 'running') return null
    return covers(pageIds, run.request, request) ? { ...run.status } : null
  }

  /** Resolves when `documentId` has no run going (tests, a status that waits). */
  async idle(documentId: string): Promise<void> {
    for (;;) {
      const run = this.runs.get(documentId)
      if (!run || run.status.state !== 'running') return
      await run.finished
    }
  }

  /**
   * Moves `pageIds` to the front of the run going on `documentId`, ahead of what was asked before:
   * taken next, once the page it is on ends; nothing is stopped and no page is read twice. Stays
   * across an extension and a reader's restart. False when no run is going.
   */
  prioritize(documentId: string, pageIds: readonly string[]): boolean {
    const run = this.runs.get(documentId)
    if (run?.status.state !== 'running') return false
    run.request = { ...run.request, ...withPriority(run.request, pageIds) }
    return true
  }

  /**
   * Resolves once each of `pageIds` is finished on `documentId`'s run, or no run is going: a caller
   * waiting for some pages does not wait for the rest of a long run.
   */
  async pagesFinished(documentId: string, pageIds: readonly string[]): Promise<void> {
    const settled = () => {
      const status = this.status(documentId)
      return status?.state !== 'running' || pageIds.every((id) => id in status.finished)
    }
    if (settled()) return
    await new Promise<void>((resolve) => {
      const unsubscribe = this.subscribe(() => {
        if (!settled()) return
        unsubscribe()
        resolve()
      })
    })
  }

  /**
   * Re-index (see the file comment): forgets the entries of `pageIds` of `documentId` for `passes`
   * (absent: every pass stored but `REINDEX_KEEPS`) and runs those pages with them again, on-request
   * passes stored before (shapes, spots, regions) too. The run's status, or the refusal.
   */
  async reindex(
    documentId: string,
    pageIds: readonly string[],
    passes?: readonly IndexPass[],
  ): Promise<IndexJobStatus | { refusal: string }> {
    let target: PdfReadTarget | { refusal: string }
    try {
      target = await this.options.resolve(documentId)
    } catch (error) {
      return { refusal: error instanceof Error ? error.message : 'The PDF could not be read.' }
    }
    if ('refusal' in target) return target
    if (!hasOwnFile(target.document)) return { refusal: NO_OWN_FILE_MESSAGE }
    const store = drawingIndexStore()
    if (!store) return { refusal: 'The drawing index is not available here.' }
    const document = target.document
    const keys = pageIds.flatMap((pageId) => {
      const key = pageIndexKeyOf(document, pageId)
      return key ? [{ pageId, key }] : []
    })
    if (!keys.length) return { refusal: 'None of these pages is in the PDF.' }
    const asked = passes?.filter((pass) => !REINDEX_KEEPS.includes(pass)) ?? null
    if (asked && !asked.length) return { refusal: 'Choose a pass to read again.' }
    // Stopped and waited for: a page it was reading would write its entries after they are forgotten.
    const going = this.runs.get(documentId)
    const left = going?.status.state === 'running' ? going : null
    if (left) {
      left.controller.abort()
      await left.finished.catch(() => {})
    }
    const forgotten = new Set<string>()
    for (const { key } of keys)
      for (const pass of await store.forget(key.fileKey, key.sourceIndex, asked, REINDEX_KEEPS))
        forgotten.add(pass)
    const run: IndexPass[] = asked
      ? [...asked]
      : [
          ...new Set<IndexPass>([
            ...INDEX_PASSES,
            ...ALL_PASSES.filter((pass) => pass !== 'sheet' && forgotten.has(pass)),
          ]),
        ]
    const ids = keys.map(({ pageId }) => pageId)
    const request: IndexRunRequest = { pageIds: ids, passes: run, firstPageId: ids[0] }
    if (!left) return this.start(target, request)
    // The stopped run's pages go on after these; the re-indexed ones are not finished any more.
    const all = document.pages.map((page) => page.id)
    const finished = Object.fromEntries(
      Object.entries(left.status.finished).filter(([id]) => !ids.includes(id)),
    )
    const undone = Object.keys(left.status.finished).length - Object.keys(finished).length
    return this.start(target, mergeRequests(all, left.request, request), {
      ...left.status,
      done: Math.max(0, left.status.done - undone),
      finished,
    })
  }

  /** Cancels the run of `documentId`; false when none is going. */
  cancel(documentId: string): boolean {
    const run = this.runs.get(documentId)
    if (!run || run.status.state !== 'running') return false
    run.controller.abort()
    return true
  }

  /**
   * Starts a run over `target` (or joins or extends the one going); returns its status at once.
   * `auto` runs never extend an asked-for run; one extends an auto run going without all its passes
   * (the open of a PDF that Auto-setup indexes for its views), staying auto. A request the run
   * going covers (pages and passes; an asked-for one, a run asked for) joins it.
   */
  analyze(target: PdfReadTarget, request: IndexRunRequest): IndexJobStatus {
    if (!hasOwnFile(target.document)) return this.refuse(target, NO_OWN_FILE_MESSAGE)
    const going = this.runs.get(target.documentId)
    if (going?.status.state !== 'running') return this.start(target, request)
    const pageIds = target.document.pages.map((page) => page.id)
    if (
      (request.auto && !going.request.auto) ||
      ((!going.request.auto || request.auto) && covers(pageIds, going.request, request))
    ) {
      // Joined, not extended: the pages asked for still go first.
      if (request.priorityPageIds) this.prioritize(target.documentId, request.priorityPageIds)
      return { ...going.status }
    }
    const merged = mergeRequests(pageIds, going.request, request)
    // The new run takes over under the same job; the pages finished so far are current, and stay
    // finished where it asks nothing more of them.
    going.controller.abort()
    return this.start(target, merged, {
      ...going.status,
      finished: Object.fromEntries(
        Object.entries(going.status.finished).filter(([id]) =>
          (passesOn(merged, id) ?? []).every((pass) => passesOn(going.request, id)?.includes(pass)),
        ),
      ),
    })
  }

  /**
   * A run refused before it starts (a document with no file of its own): a failed status with the
   * reason, kept as the document's newest so `status` reports it. A run going is left.
   */
  private refuse(target: PdfReadTarget, reason: string): IndexJobStatus {
    const going = this.runs.get(target.documentId)
    if (going?.status.state === 'running') return { ...going.status }
    const at = (this.options.now?.() ?? new Date()).toISOString()
    const status: IndexJobStatus = {
      jobId: `index-${this.nextJob++}`,
      documentId: target.documentId,
      state: 'failed',
      done: 0,
      total: 0,
      computing: false,
      auto: false,
      passes: null,
      startedAt: at,
      finishedAt: at,
      result: null,
      error: reason,
      warning: null,
      phase: null,
      finished: {},
    }
    this.runs.set(target.documentId, {
      status,
      request: {},
      controller: new AbortController(),
      finished: Promise.resolve(),
    })
    this.emit()
    return { ...status }
  }

  /** Starts a run of `request`; `extended`: the status of the run it takes over (its job). */
  private start(
    target: PdfReadTarget,
    request: IndexRunRequest,
    extended?: IndexJobStatus,
    readerRestarts = 0,
  ): IndexJobStatus {
    const now = () => (this.options.now?.() ?? new Date()).toISOString()
    const controller = new AbortController()
    const status: IndexJobStatus = {
      jobId: extended?.jobId ?? `index-${this.nextJob++}`,
      documentId: target.documentId,
      state: 'running',
      done: extended?.done ?? 0,
      total: request.pageIds?.length ?? target.document.pages.length,
      computing: extended?.computing ?? false,
      auto: !!request.auto,
      passes: request.passes ? [...request.passes] : null,
      startedAt: extended?.startedAt ?? now(),
      finishedAt: null,
      result: null,
      error: null,
      warning: null,
      phase: extended?.phase ?? null,
      finished: extended?.finished ?? {},
    }
    const run: Run = { status, request, controller, finished: Promise.resolve() }
    this.runs.set(target.documentId, run)
    const current = () => this.runs.get(target.documentId) === run
    const motion = this.options.motion ?? pdfViewMotion
    run.finished = Promise.all([
      import('./job'),
      this.calloutKeys(target.documentId),
      this.regionEdges(target.documentId),
    ])
      .then(([{ runIndexJob }, setKeys, regionEdges]) => {
        // The run reads no keys (raw callouts); the readers resolve against them.
        rememberSetCalloutKeys(target.documentId, setKeys)
        return runIndexJob(
          target,
          {
            ...request,
            ...(regionEdges ? { regionEdges } : {}),
          },
          {
            signal: controller.signal,
            onProgress: (done, total) => {
              status.done = done
              status.total = total
              // The run reports progress once it found pages to compute.
              status.computing = true
              if (current()) this.emit()
            },
            ...(this.options.runner ? { runner: this.options.runner } : {}),
            ...(request.auto ? { rest: (signal: AbortSignal) => motion.rest(signal) } : {}),
            priority: () => run.request.priorityPageIds ?? [],
            onPage: (pageId, failed) => {
              status.finished = { ...status.finished, [pageId]: failed }
            },
            onPhase: (phase) => {
              status.phase = phase
              if (current()) this.emit()
            },
          },
        )
      })
      .then(
        (result) => {
          status.state =
            result.state === 'not-a-drawing-set' || result.state === 'no-text-layer'
              ? result.state
              : 'done'
          status.result = result
          status.warning = runWarning(result)
          // R2: a run whose pages were all current already reported no progress ("0 of 1").
          if (status.state === 'done') status.done = status.total
          if (result.state === 'no-store') {
            status.state = 'failed'
            status.error = 'The drawing index store is not available.'
          }
        },
        async (error: unknown) => {
          if (
            isReaderClosed(error) &&
            current() &&
            (await this.restarted(target.documentId, run, readerRestarts))
          )
            return
          status.state = isAbort(error) ? 'cancelled' : 'failed'
          status.error = isAbort(error)
            ? null
            : error instanceof Error
              ? error.message
              : String(error)
        },
      )
    void run.finished.finally(() => {
      status.finishedAt = now()
      if (current()) this.emit()
    })
    this.emit()
    return { ...status }
  }

  /**
   * `run`, whose reader closed, started again on the target as it resolves now; false when it
   * cannot be (tries used up, cancelled meanwhile, the document gone).
   */
  private async restarted(documentId: string, run: Run, restarts: number): Promise<boolean> {
    const waitMs = (this.options.closedReaderWaitsMs ?? CLOSED_READER_WAITS_MS)[restarts]
    if (waitMs === undefined) return false
    await new Promise((resolve) => setTimeout(resolve, waitMs))
    if (run.controller.signal.aborted || this.runs.get(documentId) !== run) return false
    let target: PdfReadTarget | { refusal: string }
    try {
      target = await this.options.resolve(documentId)
    } catch {
      return false
    }
    if ('refusal' in target) return false
    this.start(target, run.request, run.status, restarts + 1)
    return true
  }

  /**
   * Starts a run over document `documentId` (or extends the one going), as `analyze`, resolving it
   * first: the Drawing index panel's Analyze. The refusal when it cannot be read, and for a
   * document with no file of its own.
   */
  async request(
    documentId: string,
    request: IndexRunRequest = {},
  ): Promise<IndexJobStatus | { refusal: string }> {
    let target: PdfReadTarget | { refusal: string }
    try {
      target = await this.options.resolve(documentId)
    } catch (error) {
      return { refusal: error instanceof Error ? error.message : 'The PDF could not be read.' }
    }
    if ('refusal' in target) return target
    if (!hasOwnFile(target.document)) return { refusal: NO_OWN_FILE_MESSAGE }
    return this.analyze(target, request)
  }

  /**
   * A PDF was opened (D2, Q3): indexes it in the background, the page in view first, when it is a
   * drawing set. Once per document per page load; a failure is kept in its status, never shown. Not
   * a document with no file of its own (a project's view: its sheet files are indexed by the
   * intake's queue).
   */
  async opened(documentId: string, pageIdInView: string | null = null): Promise<void> {
    if (this.autoStarted.has(documentId)) return
    this.autoStarted.add(documentId)
    let target: PdfReadTarget | { refusal: string }
    try {
      target = await this.options.resolve(documentId)
    } catch {
      target = { refusal: 'unreadable' }
    }
    if ('refusal' in target) {
      // Not readable yet (a PDF still being imported): the next open tries again.
      this.autoStarted.delete(documentId)
      return
    }
    // A view with no file stays started: nothing to index, now or on its next open.
    if (!hasOwnFile(target.document)) return
    this.analyze(target, { auto: true, firstPageId: pageIdInView })
  }

  /** Cancels every run. */
  dispose(): void {
    for (const run of this.runs.values()) run.controller.abort()
    this.listeners.clear()
  }
}

// The app-wide lent service lives apart (`./service-lending.ts`), so readers of it (the set
// tools, reached by the headless quantity sources) do not load this module's view-motion and
// camera store (React).
export {
  drawingIndexService,
  lendDrawingIndexService,
  subscribeDrawingIndexService,
} from './service-lending'
