/**
 * Whether the drawing index has what a reader of some pages needs (Detect rooms and walls): per
 * asked page, each required pass (`views`, `grids`, `tables`) is current, or will not come from the
 * run going (it finished the page with the pass failed or not stored, or the run ended). Scoped to
 * the pages and passes asked, never to the whole run: a run over a large set goes on with other
 * pages while the reader starts.
 */
import type { DocumentIndex } from './index-view'
import type { IndexJobStatus } from './service'

/** How far the index going is, in pages (sheets on a project's sheets tab); `total` 0: not known yet. */
export interface IndexReading {
  done: number
  total: number
}

/** What a control waiting for the index says: "Reading the drawing index: 15 of 165". */
export const indexReadingText = (reading: IndexReading | null | undefined) =>
  reading?.total
    ? `${INDEX_READING_WORDS}: ${reading.done} of ${reading.total}`
    : `${INDEX_READING_WORDS}…`

const INDEX_READING_WORDS = 'Reading the drawing index'

/** Whether `text` is `indexReadingText`'s. */
export const isIndexReadingText = (text: string) => text.startsWith(INDEX_READING_WORDS)

/** The passes a reader of pages can wait for. */
export type ReadinessPass = 'views' | 'grids' | 'tables'

/** A pass a page goes without, and why. */
export interface MissingPass {
  pageId: string
  pass: ReadinessPass
  /** The run's message when the pass failed; null when it ended without the entry. */
  message: string | null
}

export type IndexReadiness =
  | { state: 'waiting'; waiting: { pageId: string; pass: ReadinessPass }[] }
  | { state: 'ready'; missing: MissingPass[] }

/** Whether `pass` of `pageId` is current in `index`. */
export function passCurrent(index: DocumentIndex, pageId: string, pass: ReadinessPass): boolean {
  switch (pass) {
    case 'views':
      return index.sheets?.find((sheet) => sheet.pageId === pageId)?.views != null
    case 'grids':
      return !!index.gridPages?.includes(pageId)
    case 'tables':
      return !!index.tablePages?.includes(pageId)
  }
}

/**
 * The readiness of `pageIds` for `passes` in `index`, with the run going (`run`: the document's
 * newest run's status, null when none). Ready when every pass of every page is current or will not
 * come: the run finished the page without it (failed, or not stored) or is not running.
 */
export function indexReadiness(
  index: DocumentIndex,
  pageIds: readonly string[],
  passes: readonly ReadinessPass[],
  run: Pick<IndexJobStatus, 'state' | 'finished'> | null,
): IndexReadiness {
  const running = run?.state === 'running'
  const waiting: { pageId: string; pass: ReadinessPass }[] = []
  const missing: MissingPass[] = []
  for (const pageId of pageIds)
    for (const pass of passes) {
      if (passCurrent(index, pageId, pass)) continue
      const finished = run?.finished[pageId]
      if (running && !finished) waiting.push({ pageId, pass })
      else
        missing.push({
          pageId,
          pass,
          message: finished?.find((failure) => failure.pass === pass)?.message ?? null,
        })
    }
  return waiting.length ? { state: 'waiting', waiting } : { state: 'ready', missing }
}

/** What the strip says of a page read without a pass. */
export function missingPassNote(label: string, missing: MissingPass): string {
  const what =
    missing.pass === 'views'
      ? 'its views were not read, so it is read as one view'
      : missing.pass === 'grids'
        ? 'its gridlines were not read, so the plan is bounded without them'
        : 'its tables were not read, so rooms may be proposed in them'
  return `${label}: ${what}${missing.message ? ` (${missing.message})` : ''}`
}

export interface IndexWait {
  pageIds: readonly string[]
  passes: readonly ReadinessPass[]
  /** The document's index as stored now. */
  read(): Promise<DocumentIndex>
  /** The document's newest run, or null. */
  status(): Pick<IndexJobStatus, 'state' | 'finished'> | null
  /** False once the waiter is no longer wanted (a new run, the PDF closed): stops at once. */
  live(): boolean
  timeoutMs: number
  pollMs: number
  /** Default `setTimeout`. */
  sleep?: (ms: number) => Promise<void>
  /** Default `Date.now`. */
  now?: () => number
}

/**
 * Waits until `indexReadiness` says ready, the waiter is no longer live (null), or `timeoutMs` has
 * passed: then what is still not read is missing ("still being read"). Never waits for the whole
 * run.
 */
export async function waitForIndex(
  wait: IndexWait,
): Promise<{ index: DocumentIndex; missing: MissingPass[] } | null> {
  const sleep = wait.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)))
  const now = wait.now ?? Date.now
  const until = now() + wait.timeoutMs
  for (;;) {
    if (!wait.live()) return null
    // The status before the index: a run that ends between the two has written its entries.
    const run = wait.status()
    const index = await wait.read()
    if (!wait.live()) return null
    const readiness = indexReadiness(index, wait.pageIds, wait.passes, run)
    if (readiness.state === 'ready') return { index, missing: readiness.missing }
    if (now() >= until)
      return {
        index,
        missing: readiness.waiting.map((item) => ({ ...item, message: 'still being read' })),
      }
    await sleep(wait.pollMs)
  }
}
