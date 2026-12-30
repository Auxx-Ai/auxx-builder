/**
 * The `pdf.index` job kind: one analysis run (`./analysis.ts`) on the app's job runner, with its
 * progress and cancel.
 *
 * It is registered without a worker, so it runs on the main thread (the runner's in-process
 * path): it reads through the background reader (`../agent/document-reader.ts`) of the open
 * session or the library, with its text and linework (pdf.js parses in its own worker) and the PDF
 * on screen live, and writes the store; the passes go to a worker of their own job
 * (`pdf.index-passes`, `./passes-job.ts`). The run yields between pages, and a background run
 * waits there while the view moves (`rest`). The target and the wait cannot cross a structured
 * clone, so the input names them by a ticket kept here for the run.
 */
import {
  type JobHandler,
  type JobRunner,
  type JobRunOptions,
  jobRunner,
  registerJobKind,
} from '../../jobs'
import type { PdfReadTarget } from '../agent/document-reader-core'
import {
  type IndexRunContext,
  type IndexRunRequest,
  type IndexRunResult,
  indexDocument,
} from './analysis'

export interface IndexJobInput extends IndexRunRequest {
  /** The target of the run and its wait, kept in `tickets` while it runs. */
  ticket: number
  documentId: string
}

declare module '../../jobs/types' {
  interface JobKinds {
    'pdf.index': { input: IndexJobInput; output: IndexRunResult }
  }
}

export const INDEX_JOB = 'pdf.index' as const

const tickets = new Map<
  number,
  {
    target: PdfReadTarget
    rest: IndexRunContext['rest'] | undefined
    onPage: IndexRunContext['onPage'] | undefined
    onPhase: IndexRunContext['onPhase'] | undefined
    priority: IndexRunContext['priority'] | undefined
  }
>()
let nextTicket = 1

export const indexJob: JobHandler<'pdf.index'> = async (input, { signal, progress }) => {
  const ticket = tickets.get(input.ticket)
  if (!ticket) throw new Error(`The PDF "${input.documentId}" is no longer available to index.`)
  const { ticket: _ticket, documentId: _documentId, ...request } = input
  return indexDocument(ticket.target, request, {
    signal,
    progress,
    ...(ticket.rest ? { rest: ticket.rest } : {}),
    ...(ticket.onPage ? { onPage: ticket.onPage } : {}),
    ...(ticket.onPhase ? { onPhase: ticket.onPhase } : {}),
    ...(ticket.priority ? { priority: ticket.priority } : {}),
  })
}

let registered = false

/** Registers `pdf.index` (no worker: it runs in process); again is a no-op. */
export function registerIndexJob(): void {
  if (registered) return
  registered = true
  registerJobKind(INDEX_JOB, { handler: () => indexJob })
}

export interface RunIndexJobOptions extends Omit<JobRunOptions, 'transfer'> {
  /** Default the app's runner (`jobRunner()`). */
  runner?: JobRunner
  /** Waited on before each page (`IndexRunContext.rest`): the background run's only. */
  rest?: IndexRunContext['rest']
  /** Each page finished, with its failed passes (`IndexRunContext.onPage`). */
  onPage?: IndexRunContext['onPage']
  /** The run's phase (`IndexRunContext.onPhase`). */
  onPhase?: IndexRunContext['onPhase']
  /** The pages to take next (`IndexRunContext.priority`), read before each page. */
  priority?: IndexRunContext['priority']
}

/** Runs `pdf.index` over `target`. Cancel with `signal` (rejects with an `AbortError`). */
export async function runIndexJob(
  target: PdfReadTarget,
  request: IndexRunRequest,
  options: RunIndexJobOptions = {},
): Promise<IndexRunResult> {
  registerIndexJob()
  const { runner = jobRunner(), rest, onPage, onPhase, priority, ...run } = options
  const ticket = nextTicket++
  tickets.set(ticket, { target, rest, onPage, onPhase, priority })
  try {
    return await runner.run(
      INDEX_JOB,
      {
        ticket,
        documentId: target.documentId,
        ...(request.pageIds ? { pageIds: [...request.pageIds] } : {}),
        ...(request.passes ? { passes: [...request.passes] } : {}),
        ...(request.pagePasses ? { pagePasses: structuredClone(request.pagePasses) } : {}),
        ...(request.firstPageId ? { firstPageId: request.firstPageId } : {}),
        ...(request.priorityPageIds ? { priorityPageIds: [...request.priorityPageIds] } : {}),
        ...(request.auto ? { auto: true } : {}),
        ...(request.regionEdges ? { regionEdges: structuredClone(request.regionEdges) } : {}),
      },
      run,
    )
  } finally {
    tickets.delete(ticket)
  }
}
