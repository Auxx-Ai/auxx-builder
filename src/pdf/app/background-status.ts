/**
 * The project tab's background line: a quiet line in the status bar on a sheets tab (the sheets
 * bar's until October 23) while the after-work runs, "Indexing 120 of 300 sheets · aligning 4
 * revisions", from the index queue's and the alignment queue's `status()`. It ends when both are
 * idle.
 *
 * **Indexing** counts one run of the index queue: the sheet files finished (indexed or failed)
 * since it was last idle, of those plus the ones still queued or running. The queue's own `done`
 * and `failed` count the whole page session, so the run's start is taken when it leaves idle
 * (`queueRunCounter`). **Aligning** is what the alignment queue still holds (queued or running),
 * read from `alignment-progress.ts`, which the alignment runner feeds.
 *
 * Both queues are one per page and not per project, so a project tab shows the after-work of any
 * project of the page (in practice the one just taken in or opened). React-free; the status
 * bar's control subscribes (`onBackgroundWork`).
 */
import { lendBackgroundWorkLine } from '../../ui/background-work/store'
import type { SheetIndexQueue, SheetIndexQueueStatus } from '../drawing-index/sheet-queue'
import {
  onRevisionAlignmentProgress,
  revisionAlignmentProgress,
} from '../revisions/alignment-progress'

/** One run of a queue: items finished since it left idle, of all it held in that run. */
export interface QueueRun {
  done: number
  total: number
}

export interface BackgroundWork {
  /** The index queue's run; null while it is idle. */
  indexing: QueueRun | null
  /** Revisions the alignment queue still holds (queued or running). */
  aligning: number
}

/**
 * Turns a queue's statuses into its run (see the file comment): null while idle; the first busy
 * status after idle starts a run at its finished count.
 */
export function queueRunCounter(): (status: SheetIndexQueueStatus) => QueueRun | null {
  let start: number | null = null
  return (status) => {
    const pending = status.queued + status.running
    const finished = status.done + status.failed
    if (!pending) {
      start = null
      return null
    }
    start ??= finished
    const done = Math.max(0, finished - start)
    return { done, total: done + pending }
  }
}

const plural = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`

/** "Indexing 120 of 300 sheets · aligning 4 revisions", either part alone; null when both idle. */
export function backgroundWorkText(work: BackgroundWork): string | null {
  const parts: string[] = []
  if (work.indexing)
    parts.push(`indexing ${work.indexing.done} of ${plural(work.indexing.total, 'sheet')}`)
  if (work.aligning) parts.push(`aligning ${plural(work.aligning, 'revision')}`)
  if (!parts.length) return null
  const text = parts.join(' · ')
  return text[0].toUpperCase() + text.slice(1)
}

let indexing: QueueRun | null = null
const tracked = new WeakSet<SheetIndexQueue>()
const listeners = new Set<() => void>()

const notify = () => {
  for (const listener of listeners) listener()
}

/**
 * Follows the page's index queue from now on (once per queue; `useProjectTabsInput` calls it where
 * it makes the queue). A run under way counts from here.
 */
export function trackBackgroundIndexQueue(queue: SheetIndexQueue): void {
  if (tracked.has(queue)) return
  tracked.add(queue)
  // The background work card's rail icon says the same line.
  lendLineOnce()
  const count = queueRunCounter()
  const note = (status: SheetIndexQueueStatus) => {
    const next = count(status)
    if (next?.done === indexing?.done && next?.total === indexing?.total) return
    indexing = next
    notify()
  }
  note(queue.status())
  queue.subscribe(note)
}

let lent = false
function lendLineOnce(): void {
  if (lent) return
  lent = true
  lendBackgroundWorkLine({
    text: () => backgroundWorkText(backgroundWork()),
    subscribe: (listener) => onBackgroundWork(listener),
  })
}

/** The background work now. */
export function backgroundWork(): BackgroundWork {
  const { queued, running } = revisionAlignmentProgress().status
  return { indexing, aligning: queued + running }
}

/** Calls `listener` after each change of either queue; returns the unsubscribe. */
export function onBackgroundWork(listener: (work: BackgroundWork) => void): () => void {
  const changed = () => listener(backgroundWork())
  listeners.add(changed)
  const stopAligning = onRevisionAlignmentProgress(changed)
  return () => {
    listeners.delete(changed)
    stopAligning()
  }
}

/** Back to nothing (tests); queues tracked before stay tracked. */
export function resetBackgroundWork(): void {
  indexing = null
  notify()
}
