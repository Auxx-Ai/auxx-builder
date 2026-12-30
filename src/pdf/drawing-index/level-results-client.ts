/**
 * The page's side of the level results: one session of the engine in `./level-results.ts`, used by
 * the settings page's review (`../level-review-entry.ts`) and by the Drawing index
 * (`./use-level-results.ts`).
 *
 * **One worker per window,** shared by every session, one job at a time, kept while idle for
 * `LEVEL_RESULTS.idleMs` so what it has read stays read. A page whose store a worker cannot reach
 * (memory for the page, a store given by a test) or a worker that will not load runs the same engine
 * in process.
 *
 * **Nothing here holds the thread:** what the worker needs goes field by field and only when a field
 * changed (`project.sheets` keeps its identity through a draft's edits), a long array in slices with
 * a task each; what comes back is parsed part by part, giving way between them, and the lookups are
 * made from the parts: no index is cloned on either side.
 */
import { JOBS } from '../../config/jobs-policy'
import { browserJobRunner, JOB_WORKER_ERROR, JobRegistry, type JobRunner } from '../../jobs'
import {
  browserDrawingIndexStore,
  type DrawingIndexStore,
} from '../../persistence/drawing-index-store'
import type { LevelReviewPatch } from '../../persistence/level-review-patch'
import type { ProjectDocument } from '../../persistence/project-document'
import type { SetFinding } from '../../persistence/set-findings'
import type { LevelReviewAction, LevelReviewRefusal } from '../../ui/level-review-port'
import type { PdfDocument } from '../model/document'
import type { IndexCheck } from './elements'
import type { DocumentIndex, IndexedView } from './index-view'
import type { LevelEvidence, LevelList, LevelView, ListedLevel } from './level-list'
import type { LevelReviewExtras } from './level-review'
import {
  createLevelEngine,
  indexablePdf,
  LEVEL_RESULTS,
  LEVEL_RESULTS_JOB,
  type LevelAspects,
  type LevelHead,
  type LevelResultPart,
  type LevelResultsHeader,
  type LevelResultsInput,
  type LevelResultsOutput,
  type LevelResultsWants,
  type LevelViewRow,
} from './level-results'
import type { ProjectGrid } from './project-grid'
import { RUN_REFRESH_MS } from './serial-reads'
import type { ViewFit, ViewFitIndex } from './view-fits'

/** Where the engine runs. */
interface LevelEnginePort {
  run(input: LevelResultsInput): Promise<LevelResultsOutput>
}

/** What a session works out: plain data, made on this thread from what the worker sent. */
export interface LevelResults {
  list: LevelList
  fits: ViewFitIndex
  checks: IndexCheck[]
  /** The settings page's; null for the Drawing index. */
  extras: LevelReviewExtras | null
}

export interface LevelResultsInputs {
  project: ProjectDocument | null
  aspects: LevelAspects
  /** The findings shown, when not the project's (the Drawing index follows them itself). */
  findings?: readonly SetFinding[]
  pdfs?: readonly PdfDocument[]
  /** PDFs the review's findings name besides `pdfs`. */
  followedPdfs?: readonly PdfDocument[]
}

export interface LevelResultsSession {
  update(inputs: LevelResultsInputs): void
  /** Everything read again (a run ended, it may have written from another view of the store). */
  refresh(): void
  /** The action on the project as last given, once what is pending has gone. */
  run(action: LevelReviewAction): Promise<LevelReviewPatch | LevelReviewRefusal>
  close(): void
}

let runner: JobRunner | null = null

/** The window's one worker. */
function workerPort(): LevelEnginePort {
  if (!runner) {
    const registry = new JobRegistry()
    registry.register(LEVEL_RESULTS_JOB, {
      worker: () =>
        new Worker(new URL('./level-results.worker.ts', import.meta.url), {
          type: 'module',
          name: 'pdf-level-results',
        }),
      handler: () => {
        const engine = createLevelEngine(browserDrawingIndexStore)
        return (input) => engine.handle(input)
      },
    })
    runner = browserJobRunner({
      registry,
      maxWorkers: 1,
      idleMs: Math.max(JOBS.idleMs, LEVEL_RESULTS.idleMs),
    })
  }
  const jobs = runner
  return { run: (input) => jobs.run(LEVEL_RESULTS_JOB, input) }
}

const inProcessEngines = new WeakMap<DrawingIndexStore, LevelEnginePort>()

/** The engine on this thread, one per store. */
function inProcessPort(store: DrawingIndexStore): LevelEnginePort {
  let port = inProcessEngines.get(store)
  if (!port) {
    const engine = createLevelEngine(() => store)
    port = { run: (input) => engine.handle(input) }
    inProcessEngines.set(store, port)
  }
  return port
}

/** A worker reaches this store: the page's own database, in a browser with workers. */
export function levelResultsInWorker(store: DrawingIndexStore): boolean {
  return (
    typeof Worker === 'function' &&
    store === browserDrawingIndexStore() &&
    store.available !== 'session'
  )
}

/** Gives the thread back once a part has held it this long, ms. */
const BREATHE_AFTER_MS = 8

const breathe = () => new Promise<void>((resolve) => setTimeout(resolve))

const LOST = Symbol('lost')

const decoder = new TextDecoder()

let nextSession = 1

export function openLevelResults(options: {
  store: DrawingIndexStore
  wants: LevelResultsWants
  /** Read the project's register sheets. */
  sheets: boolean
  onResults(results: LevelResults): void
}): LevelResultsSession {
  const { store, wants, sheets, onResults } = options
  const id = `s${nextSession++}`
  let port: LevelEnginePort | null = null
  let opened = false
  let closed = false
  let inputs: LevelResultsInputs | null = null
  let sentProject: Record<string, unknown> = {}
  let sentValues: Record<string, unknown> = {}
  let written: Set<string> | null = null
  let files = new Set<string>()
  const parts = new Map<string, unknown>()
  let tail: Promise<unknown> = Promise.resolve()
  let computeWaiting = false

  const portOf = async () => {
    if (port) return port
    await store.ready
    port = levelResultsInWorker(store) ? workerPort() : inProcessPort(store)
    return port
  }
  const reset = () => {
    opened = false
    sentProject = {}
    sentValues = {}
    written = null
    parts.clear()
  }
  /** One job; a session the engine no longer holds throws `LOST`. */
  const call = async (input: LevelResultsInput) => {
    const output = await (await portOf()).run(input)
    if ('lost' in output) throw LOST
    return output
  }

  const put = async (into: 'project' | 'value', field: string, value: unknown): Promise<void> => {
    if (Array.isArray(value) && value.length > LEVEL_RESULTS.sliceItems) {
      for (let start = 0; start < value.length; start += LEVEL_RESULTS.sliceItems)
        await call({
          op: 'put',
          session: id,
          into,
          field,
          value: value.slice(start, start + LEVEL_RESULTS.sliceItems),
          slice: { start, total: value.length },
        })
      return
    }
    await call({ op: 'put', session: id, into, field, value })
  }

  /** What changed goes, field by field. */
  const flush = async () => {
    if (!opened) {
      await call({ op: 'open', session: id, wants, sheets })
      opened = true
    }
    const now = inputs as LevelResultsInputs
    const project = (now.project ?? {}) as unknown as Record<string, unknown>
    for (const field of new Set([...Object.keys(project), ...Object.keys(sentProject)])) {
      if (project[field] === sentProject[field]) continue
      await put('project', field, project[field])
      sentProject[field] = project[field]
    }
    const values: Record<string, unknown> = { aspects: now.aspects, findings: now.findings }
    if (now.pdfs) values.pdfs = now.pdfs
    if (now.followedPdfs) values.followedPdfs = now.followedPdfs
    for (const [field, value] of Object.entries(values)) {
      if (value === sentValues[field]) continue
      const plain =
        field === 'pdfs' || field === 'followedPdfs'
          ? (value as PdfDocument[]).map(indexablePdf)
          : value
      await put('value', field, plain)
      sentValues[field] = value
    }
  }

  /** The parts as they now stand: changed ones parsed one at a time. */
  const absorb = async (fresh: readonly LevelResultPart[]) => {
    let since = performance.now()
    const keep = new Set<string>()
    for (const { key, bytes } of fresh) {
      keep.add(key)
      if (!bytes) continue
      parts.set(key, parsedLevelPart(key, bytes))
      if (performance.now() - since > BREATHE_AFTER_MS) {
        await breathe()
        since = performance.now()
      }
    }
    for (const key of [...parts.keys()]) if (!keep.has(key)) parts.delete(key)
    return fresh.map((part) => part.key)
  }

  const compute = async () => {
    for (;;) {
      const changed = written
      written = new Set()
      try {
        await flush()
        const output = await call({
          op: 'compute',
          session: id,
          written: changed && [...changed],
        })
        if (!('parts' in output)) return
        files = new Set(output.files)
        if (closed || !output.parts.length) return
        const order = await absorb(output.parts)
        if (!closed) onResults(levelResultsOf(parts, order))
        return
      } catch (error) {
        if (error === LOST) {
          reset()
          continue
        }
        written = null
        // A worker that will not load: the same engine here, from the start.
        if (
          (error as { name?: unknown } | null)?.name === JOB_WORKER_ERROR &&
          port !== inProcessPort(store)
        ) {
          port = inProcessPort(store)
          reset()
          continue
        }
        throw error
      }
    }
  }

  const enqueue = <T>(step: () => Promise<T>): Promise<T> => {
    const done = tail.then(step)
    tail = done.catch(() => {})
    return done
  }
  const request = () => {
    if (closed || computeWaiting || !inputs) return
    computeWaiting = true
    void enqueue(async () => {
      computeWaiting = false
      if (!closed) await compute()
    }).catch(() => {})
  }

  let timer: ReturnType<typeof setTimeout> | null = null
  let lastRead = 0
  const stop = store.subscribe(({ assetId }) => {
    if (assetId && files.size && !files.has(assetId)) return
    if (!assetId) written = null
    else written?.add(assetId)
    if (timer) return
    timer = setTimeout(
      () => {
        timer = null
        lastRead = Date.now()
        request()
      },
      Math.max(0, lastRead + RUN_REFRESH_MS - Date.now()),
    )
  })

  return {
    update(next) {
      if (
        inputs &&
        inputs.project === next.project &&
        inputs.aspects === next.aspects &&
        inputs.findings === next.findings &&
        inputs.pdfs === next.pdfs &&
        inputs.followedPdfs === next.followedPdfs
      )
        return
      inputs = next
      request()
    },
    refresh() {
      written = null
      request()
    },
    run(action) {
      return enqueue(async () => {
        for (;;) {
          try {
            await flush()
            const output = await call({ op: 'action', session: id, action })
            if ('patch' in output) return output.patch
            if ('refusal' in output) return output
            return { refusal: 'That could not be worked out.' }
          } catch (error) {
            if (error !== LOST) throw error
            // The worker ended idle: it reads again, then this.
            reset()
            await compute()
          }
        }
      })
    },
    close() {
      closed = true
      stop()
      if (timer) clearTimeout(timer)
      void enqueue(async () => {
        if (opened) await call({ op: 'close', session: id })
      }).catch(() => {})
    },
  }
}

/** One part as this side keeps it. */
export function parsedLevelPart(key: string, bytes: Uint8Array): unknown {
  const value = JSON.parse(decoder.decode(bytes)) as unknown
  return key.startsWith('v:')
    ? (value as LevelViewRow[]).map(({ row, ...view }) => [row, view] as const)
    : value
}

/** The results from the parts, in `order`: made from what they hold, no index touched. */
export function levelResultsOf(
  parts: ReadonlyMap<string, unknown>,
  order: readonly string[],
): LevelResults {
  const header = parts.get('header') as LevelResultsHeader
  const rows = new Map<number, LevelView>()
  const byKey = new Map<string, LevelView>()
  const fits: ViewFit[] = []
  const checks: IndexCheck[] = []
  for (const key of order) {
    if (key.startsWith('v:'))
      for (const [row, view] of parts.get(key) as (readonly [number, LevelView])[]) {
        rows.set(row, view)
        byKey.set(view.key, view)
      }
    else if (key.startsWith('f:')) for (const fit of parts.get(key) as ViewFit[]) fits.push(fit)
    else if (key.startsWith('c:'))
      for (const check of parts.get(key) as IndexCheck[]) checks.push(check)
  }
  const level = ({ viewRows, evidenceParts, ...rest }: LevelHead): ListedLevel => ({
    ...rest,
    views: viewRows.map((row) => rows.get(row) as LevelView),
    ...(evidenceParts && {
      evidence: evidenceParts.flatMap((key) => parts.get(key) as LevelEvidence[]),
    }),
  })
  return {
    list: {
      levels: header.levels.map(level),
      unplaced: header.unplaced.map((row) => rows.get(row) as LevelView),
      rejected: header.rejected.map(level),
      view: (documentId, entryId) => byKey.get(`${documentId}|${entryId}`),
    },
    fits: fitIndexOf((parts.get('grid') as ProjectGrid | null | undefined) ?? null, fits),
    checks,
    extras: header.extras,
  }
}

function fitIndexOf(grid: ProjectGrid | null, fits: ViewFit[]): ViewFitIndex {
  const byKey = new Map(fits.map((fit) => [`${fit.documentId}|${fit.viewId}`, fit]))
  return { grid, fits, fit: (documentId, viewId) => byKey.get(`${documentId}|${viewId}`) }
}

const viewsOfIndex = new WeakMap<DocumentIndex, Map<string, IndexedView>>()

const viewsOf = (index: DocumentIndex) => {
  let views = viewsOfIndex.get(index)
  if (!views) {
    views = new Map()
    for (const sheet of index.sheets ?? [])
      for (const view of sheet.views ?? []) views.set(view.entryId, view)
    viewsOfIndex.set(index, views)
  }
  return views
}

/**
 * `results` with each `LevelView.view` the page's own index object where the page has read it (with
 * its grids, which the worker does not send); else as sent. Per unchanged index a lookup is kept.
 */
export function withLiveViews(
  results: LevelResults,
  indexes: readonly DocumentIndex[],
): LevelResults {
  const byDocument = new Map<string, DocumentIndex>()
  for (const index of indexes)
    if (!byDocument.has(index.documentId)) byDocument.set(index.documentId, index)
  const live = new Map<LevelView, LevelView>()
  const of = (view: LevelView) => {
    let row = live.get(view)
    if (!row) {
      const index = byDocument.get(view.documentId)
      const own = index && viewsOf(index).get(view.view.entryId)
      row = own ? { ...view, view: own } : view
      live.set(view, row)
    }
    return row
  }
  const level = (each: ListedLevel): ListedLevel => ({ ...each, views: each.views.map(of) })
  const { list } = results
  const levels = list.levels.map(level)
  const unplaced = list.unplaced.map(of)
  const rejected = list.rejected.map(level)
  return {
    ...results,
    list: {
      levels,
      unplaced,
      rejected,
      view: (documentId, entryId) => {
        const view = list.view(documentId, entryId)
        return view && of(view)
      },
    },
  }
}
