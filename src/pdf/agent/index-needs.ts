/**
 * `needsIndex`: a tool that needs a drawing index pass it does not have answers what it can now and
 * names the pass, and never starts or waits on one itself. Only `analyze_document` starts index
 * runs; `get_index_status { jobIds }` follows them.
 *
 * `needsIndex: { jobs: [{ documentId, jobId, state, pageIds, passes }], next }`: per PDF, the pages
 * (ids, null: every page) and passes missing; `jobId` the run going that will compute them (state
 * `running`), else null (state `not-started`): call `analyze_document { documentId, pageIds, passes
 * }` for those, then `get_index_status { jobIds }` until done, then the tool again.
 *
 * A project's sheet file (`sf-<sha256>`) the background index queue holds (intake's sheets) is
 * named as running under the queue's job id (`sheetIndexQueueJobId`, `index-queue:<sha256>`), so
 * the agent waits for it rather than starting a second run with analyze_document.
 */
import type { IndexRunRequest } from '../drawing-index/analysis'
import type { IndexPass } from '../drawing-index/passes'
import type { DrawingIndexService } from '../drawing-index/service'
import { sheetIndexState } from '../drawing-index/sheet-index-states'
import { sheetFileDocumentId, sheetFileOfDocument } from '../../persistence/sheet-file-ref'

const QUEUE_JOB_PREFIX = 'index-queue:'

/** The job id of sheet file `sha256` in the background index queue. */
export const sheetIndexQueueJobId = (sha256: string): string => `${QUEUE_JOB_PREFIX}${sha256}`

/**
 * The queue's job `jobId` as `get_index_status` answers it: running while queued or running,
 * failed, else done; null when `jobId` is not one of the queue's.
 */
export function sheetIndexQueueJob(
  jobId: string,
): { jobId: string; documentId: string; state: 'running' | 'failed' | 'done' } | null {
  if (!jobId.startsWith(QUEUE_JOB_PREFIX)) return null
  const sha256 = jobId.slice(QUEUE_JOB_PREFIX.length)
  if (!/^[0-9a-f]{64}$/.test(sha256)) return null
  const state = sheetIndexState(sha256)
  return {
    jobId,
    documentId: sheetFileDocumentId(sha256),
    state: state === 'failed' ? 'failed' : state ? 'running' : 'done',
  }
}

/** The queue's job going on `documentId` (a sheet file it holds), or null. */
function queueCovering(documentId: string): string | null {
  const sha256 = sheetFileOfDocument(documentId)
  if (!sha256) return null
  const state = sheetIndexState(sha256)
  return state === 'queued' || state === 'running' ? sheetIndexQueueJobId(sha256) : null
}

/** One PDF's missing pass. */
export interface NeedsIndexJob {
  documentId: string
  /** The run going that computes it; null: none (start one with analyze_document). */
  jobId: string | null
  state: 'running' | 'not-started'
  /** Page ids (analyze_document takes them as `pageIds`, C1); null: every page. */
  pageIds: string[] | null
  passes: IndexPass[]
}

export interface NeedsIndex {
  jobs: NeedsIndexJob[]
  next: string
}

/**
 * The passes the drawing index's elements read (`../drawing-index/elements.ts`: schedules and
 * their tags on the plan views): what `query_elements`, `get_index_issues`, `read_framing` and
 * `read_footings` need of a PDF not indexed.
 */
export const ELEMENT_INDEX_PASSES: readonly IndexPass[] = ['sheet', 'views', 'tables', 'tags']

/** What a tool is missing of one PDF. */
export interface IndexWant {
  documentId: string
  /** Page ids; null: every page. */
  pageIds: readonly string[] | null
  passes: readonly IndexPass[]
  /** The document's page ids, to check a run covers every page (with `pageIds` null). */
  allPageIds?: readonly string[]
}

/** The run a want waits for, as `service.covering` reads it. */
type Covering = Pick<DrawingIndexService, 'covering'>

/**
 * `needsIndex` for `wants` (one per PDF, empty ones left out), each with the run going that
 * covers it when there is one; null when nothing is missing.
 */
export function needsIndexOf(
  service: Covering | null | undefined,
  wants: readonly IndexWant[],
): NeedsIndex | null {
  const jobs: NeedsIndexJob[] = []
  for (const want of wants) {
    if (want.pageIds && !want.pageIds.length) continue
    const request: IndexRunRequest = {
      ...(want.pageIds ? { pageIds: [...want.pageIds] } : {}),
      passes: [...want.passes],
    }
    const pages = want.pageIds ?? want.allPageIds ?? []
    const going = service?.covering(want.documentId, request, pages) ?? null
    const queued = going ? null : queueCovering(want.documentId)
    jobs.push({
      documentId: want.documentId,
      jobId: going?.jobId ?? queued,
      state: going || queued ? 'running' : 'not-started',
      pageIds: want.pageIds ? [...want.pageIds] : null,
      passes: [...want.passes],
    })
  }
  if (!jobs.length) return null
  const toStart = jobs.filter((job) => !job.jobId).length
  return {
    jobs,
    next: `${toStart ? `Call analyze_document { documentId, pageIds, passes } for the ${toStart === 1 ? 'job' : `${toStart} jobs`} without a jobId, then ` : ''}get_index_status { jobIds } until each is done, then call this tool again. Nothing was started or waited for.`,
  }
}

/**
 * `needsIndex` for the PDFs a project read found not indexed (`drawingsFor`'s `notIndexed`): every
 * page of each, `passes`; null when there are none.
 */
export function needsIndexOfUnindexed(
  service: Covering | null | undefined,
  notIndexed: readonly { documentId: string }[],
  passes: readonly IndexPass[] = ELEMENT_INDEX_PASSES,
): NeedsIndex | null {
  return needsIndexOf(
    service,
    notIndexed.map((each) => ({ documentId: each.documentId, pageIds: null, passes })),
  )
}
